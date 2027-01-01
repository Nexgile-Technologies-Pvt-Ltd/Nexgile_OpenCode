/**
 * What somebody asks in Ask (USE-10, docs/cloud/company-map-ask.md), and what came of it. It belongs to the tab, not to a page: whoever goes away while a question is
 * answered, and comes back, finds the answer. Nothing of an answer is kept in the browser. After a page was loaded again its question is opened by its id, and counted
 * again with the numbers of now.
 *
 * - **Once.** A question has an id that is made here. Sent again with it, after a line that broke, it is answered once.
 * - **The words stay.** What became of a question stands beside its words, and "Try again" sends them again.
 */
import { type BudgetEnd, type CoworkRulesKnown, type CoworkRulesLine, MAP_ASK_STEPS, type MapAnswer, type MapAskBody, type MapAskStep } from '@nexgile/platform-client'
import { budgetEndWords, budgetWords } from '../../budgets/refusal'
import type { AgentsProblem } from '../../cloud/agents/agents-errors'
import { codeOf, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'

export type RulesAsk = Extract<CoworkRulesLine, { ruled: 'asks' }>
type RulesKept = Extract<CoworkRulesLine, { ruled: 'kept' }>
type Known = Pick<CoworkRulesKnown, 'key' | 'through'>

/** Why there is no answer. `isFinal`: the same words get the same answer. `isGone`: nobody has this question any more. `isOff`: Ask was switched off. */
export interface AskProblem extends Pick<AgentsProblem, 'key' | 'values'> {
  contact?: string
  isFinal?: true
  isGone?: true
  isOff?: true
  isSilent?: true
}

export interface Asked {
  id: string
  /** Null: it was opened by its id, and its words are on their way. */
  question: string | null
  follows: string | null
  state: 'asking' | 'done' | 'failed' | 'rule' | 'stopped'
  /** What is done now. */
  step: { do: MapAskStep; source: string | null } | null
  answer: MapAnswer | null
  problem: AskProblem | null
  /** A rule for messages asks before the words go to a model. */
  asks: RulesAsk | null
  /** What a rule for messages did with the words. */
  underRules: Pick<RulesKept, 'did' | 'rules' | 'contact'> | null
}

export type SendQuestion = (body: MapAskBody, signal: AbortSignal) => Promise<Response>

/** Of a question that is on its way: nobody waits for ever for a line that says nothing. The platform says something every few seconds. */
const QUIET_MS = 45_000
/** After a line that broke. Another copy of the platform takes a question over after 20 seconds. */
const AGAIN_MS = [500, 3_000, 10_000, 20_000]
const RULES_LET_THROUGH = 500

const PROBLEMS: Readonly<Record<string, string>> = {
  no_model: 'companyMap.ask.problem.noModel',
  credentials: 'companyMap.ask.problem.credentials',
  balance: 'companyMap.ask.problem.balance',
  limited: 'companyMap.ask.problem.busy',
  timeout: 'companyMap.ask.problem.slow',
  too_long: 'companyMap.ask.problem.tooLong',
  filtered: 'companyMap.ask.problem.filtered',
  access: 'companyMap.ask.problem.access',
  steps: 'companyMap.ask.problem.steps',
  rules: 'companyMap.ask.problem.rules',
  source: 'companyMap.ask.problem.source',
  unavailable: 'companyMap.ask.problem.away',
  provider: 'companyMap.ask.problem.model',
}
const FINAL = new Set(['too_long', 'filtered', 'access', 'source'])

/** Why an answer ended without one, in words that say what to do. */
export function problemOf(error: string, end?: BudgetEnd): AskProblem {
  const budget = error === 'budget' ? budgetEndWords(end) : null
  if (budget) return budget
  if (error === 'gone') return { key: 'companyMap.ask.problem.gone', isGone: true }
  if (error === 'off') return { key: 'web.flags.disabled', isOff: true, isFinal: true }
  return { key: Object.hasOwn(PROBLEMS, error) ? PROBLEMS[error]! : PROBLEMS.provider!, ...(FINAL.has(error) && { isFinal: true as const }) }
}

/** Why the platform did not take a question. */
export function refusalOf(error: unknown): AskProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', isSilent: true }
  const budget = budgetWords(error)
  if (budget) return budget
  const [code, status] = [codeOf(error), statusOf(error)]
  if (code === 'feature_disabled') return problemOf('off')
  // the one that it went on from is away
  if (reasonOf(error) === 'before') return { key: 'companyMap.ask.problem.before', isFinal: true }
  // it is the question of somebody else, whose words a link brought along
  if (code === 'not_found' || status === 404 || reasonOf(error) === 'id_taken') return problemOf('gone')
  if (code === 'forbidden' || status === 403) return problemOf('access')
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  return problemOf('unavailable')
}

/** Whether nobody of ours said no: the line broke, or the platform restarts. */
const isBroken = (error: unknown): boolean => {
  const [code, status] = [codeOf(error), statusOf(error)]
  return error instanceof Broken || code === 'network' || code === 'timeout' || code === 'unavailable' || (code === undefined && status === undefined) || (status !== undefined && status >= 500)
}
class Broken extends Error {}

type Line = { step?: { do: MapAskStep; source: string | null }; answer?: MapAnswer; error?: string; end?: BudgetEnd } & Partial<CoworkRulesLine>
type End = { answer: MapAnswer } | { problem: AskProblem } | { asks: RulesAsk }

/** The lines of an answer as they come. It ends with the one that says what became of the question; a stream that ends before it is broken. */
export async function readLines(response: Response, signal: AbortSignal, { onStep, onRules, quietMs = QUIET_MS }: { onStep(step: Asked['step']): void; onRules(kept: RulesKept): void; quietMs?: number }): Promise<End> {
  const reader = response.body?.getReader()
  if (!reader) throw new Broken()
  const decoder = new TextDecoder()
  let rest = ''
  let quiet: ReturnType<typeof setTimeout> | undefined
  try {
    for (;;) {
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => { quiet = setTimeout(() => reject(new Broken()), quietMs) }),
      ]).finally(() => clearTimeout(quiet))
      signal.throwIfAborted()
      if (next.done) throw new Broken()
      rest += decoder.decode(next.value, { stream: true })
      const lines = rest.split('\n')
      rest = lines.pop()!
      for (const text of lines) {
        if (text.trim() === '') continue
        const line = JSON.parse(text) as Line
        if (line.error !== undefined) return { problem: problemOf(line.error, line.end) }
        if (line.answer) return { answer: line.answer }
        if (line.ruled === 'asks') return { asks: line as RulesAsk }
        if (line.ruled === 'refused') return { problem: refusedBy(line as Extract<CoworkRulesLine, { ruled: 'refused' }>) }
        if (line.ruled === 'kept') onRules(line as RulesKept)
        // a newer platform may do something that this page has no word for
        if (line.step) onStep((MAP_ASK_STEPS as readonly string[]).includes(line.step.do) ? line.step : { do: 'read', source: null })
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** What is said of a question that a rule for messages stopped: in the words of the chat in Cowork. */
function refusedBy({ rules, contact, isUnchecked }: Extract<CoworkRulesLine, { ruled: 'refused' }>): AskProblem {
  if (rules.length === 0) return { key: 'cloud.cowork.direct.uncheckedAll' }
  const values = { count: rules.length, names: rules.map((name) => `“${name}”`).join(', ') }
  return { key: isUnchecked ? 'cloud.cowork.direct.unchecked' : 'cloud.cowork.direct.refused', values, ...(contact && { contact }), ...(!isUnchecked && { isFinal: true as const }) }
}

const begun = (id: string, question: string | null, follows: string | null): Asked => ({ id, question, follows, state: 'asking', step: null, answer: null, problem: null, asks: null, underRules: null })
const same = (one: string, other: string): boolean => one.trim().replace(/\s+/g, ' ') === other.trim().replace(/\s+/g, ' ')

/** The questions of one person in one organisation, in this tab. */
export class AskBook {
  private asked: ReadonlyMap<string, Asked> = new Map()
  private readonly running = new Map<string, AbortController>()
  /** What a rule let through is not asked about again in the questions that go on from it. */
  private readonly rules = new Map<string, Known>()
  private readonly listeners = new Set<() => void>()
  /** The one that was looked at last: whoever comes back to Ask finds it there. */
  last: string | null = null
  /** Words that are not sent yet, by the question that they go on from, and by '' for a new one: another question or tab of the map takes their line away. */
  readonly typed = new Map<string, string>()

  constructor(
    private readonly send: SendQuestion,
    private readonly o: { newId(): string; timeZone(): string | null; wait?(ms: number, signal: AbortSignal): Promise<void>; quietMs?: number },
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  readonly snapshot = (): ReadonlyMap<string, Asked> => this.asked

  private put(id: string, change: Partial<Asked>): void {
    const now = this.asked.get(id)
    if (!now) return
    this.asked = new Map(this.asked).set(id, { ...now, ...change })
    this.listeners.forEach((listener) => listener())
  }

  /** The question with this id and those before it that this tab knows, the first one first. */
  chain(id: string | null): Asked[] {
    const found: Asked[] = []
    for (let one = id === null ? undefined : this.asked.get(id); one && !found.includes(one); one = one.follows === null ? undefined : this.asked.get(one.follows)) found.unshift(one)
    return found
  }

  /**
   * Asks, and says under which id. The same words once more, while they are being answered, are one question: somebody pressed twice. `id`: a chat has given it one already,
   * and `rules` is what the rules for messages did with the words there.
   */
  ask(question: string, { follows = null, id, rules }: { follows?: string | null; id?: string; rules?: Known } = {}): string {
    const words = question.trim()
    const twice = id === undefined ? [...this.asked.values()].find((one) => one.state === 'asking' && one.follows === follows && one.question !== null && same(one.question, words)) : this.asked.get(id)
    if (twice) return twice.id
    const one = begun(id ?? this.o.newId(), words, follows)
    if (rules) this.rules.set(one.id, rules)
    this.begin(one)
    return one.id
  }

  /** One of before, by its id alone. What this tab knows already stands as it is. */
  open(id: string, question: string | null = null): void {
    if (!this.asked.has(id)) this.begin(begun(id, question, null), { byId: true })
  }

  /** The same question once more, with the numbers of now: it failed, or somebody said what was wrong. One whose words the platform may not have goes with them. */
  again(id: string): void {
    const one = this.asked.get(id)
    if (!one || one.state === 'asking') return
    this.begin({ ...begun(id, one.question, one.follows), underRules: one.underRules }, { byId: one.answer !== null || one.question === null })
  }

  /** What somebody says to a rule that asks first. Null: the words do not go. */
  answerRule(id: string, goesOn: boolean | null): void {
    const one = this.asked.get(id)
    if (!one?.asks) return
    if (goesOn === null) return this.put(id, { state: 'stopped', asks: null })
    const { key, of, asked } = one.asks
    this.begin(begun(id, one.question, one.follows), { said: { key, through: this.knownOf(one)?.through ?? [], said: { of, goesOn, asked } } })
  }

  stop(id: string): void {
    const running = this.running.get(id)
    if (!running) return
    this.running.delete(id)
    running.abort()
    this.put(id, { state: 'stopped', step: null })
  }

  /** It was deleted, or nobody is signed in any more. */
  forget(ids: readonly string[] | 'all'): void {
    const gone = new Set(ids === 'all' ? this.asked.keys() : ids)
    for (const id of gone) {
      this.running.get(id)?.abort()
      this.running.delete(id)
      this.rules.delete(id)
      this.typed.delete(id)
    }
    if (this.last !== null && gone.has(this.last)) this.last = null
    this.asked = new Map([...this.asked].filter(([id]) => !gone.has(id)))
    this.listeners.forEach((listener) => listener())
  }

  private knownOf(one: Asked): Known | undefined {
    return this.chain(one.id).map(({ id }) => this.rules.get(id)).findLast((known) => known !== undefined)
  }

  private begin(one: Asked, { byId = false, said }: { byId?: boolean; said?: CoworkRulesKnown } = {}): void {
    const stop = new AbortController()
    this.running.get(one.id)?.abort()
    this.running.set(one.id, stop)
    this.asked = new Map(this.asked).set(one.id, one)
    this.listeners.forEach((listener) => listener())
    const known = said ?? this.knownOf(one)
    const timeZone = this.o.timeZone()
    const body: MapAskBody = {
      id: one.id, ...(timeZone !== null && { timeZone }), ...(!byId && one.question !== null && { question: one.question, follows: one.follows }),
      ...(known && { rules: { ...known, through: known.through.slice(-RULES_LET_THROUGH) } }),
    }
    void this.run(one, body, stop.signal, known).then((end) => {
      if (this.running.get(one.id) !== stop) return
      this.running.delete(one.id)
      if ('answer' in end) this.put(one.id, { state: 'done', step: null, answer: end.answer, question: end.answer.question, follows: end.answer.follows })
      else if ('asks' in end) this.put(one.id, { state: 'rule', step: null, asks: end.asks })
      else this.put(one.id, { state: 'failed', step: null, problem: end.problem })
    })
  }

  private async run({ id }: Asked, body: MapAskBody, signal: AbortSignal, known: Known | undefined): Promise<End> {
    for (let turn = 0; ; turn += 1) {
      try {
        return await readLines(await this.send(body, signal), signal, {
          quietMs: this.o.quietMs,
          onStep: (step) => { if (!signal.aborted) this.put(id, { step }) },
          onRules: ({ did, rules, contact, key, through, message }) => {
            if (signal.aborted) return
            this.rules.set(id, { key, through: [...(known?.through ?? []), ...through] })
            this.put(id, { question: message, underRules: { did, rules, ...(contact && { contact }) } })
          },
        })
      } catch (error) {
        // whoever stopped it knows
        if (signal.aborted) return { problem: problemOf('provider') }
        const wait = AGAIN_MS[turn]
        if (!isBroken(error) || wait === undefined) return { problem: refusalOf(error) }
        this.put(id, { step: { do: 'wait', source: null } })
        await (this.o.wait ?? sleep)(wait, signal)
        if (signal.aborted) return { problem: problemOf('provider') }
      }
    }
  }
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(done, ms)
  function done() {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
  signal.addEventListener('abort', done)
})
