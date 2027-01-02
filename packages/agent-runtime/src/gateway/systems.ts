/**
 * The only place that calls a business system. It gives the connector what the package says about the call, takes no answer
 * that does not fit, and lets no call last longer than it may.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { evaluate, evaluateCondition, evaluateValue, type ExprValues, type RunPerson } from '@nexgile/agent-spec/expr'
import { type DataSchema, fitAnswer, sentData } from '@nexgile/agent-spec/schema'
import { KINDS_FOR_WORK, type AnsweredBack, type AnsweredSince, type AppointmentTimes, type ApprovedVersion, type AskReason, type AskedBack, type AskedDatabase, type CameBackThen, type ContentAbout, type ContentAnswer, type Exchange, type FoundDocument, type FoundWrite, type Heard, isBusy, type Json, type JsonObject, type LeavesRecord, type MetFile, NotNow, type OwnWrite, type PersonalFields, type PlacedFile, placeOfFile, type ReadUse, type RowsInto, type RunEvent, type RunScope, type SentBefore, type SentFile, type ShownBefore, type ToolCall, type TakeFile, type Time, type ToolConnector, type ToolOutcome, WAKE_WITHIN_MS } from '../contracts/index.ts'
import { whoseTexts, withTextsOf } from '../classes/index.ts'
import { LABELS, signsIn } from '../content-checks/signs.ts'
import { asWritten, eachText } from '../content-checks/stands-in.ts'
import { NoRoom } from '../engine/large.ts'
import { filePlaces } from '../files/index.ts'
import { keptInAnswer } from '../files/in-answer.ts'
import { type Evidence, untilItAnswers } from '../ledger/index.ts'
import type { Sources } from '../connectors/across/index.ts'
import { AGAIN_MS } from '../connectors/deadline.ts'
import { SETTINGS_AWAY } from '../connectors/failure.ts'
import { plainWithinMs } from '../connectors/http/plain.ts'
import { isKnowledgeAccount } from '../connectors/knowledge/account.ts'
import type { AskedOperation } from '../connectors/sql/operation.ts'
import { isKeyAway } from '../keys/not-here.ts'
import { isAway, madeSaveable, StoreError } from '../store/index.ts'
import { cleanedValue } from '../secrets/without.ts'
import { notForTests } from '../tries/not-for-tests.ts'
import { BY_SYSTEM, changesOf } from './events.ts'
import { OwnTime } from './own-time.ts'
import type { Accounts, GatewayParts, LinksToFiles } from './parts.ts'
import { BEGIN_WITHIN_MS } from '../workers/index.ts'
import type { PreparedAction, PreparedRead } from './release.ts'
import { keptThere, notThereWords } from './kept-otherwise.ts'
import { lacksOf } from './of-person.ts'
import { isSignInRefused } from './sign-ins.ts'

/** How long a read may take, its repeats included. */
export const READ_WITHIN_MS = 30_000
/** One part of a question over several sources, and the question as a whole: some of its parts wait for others. */
const PART_WITHIN_MS = 60_000
const ACROSS_WITHIN_MS = 120_000
/** How long a source may take to say what its tables are like. */
const ABOUT_WITHIN_MS = 15_000
/** How long the call of an action may take. */
export const WRITE_WITHIN_MS = 60_000
/** A browser has to be started, and then it does up to twenty steps. */
export const BROWSE_WITHIN_MS = 90_000
/** A function of an action worker has this time from its begin, and waits for a worker on top of it. */
const whole = ({ connection, operation }: Pick<PreparedRead, 'connection' | 'operation'>, ms: number): number => plainWithinMs(operation) ?? (connection.kind === 'web' && 'browse' in operation ? BROWSE_WITHIN_MS : ms + (connection.kind === 'worker' ? BEGIN_WITHIN_MS : 0))
export const writeWithinMs = (tool: PreparedAction): number => whole(tool, WRITE_WITHIN_MS)
/** A connector ends its call by itself. When it does not, nobody waits longer than this after the time is over. */
const GRACE_MS = 5_000

/** `shown` is what an agent, the record and an observation get: with signs in place of hidden values. Null: a check refuses to show anything. */
export type Seen = { kind: 'done'; output: Json; shown: { value: Json } | null; version: string | null; notes: string[]; at: string; documents: FoundDocument[]; used?: ReadUse; leaves?: LeavesRecord; met?: readonly MetFile[] } | NotDone
/** `said`: the system has said it, and no rule of ours: `message` begins with these words, which can hold anything. */
type NotDone = Exclude<ToolOutcome, { kind: 'done' }> & { said?: string; /** Of several sources: the connection whose one gave no rows. */ source?: string }
/** `isOurs`: a rule here said no before anything left, and the system was not asked. */
type Called = ToolOutcome & { isOurs?: true }

/** For whom something is asked, and who gets to know what the checks of the content found. When that cannot be noted, `note` rejects. */
export interface Asking {
  scope: RunScope
  requestKey: string
  /** The name of the package. Left out: nobody notes what its answers are like. */
  package?: string
  /** The agent that asks, or null for a step of the workflow. */
  agentId?: string | null
  /** What is not in here is not called. */
  accounts: Accounts
  /** For the try of a draft: a connection that is not for tests is not called. */
  onlyForTests: boolean
  /** A person tries this action by itself and looks at what comes back: what its system says is enough (`tries/draft.ts`). */
  isAlone?: boolean
  /** `ToolCall.isNeeded`: whether something has happened that has left already. */
  isNeeded?: true
  /** `RunFacts.passOn` */
  passOn?: ToolCall['passOn'] | null
  /** For the checks of what the system gives back. */
  about?: ContentAbout
  /** What it is given, with the signs in it: a value that a step has opened, and that the system says again, gets its sign again. */
  sent?: Json
  signal: AbortSignal
  note(answer: ContentAnswer): Promise<void>
  /** What was hidden before a call left, beside what the rules of the area say. */
  noteTold?(answer: ContentAnswer): Promise<void>
  /** Writes down what was said to an agent of another platform and what it said. `connection`: as the package calls it. */
  exchanged?(connection: string, exchange: Exchange): Promise<void>
  /** Writes down which files leave with a call, before anything leaves. When that cannot be noted, it rejects. */
  sends(connection: string, attemptId: string | null, files: ReadonlyArray<SentFile & { until?: Date }>): Promise<void>
  /** Writes down where a file of the case is now over there, or that one is gone there, with what the area hides hidden. */
  tellsPlace(attemptId: string | null, event: Extract<RunEvent, { type: 'file.placed' | 'file.taken_away' }>): Promise<void>
  /** Of an action: notes which files over there it has put there. `connection`: of the area. */
  meets?(connection: string, files: readonly MetFile[]): Promise<void>
  /** Only of the call itself, and of no check beside it. */
  back?: Back
  /** The same: the run can wait for days until the system is done. */
  mayWait?: true
  /** As in `ActionRequest`. */
  retries?: number
  /** The person for whom the run works, for a tool that says something of them. Left out: nobody. */
  person?(): Promise<RunPerson | null>
  /** For a question in plain language: writes down the query that has gone to the database. */
  asked?(asked: AskedDatabase): Promise<void>
  /** For a call that a schedule makes by itself: writes down what came back, with what the area hides hidden. */
  heard?(heard: HeardCall): Promise<void>
}

/** One plain call. `status` and `begins` are null when no answer came, and `code` is null when it is the expected one. */
export interface HeardCall extends Omit<Heard, 'status'> {
  at: Date
  status: number | null
  code: string | null
}

/** For a system that can ask something back before it does the work. */
export interface Back {
  /** What people have answered so far, the first round first, with the true values. */
  answers: readonly AnsweredBack[]
  /** `ToolCall.isAskedAnew` */
  isAskedAnew?: true
  /** Keeps the next question, so that a person gets it. Gives the words why nobody can be asked, or null. */
  keep(asks: AskedBack): Promise<string | null>
  /** What stands behind the question, for an agent that answers it by itself. */
  wordsFor?(asks: AskedBack): string
}

/** What `across` needs of whoever knows the question. */
export interface AcrossWork {
  sourceOf(connection: string): PreparedRead
  /** Writes down the query that has gone to one source. */
  asked(source: PreparedRead, operation: AskedOperation, part: string, sent: AskedDatabase): Promise<void>
  work(sources: Sources, signal: AbortSignal): Promise<{ outcome: ToolOutcome; failed: string | null }>
}

/** What the call of an action needs beside what the package says. */
type WriteCall = Pick<ToolCall, 'input' | 'forPerson' | 'attemptId' | 'key' | 'expectVersion' | 'memory' | 'agreed' | 'aiWords' | 'below' | 'lastMet'>
/** `ToolConnector.shows` */
interface ShownNow {
  kind: 'done'
  output: ShownBefore
  shown: ShownBefore | null
}
/** One action that went out, for whoever asks whether it came back. */
export interface SentLetter {
  asking: Asking
  tool: PreparedAction
  /** With its true values. */
  input: JsonObject
  forPerson: string | null
  write: OwnWrite & { attemptId: string }
}
/** What nobody could see, and why. */
export type NotSeen = NotDone | (Refusal & { said?: undefined })
type NotSent = Extract<ToolOutcome, { kind: 'not_sent' }>
type Refusal = Extract<ToolOutcome, { kind: 'refused' }>
/** What the read of a check can show. */
type CheckEvidence = Exclude<Evidence, { saw: 'at_work' }>
type Parts = Pick<GatewayParts, 'acrossWithinMs' | 'answers' | 'aroundCalls' | 'cameAlong' | 'clock' | 'connectors' | 'content' | 'fileLinks' | 'filesToSend' | 'log' | 'signIns' | 'trySystems' | 'uses' | 'whyNotTo'> & { facts: Pick<GatewayParts['facts'], 'isForTests'> }

export class Systems {
  constructor(private readonly parts: Parts) {}

  /** Whether a draft that somebody tries may call this connection: it is for tests itself, or a system is made for each try. */
  async isForTries(areaId: string, account: string): Promise<boolean> {
    return this.parts.trySystems?.has(areaId, account) === true || this.parts.facts.isForTests(areaId, account)
  }

  /**
   * Why the settings of the area have nothing now that can speak with this system (`isThere: false`), or what of these operations an administrator
   * has not opened there. Null: nothing stands against it.
   */
  async whyNot({ scope: { areaId, runId }, accounts, onlyForTests }: Asking, { name, kind }: PreparedRead['connection'], operations: ReadonlyArray<{ operation: JsonObject; way: 'read' | 'write' }>): Promise<{ isThere: boolean; message: string; isOfClass?: true } | null> {
    const account = accounts.get(name)
    if (account === undefined || (onlyForTests && this.parts.trySystems?.has(areaId, account))) return null
    const connector = await this.parts.connectors.of(areaId, account)
    if (!connector) return { isThere: false, message: notSetUp(name, account) }
    if (connector.kind !== kind) return { isThere: false, message: otherKind(name, connector.kind, kind) }
    const [message] = operations.flatMap(({ operation, way }) => connector.notAllowed?.(operation, way) ?? [])
    if (message !== undefined) return { isThere: true, message }
    const ofClass = await this.whyNotOfClass(areaId, runId, account)
    return ofClass === null ? null : { isThere: true, message: ofClass, isOfClass: true }
  }

  /** Why nothing of this case may go to this system, because of a class such as PROTECTED. Null: it may. A knowledge base is a part of the Runtime. */
  private async whyNotOfClass(areaId: string, runId: string, account: string): Promise<string | null> {
    return isKnowledgeAccount(account) ? null : ((await this.parts.whyNotTo?.(areaId, { runId }, account)) ?? null)
  }

  /** One read. Rejects when the content of the answer cannot be checked. `onlyPages`: for a decision, the approved documents that may be in the answer. */
  async read(asking: Asking, tool: PreparedRead, input: JsonObject, forPerson: string | null, onlyPages?: readonly ApprovedVersion[], records?: ToolCall['records']): Promise<Seen> {
    const outcome = await this.call('read', asking, tool, { input, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: whole(tool, READ_WITHIN_MS), ...(onlyPages && { onlyPages }), ...(records && { records }) })
    return this.seenIn(asking, tool, outcome, onlyPages)
  }

  /** One question to a source beside a search, for the records that the documents name. Its rows go to `rowsInto`, and the outcome holds none of them. */
  rowsOf(asking: Asking, tool: PreparedRead, forPerson: string | null, rowsInto: RowsInto): Promise<Called> {
    return this.call('read', asking, tool, { input: {}, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: READ_WITHIN_MS, rowsInto })
  }

  /**
   * A question over several sources (docs/agents/questions-across.md). For what stands around the calls, and for whoever gets the answer, it is one read. Each source is asked with a call of its
   * own, which goes the way of every call. `sourceOf`: this read, as the source of a connection gets it.
   */
  async across(asking: Asking, tool: PreparedRead, input: JsonObject, forPerson: string | null, { sourceOf, asked, work }: AcrossWork): Promise<Seen> {
    const { aroundCalls, acrossWithinMs: withinMs = ACROSS_WITHIN_MS } = this.parts
    const given = { input, attemptId: null, key: null, expectVersion: null }
    const to = await this.wayTo(asking, tool, { ...given, forPerson: null, timeoutMs: withinMs })
    if ('code' in to) return { ...(await this.saidNo(asking, { ...to, isOurs: true })), source: tool.connection.name }
    const signal = AbortSignal.any([asking.signal, AbortSignal.timeout(withinMs + (to.call.wakeMs ?? 0))])
    const sources: Sources = {
      about: async (connection, tables, ends) => {
        const one = sourceOf(connection)
        const way = await this.wayTo({ ...asking, signal: ends }, { ...one, operation: {} }, { ...given, forPerson: null, timeoutMs: ABOUT_WITHIN_MS }, false)
        if ('code' in way) return { ...way, isOurs: true }
        const { connector, call: { areaId, connection: account, timeoutMs, wakeMs } } = way
        if (!connector.forParts) return { kind: 'refused', code: 'no_parts', message: 'Nobody can ask it for a part of a question over several sources.' }
        const about = await this.inTime({ signal: ends }, one, way.call, () => connector.forParts!({ areaId, connection: account, timeoutMs, ...(wakeMs !== undefined && { wakeMs }), tables: tables as unknown as JsonObject[] }, ends))
        if ('kind' in about) await this.tellIfRefused(asking, way.call, about)
        return about
      },
      ask: (connection, part, operation, rowsInto, ends) => {
        const one = { ...sourceOf(connection), operation: operation as unknown as JsonObject }
        return this.call('read', { ...asking, signal: ends, asked: (sent) => asked(one, operation, part, sent) }, one, { ...given, forPerson: personOf(one, forPerson), timeoutMs: PART_WITHIN_MS, rowsInto })
      },
    }
    let source: string | null = null
    const send = async (): Promise<ToolOutcome> => {
      const { outcome, failed } = await work(sources, signal)
      source = failed
      return outcome
    }
    const outcome = asNotSent(await this.inTime(asking, tool, to.call, () => (aroundCalls ? aroundCalls('read', to.call, send) : send())))
    const seen = await this.seenIn(asking, tool, source === null && outcome.kind !== 'done' ? { ...outcome, isOurs: true } : outcome)
    return seen.kind === 'done' || source === null ? seen : { ...seen, source }
  }

  /** What an outcome is for whoever asked: in the shape that the package says, and with what the area hides hidden. */
  private async seenIn(asking: Asking, tool: PreparedRead, outcome: Called, onlyPages?: readonly ApprovedVersion[]): Promise<Seen> {
    if (outcome.kind !== 'done') {
      if (!outcome.isOurs) this.noteAnswer(asking, tool, outcome)
      return this.saidNo(asking, outcome)
    }
    // one that does not tell its documents has not heard that only some of them may be used
    if (onlyPages && !outcome.documents) return { kind: 'refused', code: 'no_documents', message: `The connection "${tool.connection.name}" cannot say which documents it gives, so nothing of it can be used for a decision.` }
    if (tool.needsAll && outcome.more) return { kind: 'refused', code: 'not_all', message: `There are more than the ${String(tool.operation.limit)} that the read "${tool.id}" lets through, and it needs all of them, so nothing goes on with a part. Ask for less at once, or raise its "limit".` }
    const fits = fitAnswer(tool.output, outcome.output)
    if (!fits.ok) {
      const other = { kind: 'not_known', code: 'wrong_shape', message: `The answer of the system has another shape than the read "${tool.id}" says: ${whereOf(fits.problems)}` } as const
      this.noteAnswer(asking, tool, other)
      return other
    }
    this.noteAnswer(asking, tool, { kind: 'done', output: fits.value })
    const { version, at, notes, more, used, leaves, personal, met } = outcome
    const [shown, documents] = [await this.shown(asking, fits.value, personal), await this.documents(asking, outcome.documents ?? [])]
    return { kind: 'done', output: fits.value, shown: documents && shown, version, at, notes: wordsFrom(more ? ['There is more than this: a limit cut it.', ...notes] : notes), documents: documents ?? [], ...(used && { used }), ...(leaves && { leaves }), ...(met && { met }) }
  }

  /** What stands in a try in place of the answer of a system: nothing is called. It comes from outside like every answer, so it is looked at like one. */
  async pinned(asking: Asking, tool: PreparedRead, output: Json): Promise<Seen> {
    const fits = fitAnswer(tool.output, output)
    if (!fits.ok) return { kind: 'not_known', code: 'wrong_shape', message: `The pinned answer has another shape than the read "${tool.id}" says: ${whereOf(fits.problems)}` }
    return { kind: 'done', output: fits.value, shown: await this.shown(asking, fits.value), version: null, at: this.parts.clock.now().toISOString(), notes: [], documents: [] }
  }

  /**
   * One document as it is now, without its text: null when it is not there, or this person may not read it. It is a call as any other one, so
   * what stands around the calls sees it as a read of this one document.
   */
  async document(asking: Asking, tool: PreparedRead, page: string, forPerson: string | null): Promise<{ kind: 'done'; document: FoundDocument | null } | Exclude<Seen, { kind: 'done' }>> {
    const to = await this.wayTo(asking, tool, { input: {}, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: whole(tool, READ_WITHIN_MS) }, false)
    if ('code' in to) return to
    const { connector } = to
    if (!connector.document) return { kind: 'refused', code: 'no_documents', message: `The connection "${tool.connection.name}" cannot look at one document.` }
    const { areaId, connection, timeoutMs, from } = to.call
    const call: ToolCall = { ...to.call, operation: { document: page }, outputSchema: null }
    const send = async (): Promise<ToolOutcome> => {
      const outcome = await connector.document!({ areaId, connection, forPerson, timeoutMs, page, withText: false, ...(from && { from }) }, asking.signal)
      return outcome.kind === 'done' ? { kind: 'done', output: null, at: outcome.at, version: null, more: false, notes: [], documents: outcome.document ? [outcome.document] : [] } : outcome
    }
    const { aroundCalls } = this.parts
    const outcome = asNotSent(await this.inTime(asking, tool, call, () => (aroundCalls ? aroundCalls('read', call, send) : send())))
    this.noteUse(asking, call, outcome)
    await this.tellIfRefused(asking, call, outcome)
    return outcome.kind === 'done' ? { kind: 'done', document: outcome.documents?.[0] ?? null } : { ...outcome, message: await this.words(asking, outcome.message) }
  }

  /** Names and texts of documents come from outside, as the answer does. Null: a check refuses to show them. */
  private async documents(asking: Asking, documents: readonly FoundDocument[]): Promise<FoundDocument[] | null> {
    if (documents.length === 0) return []
    const texts = documents.map(({ title, address, parts }) => ({ title, address, parts: parts.map(({ place, text }) => ({ place, text })) }))
    const shown = await this.shown(asking, texts)
    return shown && documents.map((one, i) => ({ ...one, ...(shown.value as typeof texts)[i]! }))
  }

  /** The call of an action. */
  async write(asking: Asking, tool: PreparedAction, call: WriteCall): Promise<Evidence> {
    let isWholeProof = false
    const outcome = await this.leavesNoTrace(asking, tool, call.input).then((is) => ((isWholeProof = is), this.call('write', asking, tool, { ...call, timeoutMs: writeWithinMs(tool) }))).catch((err: unknown): NotSent => {
      // its connector is found in the database, before anything leaves. What goes wrong later does not come here: see `inTime`
      if (!isAway(err)) throw err
      return { kind: 'not_sent', code: SETTINGS_AWAY, message: `The settings of the connection "${tool.connection.name}" cannot be read at the moment.` }
    })
    if (outcome.kind === 'done') return { saw: isWholeProof ? 'happened' : 'said_done', output: await this.answerOf(asking, tool, outcome), notes: wordsFrom(outcome.notes), ...(outcome.things && { things: outcome.things }) }
    if (outcome.kind === 'not_known' && outcome.waitsFor !== undefined) return atWork(outcome.waitsFor, outcome.waitsUntil)
    if (!('isOurs' in outcome && outcome.isOurs)) this.noteAnswer(asking, tool, outcome)
    // nobody hears this question again when it gets lost here
    const said = { code: outcome.code, message: await untilItAnswers({ clock: this.parts.clock, signal: asking.signal }, async () => (await this.wordsOf(unhurried(asking), outcome)).message) }
    return outcome.kind === 'not_known' ? { saw: 'unclear', ...said, ...(outcome.clearInMs !== undefined && { clearInMs: outcome.clearInMs }) } : { saw: 'not_happened', ...said, ...(outcome.kind === 'refused' ? { details: outcome.restsOn ? { ...BY_SYSTEM, changes: changesOf(outcome.restsOn) } : BY_SYSTEM } : { notArrived: true as const }), ...(outcome.ofAttempt && { ofAttempt: true as const }) }
  }

  /**
   * Looks for the work of an attempt by its number, when the connector leaves one beside a record. Null: it does not, or nothing is there
   * now. Then the check of the package decides, because somebody may have taken the number away. When it is `unclear`, the check can only show
   * that it has happened: the search that does not know what is new may be the same one. It decides too while something stands around
   * the calls: a recording would not hold this look, and its replay must not reach the system. Of an agent of another platform this look is
   * how its answer comes at all, so there it goes the way of every call.
   */
  async find(asking: Asking, tool: PreparedAction, call: WriteCall): Promise<Evidence | null> {
    const { aroundCalls } = this.parts
    if (aroundCalls && tool.connection.kind !== 'a2a') return null
    const way = await this.wayTo(asking, tool, { ...call, timeoutMs: READ_WITHIN_MS })
    if ('code' in way || !way.connector.findWrite) return null
    const { connector } = way
    const told = await this.told(asking, connector, way.call)
    if ('code' in told) return null
    const found = await this.inTime<FoundWrite | null>(asking, tool, way.call, async () => {
      const send = () => connector.findWrite!(told, asking.signal)
      return aroundCalls ? foundIn(await aroundCalls('write', way.call, async () => outcomeOf(await send()))) : send()
    })
    if (found && 'exchange' in found) await this.exchanged(asking, tool, found.exchange)
    if (found?.kind === 'not_known' && found.waitsFor !== undefined) return atWork(found.waitsFor, found.waitsUntil)
    if (found?.kind === 'not_known' && 'cannotTell' in found && found.cannotTell) return { saw: 'unclear', code: found.code, message: found.message, ...(found.mayBeAPart && { mayBeAPart: true }) }
    // that is the answer to the call itself, so no look can say anything else
    if (found?.kind === 'refused') return { saw: 'not_happened', code: found.code, message: await untilItAnswers({ clock: this.parts.clock, signal: asking.signal }, async () => (await this.wordsOf(unhurried(asking), found)).message), details: BY_SYSTEM, ofAttempt: true }
    // a check of the package can take a part of it for the whole
    if (found?.kind === 'not_found' && found.goesOn) return { saw: 'not_happened', code: 'not_whole', message: 'A part of this is done, and the rest is not there yet.', goesOn: true }
    if (found?.kind !== 'found' && found?.kind !== 'answered') return null
    const kept = found.kind === 'answered' && found.files ? await this.withFiles(asking, tool, found, way.call) : found
    if (found.kind === 'found') await this.tellPlace(asking, tool, way.call, found)
    if (found.kind === 'found') await this.tellMet(asking, way.call, found.met)
    const seen = { output: await this.answerOf(asking, tool, { output: kept.output ?? null }), notes: wordsFrom(kept.notes) }
    return found.kind === 'found' ? { saw: 'happened', times: found.times, ...seen, ...(found.things && { things: found.things }) } : { saw: 'said_done', ...seen }
  }

  /**
   * Reads the result back with the `check` of the action. Whatever goes wrong at the system proves nothing. It rejects when the settings of the
   * connection cannot be read now, because then nobody was asked.
   */
  async look(...asked: Parameters<Systems['lookAndShow']>): Promise<Evidence> {
    return (await this.lookAndShow(...asked)).evidence
  }

  /** `shown`: the whole answer of the read, also when it does not show the action. For the gateway alone. `signed`: the same with signs in place of hidden values, null when a check lets nobody see it. */
  async lookAndShow(asking: Asking, tool: PreparedAction, input: JsonObject, forPerson: string | null, run: NonNullable<ExprValues['run']>): Promise<{ evidence: CheckEvidence; shown: Json; signed: Json }> {
    const { check } = tool
    const unclear = (code: string, message: string) => ({ evidence: { saw: 'unclear' as const, code, message }, shown: null, signed: null })
    if (await this.leavesNoTrace(asking, tool, input)) return { evidence: { saw: 'unclear', code: 'no_trace', message: 'This system shows no program afterwards what was done there. A person has to look.', forGood: true }, shown: null, signed: null }
    const filled = check.with ? evaluateValue(check.with, { input, run }) : null
    if (filled && !filled.ok) return unclear('check_failed', `The input of the check cannot be made: ${filled.problem.message}`)
    // without "with", the fields of the same name are taken
    const names = Object.keys(check.read.input.properties)
    const question = filled ? (filled.value as JsonObject) : Object.fromEntries(Object.entries(input).filter(([name]) => names.includes(name)))
    const seen = await this.read(asking, check.read, question, personOf(check.read, forPerson))
    if (seen.kind === 'not_sent' && seen.code === SETTINGS_AWAY) throw new StoreError('unreachable', seen.message)
    if (seen.kind !== 'done') return unclear(seen.code, `The read "${check.read.id}" gave no answer: ${seen.message}`)
    const result = evaluateCondition(check.expect, { input, output: seen.output, run })
    if (!result.ok) return unclear('check_failed', `The check of the action cannot be decided: ${result.problem.message}`)
    // what somebody reads with their own access is for nobody else, so only the names of the fields are told
    const signed = personOf(check.read, forPerson) === null ? (seen.shown?.value ?? null) : null
    const kept = keptThere({ input: tool.input, expect: check.expect.expr, same: check.same, mayDiffer: check.mayDiffer }, { input, output: seen.output, run }, signed, { timeZone: run.timeZone, isDone: result.value })
    const otherwise = (kept.fields.length > 0 || kept.whole.length > 0) && asking.package !== undefined ? { otherwise: { package: asking.package, connection: asking.accounts.get(tool.connection.name) ?? tool.connection.name, ...kept } } : {}
    if (!result.value) return { evidence: { saw: 'not_happened', code: 'not_there', message: `The read "${check.read.id}" does not show it.${notThereWords(kept.fields)}`, ...otherwise }, shown: seen.output, signed: seen.shown?.value ?? null }
    const counted = check.times ? evaluate(check.times, { input, output: seen.output, run }) : null
    if (counted && !counted.ok) return unclear('check_failed', `The check of the action cannot count how often it happened: ${counted.problem.message}`)
    const times = Math.max(1, Number(counted?.value ?? 1))
    // the answer to the call says more. When it was lost, the check may hold the same fields
    return { evidence: { saw: 'happened', times, output: tool.output && seen.shown ? fitted(tool.output, theOne(tool.output, seen.shown.value)) : null, notes: seen.notes, ...otherwise }, shown: seen.output, signed: seen.shown?.value ?? null }
  }

  /** `ToolConnector.leavesNoTrace` */
  private async leavesNoTrace({ scope: { areaId }, accounts, isAlone }: Asking, { connection, operation }: PreparedAction, input: JsonObject): Promise<boolean> {
    if (isAlone) return true
    const account = accounts.get(connection.name)
    return account !== undefined && (await this.parts.connectors.of(areaId, account))?.leavesNoTrace?.(operation, input) === true
  }

  /** What the run waits for when the system is an action worker and none is there; null when the call can leave. `ToolConnector.workerFor` */
  async workerFor(asking: Asking, tool: PreparedRead | PreparedAction, input: JsonObject, isBusy: boolean): Promise<string | null> {
    if (tool.connection.kind !== 'worker') return null
    const to = await this.wayTo(asking, tool, { input, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 0 })
    // whatever is wrong here, the call itself says it better
    if ('code' in to || !to.connector.workerFor) return null
    const { areaId, connection, operation, outputSchema, from, input: sent } = to.call
    return to.connector.workerFor({ areaId, connection, operation, input: sent, outputSchema, from: from!, way: tool.kind === 'read' ? 'read' : 'write', isBusy })
  }

  /** Whether an action changes the very record that a read gives, by the word of its connector. */
  async isSameRecord({ scope: { areaId }, accounts }: Asking, read: { tool: PreparedRead; input: JsonObject; person: RunPerson | null }, action: { tool: PreparedAction; input: JsonObject; person: RunPerson | null }): Promise<boolean> {
    const account = accounts.get(action.tool.connection.name)
    if (account === undefined || accounts.get(read.tool.connection.name) !== account) return false
    const connector = await this.parts.connectors.of(areaId, account)
    const [asked, sent] = [sentData(read.tool.input, read.input), sentData(action.tool.input, action.input)]
    if (!connector?.isSameRecord || !asked.ok || !sent.ok) return false
    return connector.isSameRecord({ operation: read.tool.operation, input: asked.value as JsonObject, ...(read.person && { person: read.person }) }, { operation: action.tool.operation, input: sent.value as JsonObject, ...(action.person && { person: action.person }) })
  }

  /** That it happened must not be lost with its answer: an answer that nobody can use becomes none. */
  private async answerOf(asking: Asking, tool: PreparedAction, { output, personal }: Pick<Extract<ToolOutcome, { kind: 'done' }>, 'output' | 'personal'>): Promise<Json> {
    if (!tool.output) {
      this.noteAnswer(asking, tool, { kind: 'done', output: {} })
      return null
    }
    const fits = fitAnswer(tool.output, output)
    // an order that is taken and done later has no answer yet
    if (output !== null) this.noteAnswer(asking, tool, fits.ok ? { kind: 'done', output: fits.value } : { kind: 'not_known', code: 'wrong_shape', message: `The answer of the system has another shape than the action "${tool.id}" says: ${whereOf(fits.problems)}` })
    if (!fits.ok) {
      this.parts.log.warn('action_answer_does_not_fit', { action: tool.id, problem: whereOf(fits.problems) })
      return null
    }
    try {
      // nobody can ask the system for this answer again, so a database that is away for a moment must not make it lost
      return (await untilItAnswers({ clock: this.parts.clock, signal: asking.signal }, () => this.shown(unhurried(asking), fits.value, personal)))?.value ?? null
    } catch (err) {
      this.parts.log.warn('action_answer_not_checked', { action: tool.id, problem: errorName(err) })
      return null
    }
  }

  private async saidNo(asking: Asking, outcome: Exclude<Called, { kind: 'done' }>): Promise<NotDone> {
    const { isOurs, ...told } = outcome
    const { message, said } = await this.wordsOf(asking, told)
    return { ...told, message, ...(!isOurs && said !== undefined && { said }) }
  }

  /** The words of an outcome. When the system asks something back, its question is kept first, so that a person gets it. `said`: those of the system, with which `message` begins. */
  private async wordsOf(asking: Asking, outcome: { message: string; asks?: AskedBack }): Promise<{ message: string; said?: string }> {
    const { asks } = outcome
    if (asks && asking.back) {
      // `state` is for the system alone and nobody reads it, so it stays as it came
      const requests = await this.shown(asking, asks.requests)
      const why = requests ? await asking.back.keep({ ...asks, requests: requests.value as AskedBack['requests'] }) : 'A check of the content refuses what the system asks back, so nobody can answer it.'
      if (why !== null) return { message: why }
    }
    const words = await this.words(asking, outcome.message)
    return { message: asks && asking.back?.wordsFor ? `${words} ${asking.back.wordsFor(asks)}` : words, said: words }
  }

  /** What a system wrote goes to a model and into the record, so it is checked as everything from outside. */
  private async words(asking: Asking, text: string): Promise<string> {
    const shown = await this.shown(asking, text).catch(() => null)
    // the code of the outcome says enough
    return typeof shown?.value === 'string' ? shown.value : 'The words of the system are left out.'
  }

  private async shown({ scope, about, signal, note, sent }: Asking, value: Json, personal?: PersonalFields): Promise<{ value: Json } | null> {
    const answer = await this.parts.content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value, about, ...(sent !== undefined && { sent }), ...(personal && { personal }) }, signal)
    await note(answer)
    return answer.verdict === 'refuse' ? null : { value: answer.value }
  }

  private async call(way: 'read' | 'write', asking: Asking, tool: PreparedRead | PreparedAction, given: WriteCall & Pick<ToolCall, 'timeoutMs' | 'onlyPages' | 'rowsInto' | 'records'>): Promise<Called> {
    const to = await this.wayTo(asking, tool, given)
    if ('code' in to) return { ...to, isOurs: true }
    // the rows of a part are in no outcome, so nobody can write them down or play them again. What stands around the calls stands around the whole question
    const aroundCalls = given.rowsInto ? undefined : this.parts.aroundCalls
    const inside = await this.told(asking, to.connector, to.call)
    if ('code' in inside) return { ...inside, isOurs: true }
    const links = await this.linksOf(asking, tool, to, way)
    if (links === null) return { kind: 'not_sent', code: 'no_links', message: NO_LINKS }
    if (to.leaves.length > 0) await asking.sends(tool.connection.name, to.call.attemptId, to.leaves.map((file) => ({ ...file, ...links.get(file.id) })))
    const told = links.size === 0 ? inside : { ...inside, files: new Map([...inside.files!].map(([id, file]) => [id, links.has(id) ? { ...file, link: links.get(id)!.address } : file])) }
    // what stands around the calls sees the true values, as with every other system
    const send = async (): Promise<ToolOutcome> => withoutLinks(await withTextsOf({ ...whoseTexts(), runId: asking.scope.runId }, () => to.connector[way](told, asking.signal)), [...links.values()])
    const at = this.parts.clock.now()
    const outcome = asNotSent(await this.inTime(asking, tool, to.call, () => (aroundCalls ? aroundCalls(way, to.call, send) : send()), way === 'write'))
    if (plainWithinMs(tool.operation) !== null) await this.heard(asking, at, outcome)
    this.noteUse(asking, to.call, outcome)
    await this.tellIfRefused(asking, to.call, outcome)
    await this.exchanged(asking, tool, outcome.exchange)
    const { asked } = outcome
    if (asked) await untilItAnswers({ clock: this.parts.clock, signal: asking.signal }, async () => asking.asked?.(asked))
    if (outcome.kind === 'done') await this.tellPlace(asking, tool, to.call, outcome)
    if (outcome.kind === 'done' && way === 'write') await this.tellMet(asking, to.call, outcome.met)
    if (outcome.kind !== 'done' || !outcome.files) return outcome
    const kept = await this.withFiles(asking, tool, outcome, to.call)
    // a change has happened, with the file or without it
    if (kept.output === undefined && way === 'read') return { kind: 'refused', code: 'file_not_kept', message: `The answer is a file, and it cannot be taken here. ${kept.notes.at(-1) ?? ''}`.trim(), isOurs: true }
    return { ...outcome, notes: kept.notes, output: kept.output ?? null }
  }

  /**
   * Nobody can ask for this again, so a database that is away for a moment must not make it lost. When it cannot be written at all, the action is
   * done all the same, and its answer says where the file is.
   */
  private async tellPlace(asking: Asking, { id, connection: { name: connection, kind } }: PreparedRead | PreparedAction, { attemptId }: ToolCall, { placed, takenAway }: { placed?: PlacedFile; takenAway?: string }): Promise<void> {
    if (!placed && takenAway === undefined) return
    const { requestKey, signal } = asking
    const about = { v: 1 as const, requestKey, connection, kind }
    try {
      await untilItAnswers({ clock: this.parts.clock, signal }, async () => {
        if (!placed) {
          const shown = await this.shown(asking, takenAway!)
          return shown && asking.tellsPlace(attemptId, { type: 'file.taken_away', ...about, there: String(shown.value) })
        }
        const { file, folder = null, table = null, record = null, name, there, address, isNew } = placed
        const shown = (await this.shown(asking, { folder, record, name, there, address })) as { value: Record<'folder' | 'record' | 'address', string | null> & Record<'name' | 'there', string> } | null
        // with a sign in it, it leads nowhere
        return shown && asking.tellsPlace(attemptId, { type: 'file.placed', ...about, file, table, ...shown.value, address: shown.value.address === address ? address : null, isNew })
      })
    } catch (err) {
      this.parts.log.warn('place_of_file_not_written', { tool: id, problem: errorName(err) })
    }
  }

  /** Without it, the run would take its own file for one that somebody else has changed. So it waits while the database is away. */
  private async tellMet({ meets, signal }: Asking, { connection }: ToolCall, met: readonly MetFile[] | undefined): Promise<void> {
    if (meets && met && met.length > 0) await untilItAnswers({ clock: this.parts.clock, signal }, () => meets(connection, met))
  }

  /** What came back stands on the page of the schedule. As every text from outside, a rule of the area can hide a part of it or all. */
  private async heard(asking: Asking, at: Date, { kind, heard, ...more }: ToolOutcome): Promise<void> {
    if (!asking.heard) return
    const { clock } = this.parts
    const code = kind === 'done' ? null : (more as { code: string }).code
    const tookMs = heard?.tookMs ?? Math.max(0, clock.now().getTime() - at.getTime())
    await untilItAnswers({ clock, signal: asking.signal }, async () => {
      const shown = heard?.begins == null ? null : await this.shown(unhurried(asking), heard.begins).catch((error: unknown) => {
        if (isAway(error)) throw error
        return null
      })
      await asking.heard!({ at, status: heard?.status ?? null, tookMs, code, begins: typeof shown?.value === 'string' ? shown.value : null, isCut: heard?.isCut ?? false })
    })
  }

  /** Nobody can ask for these words again, so a database that is away for a moment must not make them lost. */
  private async exchanged(asking: Asking, { connection }: Pick<PreparedRead, 'connection'>, exchange: Exchange | undefined): Promise<void> {
    if (exchange) await untilItAnswers({ clock: this.parts.clock, signal: asking.signal }, async () => asking.exchanged?.(connection.name, exchange))
  }

  /**
   * What goes to the web is read by strangers: the words of a search, an address, what is written into a field. A sign in the place of a value would
   * find nothing, so nothing of it leaves when something in it is hidden from models or from systems, or belongs to what its connection never tells.
   */
  private async toldToWeb({ scope: { areaId, caseId }, about, signal, noteTold, sent }: Asking, { hides = [] }: ToolConnector, call: ToolCall): Promise<ToolCall | Refusal> {
    const { content } = this.parts
    // the words name kinds and no sign: they come back as words from outside, where nobody of this case may write one
    const refused = (signs: readonly string[]): Refusal => {
      const kinds = [...new Set(signs.flatMap((sign) => signsIn(sign).map(({ kind }) => LABELS[kind])))]
      return { kind: 'refused', code: 'content', message: `Something in it${kinds.length === 0 ? '' : ` (${kinds.join(', ')})`} may not leave this area for the web, so nothing was asked there. Ask again without it, in general words: no name, no number and no address of a person or a company.` }
    }
    const texts = eachText(call.person ? [call.input, { ...call.person }] : call.input, asWritten)
    // whatever the case hides stays here, also where a rule would not find it once more in these few words
    const known = await content.knownIn({ areaId, caseId, value: texts, ...(sent !== undefined && { sent }) })
    if (known.length > 0) return refused(known)
    const looks = [
      { place: 'to_model' as const, onlyHere: true as const }, ...(hides.length > 0 ? [{ place: 'to_system' as const, onlyHere: true as const, hides }] : []),
      // a server of the company is asked last, when what is known here lets it go
      { place: 'to_system' as const },
    ]
    for (const look of looks) {
      const checked = await content.check({ areaId, caseId, value: texts, about, ...look }, signal)
      const signs = [...new Set(signsIn(JSON.stringify(checked.value)).map(({ sign }) => sign))]
      if (checked.verdict === 'pass' && signs.length === 0) continue
      await noteTold?.({ ...checked, verdict: 'pass', marks: [], raisesApproval: false })
      return refused(signs)
    }
    return call
  }

  /**
   * An agent of another platform is no business system: it is a model in another company. So it does not get what the area hides from models, or
   * what its connection says, and signs stand in the place of it.
   */
  private async told(asking: Asking, connector: ToolConnector, call: ToolCall): Promise<ToolCall | NotSent | Refusal> {
    const { scope: { areaId, caseId }, about, signal, noteTold, sent } = asking
    const { kind, hides } = connector
    if (kind === 'web') return this.toldToWeb(asking, connector, call)
    if (kind !== 'a2a' && hides === undefined) return call
    const { content } = this.parts
    // what a step has opened goes to a business system as it is, and to a model only where the package says so
    const unread = kind === 'a2a' && sent !== undefined ? signsIn(JSON.stringify(sent)).filter((one) => one.kind === 'opened').map(({ sign }) => sign) : []
    const responses = call.answers?.map((round) => round.responses) ?? []
    const checked = await content.check({ areaId, caseId, place: hides ? 'to_system' : 'to_model', value: [call.input, responses, ...(call.person ? [{ ...call.person }] : [])] as Json[], onlyHere: true, about, ...(unread.length > 0 && { sent: unread }), ...(hides && { hides }) }, signal)
    if (checked.verdict === 'refuse') return { kind: 'not_sent', code: 'content', message: 'A rule of the area lets nothing of this go to a model, and so to no agent of another platform either.' }
    const signs = [...new Set(signsIn(JSON.stringify(checked.value)).map(({ sign }) => sign))]
    if (signs.length === 0) return call
    await noteTold?.({ ...checked, verdict: 'pass', marks: [], raisesApproval: false })
    const { value: values } = await content.reveal({ areaId, caseId, value: signs, kinds: KINDS_FOR_WORK })
    const [input, answers, person] = checked.value as [JsonObject, Array<AnsweredBack['responses']>, RunPerson?]
    return { ...call, input, ...(person && { person }), ...(call.answers && { answers: call.answers.map((round, at) => ({ ...round, responses: answers[at]! })) }), hidden: signs.flatMap((sign, at) => (values[at] === sign ? [] : [{ sign, value: String(values[at]) }])) }
  }

  /**
   * The files of an answer become files of the run, and their numbers take their places. What the package does not name is not kept. No output: the
   * answer cannot be without a file that nobody gets.
   */
  private async withFiles({ scope, requestKey, signal }: Asking, tool: PreparedRead | PreparedAction, { output, files, notes }: Pick<Extract<ToolOutcome, { kind: 'done' }>, 'output' | 'files' | 'notes'>, call: ToolCall): Promise<{ output: Json | undefined; notes: string[] }> {
    if (!tool.output) return { output, notes }
    const { id, connection: { kind, name: connection } } = tool
    const schema = kind === 'a2a' ? withFilesOfAgent(tool.output) : tool.output
    // the same read finds the same file under the same number, so whoever looks again whether something has changed sees that nothing has
    const from = call.attemptId ?? (kind === 'a2a' ? [call.from?.requestKey ?? '', call.from?.retries ?? 0] : [id, call.forPerson, call.input, ...(call.person ? [call.person.id] : [])])
    const key = JSON.stringify([call.connection, from, call.answers?.length ?? 0])
    return keptInAnswer(this.parts, { scope, tool: id, schema, from: { key, requestKey, connection }, signal }, { output, files, notes })
  }

  /** A try is no work of the area, and what never left has used nothing. */
  private noteUse({ onlyForTests }: Asking, { areaId, connection }: ToolCall, { kind }: ToolOutcome): void {
    if (!onlyForTests && kind !== 'not_sent') this.parts.uses?.note(areaId, connection)
  }

  /** What an answer has in it, for whoever notices that a system was changed. What no package has written down has no shape of its own, and a made-up system none to trust. */
  private noteAnswer({ scope: { areaId, runId }, package: name, accounts, onlyForTests }: Asking, tool: PreparedRead | PreparedAction, outcome: { kind: 'done'; output: Json } | { kind: string; code: string; message: string }): void {
    const { answers, aroundCalls } = this.parts
    const { id, kind, connection } = tool
    if (!answers || aroundCalls || onlyForTests || name === undefined || connection.kind === 'knowledge' || connection.kind === 'web' || (tool.kind === 'read' && (tool.own !== null || tool.asks !== null))) return
    const about = { areaId, connection: accounts.get(connection.name) ?? connection.name, package: name, kind, tool: id }
    const schema = tool.output ?? NO_OUTPUT
    if ('output' in outcome) return answers.fits(about, schema, outcome.output)
    // in a database, and in what a system says to its no, a value of the case can stand
    answers.other(about, schema, { code: outcome.code, words: connection.kind !== 'sql' && (outcome.code === 'bad_answer' || outcome.code === 'wrong_shape') ? outcome.message : null, runId })
  }

  /**
   * A key of the installation is not taken any more. A try says it to whoever tries. For a person, only what never reached the system is about
   * the client of the installation: when the system itself turns them away, it may be about them alone.
   */
  private async tellIfRefused({ onlyForTests }: Pick<Asking, 'onlyForTests'>, { areaId, connection, forPerson }: ToolCall, outcome: ToolOutcome): Promise<void> {
    if (outcome.kind === 'done' || onlyForTests || !isSignInRefused(outcome.code)) return
    if (forPerson !== null && outcome.kind !== 'not_sent') return
    await this.parts.signIns?.tell(areaId, connection, forPerson === null ? 'key' : 'client')
  }

  /**
   * The files of the case that the system gets with this call, by the word of its connector, and those of which it only hears what they are called.
   * None too when the connector is not there now: then the call itself says it better.
   */
  async opens(asking: Asking, tool: PreparedRead | PreparedAction, input: JsonObject): Promise<FilesOfTool> {
    if (filePlaces(tool.input, input).length === 0) return { opened: [], named: [] }
    const found = await this.connectorFor(asking, tool)
    return 'code' in found ? { opened: [], named: [] } : filesOf(found.connector, tool, asking.scope.areaId, input, await whoIn(asking, tool))
  }

  /** Why the system wants a person to say yes before this, whatever the package says. What cannot be called is told by the call. */
  async asksFirst(asking: Asking, tool: PreparedAction, input: JsonObject): Promise<AsksFirst> {
    // only the catalogue of ready connections has such reasons, and every other change is spared one more look at the settings
    if (tool.connection.kind !== 'app') return NO_REASON
    const found = await this.connectorFor(asking, tool)
    if ('code' in found || !found.connector.asksFirst) return NO_REASON
    const sent = sentData(tool.input, input)
    const person = await whoIn(asking, tool)
    if (!sent.ok) return NO_REASON
    const call = { operation: tool.operation, input: sent.value as JsonObject, ...(person && { person }) }
    const reasons = found.connector.asksFirst(call)
    return { reasons, see: reasons.includes('strangers') ? (found.connector.seeEachOther?.(call) ?? null) : null }
  }

  /**
   * What would come of an action, for the person who says yes to it. `output`: with the true values, for the call that does exactly this. `shown`: with signs in
   * place of what the area hides; null when a check refuses to show it. Null: its system has nothing to show beside the input.
   */
  async shows(asking: Asking, tool: PreparedAction, input: JsonObject, forPerson: string | null): Promise<ShownNow | NotSeen | null> {
    // as in `asksFirst`, and a server of Git repositories: it says where a push goes, and a push that it refuses is no question for a person
    if (tool.connection.kind !== 'app' && tool.connection.kind !== 'git') return null
    const to = await this.wayTo(asking, tool, { input, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: READ_WITHIN_MS })
    if ('code' in to) return to
    const told = await this.told(asking, to.connector, to.call)
    if ('code' in told) return told
    const asked = to.connector.shows?.(told, asking.signal) ?? null
    if (asked === null) return null
    const { aroundCalls } = this.parts
    const outcome = asNotSent(await this.inTime(asking, tool, to.call, () => (aroundCalls ? aroundCalls('read', to.call, () => asked) : asked)))
    this.noteUse(asking, to.call, outcome)
    await this.tellIfRefused(asking, to.call, outcome)
    if (outcome.kind !== 'done') return this.saidNo(asking, outcome)
    return { kind: 'done', output: outcome.output as unknown as ShownBefore, shown: ((await this.shown(asking, outcome.output))?.value as unknown as ShownBefore | undefined) ?? null }
  }

  /**
   * What only its system knows of an action: whether everybody can see what it writes, whether it answers somebody whose address stands in no field of the
   * input, the addresses in the settings of the connection, which are of the company itself, and the addresses in
   * the fields that are for whoever gets something, whatever a package calls them. `isMadeUp`: nobody gets anything. `input`: as the system gets it.
   */
  async reaches(asking: Asking, tool: PreparedAction, input: JsonObject): Promise<{ everybody: boolean; answers: boolean; ours: string[]; to: string[]; isMadeUp?: true }> {
    const found = tool.connection.kind === 'app' ? await this.connectorFor(asking, tool) : null
    if (found === null || 'code' in found) return { everybody: false, answers: false, ours: [], to: [] }
    const person = await whoIn(asking, tool)
    const call = { operation: tool.operation, input, ...(person && { person }) }
    return { everybody: found.connector.asksFirst?.(call).includes('public') === true, answers: found.connector.answered?.isFor(tool.operation) === true, ours: found.connector.seeEachOther?.(call).ours ?? [], to: found.connector.getsIt?.(call) ?? [], ...(found.connector.isMadeUp && { isMadeUp: true }) }
  }

  /** Whether this action answers a customer, and its system can say who else has. */
  async answers(asking: Asking, tool: PreparedAction): Promise<boolean> {
    if (tool.connection.kind !== 'app') return false
    const found = await this.connectorFor(asking, tool)
    return !('code' in found) && found.connector.answered?.isFor(tool.operation) === true
  }

  /** Whether its system gives the signs of Markdown their form when it is told to (`ToolConnector.marks`). */
  async takesMarks(asking: Asking, tool: PreparedAction): Promise<boolean> {
    if (tool.connection.kind !== 'app') return false
    const found = await this.connectorFor(asking, tool)
    return !('code' in found) && found.connector.marks?.isFor(tool.operation) === true
  }

  /** Whether this action takes a time in a calendar, and its system can say who is busy then. Under which account: two of ours can write into the same one. */
  async takesTime(asking: Asking, tool: PreparedAction): Promise<{ account: string } | null> {
    if (tool.connection.kind !== 'app') return null
    const found = await this.connectorFor(asking, tool)
    return !('code' in found) && found.connector.appointment?.isFor(tool.operation) === true ? { account: found.account } : null
  }

  /**
   * When an appointment would be, and who is busy then (`ToolConnector.appointment`). `shown`: whose calendars these are, with signs in place of what the area
   * hides. `times: null`: it takes no time that it does not have already.
   */
  async appointment(asking: Asking, tool: PreparedAction, input: JsonObject, forPerson: string | null, asked: { ours: () => Promise<readonly SentBefore[]> }): Promise<{ kind: 'done'; times: AppointmentTimes | null; shown: ReadonlyMap<string, string | null> } | NotSeen | null> {
    const seen = await this.before(asking, tool, input, forPerson, (connector, call) => (connector.appointment?.isFor(tool.operation) ? () => connector.appointment!.look(call, asked, asking.signal) : null))
    if (seen === null || seen.kind !== 'done') return seen
    const times = seen.output as unknown as AppointmentTimes | null
    const names = [...new Set((times?.calendars ?? []).flatMap(({ of }) => (of === null ? [] : [of])))]
    const shown = names.length === 0 ? [] : ((await this.shown(asking, names))?.value as string[] | undefined)
    return { kind: 'done', times, shown: new Map(names.map((name, index) => [name, shown?.[index] ?? null])) }
  }

  /** What a system says right before an action, for a check of ours. Like every call it ends in its time. Null: it has nothing to say about this one. */
  private async before(asking: Asking, tool: PreparedAction, input: JsonObject, forPerson: string | null, lookOf: (connector: ToolConnector, call: ToolCall) => (() => Promise<ToolOutcome>) | null): Promise<Extract<ToolOutcome, { kind: 'done' }> | NotSeen | null> {
    const to = await this.wayTo(asking, tool, { input, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: READ_WITHIN_MS })
    if ('code' in to) return to
    const told = await this.told(asking, to.connector, to.call)
    if ('code' in told) return told
    const look = lookOf(to.connector, told)
    if (look === null) return null
    const { aroundCalls } = this.parts
    const outcome = asNotSent(await this.inTime(asking, tool, to.call, () => (aroundCalls ? aroundCalls('read', to.call, look) : look())))
    this.noteUse(asking, to.call, outcome)
    await this.tellIfRefused(asking, to.call, outcome)
    return outcome.kind === 'done' ? outcome : this.saidNo(asking, outcome)
  }

  /** Who has answered them since (`ToolConnector.answered`). `shown`: with signs in place of what the area hides; what a check refuses to show says only that it is there. */
  async answered(asking: Asking, tool: PreparedAction, input: JsonObject, forPerson: string | null, asked: { since: Time; ours: () => Promise<readonly SentBefore[]> }): Promise<{ kind: 'done'; output: AnsweredSince; shown: AnsweredSince } | NotSeen | null> {
    const outcome = await this.before(asking, tool, input, forPerson, (connector, call) => (connector.answered?.isFor(tool.operation) ? () => connector.answered!.since(call, asked, asking.signal) : null))
    if (outcome === null || outcome.kind !== 'done') return outcome
    const output = outcome.output as unknown as AnsweredSince
    const shown = (await this.shown(asking, outcome.output))?.value as unknown as AnsweredSince | undefined
    return { kind: 'done', output, shown: shown ?? { ...output, answers: output.answers.map((one) => ({ ...one, by: null, text: '' })) } }
  }

  /** The place where somebody can ask later whether this action came back, and who gets it (`ToolConnector.cameBack`). Null: nobody can. */
  letterOf(asking: Asking, tool: PreparedAction, input: JsonObject): Promise<{ place: string; to: Json[] } | null> {
    return this.lookedAt(asking, tool, input, ({ cameBack }, call) => cameBack?.letterOf(call) ?? null)
  }

  /** The email that this action makes, when something of the company can stand below it (`ToolConnector.emailOf`). Null: it makes none. */
  emailOf(asking: Asking, tool: PreparedAction, input: JsonObject): Promise<{ text: string; to: Json[] } | null> {
    return this.lookedAt(asking, tool, input, (connector, call) => connector.emailOf?.(call) ?? null)
  }

  /** What the connector of a system of the catalogue says of a call without asking this system. */
  private async lookedAt<T>(asking: Asking, tool: PreparedAction, input: JsonObject, look: (connector: ToolConnector, call: Pick<ToolCall, 'operation' | 'input' | 'person'>) => T | null): Promise<T | null> {
    if (tool.connection.kind !== 'app') return null
    const found = await this.connectorFor(asking, tool)
    if ('code' in found) return null
    const person = await whoIn(asking, tool)
    return look(found.connector, { operation: tool.operation, input, ...(person && { person }) })
  }

  /** Which of these came back (`ToolConnector.cameBack`). All have the same place, and the last one says over which connection and for whom it is asked. */
  async cameBack(sent: ReadonlyArray<SentLetter>, signal: AbortSignal): Promise<{ kind: 'done'; back: Array<CameBackThen & { shown: Pick<CameBackThen, 'who' | 'said'> }> } | NotSeen> {
    const { asking: ofLast, tool, input, forPerson } = sent.at(-1)!
    // nothing of it leaves once more, and what is found is looked at below for each of them in its own case
    const asking: Asking = { ...ofLast, signal, note: async () => {}, noteTold: async () => {} }
    const to = await this.wayTo(asking, tool, { input: {}, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: READ_WITHIN_MS }, false)
    if ('code' in to) return to
    const [{ cameBack }, call] = [to.connector, { ...to.call, input }]
    if (!cameBack || cameBack.letterOf(call) === null) return { kind: 'refused', code: 'not_supported', message: `"${tool.connection.name}" cannot say whether something came back.` }
    const people = await Promise.all(sent.map((one) => whoIn(one.asking, one.tool)))
    const those = sent.map(({ write, tool: { operation } }, at) => ({ ...write, operation, ...(people[at] && { person: people[at] }) }))
    const look = () => cameBack.look(call, { since: those[0]!.at, sent: those }, signal)
    const { aroundCalls } = this.parts
    const outcome = asNotSent(await this.inTime(asking, tool, call, () => (aroundCalls ? aroundCalls('read', call, look) : look())))
    this.noteUse(asking, call, outcome)
    await this.tellIfRefused(asking, call, outcome)
    if (outcome.kind !== 'done') return this.saidNo(asking, outcome)
    const back = []
    for (const one of (outcome.output as unknown as { back: CameBackThen[] }).back) {
      const letter = sent.find(({ write }) => write.attemptId === one.attemptId)
      if (!letter) continue
      const shown = await this.shown({ ...letter.asking, signal }, { who: one.who, said: one.said })
      back.push({ ...one, shown: (shown?.value ?? { who: [], said: '' }) as Pick<CameBackThen, 'who' | 'said'> })
    }
    return { kind: 'done', back }
  }

  /**
   * One call of a check of a connection, whose way `of-check.ts` or `of-proof.ts` has looked at: nobody but the check gets its answer, so nothing of it is hidden for
   * anybody. Like every call it ends in its time, brings nobody down, and whoever looks after the sign-ins hears when the system refuses this one.
   */
  async ofCheck(way: 'read' | 'write' | 'shows', connector: ToolConnector, call: ToolCall, signal: AbortSignal): Promise<ToolOutcome> {
    const about = { id: String(call.operation.action ?? way), connection: { name: call.connection } }
    const outcome = await this.inTime({ signal }, about, call, async () => (way === 'shows' ? (await connector.shows?.(call, signal)) ?? { kind: 'not_sent' as const, code: 'no_action', message: '' } : connector[way](call, signal)), way === 'write')
    await this.tellIfRefused({ onlyForTests: false }, call, outcome)
    return outcome
  }

  /** The connector as it is now. Whatever was said or changed before does not count. */
  private async connectorFor({ scope: { areaId, caseId }, accounts, onlyForTests }: Asking, tool: PreparedRead | PreparedAction): Promise<{ connector: ToolConnector; account: string; isOfPackage: boolean } | NotSent> {
    const { name, kind } = tool.connection
    const own = tool.kind === 'read' ? (tool.own ?? (onlyForTests ? tool.inTries : null)) : null
    const account = accounts.get(name)
    if (account === undefined) return { kind: 'not_sent', code: 'no_access', message: `Nobody here may use the connection "${name}".` }
    if (own === null && onlyForTests && !(await this.isForTries(areaId, account))) return { kind: 'not_sent', code: 'no_access', message: notForTests(name) }
    const { connectors, trySystems } = this.parts
    const found = own ? { connector: own } : onlyForTests && trySystems?.has(areaId, account) ? await trySystems.of({ areaId, caseId }, account) : { connector: await connectors.of(areaId, account) }
    if ('problem' in found) return { kind: 'not_sent', code: 'no_test_system', message: found.problem }
    const { connector } = found
    if (!connector) return { kind: 'not_sent', code: 'no_connection', message: notSetUp(name, account) }
    return connector.kind === kind ? { connector, account, isOfPackage: own !== null } : { kind: 'not_sent', code: 'other_connection', message: otherKind(name, connector.kind, kind) }
  }

  /** The connector and the call as it gets it, or why nothing can be sent. */
  private async wayTo(asking: Asking, tool: PreparedRead | PreparedAction, given: WriteCall & Pick<ToolCall, 'timeoutMs' | 'onlyPages' | 'rowsInto'>, hasInput = true): Promise<{ connector: ToolConnector; call: ToolCall; /** The files whose bytes it gets. */ leaves: SentFile[] } | NotSent> {
    const { scope, requestKey, agentId, passOn, back, mayWait, retries, isAlone, isNeeded } = asking
    const { name, kind } = tool.connection
    // the last moment before the call
    const found = await this.connectorFor(asking, tool)
    if ('code' in found) return found
    const { connector, account, isOfPackage } = found
    // a class goes up while a run works, also while somebody approves
    const ofClass = isOfPackage ? null : await this.whyNotOfClass(scope.areaId, scope.runId, account)
    if (ofClass !== null) return { kind: 'not_sent', code: 'no_access', message: ofClass }
    const closed = connector.notAllowed?.(tool.operation, tool.kind === 'read' ? 'read' : 'write') ?? null
    if (closed !== null) return { kind: 'not_sent', code: 'no_access', message: closed }
    const sent = hasInput ? sentData(tool.input, given.input) : { ok: true as const, value: given.input as Json }
    if (!sent.ok) return { kind: 'not_sent', code: 'bad_input', message: `The connection "${name}" cannot take this input: ${whereOf(sent.problems)}` }
    const input = sent.value as JsonObject
    const person = hasInput ? await whoIn(asking, tool) : undefined
    const lacks = person !== undefined && tool.person ? lacksOf({ ...tool.person, needed: tool.person.named }, person) : null
    if (lacks) return { kind: 'not_sent', code: lacks.code, message: lacks.message }
    const { opened, named } = hasInput ? filesOf(connector, tool, scope.areaId, input, person) : { opened: [], named: [] }
    const ids = [...opened, ...named]
    const those = ids.length === 0 ? null : ((await this.parts.filesToSend?.of(scope, ids)) ?? new Map<string, SentFile>())
    if (those !== null && ids.some((id) => !those.has(id))) return { kind: 'not_sent', code: 'bad_input', message: (await this.parts.filesToSend?.elsewhere?.(scope, ids)) ?? NO_SUCH_FILE }
    const own = new OwnTime()
    const files = those && new Map([...those].map(([id, file]) => [id, named.includes(id) ? { ...file, read: neverRead } : own.giving(file)]))
    const { cameAlong, aroundCalls } = this.parts
    // what stands around the calls keeps the answers, and those are whole
    const take: TakeFile | undefined = aroundCalls || !cameAlong?.take ? undefined : own.taking((...file) => cameAlong.take!(scope.areaId, name, ...file))
    return { connector, leaves: files === null ? [] : opened.map((id) => files.get(id)!), call: { ...given, ...((isNeeded || isAlone) && { isNeeded: true as const }), areaId: scope.areaId, connection: account, operation: tool.operation, from: { runId: scope.runId, release: scope.releaseDigest, requestKey, ...(agentId && { agentId }), ...(retries && { retries }) }, ...(kind === 'sql' && { wakeMs: WAKE_WITHIN_MS }), ...(mayWait && kind === 'a2a' && { mayWait }), ...(passOn && kind === 'mcp' && { passOn }), ...(back && back.answers.length > 0 && { answers: back.answers, ...(back.isAskedAnew && { isAskedAnew: true as const }) }), ...(files && { files }), ...(take && { takeFile: take }), ...(cameAlong?.mostIn && { mostOfAFile: cameAlong.mostIn(scope.areaId) }), ...((files || take) && { heldMs: own.heldMs }), outputSchema: tool.output as JsonObject | null, input, ...(person && { person }) } }
  }

  /** An address for each file that the system fetches by itself, made right before the call. Null: this area gives none. */
  private async linksOf({ scope, requestKey }: Asking, tool: PreparedRead | PreparedAction, { connector, call, leaves }: { connector: ToolConnector; call: ToolCall; leaves: readonly SentFile[] }, way: 'read' | 'write'): Promise<Map<string, GivenLink> | null> {
    const links = new Map<string, GivenLink>()
    const wanted = leaves.length === 0 ? [] : (connector.linksTo?.({ operation: call.operation, input: call.input, ...(call.person && { person: call.person }) }, way) ?? [])
    for (const file of leaves) {
      if (!wanted.includes(file.id)) continue
      const link = await this.parts.fileLinks?.give(scope, file, { name: call.attemptId ?? requestKey, requestKey, connection: tool.connection.name, account: call.connection })
      if (!link) return null
      links.set(file.id, link)
    }
    return links
  }

  /** No connector holds a run up, and none brings it down. */
  private async inTime<T>({ signal }: Pick<Asking, 'signal'>, tool: Pick<PreparedRead, 'id'> & { connection: Pick<PreparedRead['connection'], 'name'> }, { timeoutMs, wakeMs = 0, heldMs = () => 0 }: Pick<ToolCall, 'timeoutMs' | 'wakeMs' | 'heldMs'>, work: () => Promise<T>, changesSomething = false): Promise<T | Extract<ToolOutcome, { kind: 'not_known' }>> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const silence = new Promise<Extract<ToolOutcome, { kind: 'not_known' }>>((resolve) => {
      const from = performance.now()
      const within = timeoutMs + wakeMs + GRACE_MS
      const look = (): void => {
        const left = from + within + heldMs() - performance.now()
        if (left > 1) timer = setTimeout(look, Math.max(left, AGAIN_MS))
        else resolve({ kind: 'not_known', code: 'timeout', message: 'The connector did not come back in time.' })
      }
      timer = setTimeout(look, within)
    })
    try {
      return await Promise.race([work(), silence])
    } catch (err) {
      // Our own database is away, and the way to an action worker goes through it. So a read or a look has no answer, and it says nothing
      // about the system. A call that changes something may have left
      if (signal.aborted || err instanceof NoRoom || (!changesSomething && (isAway(err) || isKeyAway(err) || NotNow.is(err)))) throw err
      // it never should. What it says may hold the true input, so only its kind is told
      this.parts.log.warn('connector_failed', { connection: tool.connection.name, tool: tool.id, problem: errorName(err) })
      return { kind: 'not_known', code: 'connector_failed', message: 'The connector failed.' }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** So long after the end of a task somebody looks by themselves, when nobody has said that it was given up. */
const AFTER_TASK_MS = 600_000
/** The end of a call that an agent of another platform has taken before, as what stands around the calls knows an end, and back. */
const outcomeOf = (found: FoundWrite | null): ToolOutcome => {
  if (found?.kind === 'answered') return { ...found, kind: 'done', at: '', version: null, more: false }
  return found?.kind === 'refused' || found?.kind === 'not_known' ? found : { kind: 'not_known', code: NOTHING_THERE, message: '' }
}
const foundIn = (outcome: ToolOutcome): FoundWrite | null => {
  if (outcome.kind === 'done') return { ...outcome, kind: 'answered' }
  if (outcome.kind === 'not_sent') return { kind: 'not_known', code: outcome.code, message: outcome.message }
  return outcome.kind === 'not_known' && outcome.code === NOTHING_THERE ? null : outcome
}
const NOTHING_THERE = 'nothing_there'

const atWork = (waitsFor: string, until: string | undefined): Evidence => ({ saw: 'at_work', waitsFor, until: new Date((until === undefined ? 0 : Date.parse(until)) + AFTER_TASK_MS) })

/**
 * A system that takes no more calls for now has said no to all of them, and nothing about this one: not that the work must not be done, and not
 * that a record is gone. So for whoever asks it is a call that did not arrive, and can be made again.
 */
const asNotSent = (outcome: ToolOutcome): ToolOutcome => (outcome.kind === 'refused' && isBusy(outcome.code) ? { ...outcome, kind: 'not_sent' } : outcome)

/** With whose access a system is called: the person's own, or the account of the connection. The two never mix. */
export const personOf = (tool: Pick<PreparedRead, 'connection'>, forPerson: string | null): string | null => (tool.connection.access === 'person' ? forPerson : null)

type GivenLink = NonNullable<Awaited<ReturnType<LinksToFiles['give']>>>
const NO_LINKS = 'The package gives the system a link to a file ("link"), and this area gives none. Whoever runs the Runtime writes "files: { links: { minutes: 10 } }" to the area in its settings.'
/** Many systems answer with what they were sent. Whoever has a link has the file, so it is not in what comes back. */
function withoutLinks(outcome: ToolOutcome, links: readonly GivenLink[]): ToolOutcome {
  if (links.length === 0) return outcome
  const clean = (text: string): string => links.reduce((all, { address, token }) => all.replaceAll(address, LINK).replaceAll(token, LINK), text)
  const cleaned = (value: Json): Json => cleanedValue(value, clean)
  if (outcome.kind !== 'done') return { ...outcome, message: clean(outcome.message) }
  return { ...outcome, output: cleaned(outcome.output), notes: outcome.notes.map(clean), ...(outcome.version !== null && { version: clean(outcome.version) }) }
}
const LINK = '[link]'

export const NO_SUCH_FILE = 'This case has no such file. Name a file with its number, as it stands in the input of the case or in an answer.'
export interface FilesOfTool {
  /** What is in them leaves. */
  opened: string[]
  /** Only their name, their kind, their size or their digest does. */
  named: string[]
}

/** Undefined: its call tells the system nothing of a person, so nobody looks who it is. */
const whoIn = async (asking: Asking, { person }: Pick<PreparedRead, 'person'>): Promise<RunPerson | null | undefined> => (person && person.named.length > 0 ? ((await asking.person?.()) ?? null) : undefined)

/** Only what the package calls a file is one. In a text, a number is a text. */
function filesOf(connector: ToolConnector, { kind, operation, input: schema }: Pick<PreparedRead | PreparedAction, 'kind' | 'operation' | 'input'>, areaId: string, input: JsonObject, person: RunPerson | null | undefined): FilesOfTool {
  const known = new Set(filePlaces(schema, input).map(({ id }) => id))
  if (known.size === 0) return { opened: [], named: [] }
  const way = kind === 'read' ? 'read' : 'write'
  const of = (ids: string[] = []) => [...new Set(ids)].filter((id) => known.has(id))
  const opened = of(connector.opens?.({ areaId, operation, input, ...(person && { person }) }, way))
  return { opened, named: of(connector.tellsOf?.({ operation, input, ...(person && { person }) }, way)).filter((id) => !opened.includes(id)) }
}
/** Why a person says yes first, by the system itself, and who would read the addresses of one another. */
export interface AsksFirst {
  reasons: AskReason[]
  see: ReturnType<NonNullable<ToolConnector['seeEachOther']>> | null
}
const NO_REASON: AsksFirst = { reasons: [], see: null }

const neverRead = (): never => {
  throw new TypeError('The connector has not said that it opens this file.')
}

/** The files of another agent always stand in the list `files`, also in a package that only says that it is a list of texts. */
function withFilesOfAgent(output: DataSchema): DataSchema {
  if (output.type !== 'object' || !Object.hasOwn(output.properties, 'files')) return output
  const { files } = output.properties
  return files!.type === 'array' && files!.items.type === 'string' ? { ...output, properties: { ...output.properties, files: { ...files!, items: { ...files!.items, format: 'file' } } } } : output
}

const notSetUp = (name: string, account: string): string =>
  !isKnowledgeAccount(account) ? `The connection "${name}" is not set up in this area.` : `The connection "${name}" leads to knowledge bases, and those are switched off in this area.`
const otherKind = (name: string, is: string, needs: string): string => `The connection "${name}" is of the kind "${is}" here, and the package needs "${needs}".`

const MOST_NOTES = 50
const LONGEST_NOTE = 1_000
/** The notes of a connector, never more than an agent reads. They can name a field as the system wrote it, and have to be kept beside what was done. */
const wordsFrom = (notes: readonly string[]): string[] => notes.slice(0, MOST_NOTES).map((note) => madeSaveable(note.length > LONGEST_NOTE ? `${startOf(note, LONGEST_NOTE)}…` : note))

/** What a system says about a change is worth the moment that its check needs, also when the program ends or the run was stopped: nobody can ask for it again. */
const unhurried = (asking: Asking): Asking => ({ ...asking, signal: new AbortController().signal })

/** The check asked for a list and has shown that it happened: when one entry is in it, that is what the action has made. */
const theOne = (wanted: DataSchema, shown: Json): Json => (wanted.type === 'object' && Array.isArray(shown) && shown.length === 1 ? shown[0]! : shown)
const fitted = (schema: DataSchema, value: Json): Json => {
  const fits = fitAnswer(schema, value)
  return fits.ok ? fits.value : null
}

const NO_OUTPUT: DataSchema = { type: 'object', properties: {} }

/** Where something does not fit, without the value itself. */
const whereOf = (problems: ReadonlyArray<{ path: (string | number)[]; code: string }>): string =>
  problems
    .slice(0, 5)
    .map(({ path, code }) => `${code} at ${path.length === 0 ? 'the top' : path.join('.')}`)
    .join(', ')

/** The kind of an error, its code, and where in our code it came from. Not its text: that can quote a value that nobody may see. */
export function errorName(err: unknown): string {
  if (!(err instanceof Error)) return typeof err
  const { code } = err as { code?: unknown }
  const at = /\((?:.*[/\\])?((?:apps|packages)[/\\][^()]+?:\d+):\d+\)/.exec(err.stack ?? '')?.[1]?.replaceAll('\\', '/')
  return [err.name, ...(typeof code === 'string' && /^\w{1,60}$/.test(code) ? [code] : []), ...(err instanceof StoreError && err.objectStore !== undefined ? [`(object store: ${err.objectStore})`] : []), ...(at ? [`at ${at}`] : [])].join(' ')
}
