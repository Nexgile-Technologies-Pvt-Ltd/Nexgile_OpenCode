/**
 * The gateway (GTW-1): the only way to a business system. Every request goes through the same checks in the same order, and
 * the first one that says no ends it. No answer is a no: when something cannot be asked, nothing is allowed.
 *
 *    1. Stop      a stop covers it
 *    2. Who       the agent, its release or the person behind it is not valid any more
 *    3. Tool      the file of the agent does not name this tool, or the area does not let the agent use its connection
 *    4. State     the entry, or one that it rests on, is not approved, outdated or outside of its valid dates
 *    5. Input     it does not fit the schema, or a check of the content refuses it
 *    6. Policy    no policy allows it, or another agent has the right to change this object in the case. For a system that is used with the
 *                 person's own account, the person is asked for it here
 *    7. Key       it was done before: the first result comes back. After a restore from a backup the key alone does not tell:
 *                 it is looked for in the business system, and what cannot be told waits for an operator
 *    8. Approval  a person has to say yes: it waits, and begins again at 1 with the approval. Also for what rests on documents, unless the
 *                 answer behind it was held to what approved ones say, and for what the system itself wants somebody to look at, such as a post
 *                 that everybody can see
 *    9. Data      what the decision rests on has changed since it was read, or a page is not approved any more
 *   10. Limit     the amount is not left. The amount and the key are taken in one transaction
 *   11. Do it     the business system says no
 *   12. Look      the check of the action shows that it happened
 *
 * What a helper of a team asks for needs the rights of both: of the helper, and of the agent that asked it.
 *
 * A read goes through 1 to 6, and what it saw is kept. A person with the role of an operator can take an action back
 * (`undo`): that is an action of its own, and it goes through the same checks.
 */
import type { DoorsOf } from '@nexgile/agent-connectors/proof'
import { CAME_BACK_CHECK, cameBackWords, MESSAGES_CHECK, type MessagesBefore, type MessagesRule, messagesWords, SAID_NO_CHECK, saidNoRefuses, saidNoWords } from '@nexgile/agent-spec/content-rules'
import { type CheckedTemplate, evaluate, evaluateCondition, evaluateTemplate, type ExprValues, type RunPerson } from '@nexgile/agent-spec/expr'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { durationMs, holdsOn, plainData, sentData } from '@nexgile/agent-spec/schema'
import { answeredBy, ANSWERS_QUESTION, howToAnswer } from '@nexgile/agent-spec/a2a'
import { holdsText } from '@nexgile/agent-spec/ai-words'
import { type Askable, everyTableOf } from '@nexgile/agent-spec/asked'
import { startOf } from '@nexgile/agent-spec/cut'
import { dayAsked, fieldOfDay } from '@nexgile/agent-spec/holding-days'
import { addressesAt } from '@nexgile/agent-spec/mail-addresses'
import { isMoved, looksBack, type MovingWord, type ReadAt, readAt, saySame } from '@nexgile/agent-spec/moved-days'
import { chatWorkflowId } from '@nexgile/agent-spec/chats'
import { asksPerson } from '@nexgile/agent-spec/unfinished'
import { isAcross } from '@nexgile/data-across/numbers'
import {
  isWaitedFor, KINDS_FOR_WORK, waitsUntilThen,
  ASKS_BACK, type AskedAsHelper, type ActionGateway, type ActionRequest, type InTurns, type ActionResult, type Actor, type AnsweredBack, type AnsweredMeanwhile, type AppointmentTimes, type AskedObservation, type SeenThrough, type Approval, type ApprovalRequest, type AskReason, callersOf, type Change, type Claim, type Comparison, type AskedBack, type AskedDatabase, CannotLookYet, type ContentAnswer, type Exchange, type FoundDocument, IN_USE, isBusy, isUndoKey, type Json, type JsonObject, type LeftUse, type LimitUse, type SameLeft, type OddAppointment, type SentBefore, MOST_OBSERVATIONS, NOBODY_ANSWERED, notJson, NotNow, type PartUse, type PlaceUse, type Principal, recordedProblem, type Refusal, type RunEvent, type RunScope, type SentFile, type ShownBefore, type SourceDocument, type Stop, undoKey,
  type ContentAbout,
  type CheckFinding,
  type FoundInFile,
  type MapEntryUsed,
  type OneOfOurs, type OthersWords,
  type ToolCall,
  type OutOfPapers,
  type ToldFirst,
  type UnfinishedText,
  type UnreadAddress,
} from '../contracts/index.ts'
import type { FoundPapers } from '../agent-step/index.ts'
import { NoRoom, onlyReads } from '../engine/large.ts'
import { ANSWER } from '../connectors/a2a/index.ts'
import { CallFailure, NO_PERSON_ACCESS, SETTINGS_AWAY, SIGN_IN_NEEDED, VERSION_CHANGED } from '../connectors/failure.ts'
import { awayWords, CheckAway } from '../content-checks/check-away.ts'
import { rulesBehind } from '../content-checks/judged/words.ts'
import { askedRole } from '../content-checks/note.ts'
import { notPutBack } from '../content-checks/signs.ts'
import { KeptReleases } from '../kept-releases/index.ts'
import { approvalsIn, isStillApproved, notesFor, operationFor, pagesOf, sourcesOf, usableOf, versionsOf } from '../knowledge/index.ts'
import { type AttemptTools, carryOut, compareAmounts, dayOf, type Evidence, inputDigest, isAmount, isUsableKey, keyPart, type LedgerAttempt, isWithOther, type PostgresLedger, resolveAttempt, untilItAnswers } from '../ledger/index.ts'
import { Eyes, Later, questionOf } from '../observations/index.ts'
import { askableGiven, withGiven } from '../own-tables/index.ts'
import { addressesOfNever, approvalDigest, askedWords, type AskedWords, digestOf, isKeptOut, keyOfAddress, namedIn, OPERATOR_ROLE } from '../people/index.ts'
import { answerUntil, timesOfAnswer } from '../work-time/index.ts'
import { SecretUnreadable } from '../secrets/index.ts'
import { isAloneAction } from '../tries/draft.ts'
import { mapOf, type RecordSource, recordsOfCall } from '../document-records/index.ts'
import { noStandIn, notForTests } from '../tries/not-for-tests.ts'
import { untilWords } from '../stops/planned-times.ts'
import { HELD_BACK } from '../workers/index.ts'
import { fieldOf, filePlaces } from '../files/index.ts'
import { isKeyAway, keyNotHere } from '../keys/not-here.ts'
import { tellOfDanger } from '../danger/told.ts'
import type { DiedBehind } from '../passed-away/look.ts'
import { diedInRecord } from '../passed-away/told.ts'
import { namedLettersOfAnswer } from '../person-requests/letters.ts'
import { toldToAgent } from '../person-requests/told.ts'
import type { LettersLooked } from '../letters-out/index.ts'
import { promisesForAgent } from '../promises/told.ts'
import { type AreaTx, isDown, type OtherwiseRow, NO_WORKER, senderDoubtIn, unsaveableIn } from '../store/index.ts'
import { plainAmounts } from './amounts.ts'
import { type AskedAcross, askAcross, askNumbers, notPlanned, operationOf, planOf, type PutTogether } from '../connectors/across/index.ts'
import { askableFor, askedOperation, BAD_QUERY, entriesOf, recordedValues, type AskedQuery, type Asks, type Made } from './asked.ts'
import { ASKED_OTHERWISE, askedOtherwiseDetails, type ReachFit, tellAskedOtherwise, tellWishes, wishesOfAnswer } from '../how-to-reach/index.ts'
import { isReadOf, LETTER_WAITS, letterWaitsDetails, tellLetterWaits, type WaitsFit } from '../letters-that-wait/index.ts'
import { CAME_EARLIER, type CameInFit, detailsOfCameIn, tellCameIn } from './came-in.ts'
import { noteOfKept, tellOfCut, WOULD_BE_CUT } from './kept-otherwise.ts'
import { type About, asksAboutChange, besideEachOther, CHANGED_SINCE, isQuarrel, leavesOf, noMoreWords, nowOf, type PutsBack, type Side, tellAgent as tellAgentOfChange } from './changed-back.ts'
import { asReadAlike } from './reads-alike.ts'
import { ONLY_PROMISED, type PromisedFit, promisedDetails, saysPromised, tellPromised } from './promised.ts'
import { type AmountGiven, amountsIn, moneyIn } from './said-amounts.ts'
import { lettersIn, SPEAKS_FOR, speaksForDetails, type SpeaksForFit, type SpeaksForLook, tellChanges, tellGivesAway, tellSpeaksFor } from '../speaks-for/index.ts'
import { NOT_ATTACHED, notAttachedIn, type SeenNothing, seenNothingDetails, tellNotAttached, tellSeenNothing } from '../not-attached/index.ts'
import { CONFIRMS_PROMISE, confirmedDetails, type ConfirmedFit } from './confirmed.ts'
import { tellOfAmounts } from './told-of-amounts.ts'
import { grantsDetails, type GrantsFit, NOBODY_ALLOWED, tellGranted } from './grants.ts'
import { tellConfirmed } from './told-of-promises.ts'
import { asTexts, colleaguesDetails, FOR_COLLEAGUES, forTheOneWhoDecides, type InTheLetter, tellOfColleagues } from './for-colleagues.ts'
import { detailsOfNobodyReads, NOBODY_THERE, type NobodyReadsFit, tellNobodyReads } from './nobody-reads.ts'
import { asUnfinished, OF_SOMEBODY_ELSE, type OfOthers, othersDetails, tellOfOthers } from './of-others.ts'
import { detailsOf, ONE_OF_SEVERAL, type SeveralFit, tellAgent } from './several.ts'
import { dayIn, momentsIn, type Taken, takenIn } from './taken.ts'
import { claimsIn, ONLY_CLAIMED, onlyClaimedDetails, type OnlyClaimedFit, tellClaims, tellConfirmsClaim, tellOnlyClaimed } from '../their-word/index.ts'
import { type StandsFit, standsOtherwiseDetails, STANDS_OTHERWISE, tellStandsOtherwise } from '../how-it-stands/index.ts'
import { PROMISED_THERE } from './told-of-promises.ts'
import { AnsweredByOthers, type Meanwhile } from './answered.ts'
import { calendarsOf, marksOf, ODD_TIME, type OddTime, takenBy, tellOddTime, timeDetails, unreadOf } from './appointments.ts'
import { type AttemptNote, askedEvent, askedKey, BY_GATEWAY, BY_STOP, BY_SYSTEM, endKey, endOf, mayQuoteSystem, MOST_CHANGES, notesOf, restsOnOf, saidBy, stepOf } from './events.ts'
import type { CountedMessages } from '../messages-to-one/index.ts'
import { DIED_CHECK, deadRecords, diedWords } from '@nexgile/agent-spec/passed-away'
import { PHONES_CHECK } from '@nexgile/agent-spec/telephones'
import { REAL_PEOPLE_CHECK, realPeopleWords } from '@nexgile/agent-spec/tests-reach'
import { recipientsIn } from '../said-no/index.ts'
import { DAYS_MOVED, detailsOfMoved, goesOutNow, movingIn, tellMoved } from './days-that-move.ts'
import type { Accounts, AskedAbout, DocumentRead, DocumentReads, GatewayParts, PersonFacts, Repairs, RunFacts } from './parts.ts'
import { allAtOnce, HeardFirst, hearsWith } from './heard-first.ts'
import { outOfSeveral, standsIn } from './papers.ts'
import { stillOpen } from './unfinished.ts'
import { asRunPerson, lacksOf, personNow, shownPerson, toldOf, withPersonIn } from './of-person.ts'
import { type CheckWay, doorsOfCheck } from './of-check.ts'
import { type DocumentsWay, type NoWay, type OpenWay, wayToRecords } from './of-documents.ts'
import { gateOfProof, type ProofGate, type ProofWay } from './of-proof.ts'
import { inputPutBack } from './put-back.ts'
import { type ActionNames, type HeldForMorning, heldWords } from '../night-rest/index.ts'
import { besideRefused, checkedOnItsWay, contentEvent, foundIn, heldInFiles } from './in-files.ts'
import { AccessMissing, AskedAnew, NotAtThisHour, Paused, Refused, RefusedForNow, SystemAsks, SystemBusy, SystemSilent, WorkerMissing } from './refused.ts'
import { type PhonesOfAction, phonesFrom } from '../telephones/index.ts'
import { addressesRefused, asMeant } from './recipients.ts'
import { languageRefused } from './their-language.ts'
import { type Entry, type Holder, PreparedRelease, type PreparedAction, type PreparedLimit, type PreparedRead, type PreparedTool } from './release.ts'
import { ARRIVES_OTHERWISE, arrivesDetails, type ArrivesFit, arrivingAsTexts, tellOfArriving } from './as-it-arrives.ts'
import { amountsAsTexts, amountsDetails, type AmountsOfAction, WRONG_AMOUNT } from './right-amounts.ts'
import { isSignInRefused } from './sign-ins.ts'
import { type AsksFirst, type Asking, type Back, errorName, NO_SUCH_FILE, type NotSeen, personOf, type Seen, type SentLetter, Systems, writeWithinMs } from './systems.ts'
import { givenToUndo } from './undo-input.ts'
import { assertPublic, gateOfVisitor, SILENT } from './of-visitor.ts'
import { ANOTHER_DAY, detailsOfOtherDay, type OfAnotherDay, tellOtherDay, type WhichDayCounts } from './which-day.ts'

export interface GatewayOptions {
  /** Aborted when the program ends: calls that are out get their answer, and nothing new begins. */
  closing?: AbortSignal
}

const LONGEST_REQUEST_KEY = 500
const NAMED_CHANGES = 20
/** How many documents are looked at in the same moment, right before an action. */
const PAGES_AT_ONCE = 5
const CHECK_FAILED = 'A check could not be made, so nothing was done now. Try it again later.'
/** While something is stopped or away, the run waits and comes again; and with another input it is not what the people said yes to. */
/** By what an action is known as one that makes a telephone ring. */
export const namesOf = ({ id, title, connection: { name, app }, operation }: PreparedAction): ActionNames => ({ id, title, connection: name, app, operation })

const SAYS_NOTHING_ABOUT_A_YES: ReadonlySet<string> = new Set(['stopped', 'unavailable', 'approval_refused'])
/** An approval that a check of the content asks for, when the package names nobody for the action. */
const CONTENT_APPROVAL = { deadlineMs: 24 * 3_600_000, endMs: 48 * 3_600_000 }
/** What happened already counts in its limits, also when it is more than they allow. */
const NO_MAXIMUM = '999999999999999'
/** To a person who takes something back. */
const NOT_FOR_UNDO = 'The system asks something back before it does this, and nobody is asked for it while something is taken back.'
/** What the ledger may need on top of the call, to write down the answer. */
const TO_WRITE_MS = 10_000

/** A person takes back what an attempt did. */
export interface UndoRequest {
  areaId: string
  /** The receipt of the action. */
  attemptId: string
  /** With the role of an operator. What is taken back happens in their name. */
  person: string
}
/** `undone_before`: it was taken back already, by the attempt with this number. While it is `waiting`, ask again after the yes. */
export type UndoResult = Exclude<ActionResult, { kind: 'needs_worker' }> | { kind: 'undone_before'; attemptId: string }

/** Why an action cannot be taken back. */
export type NoUndo = 'is_undo' | 'final' | 'did_not_happen' | 'unknown' | 'not_in_release' | 'missing_field' | 'no_release'

/** What taking an action back would do, before anybody does it. */
export interface UndoLook {
  attempt: LedgerAttempt
  /** The action that takes it back, and what it would get. Hidden values are signs. */
  undo: { actionId: string; input: JsonObject } | null
  why: { reason: NoUndo; message: string } | null
  /** The attempt that takes it back or has done so, unless that one failed. */
  undoneBy: LedgerAttempt | null
}

/**
 * What became of the data of an approval. The values in `changes` are what was read and what is there now, so they go to nobody who may not read them.
 * `answered`: who else has answered the customer since, and does not stand on the page of the approval yet. Not there: nobody has, or this answers nobody.
 * Null: the system does not tell it.
 */
export type LookedAgain =
  | { kind: 'same'; answered?: AnsweredMeanwhile[] | null }
  | { kind: 'changed'; changes: Change[]; answered?: AnsweredMeanwhile[] | null }
  /** Nobody could look, and why. */
  | { kind: 'refused'; code: Refusal; message: string }

/** One request, as the record knows it. */
interface Asked {
  request: ActionRequest
  /** The attempt that a person takes back; null for what an agent or a workflow does. */
  undoes: string | null
  by: Actor
  /** The input with signs in place of hidden values, once it is checked. Before that, as it was asked. */
  shown: JsonObject
}

/** One request on its way through the checks. */
/** The telephones of an action, and with `unread` the addresses that the agent has read nowhere too. */
interface PhonesLooked extends Pick<PhonesOfAction, 'asks' | 'reached' | 'written'> { unread: UnreadAddress[] }
const NO_PHONES: PhonesLooked = { reached: [], written: new Map(), asks: [], unread: [] }

interface Passage extends Asked {
  signal: AbortSignal | undefined
  /** Of a read: nobody waits for its answer any more. */
  enough?: AbortSignal | undefined
  /** The key was free, and this request has taken it. */
  isNew?: boolean
  run: RunFacts
  release: PreparedRelease
  by: Extract<Actor, { kind: 'agent' | 'workflow' | 'person' }>
  /** The attempt that is taken back. */
  first: LedgerAttempt | null
  /** Known from the third check on. */
  accounts: Accounts
  /** The person for whom the run works, known from the third check on for a tool that speaks of them. Null: nobody. */
  worksFor?: RunPerson | null
  /** Of a write: what people have answered to its system before this call. */
  back?: Back
  /** Of a write: why nobody was asked what the system wanted to know. */
  notAsked?: string
  /** Of a write: what its system has shown before, and what a person has said yes to. With the true values. */
  agreed?: ShownBefore
  /** Of a write that is an email: what the company wants to have below it. */
  below?: string | undefined
  /** What the action leaves behind: the value of a field, something with money, or a mere state. */
  about?: About
  /** It does so whatever stands there: the package says it (`do_it`). */
  isQuiet?: boolean
  /** What stands there now in place of what the last one has left. It is for the ledger alone. */
  standsNow?: string
  /** Of an action: out of which papers of a scan its values are. */
  papers?: FoundPapers | null
  /** A person looks at what an approval rests on, and waits for the answer. */
  isLook?: true
}

/** What of the texts of an action is right only for some days. */
interface Moving {
  words: MovingWord[]
  timeZone: string
  /** The day for which whoever has said yes was asked because of that. */
  askedFor: string | null
  /** Some of it says something else when it goes out, and nobody has read that. `goesOut`: when that is and why, in a sentence. */
  asks: { at: ReadAt; moved: MovingWord[]; goesOut: string } | null
}

interface Who {
  holder: Holder
  /** The agent that asked `holder` as its helper, or null. */
  /** Everybody above a helper, from the nearest to the first. */
  callers: Holder[]
  person: (PersonFacts & { id: string }) | null
  timeZone: string
}

/** Somebody else was faster. No name and no word of theirs: whoever decides again reads the conversation, with what they may see of it. */
function answeredAlready({ answers, receipts, reads, system }: Meanwhile): Refused {
  const what = `Somebody else has written to the customer in "${system}" meanwhile${answers.length > 1 ? `, ${answers.length} times` : ''}, last at ${answers[0]!.at}.`
  const details = { changes: receipts.map((observationId) => ({ observationId, record: null, field: null, isGone: false })) }
  return new Refused('data_changed', `${what} Read the conversation again (${reads.join(', ')}) and decide whether anything is left to say.`, details, receipts, `${what} The conversation is read again, and then it is decided whether anything is left to say.`)
}

/** Whether the answer of this read stands in the request, because somebody tries a draft with it. */
const isPinned = ({ request: { pinned } }: Pick<Passage, 'request'>, tool: PreparedTool): boolean => tool.kind === 'read' && pinned !== undefined && Object.hasOwn(pinned, tool.id)

/** Whose input or answer it is, for a server of the company. */
const aboutOf = ({ scope, agentId, tool }: Pick<ActionRequest, 'scope' | 'agentId' | 'tool'>, { workflowId }: Pick<RunFacts, 'workflowId'>): ContentAbout => ({ run: scope.runId, workflow: workflowId, ...(agentId !== null && { agent: agentId }), tool })

/** What the agent hears when it has read a letter of somebody who writes for somebody else. */
const spokenForThere = (output: Json): string[] => {
  const says = lettersIn(output, false).filter(({ sentences, isAnswered }) => sentences.length > 0 && !isAnswered)
  return says.length === 0 ? [] : [tellSpeaksFor({ proof: says.some(({ hasProof }) => hasProof) ? 'said' : null, isRead: true })]
}
/** What is told to somebody who writes for the customer is one thing and not two. And where they may speak for them, nothing of the customer is news to somebody else. */
function withoutSpokenFor(ofOthers: OfOthers | null, spoken: SpeaksForLook | null): OfOthers | null {
  if (ofOthers === null || spoken === null) return ofOthers
  const all = ofOthers.all.filter((one) => !spoken.may.includes(one.whose ?? '') && !spoken.fit?.given.some(({ path, written }) => path === one.path && written === one.written))
  return all.length === 0 ? null : { ...ofOthers, all }
}

/** An appointment that this action makes or moves. `odd`: why it cannot be then, or why somebody has to be asked. Null: nothing is odd about its time. */
interface AskedAppointment {
  times: AppointmentTimes
  lookedAt: Date
  /** The name of the calendar of whoever has signed in, the same for everybody who writes there. */
  own: string
  odd: OddTime | null
  /** Who has decided has read all of it, or the agent has heard it. */
  isKnown: boolean
}

/** What is odd about an action in a way that the agent behind it can put right most often. `told`: what that agent hears now, before a person is asked. */
interface Odd {
  several: SeveralFit | null
  ofOthers: OfOthers | null
  inside: InTheLetter | null
  confirmed: ConfirmedFit | null
  grants: GrantsFit | null
  seenNothing: SeenNothing | null
  speaksFor: SpeaksForFit | null
  papers: FoundPapers | null
  promised: PromisedFit | null
  amounts: AmountsOfAction | null
  arrives: ArrivesFit | null
  otherDay: OfAnotherDay | null
  cameIn: CameInFit | null
  appointment: AskedAppointment | null
  nobody: NobodyReadsFit | null
  otherwise: ReachFit | null
  onlyClaimed: OnlyClaimedFit | null
  standsOtherwise: StandsFit | null
  waits: WaitsFit | null
  asksFirst: AskReason[]
  inLanguage: UnfinishedText[]
  /** What the system keeps otherwise of such an input, as the last times have shown. */
  ahead: Array<OtherwiseRow & { letters: number }>
  /** That this text would be cut. Alone, its agent hears it only when the same was not done before. */
  cut: Refused | null
  told: Refused[]
}

interface CheckedInput {
  /** With the true values: for the decisions of the gateway and for the business system alone. */
  value: JsonObject
  shown: JsonObject
  /** A person has to allow that this leaves. */
  needsPerson: boolean
  /** The next change waits for a person, whatever the package says. */
  raisesApproval: boolean
  /** The servers of the company because of which a person is asked. */
  checks: CheckFinding[]
  /** What stands in the files that leave with it, where that is a reason to ask a person. */
  inFiles: FoundInFile[]
}

export class Gateway implements ActionGateway {
  private readonly releases: KeptReleases<PreparedRelease | null>
  private readonly systems: Systems
  private readonly others: AnsweredByOthers
  private readonly closing: AbortSignal
  private readonly working = new Set<Promise<unknown>>()

  constructor(
    private readonly parts: GatewayParts,
    options: GatewayOptions = {},
  ) {
    this.systems = new Systems(parts)
    this.others = new AnsweredByOthers(parts, this.systems)
    this.releases = new KeptReleases({ weigh: (release) => release?.bytes ?? 0, clock: parts.clock })
    this.closing = options.closing ?? new AbortController().signal
  }

  /** Ends when no request is at work any more. */
  async idle(): Promise<void> {
    while (this.working.size > 0) await Promise.allSettled(this.working)
  }

  /** How a check of a ready connection asks its system (RDY-3). Nothing else goes this way. */
  forCheck(way: CheckWay): DoorsOf {
    return (needs) => doorsOfCheck(this.parts, this.systems, way, needs)
  }

  /** The same for a check of a database, an index, a model or a service that looks at texts (RDY-4). */
  forProof(way: ProofWay): ProofGate {
    return gateOfProof(this.parts, this.systems, way)
  }

  /** How the records are asked that documents name, when no run asks: with the rights of this person (USE-11). Null: nobody can, and `why` says it. */
  async forDocuments(way: DocumentsWay): Promise<OpenWay | { why: NoWay }> {
    const release = await this.release(way.areaId, way.package.digest)
    return wayToRecords(this.parts, this.systems, release, (entries, day) => this.offOn(way.areaId, release!, entries, day), way)
  }

  act(request: ActionRequest, signal?: AbortSignal, enough?: AbortSignal): Promise<ActionResult> {
    return this.counted(this.actNow(request, signal, enough))
  }

  private async actNow(request: ActionRequest, signal?: AbortSignal, enough?: AbortSignal): Promise<ActionResult> {
    const problem = notJson({ ...request, approvalId: request.approvalId ?? null })
    if (problem) throw new TypeError(`The request ${JSON.stringify(request.requestKey)} is not JSON: ${problem}`)
    if (request.requestKey === '' || Buffer.byteLength(request.requestKey) > LONGEST_REQUEST_KEY) throw new TypeError(`The key of a request has 1 to ${LONGEST_REQUEST_KEY} bytes`)
    if (request.calledBy !== undefined && request.agentId === null) throw new TypeError('Only an agent can be called by another one')
    if (request.accessKey !== undefined && request.agentId === null) throw new TypeError('Only an agent asks with an access key')
    if (isUndoKey(request.requestKey)) throw new TypeError('An undo is asked for with `undo`')
    signal?.throwIfAborted()
    const asked: Asked = { request: structuredClone(request), undoes: null, shown: request.input, by: agentOf(request) ?? { kind: 'system' } }
    try {
      const by: Passage['by'] | null = agentOf(request)
      const { run, release } = await this.begin(asked.request.scope)
      const passage: Passage = Object.assign(asked, { run, release, signal, enough, first: null, accounts: new Map<string, string>(), by: by ?? { kind: 'workflow' as const, id: run.workflowId } })
      if (request.pinned && !run.isTry) throw new Refused('not_valid', 'Only a try of a draft has pinned answers.')
      if (request.tool.kind === 'read') onlyReads()
      return await this.withAccess(passage, () => (request.tool.kind === 'read' ? this.read(passage) : this.change(passage)))
    } catch (err) {
      // the engine does it once more when there is room
      if (err instanceof NoRoom) throw err
      return await this.no(asked, err, signal)
    }
  }

  /**
   * Takes back what an action did, with the action that its package names in `undo`. It works after the run is over, and with a
   * release that was taken back. Each field of its input has the value of the field with the same name in what the action
   * answered, or else in what it was asked.
   */
  undo(request: UndoRequest, signal?: AbortSignal): Promise<UndoResult> {
    return this.counted(this.undoNow(request, signal))
  }

  /** For whoever thinks about it: nothing is asked of the business system, and no policy, stop or limit yet. Null: there is no such action. */
  async lookAtUndo({ areaId, attemptId }: Omit<UndoRequest, 'person'>): Promise<UndoLook | null> {
    const { ledger } = this.parts
    const [attempt, undoneBy] = await Promise.all([ledger.get(areaId, attemptId), ledger.undoOf(areaId, attemptId)])
    if (!attempt) return null
    const no = ({ message, details }: Refused): UndoLook => ({ attempt, undoneBy, undo: null, why: { reason: (details?.reason ?? 'no_release') as NoUndo, message } })
    try {
      const { release } = await this.begin(attempt.scope)
      const actionId = undoOf(attempt, release.tool({ kind: 'action', id: attempt.actionId }))
      return { attempt, undoneBy, why: null, undo: { actionId, input: undoInput(attempt, release.tool({ kind: 'action', id: actionId })) } }
    } catch (err) {
      if (err instanceof Refused) return no(err)
      throw err
    }
  }

  /**
   * Where an action went of which the package wants to have that as before (`approval.as_before`), with the signs of hidden values, and in which case: whoever is asked about
   * another place compares both. Null: nobody can read it any more, such as after the values of its case were deleted.
   */
  async wentTo({ areaId, attemptId }: { areaId: string; attemptId: string }): Promise<{ caseId: string; to: string[] } | null> {
    const attempt = await this.parts.ledger.get(areaId, attemptId).catch((err: unknown) => void this.parts.log.warn('place_not_read', { attempt: attemptId, problem: errorName(err) }))
    if (!attempt || typeof attempt.input !== 'object' || attempt.input === null) return null
    const { areaId: area, runId, releaseDigest, caseId } = attempt.scope
    const [release, run] = await Promise.all([this.release(area, releaseDigest), this.parts.facts.run(area, runId)])
    const tool = release?.tool({ kind: 'action', id: attempt.actionId })
    if (tool?.kind !== 'action' || !tool.approval?.place || !run) return null
    const to = partsSaid(tool.approval.place.to, { input: attempt.input, run: runOf(attempt, run, run.timeZone) })
    return to.length === 0 ? null : { caseId, to }
  }

  private async undoNow({ areaId, attemptId, person }: UndoRequest, signal?: AbortSignal): Promise<UndoResult> {
    signal?.throwIfAborted()
    const first = await this.parts.ledger.get(areaId, attemptId).catch((err: unknown) => err as Error)
    if (first === null) return { kind: 'refused', code: 'cannot_undo', message: 'There is no such action.' }
    if (first instanceof Error) {
      const { code, message } = this.unavailable(null, first)
      return { kind: 'refused', code, message }
    }
    const by = { kind: 'person', id: person } as const
    const request: ActionRequest = { scope: first.scope, requestKey: undoKey(attemptId), tool: { kind: 'action', id: first.actionId }, input: {}, agentId: null, forPerson: person, observationIds: [] }
    const asked: Asked = { request, undoes: attemptId, shown: {}, by }
    try {
      const passage: Passage = Object.assign(asked, await this.begin(first.scope), { by, signal, first, accounts: new Map<string, string>() })
      await this.who(passage)
      const [action, before] = [passage.release.tool(request.tool), await this.parts.ledger.undoOf(areaId, attemptId)]
      if (before?.state === 'done') return { kind: 'undone_before', attemptId: before.attemptId }
      request.tool = { kind: 'action', id: undoOf(first, action) }
      request.input = asked.shown = undoInput(first, passage.release.tool(request.tool))
      const result = await this.withAccess(passage, () => this.change(passage))
      // a person waits for nothing, and can ask again
      if (result.kind === 'needs_worker') throw new Refused('unavailable', result.isAtWork ? 'The agent of the other platform works on taking this back. What came of it is seen here when it is done.' : 'No action worker is there now that can take this back. Try it again when one is.')
      // somebody else was faster, or the same work was done without naming what it takes back
      return result.kind === 'done' && !passage.isNew ? { kind: 'undone_before', attemptId: result.receipt } : result
    } catch (err) {
      return await this.no(asked, err, signal)
    }
  }

  /**
   * What is different now of the data on which an approval rests, for whoever decides about it. It asks the business systems what the check of
   * the data would ask after a yes. It changes nothing, and nothing of it stands in the record. Null: there is no such approval.
   */
  lookAgain({ areaId, approvalId }: { areaId: string; approvalId: string }, signal?: AbortSignal): Promise<LookedAgain | null> {
    return this.counted(this.lookAgainNow(areaId, approvalId, signal))
  }

  private async lookAgainNow(areaId: string, approvalId: string, signal?: AbortSignal): Promise<LookedAgain | null> {
    signal?.throwIfAborted()
    const approval = await this.parts.approvals.get(areaId, approvalId)
    if (approval === null) return null
    const { scope, requestKey, actionId, input, observationIds, seenBy } = approval.request
    try {
      const { run, release } = await this.begin(scope)
      const tool = release.tool({ kind: 'action', id: actionId })
      if (tool?.kind !== 'action') throw new Refused('not_valid', 'The release of this run does not have this action.')
      const by = { kind: 'workflow', id: run.workflowId } as const
      const { own, others } = await this.accountsOf(areaId, release, by, run, connectionsOf(tool))
      const request: ActionRequest = { scope, requestKey, tool: { kind: 'action', id: actionId }, input, agentId: null, forPerson: null, observationIds, ...(seenBy && { seenBy }) }
      const passage: Passage = { request, undoes: null, by, shown: input, run, release, signal, first: null, accounts: new Map([...others, ...own]), isLook: true }
      await this.stop(passage, tool)
      const result = await this.compared(passage, tool, { ...this.asking(passage), note: async () => {} }, null, await this.documentReads(passage))
      const answered = await this.answeredOf(passage, tool, approval)
      const more = answered?.length !== 0 && { answered }
      return result.kind === 'same' ? { kind: 'same', ...more } : { ...result, ...more }
    } catch (err) {
      if (signal?.aborted) throw signal.reason
      if (err instanceof AccessMissing) return { kind: 'refused', code: 'no_access', message: `It was read with the account of a person, and they have to connect their account of "${err.connection}" again.` }
      if (err instanceof WorkerMissing) return { kind: 'refused', code: 'unavailable', message: 'No action worker is there now that can read it again. Look once more when one is.' }
      const { code, message } = err instanceof Refused ? err : this.unavailable(actionId, err)
      return { kind: 'refused', code, message }
    }
  }

  private counted<T>(work: Promise<T>): Promise<T> {
    this.working.add(work)
    const end = () => void this.working.delete(work)
    work.then(end, end)
    return work
  }

  /** Does it. When the person behind it has to connect their account first, asks them; when an action worker has to come first, the run waits for it. */
  private async withAccess(p: Passage, way: () => Promise<ActionResult>): Promise<ActionResult> {
    try {
      return await way()
    } catch (err) {
      if (err instanceof WorkerMissing) {
        if (p.undoes === null) await this.noteAsked(p)
        return { kind: 'needs_worker', waitId: err.waitId, ...(err.isAtWork && { isAtWork: true as const }), ...(err.broken !== undefined && { broken: err.broken }), ...(err.attemptId !== undefined && { attemptId: err.attemptId }) }
      }
      if (err instanceof SystemAsks) {
        await this.noteAsked(p)
        return { kind: 'needs_access', questionId: err.questionId, isAsked: true }
      }
      if (!(err instanceof AccessMissing)) throw err
      const { connection, personId } = err
      if (p.undoes !== null) throw new Refused('no_access', `Taking this back needs your own account of "${connection}". Connect it first.`, { connection })
      await this.noteAsked(p)
      const asked = await this.parts.personAccess!.ask({ scope: p.request.scope, requestKey: p.request.requestKey, connection, personId })
      if (asked.kind === 'no') throw new Refused('no_access', asked.message, { connection, person: personId })
      // connected in this moment
      return asked.kind === 'ready' ? await way() : asked
    }
  }

  // --- The two ways -------------------------------------------------------------------------------------------------------

  private async read(p: Passage): Promise<ActionResult> {
    const { request } = p
    const known = p.release.tool(request.tool)
    await this.stop(p, known) // 1
    const who = await this.who(p) // 2
    const tool = this.tool(p, who, known) // 3
    if (tool.kind !== 'read') throw new Refused('not_named')
    const open = request.agentId === null ? null : p.release.forVisitors(request.agentId)
    const gate = open && (await gateOfVisitor(open, { request, run: p.run, isTest: this.parts.isTest ?? false, visitors: this.parts.visitors }))
    await this.forWhom(p, tool, who)
    await this.access(p, tool)
    await this.state(p, who, tool) // 4
    const input = await this.input(p, tool) // 5
    if (input.needsPerson) {
      const { inFiles } = input
      waitForAway(input.checks)
      throw new Refused('content', `${inFiles.length === 0 ? '' : `${heldInFiles(inFiles)} `}A person has to allow that this leaves, and nobody is asked for a read.`, inFiles.length === 0 ? undefined : { files: inFiles as unknown as JsonObject[] })
    }
    // What was asked is kept beside what was seen, and the database takes no such text. The same read would fail in the same way each time, so
    // the system is not asked at all, and the asker hears that the input is wrong and not that it should try again later
    const unkept = unsaveableIn(input.shown)
    if (unkept) throw new Refused('bad_input', `The input does not fit. ${unkept.join('.') || 'The input'}: This text holds a character that cannot be kept, the character 0 or half of a character.`)
    const { allowedBy, asking } = await this.policy(p, who, tool, input) // 6
    if (asking.length > 0) throw notNow(awayWords(asking.map(({ check }) => check)))
    let back: Back | undefined
    // nobody asks the system for what is pinned
    if (!isPinned(p, tool)) {
      await this.connected(p, tool)
      await this.personAccess(p, tool)
      await this.worker(p, tool, input.value)
      back = await this.back(p, tool)
    }
    p.signal?.throwIfAborted()

    await this.noteAsked(p)
    // an agent of another kit asks once, and its run has nobody who waits
    const about = { ...this.asking(p), back, ...(this.parts.tasks && request.accessKey === undefined && { mayWait: true as const }) }
    const { enough } = p
    const seen = await this.readNow(p, enough ? { ...about, signal: AbortSignal.any([about.signal, enough]) } : about, tool, input.value, personOf(tool, request.forPerson), { id: request.forPerson, shown: input.shown }).catch((err: unknown): Extract<Seen, { kind: 'not_known' }> => {
      if (!enough?.aborted || p.signal?.aborted) throw err
      return { kind: 'not_known', code: 'canceled', message: 'The read was canceled.' }
    })
    p.signal?.throwIfAborted()
    const { requestKey } = request
    if (seen.kind !== 'done') {
      if (seen.kind === 'not_known' && seen.waitsFor !== undefined) {
        await this.otherAgent(p, seen.waitsFor)
        return this.read(p)
      }
      // it ended between our look and the call
      const failed = seen.source === undefined ? tool : { ...tool, connection: systemsOf(tool).find(({ name }) => name === seen.source)! }
      if (seen.code === NO_PERSON_ACCESS) throw new AccessMissing(p.accounts.get(failed.connection.name)!, request.forPerson!)
      if (seen.code === NO_WORKER) await this.worker(p, tool, input.value, true)
      await this.repaired(p, failed, seen.code)
      if (seen.code === HELD_BACK) await this.stop(p, tool)
      if (seen.code === ASKS_BACK && (await this.isAnswered(p, tool, back))) return this.read(p)
      if (seen.kind === 'not_sent' && seen.code === SETTINGS_AWAY) throw notNow(seen.message)
      // whether the system knows such a thing is told to nobody who has not proven who they are
      if (seen.kind === 'refused') await gate?.holds(undefined)
      const declined = seen.kind === 'refused' ? declinedBy(back, seen.message) : null
      const said = declined ?? { code: seen.code, message: gate?.proof ? SILENT : seen.message }
      if (seen.kind === 'refused') return this.end(p, 'refused', { type: 'action.refused', v: 2, requestKey, problem: recordedProblem(said), allowedBy: [] }, { kind: 'refused', ...said, ...bySystem(declined ? declined.message : gate?.proof ? undefined : seen.said) })
      return this.end(p, request.nth === undefined ? 'failed' : `failed/${request.nth}`, { type: 'action.failed', v: 2, requestKey, attemptId: null, problem: recordedProblem(said), saw: null, allowedBy: [] }, { kind: 'failed', ...said })
    }
    await gate?.holds(seen.output)
    if (!seen.shown) throw new Refused('content', 'A check of the content refuses the answer of the system, so it cannot be shown.')
    const output = seen.shown.value
    await gate?.noteRead(seen.output)
    // a page of a base passes nothing on
    const isColleague = tool.use ? undefined : await this.parts.passedOn?.colleagues(request.scope.areaId, seen.output)
    const { observationId } = await this.parts.observations.keep({ scope: request.scope, tool: request.tool, input: p.shown, forPerson: request.forPerson, at: seen.at, version: seen.version, output, ...(tool.use && { documents: pagesOf(seen.sources, tool.use, request.agentId === null) }), ...(tool.connection.kind === 'app' && { mailSender: senderDoubtIn(seen.output, isColleague) }) })
    // a list is noted only for a package that takes files away there, or writes over them: such a list can come every few minutes
    const met = (seen.met ?? []).filter(({ digest }) => digest !== null || p.release.takesFilesOf(tool.connection.name))
    if (met.length > 0) await this.parts.observations.noteFiles({ scope: request.scope, connection: p.accounts.get(tool.connection.name)!, files: met, observationId, at: seen.at })
    if (back && back.answers.length > 0) await this.parts.asksBack!.noteRead(askedAbout(request), observationId)
    // where nobody says when it came. What stands in a file that came with it has the same moment (`../letter-files`)
    const cameAt = new Date(seen.at)
    // a page of a base is no letter
    const letters = tool.use || !(this.parts.ownData || this.parts.promises || this.parts.wanted || this.parts.dangers) ? [] : namedLettersOfAnswer(output, seen.output, isColleague).map((one) => ({ ...one, at: one.at ?? cameAt }))
    const withPeople = (await this.parts.ownData?.keep(request.scope, this.parts.ownData.find(request.scope.areaId, () => letters))) ?? []
    const wanted = (await this.parts.wanted?.keep(request.scope, this.parts.wanted.find(request.scope.areaId, () => letters))) ?? null
    const before = await this.parts.promises?.inLetters(request.scope, [...new Set(letters.flatMap(({ sender }) => sender ?? []))])
    const dangers = this.parts.dangers?.find(request.scope.areaId, () => letters) ?? []
    const danger = (await this.parts.dangers?.keep(request.scope, dangers, observationId)) ?? []
    const passedOn = tool.use || request.agentId === null ? null : ((await this.parts.passedOn?.tell(request.scope, output, seen.output)) ?? null)
    const { sources, used = null, leaves = null } = seen
    // whoever works on a case of December hears that a document holds from January only
    const otherDay = request.agentId === null ? null : ((await this.parts.whichDay?.beside({ ...this.inCase(p, who.timeZone), sources, output, read: request.tool, forPerson: request.forPerson, about: request.about ?? {}, askWith: fieldOfDay(tool.operation.holds_on), before: async () => (await this.documentReads(p)).reads })) ?? null)
    const dead = tool.use || request.agentId === null || !this.parts.deaths ? [] : deadRecords(output, { year: cameAt.getUTCFullYear() })
    const notes = [...seen.notes, ...(passedOn === null ? [] : [passedOn]), ...(dead.length > 0 ? [diedInRecord(dead.map(({ field }) => field), dead.length)] : []), ...(otherDay === null ? [] : [otherDay]), ...(danger.length > 0 ? [tellOfDanger(danger)] : []), ...(withPeople.length > 0 ? [toldToAgent(withPeople)] : []), ...(before || wanted ? [promisesForAgent([...(wanted?.promised ?? []), ...(before?.promised ?? [])], (before ?? wanted)!.today)] : []), ...(!tool.use && this.parts.promised && saysPromised(output) ? [PROMISED_THERE] : []), ...(tool.use || !this.parts.notAttached ? [] : [tellNotAttached(notAttachedIn(output))].filter((one) => one !== null)), ...(tool.use || !this.parts.speaksFor ? [] : spokenForThere(output)), ...(tool.use || request.agentId === null || !this.parts.howToReach ? [] : [tellWishes(wishesOfAnswer(output, seen.output, isColleague))].filter((one) => one !== null)), ...(tool.use || request.agentId === null || !this.parts.theirWord ? [] : [tellClaims(claimsIn(output, false))].filter((one) => one !== null))]
    const documents = sources.map(({ parts: _, places: __, ...one }) => one)
    return this.end(p, `done/${observationId}`, { type: 'action.done', v: 7, before: false, requestKey, receipt: observationId, output, allowedBy, saw: null, notes, documents, used, leaves }, doneWith(output, observationId, notes, sources))
  }

  /** One read. For a decision, only documents that their owner has approved are in the answer (KDL-5). */
  private async readNow(p: Passage, asking: Asking, tool: PreparedRead, input: JsonObject, forPerson: string | null, asker: { id: string | null; shown: JsonObject }): Promise<(Extract<Seen, { kind: 'done' }> & { sources: SourceDocument[] }) | Exclude<Seen, { kind: 'done' }>> {
    if (tool.use === null || isPinned(p, tool)) {
      const read = () => (tool.asks === null ? this.systems.read(asking, tool, input, forPerson) : this.question(p, asking, tool, tool.asks, input, forPerson, asker))
      const seen = isPinned(p, tool) ? await this.systems.pinned(asking, tool, p.request.pinned![tool.id]!) : await read()
      return seen.kind === 'done' ? { ...seen, sources: [] } : seen
    }
    const { agentId, scope: { areaId }, about } = p.request
    const { pages } = this.parts
    const connection = p.accounts.get(tool.connection.name)!
    // the input of a read comes from the model when an agent asks, and no model says which pages are approved for the case
    const on = dayAsked(tool.operation.holds_on, input, (moment) => dayIn(moment, p.run.timeZone))
    if (typeof on === 'object' && on !== null) return { kind: 'refused', code: 'bad_input', message: on.problem }
    const here = { day: this.today(p), on, timeZone: p.run.timeZone, about: about ?? (agentId === null ? p.request.input : {}) }
    // and no model says in which documents of a base this case may look
    const fixed = operationFor(tool.operation, here)
    if ('problem' in fixed) return { kind: 'refused', code: 'not_for_case', message: fixed.problem }
    const approvals = (await pages?.of(areaId, connection)) ?? []
    const records = await this.recordsFor(p, asking, tool, asker)
    const seen = await this.systems.read(asking, { ...tool, operation: fixed.operation }, input, forPerson, tool.use === 'decide' ? usableOf(approvals, here) : undefined, records)
    if (seen.kind !== 'done') return seen
    const sources = sourcesOf(seen.documents, [...approvals, ...approvalsIn(seen.documents)], tool.use, here)
    // the answer has nothing of another version, so it stays right when this cannot be noted. The next read notes it
    await pages?.seen(areaId, connection, versionsOf(seen.documents)).catch((err: unknown) => this.parts.log.warn('page_versions_not_noted', { connection, problem: errorName(err) }))
    return { ...seen, sources, notes: tool.use === 'decide' || on !== null ? [...seen.notes, ...notesFor(sources)] : seen.notes }
  }

  /**
   * What a search may ask about the records that its documents name (#2475, docs/agents/knowledge-facts.md). Their sources stand beside the search, and each of them is asked with the rights of this
   * agent, of whoever called it and of the person, over the way of every read. One that somebody has stopped, that is closed to one of them or that is away takes its names out of the answer: the
   * documents are found without them, and the answer says what is missing. A search without "things" has none.
   */
  private async recordsFor(p: Passage, asking: Asking, tool: PreparedRead, { id, shown }: { id: string | null; shown: JsonObject }): Promise<ToolCall['records']> {
    const { scope: { areaId }, forPerson, agentId, tool: { id: toolId } } = p.request
    if (tool.records.length === 0) return undefined
    if (!this.parts.mayAskAcross?.(areaId)) return { code: 'several_sources', message: `Whose documents these are could not be looked up, because questions over several sources are off in this area. ${howToTurnOn(['across'])}` }
    const person = id === null ? null : await this.parts.facts.person(areaId, id)
    // nobody hears without a person whether a record is there
    if (id === null || !person?.isHere) return { code: 'no_person', message: 'Whose documents these are is said only to somebody who may see it, and nobody is named here for whom it is asked.' }
    const now = this.parts.clock.now()
    const off = this.off(p, tool.records.flatMap(({ entries }) => entries))
    // whether what somebody typed has a value in it that they do not see is known of the whole input
    const typed = { true: JSON.stringify(p.request.input), shown: JSON.stringify(shown) }
    const toolFor = ({ connection: name }: RecordSource, operation: JsonObject): PreparedRead => {
      const { own, ...connection } = tool.beside.find((one) => one.name === name)!
      return { ...tool, connection, own, operation, input: NO_INPUT, person: null, others: [], beside: [], records: [], use: null, inTries: null }
    }
    const whose = [p.by, ...callersOf(p.request).map((calledBy) => ({ kind: 'agent' as const, id: calledBy }))]
    return recordsOfCall({
      sources: tool.records, accountOf: (name) => p.accounts.get(name), asker: { id, email: person.email }, today: (zone) => dayOf(now, zone ?? p.run.timeZone),
      askableOf: async (source) => {
        const isOff = await off
        return isOff.has(`thing/${source.thing}`) ? null : askableFor(mapOf(source), isOff, person.roles, this.today(p))
      },
      whyNot: async (source) => {
        const one = toolFor(source, {})
        const { name, app, access } = one.connection
        for (const who of whose) {
          const isOpen = (who.kind === 'agent' || who.kind === 'workflow') && (await this.accountsOf(areaId, p.release, who, p.run, [name])).own.has(name)
          if (!isOpen) return `"${name}" may not be used here.`
        }
        if (await this.stopFor({ ...p.request, agentIds: agentId === null ? [] : [agentId, ...callersOf(p.request)], toolId, workflowId: p.run.workflowId, accounts: p.accounts }, one)) return `A person has stopped "${name}".`
        if (app !== undefined && (this.parts.whyNotApp?.(p.release.name, app) ?? null) !== null) return `"${name}" may not be used here.`
        if (access === 'person' && (await this.parts.personAccess?.look(areaId, p.accounts.get(name)!, forPerson ?? id)) !== 'ready') return `The person has not connected "${name}".`
        return null
      },
      ask: (source, operation, into, signal) => {
        const one = toolFor(source, operation as unknown as JsonObject)
        const question = { ...operation.asks, used: { ...operation.asks.used, partly: operation.tables.flatMap(({ id: table, seen }) => (seen.where === null ? [] : [table])) } }
        return this.systems.rowsOf({ ...asking, signal, asked: (sent) => this.writeAsked(p, one, { ok: true, operation, question, example: null }, sent, typed) }, one, personOf(one, forPerson), into)
      },
    })
  }

  /** A question that a model wrote (DAT-5). It is held against the map as it can be used today, with the rows that the person who asks may see. */
  private async question(p: Passage, asking: Asking, tool: PreparedRead, asks: Asks, input: JsonObject, forPerson: string | null, { id, shown }: { id: string | null; shown: JsonObject }): Promise<Seen> {
    const refused = (code: string, message: string): Seen => ({ kind: 'refused', code, message })
    const { areaId } = p.request.scope
    const person = id === null ? null : await this.parts.facts.person(areaId, id)
    // which rows somebody sees stands in the map for each role. Without a person there is no role, and so no row
    if (id === null || !person?.isHere) return refused('no_person', 'Questions about tables are answered with the rows that a person may see, and nobody is named here for whom it is asked.')
    const query = { true: String(input.query), shown: String(shown.query) }
    const now = this.parts.clock.now()
    const ofPackage = askableFor(asks, await this.off(p, asks.entries), person.roles, this.today(p))
    // the files are found again for each question, so one that is gone is not asked any more, and nobody asks for that of somebody else
    const given = asks.given && this.parts.caseFiles ? askableGiven((await this.parts.caseFiles.givenTables({ areaId, caseId: p.request.scope.caseId, personId: id, timeZone: p.run.timeZone }, asking.signal)).tables, asks.given.taken, p.run.timeZone) : null
    const askable = given ? withGiven(ofPackage, given) : ofPackage
    const made = askedOperation(asks, askable, query, { ...person, id }, (zone) => dayOf(now, zone ?? p.run.timeZone), given?.places)
    if (!made.ok) return refused(BAD_QUERY, made.message)
    if (asks.across) return this.across(p, asking, tool, { asks, made, askable, input, query })
    const { operation } = made
    const note = (sent: AskedDatabase): Promise<void> => this.writeAsked(p, tool, made, sent, query)
    return this.systems.read({ ...asking, asked: note }, { ...tool, operation: operation as unknown as JsonObject }, input, forPerson)
  }

  /**
   * A question that may go to several sources (docs/agents/questions-across.md). What the gateway has looked at before holds for every one of them: the stops, the rights, the settings and the
   * access of the person. Here each source gets its own part, over the way of every other read, and the record says what each of them was asked and how it was put together.
   */
  private async across(p: Passage, asking: Asking, tool: PreparedRead, { asks, made, askable: { tables, overThings }, input, query }: { asks: Asks; made: Extract<Made, { ok: true }>; askable: Askable; input: JsonObject; query: AskedQuery }): Promise<Seen> {
    const { operation: whole } = made
    const question = whole.asks
    const { forPerson } = p.request
    const sourceOf = (name: string): PreparedRead => {
      const { own, ...connection } = tool.others.find((one) => one.name === name) ?? { ...tool.connection, own: tool.own }
      return { ...tool, connection, own, ...(name !== tool.connection.name && { inTries: null }) }
    }
    const all: AskedAcross = {
      question, tables, matches: asks.map.matches ?? {}, asker: whole.asker, limit: asks.limit, outputSchema: tool.output as unknown as JsonObject,
      // the rules of a database about rows hold for a person whom it knows, and it knows nobody who comes with the account of the connection
      others: (name) => ({ ...(asks.person && sourceOf(name).connection.access === 'person' && { person: asks.person }), ...(asks.behind && { behind: asks.behind }) }),
      seesAll: (name) => sourceOf(name).connection.access !== 'person',
    }
    const isOfNumbers = isAcross(question) && overThings !== undefined
    const planned = isOfNumbers ? null : planOf(all)
    let isTold = false
    const together = (told: PutTogether): Promise<void> => {
      isTold = true
      return this.writeTogether(p, told, entriesOf(asks, question, told.parts.flatMap((part) => part.tables), told.matches))
    }
    /** No source was asked, and the record says all the same that somebody wanted to know it. */
    const noneAsked = (code: string): Promise<void> => together({ parts: [], rows: null, ms: 0, together: null, code, partners: [], matches: [] })
    if (planned?.ok === false) {
      const no = notPlanned(planned)
      const asked = new Set(everyTableOf(question).map(({ id }) => id))
      const itsTables = tables.filter(({ id }) => asked.has(id))
      if (this.parts.mayAskAcross?.(p.request.scope.areaId) && (itsTables.some(({ thing }) => thing !== undefined) || new Set(itsTables.map(({ connection }) => connection)).size > 1)) await noneAsked(no.code)
      return no
    }
    const only = planned?.plan.last === null && question.chosen === undefined ? planned.plan.parts[0] : undefined
    // one source knows all of it, and it is asked as if there were no other
    if (only) {
      const source = sourceOf(only.connection)
      const operation = { ...asks.others, ...operationOf(only, all) }
      const seen = await this.systems.read({ ...asking, asked: (sent) => this.writeAsked(p, source, { ...made, operation }, sent, query) }, { ...source, operation: operation as unknown as JsonObject }, input, personOf(source, forPerson))
      return seen.kind === 'done' ? seen : { ...seen, source: only.connection }
    }
    // the part can go off while a release that needs it is active
    if (!this.parts.mayAskAcross?.(p.request.scope.areaId)) return { kind: 'refused', code: 'several_sources', message: `This question needs several sources, and questions over several sources are off in this area. Ask one of them alone. ${howToTurnOn(['across'])}` }
    const seen = await this.systems.across(asking, { ...tool, operation: whole as unknown as JsonObject }, input, forPerson, {
      sourceOf,
      asked: (source, operation, part, sent) => this.writeAsked(p, source, { ...made, operation }, sent, query, part),
      work: async (sources, signal) => {
        const options = { signal, now: () => this.parts.clock.now() }
        const { outcome, failed, told } = await (isOfNumbers ? askNumbers({ ...all, question, overThings }, sources, options) : askAcross(all, planned!.plan, sources, options))
        await together(told)
        return { outcome, failed }
      },
    })
    // the settings of a source went away between our look and the question
    if (!isTold && 'code' in seen) await noneAsked(seen.code)
    return seen
  }

  /** Those of these entries of the map that nobody may use today. A question can do without them. */
  private off(p: Passage, entries: readonly Entry[]): Promise<Set<string>> {
    return this.offOn(p.request.scope.areaId, p.release, entries, this.today(p), p.run.connections)
  }
  private async offOn(areaId: string, release: PreparedRelease, entries: readonly Entry[], day: string, connections?: RunFacts['connections']): Promise<Set<string>> {
    const active = this.parts.packages.active.bind(this.parts.packages, areaId, release.name)
    const [closed, bad] = await Promise.all([
      Promise.all(entries.map(async (entry) => !entry.isApproved || (await release.whyNotToday(entry, day, active)) !== null)),
      this.parts.facts.notUsable(areaId, release.name, entries, connections),
    ])
    return new Set([...entries.filter((_, at) => closed[at]), ...bad].map(({ entry }) => entry))
  }

  private async change(p: Passage): Promise<ActionResult> {
    const { request, release } = p
    // Whatever was decided since: what this request did already is told, and never as a refusal. Unless a person takes it back: then it is not done
    const { attempt: before, before: earlier } = await this.parts.ledger.requestAndBefore(
      request.scope.areaId,
      { runId: request.scope.runId, requestKey: request.requestKey, actionId: request.tool.id },
      p.undoes === null ? release.takenBackWith(request.tool.id) : [],
    )
    if (before && before.state !== 'claimed' && this.parts.ledger.inputs.isSame(noteOf(before).asked, request.input) && !(await this.undoOfDone(p, before))) {
      const end = await this.outcome(p, before)
      if (!(await this.stillAsks(p, end))) return this.answer(p, end)
    }

    const known = release.tool(request.tool)
    await this.stop(p, known) // 1
    const who = await this.who(p) // 2
    const tool = this.tool(p, who, known) // 3
    if (tool.kind !== 'action') throw new Refused('not_named')
    await this.forWhom(p, tool, who)
    await this.access(p, tool)
    await this.state(p, who, tool) // 4
    const input = await this.input(p, tool) // 5
    const { allowedBy: policies, asking } = await this.policy(p, who, tool, input) // 6
    asking.push(...(await this.saidNo(p, who, input)))
    const died = await this.died(p, tool, input)
    if (died) asking.push({ check: DIED_CHECK, says: 'ask', reason: diedWords(died.letters.length > 0 ? null : died.field) })
    const phones = this.phones(p, tool, input)
    asking.push(...phones.asks)
    input.checks.push(...asking)
    await this.right(p, tool)
    await this.connected(p, tool)
    await this.personAccess(p, tool)
    await this.worker(p, tool, input.value)
    p.back = await this.back(p, tool)
    const letter = (this.parts.lettersOut || this.parts.messagesToOne) && p.undoes === null ? await this.systems.letterOf(this.asking(p), tool, input.value) : null
    const sends: JsonObject = letter ? { input: input.value, to: letter.to } : input.value
    p.below = await this.below(p, tool, input.value)
    const counted = await this.countsFor(p, sends)
    const own: Claim = { ...this.claimOf(p, tool, input, who.timeZone), ...(counted && { messages: counted.use }) } // the key of 7 and the amounts of 10
    const many = counted && (await this.manyMessages(p, counted.rule, own))
    const isTooMany = many !== null && counted?.rule.over === 'refuse'
    if (many && !isTooMany) {
      asking.push(many)
      input.checks.push(many)
    }
    // a letter to the same address came back because nobody has it
    const gone = p.undoes === null && p.by.kind !== 'person' ? await this.parts.lettersOut?.noSuchAddress(request.scope.areaId, sends) : null
    if (gone) {
      const finding: CheckFinding = { check: CAME_BACK_CHECK, says: 'ask', reason: cameBackWords(dayOf(gone, who.timeZone)) }
      asking.push(finding)
      input.checks.push(finding)
    }
    const real = await this.realPeople(p, tool, input, who)
    if (real) {
      asking.push(real)
      input.checks.push(real)
    }
    let claim = own
    const isLarge = this.needsApproval(p, tool, input, who.timeZone)
    let inParts = isLarge ? null : await this.inParts(p, tool, input, own, who.timeZone)
    let elsewhere = await this.elsewhere(p, tool, input, own, who.timeZone)
    const documents = await this.documentReads(p)
    // what an agent does itself is not held to any document, also when it was told what a step before has decided
    const hasOpenDocuments = documents.reads.length > 0 && (request.agentId !== null || documents.reads.some(({ isDecided }) => !isDecided))
    // whoever was asked for that reason has the last word, also when somebody has said the amount meanwhile
    const isCalculated = documents.isCalculated && (request.approvalId !== undefined || (await this.hasUnsaidMoney(p, tool, input)))
    // a day or a number that was chosen out of two, and whoever was asked about it has the last word as well
    const chosen = p.undoes === null ? ((await this.parts.taken?.look(request.scope, request.observationIds, { values: takenIn(tool.input, input.shown, who.timeZone), moments: momentsIn(tool.input, input.shown) }, request.approvalId !== undefined, { startedAt: p.run.startedAt, timeZone: who.timeZone })) ?? null) : null
    const asksChosen = chosen !== null && (chosen.asks || request.approvalId !== undefined)
    // a text that nobody has finished. Whoever was asked has read the same
    const unfinished = p.undoes === null ? ((await this.parts.unfinished?.look(request.scope, tool, input.shown, request.approvalId !== undefined, dayOf(this.parts.clock.now(), who.timeZone), request.nowhere)) ?? []) : []
    // what an agent hears before a person is asked, all of it at once. Whoever was asked has the last word about the same
    const { several, ofOthers, inside, confirmed, grants, seenNothing, speaksFor, papers, promised, amounts, arrives, otherDay, cameIn, nobody, appointment, otherwise, onlyClaimed, standsOtherwise, waits, asksFirst, inLanguage, ahead, cut, told } = await this.odd(p, tool, input, who, documents, phones.unread, own)
    if (told.length > 0) throw allAtOnce(cut ? [...told, cut] : told)
    const asksSeveral = several !== null && (several.asks || request.approvalId !== undefined)
    const asksPromised = promised !== null && (promised.asks || request.approvalId !== undefined)
    if (ofOthers) unfinished.push(...asUnfinished(ofOthers))
    if (inside) unfinished.push(...forTheOneWhoDecides(inside))
    if (confirmed) unfinished.push(...confirmed.all)
    if (amounts) unfinished.push(...amountsAsTexts(amounts.all))
    if (grants) unfinished.push(...grants.all)
    if (seenNothing?.isForPerson) unfinished.push(...seenNothing.all)
    // words of its texts that are right only for some days, such as "tomorrow"
    const moving = p.undoes === null ? await this.moving(p, tool, input, who.timeZone) : null
    p.papers = papers
    const { unread } = phones
    unfinished.push(...inLanguage)
    if (arrives) unfinished.push(...arrivingAsTexts(arrives.all, input.shown))
    const danger = await this.danger(p, tool, input)
    /** Why a person has to say yes to the time of this appointment, or what they have read before they did. */
    let atItsTime = appointment?.odd?.asks ? appointment.odd.shown : null
    /** Other actions that take the same time in this moment, as far as somebody has heard of them here. */
    const atTheSameTime: string[] = []
    let isHeld = isLarge || inParts !== null || elsewhere !== null || input.raisesApproval || asking.length > 0 || asksFirst.length > 0 || hasOpenDocuments || isCalculated || asksChosen || unfinished.some(asksPerson) || unread.length > 0 || asksSeveral || papers?.isMixed === true || asksPromised || otherDay !== null || cameIn?.asks === true || atItsTime !== null || nobody !== null || danger.length > 0 || speaksFor?.asks === true || otherwise !== null || onlyClaimed !== null || standsOtherwise !== null || waits !== null
    let takenBack: LedgerAttempt | null = null
    let doneBefore: LedgerAttempt | null = null
    let alike: LedgerAttempt | null = null
    // whether the last one has left the same there. Whoever does it themselves knows what they want. Undefined: nobody has asked yet, and the claim says it then
    const { leaves } = own
    let left: SameLeft | null | undefined = leaves && !p.isQuiet && this.parts.changesBack && p.by.kind !== 'person' ? undefined : null
    let back: PutsBack | null | undefined
    // with nothing between them, the key and the limit are one question to the ledger, which then writes the event too
    const { afterRestore } = p.run
    let looksFirst = isHeld || isTooMany || moving?.asks != null || request.observationIds.length > 0 || afterRestore !== null
    if (looksFirst) await this.noteAsked(p)

    for (;; looksFirst = true) {
      p.signal?.throwIfAborted()
      const looked: Awaited<ReturnType<PostgresLedger['findAndLeft']>> | null = looksFirst ? await this.parts.ledger.findAndLeft(claim, left === undefined ? { leaves: leaves!, requestKey: request.requestKey } : null) : null // 7
      const held = looked?.found ?? null
      if (looked && left === undefined) left = looked.left
      // A number that reads like another one may be the same one. Nobody says that it is done, and a person says whether it is done for this one
      alike = held?.kind === 'reads_alike' ? (held.attempt as LedgerAttempt) : null
      if (held && !alike) {
        const attempt = held.attempt as LedgerAttempt
        if (p.first && tookBackOther(attempt, p.first)) {
          claim = { ...own, key: [...own.key, `undoes ${p.first.attemptId}`] }
          continue
        }
        // A person has undone it on purpose, so no agent does it again by itself, and it is not told as done either
        const undo = await this.undoOfDone(p, attempt)
        if (undo?.state === 'done') {
          if (takenBack === null) await this.noteAsked(p)
          takenBack = undo
          doneBefore = attempt
          isHeld = true
          claim = againAfter(own, undo)
          continue
        }
        if (undo) throw new Refused('unavailable', 'A person is taking this back, and nobody knows yet whether that has happened. Ask again later.', { attemptId: undo.attemptId })
        if (held.kind === 'key_reused') throw new Refused('key_reused', 'This was done before with another input. If it is other work, it needs another key.', { attemptId: attempt.attemptId })
        // A claim of this same request that did not leave: the process stopped, or its twin is at work beside this one
        if (!(isOwn(p, attempt) && attempt.state === 'claimed')) {
          const end = await this.outcome(p, attempt)
          if (end.state === 'failed' && end.contradiction === null && !isOwn(p, end)) continue
          if (request.approvalId !== undefined && !isOwn(p, end) && !isWithOther(end, this.parts.clock.now())) {
            await this.tellApprovers(request, request.approvalId, end.state === 'done' ? 'Another request had asked for the same, and it is done.' : 'Another request had asked for the same, and nobody knows yet whether it happened.', true)
          }
          return this.answer(p, await this.asItStands(p, tool, input, own, end, who.timeZone), tool, input.value)
        }
      }
      const ended = afterRestore && (await this.beforeRestore(p, tool, input, claim, policies, afterRestore, doneBefore?.output ?? null))
      if (ended) return ended

      if (isTooMany) throw new Refused('many_messages', many.reason!)
      if (request.observationIds.length >= MOST_OBSERVATIONS) {
        const most = MOST_OBSERVATIONS.toLocaleString('en-US')
        throw new Refused('unavailable', `This rests on ${most} answers of business systems or more, and nobody can look again at so many before something is changed. Do it for a part of the list at a time.`)
      }
      if (left && back === undefined) back = takenBack ? null : await this.changesBack(p, tool, input, leaves!, left, { isHeld, timeZone: who.timeZone })
      isHeld ||= back != null && asksAboutChange(tool, back)
      if (cut) {
        // the same may have been done: then nothing is sent, and nothing is cut
        if (looksFirst) throw cut
        await this.noteAsked(p)
        continue
      }
      const meanwhile = p.undoes === null ? await this.meanwhile(p, tool, input.value, who.holder) : null
      const answered = meanwhile?.answers ?? []
      if (answered.length > 0 && !looksFirst) {
        // this request may be done already, if the process stopped after that: then it does not matter any more who else has written
        await this.noteAsked(p)
        continue
      }
      if (meanwhile?.isNew && meanwhile.reads.length > 0) throw answeredAlready(meanwhile)
      if (moving?.asks) {
        const { at, goesOut, moved } = moving.asks
        if (request.agentId !== null && !(await this.parts.moving!.isHeard(request.scope, request.requestKey, moved))) throw new Refused(DAYS_MOVED, tellMoved(moved, at, goesOut), detailsOfMoved(moved), undefined, 'Its text was written for another day, so the agent writes it anew. You are asked again then.')
      }
      // whoever was asked for that reason has the last word, also when the words are right again
      isHeld ||= moving !== null && (moving.asks !== null || moving.askedFor !== null)
      // words that the package has written say the same whoever else has written. What a model has written about the case can say something else than they did
      isHeld ||= answered.length > 0 && (request.agentId !== null || request.aiWords === true)
      // whoever was asked for that reason has the last word here too
      if (!isHeld && (alike || (claim.readsAlike && (await this.wasAskedForAlike(p))))) {
        await this.noteAsked(p)
        isHeld = true
      }
      // whoever says yes sees what would come of it, and whoever takes something back has seen what it did
      const shows = isHeld && p.undoes === null ? await this.shows(p, tool, input.value) : null
      if (shows && 'kind' in shows) return shows
      // what stands below an email goes out with a yes too, so whoever says it sees it. They are words of the company, and nothing in them is hidden
      const shown: ShownBefore | null = p.below === undefined ? (shows?.shown ?? null) : { ...(shows?.shown ?? { parts: [] }), facts: [...(shows?.shown.facts ?? []), { kind: 'below', value: p.below }] }
      const approval = isHeld ? await this.approval(p, tool, input, claim, { isLarge, inParts, elsewhere, asksFirst, hasOpenDocuments, isCalculated, chosen, unfinished, phones, danger, died, several, papers: papers && standsIn(papers), promised, speaksFor, otherDay, cameIn, appointment: atItsTime, nobody, otherwise, onlyClaimed, standsOtherwise, waits, moving, takenBack, alike, back: back ?? null, ahead, answered, shows: shown, timeZone: who.timeZone }) : null // 8
      if (approval?.isWaiting) {
        if (back?.inTurns && request.approvalId === undefined) await this.tellQuarrel(p, tool, left!.turns!)
        return { kind: 'waiting', approvalId: approval.approvalId }
      }
      await this.hour(p, tool, input, approval?.approvalId ?? null)
      if (shows) p.agreed = shows.output
      const seen = await this.data(p, tool, input.value, documents) // 9
      p.signal?.throwIfAborted()

      const makesUpFor = this.madeUpFor(p, tool, own.key, earlier, who.timeZone)
      // what somebody has said yes to is not added up, and may go where nothing went before
      const now: Claim = { ...claim, ...(appointment && { hours: { of: calendarsOf(appointment.times, appointment.own), dates: appointment.times.dates, ...(appointment.times.before && { before: appointment.times.before }), lookedAt: appointment.lookedAt, known: atTheSameTime } }), ...(leaves && { leaves: { ...leaves, isSeen: left !== undefined, agreedAt: approval && back?.inTurns ? this.parts.clock.now() : (left?.turns?.agreedAt ?? null) } }) }
      const { part: _, readsAlike, place, ...rest } = now
      const others: Claim = { ...rest, ...(readsAlike && { readsAlike: { ...readsAlike, agreed: alike?.attemptId ?? null } }), ...(place && { place: { ...place, isAgreed: true } }) }
      const agreed = counted?.rule.over === 'refuse' ? others : withoutMost(others) // and what does not go out does not go out with a yes for something else
      // whoever tries a draft promises nothing to anybody, and whoever takes something back writes to nobody
      const promises = p.undoes === null && !p.run.isTry ? await this.parts.promises?.ofAction(request.scope, { id: tool.id, title: tool.title, description: tool.action.description, schema: tool.input, input: input.value, shown: input.shown }) : null
      const also = [promises, letter && !p.run.isTry ? this.letterOut(p, tool, letter.place, sends) : null].flatMap((one) => one ?? [])
      const taken = await this.parts.ledger.claim(approval ? agreed : now, { ...this.beside(p, tool, input, who.timeZone, { allowedBy: approval ? [...policies, approval.approvalId] : policies, ...(approval && shows && { agreedIn: approval.approvalId }), ...seen }, makesUpFor), ...(also.length > 0 && { also: async (tx, attemptId) => { for (const one of also) await one(tx, attemptId) } }) }) // 10
      if (taken.kind === 'adds_up') { // somebody else was faster, and with theirs it is too much
        inParts = { before: taken.before, ...this.aboutParts(p, tool, input, who.timeZone)! }
        isHeld = true
        await this.noteAsked(p)
        continue
      }
      if (taken.kind === 'elsewhere') { // somebody else was faster, and went to another place
        elsewhere = { ...taken.found, ...this.aboutPlace(p, tool, input, who.timeZone)! }
        isHeld = true
        await this.noteAsked(p)
        continue
      }
      if (taken.kind === 'many_messages') { // somebody else was faster, and with theirs it is one too many
        const tooMany = messagesFinding(counted!.rule, taken.before)
        if (counted!.rule.over === 'refuse') throw new Refused('many_messages', tooMany.reason!)
        asking.push(tooMany)
        input.checks.push(tooMany)
        isHeld = true
        await this.noteAsked(p)
        continue
      }
      if (taken.kind === 'hour_taken') { // somebody else was faster, and no calendar shows it yet
        atTheSameTime.push(...taken.before.map(({ attemptId }) => attemptId))
        const { times, own: ofAccount } = appointment!
        const odd = this.parts.appointments!.odd({ areaId: request.scope.areaId, times, timeZone: who.timeZone, others: takenBy(taken.before, times, ofAccount) })
        if (!unreadOf(odd, atItsTime)) continue
        await this.noteAsked(p)
        if (request.agentId !== null && request.approvalId === undefined && !(await this.parts.appointments!.isHeard(request, odd!))) throw new Refused(ODD_TIME, tellOddTime(odd!), timeDetails(odd!))
        atItsTime = odd!.shown
        isHeld = true
        continue
      }
      if (taken.kind === 'left_before') { // whether it still stands there, the system says
        left = taken.before
        await this.noteAsked(p)
        continue
      }
      if (taken.kind === 'over_limit') throw new Refused('over_limit', this.overLimit(p, tool, claim, taken), { counter: taken.counter, left: taken.left })
      if (taken.kind === 'refused') throw new Refused('bad_input', taken.message)
      if (taken.kind === 'reads_alike' || taken.kind === 'key_reused' || (taken.kind === 'exists' && !(isOwn(p, taken.attempt) && taken.attempt.state === 'claimed'))) continue

      if (!approval && left?.turns && left.turns.agreedAt === null) await this.tellQuarrel(p, tool, left.turns)
      p.isNew = true
      let attempt: LedgerAttempt
      try {
        attempt = await this.lastLook(p, tool, taken.attempt as LedgerAttempt, approval)
      } catch (err) {
        if (err instanceof AskedAnew) continue
        throw err
      }
      return this.answer(p, attempt.state === 'claimed' ? await this.carryOut(p, attempt, input.value) : await this.outcome(p, attempt), tool, input.value) // 11 and 12
    }
  }

  // --- The checks, in their order -------------------------------------------------------------------------------------------

  /** What has to be known before the first check: which run, and what its release says. */
  private async begin(scope: ActionRequest['scope']): Promise<Pick<Passage, 'run' | 'release'>> {
    const run = await this.parts.facts.run(scope.areaId, scope.runId)
    if (!run || run.release.digest !== scope.releaseDigest) throw new Refused('not_valid', 'This run is not known here.')
    const release = await this.release(scope.areaId, scope.releaseDigest)
    if (!release) throw new Refused('not_valid', 'The release of this run is not here any more.')
    return { run, release }
  }

  private async stop(p: Passage, tool: PreparedTool | null): Promise<void> {
    const { agentId } = p.request
    const stop = await this.stopFor({ ...p.request, agentIds: agentId === null ? [] : [agentId, ...callersOf(p.request)], toolId: p.request.tool.id, workflowId: p.run.workflowId, accounts: p.accounts }, tool)
    if (!stop) return
    const { stopId, covers, id, by, reason, until, plan } = stop
    const details = { stopId, covers, id, by, reason }
    if (until == null) throw new Refused('stopped', 'A person stopped this. Do not try it another way.', details)
    const timeZone = p.release.workflow(p.run.workflowId)?.timeZone ?? p.run.timeZone
    throw new Paused(`${plan == null ? 'A person paused this' : 'This is paused, as it was planned,'} until ${untilWords(until, timeZone)}. Do not try it another way, and do not call it again before then. Say in your answer until when.`, { ...details, until }, { covers, id, until })
  }

  private async stopFor({ scope, requestKey, toolId, agentIds, workflowId, accounts }: { scope: RunScope; requestKey: string; toolId: string; agentIds: readonly string[]; workflowId: string; accounts: Accounts }, tool: PreparedTool | null): Promise<Stop | null> {
    // Whoever stops a workflow wants to take back what it did: only a stop of the system, the tool or the area holds that back
    const about = isUndoKey(requestKey) ? {} : { runId: scope.runId, workflowId }
    // A stop of an agent that asked holds its helper too
    const all = isUndoKey(requestKey) || agentIds.length === 0 ? [about] : agentIds.map((agentId) => ({ ...about, agentId }))
    // By both names: that of the package, and that of the connection of the area behind it, once it is known
    const names = tool ? new Set(systemsOf(tool).flatMap(({ name }) => [name, accounts.get(name) ?? name])) : [undefined]
    for (const connection of names) {
      for (const whose of all) {
        const stop = await this.parts.stops.covering({ areaId: scope.areaId, toolId, ...whose, ...(connection === undefined ? {} : { connection }) })
        if (stop) return stop
      }
    }
    return null
  }

  private async who(p: Passage): Promise<Who> {
    const { scope, agentId, forPerson, tool } = p.request
    const workflow = p.release.workflow(p.run.workflowId)
    if (p.undoes !== null) {
      const operator = await this.parts.facts.person(scope.areaId, forPerson!)
      if (!operator?.isHere || !operator.roles.includes(OPERATOR_ROLE)) throw new Refused('not_allowed', `Only a person with the role "${OPERATOR_ROLE}" can take an action back.`)
      return { holder: { tools: new Set([`${tool.kind}:${tool.id}`]), mayAct: true, rules: [] }, callers: [], person: { ...operator, id: forPerson! }, timeZone: workflow?.timeZone ?? p.run.timeZone }
    }
    const holder = agentId === null ? workflow : p.release.agent(agentId)
    if (!holder || !workflow) throw new Refused('not_valid', agentId === null ? 'The workflow of this run is not in its release.' : 'This agent is not in the release of the run.')
    const above = callersOf(p.request)
    const callers = above.map((id, index) => p.release.caller(id, above[index - 1] ?? agentId!)).filter((caller) => caller !== null)
    if (callers.length < above.length) throw new Refused('not_valid', 'This agent is no helper of the agent that asked it.')
    const person = forPerson === null ? null : await this.parts.facts.person(scope.areaId, forPerson)
    if (forPerson !== null && !person?.isHere) throw new Refused('not_valid', 'The person for whom this happens has no access any more.')
    return { holder, callers, person: person && { ...person, id: forPerson! }, timeZone: workflow.timeZone }
  }

  private tool(p: Passage, { holder, callers }: Who, tool: PreparedTool | null): PreparedTool {
    const { tool: ref, forPerson } = p.request
    if (!tool || !holder.tools.has(`${ref.kind}:${ref.id}`)) throw new Refused('not_named', `There is no tool "${ref.kind}:${ref.id}" for you.`)
    if (ref.kind === 'action' && !holder.mayAct) throw new Refused('not_named', 'This agent only reads. It cannot change anything.')
    const open = p.request.agentId === null ? null : p.release.forVisitors(p.request.agentId)
    if (open) assertPublic(open, `${ref.kind}:${ref.id}`)
    // the agent that asks a helper does not hear what the instructions of the helper say, so it needs no right to them
    const lacks = holder.prompts?.has(`${ref.kind}:${ref.id}`) ? -1 : callers.findIndex((caller) => !caller.tools.has(`${ref.kind}:${ref.id}`) || (ref.kind === 'action' && !caller.mayAct))
    if (lacks >= 0) throw new Refused('not_named', `The agent that asked ${lacks === 0 ? 'you' : 'for this'} has no right to "${ref.kind}:${ref.id}", so you have none now.`, { calledBy: callersOf(p.request)[lacks]! })
    if (forPerson === null && connectionsOf(tool, 'person').length > 0) throw new Refused('no_person', 'This system is used with the access of a person, and nobody is named.')
    return tool
  }

  /**
   * Who the person is of whom this tool speaks: the one in whose name the run works, or whoever wrote in the channel. What an operator takes back
   * was done for somebody else, and stays theirs. Without a person that it needs, nothing is asked and nobody hears of an empty name.
   */
  private async forWhom(p: Passage, tool: PreparedTool, { person }: Who): Promise<void> {
    if (!tool.person) return
    const { scope: { areaId, runId }, forPerson } = p.request
    const before = p.first && noteOf(p.first)
    const named = before ? (before.worksFor ?? before.forPerson ?? null) : forPerson
    const id = named ?? (await this.parts.facts.talkers(areaId, [runId])).get(runId) ?? null
    const known = id !== null && id === person?.id ? person : id === null ? null : await this.parts.facts.person(areaId, id)
    if (known && !known.isHere && !before) throw new Refused('not_valid', 'The person for whom this happens has no access any more.')
    p.worksFor = known && asRunPerson(id!, known)
    const lacks = lacksOf(tool.person, p.worksFor)
    // of an undo, the fields can stand in what was done
    if (lacks && !(before && lacksOf({ ...tool.person, needed: tool.person.named }, p.worksFor) === null)) throw lacks
  }

  /** For whom a read was made, when the same is asked again. */
  private worksForOf(tool: PreparedRead, { forPerson, worksFor }: Pick<AskedObservation, 'forPerson' | 'worksFor'>, areaId: string): () => Promise<RunPerson | null> {
    return async () => (tool.person ? personNow(this.parts.facts, areaId, forPerson ?? worksFor ?? null) : null)
  }

  /**
   * The agent or the workflow itself needs the connection of its tool. What the gateway asks beside it, such as the check of an action or a
   * read of another agent in the same run, may go through the access of anybody in the package.
   */
  private async access(p: Passage, tool: PreparedTool): Promise<void> {
    const { scope: { areaId } } = p.request
    // Who takes something back uses the access of whoever did it: the same account, also when it has none any more
    const before = p.first && noteOf(p.first)
    const actor = before?.by ?? p.by
    const { own, others } = actor.kind === 'agent' || actor.kind === 'workflow' ? await this.accountsOf(areaId, p.release, actor, p.run, connectionsOf(tool)) : { own: new Map(), others: new Map() }
    const accounts = new Map([...others, ...own, ...Object.entries(before?.accounts ?? {})])
    const sources = systemsOf(tool).map(({ name }) => name)
    const closed = sources.find((name) => !own.has(name))
    if (before === null && closed !== undefined) throw new Refused('no_access', `You may not use the system "${closed}" in this area${sources.length > 1 ? ', and this question needs it' : ''}.`, { connection: closed })
    const isPrompt = actor.kind === 'agent' && p.release.agent(actor.id)?.prompts?.has(`${tool.kind}:${tool.id}`)
    for (const calledBy of before === null && !isPrompt ? callersOf(p.request) : []) {
      const callers = await this.accountsOf(areaId, p.release, { kind: 'agent', id: calledBy }, p.run, connectionsOf(tool))
      const lacks = sources.find((name) => !callers.own.has(name))
      if (lacks !== undefined) throw new Refused('no_access', `The agent that asked ${calledBy === p.request.calledBy ? 'you' : 'for this'} may not use the system "${lacks}" in this area, so you may not use it now.`, { connection: lacks, calledBy })
    }
    for (const connection of connectionsOf(tool)) if (!accounts.has(connection)) throw new Refused('no_access', `Nobody of this package may use the system "${connection}" in this area, and it is needed here.`, { connection })
    if (p.run.isTry) {
      for (const connection of connectionsOf(tool)) {
        if (p.release.ownConnections.includes(connection) || p.release.hasStandIn(connection) || (await this.systems.isForTries(areaId, accounts.get(connection)!))) continue
        throw new Refused('no_access', p.release.baseConnections.has(connection) ? noStandIn(connection) : notForTests(connection), { connection })
      }
    }
    p.accounts = accounts
    if (sources.some((name) => accounts.get(name) !== name)) await this.stop(p, tool)
  }

  /**
   * Whoever may use a read of what the package itself holds needs no access for it: it came with the release. A knowledge base says itself which packages may search in it.
   * Where the area has several connections under one name, the run says which one it works with, from its beginning to its end.
   *
   * `needs`: what this tool asks. In an area for tests nobody has to give access to it first, so what the area does not have at this moment is not refused as something
   * that is not allowed: the run waits for it, as anywhere else (`connected`). Of a try, somebody waits for the result.
   */
  private async accountsOf(areaId: string, release: PreparedRelease, who: { kind: 'agent' | 'workflow'; id: string }, { connections, isTry }: Pick<RunFacts, 'connections' | 'isTry'>, needs: readonly string[]): Promise<{ own: Accounts; others: Accounts }> {
    const { own, others, isFree = false } = await this.parts.facts.accounts(areaId, release.name, who, connections)
    const missing = isFree && !isTry ? needs.filter((name) => !own.has(name)).map((name) => [name, connections?.[name]?.connection ?? name] as const) : []
    const itself = [...missing, ...[...release.ownConnections, ...release.callConnections].map((name) => [name, name] as const), ...release.baseConnections]
    return itself.length === 0 ? { own, others } : { own: new Map([...own, ...itself]), others }
  }

  /**
   * A connection that the settings of the area do not have now, or have as another kind. An administrator repairs that, so the run waits,
   * before anybody is asked and before the key is taken: a changed file must not end the cases that are open. What an administrator has not
   * opened of a system is refused, and so is a ready connection that the rules above the agent do not allow: nobody is asked to approve it. In
   * a test the call says both.
   */
  private async connected(p: Passage, tool: PreparedTool): Promise<void> {
    if (this.parts.isTest) return
    const used = [tool, ...(tool.kind === 'action' ? [tool.check.read] : [])].flatMap((one) => systemsOf(one).map((connection) => ({ connection, operation: one.operation, kind: one.kind })))
    // mostly the check of an action uses the same connection
    for (const connection of new Map(used.map((one) => [one.connection.name, one.connection])).values()) {
      const forbidden = connection.app === undefined ? null : (this.parts.whyNotApp?.(p.release.name, connection.app) ?? null)
      if (forbidden !== null) throw new Refused('no_access', forbidden, { connection: connection.name })
      if (p.release.ownConnections.includes(connection.name) || (p.run.isTry && p.release.hasStandIn(connection.name))) continue
      const why = await this.systems.whyNot(this.asking(p), connection, used.filter((one) => one.connection.name === connection.name).map(({ operation, kind }) => ({ operation, way: kind === 'read' ? ('read' as const) : ('write' as const) })))
      if (why?.isThere === false) {
        // the schedule stands still until the connection is there again, and then the clock begins another run
        if (p.run.isCall) throw new Refused('unavailable', why.message, { connection: connection.name })
        await this.untilRepaired(p, connection, { isMissing: true })
        throw notNow(why.message)
      }
      if (why) throw new Refused(why.isOfClass ? 'not_for_class' : 'no_access', why.message, { connection: connection.name })
      await this.untilRepaired(p, connection, { isMissing: false })
    }
  }

  /**
   * The system refuses the sign-in of a connection, or the settings do not have it: the run waits until somebody has repaired it, and asks for the same
   * again. As with the account of a person, this is before anybody is asked for an approval, and before the key is taken. `code`: what a call has
   * just said.
   */
  private async untilRepaired(p: Passage, { name, kind }: PreparedTool['connection'], wanted: { isMissing: boolean; code?: string }): Promise<void> {
    const { scope, requestKey, accessKey } = p.request
    const connection = p.accounts.get(name)
    if (connection === undefined || p.release.baseConnections.has(name) || p.release.ownConnections.includes(name)) return
    if (p.undoes === null && !p.isLook && mayWait(p.run, accessKey)) await this.waitFor({ scope, requestKey }, name, { connection, kind, ...wanted })
  }

  private async waitFor({ scope: { areaId, runId }, requestKey }: Pick<ActionRequest, 'scope' | 'requestKey'>, name: string, wanted: Parameters<Repairs['wait']>[1], attemptId?: string): Promise<void> {
    const waitId = (await this.parts.repairs?.wait(areaId, wanted, { runId, requestKey })) ?? null
    if (waitId !== null) throw new WorkerMissing(waitId, false, name, attemptId)
  }

  /**
   * Whoever looks what became of a call may meet the same: the key ran out after the call had left, and the program ended or the answer got lost.
   * The wrong key is not shown again and again, and nobody says "unknown" of what the next look can prove. `p`: the request that waits for the
   * attempt. Without one it is the sweep, and then the run of the attempt is asked: for one that is over, nobody waits.
   */
  private async untilSeen(attempt: LedgerAttempt, p: Passage | null, release: PreparedRelease, { name, kind }: PreparedTool['connection'], connection: string | undefined, code?: string): Promise<void> {
    if (!this.parts.repairs || connection === undefined || release.baseConnections.has(name) || release.ownConnections.includes(name)) return
    const { scope, requestKey } = p?.request ?? attempt
    if (p ? p.undoes !== null : isUndoKey(requestKey)) return
    const { by } = attempt.note as Partial<AttemptNote>
    const run = p?.run ?? (await this.parts.facts.run(scope.areaId, scope.runId))
    if (!run || run.isOver || !mayWait(run, p ? p.request.accessKey : by?.kind === 'agent' ? by.key : undefined)) return
    await this.waitFor({ scope, requestKey }, name, { connection, kind, isMissing: false, ...(code !== undefined && { code }) }, attempt.attemptId)
  }

  /** The same after a call. What a system says to the account of one person is about that person alone. */
  private async repaired(p: Passage, tool: PreparedTool, code: string, forPerson = p.request.forPerson): Promise<void> {
    if (personOf(tool, forPerson) === null) await this.untilRepaired(p, tool.connection, { isMissing: false, code })
  }

  /**
   * A system that is used with the person's own account needs their access now: before anybody is asked for an approval, and before the key
   * is taken. What they took back stays so until they connect it again: no run asks them for it.
   */
  private async personAccess(p: Passage, tool: PreparedTool): Promise<void> {
    const { scope, forPerson } = p.request
    for (const name of connectionsOf(tool, 'person')) {
      // a knowledge base knows the people of the area by themselves
      if (p.release.baseConnections.has(name)) continue
      const connection = p.accounts.get(name)!
      const state = await this.parts.personAccess?.look(scope.areaId, connection, forPerson!).catch(async (err: unknown) => {
        // the service that signs people in is asked here already when an access is near its end
        if (err instanceof CallFailure && isSignInRefused(err.code) && !p.run.isTry) await this.parts.signIns?.tell(scope.areaId, connection, 'client')
        throw err
      })
      if (state === 'missing') throw new AccessMissing(connection, forPerson!)
      if (state === 'taken_back') throw new Refused('no_access', `The person has taken back the access to "${connection}".`, { connection, person: forPerson })
    }
  }

  /**
   * A function of the customer needs an action worker that is there now: like the access of a person, before anybody is asked and before the
   * key is taken. `isBusy`: a call has just found none that had a place for it, so the run waits in any case.
   */
  private async worker(p: Passage, tool: PreparedTool, input: JsonObject, isBusy = false): Promise<void> {
    const waitId = await this.systems.workerFor(this.asking(p), tool, input, isBusy)
    if (waitId !== null) throw new WorkerMissing(waitId)
  }

  /** An agent of another platform is at work, and the run waits until its task goes on. Comes back when it has gone on in this moment. */
  private async otherAgent({ request: { scope, requestKey } }: Pick<Passage, 'request'>, waitsFor: string, attemptId?: string): Promise<void> {
    const waitId = await this.parts.tasks?.wait(scope.areaId, waitsFor, { runId: scope.runId, requestKey, ...(attemptId && { attemptId }) })
    if (waitId === undefined) throw new Error('gateway: nobody can wait for an agent of another platform')
    if (waitId !== null) throw new WorkerMissing(waitId, true)
  }

  /**
   * What the system has asked about this work in calls before, with the answers. As with the access of a person, the run waits while a question
   * is open: before anybody is asked for an approval, and before the key is taken.
   */
  private async back(p: Passage, tool: PreparedTool): Promise<Back | undefined> {
    const { asksBack } = this.parts
    const { scope: { areaId, caseId }, forPerson, answersQuestion } = p.request
    const by = askedBackTo(tool, p.request)
    if (answersQuestion && by !== 'agent') throw new Refused('bad_input', `Nobody asks you something back about this. Leave "${ANSWERS_QUESTION}" out.`)
    if (by === null || (by === 'person' && !asksBack)) return undefined
    // a person waits for nothing
    if (p.undoes !== null) return { answers: [], keep: async () => NOT_FOR_UNDO }
    const connection = p.accounts.get(tool.connection.name)!
    const standing = by === 'agent' ? { kind: 'ready' as const, answers: answersQuestion ? [answerOfAgent(answersQuestion)] : [] } : await asksBack!.standing(askedAbout(p.request), { connection, title: tool.title, personId: forPerson, isOwn: personOf(tool, forPerson) !== null })
    if (standing.kind === 'open') throw new SystemAsks(standing.questionId)
    if (standing.kind === 'no') throw new Refused('not_answered', standing.message, { connection })
    if (standing.answers.length > 0) {
      const checked = await this.parts.content.check({ areaId, caseId, place: 'to_system', value: standing.answers.map(({ responses }) => responses), about: aboutOf(p.request, p.run) }, p.signal)
      await this.noteContent(p, checked)
      if (checked.verdict === 'refuse') throw new Refused('content', `The answer for the system holds something that must not leave.${rulesBehind(checked)}`)
      waitForAway(checked.checks ?? [])
      if (checked.verdict === 'ask' || checked.raisesApproval) throw new Refused('content', 'A person has to allow that the answer for the system leaves, and nobody is asked for that.')
    }
    if (by === 'agent') return { answers: await this.revealed(p.request.scope, standing.answers), keep: async () => null, wordsFor: howToAnswer }
    return this.backWith(askedAbout(p.request), standing.answers)
  }

  private async backWith(work: AskedAbout, answers: readonly AnsweredBack[]): Promise<Back> {
    return { answers: await this.revealed(work.scope, answers), keep: (asks) => this.parts.asksBack!.keep(work, answers.length + 1, asks) }
  }

  /** What people wrote, with the values that stand behind the signs. The questions stay as people saw them, and none of them goes back. */
  private async revealed({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, answers: readonly AnsweredBack[]): Promise<AnsweredBack[]> {
    if (answers.length === 0) return []
    const { value, unknown } = await this.parts.content.reveal({ areaId, caseId, value: answers.map(({ responses }) => responses), kinds: KINDS_FOR_WORK })
    if (unknown[0]) throw new Refused('content', notPutBack(unknown[0].sign), { places: unknown.map(({ path }) => path) })
    return answers.map((round, at) => ({ ...round, responses: (value as Array<AnsweredBack['responses']>)[at]! }))
  }

  /** After a call that asked something: throws when a person has it now. True: the answer is there already, so the call can be made again. */
  private async isAnswered(p: Passage, tool: PreparedTool, before: Back | undefined): Promise<boolean> {
    const now = await this.back(p, tool)
    return before !== undefined && now !== undefined && now.answers.length > before.answers.length
  }

  /**
   * The system asked something back when nobody was there to hear it: an agent of another platform after hours, or a system whose question came
   * when the program was gone. Nothing was done, and the rest of the way asks a person now.
   */
  private async stillAsks({ request }: Passage, { state, contradiction, problem }: LedgerAttempt): Promise<boolean> {
    if (state !== 'failed' || contradiction || (problem?.code !== ASKS_BACK && problem?.code !== 'not_there')) return false
    return (await this.parts.asksBack?.answers(askedAbout(request)))?.isOpen === true
  }

  private async state(p: Passage, { holder, callers }: Who, tool: PreparedTool): Promise<void> {
    const { areaId } = p.request.scope
    const entries = tool.kind === 'action' ? [...tool.entries, ...holder.rules, ...callers.flatMap(({ rules }) => rules)] : tool.entries
    const day = this.today(p)
    for (const entry of entries) {
      if (!entry.isApproved) throw new Refused('not_approved', `Nobody approved "${entry.entry}", so it cannot be used.`)
      const why = await p.release.whyNotToday(entry, day, () => this.parts.packages.active(areaId, p.release.name))
      if (why !== null) throw new Refused('outdated', `"${entry.entry}" does not hold today. ${why}`, { from: entry.valid.from, until: entry.valid.until, day })
    }
    const [bad] = await this.parts.facts.notUsable(areaId, p.release.name, entries, p.run.connections)
    if (bad?.state === 'outdated') throw new Refused('outdated', `"${bad.entry}" is outdated. Its owner has to confirm it first.`, { reason: bad.reason })
    if (bad) throw new Refused('not_approved', `Nobody approved "${bad.entry}", so it cannot be used.`, { state: bad.state, reason: bad.reason })
  }

  /** In the time zone of the area. */
  private today({ run }: Pick<Passage, 'run'>): string {
    return dayOf(this.parts.clock.now(), run.timeZone)
  }

  private async input(p: Passage, tool: PreparedTool): Promise<CheckedInput> {
    const { scope: { areaId, caseId } } = p.request
    // an account number in groups of four is the same one for a key, a limit, a rule and whoever says yes
    const input = plainData(tool.input, withPersonIn(tool, p.request.input, p.worksFor ?? null, p.undoes !== null))
    const checked = await this.parts.content.check({ areaId, caseId, place: 'to_system', value: input, about: aboutOf(p.request, p.run) }, p.signal)
    p.shown = checked.value as JsonObject
    await this.noteContent(p, checked)
    if (checked.verdict === 'refuse') throw new Refused('content', checked.refusedBy ? `The check "${checked.refusedBy.name}" refuses this input.` : `The input holds something that must not leave.${rulesBehind(checked)}`, { found: checked.found.map(({ kind, count }) => ({ kind, count })), ...(checked.harms && { harms: checked.harms.map(({ harm, level }) => ({ harm, level })) }), by: checked.refusedBy?.name ?? null, ...(checked.refusedBy?.forPeople && { reason: checked.refusedBy.reason }) })
    const back = await this.parts.content.reveal({ areaId, caseId, value: checked.value, kinds: KINDS_FOR_WORK })
    const { revealed, unknown } = back
    if (unknown[0]) throw new Refused('content', notPutBack(unknown[0].sign), { places: unknown.map(({ path }) => path) })
    const value = plainData(tool.input, inputPutBack(tool.input, back))

    // an amount that the system takes as a JSON number has to fit into one, and the asker can still change it here
    const sent = sentData(tool.input, value)
    if (!sent.ok) {
      const hidden = new Set(revealed.map(({ path }) => path))
      const said = sent.problems.slice(0, 5).map(({ path, message, whenHidden = 'the hidden value does not fit here.' }) => {
        const place = path.map((part) => `/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('')
        return `${path.length === 0 ? 'The input' : path.join('.')}: ${hidden.has(place) ? whenHidden : message}`
      })
      throw new Refused('bad_input', `The input does not fit. ${said.join(' ')}`)
    }
    const { answers: ofFiles, inFiles } = await this.openedFiles(p, tool, sent.value as JsonObject)
    const answers = [checked, ...ofFiles, ...(await this.toldOfPerson(p, tool))]
    const needsPerson = answers.some(({ verdict }) => verdict === 'ask')
    return { value: value as JsonObject, shown: p.shown, needsPerson, checks: answers.flatMap(({ checks = [] }) => checks.filter(({ says }) => says === 'ask')), raisesApproval: needsPerson || answers.some(({ raisesApproval }) => raisesApproval) || (p.run.isMarked && p.undoes === null), inFiles }
  }

  /** What the call itself says of the person stands in no input, and leaves all the same. What a rule would hide is told the system, as with an input. */
  private async toldOfPerson(p: Passage, tool: PreparedTool): Promise<ContentAnswer[]> {
    const { areaId, caseId } = p.request.scope
    const value = tool.person ? toldOf(tool.person, p.worksFor ?? null) : {}
    if (Object.keys(value).length === 0) return []
    const answer = await this.parts.content.check({ areaId, caseId, place: 'to_system', value, about: aboutOf(p.request, p.run) }, p.signal)
    await this.noteContent(p, answer)
    if (answer.verdict === 'refuse') throw new Refused('content', 'This tells the system who the person is for whom you work, and that must not leave.', { found: answer.found.map(({ kind, count }) => ({ kind, count })), by: answer.refusedBy?.name ?? null })
    return [answer]
  }

  /**
   * Of the files of the case that the system gets with this, what the checks of the content say to what stands in them. What a rule hides in a text
   * cannot be hidden in a file, so a person decides about it. In an area whose rules hold something back, one that nobody can read needs a person
   * too: what it holds would leave unseen. Of one that the system only hears the name of, they look at the name.
   */
  private async openedFiles(p: Passage, tool: PreparedTool, input: JsonObject): Promise<{ answers: ContentAnswer[]; inFiles: FoundInFile[] }> {
    const { scope } = p.request
    const { opened, named } = await this.systems.opens(this.asking(p), tool, input)
    const ids = [...opened, ...named]
    const answers: ContentAnswer[] = []
    const inFiles: FoundInFile[] = []
    if (ids.length === 0) return { answers, inFiles }
    const { filesToSend, content } = this.parts
    const files = await filesToSend?.of(scope, ids)
    const fieldOfFile = (id: string): string => fieldOf(filePlaces(tool.input, input).find((place) => place.id === id) ?? { path: ['file'] })
    const missing = ids.filter((id) => !files?.has(id))
    if (missing.length > 0) throw new Refused('bad_input', `The input does not fit. ${missing.map(fieldOfFile).join(', ')}: ${filesToSend ? ((await filesToSend.elsewhere?.(scope, missing)) ?? NO_SUCH_FILE) : 'No file can leave here.'}`)
    const rules = await filesToSend!.rulesFor(scope)
    const toOutside = tool.kind === 'action' && opened.length > 0 && (await this.goesOutside(p, tool, input)) ? ((await filesToSend!.toOutside?.(scope)) ?? null) : null
    if (rules === 'nothing' && toOutside === null) return { answers, inFiles }
    for (const id of ids) {
      const field = fieldOfFile(id)
      const isOpened = !named.includes(id)
      const { answer, beside } = await checkedOnItsWay({ content, filesToSend: filesToSend! }, scope, { field, file: files!.get(id)!, isOpened, rules, toOutside }, aboutOf(p.request, p.run), p.signal)
      await this.noteContent(p, answer)
      if (answer.verdict === 'refuse' && beside.length > 0) throw new Refused('content', besideRefused(field, beside), { file: id, beside: beside.map(({ what, count }) => ({ what, count })) })
      if (answer.verdict === 'refuse') throw new Refused('content', `The file in "${field}" holds something that must not leave.${rulesBehind(answer)}`, { file: id, found: answer.found.map(({ kind, count }) => ({ kind, count })), by: answer.refusedBy?.name ?? null })
      if (answer.verdict === 'ask' && isOpened) inFiles.push(foundIn(id, answer, beside))
      answers.push(answer)
    }
    return { answers, inFiles }
  }

  /**
   * Whether somebody outside gets the files of this call: an address in it that is not of the company, a telephone number, of which nobody knows whose it is, somebody who is
   * answered, or everybody. A system says nothing of who can open what lies in it, so a file that only goes into one stays inside. Whoever takes something back sends nothing.
   */
  private async goesOutside(p: Passage, tool: PreparedAction, input: JsonObject): Promise<boolean> {
    const { recipients } = this.parts
    if (p.undoes !== null || !recipients) return false
    const { everybody, ...who } = await this.systems.reaches(this.asking(p), tool, input)
    const isCalled = recipientsIn(input).some(([form]) => form!.startsWith('phone:'))
    return everybody || isCalled || recipients.isOutside(p.request.scope, p.request.observationIds, addressesAt(input).map(({ address }) => address), who)
  }

  /**
   * For an agent that works for a person both are asked: it can never do more than the person could. And for one that works as a helper, every
   * agent above it too.
   */
  private async policy(p: Passage, { person }: Who, tool: PreparedTool, { value }: CheckedInput): Promise<{ allowedBy: string[]; asking: CheckFinding[] }> {
    const { scope, tool: ref } = p.request
    const question = {
      areaId: scope.areaId, runId: scope.runId, releaseDigest: scope.releaseDigest, tool: ref, object: tool.object, input: value, mode: systemsOf(tool).every(({ access }) => access === 'person') ? ('for_person' as const) : ('as_itself' as const),
      person: person && { id: person.id, roles: person.roles }, time: this.parts.clock.now().toISOString(),
    }
    const above = callersOf(p.request)
    const principals: Principal[] = [...(p.by.kind === 'person' ? [] : [{ kind: p.by.kind, id: p.by.id }]), ...above.map((id) => ({ kind: 'agent' as const, id })), ...(person ? [{ kind: 'person' as const, id: person.id, roles: person.roles }] : [])]
    const allowedBy = new Set<string>()
    const asking = new Map<string, CheckFinding>()
    for (const principal of principals) {
      const { allowed, decidedBy, errors, checks = [] } = await this.parts.policy.decide({ ...question, principal }, p.signal)
      const away = checks.filter(({ isAway }) => isAway)
      if (!allowed && away.length > 0) throw notNow(awayWords(away.map(({ check }) => check)))
      if (!allowed && checks.length > 0) {
        // the reason is for people: a model reads that there is one, and not what the server wrote
        throw new Refused('not_allowed', `The company does not allow this: ${checks.map(({ check }) => `"${check}"`).join(' and ')} said no.`, { principal: `${principal.kind}:${principal.id}`, decidedBy: decidedBy.map(({ id }) => id), errors, checks: checks.map(({ check, reason }) => ({ check, reason })) })
      }
      if (!allowed || errors.length > 0) {
        const message = principal.kind === 'agent' && above.includes(principal.id) ? `The agent that asked ${principal.id === above[0] ? 'you' : 'for this'} may not do this, so you may not do it now.` : principal.kind !== 'person' ? 'This is not allowed.' : p.undoes === null ? 'The person for whom you work may not do this.' : 'No policy lets you do this.'
        throw new Refused('not_allowed', message, { principal: `${principal.kind}:${principal.id}`, decidedBy: decidedBy.map(({ id }) => id), errors })
      }
      for (const { id } of decidedBy) allowedBy.add(id)
      for (const one of away) {
        if (one.says === 'ask') asking.set(one.check, one)
        else allowedBy.add(`opa/${one.check}: could not be reached, and the area lets it go on`)
      }
    }
    return { allowedBy: [...allowedBy], asking: [...asking.values()] }
  }

  /**
   * Somebody whom this is about can have said that no agent does it, or that no program decides about them alone. Who takes something back or does it
   * themselves is a person, and decides about that.
   */
  private async saidNo(p: Passage, { person }: Who, input: CheckedInput): Promise<CheckFinding[]> {
    const { scope, observationIds } = p.request
    if (!this.parts.saidNo || p.undoes !== null || p.by.kind === 'person') return []
    const isOwnWish = person === null || p.run.startedBy.includes(person.id)
    const held = await this.parts.saidNo.holds({ scope, input: input.value, observationIds, forEmail: isOwnWish ? null : person.email })
    if (held === null) return []
    const { says, what, numbers } = held
    if (says === 'refuse') throw new Refused('said_no', saidNoRefuses(what === 'decide' ? 'use' : what, numbers))
    return [{ check: SAID_NO_CHECK, says: 'ask', reason: saidNoWords(what, numbers) }]
  }

  /**
   * The telephones that it reaches: what is odd about their numbers, and what the area has said about the countries and about what a call may cost. What a
   * person does themselves they decide themselves.
   */
  private phones(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>): PhonesLooked {
    const { scope, agentId, unread = [] } = p.request
    if (p.undoes !== null) return NO_PHONES
    const addresses = unread.filter(({ phone }) => !phone)
    const found = p.by.kind === 'person' ? null : this.parts.telephones?.look(scope.areaId, namesOf(tool), value, { shown, isOfAgent: agentId !== null, unread })
    if (!found) return { ...NO_PHONES, unread: addresses }
    if (found.refused !== null) throw new Refused('phone_not_allowed', found.refused)
    return { reached: found.reached, written: found.written, asks: found.asks, unread: [...addresses, ...found.odd] }
  }

  /**
   * Of the reasons of the system those that hold here. An agent is told once what is odd about its addresses, because most often it can put that right by
   * itself, and nobody has to look. When it sends the same once more, a person decides. Whoever was asked for that has the last word.
   */
  private async whoGets(p: Passage, { shown }: Pick<CheckedInput, 'shown'>, unread: readonly UnreadAddress[], { reasons, see }: AsksFirst): Promise<AskReason[]> {
    const { agentId, scope, observationIds, insists = false, approvalId } = p.request
    const isAnswered = approvalId !== undefined
    const { recipients } = this.parts
    // a step of the workflow sends to whom the company has said
    const strangers = agentId === null || see === null || !recipients ? [] : isAnswered ? see.addresses : await recipients.strangers(scope, observationIds, see.addresses.filter((address) => !p.release.says(address)), see.ours)
    if ((strangers.length > 0 || unread.length > 0) && !insists && !isAnswered) {
      // in an area that hides addresses from the model it reads none of them here either
      const open = new Set(addressesAt(shown).map(({ address }) => address))
      throw new Refused(unread.some(({ phone }) => !phone) ? 'address_not_read' : unread.length > 0 ? 'odd_phone' : 'strangers', addressesRefused(unread, strangers.length > 0, strangers.filter((address) => open.has(address))))
    }
    return strangers.length > 0 ? reasons : reasons.filter((reason) => reason !== 'strangers')
  }

  /**
   * A telephone that would ring at night. Everybody has said yes by now, so what is asked here is asked at the last moment. Whoever talks with an agent for
   * visitors sits there and waits for the text message, and what a person does themselves they decide themselves.
   */
  private async hour(p: Passage, tool: PreparedAction, { value }: CheckedInput, approvalId: string | null): Promise<void> {
    const { clock, approvals } = this.parts
    const { scope, requestKey } = p.request
    const now = clock.now()
    const held = await this.heldAt(p, tool, value, now)
    if (held === null) return
    // a yes for a time at which nothing may go out there holds until something may
    if (approvalId !== null) await approvals.restsUntil?.({ areaId: scope.areaId, approvalId, runId: scope.runId, requestKey, until: held.until })
    throw new NotAtThisHour(heldWords(held, now), held)
  }

  /** What would hold it back if it were to go out at this moment. Null: nothing. */
  private async heldAt(p: Passage, tool: PreparedAction, value: JsonObject, at: Date): Promise<HeldForMorning | null> {
    const { nightRest } = this.parts
    const { scope, agentId, requestKey } = p.request
    if (!nightRest || p.undoes !== null || p.run.isTry || p.by.kind === 'person' || (agentId !== null && p.release.forVisitors(agentId) !== null)) return null
    const held = await nightRest.look(scope.areaId, scope, { package: p.release.name, action: namesOf(tool), input: value }, at)
    return held && !(await nightRest.isLetOut(scope, requestKey)) ? held : null
  }

  /**
   * What of its texts is right only for some days, and whether it goes out on a day on which that says something else than whoever decided about it has
   * read (`days-that-move.ts`). What a person does themselves they have just written. Null: nothing of the kind is in it.
   */
  private async moving(p: Passage, tool: PreparedAction, { value, shown }: CheckedInput, timeZone: string): Promise<Moving | null> {
    const { scope: { areaId }, approvalId, written } = p.request
    if (!this.parts.moving || p.by.kind === 'person') return null
    const now = this.parts.clock.now()
    const asked = approvalId === undefined ? null : await this.parts.approvals.get(areaId, approvalId)
    const words = asked?.request.moving?.words ?? movingIn(tool, shown, written, timeZone, now)
    if (words.length === 0) return null
    const found = { words, timeZone, askedFor: asked?.request.moving?.askedFor ?? null, asks: null }
    const held = await this.heldAt(p, tool, value, now)
    const at = readAt(held?.until ?? now, timeZone)
    const moved = words.filter((word) => isMoved(word, at))
    // nobody has decided about it yet, or it was a no: that is said further on
    if (moved.every(looksBack) || (asked !== null && asked.state !== 'given' && asked.state !== 'used')) return found
    // whoever has said yes has read what it says on the day for which they have said it. Somebody outside reads the words of the package, and not this
    const yes = asked?.decisions.findLast(({ person, answer }) => answer === 'yes' && !person.startsWith('outside:'))
    if (yes) {
      const then = new Date(asked!.goesAt ?? yes.at)
      const wasFor = readAt((await this.heldAt(p, tool, value, then))?.until ?? then, timeZone)
      if (saySame(words.filter((word) => !looksBack(word)), wasFor, at)) return found
    }
    return { ...found, asks: { at, moved, goesOut: held ? heldWords(held, now) : goesOutNow(readAt(now, timeZone)) } }
  }

  /** To whom this goes, where a rule counts what one person gets from all agents. What a person takes back is not counted. */
  private async countsFor(p: Passage, sends: JsonObject): Promise<CountedMessages | null> {
    if (!this.parts.messagesToOne || p.undoes !== null) return null
    return this.parts.messagesToOne.of({ scope: p.request.scope, input: sends, apart: apartOf(p.run, p.request.scope) })
  }

  /** What the company wants to have below it, when it is an email. Whoever takes something back writes to nobody. */
  private async below(p: Passage, tool: PreparedAction, input: JsonObject): Promise<string | undefined> {
    const { belowEmails } = this.parts
    const email = belowEmails && p.undoes === null ? await this.systems.emailOf(this.asking(p), tool, input) : null
    return (email && (await belowEmails!.of(p.request.scope, email))) ?? undefined
  }

  /** What is written down when it leaves, so that somebody asks later whether it came back (`../letters-out`). */
  private letterOut(p: Passage, tool: PreparedAction, place: string, input: JsonObject): ((tx: AreaTx, attemptId: string) => Promise<void>) | null {
    const connection = p.accounts.get(tool.connection.name)
    if (!this.parts.lettersOut || connection === undefined) return null
    return this.parts.lettersOut.ofAction({ scope: p.request.scope, connection, place: JSON.stringify([connection, personOf(tool, p.request.forPerson), place]), input })
  }

  /** Somebody who gets this has had as many messages as the rule lets go out. Whoever was asked about that has the last word, also when it is less meanwhile. */
  private async manyMessages(p: Passage, rule: MessagesRule, { messages, scope: { areaId, runId }, requestKey }: Claim): Promise<CheckFinding | null> {
    const before = await this.parts.ledger.hadMessages(areaId, messages!, { runId, requestKey })
    if (before) return messagesFinding(rule, before)
    const { approvalId } = p.request
    const asked = approvalId === undefined || rule.over === 'refuse' ? null : await this.parts.approvals.get(areaId, approvalId)
    const reason = asked?.request.checks?.find(({ check }) => check === MESSAGES_CHECK)?.reason
    return reason ? { check: MESSAGES_CHECK, says: 'ask', reason } : null
  }

  /** `ActionGateway.wrongForReader`. Whoever cannot be asked now is asked when the action is. */
  async wrongForReader({ scope, tool: ref, input, agentId, observationIds, chosenByAi }: Parameters<NonNullable<ActionGateway['wrongForReader']>>[0]): Promise<UnfinishedText[]> {
    const { run, release } = await this.begin(scope)
    const tool = release.tool(ref)
    if (tool?.kind !== 'action') return []
    const by = { kind: 'workflow', id: run.workflowId } as const
    const request: ActionRequest = { scope, requestKey: '', tool: ref, input, agentId: null, forPerson: null, observationIds, aiWords: true, ...(chosenByAi && { chosenByAi }) }
    const passage: Passage = { request, undoes: null, by, shown: input, run, release, signal: undefined, first: null, accounts: new Map(), isLook: true }
    const inside = await this.forColleagues(passage, tool, { value: input, shown: input }, agentId)
    const spoken = await this.speaksFor({ ...passage, request: { ...request, agentId } }, tool, { shown: input })
    const amounts = await this.rightAmounts(passage, tool, { value: input, shown: input }, this.moneyOfAi(passage, tool, { shown: input }), agentId)
    const arrives = await this.arrives(passage, tool, { value: input, shown: input }, agentId)
    return [...(spoken?.fit?.given ?? []).map(({ path, written, whose }): UnfinishedText => ({ kind: 'of_another', path, written, ...(whose && { read: whose }) })), ...(await this.inTheirLanguage(passage, tool, { value: input, shown: input }, agentId)), ...(inside ? asTexts(inside.all) : []), ...(amounts ? amountsAsTexts(amounts.all) : []), ...(arrives ? arrivingAsTexts(arrives.all, input) : [])]
  }

  /** `ActionGateway.heardFirst`. Whatever else stands in the way of this action, such as a stop, the agent hears when it asks for it. */
  async heardFirst(request: ActionRequest): Promise<ToldFirst[]> {
    try {
      const { scope: { areaId, caseId }, input, agentId } = request
      const known = agentId === null ? null : await this.begin(request.scope)
      const tool = known?.release.tool(request.tool)
      if (agentId === null || !known || tool?.kind !== 'action') return []
      const by = { kind: 'agent', id: agentId } as const
      const { own, others } = await this.accountsOf(areaId, known.release, by, known.run, connectionsOf(tool))
      const passage: Passage = { request, undoes: null, by, shown: input, ...known, signal: undefined, first: null, accounts: new Map([...others, ...own]), isLook: true }
      const who = await this.who(passage)
      this.tool(passage, who, tool)
      const { value, unknown } = await this.parts.content.reveal({ areaId, caseId, value: input, kinds: KINDS_FOR_WORK })
      if (unknown.length > 0) return []
      const given = { value: value as JsonObject, shown: input }
      const { told, cut } = await this.odd(passage, tool, given, who, await this.documentReads(passage), this.phones(passage, tool, given).unread, null)
      return [...told, ...(cut ? [cut] : [])].map(({ code, message, details }) => ({ code, message, ...(details && { details }) }))
    } catch (err) {
      if (!(err instanceof Refused)) this.parts.log.warn('not_looked_before', { tool: request.tool.id, problem: errorName(err) })
      return []
    }
  }

  /**
   * What is odd about an action in a way that its agent can put right most often. `told`: what it has not heard of yet. It hears all of it in one answer, because a letter
   * that is wrong in one way is often wrong in another one too, and for each it would write the whole letter again (`heard-first.ts`).
   */
  private async odd(p: Passage, tool: PreparedAction, input: Pick<CheckedInput, 'value' | 'shown'>, who: Pick<Who, 'person' | 'timeZone'>, documents: DocumentReads, unread: readonly UnreadAddress[], claim: Claim | null): Promise<Odd> {
    const { request, run } = p
    if (p.undoes !== null) return { several: null, ofOthers: null, inside: null, confirmed: null, grants: null, seenNothing: null, speaksFor: null, papers: null, promised: null, amounts: null, arrives: null, otherDay: null, cameIn: null, appointment: null, nobody: null, otherwise: null, onlyClaimed: null, standsOtherwise: null, waits: null, asksFirst: [], inLanguage: [], ahead: [], cut: null, told: [] }
    const mayHear = request.agentId !== null && request.approvalId === undefined
    const first = new HeardFirst()
    // the address of a form, and the one who has filled it in waits for the answer
    const nobody = await this.nobodyReads(p, tool, input)
    if (nobody && mayHear && !nobody.isHeard) first.add(new Refused(NOBODY_THERE, tellNobodyReads(nobody.all), detailsOfNobodyReads(nobody.all)))
    const meant = { value: asMeant(input.value, [...unread, ...(nobody?.meant ?? [])]), shown: asMeant(input.shown, [...unread, ...(nobody?.all ?? [])]) }
    // a record that was taken out of several with one name. It can look which one is meant
    const several = await this.severalFit(p, tool, input, who)
    if (several?.asks && mayHear && !several.isHeard) first.add(new Refused(ONE_OF_SEVERAL, tellAgent(several.all), detailsOf(several.all)))
    // somebody writes for their mother, and nothing says that they may
    const spoken = await this.speaksFor(p, tool, meant)
    const speaksFor = spoken?.fit ?? null
    if (speaksFor?.asks && mayHear && !speaksFor.isHeard) first.add(new Refused(SPEAKS_FOR, speaksFor.shown.does === 'tells' ? tellGivesAway(speaksFor.given) : tellChanges(speaksFor.shown.whose), speaksForDetails(speaksFor)))
    // the account of one customer in a letter to another one
    const ofOthers = withoutSpokenFor(await this.ofOthers(p, tool, meant), spoken)
    if (ofOthers && mayHear && !ofOthers.isHeard) first.add(new Refused(OF_SOMEBODY_ELSE, tellOfOthers(ofOthers.all), othersDetails(ofOthers.all)))
    // what is for colleagues in a letter to somebody outside
    const inside = await this.forColleagues(p, tool, meant)
    if (inside && mayHear && !inside.isHeard) first.add(new Refused(FOR_COLLEAGUES, tellOfColleagues(inside.all), colleaguesDetails(inside.all)))
    // "as my colleague promised you", where only the customer says so
    const confirmed = await this.confirmed(p, tool, input)
    if (confirmed && mayHear && !confirmed.isHeard) first.add(new Refused(CONFIRMS_PROMISE, tellConfirmed(confirmed.all), confirmedDetails(confirmed)))
    // "as a thank you, you get 20 % off", and nobody has allowed that
    const grants = await this.grants(p, tool, input)
    if (grants && mayHear && !grants.isHeard) first.add(new Refused(NOBODY_ALLOWED, tellGranted(grants.all), grantsDetails(grants)))
    // "thank you for the photo", and none came with their letter
    const seenNothing = await this.seenNothing(p, tool, input)
    if (seenNothing && mayHear && !seenNothing.isHeard) first.add(new Refused(NOT_ATTACHED, tellSeenNothing(seenNothing.all), seenNothingDetails(seenNothing)))
    // values out of two papers of one scan
    const papers = run.piles?.length ? ((await this.parts.papers?.look(request.scope, run.piles, tool.input, input.value, request.observationIds)) ?? null) : null
    if (papers?.isMixed && request.hearsPapers && request.approvalId === undefined) first.add(outOfSeveral(papers))
    // money that only a letter speaks of, which says that we have promised it. It can look whether that is so
    const money = this.moneyOfAi(p, tool, input)
    const promised = money.length > 0 ? await this.saidPromised(p, money) : null
    if (promised?.asks && mayHear && !promised.isHeard) first.add(new Refused(ONLY_PROMISED, tellPromised(promised), promisedDetails(promised)))
    // "84.03 euros back", and that is without the tax
    const amounts = await this.rightAmounts(p, tool, meant, money)
    if (amounts && mayHear && !amounts.isHeard) first.add(new Refused(WRONG_AMOUNT, tellOfAmounts(amounts.all), amountsDetails(amounts)))
    // a period, a price or a right out of terms that hold on other days than the one that the case is of
    const otherDay = await this.ofAnotherDay(p, tool, input, documents, who.timeZone)
    if (otherDay && mayHear && !otherDay.isHeard) first.add(new Refused(ANOTHER_DAY, tellOtherDay(otherDay.shown), detailsOfOtherDay(otherDay.shown)))
    // the day on which something came in, and it has written the one on which it works
    const cameIn = await this.cameIn(p, tool, input, who.timeZone)
    if (cameIn && mayHear && !cameIn.isHeard) first.add(new Refused(CAME_EARLIER, tellCameIn(cameIn.shown, dayOf(this.parts.clock.now(), who.timeZone)), detailsOfCameIn(cameIn.shown)))
    // an appointment at a time at which something else stands in the calendar, and one that is over
    const appointment = await this.appointment(p, tool, input.value, claim, who.timeZone)
    if (appointment?.odd && mayHear && !appointment.isKnown) first.add(new Refused(ODD_TIME, tellOddTime(appointment.odd), timeDetails(appointment.odd)))
    // it would call somebody who has written that they want no call
    const otherwise = await this.otherwise(p, tool, input, who.timeZone)
    if (otherwise && mayHear && !otherwise.isHeard) first.add(new Refused(ASKED_OTHERWISE, tellAskedOtherwise(otherwise.shown, otherwise.time), askedOtherwiseDetails(otherwise)))
    // it reminds somebody to pay, and nobody has answered their letter of yesterday. Who talks with somebody outside hears nothing of other letters
    const waits = await this.letterWaits(p, tool, input, who.timeZone)
    if (waits && mayHear && !waits.isHeard && p.release.forVisitors(request.agentId!) === null) first.add(new Refused(LETTER_WAITS, tellLetterWaits(waits.shown, who.timeZone), letterWaitsDetails(waits.shown)))
    const asksFirst = await first.of(this.systems.asksFirst(this.asking(p), tool, input.value).then((asks) => this.whoGets(p, input, unread, asks)), [])
    const inLanguage = await first.of(this.inTheirLanguage(p, tool, meant), [])
    // a text of which its system keeps only the beginning, as the last times have shown
    const ahead = await this.keptAhead(p, tool, input)
    const cuts = mayHear ? ahead.filter(({ how }) => how === 'cut') : []
    const fields = cuts.map(({ field }) => field)
    let cut: Refused | null = null
    if (cuts.length > 0 && !(await this.parts.keptBefore!.isTold(request.scope, request.requestKey, tool.id, fields))) {
      cut = new Refused(WOULD_BE_CUT, tellOfCut(cuts.map(({ field, by, letters, lastAt }) => ({ field, by: by!, letters, day: dayOf(lastAt, who.timeZone) }))), { action: tool.id, fields })
    }
    // "**Your lamp**", and whoever gets it reads the stars
    const arrives = await this.arrives(p, tool, input)
    if (arrives && mayHear && !arrives.isHeard) first.add(new Refused(ARRIVES_OTHERWISE, tellOfArriving(arrives), arrivesDetails(arrives)))
    // "I have sent the lamp back", and no system knows of it
    const onlyClaimed = await this.onlyClaimed(p, tool, input)
    if (onlyClaimed && mayHear && !onlyClaimed.isHeard) first.add(new Refused(ONLY_CLAIMED, onlyClaimed.writes.length > 0 ? tellConfirmsClaim(onlyClaimed.writes) : tellOnlyClaimed(onlyClaimed.open), onlyClaimedDetails(onlyClaimed)))
    const standsOtherwise = await this.standsOtherwise(p, tool, input)
    if (standsOtherwise && mayHear && !standsOtherwise.isHeard) first.add(new Refused(STANDS_OTHERWISE, tellStandsOtherwise(standsOtherwise.all), standsOtherwiseDetails(standsOtherwise)))
    return { several, ofOthers, inside, confirmed, grants, seenNothing, speaksFor, papers, promised, amounts, arrives, otherDay, cameIn, appointment, nobody, otherwise, onlyClaimed, standsOtherwise, waits, asksFirst, inLanguage, ahead, cut, told: first.told }
  }

  /**
   * Whether the time of an appointment is free, right before it is made or moved (`appointments.ts`). Null: this action takes no time in a calendar, it is done already, or
   * nobody can say anything about it. Who was asked has the last word about what they have read, and about nothing else.
   */
  private async appointment(p: Passage, tool: PreparedAction, input: JsonObject, claim: Claim | null, timeZone: string): Promise<AskedAppointment | null> {
    const { request } = p
    const { scope, forPerson, approvalId } = request
    const calendar = this.parts.appointments && p.undoes === null && p.by.kind !== 'person' ? await this.systems.takesTime(this.asking(p), tool) : null
    // what stands there can be this one, when the process stopped after it was made
    if (calendar === null || (claim !== null && (await this.parts.ledger.find(claim)) !== null)) return null
    if (!p.isLook) await this.noteAsked(p)
    const person = personOf(tool, forPerson)
    const lookedAt = this.parts.clock.now()
    const ours = async (): Promise<SentBefore[]> =>
      (await this.parts.ledger.writtenSince(scope, p.release.actionsOf(tool.connection.name), new Date(p.run.startedAt))).map(({ attemptId, actionId, sentKey, claimedAt, input: wrote, output }) =>
        ({ attemptId, key: sentKey, at: claimedAt, operation: p.release.tool({ kind: 'action', id: actionId })!.operation, input: wrote, output }))
    const seen = await this.systems.appointment(this.asking(p), tool, input, person, { ours })
    p.signal?.throwIfAborted()
    if (seen === null || seen.kind !== 'done') {
      if (seen === null) return null
      await this.notLooked(p, tool, seen)
      this.parts.log.warn('hours_not_known', { action: tool.id, connection: tool.connection.name, code: seen.code })
      return null
    }
    if (seen.times === null) return null
    const times: AppointmentTimes = seen.times
    const named = { ...times, calendars: times.calendars.map((one) => ({ ...one, of: one.of === null ? null : (seen.shown.get(one.of) ?? null) })) }
    const odd = this.parts.appointments!.odd({ areaId: scope.areaId, times: named, timeZone, others: [] })
    const about = { times, lookedAt, own: `${calendar.account}/${person ?? ''}` }
    if (approvalId === undefined) return { ...about, odd, isKnown: odd === null || request.agentId === null || (await this.parts.appointments!.isHeard(request, odd)) }
    // what has come there since somebody was asked, they have to read too. And when it is free again, their yes holds as it was given
    const read = (await this.parts.approvals.get(scope.areaId, approvalId))?.request.appointment ?? null
    if (unreadOf(odd, read)) return { ...about, odd, isKnown: false }
    return { ...about, odd: read && { shown: read, what: [], asks: true }, isKnown: true }
  }

  /**
   * The texts that whoever gets them may not be able to read. What the company has written into a step is its own decision, so only words of a model are
   * looked at. Like an odd address, the agent hears it once.
   */
  private async inTheirLanguage(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>, writer = p.request.agentId): Promise<UnfinishedText[]> {
    const { agentId, aiWords, scope, observationIds, keepsLanguage = false, approvalId } = p.request
    const { theirLanguage } = this.parts
    if (!theirLanguage || (agentId === null && aiWords !== true)) return []
    const { languages, instructions = '' } = (writer === null ? p.release.workflow(p.run.workflowId) : p.release.agent(writer)) ?? {}
    const found = await theirLanguage.look({
      scope, observationIds, tool, input: { value, shown }, isNamed: (address) => p.release.says(address), isAnswer: () => this.systems.answers(this.asking(p), tool),
      isVisitor: agentId !== null && p.release.forVisitors(agentId) !== null, languages, instructions, approvalId,
    })
    if (found.length > 0 && agentId !== null && !keepsLanguage && approvalId === undefined) throw new Refused('other_language', languageRefused(found))
    return found
  }

  /** One agent writes. What a step of the workflow or a person does is no agent's. */
  private async right(p: Passage, tool: PreparedAction): Promise<void> {
    const { scope, agentId, calledBy = null } = p.request
    if (agentId === null) return
    const { object } = tool.action
    const answer = await this.parts.rights.take({ scope, step: stepOf(p.request), agentId, calledBy }, object)
    if (answer.has) return
    const { holder } = answer
    const why = calledBy !== null ? `The agent that asked you has not handed the right to change "${object}" over to you.` : `In this case, the agent "${holder}" changes "${object}", and only one agent may.`
    throw new Refused('not_the_writer', why, { object, holder })
  }

  /** What a person did to take back something that was done, or null. When it is under way, this waits for its end. */
  private async undoOfDone(p: Passage, attempt: LedgerAttempt): Promise<LedgerAttempt | null> {
    if (attempt.state !== 'done' || attempt.undoes !== null) return null
    const undo = await this.parts.ledger.undoOf(p.request.scope.areaId, attempt.attemptId)
    const end = undo && (await this.outcome(p, undo))
    return end?.state === 'failed' ? null : end
  }

  /**
   * A person has to say yes. `isLarge`, `inParts` or `elsewhere`: because of the package, and not only of a check of the content, of the system (`asksFirst`), of the documents behind it, of an amount that a program has worked out, of a text that nobody has finished, or because
   * somebody has taken the same back before.
   */
  private async approval(p: Passage, tool: PreparedAction, input: CheckedInput, claim: Claim, { isLarge, inParts, elsewhere, asksFirst, hasOpenDocuments, isCalculated, chosen, unfinished, phones, danger, died, several, papers, promised, speaksFor, otherDay, cameIn, nobody, appointment, otherwise, onlyClaimed, standsOtherwise, waits, moving, takenBack, alike, back, ahead, answered, shows, timeZone }: { isLarge: boolean; inParts: ApprovalRequest['inParts'] | null; elsewhere: ApprovalRequest['elsewhere'] | null; asksFirst: AskReason[]; hasOpenDocuments: boolean; isCalculated: boolean; chosen: Taken | null; unfinished: UnfinishedText[]; phones: PhonesLooked; danger: NonNullable<ApprovalRequest['danger']>; several: SeveralFit | null; papers: OutOfPapers | null; promised: PromisedFit | null; speaksFor: SpeaksForFit | null; otherDay: OfAnotherDay | null; cameIn: CameInFit | null; appointment: OddAppointment | null; nobody: NobodyReadsFit | null; otherwise: ReachFit | null; onlyClaimed: OnlyClaimedFit | null; standsOtherwise: StandsFit | null; waits: WaitsFit | null; moving: Moving | null; takenBack: LedgerAttempt | null; alike: LedgerAttempt | null; back: PutsBack | null; ahead: readonly OtherwiseRow[]; answered: AnsweredMeanwhile[]; died: DiedBehind | null; shows: ShownBefore | null; timeZone: string }): Promise<{ approvalId: string; digest: string; isWaiting: boolean }> {
    const { unread } = phones
    const { request } = p
    const isAsked = isLarge || inParts != null || elsewhere != null
    const money = claim.limits.find((limit) => limit.currency !== null)
    const amount = money ? { value: money.amount, currency: money.currency! } : null
    const seen = await this.parts.facts.digestsOf(request.scope, request.observationIds)
    const lost = request.observationIds.filter((_, index) => seen[index] === null)
    if (lost.length > 0) throw new Refused('data_changed', 'What this rests on is not there any more. Read it again.', undefined, lost)
    // With the signs: the same value has the same sign in a case, and nobody has to see it to decide about it
    const readsAlike = alike && asReadAlike(tool.input, claim.readsAlike?.key ?? claim.key, alike)
    const askedFor = moving?.asks?.at.day ?? moving?.askedFor ?? null
    const digestWith = (shown: ShownBefore | null, like: string | null, written: readonly AnsweredMeanwhile[], changed: PutsBack | null, day = askedFor, then = appointment, letters = waits?.shown ?? null) => approvalDigest({ scope: request.scope, actionId: tool.id, input: input.shown, amount, seen: [...(seen as string[]), ...(takenBack ? [`taken back by ${takenBack.attemptId}`] : []), ...(like === null ? [] : [`reads like ${like}`]), ...(shown ? [`shows ${digestOf(shown as unknown as Json)}`] : []), ...(written.length > 0 ? [`answered ${digestOf(written as unknown as Json)}`] : []), ...(day === null ? [] : [`read on ${day}`]), ...(then === null ? [] : [`at a time when ${digestOf(marksOf(then))} stands there`]), ...(letters === null ? [] : [`while ${digestOf(letterWaitsDetails(letters))} wait`]), ...(changed ? [`puts back ${changed.attemptId} where ${digestOf(changed.fields as unknown as Json)} stands`] : [])] })
    let digest = digestWith(shows, readsAlike?.attemptId ?? null, answered, back)

    if (request.approvalId !== undefined) {
      const given = await this.parts.approvals.get(request.scope.areaId, request.approvalId)
      const agreedAlike = given?.request.readsAlike?.attemptId ?? null
      // what read alike when they said yes is taken back since, or has failed after all: their yes holds without it
      // and so does it when somebody has set it meanwhile as it would stand there afterwards
      const agreedBack = given?.request.putsBack ?? null
      // a letter that was answered since they said yes is no reason to ask them again, and one that has come since is
      const readLetters = given?.request.letterWaits ?? null
      const letters = waits === null || isReadOf(waits.shown, readLetters) ? readLetters : waits.shown
      digest = digestWith(shows, readsAlike?.attemptId ?? agreedAlike, answered, back ?? agreedBack, askedFor, appointment, letters)
      // Two steps of a run that ask for exactly the same thing wait for one answer, and it is for both: the ledger lets it happen once
      const isSame = given?.request.requestKey === request.requestKey || given?.request.digest === digest
      if (!given || given.request.scope.runId !== request.scope.runId || !isSame) throw new Refused('approval_refused', 'This approval belongs to something else.')
      // a yes for a time that went by without it: nothing else is asked for, and still somebody has to say it once more
      const isMissed = given.asksAgain === true
      // The yes that was given stays with what it was given for. When only what would come of it is another one now, such as a changed template, or a colleague
      // has answered the customer meanwhile, something that reads alike was done, or the record was changed once more, the people see that and are asked again: nobody has asked for something else
      const isShownAnew = given.state === 'given' && given.request.digest !== digest && given.request.requestKey === request.requestKey && (shows !== null || !given.request.shows) && digestWith(given.request.shows ?? null, agreedAlike, given.request.answered ?? [], agreedBack, given.request.moving?.askedFor ?? null, given.request.appointment ?? null, readLetters) === given.request.digest
      if (given.state === 'open' && (readsAlike !== null || back !== null) && digestWith(shows, agreedAlike, answered, agreedBack, askedFor, appointment, letters) === given.request.digest) return { approvalId: given.approvalId, digest: given.request.digest, isWaiting: true }
      if (given.request.digest !== digest && !isShownAnew && !isMissed) throw new Refused('approval_refused', 'This approval was given for another input, or for other facts. This needs one of its own.', { approvalId: given.approvalId })
      // their no holds for the next run too, as long as there stands what they have seen
      if (given.state === 'refused' && back !== null && claim.leaves && p.standsNow !== undefined) await this.parts.ledger.keepAsItIs(request.scope.areaId, back.attemptId, claim.leaves, { approvalId: given.approvalId, now: p.standsNow })
      if (!isShownAnew && !isMissed) return { approvalId: given.approvalId, digest, isWaiting: this.waits(given) }
    }
    const asks = tool.approval?.asks
    const never = this.neverOf(p, tool, input, timeZone)
    const now = this.parts.clock.now()
    const deadlineMs = asks ? durationMs(asks.deadline)! : CONTENT_APPROVAL.deadlineMs
    // the owner of the action can say whether documents that nobody approved are good enough for it. What the content check found is for an operator
    // whoever is outside, or asks for themselves, is asked for what the package says, and never for what a check of ours has found. A page that the agent has
    // read is no such finding for whoever asks for themselves: they read the words of their own request, and that these rest on a page nobody has approved
    const isAboutChange = back !== null && asksAboutChange(tool, back)
    const isAsAsked = isAsked && p.undoes === null && !input.raisesApproval && input.checks.length === 0 && !isCalculated && !several?.asks && !promised?.asks && !speaksFor?.asks && !otherDay && !cameIn?.asks && !appointment && !nobody && !otherwise && !onlyClaimed && !standsOtherwise && !waits && !takenBack && !readsAlike && danger.length === 0 && !isAboutChange
    // and which of two days is meant, nobody knows better than whoever has written it. Somebody outside would not read both, and gets no letter with a gap to look at
    const isOwn = isAsAsked && !hasOpenDocuments && !chosen?.asks && !unfinished.some(asksPerson) && unread.length === 0 && !papers?.isMixed && answered.length === 0 && !moving?.asks
    // what nobody can ever bring back is no one person's to decide, whatever the package says
    const isForGood = asksFirst.includes('for_good')
    const alone = asks?.own?.only && !isForGood ? await this.alone(p, asks.by, isAsAsked, never.addresses) : null
    const role = (alone === 'stand-in' ? asks!.stand_in : alone) ?? asks?.by ?? (input.raisesApproval || input.checks.length > 0 ? (askedRole(input) ?? OPERATOR_ROLE) : tool.action.owner)
    // what stands at the others is for nobody who asks for themselves or stands outside
    const isForOthers = (alone === null || alone === 'stand-in') && asks?.outside === undefined
    // where no money is moved, nobody is asked because of it, and whoever is asked anyway reads it
    const said = promised ?? (p.undoes === null && (request.agentId !== null || request.aiWords === true || request.chosenByAi) ? await this.saidPromised(p, []) : null)
    const notAttached = p.undoes === null && isForOthers && (request.agentId !== null || request.aiWords === true || request.chosenByAi) ? await this.parts.notAttached?.look({ scope: request.scope, observationIds: request.observationIds, isTheirs: this.isTheirs(p) }) : null
    const { saidAmounts } = this.parts
    const reached = phones.reached.length > 0 && saidAmounts && isForOthers ? await phonesFrom(saidAmounts, request.scope, request.observationIds, phones.reached, phones.written, { titleOf: ({ kind, id }) => p.release.tool({ kind, id } as ActionRequest['tool'])?.title ?? null, says: (text) => p.release.says(text) }) : phones.reached
    const open = unfinished.filter(asksPerson).map(({ kind }) => kind === 'language')
    const ofServers = input.checks.filter(({ judged }) => !judged).map(({ check }) => (check === SAID_NO_CHECK ? 'said-no' : check === DIED_CHECK ? 'died-check' : check === PHONES_CHECK ? 'phone-check' : check === MESSAGES_CHECK ? 'many-messages' : check === CAME_BACK_CHECK ? 'came-back' : check === REAL_PEOPLE_CHECK ? 'test-check' : 'company-check'))
    /** Each that wants a person by itself. The first one gives the request its name in lists and counts. */
    const [askedBy = 'answered-check', ...alsoBy] = ([
      [isAsked, `action:${tool.id}`], [ofServers.includes('company-check'), 'company-check'], [ofServers.includes('said-no'), 'said-no'], [ofServers.includes('died-check'), 'died-check'], [ofServers.includes('phone-check'), 'phone-check'], [ofServers.includes('many-messages'), 'many-messages'], [ofServers.includes('came-back'), 'came-back'], [ofServers.includes('test-check'), 'test-check'],
      [input.checks.length > ofServers.length || (ofServers.length === 0 && input.raisesApproval), 'content-check'], [asksFirst.length > 0, 'system-check'], [hasOpenDocuments, 'documents-check'], [isCalculated, 'calculation-check'],
      [chosen?.asks, 'reading-check'], [several?.asks, 'one-of-several-check'], [promised?.asks, 'promise-check'], [speaksFor?.asks, 'speaks-for-check'], [otherDay, 'day-check'], [cameIn?.asks, 'received-check'], [appointment, 'time-check'], [nobody?.all.some(({ why }) => why !== 'colleague'), 'no-reply-check'], [otherwise, 'reach-check'], [nobody?.all.some(({ why }) => why === 'colleague'), 'passed-on-check'], [onlyClaimed, 'claim-check'], [standsOtherwise, 'state-check'], [waits, 'unanswered-check'], [open.includes(false), 'letter-check'], [open.includes(true), 'language-check'], [moving?.asks, 'days-check'], [unread.some(({ phone }) => !phone), 'address-check'], [unread.some(({ phone }) => phone) && !ofServers.includes('phone-check'), 'phone-check'],
      [papers?.isMixed, 'papers-check'], [danger.length > 0, 'danger-check'], [takenBack, 'taken-back-check'], [readsAlike, 'reads-alike-check'], [isAboutChange, 'changed-back-check'], [answered.length > 0, 'answered-check'],
    ] as const).flatMap(([asks, name]) => (asks ? [name] : []))
    const asking: ApprovalRequest = {
      scope: request.scope, requestKey: request.requestKey, digest, actionId: tool.id, input: input.shown, title: tool.title, amount, effect: tool.action.effect, observationIds: request.observationIds, ...shownPerson(tool, input.shown, p.worksFor ?? null),
      ...(request.agentId !== null && { agent: request.agentId }), ...(request.seenBy && { seenBy: request.seenBy }), ...(request.retries && { retries: request.retries }), ...(request.waitsUntil !== undefined && { waitsUntil: request.waitsUntil }),
      limits: claim.limits, askedBy, ...(alsoBy.length > 0 && { alsoBy }), ...(p.run.isMarked && p.undoes === null && { isMarked: true }), ...(asksFirst.length > 0 && { asksFirst }), ...(shows && { shows }), ...(hasOpenDocuments && { hasOpenDocuments }), ...(isCalculated && { isCalculated }), ...(chosen && chosen.all.length > 0 && { twoWays: chosen.all }), ...(unfinished.length > 0 && { unfinished: isForOthers ? unfinished : unfinished.map(({ read, ...one }) => ({ ...one, ...(read !== undefined && one.kind !== 'of_another' && { read }) })) }), ...(unread.length > 0 && { unread }), ...(reached.length > 0 && { phones: reached }), ...(danger.length > 0 && { danger }), ...(died && died.letters.length > 0 && { died: died.letters }), ...(several && isForOthers && { oneOf: several.all }), ...(papers && { papers }), ...(said && isForOthers && { promised: said.shown }), ...(otherDay && isForOthers && { otherDay: otherDay.shown }), ...(notAttached && { notAttached }), ...(cameIn && isForOthers && { cameIn: cameIn.shown }), ...(speaksFor && isForOthers && { speaksFor: speaksFor.shown }), ...(appointment && { appointment }), ...(nobody && isForOthers && { nobodyReads: nobody.all }), ...(otherwise && { askedOtherwise: otherwise.shown }), ...(onlyClaimed && { onlyClaimed: onlyClaimed.shown }), ...(standsOtherwise && { standsOtherwise: standsOtherwise.shown }), ...(waits && isForOthers && { letterWaits: waits.shown }), ...(moving && { moving: { words: moving.words, timeZone: moving.timeZone, ...(askedFor !== null && { askedFor }) } }), ...(answered.length > 0 && { answered }), ...(input.inFiles.length > 0 && { inFiles: input.inFiles }), ...(input.checks.length > 0 && { checks: input.checks.map(({ check, reason, isAway, judged }) => ({ check, reason, ...(isAway && { isAway }), ...(judged && { judged }) })) }),
      ...(takenBack && { takenBack: { attemptId: takenBack.attemptId, person: personBehind(takenBack), at: takenBack.changedAt } }), because: isLarge && asks && asks.when !== 'always' ? asks.when : null, ...(inParts && { inParts }), ...(elsewhere && { elsewhere }), ...(readsAlike && { readsAlike }), ...(back && { putsBack: back }), ...(ahead.length > 0 && { keepsOtherwise: ahead.map(({ field, how, by, times, lastAt }) => ({ field, how, by, times, lastAt: lastAt.toISOString() })) }),
      together: isLarge && !elsewhere && !input.raisesApproval && input.checks.length === 0 && asksFirst.length === 0 && !hasOpenDocuments && !isCalculated && !chosen?.all.length && !unfinished.some(asksPerson) && unread.length === 0 && danger.length === 0 && !several && !papers?.isMixed && !said && !speaksFor && !otherDay && !cameIn && !appointment && !nobody && !otherwise && !onlyClaimed && !standsOtherwise && !waits && !moving?.asks && answered.length === 0 && !takenBack && !readsAlike && !back && asks?.together && amount?.currency === asks.together.max_amount.currency && compareAmounts(amount.value, String(asks.together.max_amount.amount)) <= 0 ? asks.together.reason : null,
      ...namedIn(input.value), excluded: [...new Set([...(p.undoes === null ? p.run.startedBy : []), ...(request.forPerson === null ? [] : [request.forPerson])])],
      ownAllowed: (isForGood ? null : asks?.own?.reason) ?? null, twoPeople: asks?.people === 2,
      people: { role, ...(alone !== null && alone !== 'stand-in' && { ofRole: asks!.by }), standInRole: asks ? (alone === 'stand-in' ? null : (asks.stand_in ?? null)) : role === OPERATOR_ROLE ? null : OPERATOR_ROLE, ...answerUntil(this.parts.approvals, request.scope.areaId, now, { deadlineMs, endMs: asks ? (asks.give_up === undefined ? 2 * deadlineMs : durationMs(asks.give_up)!) : CONTENT_APPROVAL.endMs, ...(asks?.clock !== undefined && { clock: asks.clock }) }), ...(!asks && { ours: true }), ...(never.shown.length > 0 && { never: never.shown }) },
    }
    const approval = await this.parts.approvals.ask({ ...asking, ...(isOwn && this.words(p, tool, input.shown, now, timeZone)) })
    const isOpen = this.waits(approval)
    // A run uses an approval only with its number: then it has heard the decision. A person just asks for the undo again
    return { approvalId: approval.approvalId, digest, isWaiting: isOpen || p.undoes === null }
  }

  /** The amounts of money that a model has given. What a step takes from a system or from its start, no model has chosen. */
  private moneyOfAi({ undoes, request: { agentId, chosenByAi = [] } }: Passage, tool: PreparedAction, input: Pick<CheckedInput, 'shown'>): AmountGiven[] {
    if (undoes !== null || (agentId === null && chosenByAi.length === 0)) return []
    return amountsIn(tool.input, input.shown).filter(({ field }) => agentId !== null || chosenByAi.includes(field))
  }

  /** What somebody in the case writes that we have promised, and whether this money stands only there (`PromisedByUs`). */
  private async saidPromised(p: Passage, money: readonly AmountGiven[]): Promise<PromisedFit | null> {
    const { scope, requestKey, agentId, observationIds, approvalId } = p.request
    return (await this.parts.promised?.look({ scope, requestKey, money, observationIds, isTheirs: this.isTheirs(p), isStep: agentId === null, isAnswered: approvalId !== undefined })) ?? null
  }

  /** What it takes out of documents that hold on other days than the one that its case is of (`WhichDayCounts`). Null: nothing of a model stands in it, or nothing of the kind. */
  private async ofAnotherDay(p: Passage, tool: PreparedAction, input: Pick<CheckedInput, 'shown'>, { reads }: DocumentReads, timeZone: string): Promise<OfAnotherDay | null> {
    const { requestKey, agentId, chosenByAi = [] } = p.request
    return (await this.parts.whichDay?.look({ ...this.inCase(p, timeZone), requestKey, tool, input: input.shown, documents: reads, ...(agentId === null && { fields: chosenByAi }) })) ?? null
  }

  private inCase(p: Passage, timeZone: string): Omit<Parameters<WhichDayCounts['look']>[0], 'requestKey' | 'tool' | 'input' | 'fields' | 'documents'> {
    const objectOf = (read: SeenThrough): string | null | 'documents' => {
      const prepared = read.kind === 'code' ? null : p.release.tool(read)
      return prepared?.kind !== 'read' ? null : prepared.use !== null ? 'documents' : (prepared.object ?? prepared.id)
    }
    return { scope: p.request.scope, observationIds: p.request.observationIds, timeZone, now: this.parts.clock.now(), objectOf, isTheirs: this.isTheirs(p) }
  }

  /** Whether a read was made with the access of a person: what stands in it is for nobody else. */
  private isTheirs(p: Passage): (read: SeenThrough, forPerson: string | null) => boolean {
    return (read, forPerson) => {
      const prepared = read.kind === 'code' ? null : p.release.tool(read)
      return prepared !== null && personOf(prepared, forPerson) !== null
    }
  }

  /** Somebody has died, as a letter says at which nobody has looked yet, or as a system says itself of whoever gets this (`../passed-away/look.ts`). */
  private async died(p: Passage, tool: PreparedAction, { value }: CheckedInput): Promise<DiedBehind | null> {
    const { scope, observationIds, agentId, aiWords } = p.request
    if (!this.parts.deaths || p.undoes !== null || p.by.kind === 'person') return null
    return this.parts.deaths.behind(scope, tool, value, { observationIds, isWrittenAnew: agentId !== null || aiWords === true })
  }

  /** In an area for tests: who outside of the company would get this for real. What a person does themselves, or tries alone with values of their own, they have decided. */
  private async realPeople(p: Passage, tool: PreparedAction, { value }: Pick<CheckedInput, 'value'>, { person }: Who): Promise<CheckFinding | null> {
    const { realPeople, trySystems } = this.parts
    if (!realPeople || p.undoes !== null || p.by.kind === 'person' || (p.run.isTry && isAloneAction(p.run.workflowId))) return null
    const { scope, observationIds } = p.request
    const { name, kind } = tool.connection
    const connection = p.accounts.get(name)
    if (!realPeople.isFor(scope.areaId, { kind, connection })) return null
    // a system that is made for this try alone reaches nobody
    if (p.run.isTry && (p.release.hasStandIn(name) || (connection !== undefined && trySystems?.has(scope.areaId, connection)))) return null
    const found = await realPeople.look({ scope, observationIds, action: namesOf(tool), input: value, there: await this.systems.reaches(this.asking(p), tool, value), asker: person?.email ?? null })
    return found && { check: REAL_PEOPLE_CHECK, says: 'ask', reason: realPeopleWords(found) }
  }

  /** The letters that say that somebody was hurt, or can be, when something goes out because of them. Whoever was asked about that has the last word, also when somebody has said meanwhile that it is none. */
  private async danger(p: Passage, tool: PreparedAction, input: CheckedInput): Promise<NonNullable<ApprovalRequest['danger']>> {
    const { request } = p
    if (!this.parts.dangers || p.undoes !== null || p.by.kind === 'person') return []
    const near = await this.parts.dangers.forAction(request.scope, tool, input.value, { observationIds: request.observationIds, isWrittenAnew: request.agentId !== null || request.aiWords === true })
    if (near.length > 0 || request.approvalId === undefined) return near
    return (await this.parts.approvals.get(request.scope.areaId, request.approvalId))?.request.danger ?? []
  }

  /** What in a text of the input was read in a record of somebody who does not get it (`LettersOfOthers`). What a step sends without a word of a model, the company has written. */
  private async ofOthers(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>): Promise<OfOthers | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, approvalId } = p.request
    if (!this.parts.ofOthers || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.ofOthers.look({
      scope, requestKey, tool, input: shown, addresses: addressesAt(value).map(({ address }) => address), observationIds, isTheirs: this.isTheirs(p), nameOf: (read) => p.release.nameOf(read), isNamed: (address) => p.release.says(address), isAnswered: approvalId !== undefined,
      ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** Whether whoever wrote speaks for the customer whom this is about, and nothing says that they may (`SpokenFor`). What a step does without a word of a model, the company has decided. */
  private async speaksFor(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>): Promise<SpeaksForLook | null> {
    const { scope, requestKey, agentId, chosenByAi, observationIds, approvalId } = p.request
    if (!this.parts.speaksFor || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.speaksFor.look({
      scope, requestKey, tool, input: shown, observationIds, nameOf: (read) => p.release.nameOf(read), isTheirs: this.isTheirs(p), isStep: agentId === null, isAnswered: approvalId !== undefined,
      ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** What in a text of the input gives somebody something at our cost that nothing of ours allows (`GrantsOfAgents`). */
  private async grants(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>): Promise<GrantsFit | null> {
    const { scope, requestKey, agentId, chosenByAi, observationIds, approvalId } = p.request
    if (!this.parts.grants || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.grants.look({
      scope, requestKey, tool, input: shown, observationIds, told: p.release.told(agentId), isVisitor: agentId !== null && p.release.forVisitors(agentId) !== null, isAnswered: approvalId !== undefined,
      ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** What in a text of the input speaks of a file that did not come with the letter that says so (`LettersWithoutFile`). */
  private async seenNothing(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>): Promise<SeenNothing | null> {
    const { scope, requestKey, agentId, chosenByAi, observationIds, approvalId } = p.request
    if (!this.parts.notAttached || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.notAttached.ofAction({ scope, requestKey, tool, input: shown, observationIds, isAnswered: approvalId !== undefined, ...(agentId === null && chosenByAi && { fields: chosenByAi }) })
  }

  /** Where it goes to a mailbox that nobody opens (`MailboxesOfNobody`). Whoever does it themselves, sees to whom. A step of a workflow can have taken the address of a form. */
  private async nobodyReads(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>): Promise<NobodyReadsFit | null> {
    const { scope, requestKey, observationIds, approvalId } = p.request
    if (!this.parts.nobodyReads || p.by.kind === 'person') return null
    return this.parts.nobodyReads.look({
      scope, requestKey, tool, input: { value, shown }, observationIds, isTheirs: this.isTheirs(p), isAnswered: approvalId !== undefined, isNamed: (address) => p.release.says(address), isAnswer: () => this.systems.answers(this.asking(p), tool),
    })
  }

  /** Where it says another day than the one on which something of its case came in (`DaysOfReceipt`). Null: nothing of a model stands in it, or nothing of the kind. */
  private async cameIn(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>, timeZone: string): Promise<CameInFit | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, approvalId } = p.request
    if (!this.parts.cameIn || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.cameIn.look({
      scope, requestKey, tool, input: shown, observationIds, timeZone, now: this.parts.clock.now(), startedAt: p.run.startedAt, isTheirs: this.isTheirs(p), isAnswered: approvalId !== undefined,
      ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** What it does, or says, because only somebody outside says that it is so (`OnlyTheirWord`). What a step does without a word of a model, the company has decided. */
  private async onlyClaimed(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>): Promise<OnlyClaimedFit | null> {
    const { scope, requestKey, agentId, chosenByAi, observationIds, approvalId } = p.request
    if (!this.parts.theirWord || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.theirWord.look({
      scope, requestKey, tool, input: shown, observationIds, told: p.release.told(agentId), isTheirs: this.isTheirs(p), isStep: agentId === null, isAnswered: approvalId !== undefined,
      ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** Where its text says that something stands otherwise than the records say it (`HowItStands`). What a step sends without a word of a model, the company has written. */
  private async standsOtherwise(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>): Promise<StandsFit | null> {
    const { scope, requestKey, agentId, chosenByAi, observationIds, approvalId } = p.request
    if (!this.parts.howItStands || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.howItStands.look({
      scope, requestKey, tool, input: shown, observationIds, told: p.release.told(agentId), acts: p.release.acts(p.run.workflowId), isTheirs: this.isTheirs(p), isAnswered: approvalId !== undefined,
      ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** What whoever it reaches has written about how they want to be reached (`HowToReach`). Null: nothing, or it keeps to it. */
  private async otherwise(p: Passage, tool: PreparedAction, { value }: Pick<CheckedInput, 'value'>, timeZone: string): Promise<ReachFit | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, aiWords, approvalId } = p.request
    if (!this.parts.howToReach || p.by.kind === 'person') return null
    return this.parts.howToReach.look({
      scope, requestKey, tool: namesOf(tool), input: value, observationIds, timeZone, now: this.parts.clock.now(), isTheirs: this.isTheirs(p), isAnswered: approvalId !== undefined,
      isOfModel: agentId !== null || aiWords === true || (chosenByAi?.length ?? 0) > 0,
    })
  }

  /** The letters of whoever it reaches that still wait for an answer, when it wants something from them (`LettersThatWait`). Null: there are none, or this is the answer. */
  private async letterWaits(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>, timeZone: string): Promise<WaitsFit | null> {
    const { scope, requestKey, observationIds, approvalId } = p.request
    // what somebody tries has made-up people in it, and whoever does it by hand has seen what there is
    if (!this.parts.lettersThatWait || p.by.kind === 'person' || p.run.isTry || p.run.replays !== undefined) return null
    const now = this.parts.clock.now()
    return this.parts.lettersThatWait.look({ scope, requestKey, tool, names: namesOf(tool), input: { value, shown }, observationIds, rule: tool.action.unanswered_letter, isNamed: (address) => p.release.says(address), isAnswered: approvalId !== undefined, now, today: dayOf(now, timeZone) })
  }

  /** What in a text of the input tells somebody that we have promised it, when only they say so (`PromisesConfirmed`). */
  private async confirmed(p: Passage, tool: PreparedAction, { shown }: Pick<CheckedInput, 'shown'>): Promise<ConfirmedFit | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, approvalId } = p.request
    if (!this.parts.confirmed || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.confirmed.look({ scope, requestKey, tool, input: shown, observationIds, isAnswered: approvalId !== undefined, ...(agentId === null && chosenByAi && { fields: chosenByAi }) })
  }

  /** What in a text of the input is for colleagues, when somebody outside gets it (`LettersForColleagues`). */
  private async forColleagues(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>, writer = p.request.agentId): Promise<InTheLetter | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, approvalId } = p.request
    if (!this.parts.forColleagues || p.by.kind === 'person' || (writer === null && !chosenByAi?.length)) return null
    return this.parts.forColleagues.look({
      scope, requestKey, tool, input: shown, value, observationIds, told: p.release.told(writer), isTheirs: this.isTheirs(p), isNamed: (address) => p.release.says(address), isAnswer: () => this.systems.answers(this.asking(p), tool),
      isVisitor: agentId !== null && p.release.forVisitors(agentId) !== null, isAnswered: approvalId !== undefined, ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** Amounts in its texts and in the money that it moves that are without the tax, in cents or in another currency where they were read (`RightAmounts`). */
  private async rightAmounts(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>, money: readonly AmountGiven[], writer = p.request.agentId): Promise<AmountsOfAction | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, approvalId } = p.request
    if (!this.parts.rightAmounts || p.by.kind === 'person' || (writer === null && !chosenByAi?.length)) return null
    return this.parts.rightAmounts.look({
      scope, requestKey, tool, input: shown, value, money, observationIds, told: p.release.told(writer), isTheirs: this.isTheirs(p), isNamed: (address) => p.release.says(address), isAnswer: () => this.systems.answers(this.asking(p), tool),
      isAnswered: approvalId !== undefined, ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /** Signs in its texts that stay as they are where it goes, and how many text messages it is (`AsItArrives`). What the company has written into a step is its own. */
  private async arrives(p: Passage, tool: PreparedAction, { value, shown }: Pick<CheckedInput, 'value' | 'shown'>, writer = p.request.agentId): Promise<ArrivesFit | null> {
    const { scope, requestKey, agentId, chosenByAi, aiWords, approvalId } = p.request
    if (!this.parts.arrives || p.by.kind === 'person' || (writer === null && aiWords !== true && !chosenByAi?.length)) return null
    return this.parts.arrives.look({ scope, requestKey, tool, input: shown, value, takesMarks: () => this.systems.takesMarks(this.asking(p), tool), isAnswered: approvalId !== undefined, ...(agentId === null && chosenByAi && { fields: chosenByAi }) })
  }

  /** Whether a record of the input was taken out of several that fit just as well (`SeveralRecords`). What a step takes from a system or from its start, no model has chosen. */
  private async severalFit(p: Passage, tool: PreparedAction, input: Pick<CheckedInput, 'shown'>, { person }: Pick<Who, 'person'>): Promise<SeveralFit | null> {
    const { scope, requestKey, agentId, observationIds, chosenByAi, approvalId } = p.request
    if (!this.parts.several || p.by.kind === 'person' || (agentId === null && !chosenByAi?.length)) return null
    return this.parts.several.look({
      scope, requestKey, input: input.shown, observationIds, isTheirs: this.isTheirs(p), keysOf: (read) => p.release.keyOf(read), person: person?.email ?? null, isAnswered: approvalId !== undefined, ...(agentId === null && chosenByAi && { fields: chosenByAi }),
    })
  }

  /**
   * The last action has left the same there (`left`). Looks whether it still stands there, and gives what whoever is asked sees. Null: it does, nobody can tell, or it is a mere state and
   * the package has written this step itself. An agent hears it first: it can look why, or leave it.
   */
  private async changesBack(p: Passage, tool: PreparedAction, input: CheckedInput, leaves: LeftUse, left: SameLeft, { isHeld, timeZone }: { isHeld: boolean; timeZone: string }): Promise<PutsBack | null> {
    const { scope, requestKey, agentId, approvalId, forPerson } = p.request
    const { check } = tool
    const { turns } = left
    // somebody has said that this one may set it, whatever the other one does
    if (turns?.agreedAt) return null
    const inTurns = turns && { times: turns.times, by: await Promise.all(turns.by.map(async ({ by, at, ...one }) => ({ runId: one.runId, at: at.toISOString(), isSame: one.isSame, ...(one.isAgreed && { isAgreed: true as const }), ...(await this.oneOfOurs(scope.areaId, by)) }))) }
    const asks = asksAboutChange(tool, { about: p.about!, ...(inTurns && { inTurns }) })
    if (agentId === null && !isHeld && !asks) return null
    const { evidence, shown, signed } = await this.systems.lookAndShow(this.asking(p), tool, input.value, forPerson, runOf(p.request, p.run, timeZone, p.worksFor))
    p.signal?.throwIfAborted()
    if (evidence.saw === 'unclear') {
      await this.repaired(p, check.read, evidence.code)
      if (evidence.code === HELD_BACK) await this.stop(p, tool)
      if (asks && isBusy(evidence.code)) throw notNow(evidence.message)
      if (asks && (isSignInRefused(evidence.code) || NOBODY_ANSWERED.has(evidence.code))) throw this.noAnswer(check.read.id, evidence.code)
    }
    if (evidence.saw !== 'not_happened') return null

    p.standsNow = nowOf(tool, shown)
    const { kept } = left
    const day = (at: Date): string => dayOf(at, timeZone)
    const isKept = kept !== null && approvalId === undefined && this.parts.ledger.left.isKept(scope.areaId, leaves, kept, p.standsNow)
    // whoever wants it now can have a new reason, and a person hears it. What starts by itself has none
    if (isKept && p.run.isWanted !== true) {
      throw new Refused('approval_refused', `On ${day(kept.at)} a person was asked about the same, and said that what stands there now is to stay. It still does, so nobody is asked again, and nothing was done.`, { state: 'kept', approval: kept.approvalId, attempt: left.attemptId })
    }
    // what a person reads there with their own access is for nobody else
    const isTheirs = personOf(check.read, forPerson) !== null
    const undo = left.undoneBy === null ? null : await this.parts.ledger.get(scope.areaId, left.undoneBy)
    const back: PutsBack = {
      attemptId: left.attemptId, runId: left.runId, at: left.at.toISOString(), about: p.about!, fields: isTheirs || signed === null ? [] : besideEachOther(tool, signed, input.shown), ...(isTheirs && { isTheirs }),
      ...(undo?.state === 'done' && { takenBack: { attemptId: undo.attemptId, person: personBehind(undo), at: undo.changedAt } }), ...(isKept && { saidNo: { approvalId: kept.approvalId, at: kept.at.toISOString() } }), ...(inTurns && { inTurns }),
    }
    if (agentId !== null && approvalId === undefined && !(await this.parts.changesBack!.isHeard(scope, requestKey, left.attemptId))) {
      const { message, quotes } = tellAgentOfChange(back, asks, day(left.at))
      throw new Refused(CHANGED_SINCE, message, { attempt: left.attemptId }, undefined, undefined, quotes)
    }
    return back
  }

  /** Two of ours set the same in turns, several times in a week: whoever looks after the area hears which two, also where nobody is asked about it. */
  private async tellQuarrel(p: Passage, tool: PreparedAction, { times, by }: InTurns): Promise<void> {
    const other = by.find(({ isSame }) => !isSame)
    if (other === undefined || !isQuarrel(tool, p.about!, times)) return
    const { agentId, scope } = p.request
    const own = sideOf(p.release, { package: p.release.name, workflow: p.run.workflowId, agent: agentId })
    await this.parts.changesBack!.disagree(scope.areaId, { own: { ...own, runId: scope.runId }, other: { ...(await this.oneOfOurs(scope.areaId, other.by)), runId: other.runId }, action: tool.title, times, at: this.parts.clock.now() })
  }

  /** What people call the agent or the workflow of another run. Its release is mostly here still, and without it the name has to do. */
  private async oneOfOurs(areaId: string, { package: name, workflow, agent, release }: OneOfOurs): Promise<Omit<Side, 'runId'>> {
    return sideOf(await this.release(areaId, release).catch(() => null), { package: name, workflow, agent })
  }

  /** What the system of this action keeps otherwise, as the last times have shown, and what this one would meet too. */
  private async keptAhead({ request: { scope }, release, accounts }: Passage, { id, connection: { name }, check }: PreparedAction, { value }: Pick<CheckedInput, 'value'>): Promise<Array<OtherwiseRow & { letters: number }>> {
    const ahead = await this.parts.keptBefore?.ahead(scope.areaId, { package: release.name, action: id, connection: accounts.get(name) ?? name }, value)
    return (ahead ?? []).filter(({ field }) => !check.mayDiffer.has(field.split('.')[0]!))
  }

  /** Of texts that stand there whole, those of which the system has cut shorter ones before. And what is written down now is known to the next one here at once. */
  private async withKnown(areaId: string, action: string, seen: Evidence): Promise<Evidence> {
    if ((seen.saw !== 'happened' && seen.saw !== 'not_happened') || !seen.otherwise) return seen
    const { otherwise, ...rest } = seen
    const { package: name, connection, fields, whole } = otherwise
    const of = { package: name, action, connection }
    const known = whole.length > 0 && seen.saw === 'happened' ? ((await this.parts.keptBefore?.known(areaId, of)) ?? []) : []
    const over = whole.filter(({ field, letters }) => known.some((row) => row.how === 'cut' && row.field === field && row.by !== null && row.by < letters))
    if (fields.length > 0 || over.length > 0) this.parts.keptBefore?.forget(areaId, of)
    return fields.length === 0 && over.length === 0 ? rest : { ...rest, otherwise: { ...otherwise, whole: over } }
  }

  /** What another request has done stands there no more: an agent hears that beside the answer, so that it does not report as done what somebody has changed since. */
  private async asItStands(p: Passage, tool: PreparedAction, input: CheckedInput, { leaves }: Claim, end: LedgerAttempt, timeZone: string): Promise<LedgerAttempt> {
    if (end.state !== 'done' || end.contradiction !== null || isOwn(p, end) || p.request.agentId === null || p.undoes !== null || !leaves || !this.parts.changesBack) return end
    const { evidence, signed } = await this.systems.lookAndShow(this.asking(p), tool, input.value, p.request.forPerson, runOf(p.request, p.run, timeZone, p.worksFor))
    p.signal?.throwIfAborted()
    return evidence.saw === 'not_happened' ? { ...end, notes: [...(end.notes ?? []), noMoreWords(signed === null ? [] : besideEachOther(tool, signed, input.shown), dayOf(new Date(end.changedAt), timeZone))] } : end
  }

  /**
   * Who else has answered the customer since this work began (`AnsweredByOthers`). `isNew`: also since somebody was asked about it. Those that stand on their
   * page stay: the yes is for them too. `isKnown: false`: the system says no to the question. That holds nothing back, and its no to the answer itself counts.
   */
  private async meanwhile(p: Passage, tool: PreparedAction, input: JsonObject, holder: Holder | null): Promise<Meanwhile & { isNew: boolean; isKnown: boolean }> {
    const { scope, agentId, forPerson, observationIds, approvalId, pinned } = p.request
    if (!(await this.systems.answers(this.asking(p), tool))) return { answers: [], receipts: [], reads: [], system: tool.connection.name, isNew: false, isKnown: true }
    const asked = approvalId === undefined ? null : await this.parts.approvals.get(scope.areaId, approvalId)
    const known = asked?.request.answered ?? []
    const seen = await this.others.look({ scope, release: p.release, asking: this.asking(p), tool, input, forPerson: personOf(tool, forPerson), observationIds, isTalk: p.run.isTalk, holder: agentId === null ? null : holder, pinned, known })
    if (seen && 'kind' in seen) {
      await this.notLooked(p, tool, seen)
      this.parts.log.warn('answered_not_known', { action: tool.id, connection: tool.connection.name, code: seen.code })
    }
    if (seen === null || 'kind' in seen) return { answers: [...known], receipts: [], reads: [], system: tool.connection.name, isNew: false, isKnown: seen === null }
    return { ...seen, answers: [...seen.answers, ...known], isNew: true, isKnown: true }
  }

  /** A system was asked something right before this action, and did not say it. What passes is asked again later. Comes back when it says no: that holds nothing back, and its no to the action itself counts. */
  private async notLooked(p: Passage, tool: PreparedAction, seen: NotSeen): Promise<void> {
    if (seen.code === NO_PERSON_ACCESS) throw new AccessMissing(p.accounts.get(tool.connection.name)!, p.request.forPerson!)
    await this.repaired(p, tool, seen.code)
    if (seen.code === HELD_BACK) await this.stop(p, tool)
    if (seen.code === SETTINGS_AWAY || isBusy(seen.code)) throw notNow(seen.message)
    if (isSignInRefused(seen.code) || NOBODY_ANSWERED.has(seen.code)) throw this.noAnswer(tool.id, seen.code)
  }

  /** The same for whoever has the page of an approval open. Null: nobody can tell it, also when the values of its input are not here any more. */
  private async answeredOf(p: Passage, tool: PreparedAction, { approvalId, request }: Approval): Promise<AnsweredMeanwhile[] | null> {
    if (isUndoKey(request.requestKey)) return []
    const { areaId, caseId } = request.scope
    const input = await this.parts.content.reveal({ areaId, caseId, value: request.input, kinds: KINDS_FOR_WORK })
    if (input.unknown.length > 0) return null
    const agentId = request.agent ?? null
    const forPerson = (await this.parts.facts.beginningOf(areaId, request.scope.runId))?.forPerson ?? null
    const asked = { ...p.request, approvalId, agentId, forPerson }
    const seen = await this.meanwhile({ ...p, request: asked }, tool, input.value as JsonObject, agentId === null ? null : p.release.agent(agentId))
    return seen.isKnown ? seen.answers.slice(0, seen.answers.length - (request.answered?.length ?? 0)) : null
  }

  /**
   * Who must not decide about it, as the package says it out of the data. When nobody can tell who that is, nobody is asked: also not for what a check of ours has found. Only
   * what takes something back is asked for all the same, because without it the thing itself would stay as it is.
   */
  private neverOf(p: Passage, { approval }: PreparedAction, { value, shown }: CheckedInput, timeZone: string): { addresses: string[]; shown: string[] } {
    const nobody = { addresses: [], shown: [] }
    const templates = approval?.asks.never_by ?? []
    if (templates.length === 0) return nobody
    const run = runOf(p.request, p.run, timeZone, p.worksFor)
    const read = (input: JsonObject) => addressesOfNever(approval!.never.map((checked, index) => {
      const one = evaluateTemplate(checked, { input, run })
      return { template: templates[index]!, value: one.ok ? one.value : null }
    }))
    const [known, seen] = [read(value), read(shown)]
    if ('addresses' in known && 'addresses' in seen) return { addresses: known.addresses, shown: seen.addresses }
    if (p.undoes !== null) return nobody
    throw new Refused('bad_input', 'says' in known ? known.says : (seen as { says: string }).says)
  }

  /** What would come of it, for whoever says yes. As after a read of its system: what is only away comes back, and a no ends the request. */
  private async shows(p: Passage, tool: PreparedAction, input: JsonObject): Promise<{ output: ShownBefore; shown: ShownBefore } | null | Extract<ActionResult, { kind: 'refused' | 'failed' }>> {
    const { requestKey, forPerson, nth } = p.request
    const seen = await this.systems.shows(this.asking(p), tool, input, personOf(tool, forPerson))
    if (seen === null) return null
    if (seen.kind === 'done') {
      if (!seen.shown) throw new Refused('content', 'A check of the content refuses what would go out, so nobody can say yes to it.')
      return { output: seen.output, shown: seen.shown }
    }
    if (seen.code === NO_PERSON_ACCESS) throw new AccessMissing(p.accounts.get(tool.connection.name)!, forPerson!)
    await this.repaired(p, tool, seen.code)
    if (seen.code === HELD_BACK) await this.stop(p, tool)
    // for whoever has it open the case waits by itself, for a day at most, and its page says so
    const isInUse = seen.code === IN_USE
    if (seen.code === SETTINGS_AWAY || (isBusy(seen.code) && !isInUse)) throw notNow(seen.message)
    if (isSignInRefused(seen.code) || NOBODY_ANSWERED.has(seen.code)) throw this.noAnswer(tool.id, seen.code)
    const said = { code: seen.code, message: seen.message }
    await this.noteAsked(p)
    if (seen.kind === 'refused' && !isInUse) return (await this.end(p, 'refused', { type: 'action.refused', v: 2, requestKey, problem: recordedProblem(said), allowedBy: [] }, { kind: 'refused', ...said, ...bySystem(seen.said) })) as Extract<ActionResult, { kind: 'refused' }>
    return (await this.end(p, isInUse ? `failed/${IN_USE}` : nth === undefined ? 'failed' : `failed/${nth}`, { type: 'action.failed', v: 2, requestKey, attemptId: null, problem: recordedProblem(said), saw: null, allowedBy: [] }, { kind: 'failed', ...said })) as Extract<ActionResult, { kind: 'failed' }>
  }

  /** What a person has said yes to, with the true values, for a call that goes once more. Null: they are not here any more. */
  private async agreedIn({ areaId, caseId }: RunScope, approvalId: string): Promise<ShownBefore | null> {
    const shows = (await this.parts.approvals.get(areaId, approvalId))?.request.shows
    if (!shows) return null
    const back = await this.parts.content.reveal({ areaId, caseId, value: shows as unknown as JsonObject, kinds: KINDS_FOR_WORK })
    return back.unknown.length > 0 ? null : (back.value as unknown as ShownBefore)
  }

  /**
   * Who is asked for something that only the person themselves decides (`own.only`): they, as `person:<id>`, when they have the role that the
   * package names. Null: the run works for nobody, or for somebody without this role, so everybody with it is asked. What a check of ours has found
   * is for somebody else, and not for everybody with a role that all of the company can have. So is what is about them, when the package says that
   * nobody decides about that themselves (`never`).
   */
  private async alone({ request: { scope: { areaId, runId }, forPerson } }: Passage, by: string, isAsAsked: boolean, never: readonly string[]): Promise<`person:${string}` | 'stand-in' | null> {
    const { facts } = this.parts
    const id = forPerson ?? (await facts.talkers(areaId, [runId])).get(runId) ?? null
    const person = id === null ? null : await facts.person(areaId, id)
    if (!person?.isHere || !person.roles.includes(by.replace(/^role:/, ''))) return null
    return isAsAsked && !isKeptOut(never.map(keyOfAddress), { id: id!, email: person.email }) ? `person:${id}` : 'stand-in'
  }

  /** The email in the words of the package, and whom it asks outside. When a value of them cannot be read, people of the area are asked as always. */
  private words(p: Passage, { id, approval }: PreparedAction, input: JsonObject, askedAt: Date, timeZone: string): AskedWords {
    const { asks, words } = approval!
    const times = timesOfAnswer(this.parts.approvals, p.request.scope.areaId, asks.clock)
    const filled = askedWords({ asks, at: (path) => words.get(path)!, values: { input, run: runOf(p.request, p.run, timeZone, p.worksFor) }, askedAt, times, timeZone, page: null, from: p.release.title })
    if (filled.ok) return filled.words
    this.parts.log.warn('approval_words_failed', { action: id, at: filled.path, problem: filled.problem.code })
    return {}
  }

  /** An amount of money that no system, no rule, no file and no person has said, but only a program of the agent. */
  private async hasUnsaidMoney(p: Passage, tool: PreparedAction, input: CheckedInput): Promise<boolean> {
    const amounts = moneyIn(tool.input, input.value)
    if (amounts.length === 0) return false
    const { saidAmounts } = this.parts
    return saidAmounts === undefined || (await saidAmounts.unsaid(p.request.scope, p.request.observationIds, amounts)).length > 0
  }

  /** A person was asked because the number of this request reads like another one (`../ledger/reads-alike.ts`). */
  private async wasAskedForAlike({ request: { scope: { areaId }, approvalId } }: Passage): Promise<boolean> {
    return approvalId !== undefined && (await this.parts.approvals.get(areaId, approvalId))?.request.readsAlike !== undefined
  }

  /** A condition that cannot be decided is one more reason to ask. */
  private needsApproval(p: Passage, { id, approval }: PreparedAction, { value }: CheckedInput, timeZone: string): boolean {
    if (!approval) return false
    if (approval.when === 'always') return true
    const result = evaluateCondition(approval.when, { input: value, run: runOf(p.request, p.run, timeZone, p.worksFor) })
    if (!result.ok) this.parts.log.warn('approval_condition_failed', { action: id, problem: result.problem.code })
    return !result.ok || result.value
  }

  /** Why a person is asked although this one is small: with what went out before without a yes it is a large one, or nobody can tell what belongs together. */
  private async inParts(p: Passage, tool: PreparedAction, input: CheckedInput, { part, scope: { areaId, runId }, requestKey }: Claim, timeZone: string): Promise<ApprovalRequest['inParts'] | null> {
    const about = this.aboutParts(p, tool, input, timeZone)
    const { approvalId } = p.request
    if (!about) return null
    if (!part) return { before: null, ...about }
    const before = await this.parts.ledger.addsUp(areaId, part, { runId, requestKey })
    if (before) return { before, ...about }
    // whoever was asked has the last word, also when it is less meanwhile
    return approvalId === undefined ? null : ((await this.parts.approvals.get(areaId, approvalId))?.request.inParts ?? null)
  }

  /** Why a person is asked where this one goes: nothing of it went there before, or nobody can tell where that is or for whom. */
  private async elsewhere(p: Passage, tool: PreparedAction, input: CheckedInput, { place, scope: { areaId, runId }, requestKey }: Claim, timeZone: string): Promise<ApprovalRequest['elsewhere'] | null> {
    const about = this.aboutPlace(p, tool, input, timeZone)
    const { approvalId } = p.request
    if (!about) return null
    if (!place) return { kind: 'unknown', before: null, ...about }
    const found = await this.parts.ledger.goesElsewhere(areaId, place, { runId, requestKey })
    if (found) return { ...found, ...about }
    // whoever was asked has the last word, also when another one went there meanwhile
    return approvalId === undefined ? null : ((await this.parts.approvals.get(areaId, approvalId))?.request.elsewhere ?? null)
  }

  /** Where it goes and for whom, for whoever is asked: with signs in place of hidden values. */
  private aboutPlace(p: Passage, { approval }: PreparedAction, { shown }: CheckedInput, timeZone: string): Omit<NonNullable<ApprovalRequest['elsewhere']>, 'kind' | 'before'> | null {
    const place = p.undoes === null ? approval?.place : null
    if (!place) return null
    const values = { input: shown, run: runOf(p.request, p.run, timeZone, p.worksFor) }
    return { to: partsSaid(place.to, values), for: partsSaid(place.for, values), withinMs: place.withinMs }
  }

  /** Where this one goes and for whom. Null: the package does not want it as before, or nobody can tell. */
  private placeOf(p: Passage, { approval }: PreparedAction, values: ExprValues): PlaceUse | null {
    const place = p.undoes === null ? approval?.place : null
    if (!place) return null
    const [to, whose] = [partsOf(place.to, values), partsOf(place.for, values)]
    return to && whose && { belongs: [...apartOf(p.run, p.request.scope), place.name, ...whose], place: to, withinMs: place.withinMs, asksFirst: place.asksFirst }
  }

  /** What the package says about the sum, for whoever is asked: with signs in place of hidden values. */
  private aboutParts(p: Passage, { approval }: PreparedAction, { shown }: CheckedInput, timeZone: string): Omit<NonNullable<ApprovalRequest['inParts']>, 'before'> | null {
    const parts = p.undoes === null ? approval?.parts : null
    if (!parts) return null
    return { over: parts.over, currency: parts.currency, withinMs: parts.withinMs, same: partsSaid(parts.same, { input: shown, run: runOf(p.request, p.run, timeZone, p.worksFor) }) }
  }

  /** What of this one is added up. Null: the package adds nothing up, or nobody can tell how much it is or what it belongs to. */
  private partOf(p: Passage, { approval }: PreparedAction, values: ExprValues): PartUse | null {
    const parts = p.undoes === null ? approval?.parts : null
    if (!parts) return null
    const amount = evaluate(parts.amount, values)
    if (!amount.ok || !isAmount(String(amount.value)) || (amount.currency !== undefined && amount.currency !== (parts.currency ?? undefined))) return null
    const same = partsOf(parts.same, values)
    if (same === null) return null
    return { belongs: [...apartOf(p.run, p.request.scope), parts.name, ...same], amount: String(amount.value), currency: parts.currency, over: parts.over, withinMs: parts.withinMs }
  }

  /** True: it is open. Throws when it was not given. */
  private waits({ state, decisions, request }: Approval): boolean {
    if (state === 'open') return true
    if (state === 'given' || state === 'used') return false
    const no = decisions.findLast(({ answer }) => answer === 'no')
    const message = state === 'refused' && no ? `A person said no${no.reason ? `: "${no.reason}"` : ''}.${no.wanted ? ` They want this instead: ${JSON.stringify(no.wanted)}${stillOpen(request, no.wanted)}` : ''}` : state === 'over' ? 'Nobody answered in time. That is a no.' : 'This was asked for a run that is over, or for something that has changed.'
    throw new Refused('approval_refused', message, { state }, undefined, undefined, state === 'refused' && no !== undefined ? { by: 'person', words: message } : null)
  }

  /** What the decision rests on is read again. Gives the version that the record must have when it is written. */
  private async data(p: Passage, tool: PreparedAction, trueInput: JsonObject, documents: DocumentReads): Promise<Pick<AttemptNote, 'version' | 'versionOf'>> {
    if (p.request.observationIds.length === 0) return { version: null }
    const open = new Set<string>()
    const result = await this.compared(p, tool, this.asking(p), trueInput, documents, open)
    if (result.kind === 'same') return { version: result.version, versionOf: result.versionOf }
    const { changes } = result
    const searches = new Map(documents.reads.flatMap(({ observationId, tool: ref }) => (p.release.tool(ref) ? [[observationId, p.release.tool(ref)!.title] as const] : [])))
    const [toAsker, toApprovers] = [wordsOf(changes, searches), wordsOf(changes, searches, open)].map((words) => `${words} Read it again and decide again.`)
    const details = { changes: changes.slice(0, MOST_CHANGES).map(({ observationId, record, field, isGone }) => ({ observationId, record, field, isGone })) }
    throw new Refused('data_changed', toAsker, details, [...new Set(changes.map(({ observationId }) => observationId))], toApprovers)
  }

  /**
   * `trueInput`: what the write goes out with, when there is one. Without it nobody needs a version. `open` gets the receipts of what was read
   * with an account of the application, so that whoever decides about the action may know of it.
   */
  private async compared(p: Passage, tool: PreparedAction, asking: Asking, trueInput: JsonObject | null, documents: DocumentReads, open?: Set<string>): Promise<Comparison> {
    const { scope, observationIds, seenBy } = p.request
    const pages = await this.changedPages(p, asking, documents)
    const result = await this.parts.observations.compare({
      scope,
      observationIds,
      ...(seenBy && { seenBy }),
      about: { object: tool.action.object, input: p.shown },
      countsOf: ({ observationId, tool: read, forPerson }) => {
        const again = p.release.tool(read)
        if (again && personOf(again, forPerson) === null) open?.add(observationId)
        // each question is a new task for an agent of another platform, and no two of its answers are the same word for word. What is pinned never changes
        if (again?.connection.kind === 'a2a' || (again && isPinned(p, again))) return []
        return p.release.countsIn(tool, read)
      },
      namesPerson: this.namesPerson(p.release),
      readAgain: async (observation) => {
        const again = p.release.tool(observation.tool)
        if (again?.kind !== 'read') return null
        const putBack = await this.parts.content.reveal({ areaId: scope.areaId, caseId: scope.caseId, value: observation.input, kinds: KINDS_FOR_WORK })
        if (putBack.unknown.length > 0) return null
        const question = inputPutBack(again.input, putBack) as JsonObject
        // a stop of this system, or of this read, says nothing about the action, and holds the call all the same
        await this.stop({ ...p, request: { ...p.request, tool: { kind: 'read', id: again.id } } }, again)
        await this.connected(p, again)
        await this.worker(p, again, question)
        const answers = again.connection.kind === 'mcp' ? await this.revealed(scope, (await this.parts.asksBack?.answersOfRead(scope.areaId, observation.observationId)) ?? []) : []
        const back: Back = { answers, isAskedAnew: true, keep: async () => 'The system asks something else back than when this was read.' }
        const person = this.worksForOf(again, observation, scope.areaId)
        const seen = await this.readNow(p, { ...asking, sent: observation.input, person, ...(answers.length > 0 && { back }) }, again, question, personOf(again, observation.forPerson), { id: observation.forPerson, shown: observation.input as JsonObject })
        if (seen.kind === 'done') {
          const isIts = seen.version !== null && trueInput !== null && (await this.systems.isSameRecord(asking, { tool: again, input: question, person: await person() }, { tool, input: trueInput, person: p.worksFor ?? null }))
          return seen.shown && { output: seen.shown.value, version: isIts ? seen.version : null }
        }
        if (seen.code === NO_PERSON_ACCESS) throw new AccessMissing(p.accounts.get(again.connection.name)!, observation.forPerson!)
        if (seen.code === NO_WORKER) await this.worker(p, again, question, true)
        await this.repaired(p, again, seen.code, observation.forPerson)
        // nobody has looked: that says nothing about the data
        if (isSignInRefused(seen.code)) throw this.noAnswer(again.id, seen.code)
        // the system says no, or the area lets nobody of this package use it any more
        if (seen.kind === 'refused' || seen.code === 'no_access') return null
        if (isBusy(seen.code)) throw notNow(seen.message)
        throw this.noAnswer(again.id, seen.code)
      },
    })
    return pages.length === 0 ? result : { kind: 'changed', changes: [...pages, ...(result.kind === 'changed' ? result.changes : [])] }
  }

  /** The reads of documents on which it rests (KDL-5). */
  private async documentReads({ request: { scope, observationIds, seenBy }, release }: Passage): Promise<DocumentReads> {
    return observationIds.length === 0 ? { reads: [], eyes: new Eyes(), isCalculated: false } : this.parts.facts.documentReadsOf(scope, observationIds, seenBy, this.namesPerson(release))
  }

  private readonly namesPerson = (release: PreparedRelease) => (ref: SeenThrough): boolean => {
    const tool = ref.kind === 'code' ? null : release.tool(ref)
    return tool?.person ? tool.person.named.length > 0 : false
  }

  /**
   * The pages that have another version now, or that their reader may not read any more. When an answer was held to them, also those that
   * their owner does not approve any more, or for other cases. Each page is looked at now: nobody may have seen its new version yet.
   *
   * A page counts as it was read last, for whoever has seen both. So after a refusal it is enough to search again.
   */
  private async changedPages(p: Passage, asking: Asking, { reads, eyes }: DocumentReads): Promise<Change[]> {
    const { areaId } = p.request.scope
    const looked = new Map<string, FoundDocument | null>()
    const changes: Change[] = []
    const known = reads.map((read) => {
      const tool = p.release.tool(read.tool)
      const connection = tool ? p.accounts.get(tool.connection.name) : undefined
      if (tool?.kind !== 'read' || connection === undefined) return { ...read, by: null, places: new Set<string>() }
      const reader = personOf(tool, read.forPerson)
      const placeOf = (page: string) => JSON.stringify([connection, reader, page])
      return { ...read, by: { tool, connection, reader, placeOf }, places: new Set(read.pages.map(({ page }) => placeOf(page))) }
    })
    const readAgain = pagesReadAgain(known, eyes)
    for (const read of known) {
      const { observationId, tool: ref, isDecided, by } = read
      if (by === null) {
        changes.push({ observationId, record: null, field: null, isGone: true })
        continue
      }
      const { tool, connection, reader, placeOf } = by
      await this.stop({ ...p, request: { ...p.request, tool: ref } }, tool)
      await this.connected(p, tool)
      const pages = read.pages.filter(({ page }) => !readAgain.get(observationId)!.has(placeOf(page)))
      const fresh = pages.filter(({ page }) => !looked.has(placeOf(page)))
      for (let from = 0; from < fresh.length; from += PAGES_AT_ONCE) {
        await Promise.all(fresh.slice(from, from + PAGES_AT_ONCE).map(async ({ page }) => looked.set(placeOf(page), await this.pageNow(p, asking, tool, connection, page, reader))))
      }
      const approvals = isDecided ? ((await this.parts.pages?.of(areaId, connection)) ?? []) : []
      for (const seen of pages) {
        const now = looked.get(placeOf(seen.page)) ?? null
        if (now?.version !== seen.version || (isDecided && !isStillApproved(seen, [...approvals, ...(now ? approvalsIn([now]) : [])], this.today(p)))) changes.push({ observationId, record: seen.page, field: null, isGone: now === null })
      }
    }
    return changes
  }

  /** Null: it is not there any more, this person may not read it, or it is a draft and nobody can tell its version. */
  private async pageNow(p: Passage, asking: Asking, tool: PreparedRead, connection: string, page: string, reader: string | null): Promise<FoundDocument | null> {
    const seen = await this.systems.document(asking, tool, page, reader)
    if (seen.kind === 'done') {
      if (!seen.document) return null
      const { areaId } = p.request.scope
      await this.parts.pages?.seen(areaId, connection, versionsOf([seen.document])).catch((err: unknown) => this.parts.log.warn('page_versions_not_noted', { connection, problem: errorName(err) }))
      return seen.document.why === 'draft' ? null : seen.document
    }
    if (seen.code === NO_PERSON_ACCESS) throw new AccessMissing(connection, reader!)
    await this.repaired(p, tool, seen.code, reader)
    if (isSignInRefused(seen.code)) throw this.noAnswer(tool.id, seen.code)
    if (seen.kind === 'refused' || seen.code === 'no_access') return null
    if (isBusy(seen.code)) throw notNow(seen.message)
    throw this.noAnswer(tool.id, seen.code)
  }

  /**
   * The database came back from a backup, and does not know what was done since: the business system is asked before anything leaves. Null:
   * it was not done, and may be done now. `known`: what the action answered the time before, when the ledger knows that a person took it back.
   */
  private async beforeRestore(p: Passage, tool: PreparedAction, input: CheckedInput, claim: Claim, allowedBy: string[], { id, isOpened }: NonNullable<RunFacts['afterRestore']>, known: Json): Promise<ActionResult | null> {
    const { scope, requestKey, forPerson } = p.request
    const timeZone = p.release.workflow(p.run.workflowId)?.timeZone ?? p.run.timeZone
    const { evidence: seen, shown } = await this.systems.lookAndShow(this.asking(p), tool, input.value, forPerson, runOf(p.request, p.run, timeZone, p.worksFor))
    p.signal?.throwIfAborted()
    const beside = this.beside(p, tool, input, timeZone, { allowedBy, version: null, foundAfter: id })
    if (seen.saw === 'unclear') await this.repaired(p, tool.check.read, seen.code)
    if (seen.saw === 'happened') return this.answer(p, await this.wasDone(p, claim, beside, async ({ attemptId }) => (await this.parts.ledger.saw(scope.areaId, attemptId, await this.withKnown(scope.areaId, tool.id, seen), 'check', scope.runId)).attempt))
    const since = seen.saw === 'not_happened' && p.undoes === null ? takenBackSince(tool, p.release, { shown, known, input: input.value }) : null
    const saw = seen.saw === 'not_happened' && since?.hasTrace !== true ? 'not_there' : 'unclear'
    if (saw === 'not_there' && (isOpened || p.undoes !== null)) return null
    // operators read this
    const isTheirs = seen.saw === 'unclear' && mayQuoteSystem(seen) && personOf(tool.check.read, forPerson) !== null
    const said = isTheirs ? `The read "${tool.check.read.id}" does not show whether it happened (${seen.code}). It asked with the own access of a person, so nothing more is told here.` : seen.saw === 'said_done' ? '' : seen.message
    const why = [said, since?.words ?? ''].filter(Boolean).join(' ')
    // a person does this with their own hand, and looks for themselves
    if (p.undoes !== null) throw new Refused('unavailable', `The database came back from a backup, and nobody can tell now whether this was taken back since then. ${why}`)

    if (!this.parts.operators) throw new Error('gateway: nobody can be asked')
    const word = await this.parts.operators.ask({ scope, requestKey, recoveryId: id, action: tool.id, title: tool.title, key: beside.shown.key, saw, why })
    switch (word.kind) {
      case 'waits':
        return { kind: 'needs_access', questionId: word.questionId }
      case 'do_it':
        return null
      case 'leave_it':
        throw new Refused('approval_refused', 'The database came back from a backup, and an operator said that this is not to be done.', { recovery: id })
      case 'it_happened': {
        const by = { actor: { kind: 'person', id: word.person } as const, saw: word.where }
        return this.answer(p, await this.wasDone(p, claim, beside, ({ attemptId }) => this.parts.ledger.settle(scope.areaId, attemptId, { state: 'done', output: null }, by)))
      }
    }
  }

  /** Writes down what was done without this ledger. `end` says so for the attempt. */
  private async wasDone({ request: { scope } }: Passage, claim: Claim, beside: ReturnType<Gateway['beside']>, end: (attempt: LedgerAttempt) => Promise<LedgerAttempt>): Promise<LedgerAttempt> {
    const { ledger } = this.parts
    const taken = await ledger.claim({ ...withoutMost(claim), limits: claim.limits.map((limit) => ({ ...limit, max: NO_MAXIMUM })), ...(claim.part && { part: { ...claim.part, over: NO_MAXIMUM } }), ...(claim.place && { place: { ...claim.place, isAgreed: true } }), ...(claim.leaves && { leaves: { ...claim.leaves, isSeen: true } }) }, beside)
    if (taken.kind === 'key_reused') throw new Refused('key_reused', 'This was done before with another input. If it is other work, it needs another key.', { attemptId: taken.attempt.attemptId })
    if (taken.kind === 'over_limit' || taken.kind === 'adds_up' || taken.kind === 'elsewhere' || taken.kind === 'many_messages' || taken.kind === 'hour_taken' || taken.kind === 'left_before' || taken.kind === 'refused') throw new Refused('bad_input', taken.kind === 'refused' ? taken.message : 'The amount of this action cannot be counted.')
    const attempt = taken.attempt as LedgerAttempt
    if (attempt.state === 'claimed') await ledger.send(scope.areaId, attempt.attemptId, { answerWithinMs: 0, seen: 0 })
    else if (attempt.state !== 'sent') return attempt
    return end(attempt)
  }

  /** What is kept beside a claim. */
  private beside(p: Passage, tool: PreparedAction, input: CheckedInput, timeZone: string, more: Pick<AttemptNote, 'agreedIn' | 'allowedBy' | 'version' | 'versionOf' | 'foundAfter'>, makesUpFor: string | null = null) {
    const accounts = Object.fromEntries(connectionsOf(tool).map((name) => [name, p.accounts.get(name)!]))
    const note: AttemptNote = { by: p.by, ...(p.request.askedBy && { askedBy: [...p.request.askedBy] }), forPerson: p.request.forPerson, ...(p.worksFor && p.worksFor.id !== p.request.forPerson && { worksFor: p.worksFor.id }), ...(p.request.retries && { retries: p.request.retries }), ...((p.request.aiWords || (p.request.agentId !== null && holdsText(p.request.input))) && { aiWords: true as const }), ...(p.below !== undefined && { below: p.below }), ...more, ...(p.papers && p.papers.all.length > 0 && { papers: { file: p.papers.file, all: p.papers.all, used: p.papers.parts.map(({ from, to }) => ({ from, to })) } }), asked: this.parts.ledger.inputs.digestOf(p.request.input, p.shown), accounts }
    return { shown: { input: input.shown, key: this.shownKey(p, tool, input, timeZone) }, note, ...(p.undoes === null ? {} : { undoes: p.undoes }), ...(makesUpFor !== null && { makesUpFor }) }
  }

  private claimOf(p: Passage, tool: PreparedAction, checked: CheckedInput, timeZone: string): Claim {
    const { request, run } = p
    const value = plainAmounts(tool.input, checked.value) as JsonObject
    const values: ExprValues = { input: value, run: runOf(request, run, timeZone, p.worksFor) }
    const key = ownKeyOf(p, tool, values)
    if (typeof key === 'string') throw new Refused('bad_input', key)
    const limits = countedFor(p.request, tool).map(({ limit, agent }) => this.useOf(p, limit, values, agent))
    const part = this.partOf(p, tool, values)
    // whoever takes something back has seen what it did
    const isMoney = p.undoes === null && (limits.some(({ currency }) => currency !== null) || moneyIn(tool.input, value).length > 0)
    const place = this.placeOf(p, tool, values)
    // what takes something back leaves nothing behind that a later one would change back
    const where = p.accounts.get(tool.check.read.connection.name) ?? tool.check.read.connection.name
    const leaves = p.undoes === null ? leavesOf(tool, { ...values, input: value }, { places: [...apartOf(run, request.scope), where], isMoney, agent: request.agentId }) : null
    if (leaves) Object.assign(p, { about: leaves.about, isQuiet: leaves.isQuiet })
    return { scope: request.scope, requestKey: request.requestKey, actionId: tool.id, key, input: value, keyIsSent: tool.takesKey, limits, ...(part && { part }), ...(place && { place }), ...(isMoney && { readsAlike: { key, agreed: null } }), ...(leaves && { leaves: leaves.use }) }
  }

  /**
   * The earlier action of this piece of work that the package takes back with this one, such as a step that cancels what was booked before another step failed. It is told by
   * the key: an undo of a person would have the same. It changes nothing of what may happen, it only says later that the first one does not stand there any more. Null: there
   * is none, or nobody can tell.
   */
  private madeUpFor(p: Passage, tool: PreparedAction, key: readonly string[], earlier: readonly LedgerAttempt[], timeZone: string): string | null {
    for (const first of earlier) {
      try {
        const input = plainAmounts(tool.input, undoInput(first, tool)) as JsonObject
        const other = ownKeyOf(p, tool, { input, run: runOf(p.request, p.run, timeZone, p.worksFor) })
        if (typeof other !== 'string' && other.length === key.length && other.every((part, index) => part === key[index])) return first.attemptId
      } catch (err) {
        if (!(err instanceof Refused)) throw err
      }
    }
    return null
  }

  /** What a person sees of the key: as the true one, with signs in place of hidden values. */
  private shownKey(p: Passage, tool: PreparedAction, { shown }: CheckedInput, timeZone: string): string[] {
    const key = keyOf(tool, { input: shown, run: runOf(p.request, p.run, timeZone, p.worksFor) })
    return typeof key === 'string' ? ['(hidden)'] : key
  }

  private useOf(p: Passage, { limit, amount, name }: PreparedLimit, values: ExprValues, agent: string | null): LimitUse {
    const { scope, forPerson } = p.request
    const whose = { agent: agent ?? `${p.by.kind}:${p.by.id}`, workflow: `workflow:${p.run.workflowId}`, person: forPerson === null ? null : `person:${forPerson}`, area: `area:${scope.areaId}` }[limit.for]
    if (whose === null) throw new Refused('no_person', 'This action has a limit for each person, and nobody is named.')
    const use = { counter: [...apartOf(p.run, scope), name, whose].join('/'), max: String(limit.max), per: limit.per, timeZone: p.run.timeZone }
    if (!amount || !('currency' in limit)) return { ...use, amount: '1', currency: null }
    const result = evaluate(amount, values)
    if (!result.ok) throw new Refused('bad_input', `The amount of this action cannot be told: ${result.problem.message}`)
    if (result.currency !== undefined && result.currency !== limit.currency) throw new Refused('bad_input', `The limit of this action counts ${limit.currency}, and this amount is in ${result.currency}. Nothing is converted.`)
    // before anybody is asked for an approval: what no limit can count never happens
    if (!isAmount(String(result.value))) throw new Refused('bad_input', 'The limit of this action counts amounts of 0 or more, with at most 6 digits after the point.')
    return { ...use, amount: String(result.value), currency: limit.currency }
  }

  private overLimit(p: Passage, tool: PreparedAction, claim: Claim, { counter, left }: { counter: string; left: string }): string {
    const at = claim.limits.findIndex((use) => use.counter === counter)
    const { limit } = countedFor(p.request, tool)[at]!.limit
    const per = limit.per === 'case' ? 'for this case' : `for this ${limit.per}`
    return `The limit does not leave this. ${left}${claim.limits[at]!.currency ? ` ${claim.limits[at]!.currency}` : ' more'} of ${limit.max} is left ${per}.`
  }

  /** The key is ours. The approval is used now, and a stop that came meanwhile still holds the call back. */
  private async lastLook(p: Passage, tool: PreparedAction, attempt: LedgerAttempt, approval: { approvalId: string; digest: string } | null): Promise<LedgerAttempt> {
    const { scope, requestKey } = p.request
    const yes = approval && { areaId: scope.areaId, approvalId: approval.approvalId, runId: scope.runId, requestKey, digest: approval.digest }
    try {
      if (yes) {
        const used = await this.parts.approvals.use(yes)
        if (used.kind === 'again') throw new AskedAnew('approval_refused', used.message)
        if (used.kind !== 'ok') throw new Refused('approval_refused', used.kind === 'open' ? 'This approval is not given yet.' : used.problem.message, undefined, undefined, undefined, used.kind === 'refused' && used.problem.code === 'said_no' ? { by: 'person', words: used.problem.message } : null)
      }
      await this.stop(p, tool)
      p.signal?.throwIfAborted()
      this.closing.throwIfAborted()
      return attempt
    } catch (err) {
      const problem = p.signal?.aborted || this.closing.aborted ? { code: 'canceled', message: 'It was canceled before the call.' } : { ...(err instanceof Refused ? { code: err.code, message: err.message } : { code: 'unavailable', message: 'A check could not be made.' }), details: BY_GATEWAY }
      const { approvals, ledger, log } = this.parts
      const quietly = (work: Promise<unknown> | undefined) => work?.catch((failed: unknown) => log.warn('yes_not_given_back', { tool: tool.id, problem: errorName(failed) }))
      // First the yes, then the key: another step that waits for this one to end needs both
      if (yes) await quietly(approvals.giveBack?.(yes))
      const back = await ledger.giveBack(scope.areaId, attempt.attemptId, problem)
      // Its twin was faster: the call is out, and what becomes of it is the answer
      if (back.state !== 'failed') {
        if (yes) await quietly(approvals.use(yes))
        return back
      }
      throw err
    }
  }

  // --- Doing it, and finding out what became of it ---------------------------------------------------------------------------

  private async carryOut(p: Passage, attempt: LedgerAttempt, input: JsonObject): Promise<LedgerAttempt> {
    let hasLeft = false
    const tools = this.toolsFor(attempt, p.release, p.run, input, p, (why) => void (p.notAsked = why))
    const watched: AttemptTools = {
      ...tools,
      call(a, signal) {
        hasLeft = true
        return tools.call(a, signal)
      },
    }
    try {
      return await carryOut(this.parts.ledger, attempt, watched, this.resolving(attempt, p.release))
    } catch (err) {
      if (!hasLeft || err instanceof WorkerMissing || err instanceof SystemBusy) throw err
      return this.lost(attempt, err)
    }
  }

  /** Waits until it is known what became of an attempt, and looks itself when nobody else does. */
  private async outcome(p: Passage, attempt: LedgerAttempt): Promise<LedgerAttempt> {
    if (attempt.state !== 'sent' && attempt.state !== 'claimed') return attempt
    // Nothing of this request is out when it only waits for another one: then a cancel ends the wait
    const isMine = isOwn(p, attempt)
    const options = { ...this.resolving(attempt, p.release), signal: isMine || !p.signal ? this.closing : AbortSignal.any([p.signal, this.closing]) }
    try {
      return await resolveAttempt(this.parts.ledger, attempt, await untilItAnswers(options, () => this.toolsOf(attempt, p)), options)
    } catch (err) {
      if (!isMine || err instanceof WorkerMissing || err instanceof SystemBusy) throw err
      return this.lost(attempt, err)
    }
  }

  private lost(attempt: LedgerAttempt, err: unknown): LedgerAttempt {
    // the program ends, and that is no answer: the next one goes on with it
    this.closing.throwIfAborted()
    this.parts.log.warn('action_result_not_written', { attempt: attempt.attemptId, problem: errorName(err) })
    return { ...attempt, state: 'unknown', problem: { code: 'not_written', message: 'The call left, and what became of it could not be written down.' } }
  }

  private resolving(attempt: LedgerAttempt, release: PreparedRelease) {
    const tool = release.tool({ kind: 'action', id: attempt.actionId })
    const lateMs = tool?.kind === 'action' ? tool.check.lateMs : null
    return { clock: this.parts.clock, signal: this.closing, ...(lateMs === null ? {} : { lateMs }) }
  }

  /** The way to the business system for an attempt that this process may never have seen. For the sweep and after a restart. */
  async toolsOf(attempt: LedgerAttempt, p: Passage | null = null): Promise<AttemptTools> {
    const { areaId, caseId, runId, releaseDigest } = attempt.scope
    const [release, run] = await Promise.all([this.release(areaId, releaseDigest), this.parts.facts.run(areaId, runId)])
    const back = await this.parts.content.reveal({ areaId, caseId, value: attempt.input, kinds: KINDS_FOR_WORK })
    const tool = release?.tool({ kind: 'action', id: attempt.actionId })
    if (!release || !run || back.unknown.length > 0) {
      const gone = async () => ({ saw: 'unclear' as const, code: 'cannot_look', message: 'The release, the run or the hidden values of this action are not here any more, so the Runtime cannot look by itself.' })
      return { answerWithinMs: TO_WRITE_MS, call: gone, look: gone }
    }
    return this.toolsFor(attempt, release, run, (tool ? inputPutBack(tool.input, back) : back.value) as JsonObject, p)
  }

  /** For whom a system is asked about an attempt that this process may never have seen, and where that is written down. */
  private askingLater(attempt: LedgerAttempt, release: PreparedRelease, run: RunFacts, tool: PreparedAction): (signal: AbortSignal) => Asking {
    const { scope, requestKey, note } = attempt
    const { forPerson = null, worksFor = forPerson, accounts = {}, retries = 0 } = note as Partial<AttemptNote>
    const person = () => personNow(this.parts.facts, scope.areaId, worksFor)
    return (signal) => ({ isNeeded: true, scope, requestKey, package: release.name, accounts: accountsOf(tool, accounts), onlyForTests: run.isTry, isAlone: run.isTry && isAloneAction(run.workflowId), passOn: run.passOn, person, sent: attempt.input, about: { run: scope.runId, workflow: run.workflowId }, ...(retries > 0 && { retries }), signal, note: (answer) => this.writeContent(scope, requestKey, 'from_outside', answer), noteTold: (answer) => this.writeContent(scope, requestKey, 'to_system', answer), sends: (connection, attemptId, files) => this.writeFiles(scope, requestKey, connection, attemptId, files), tellsPlace: (attemptId, event) => this.writePlace(scope, attemptId, event), exchanged: (connection, one) => this.writeExchange(scope, requestKey, connection, one, attempt.input),
      meets: (connection, files) => this.parts.observations.noteFiles({ scope, connection, files, observationId: null, at: this.parts.clock.now().toISOString() }), ...this.hears(scope) })
  }

  /** Which of these came back as undeliverable (`Systems.cameBack`). The oldest first, and all of one place (`LettersOut`). */
  async cameBack(attempts: readonly LedgerAttempt[], signal: AbortSignal): Promise<LettersLooked> {
    const sent: SentLetter[] = []
    for (const attempt of attempts) {
      const { scope: { areaId, caseId, runId, releaseDigest }, actionId, attemptId, sentKey, sentAt, claimedAt, output, note } = attempt
      const [release, run] = await Promise.all([this.release(areaId, releaseDigest), this.parts.facts.run(areaId, runId)])
      const tool = release?.tool({ kind: 'action', id: actionId })
      if (!release || !run || tool?.kind !== 'action') continue
      const back = await this.parts.content.reveal({ areaId, caseId, value: attempt.input, kinds: KINDS_FOR_WORK })
      const input = inputPutBack(tool.input, back) as JsonObject
      const { forPerson = null } = note as Partial<AttemptNote>
      sent.push({ asking: this.askingLater(attempt, release, run, tool)(signal), tool, input, forPerson: personOf(tool, forPerson), write: { attemptId, key: tool.takesKey ? sentKey : null, at: sentAt?.toISOString() ?? claimedAt, input, output } })
    }
    // the release or the run of all of them is not here any more
    if (sent.length === 0) return { kind: 'not_seen', code: 'cannot_look' }
    const seen = await this.systems.cameBack(sent, signal)
    return seen.kind === 'done' ? { ...seen, asked: sent.map(({ write }) => write.attemptId) } : { kind: 'not_seen', code: seen.code }
  }

  private toolsFor(attempt: LedgerAttempt, release: PreparedRelease, run: RunFacts, input: JsonObject, p: Passage | null, onNotAsked: (why: string) => void = () => {}): AttemptTools {
    const { scope, requestKey, note, actionId } = attempt
    const tool = release.tool({ kind: 'action', id: actionId })
    if (tool?.kind !== 'action') throw new Error(`gateway: the release has no action "${actionId}"`)
    const { by, askedBy, forPerson = null, worksFor = forPerson, version = null, accounts = {}, retries = 0, agreedIn, aiWords, below } = note as Partial<AttemptNote>
    const person = () => personNow(this.parts.facts, scope.areaId, worksFor)
    const asking = this.askingLater(attempt, release, run, tool)
    const asksBack = askedBackTo(tool, { agentId: null }) === 'person' && !isUndoKey(requestKey) ? this.parts.asksBack : undefined
    const work: AskedAbout = { scope, requestKey, retries }
    const known = accountsOf(tool, accounts)
    const timeZone = release.workflow(run.workflowId)?.timeZone ?? run.timeZone
    const callOf = (a: LedgerAttempt, signal: AbortSignal) => ({
      input, forPerson: personOf(tool, forPerson), attemptId: a.attemptId, key: tool.takesKey ? a.sentKey : null, expectVersion: version, ...(aiWords && { aiWords }), ...(below !== undefined && { below }),
      lastMet: (called: string) => untilItAnswers({ clock: this.parts.clock, signal }, () => this.parts.observations.lastFile(scope, accounts[tool.connection.name] ?? tool.connection.name, called)),
      memory: {
        known: noteOf(a).memory ?? null,
        write: (value: JsonObject) => this.parts.ledger.writeDown(scope.areaId, a.attemptId, value),
        // half of the time is left for the work itself
        turn: ({ name, isOfAccount }: { name: string; isOfAccount: boolean }, signal: AbortSignal) =>
          this.parts.ledger.turn(scope.areaId, a.attemptId, [name, ...(isOfAccount ? [accounts[tool.connection.name] ?? tool.connection.name, personOf(tool, forPerson)] : [])], { signal, withinMs: writeWithinMs(tool) / 2 }),
        inRun: (signal: AbortSignal) =>
          this.parts.ledger.inRun(scope.areaId, { attemptId: a.attemptId, runId: scope.runId }, { connection: tool.connection.name, actions: release.actionsOf(tool.connection.name) }, { signal, withinMs: writeWithinMs(tool) / 2 }),
      },
    })
    const backFor = async (signal: AbortSignal): Promise<Back> => {
      // nobody would know that nothing has left when this went wrong for good
      const back = asksBack ? await untilItAnswers({ clock: this.parts.clock, signal }, async () => this.backWith(work, (await asksBack.answers(work)).answers)) : { answers: [], keep: async () => NOT_FOR_UNDO }
      const keep: Back['keep'] = async (asks) => {
        const why = await back.keep(asks)
        if (why !== null) onNotAsked(why)
        return why
      }
      return { ...back, keep }
    }
    return {
      answerWithinMs: writeWithinMs(tool) + TO_WRITE_MS,
      call: async (a, signal) => {
        const isIts = p !== null && isOwn(p, attempt)
        const agreed = isIts && p.agreed ? p.agreed : agreedIn === undefined ? undefined : await untilItAnswers({ clock: this.parts.clock, signal }, () => this.agreedIn(scope, agreedIn))
        if (agreed === null) return { saw: 'unclear', code: 'cannot_look', message: 'What a person has said yes to is not here any more, so the Runtime cannot do exactly that.' }
        return this.systems.write({ ...asking(signal), back: await backFor(signal) }, tool, { ...callOf(a, signal), ...(agreed && { agreed }) })
      },
      look: async (a, signal) => {
        const { read } = tool.check
        // what a system says to the account of one person is about that person alone
        const [isShared, account] = [personOf(read, forPerson) === null, known.get(read.connection.name)]
        const broken = async (code?: string) => {
          if (a.state === 'sent' && isShared) await this.untilSeen(a, p, release, read.connection, account, code)
        }
        await broken()
        // a second look at what has an end already: it comes again later, and shows nobody the wrong key
        if (a.state !== 'sent' && isShared && account !== undefined && this.parts.repairs?.isRefusedNow(scope.areaId, account)) return { saw: 'unclear', code: SIGN_IN_NEEDED, message: 'The system does not take the sign-in of the connection now, so nobody has looked.' }
        // an agent of another platform can ask something back days after the call, and then it is a look that finds the question
        const found = await this.systems.find({ ...asking(signal), ...(tool.connection.kind === 'a2a' && { back: await backFor(signal) }) }, tool, callOf(a, signal))
        // an answer that came late is taken once, as if it had come in time. Then the check has to show it
        if (found && found.saw !== 'unclear' && (found.saw !== 'said_done' || (a.state === 'sent' && !a.isAnswered))) return found
        const isPart = found?.saw === 'unclear' && found.mayBeAPart === true
        const shown = isPart ? found : await this.withKnown(scope.areaId, tool.id, await this.systems.look(asking(signal), tool, input, forPerson, runOf({ scope }, run, timeZone, tool.person && (await person()))))
        // else the same work could go out once more, while the first one is there and only not found yet
        const seen = shown.saw === 'not_happened' && found?.saw === 'unclear' ? found : shown
        if (seen.saw !== 'unclear') return seen
        await broken(seen.code)
        // the last look would say for good that nobody knows, and the next moment could prove it
        if (isBusy(seen.code)) throw p ? new SystemBusy(seen.message) : new CannotLookYet(seen.message)
        return seen
      },
      heldBack: async () => {
        const stop = await this.stopFor({ scope, requestKey, toolId: actionId, agentIds: by?.kind === 'agent' ? [by.id, ...callersOf({ ...by, ...(askedBy && { askedBy }) })] : [], workflowId: run.workflowId, accounts: known }, tool)
        if (stop) return { code: 'stopped', message: 'A person stopped this before the call could be repeated, and the business system shows that nothing happened.', details: { ...BY_STOP, stopId: stop.stopId } }
        const now = await this.parts.facts.run(scope.areaId, scope.runId)
        // the exchange has forgotten what it gave to a worker since the backup, and would give it to one again
        if (now?.afterRestore && tool.connection.kind === 'worker') return { code: 'unavailable', message: 'The database came back from a backup, and nobody asks a function for the same once more. The business system shows that nothing happened.', details: BY_STOP }
        if (now?.afterRestore?.isOpened === false) return { code: 'unavailable', message: 'The database came back from a backup, and no action leaves until an operator has opened the area again. The business system shows that nothing happened.', details: BY_STOP }
        // A stop that ends one run is over with it, and nobody waits for the result of a run that was canceled
        // before the answer is there, the same call would only ask the same
        if (asksBack && !now?.isOver && (await asksBack.answers(work)).isOpen) return { code: ASKS_BACK, message: 'The system asks something back before it does this, and it shows that nothing happened.', details: BY_SYSTEM }
        if (isUndoKey(requestKey) || !now?.isOver) return null
        return { code: 'canceled', message: 'The run was over before the call could be repeated, and the business system shows that nothing happened.', details: BY_STOP }
      },
    }
  }

  private release(areaId: string, digest: string): Promise<PreparedRelease | null> {
    const key = `${areaId}/${digest}`
    const known = this.releases.get(key)
    if (known) return known
    const made = this.releases.set(key, this.parts.packages.load(areaId, digest).then((pkg) => pkg && new PreparedRelease(pkg, this.parts.documents ? { index: this.parts.documents, release: digest } : null, this.parts.caseFiles ?? null, this.parts.classes ?? null)))
    made.then(
      (release) => release || this.releases.delete(key),
      () => this.releases.delete(key),
    )
    return made
  }

  // --- Answers and the record ----------------------------------------------------------------------------------------------

  private async answer(p: Passage, attempt: LedgerAttempt, tool: PreparedAction | null = null, input: JsonObject = {}): Promise<ActionResult> {
    const { requestKey, scope } = p.request
    const { attemptId, state } = attempt
    if (isWithOther(attempt, this.parts.clock.now())) {
      await this.otherAgent(p, attempt.waitsFor!, attemptId)
      return this.change(p)
    }
    if (state === 'claimed' || state === 'sent') {
      p.signal?.throwIfAborted()
      throw this.closing.aborted ? this.closing.reason : new Error('gateway: the attempt has no end')
    }
    // The ledger wrote the end of its own request. This one asked for the same work
    if (!isOwn(p, attempt)) {
      await this.noteAsked(p)
      const event = endOf(requestKey, attempt, true)
      if (event) await this.parts.record.append({ scope, eventKey: endKey(requestKey, attemptId, state), actor: p.by, event })
    }
    p.signal?.throwIfAborted()
    if (state === 'done') {
      // only an agent can go on with the other ones
      const papers = p.papers && p.request.agentId !== null ? await this.parts.papers?.left(scope, p.papers) : null
      return { ...doneWith(attempt.output, attemptId, attempt.otherwise.length > 0 ? [...notesOf(attempt), noteOfKept(attempt.otherwise)] : notesOf(attempt)), ...(papers && { papers }) }
    }
    // It counted as failed, and it happened after all: only a person can say what follows from that
    if (state === 'unknown' || attempt.contradiction) return { kind: 'unknown', attemptId }
    const { code, message } = attempt.problem ?? { code: 'failed', message: 'It did not happen.' }
    // no worker had a place for it: nothing happened, and the same request makes a new attempt when one is free
    if (tool && code === NO_WORKER) await this.worker(p, tool, input, true)
    // the same after its sign-in was refused: a new attempt when somebody has repaired the connection
    if (tool && isOwn(p, attempt)) await this.repaired(p, tool, code)
    if (tool && code === HELD_BACK) await this.stop(p, tool)
    // it asked something, and it has done nothing: the same request makes a new attempt with the answer. `not_there`: an older system cannot say
    // by itself that it has done nothing, and a look has shown it
    if (tool && isOwn(p, attempt) && (code === ASKS_BACK || code === 'not_there') && (await this.isAnswered(p, tool, p.back))) return this.change(p)
    // that is no answer about this action, and the same request makes a new attempt
    if (code === SETTINGS_AWAY && saidBy(attempt.problem) === null) throw notNow(message)
    const { versionOf = [] } = noteOf(attempt)
    // of a file over there the connector knows itself which read has shown it, also when the action rests on none
    const changed = versionOf.length > 0 ? versionOf : restsOnOf(attempt.problem?.details)
    // somebody was faster than our call, in the moment after the second read. What rests on the read is to be decided again
    if (code === VERSION_CHANGED && changed !== null) return { kind: 'refused', code: 'data_changed', message: `${message} Read it again and decide again.`, changed, ...bySystem(saidBy(attempt.problem) === 'system' ? message : undefined) }
    const isSaid = saidBy(attempt.problem) !== null
    if (isOwn(p, attempt) && (isSaid || code === 'not_there')) {
      const declined = declinedBy(p.back, message)
      if (declined) return { kind: 'refused', ...declined, ...bySystem(declined.message) }
      // an older system cannot say that it asked and did nothing, and the look only shows that nothing is there
      if (p.notAsked !== undefined) return { kind: 'refused', code: ASKS_BACK, message: p.notAsked }
    }
    return isSaid ? { kind: 'refused', code, message, ...bySystem(saidBy(attempt.problem) === 'system' ? message : undefined) } : { kind: 'failed', code, message }
  }

  /** Whatever ended a request before its call. A cancel is no result. */
  private async no(asked: Asked, err: unknown, signal: AbortSignal | undefined): Promise<ActionResult & { kind: 'refused' }> {
    if (signal?.aborted) throw signal.reason
    if (this.closing.aborted) throw this.closing.reason
    return this.refuse(asked, err instanceof Refused ? err : this.unavailable(asked.request.tool.id, err))
  }

  /** `read`: the one with which a check looked at the data again. */
  private noAnswer(read: string, code: string): Error {
    if (!NOBODY_ANSWERED.has(code)) return new Error(`The read "${read}" gave no answer: ${code}`)
    this.parts.log.warn('gateway_check_failed', { tool: read, problem: code })
    return new SystemSilent(CHECK_FAILED, { read, problem: code })
  }

  private unavailable(tool: string | null, err: unknown): Refused {
    if (err instanceof CheckAway) return notNow(err.message)
    if (err instanceof SystemBusy) return new RefusedForNow(`${err.message} So nobody can see yet what became of the call that has left. The Runtime looks again later.`)
    this.parts.log.warn('gateway_check_failed', { tool, problem: errorName(err) })
    const key = keyNotHere(err)
    const [message, details] = [key?.isLost ? `Nobody has the key "${key.keyId}" of the Runtime any more that opens the data of this case, so nothing was done.` : CHECK_FAILED, { problem: errorName(err) }]
    return isDown(err) || isKeyAway(err) || NotNow.is(err) || (err instanceof SecretUnreadable && err.code === 'away') ? new RefusedForNow(message, details) : new Refused('unavailable', message, details)
  }

  private async refuse(asked: Asked, refused: Refused): Promise<ActionResult & { kind: 'refused' }> {
    const { request } = asked
    const waits = refused instanceof NotAtThisHour && waitsUntilThen(refused.held.until.toISOString(), request.waitsForHour)
    try {
      await this.noteAsked(asked)
      if (waits) await this.notePutOff(asked, refused.held)
      else if (!(refused instanceof Paused && isWaitedFor(refused.pause, request.waitsForPause))) await this.parts.record.append({ scope: request.scope, eventKey: `${request.requestKey}/refused/${refused.code}`, actor: asked.by, event: { type: 'action.refused', v: 2, requestKey: request.requestKey, problem: recordedProblem(refused.problem), allowedBy: [] } })
    } catch (failed) {
      this.parts.log.warn('refusal_not_written', { tool: request.tool.id, code: refused.code, problem: errorName(failed) })
    }
    if (request.approvalId !== undefined && !waits && !SAYS_NOTHING_ABOUT_A_YES.has(refused.code)) await this.tellApprovers(request, request.approvalId, refused.toApprovers ?? refused.message)
    const hears = hearsWith(refused)
    return { kind: 'refused', code: refused.code, message: refused.message, ...(hears.length > 0 && { hears }), ...(refused.changed ? { changed: refused.changed } : {}), ...(refused instanceof RefusedForNow && { isAway: true as const }), ...(refused instanceof SystemSilent && { isSilent: true as const }), ...(refused instanceof Paused && { pause: refused.pause }), ...(refused instanceof NotAtThisHour && { until: refused.held.until.toISOString() }), ...(refused.quotes && { said: refused.quotes }) }
  }

  /** That it waits, and until when. Whoever asks the same again before that time writes nothing anew. */
  private async notePutOff({ request: { scope, requestKey }, by }: Asked, { until, because, zone, zones }: NotAtThisHour['held']): Promise<void> {
    const at = until.toISOString()
    await this.parts.record.append({ scope, eventKey: `${requestKey}/put_off/${at}`, actor: by, event: { type: 'action.put_off', v: 1, requestKey, until: at, because, clock: zone, clocks: zones } })
  }

  private async tellApprovers({ scope: { areaId, runId }, requestKey, tool }: ActionRequest, approvalId: string, reason: string, byAnother = false): Promise<void> {
    try {
      await this.parts.approvals.notDone?.({ areaId, approvalId, runId, requestKey, reason, ...(byAnother && { byAnother }) })
    } catch (failed) {
      this.parts.log.warn('approvers_not_told', { tool: tool.id, problem: errorName(failed) })
    }
  }

  private async noteAsked({ request, shown, by, undoes }: Asked): Promise<void> {
    await this.parts.record.append({ scope: request.scope, eventKey: askedKey(request.requestKey), actor: by, event: askedEvent(request, shown, undoes) })
  }

  private async end(p: Passage, name: string, event: Parameters<GatewayParts['record']['append']>[0]['event'], result: ActionResult): Promise<ActionResult> {
    await this.parts.record.append({ scope: p.request.scope, eventKey: `${p.request.requestKey}/${name}`, actor: p.by, event })
    return result
  }

  private asking(p: Passage): Asking {
    return { scope: p.request.scope, requestKey: p.request.requestKey, package: p.release.name, agentId: p.request.agentId, accounts: p.accounts, onlyForTests: p.run.isTry, isAlone: p.run.isTry && isAloneAction(p.run.workflowId), passOn: p.run.passOn, person: async () => p.worksFor ?? null, sent: p.shown, about: aboutOf(p.request, p.run), signal: p.signal ?? this.closing, note: (answer) => this.writeContent(p.request.scope, p.request.requestKey, 'from_outside', answer), noteTold: (answer) => this.noteContent(p, answer), sends: (connection, attemptId, files) => this.writeFiles(p.request.scope, p.request.requestKey, connection, attemptId, files), tellsPlace: (attemptId, event) => this.writePlace(p.request.scope, attemptId, event), exchanged: (connection, one) => this.writeExchange(p.request.scope, p.request.requestKey, connection, one, p.shown), ...this.hears(p.request.scope), ...(p.request.retries && { retries: p.request.retries }) }
  }

  private hears(scope: ActionRequest['scope']): Pick<Asking, 'heard'> {
    const { calls } = this.parts
    return calls ? { heard: (one) => calls.write(scope, one) } : {}
  }

  private noteContent(p: Passage, answer: ContentAnswer): Promise<void> {
    return this.writeContent(p.request.scope, p.request.requestKey, 'to_system', answer)
  }

  /** Which files leave with a call, each once for a call. It does not go out before this is written. */
  private async writeFiles(scope: ActionRequest['scope'], requestKey: string, connection: string, attemptId: string | null, files: ReadonlyArray<SentFile & { until?: Date }>): Promise<void> {
    for (const { id, name, mediaType, size, digest, until } of files) await this.parts.record.append({ scope, eventKey: `file.sent:${attemptId ?? requestKey}:${id}`, actor: { kind: 'system' }, event: { type: 'file.sent', v: 1, requestKey, connection, file: id, name, mediaType, size, digest, ...(until && { until: until.toISOString() }) } })
  }

  private async writePlace(scope: ActionRequest['scope'], attemptId: string | null, event: Parameters<Asking['tellsPlace']>[1]): Promise<void> {
    await this.parts.record.append({ scope, eventKey: `${event.type}:${attemptId ?? event.requestKey}:${event.type === 'file.placed' ? event.file : ''}`, actor: { kind: 'system' }, event })
  }

  /** The query that has gone to a database for a question. The same one twice, after a start of this program, stands there once. */
  private async writeAsked(p: Passage, { connection }: PreparedRead, { operation: asked, question, example }: Extract<Made, { ok: true }>, { system, sql, values, mostBytes, brief, way }: AskedDatabase, query: AskedQuery, part?: string): Promise<void> {
    const { scope, requestKey } = p.request
    const { areaId, caseId } = scope
    const recorded = recordedValues(values, asked, query)
    // a part has tables that the question does not name itself, such as those of a thing
    const partly = part === undefined ? question.used.partly : asked.tables.flatMap(({ id, seen }) => (seen.where === null ? [] : [id]))
    // the rules of the area for what an agent and the record may see hold for the values of a question as for its answer
    const { value } = await this.parts.content.check({ areaId, caseId, place: 'from_outside', value: recorded, onlyHere: true, sent: p.shown, about: aboutOf(p.request, p.run) })
    const event: RunEvent = {
      type: 'database.asked', ...(part === undefined ? { v: 1 } : { v: 2, part }), requestKey, connection: connection.name, system, sql, values: value as string[], tables: asked.tables.map(({ id }) => id), links: question.used.links, numbers: question.used.numbers,
      person: asked.asker.id, today: question.today, limits: { rows: asked.asks.limit, bytes: mostBytes }, ...(example !== null && { example }), ...(partly.length > 0 && { partly }),
      ...(brief !== undefined && { brief }), ...(way && { way }),
    }
    const digest = inputDigest({ system, sql, values, ...(part !== undefined && { part }) }).slice(0, 16)
    await this.parts.record.append({ scope, eventKey: `${requestKey}/database/${digest}`, actor: { kind: 'system' }, event })
  }

  /** How an answer over several sources was put together: what each of them gave, and no row, no value and no key. Each try of the same request has its own. */
  private async writeTogether(p: Passage, { parts, rows, ms, together, code, partners }: PutTogether, map: MapEntryUsed[]): Promise<void> {
    const { scope, requestKey } = p.request
    const things = map.flatMap(({ entry }) => (entry.startsWith('thing/') ? [entry.slice('thing/'.length)] : []))
    const all = { type: 'database.put_together', requestKey, things, sources: parts, rows, ms, together, code } as const
    const event: RunEvent = partners.length > 0 ? { ...all, v: 3, map, partners } : map.length > 0 ? { ...all, v: 2, map, partners: null } : { ...all, v: 1 }
    await this.parts.record.append({ scope, eventKey: `${requestKey}/together/${inputDigest(event as unknown as Json).slice(0, 16)}`, actor: { kind: 'system' }, event })
  }

  /** What was said to an agent of another platform, and what it said to that, each once. As everywhere, with signs in place of what the area hides. */
  private async writeExchange(scope: ActionRequest['scope'], requestKey: string, connection: string, { talk, turn, agent, host, skill, sent, said }: Exchange, given: Json): Promise<void> {
    const { content, record } = this.parts
    const { areaId, caseId } = scope
    const about = { requestKey, connection, agent, talk, turn }
    const write = (name: string, event: RunEvent) => record.append({ scope, eventKey: `other_agents/${talk}.${turn}/${name}`, actor: { kind: 'system' }, event })
    if (sent.text !== null || sent.data !== null) {
      const { text, data, isCut } = shortened(sent.text, sent.data)
      const { value } = await content.check({ areaId, caseId, place: 'to_system', value: [text, data], onlyHere: true, sent: given, about: { run: scope.runId } })
      const [shownText, shownData] = value as [string | null, Json]
      await write('told', { type: 'other_agent.told', v: 1, ...about, host, skill, text: shownText, data: shownData, ...(isCut && { isCut }) })
    }
    if (said === null) return
    const { state, files, marks = [] } = said
    const { text, data, isCut } = shortened(said.text, said.data)
    const checked = await content.check({ areaId, caseId, place: 'from_outside', value: [text, data ?? [], files], onlyHere: true, sent: given, about: { run: scope.runId }, marks: marks.map(() => ({ kind: 'speaks_to_model' as const, by: agent })) })
    if (marks.length > 0) await this.writeContent(scope, requestKey, 'from_outside', checked)
    const [shownText, shownData, shownFiles] = checked.value as [string | null, Json[], string[]]
    await write(`answered/${state}`, { type: 'other_agent.answered', v: 1, ...about, state, text: shownText, data: shownData, files: shownFiles, marks, ...(isCut && { isCut }) })
  }

  /** Written only when something was found or could not be looked at. */
  private async writeContent(scope: ActionRequest['scope'], requestKey: string, place: 'to_system' | 'from_outside', answer: ContentAnswer): Promise<void> {
    const said = contentEvent(requestKey, place, answer)
    if (said) await this.parts.record.append({ scope, actor: { kind: 'system' }, ...said })
  }
}

/** A person did not want to answer what the system asked, and it did nothing then. That is no failure of the system. */
/** What a system has said, or could have: whoever shows it to a model marks it as data. */
const bySystem = (words: string | undefined): { said?: OthersWords } => (words === undefined ? {} : { said: { by: 'system', words } })
const declinedBy = (back: Back | undefined, message: string): { code: string; message: string } | null =>
  Object.values(back?.answers.at(-1)?.responses ?? {}).some(({ action }) => action === 'decline') ? { code: 'not_answered', message: `A person did not want to answer what the system asked, and it did not do this then. ${message}` } : null
/** Who answers when the system of a tool asks something back before it does the work. Null: nobody, or it cannot ask. A step of the workflow has nobody who could. */
function askedBackTo({ kind, connection, operation, input }: PreparedTool, { agentId }: Pick<ActionRequest, 'agentId'>): 'agent' | 'person' | null {
  if (connection.kind === 'mcp') return 'person'
  if (connection.kind !== 'a2a') return null
  const by = answeredBy({ kind, input, call: operation })
  return by === 'agent' && agentId === null ? 'person' : by === 'nobody' ? null : by
}
const answerOfAgent = ({ question, text }: NonNullable<ActionRequest['answersQuestion']>): AnsweredBack => ({ requests: {}, digests: {}, state: question, responses: { [ANSWER]: { action: 'accept', content: { [ANSWER]: text } } } })

/** So many characters of what another agent said stand in the record. The answer of the read or of the action holds more. */
const LONGEST_SAID = 100_000
function shortened<D extends Json>(text: string | null, data: D): { text: string | null; data: D | null; isCut?: true } {
  const isLong = text !== null && text.length > LONGEST_SAID
  const isLarge = data !== null && JSON.stringify(data).length > LONGEST_SAID
  return { text: isLong ? `${startOf(text, LONGEST_SAID)}…` : text, data: isLarge ? null : data, ...((isLong || isLarge) && { isCut: true as const }) }
}
const askedAbout = ({ scope, requestKey, retries = 0 }: Pick<ActionRequest, 'scope' | 'requestKey' | 'retries'>): AskedAbout => ({ scope, requestKey, retries })

/** An agent or a workflow in the words of people, and where the agent did it: one that works in two places can set the same to two values. */
function sideOf(release: PreparedRelease | null, { package: name, workflow, agent }: Omit<OneOfOurs, 'release'>): Omit<Side, 'runId'> {
  const of = release?.titleOf('workflow', workflow) ?? workflow
  if (agent === null) return { package: name, kind: 'workflow', id: workflow, title: of }
  return { package: name, kind: 'agent', id: agent, title: release?.titleOf('agent', agent) ?? agent, ...(workflow === chatWorkflowId(agent) ? { isTalk: true } : { within: of }) }
}

/** A person who waits for the answer hears it at once, and so do a chat, a try and an agent of another kit. A call of a schedule comes again by itself: hundreds of them would wait for one repair. */
const mayWait = ({ isTry, isTalk, isCall }: Pick<RunFacts, 'isTry' | 'isTalk' | 'isCall'>, accessKey?: string): boolean => !isTry && accessKey === undefined && !isTalk && !isCall
const isOwn = ({ request }: Pick<Passage, 'request'>, { scope, requestKey }: Pick<LedgerAttempt, 'scope' | 'requestKey'>): boolean => scope.runId === request.scope.runId && requestKey === request.requestKey
const doneWith = (output: Json, receipt: string, notes: string[], documents: SourceDocument[] = []): ActionResult => ({ kind: 'done', output, receipt, ...(notes.length > 0 ? { notes } : {}), ...(documents.length > 0 ? { documents } : {}) })
const agentOf = ({ agentId, calledBy, accessKey }: Pick<ActionRequest, 'agentId' | 'calledBy' | 'accessKey'>): Extract<Actor, { kind: 'agent' }> | null =>
  agentId === null ? null : { kind: 'agent', id: agentId, ...(calledBy !== undefined && { calledBy }), ...(accessKey !== undefined && { key: accessKey }) }
/** What the action counts against. A limit for each agent holds for those above it too: with helpers they would have as many as they like. */
const countedFor = (request: AskedAsHelper, { limits }: PreparedAction): Array<{ limit: PreparedLimit; agent: string | null }> => [
  ...limits.map((limit) => ({ limit, agent: null })),
  ...callersOf(request).flatMap((id) => limits.filter(({ limit }) => limit.for === 'agent').map((limit) => ({ limit, agent: `agent:${id}` }))),
]
const noteOf = (attempt: LedgerAttempt): Partial<AttemptNote> => attempt.note as Partial<AttemptNote>

/**
 * The places of each read that whoever acts now has read again later, so that the later read counts for them. For an answer that was held to
 * its pages, only another one that was held to them says more. Without that, a person decides, and the same question asked again takes the
 * place of the first one as a whole, also for a page that it does not find any more.
 */
function pagesReadAgain(reads: ReadonlyArray<DocumentRead & { places: ReadonlySet<string> }>, eyes: Eyes): Map<string, Set<string>> {
  const later = new Later(eyes)
  const id = (kind: 'decided' | 'page' | 'question', what: string) => `${kind} ${what}`
  return new Map(
    reads.toReversed().map((read) => {
      const { observationId, isDecided } = read
      const [places, question] = [[...read.places], id('question', questionOf(read))]
      const isAskedAgain = !isDecided && later.has(read, question)
      const again = places.filter((place) => isAskedAgain || later.has(read, id(isDecided ? 'decided' : 'page', place)))
      later.add(read, [question, ...places.flatMap((place) => [id('page', place), ...(isDecided ? [id('decided', place)] : [])])])
      return [observationId, new Set(again)] as const
    }),
  )
}

/**
 * What is different, for whoever asked: without the values. `searches`: the titles of the reads of documents by their observations. The number
 * of a document says nothing to an agent, and the name of the search tells it what to do again. `open`: the receipts of which everybody may know
 * the record.
 */
function wordsOf(changes: readonly Change[], searches: ReadonlyMap<string, string>, open?: ReadonlySet<string>): string {
  const [gone, other] = [changes.filter(({ isGone }) => isGone), changes.filter(({ isGone }) => !isGone)]
  const nameOf = ({ observationId, record, field }: Change) => {
    if (searches.has(observationId)) return `a document from "${searches.get(observationId)}"`
    if (open && !open.has(observationId)) return 'something that was read with the own access of a person'
    return [record, field ?? (record === null ? 'the whole answer' : null)].filter((part) => part !== null).join(' ')
  }
  const list = (some: readonly Change[]) => {
    const names = [...new Set(some.map(nameOf))]
    return `${names.slice(0, NAMED_CHANGES).join(', ')}${names.length > NAMED_CHANGES ? ` and ${names.length - NAMED_CHANGES} more` : ''}`
  }
  return [
    ...(other.length > 0 ? [`This has changed since it was read: ${list(other)}.`] : []),
    ...(gone.length > 0 ? [`This is not there any more, or cannot be read any more: ${list(gone)}.`] : []),
  ].join(' ')
}

/** A question for records has no input of a model: what somebody has typed stands in its conditions, held against the map. */
const NO_INPUT: PreparedRead['input'] = { type: 'object', properties: {}, required: [] }

/** What the call of a tool itself asks: its connection, and each of the others of a question over several sources. */
const systemsOf = (tool: PreparedTool): PreparedTool['connection'][] => [tool.connection, ...(tool.kind === 'read' ? tool.others : [])]
/** Where a tool goes: its own connections, and the one with which an action is looked at. */
const connectionsOf = (tool: PreparedTool, access?: 'person'): string[] =>
  [...new Set([...systemsOf(tool), ...(tool.kind === 'action' ? [tool.check.read.connection] : [])].filter((one) => access === undefined || one.access === access).map(({ name }) => name))]

/** The connections of the area behind those of a tool, as they were when it was called. */
const accountsOf = (tool: PreparedTool, accounts: Readonly<Record<string, string>>): Map<string, string> => new Map(connectionsOf(tool).map((name) => [name, accounts[name] ?? name]))

const runOf = ({ scope }: Pick<ActionRequest, 'scope'>, run: RunFacts, timeZone: string, person?: RunPerson | null): NonNullable<ExprValues['run']> => ({ id: run.origin?.runId ?? scope.runId, caseId: scope.caseId, startedAt: run.origin?.startedAt ?? run.startedAt, timeZone, ...(person && { person }) })

/** Where nobody is asked: a server of the company that is away is asked again as soon as it is back, and what it says then holds. */
function waitForAway(checks: readonly CheckFinding[]): void {
  const away = checks.filter(({ isAway, isForGood, says }) => isAway && !isForGood && says === 'ask').map(({ check }) => check)
  if (away.length > 0) throw notNow(awayWords(away))
}
const notNow = (why: string): Refused => new RefusedForNow(`${why} Nothing was done now. Try it again later.`)
const cannotUndo = (reason: NoUndo, message: string): Refused => new Refused('cannot_undo', message, { reason })

/** The action that takes this one back. */
function undoOf(first: LedgerAttempt, action: PreparedTool | null): string {
  if (first.undoes !== null) throw cannotUndo('is_undo', 'This took another action back itself. Do that action again instead.')
  if (action?.kind !== 'action' || action.action.undo === null) throw cannotUndo('final', 'This action is final. It cannot be taken back.')
  if (first.state === 'failed' && first.contradiction === null) throw cannotUndo('did_not_happen', 'This action did not happen, so there is nothing to take back.')
  if (first.state !== 'done') throw cannotUndo('unknown', 'Nobody knows yet whether this action happened. Say first what became of it.')
  return action.action.undo
}

const fieldsOf = (value: Json): JsonObject => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})

function undoInput(first: LedgerAttempt, undo: PreparedTool | null): JsonObject {
  if (undo?.kind !== 'action') throw cannotUndo('not_in_release', 'The release does not have the action that takes this one back.')
  const known: JsonObject = { ...first.input, ...fieldsOf(first.output) }
  // the person is looked up, and that is refused in its own words
  const ofPerson = new Set(undo.person?.fields.map(([name]) => name))
  const missing = (undo.input.required ?? []).filter((name) => !Object.hasOwn(known, name) && !ofPerson.has(name))
  if (missing.length > 0) throw cannotUndo('missing_field', `To take it back, "${undo.id}" needs ${missing.map((name) => `"${name}"`).join(' and ')}, and neither the input nor the answer of the action has it.`)
  return givenToUndo(undo.input, known)
}

/**
 * After a restore: whether an action that its check does not show may have been done since the backup, and taken back again. There is a trace of
 * it when the read shows what only the answer of the action gives and its undo needs, such as the number of the refund. That of the time before
 * (`known`) is none, and a value of the input neither: a check that reads the invoice has its number under the same name. Null: it was not done.
 */
function takenBackSince(tool: PreparedAction, release: Pick<PreparedRelease, 'tool'>, { shown, known, input }: { shown: Json; known: Json; input: JsonObject }): { hasTrace: boolean; words: string } | null {
  if (tool.action.undo === null) return null
  const undo = release.tool({ kind: 'action', id: tool.action.undo })
  const { output } = tool.check.read
  const [asked, answered, read] = [tool.input.properties, tool.output?.properties ?? {}, output.type === 'object' ? output.properties : {}]
  const proof = (undo?.input.required ?? []).filter((name) => !Object.hasOwn(asked, name))
  const nobodyCanTell = { hasTrace: false, words: 'This also looks so when it was done since then and somebody took it back.' }
  if (proof.length === 0 || proof.some((name) => !Object.hasOwn(answered, name) || !Object.hasOwn(read, name))) return nobodyCanTell
  const [now, before] = [fieldsOf(shown), fieldsOf(known)]
  if (proof.some((name) => (now[name] ?? '') === '')) return null
  const traces = proof.filter((name) => now[name] !== before[name] && !Object.values(input).some((value) => String(value) === String(now[name])))
  if (traces.length === 0) return nobodyCanTell
  return { hasTrace: true, words: `But it shows ${traces.map((name) => `"${name}"`).join(' and ')}, which comes with the answer of the action. So it may have been done, and taken back since then: if so, it is not to be done.` }
}

const messagesFinding = (rule: MessagesRule, before: MessagesBefore): CheckFinding => ({ check: MESSAGES_CHECK, says: 'ask', reason: messagesWords(rule, before) })
/** Goes out in any case, and is counted for the next. */
const withoutMost = <C extends Pick<Claim, 'messages'>>(claim: C): C => (claim.messages ? { ...claim, messages: { ...claim.messages, most: null } } : claim)

/**
 * The same work once more, after a person has taken it back. Each time has a key of its own: so it is done once, however many ask, and the
 * business system does not take it for the one that is canceled.
 */
const againAfter = (claim: Claim, undo: LedgerAttempt): Claim => ({ ...claim, key: [...claim.key, `again after ${undo.attemptId}`] })
/**
 * What has the key of an undo is not always this undo. Two actions that were done after each other can have one key for what takes them back,
 * such as the number of the invoice. And what was done before an action cannot have taken it back.
 */
const tookBackOther = (attempt: LedgerAttempt, first: LedgerAttempt): boolean => (attempt.undoes === null ? attempt.claimedAt < first.claimedAt : attempt.undoes !== first.attemptId)
const personBehind = (attempt: LedgerAttempt): string | null => {
  const { by } = noteOf(attempt)
  return by?.kind === 'person' ? by.id : null
}

/**
 * What is counted, held and remembered apart from all others. Two models that are compared may each do the same work, and nobody else notices it. And what one state of a package has done in
 * a replay is not done for the next one: whoever has changed the approval wants to see that a person is asked now.
 */
const apartOf = ({ isTry, replays }: Pick<RunFacts, 'isTry' | 'replays'>, { caseId }: RunScope, between = ':'): string[] => (isTry ? [`try${between}${caseId}`] : replays !== undefined ? [`replay${between}${replays}`] : [])

function ownKeyOf({ request, run }: Pick<Passage, 'request' | 'run'>, tool: PreparedAction, values: ExprValues): string[] | string {
  const key = keyOf(tool, values)
  return typeof key === 'string' ? key : [...apartOf(run, request.scope, ' '), ...key]
}

/** What these say of a request, such as whose it is. Null: one of them is empty, or it cannot be told. */
function partsOf(templates: readonly CheckedTemplate[], values: ExprValues): string[] | null {
  const parts: string[] = []
  for (const template of templates) {
    const one = evaluateTemplate(template, values)
    if (!one.ok) return null
    parts.push(keyPart(one.value))
  }
  return isUsableKey(parts) ? parts : null
}

/** The same for people, with the input as they see it: what is empty is left out. */
const partsSaid = (templates: readonly CheckedTemplate[], values: ExprValues): string[] =>
  templates.flatMap((template) => partsOf([template], values) ?? [])

/** The fields that say which work it is, or why they cannot be told. */
function keyOf(tool: PreparedAction, values: ExprValues): string[] | string {
  const key: string[] = []
  for (const template of tool.key) {
    const result = evaluateTemplate(template, values)
    if (!result.ok) return `The key of this action cannot be made: ${result.problem.message}`
    key.push(keyPart(result.value))
  }
  return isUsableKey(key) ? key : 'A field that belongs to the key of this action is empty.'
}
