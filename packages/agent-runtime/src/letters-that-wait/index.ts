/**
 * On Monday Anna writes that the lamp came broken, and on Tuesday another agent reminds her to pay for it (#2215, docs/agents/letters-that-wait.md). Each of the two has done its work well, and
 * nobody has told one of the other. So before something goes out that wants something from somebody, such as a reminder, a demand with a day or an advertisement, the Runtime looks
 * whether a letter of theirs still waits for its answer in other work. An agent hears it first. When it stays with it, and when a step of a workflow sends it, a person decides.
 */
import { wantedByName, type Wanted, wantsFromThem } from '@nexgile/agent-spec/wants-from-them'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import { signsIn } from '../content-checks/signs.ts'
import { type Approvals, type AskedOutside, type ContentChecks, type Json, type JsonObject, KINDS_FOR_WORK, type LetterWaits, type Question, type Refusal, type RunScope } from '../contracts/index.ts'
import { heardBefore } from '../gateway/heard.ts'
import { goesOut, staysHere } from '../gateway/of-others.ts'
import type { PreparedAction } from '../gateway/release.ts'
import type { SaidAmounts } from '../gateway/said-amounts.ts'
import { recordsWith } from '../how-to-reach/letters.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import type { ActionNames } from '../night-rest/reaches.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { addLetterWaiting, type AreaTx, getAttempt, type LetterWaiting, LETTERS_KEPT_MS, listLettersWaiting, listSentSince, sha256, type Store } from '../store/index.ts'
import { answersThem, type MarksOfLetter, marksOfAction } from './marks.ts'

export { marksOfLetter } from './marks.ts'
export { tellLetterWaits } from './told.ts'

export const LETTER_WAITS: Refusal = 'letter_waits'
/** Whoever decides reads so many of them. */
const MOST_SHOWN = 3

/** Who has written a letter, in digests that nobody can guess who has only a copy of the database. Two areas have nothing in common. */
class Marks {
  private readonly digests: ReturnType<typeof keyedDigests>
  constructor(keys: RuntimeKeys) {
    this.digests = keyedDigests(keys, 'letters that wait: digest')
  }
  /** With each key of the Runtime, that of the current one first. */
  of(areaId: string, form: string): string[] {
    return this.digests(sha256(JSON.stringify([areaId, form]))).map(({ digest }) => digest)
  }
}

/** Notes each letter with which a run begins, or that comes for one later. */
export class LettersToAnswer {
  private readonly marks: Marks
  constructor(keys: RuntimeKeys) {
    this.marks = new Marks(keys)
  }
  keep(tx: AreaTx, { who, numbers }: MarksOfLetter, place: { runId: string; number: number; writtenAt: Date; at: Date }): Promise<void> {
    const marks = [...who.map((form) => ({ form, isWriter: true })), ...numbers.map((form) => ({ form, isWriter: false }))].map(({ form, isWriter }) => ({ mark: this.marks.of(tx.area, form)[0]!, isWriter }))
    return addLetterWaiting(tx, { ...place, marks })
  }
}

export interface LettersThatWaitParts {
  store: Store
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  said: Pick<SaidAmounts, 'each'>
  approvals: Pick<Approvals, 'get'>
  questions: { get(areaId: string, questionId: string): Promise<Question | null> }
}
export interface WaitsAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  names: ActionNames
  /** `value`: with the true values. `shown`: with the signs of what is hidden. */
  input: { value: JsonObject; shown: JsonObject }
  /** On what the action rests. */
  observationIds: readonly string[]
  /** What the package says for this action. Left out: what it says decides. */
  rule?: 'ask' | 'send' | undefined
  /** The company has written this address into its package. */
  isNamed: (address: string) => boolean
  /** A person was asked about this very action, and their word is looked for after this. */
  isAnswered: boolean
  now: Date
  /** Today in the time zone of the workflow: `2027-01-05`. */
  today: string
}
export interface WaitsFit {
  shown: LetterWaits
  /** The agent has been told of each of these letters in this run. */
  isHeard: boolean
}
/** By which of them a letter was found. Null: by a number that stands in it. */
type Found = LetterWaiting & { who: readonly string[] | null }

export class LettersThatWait {
  private readonly marks: Marks
  constructor(private readonly parts: LettersThatWaitParts) {
    this.marks = new Marks(parts.keys)
  }

  /** Null: it wants nothing from them, or nothing of theirs waits for an answer, or this is the answer. */
  async look(asked: WaitsAsked): Promise<WaitsFit | null> {
    const { scope, tool, input, rule, isNamed, now } = asked
    if (rule === 'send' || staysHere(tool)) return null
    const wants = wantsOf(asked)
    if (wants.length === 0 && rule !== 'ask') return null
    const reached = marksOfAction(asked.names, input.value, isNamed)
    // a system that writes to a customer by their number: a record that the run has read says who that is
    const who = reached.who.length > 0 || reached.numbers.length === 0 ? reached.who : await this.behind(asked, reached.numbers)
    const byMark = new Map<string, readonly string[] | null>()
    for (const form of reached.numbers) for (const mark of this.marks.of(scope.areaId, form)) byMark.set(mark, null)
    for (const forms of who) for (const form of forms) for (const mark of this.marks.of(scope.areaId, form)) byMark.set(mark, forms)
    if (byMark.size === 0) return null

    const since = new Date(now.getTime() - LETTERS_KEPT_MS)
    const found = (await this.parts.store.inArea(scope.areaId, (tx) => listLettersWaiting(tx, [...byMark.keys()], { of: scope.runId, since }), 'letters_waiting.find')).flatMap(({ marks, ...one }): Found[] => {
      const isWriter = marks.map((mark) => byMark.get(mark)).find((forms) => forms != null) ?? null
      // whoever only stands in a letter of somebody else has not written it
      return isWriter !== null && !one.isWriter ? [] : [{ ...one, marks, who: isWriter }]
    })
    if (!found.some(({ isOwn }) => !isOwn)) return null
    const open = await this.unanswered(scope.areaId, found)
    // what answers a letter of theirs is an answer, whatever else it says
    if (open.some(({ isOwn }) => isOwn)) return null
    const letters = open.filter(({ isOwn }) => !isOwn)
    if (letters.length === 0) return null
    const shown: LetterWaits = {
      wants: wants.map(({ what, sentence }) => ({ what, sentence })),
      letters: letters.slice(0, MOST_SHOWN).map(({ number, now: run, writtenAt, who: isWriter }) => ({ runId: run.runId, workflow: run.workflow, number, writtenAt: writtenAt.toISOString(), stands: run.state === 'failed' || run.state === 'overdue' ? 'failed' : run.state === 'done' ? 'over' : 'open', by: isWriter === null ? 'number' : 'writer' })),
      more: Math.max(0, letters.length - MOST_SHOWN),
    }
    return { shown, isHeard: !asked.isAnswered && (await this.isHeard(asked, shown)) }
  }

  /** The addresses and telephones that stand beside one of these numbers in what the run has read. */
  private async behind({ scope, observationIds }: WaitsAsked, numbers: readonly string[]): Promise<string[][]> {
    const found = new Map<string, string[]>()
    for (const { by, value } of await this.parts.said.each(scope, observationIds)) {
      if (value === undefined || (by !== 'system' && by !== 'others')) continue
      for (const { forms } of recordsWith(await this.opened(scope, value), numbers)) for (const form of forms) if (!form.startsWith('number:')) found.set(form, [form])
    }
    return [...found.values()]
  }

  /** With the true values. What cannot be opened any more stays as it is. */
  private async opened<T extends Json>({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, value: T): Promise<T> {
    return signsIn(JSON.stringify(value)).length === 0 ? value : ((await this.parts.content.reveal({ areaId, caseId, value: value as Json, kinds: KINDS_FOR_WORK })).value as T)
  }

  /** Those to which their work has sent nothing since they came. */
  private async unanswered(areaId: string, letters: readonly Found[]): Promise<Found[]> {
    const { store, approvals, questions } = this.parts
    const { sent, attempts } = await store.inArea(areaId, async (tx) => {
      const sent = await listSentSince(tx, letters)
      const ids = [...new Set(sent.flatMap(({ kind, id }) => (kind === 'action' ? [id] : [])))]
      return { sent, attempts: new Map((await Promise.all(ids.map((id) => getAttempt(tx, id)))).flatMap((one) => (one === null ? [] : [[one.id, one] as const]))) }
    }, 'letters_waiting.sent')
    const inputs = new Map<string, { goesOut: boolean; input: Json }>()
    await Promise.all([...attempts].map(async ([id, { action, caseId, input }]) => {
      const sends = await this.opened({ areaId, caseId }, (await store.load(areaId, input)) as JsonObject)
      inputs.set(id, { goesOut: goesOut({ id: action, title: '' }, sends), input: sends })
    }))
    const asked = new Map<string, { goesOut: boolean; input: Json }>()
    await Promise.all(sent.filter(({ kind }) => kind !== 'action').map(async ({ kind, id }) => {
      const outside: AskedOutside | undefined = (await (kind === 'approval' ? approvals : questions).get(areaId, id))?.request.outside
      asked.set(id, { goesOut: outside !== undefined, input: (outside?.people ?? []).map(({ email }) => email) })
    }))
    return letters.filter(({ runId, number, who }) => !sent.some((one) => {
      const what = one.runId === runId && one.number === number ? (inputs.get(one.id) ?? asked.get(one.id)) : undefined
      return what !== undefined && answersThem(what, who)
    }))
  }

  /** Whether this run, or one above it, was told of each of these before. */
  private async isHeard(asked: WaitsAsked, { letters }: LetterWaits): Promise<boolean> {
    const heard = new Set((await heardBefore(this.parts, asked, LETTER_WAITS)).flatMap(toldIn))
    return letters.every((one) => heard.has(nameOf(one)))
  }
}

/** What it wants from whoever gets it. Where no text stands in the input, the names of the action and of its template say it. */
function wantsOf({ tool, input, today }: WaitsAsked): Wanted[] {
  const { texts } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input.shown)
  const written = texts.filter(({ text }) => /\S\s+\S/u.test(text)).map(({ text }) => text)
  const said = wantsFromThem(written, today)
  if (said.length > 0 || written.some((text) => text.length > A_TITLE)) return said
  const short = valuesIn(input.shown).filter((value) => /^[\p{L}\p{N}_. -]{3,80}$/u.test(value))
  const named = wantedByName([tool.id, tool.title, ...short], Object.keys(input.shown))
  return named === null ? [] : [named]
}
/** What is longer says itself what it wants. */
const A_TITLE = 120
const valuesIn = (value: Json): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(valuesIn) : [])

const nameOf = ({ runId, number }: Pick<LetterWaits['letters'][number], 'runId' | 'number'>): string => `${runId}/${number}`
/** What the record keeps of it, by which it is known the next time. */
export const letterWaitsDetails = ({ letters }: LetterWaits): JsonObject => ({ letters: letters.map(nameOf) })
function toldIn(details: Json | undefined): Json[] {
  return typeof details === 'object' && details !== null && !Array.isArray(details) && Array.isArray(details.letters) ? details.letters : []
}
/** Whether whoever has said yes has read of each letter that waits now. */
export const isReadOf = (now: LetterWaits, read: LetterWaits | null): boolean => read !== null && now.letters.every((one) => read.letters.some((other) => nameOf(other) === nameOf(one)))
