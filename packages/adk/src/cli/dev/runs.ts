/** What happens in the runs of a folder, as lines for whoever sits before `dev`: also of those that the Console, an event or the clock started. */
import { personNeedOf } from '@nexgile/agent-spec/changes'
import { askLinesOf, type CheckedTexts, linesOf } from '@nexgile/agent-spec/claims'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { listed } from '../releases.ts'
import { time } from '../text.ts'
import type { WaitsFor } from '../commands/runs.ts'
import { withFilesOfTest } from './input-files.ts'
import type { Person } from './people.ts'

/** How often it looks for something new. */
const LOOK_MS = 250
const PAGE = 50
/** A value in a line. All of it is in the Console and in `--json` of `runs`. */
const MOST_OF_A_VALUE = 300
const MOST_OF_A_CASE = 40
/** The names of documents in a line. */
const MOST_DOCUMENTS = 5

/** What of a run waits for a person. */
export interface Waiting {
  about: 'approval' | 'question'
  id: string
  /** The case and the step, as they stand before each line. */
  place: string
  run: string
  /** Null: nobody knows which one. */
  step: string | null
}

interface Listed {
  id: string
  caseKey: string
  package: string
  workflow: string
  startedBy: { kind: string }
  state: string
  createdAt: string
  endedAt: string | null
}
/** Which sentences of an answer have a source. */
interface CheckedFit {
  sense: { sure: string; why: string } | null
  topics: { is: string; sure: string | null; names: string[]; by: string | null; without: string | null } | null
  became: string
}
interface CheckedAnswer {
  claims: number
  held: number
  percent: number
  became: string
  without: string | null
  /** Of a newer Runtime, when it looks at what the answer says of its own work. */
  deeds?: { said: number; held: number } | null
  /** The same, when it looks for everything that was asked. */
  asks?: { asked: number; answered: number } | null
  /** It was no answer, but the text of this action, such as a mail. */
  action?: { id: string }
  output: CheckedTexts
}

/** An event as the Runtime has it. A newer one can say more. */
export type Event = { type: string; step?: string } & Record<string, any>
interface Page {
  events: Array<{ number: number; at: string; event: Event }>
  people: Record<string, string>
  state: string
  more: boolean
}

/** `null` for the step: the event is one of the whole run. */
export type Hear = (run: Pick<Followed, 'id' | 'name' | 'workflow' | 'parent' | 'at'>, event: Event, step: string | null) => void

interface Followed {
  id: string
  /** The case. A run that a step of another one started has the same case: its name also has its number there, as in `INV-1/2`. */
  name: string
  workflow: string
  /** The run whose step started it. */
  parent: string | null
  /** When it began, `2027-01-31T09:30:00.123Z`. */
  at: string
  /** The number of the last event that was read. */
  last: number
  /** It was there before `dev`: what happened then is no news. */
  isOld: boolean
  /** Since when it runs, or goes on after its end. Null: it was there before this command, which does not know for how long. */
  began: number | null
  /** It has steps that start runs. */
  startsOthers: boolean
  /** How many runs it has started. */
  inside: number
  /** The number of the last event when it was asked what the run waits for. */
  asked: number | null
  /** What it waits for that was printed. */
  waits: Set<string>
  /** By the key of a request to a business system, and by the id of a question: the step. */
  steps: Map<string, string>
  /** By the step: what was printed last as its output, or as what went wrong. */
  said: Map<string, string>
}

const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).toWellFormed()}…`)
const valueText = (value: unknown): string => cut(JSON.stringify(value) ?? 'nothing', MOST_OF_A_VALUE)
/** `role:finance-lead` without what every one of them begins with. */
const roleText = (role: unknown): string => String(role).replace(/^role:/, '')
const isNothing = (value: unknown): boolean => value === null || value === undefined || (typeof value === 'object' && Object.keys(value).length === 0)
/** "0.00210000" is 0.0021 USD, and a model on this machine costs nothing. */
/** Why the models before this one in the list of the role did not answer. */
const WHY_NOT: Record<string, string> = {
  away: 'did not answer', slow: 'was too slow', limit: 'has used up its limit', stopped: 'is stopped', not_allowed: 'refused the key', not_set_up: 'has a key that cannot be read', model_gone: 'does not exist any more',
  bad_request: 'refused the question', too_long: 'has no room for the text', not_tested: 'has no good test', not_for_agent: 'is not allowed for the agent', price_unknown: 'has no price',
}
const placesTaken = (passedOver: unknown): string => {
  const all = (passedOver ?? []) as Array<{ model: string; reason: string }>
  return all.length === 0 ? '' : `, because ${all.map(({ model, reason }) => `${model} ${WHY_NOT[reason] ?? `did not answer (${reason})`}`).join(', and ')}`
}
const costText = (costUsd: unknown): string => (typeof costUsd !== 'string' || Number(costUsd) === 0 ? '' : `, ${costUsd.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')} USD`)
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => (clearTimeout(timer), signal.removeEventListener('abort', done), resolve())
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })

const stepOf = (run: Followed, event: Event): string | null => event.step ?? run.steps.get((event.requestKey ?? event.questionId) as string) ?? null
const placeOf = (run: Followed, event: Event): string => {
  const step = stepOf(run, event)
  return step === null ? run.name : `${run.name} ${step}`
}

/** A field that stands in the system otherwise than it was sent (docs/agents/kept-otherwise.md). */
interface KeptThere {
  field: string
  how: string
  by: number | null
}

/** In a few words, because the line has the whole request before it. What a newer Runtime says is only "otherwise". */
function keptText({ field, how, by }: KeptThere): string {
  const later = by !== null && by < 0 ? 'earlier' : 'later'
  const words: Record<string, string> = {
    cut: `only the first ${by} characters`, letters: 'other letters', rounded: 'rounded', larger: `${by} times as large`, smaller: `${by} times smaller`, day: `a day ${later}`, day_month: 'day and month have changed places',
    time: `${Math.abs(by ?? 0)} minutes ${later}`, zeros: 'without the zeros in front', digits: 'other last digits', empty: 'empty',
  }
  return `"${field}" ${Object.hasOwn(words, how) ? words[how] : 'otherwise'}`
}

export class Runs {
  private readonly open = new Map<string, Followed>()
  /** Those that have ended. A person can let the failed step of one go again, and then it goes on. */
  private readonly over = new Map<string, Followed>()
  /** By the id of a run: when it was over, as the list said it last. */
  private readonly known = new Map<string, string | null>()
  private readonly since = Date.now()

  constructor(
    private readonly developer: Person,
    private readonly tell: (line: string) => void,
    /** By the id of the approval or the question, the oldest first. */
    private readonly waiting: Map<string, Waiting>,
    /** `waiting` is another one now. */
    private readonly onWaiting: () => void,
    /** Gets every event, also those that are no news for a person. */
    private readonly hear: Hear = () => {},
  ) {}

  /** Those that are open from the last time go on. */
  async begin(): Promise<void> {
    await this.findNew(true)
    await this.readAll()
    const { size } = this.open
    if (size > 0) this.tell(`${size === 1 ? 'One run' : `${size} runs`} of before ${size === 1 ? 'goes' : 'go'} on: ${cut([...this.open.values()].map(({ name }) => name).join(', '), MOST_OF_A_VALUE)}`)
    for (const run of this.open.values()) run.isOld = false
  }

  /** Until the signal: a Runtime that starts again is waited for. */
  async follow(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const at = performance.now()
      try {
        await this.findNew(false)
        await this.readAll()
      } catch (err) {
        if (!(err instanceof CommandError) || err.exit !== EXIT.notReachable) throw err
      }
      // a machine that is slow is not made slower
      await pause(Math.max(LOOK_MS, performance.now() - at), signal)
    }
  }

  private async findNew(isOld: boolean): Promise<void> {
    const found: Listed[] = []
    const goingOn: Listed[] = []
    for (let before: string | undefined; ; ) {
      const { runs, next } = await this.developer.call<{ runs: Listed[]; next: string | null }>('/api/v1/areas/:area/runs', { query: { limit: String(PAGE), before } })
      const fresh = runs.filter(({ id }) => !this.known.has(id))
      found.push(...fresh)
      // it can be over once more by now, at another time
      goingOn.push(...runs.filter(({ id, endedAt }) => this.known.has(id) && !this.open.has(id) && (endedAt === null || endedAt !== this.known.get(id))))
      if (next === null || fresh.length < runs.length) break
      before = next
    }
    for (const one of goingOn.reverse()) {
      this.known.set(one.id, one.endedAt)
      this.open.set(one.id, this.over.get(one.id) ?? (await this.followed(one, true)))
    }
    for (const one of found.reverse()) {
      this.known.set(one.id, one.endedAt)
      if (!isOld || one.endedAt === null) this.open.set(one.id, await this.followed(one, isOld))
    }
  }

  private async followed({ id, caseKey, workflow, startedBy, createdAt }: Listed, isOld: boolean): Promise<Followed> {
    const parent = startedBy.kind === 'workflow' ? (await this.developer.call<{ parentRunId: string | null }>('/api/v1/areas/:area/runs/:run', { params: { run: id } })).parentRunId : null
    const outer = parent === null ? undefined : (this.open.get(parent) ?? this.over.get(parent))
    const name = outer ? `${outer.name}/${++outer.inside}` : cut(caseKey, MOST_OF_A_CASE)
    return { id, name, workflow, parent, at: createdAt, last: 0, isOld, startsOthers: false, inside: 0, asked: null, waits: new Set(), began: isOld ? null : performance.now(), steps: new Map(), said: new Map() }
  }

  private async readAll(): Promise<void> {
    let isOther = false
    for (const run of [...this.open.values()]) isOther = (await this.read(run)) || isOther
    if (isOther) this.onWaiting()
  }

  /** What is new in a run. True when something else waits for a person now. */
  private async read(run: Followed): Promise<boolean> {
    let isOther = false
    for (let page: Page | undefined; page === undefined || page.more; ) {
      page = await this.developer.call<Page>('/api/v1/areas/:area/runs/:run/events', { params: { run: run.id }, query: { after: String(run.last) } })
      for (const { number, at, event } of page.events) {
        if (event.type === 'step.retried' && !(run.isOld && Date.parse(at) < this.since)) Object.assign(run, { isOld: false, began: performance.now(), said: new Map() })
        if (event.type === 'step.started' && event.kind === 'workflow') run.startsOthers = true
        // the run inside a step is over before the step is, and so its end is told before
        if (run.startsOthers && /^(?:step|run)\.finished$/.test(event.type)) isOther = (await this.readInside(run)) || isOther
        run.last = number
        isOther = this.keepWaiting(run, event) || isOther
        const line = run.isOld ? null : this.lineOf(run, event, page.people)
        if (line !== null) this.tell(line)
        this.hear(run, event, stepOf(run, event))
      }
      if (!page.more && page.state === 'waiting' && run.asked !== run.last && !run.isOld) await this.tellWaits(run)
      if (!page.more && page.events.length === 0 && ['done', 'failed', 'canceled', 'overdue'].includes(page.state) && this.open.delete(run.id)) this.over.set(run.id, run)
    }
    return isOther
  }

  /** No event says what a step waits for when it is no person. An older Runtime does not say it either. */
  private async tellWaits(run: Followed): Promise<void> {
    const { waitsFor } = await this.developer.call<{ waitsFor: WaitsFor[] }>('/api/v1/areas/:area/runs/:run', { params: { run: run.id } })
    run.asked = run.last
    for (const { about, id, name, key, until } of waitsFor) {
      const end = until === null ? '' : `, at the latest until ${time(until)}`
      const words =
        about === 'event' ? `waits for the event ${name}${key === null ? '' : ` with the key ${key}`}${end}`
        : about === 'time' ? (key === null ? `goes on by itself at ${time(until!)}` : `waits, and is tried again by itself: ${key}`)
        : about === 'worker' ? `waits for a worker of the connection ${name} that can do ${key}${end}`
        : null
      // a call that is made again every minute is told once
      const known = `${about} ${id} ${about === 'time' && key !== null ? key : until}`
      if (words === null || run.waits.has(known)) continue
      run.waits.add(known)
      this.tell(`${about === 'worker' ? run.name : `${run.name} ${id}`}: ${words}`)
    }
  }

  private async readInside({ id }: Followed): Promise<boolean> {
    let isOther = false
    await this.findNew(false)
    for (const run of [...this.open.values()]) if (run.parent === id) isOther = (await this.read(run)) || isOther
    return isOther
  }

  /** True when something else waits for a person now. */
  private keepWaiting(run: Followed, event: Event): boolean {
    if (event.type === 'action.asked') run.steps.set(event.requestKey as string, event.step!)
    if (event.type === 'question.asked') run.steps.set(event.questionId as string, event.step!)
    switch (event.type) {
      case 'approval.asked':
        this.waiting.set(event.approvalId as string, { about: 'approval', id: event.approvalId as string, place: placeOf(run, event), run: run.id, step: stepOf(run, event) })
        return true
      case 'question.asked':
        this.waiting.set(event.questionId as string, { about: 'question', id: event.questionId as string, place: placeOf(run, event), run: run.id, step: stepOf(run, event) })
        return true
      case 'approval.decided':
      case 'question.answered':
        return this.waiting.delete((event.approvalId ?? event.questionId) as string)
      default:
        return false
    }
  }

  /** Null: it is no news for a person. */
  private lineOf(run: Followed, event: Event, people: Record<string, string>): string | null {
    const words = this.wordsOf(run, event, people)
    return words === null ? null : `${placeOf(run, event)}: ${words}`
  }

  private wordsOf(run: Followed, event: Event, people: Record<string, string>): string | null {
    const { problem } = event as { problem?: { message?: string } | null }
    const place = placeOf(run, event)
    /** What a rule, a system or a person said is said once, and not again as the end of the step. */
    const once = (text: string): string => {
      if (text === '' || run.said.get(place) === text) return ''
      run.said.set(place, text)
      return `: ${text}`
    }
    const why = (): string => once(problem?.message ?? '')
    const output = (): string => once(isNothing(event.output) ? '' : valueText(event.output))
    switch (event.type) {
      case 'run.started':
        return `${run.workflow} begins with ${valueText(event.input)}`
      case 'model.called': {
        const { input = 0, cacheRead = 0, cacheWrite = 0, output: out = 0 } = (event.usage ?? {}) as Record<string, number>
        const model = event.model?.model ?? `the model for ${event.role}`
        const inPlace = placesTaken(event.passedOver)
        return event.failure ? `${model} gave no answer (${event.failure})${inPlace}` : `${model} answered${inPlace}, ${(input + cacheRead + cacheWrite).toLocaleString('en-US')} tokens in and ${out.toLocaleString('en-US')} out${costText(event.costUsd)}`
      }
      case 'helper.asked':
        return `${event.helper} is asked with ${valueText(event.input)}`
      case 'rule.decided': {
        const rows = event.row === null && event.v !== 1 ? event.rows : event.row === null ? null : [event.row]
        const part = event.v !== 3 ? '' : event.variant === null ? ', in its basis,' : `, in its variant ${event.variant},`
        const by = rows === null ? '' : rows.length === 0 ? ' without a row that fits' : ` with the ${rows.length === 1 ? 'row' : 'rows'} ${rows.join(', ')}`
        return `the rule ${event.rule}${part} says${by}${output()}`
      }
      case 'memory.used': {
        const { does, entries, refused, input } = event as unknown as { does: string; entries: string[]; refused: string | null; input: { text?: string } }
        if (does === 'recall') return entries.length === 0 ? 'looks into its memory, which is empty' : `remembers ${entries.length === 1 ? '1 entry' : `${entries.length} entries`} from earlier cases`
        return refused === null ? `keeps for later cases, as entry ${entries[0]}: ${input.text}` : `wanted to keep something for later cases, and nothing was kept (${refused})`
      }
      case 'memory.proposed': {
        const { without, facts, output: said } = event as unknown as { without: string | null; facts: Array<{ as: string; why?: string }>; output: { facts?: Array<{ text: string }> } }
        if (facts.length === 0) return without === null ? 'finds nothing in the case that is worth keeping' : `does not look for what is worth keeping (${without})`
        return `finds worth keeping: ${facts.map(({ as, why }, at) => `${said.facts?.[at]?.text ?? ''} (${as === 'left_out' ? `left out: ${why}` : as === 'waits' ? 'waits for a yes' : as === 'try' ? 'only in this try' : as === 'kept' ? 'kept' : 'known already'})`).join('; ')}`
      }
      case 'kept.found': {
        const { found, values } = event as unknown as { found: string[]; values: Record<string, unknown> }
        return found.length === 0 ? 'nothing is kept from earlier runs yet' : `earlier runs have kept ${found.map((name) => `${name}: ${valueText(values[name])}`).join(', ')}`
      }
      case 'knowledge.kept': {
        const { base, what, change, documents, isTry } = event as unknown as { base: string; what: 'put' | 'remove'; change: number | null; documents: Array<{ key: string; title: string | null; wasThere: boolean }>; isTry?: true }
        const more = documents.length - MOST_DOCUMENTS
        const names = documents.slice(0, MOST_DOCUMENTS).map(({ key, title }) => JSON.stringify(title ?? key)).join(', ') + (more > 0 ? ` and ${more} more` : '')
        if (isTry) return `would ${what === 'put' ? 'put' : 'take'} ${names} ${what === 'put' ? 'into' : 'out of'} the knowledge base ${base}. This is a try, so the base stays as it is`
        if (what === 'remove') return change === null ? `the knowledge base ${base} has none of ${names}` : `takes ${names} out of the knowledge base ${base}`
        return change === null ? `the knowledge base ${base} has ${names} as it is already` : `brings ${names} into the knowledge base ${base}${documents.length === 1 && documents[0]!.wasThere ? ', as the next version' : ''}`
      }
      case 'database.asked': {
        const { connection, sql, values } = event as unknown as { connection: string; sql: string; values: string[] }
        return `asks the database ${connection}: ${sql}${values.length === 0 ? '' : `, with ${values.join(', ')}`}`
      }
      case 'database.put_together': {
        const { sources, rows, ms } = event as unknown as { sources: Array<{ id: string; connection: string; title: string; rows: number; times: number }>; rows: number | null; ms: number }
        // the others were asked only to count which rows have no partner, and the notes of the answer say that
        const gave = sources.filter(({ id }) => !id.startsWith('x')).map(({ connection, title, rows: count, times }) => `${title} in ${connection} ${times === 0 ? 'was not asked' : `gave ${count} ${count === 1 ? 'row' : 'rows'}`}`).join(', ')
        return rows === null ? `cannot put the rows of several sources together: ${gave}` : `puts the rows of several sources together and forgets them: ${gave}. The answer has ${rows} ${rows === 1 ? 'line' : 'lines'}, after ${ms} ms`
      }
      case 'other_agent.told': {
        const { agent, host, text, data } = event as unknown as { agent: string; host: string; text: string | null; data: unknown }
        return `tells ${agent} at ${host}: ${text ?? valueText(data)}`
      }
      case 'other_agent.answered': {
        const { agent, state, text, files } = event as unknown as { agent: string; state: string; text: string | null; files: string[] }
        return `${agent} says (${state.replaceAll('_', ' ')})${text === null ? '' : `: ${text}`}${files.length === 0 ? '' : `, with ${files.join(', ')}`}`
      }
      case 'answer.scored': {
        const { number, score, most, reason } = event as unknown as { number: number; score: string; most: string | null; reason: string }
        return `answer ${number} has a score of ${score}${most === null ? '' : ` of ${most}`}${reason === '' ? '' : `: ${reason}`}`
      }
      case 'sentences.checked': {
        const { claims, held, percent, became, without, deeds, asks, output, action } = event as unknown as CheckedAnswer
        if (claims === 0 && (asks === undefined || became === 'taken_out')) return became === 'taken_out' ? `a person has taken every sentence that nothing shows out of ${action ? `the text for ${action.id}` : 'the answer'}` : 'says nothing that needs a source'
        const next = { enough: 'that is enough', said: 'the answer goes on and says so', again: 'it has to answer once more', asks: 'a person is asked', let_go: 'a person lets it go', taken_out: 'a person has taken sentences out', stopped: 'nobody lets it go' }[became] ?? became
        const then = action && (became === 'again' || became === 'said') ? { again: 'nothing is done, and it has to write it once more', said: 'the action is done all the same' }[became] : next
        const open = linesOf(output).filter(({ is }) => is === 'none' || is === 'unknown')
        const quoted = (words: string, isDeed: boolean): string => {
          const all = open.filter(({ deed }) => (deed !== null) === isDeed).map(({ text }) => JSON.stringify(text))
          return all.length === 0 ? '' : `. ${words} ${all.join(', ')}`
        }
        const leftOut = askLinesOf(output).filter(({ is }) => is === 'left_out').map(({ quote, says }) => JSON.stringify(says || quote))
        const sourced = claims === 0 || (deeds && deeds.said === claims) ? [] : [`${held} of ${claims} sentences have a source (${percent} %)`]
        const ofWork = deeds && deeds.said > 0 ? [`${deeds.held} of ${deeds.said} that say what was done or will be done are true`] : []
        const ofLetter = asks === undefined ? [] : [asks === null ? 'nobody could look whether everything that was asked is in it' : asks.asked === 0 ? 'nothing was asked' : `it deals with ${asks.answered} of ${asks.asked} ${asks.asked === 1 ? 'thing that was' : 'things that were'} asked`]
        return `${action ? `in the text for ${action.id}, ` : ''}${[...sourced, ...ofWork, ...ofLetter].join(', and ')}: ${then}${without === null ? '' : `. The model that compares the meaning was not there (${without})`}${quoted('No source says', false)}${quoted('Nothing that was done shows', true)}${leftOut.length === 0 ? '' : `. Left out: ${leftOut.join(', ')}`}`
      }
      case 'fit.checked': {
        const { sense, topics, became } = event as unknown as CheckedFit
        const next = became === 'held' ? 'the agent does not begin' : became === 'part' ? 'the agent answers this part alone' : 'the agent works on it'
        if (sense && !topics) return `what came in says nothing (${sense.why}, ${sense.sure}): ${next}`
        if (!topics) return next
        const about = { talk: 'is about the talk itself', all: `is about ${topics.names.join(', ')}`, part: `is only in part about ${topics.names.join(', ')}`, none: 'is about none of its topics', unknown: topics.without === 'only_in_file' ? 'is only in a file that nobody could read here' : `could not be looked at (${topics.without})` }[topics.is] ?? topics.is
        return `what came in ${about}${topics.sure === null ? '' : ` (${topics.sure}, by ${topics.by})`}: ${next}`
      }
      case 'code.asked':
        return `runs a program in ${event.language === 'python' ? 'Python' : 'JavaScript'} in a sealed box${event.writtenBy === 'agent' ? `, which it wrote itself: ${valueText(event.program)}` : ''}`
      case 'code.ended': {
        const { result, limit, refusal, output: printed, errors, files } = event as unknown as { result: string; limit: string | null; refusal: string | null; output: string; errors: string; files: Array<{ name: string }> }
        const wrote = files.length === 0 ? '' : ` and wrote ${files.map(({ name }) => name).join(', ')}`
        if (result === 'done') return `the program ended${wrote}${printed.trim() === '' ? '' : `: ${valueText(printed.trim())}`}`
        if (result === 'refused') return `the program did not run (${refusal})`
        if (result === 'lost') return 'the box of the program broke'
        return `the program ${limit === null ? 'ended with an error' : `was broken off (${limit})`}${errors.trim() === '' ? '' : `: ${valueText(errors.trim())}`}`
      }
      case 'file.made':
        return `the program made the file ${event.name} (${Math.ceil(Number(event.size) / 1000).toLocaleString('en-US')} kB)`
      case 'file.written':
        if (event.drawn) return `a model made the picture ${event.name}, version ${event.version} (${event.drawn.width} × ${event.drawn.height} dots, ${Math.ceil(Number(event.size) / 1000).toLocaleString('en-US')} kB)`
        return event.isNew === true ? `wrote the file ${event.name}, version ${event.version} (${Math.ceil(Number(event.size) / 1000).toLocaleString('en-US')} kB)` : `the file ${event.name} is as it was, version ${event.version}`
      case 'file.not_written':
        return `did not write the file ${event.name}: ${event.misfits === 1 ? 'one value does' : `${event.misfits} values do`} not fit its shape`
      case 'sheet.made':
        return `${event.basedOn === null ? 'put' : 'changed'} ${event.kind === 'code' ? 'code' : `a ${event.kind}`} beside the chat (sheet ${event.sheet}, version ${event.version})`
      case 'action.asked':
        return `${event.tool.kind} ${event.tool.id} with ${valueText(event.input)}`
      case 'action.done': {
        const { notes = [], otherwise = [] } = event as { notes?: string[]; otherwise?: KeptThere[] }
        const there = otherwise.length > 0 ? `, and something else stands there: ${otherwise.map(keptText).join(', ')}` : ''
        return `done${output()}${there}${notes.length > 0 ? ` (${notes.join(' ')})` : ''}`
      }
      case 'action.refused':
        return `refused${why()}`
      case 'action.failed':
        return `failed${why()}`
      case 'action.unknown':
        return `nobody knows whether it happened${why()}. The Console lets somebody say what they found`
      case 'approval.asked':
        return `waits for a yes of ${roleText(event.role)}: ${event.title}`
      case 'approval.taken_back':
        return `${people[event.person as string] ?? event.person} took their ${event.said} back`
      case 'approval.said':
        // the word that ends it is told by the next event
        if (event.moreNeeded === 0 && event.goesAt) return `${people[event.person as string] ?? event.person} said yes, for ${event.goesAt}`
        return event.moreNeeded > 0 ? `${people[event.person as string] ?? event.person} said yes, and ${event.moreNeeded === 1 ? 'one more person has' : `${event.moreNeeded} more people have`} to` : null
      case 'approval.decided': {
        const by = (event.people as string[]).map((id) => people[id] ?? id).join(' and ')
        if (event.result === 'given') return `${by} said yes`
        if (event.result === 'refused') return `${by} said no${event.reason ? `: ${event.reason}` : ''}`
        return event.result === 'over' ? 'nobody said yes in time' : 'the approval is not needed any more'
      }
      case 'question.asked':
        return `waits for an answer of ${roleText(event.role)}: ${event.title}`
      case 'question.answered':
        return event.result === 'answered' ? `${people[event.person as string] ?? event.person} answered ${valueText(event.answer)}` : event.result === 'over' ? 'nobody answered in time' : 'the question is not needed any more'
      case 'content.checked':
        return event.verdict === 'pass' && !event.raisesApproval ? null : `the checks of the content ${event.verdict === 'refuse' ? 'refuse it' : 'want that a person says yes to what it does'}`
      case 'step.finished': {
        if (event.result === 'failed') return `failed${why()}`
        const text = event.result === 'done' ? output() : ''
        return text === '' ? null : `done${text}`
      }
      case 'step.retried':
        return `${people[event.person as string] ?? event.person} lets it run again`
      case 'run.repeated': {
        const [who, step, isNew] = [people[event.person as string] ?? event.person, (event.from as string[]).join(' › '), event.as === run.id]
        return isNew ? `repeats the run ${event.run} from the step ${step}, as ${who} wants it` : `${who} repeats this run from the step ${step}, as the run ${event.as}`
      }
      case 'run.tried_again': {
        const from = (event.from as string[]).join(' › ')
        return event.as === run.id ? `is try ${event.number} of the run ${event.run}${from && `, from the step ${from}`}` : `is tried again${from && ` from the step ${from}`}, as the run ${event.as}`
      }
      case 'case.came_again':
        if (event.v === 2) return `a letter came for this case that says nothing but thanks: ${valueText(event.input)}`
        if (event.v === 3) return 'the letter that this case has already came over another way as well: no second run begins'
        return `something else came for this case: ${valueText(event.input)}${event.waits ? '. The run waits until somebody has read it in the Console' : ''}`
      case 'case.looked_at':
        return `${people[event.person as string] ?? event.person} has read what came`
      case 'run.settled':
        return `${people[event.person as string] ?? event.person} says that nothing is left to do here: ${event.reason}`
      case 'steps.taken': {
        const { length } = event.steps as unknown[]
        return `has ${length === 1 ? 'the result of a step' : `the results of ${length} steps`} from the run ${event.run}`
      }
      case 'run.stopped':
        return `${people[event.person as string] ?? event.person} ${event.form === 'end' ? 'ended' : 'stopped'} the run: ${event.reason}`
      case 'run.continued':
        return `the run goes on: ${event.reason}`
      case 'run.finished':
        return `${event.result === 'overdue' ? 'the time is over' : event.result}${run.began === null ? '' : `, after ${((performance.now() - run.began) / 1000).toFixed(1)} s`}${costText(event.costUsd)}${isNothing(event.output) ? '' : `: ${valueText(event.output)}`}${event.result !== 'done' && problem?.message ? `: ${problem.message}` : ''}`
      default:
        return null
    }
  }
}

/** The tests that say how a workflow begins. Those of one agent, rule or action alone need no run. */
export const testsOfWorkflows = (pkg: AgentPackage): string[] => Object.values(pkg.tests).filter(({ workflow }) => workflow !== undefined).map(({ id }) => id).sort()

/** Starts a run, also of a case that has one, and in the name of the person when the workflow needs somebody. Gives its id. */
export async function startRun(person: Person, pkg: AgentPackage, workflow: string, input: unknown): Promise<string> {
  return (await person.call<{ runId: string }>('/api/v1/areas/:area/workflows/:workflow/runs', { method: 'POST', params: { workflow }, body: { input, package: pkg.manifest.name, trial: true, ...(personNeedOf(pkg, workflow) && { inMyName: true }) } })).runId
}

/** Starts a run with the input of a test. The model and the business systems are those of the settings, and not those that the test makes up. */
export async function startWith(developer: Person, pkg: AgentPackage, name: string, { takesFiles }: { /** The settings have `features: [files]`. */ takesFiles: boolean }): Promise<void> {
  const test = Object.hasOwn(pkg.tests, name) ? pkg.tests[name] : undefined
  const possible = testsOfWorkflows(pkg)
  if (test?.workflow === undefined) throw wrongUse(`${test ? `The test ${name} is not one of a workflow` : `There is no test ${name}`}. ${possible.length === 0 ? 'The package has none that starts a workflow: write one into tests/.' : `Those of workflows are ${listed(possible, 'test')}.`}`)
  try {
    await startRun(developer, pkg, test.workflow, await withFilesOfTest(developer, pkg, test, takesFiles))
  } catch (err) {
    if (!(err instanceof CommandError) || err.exit !== EXIT.problem) throw err
    const fields = (err.more.fields as Array<{ field: string; message: string }> | undefined) ?? []
    throw new CommandError(EXIT.problem, err.code, [`Nothing was started. ${err.message}`, ...fields.map(({ field, message }) => `tests/${name}.yaml, input.${field}: ${message}`)].join(' '))
  }
}
