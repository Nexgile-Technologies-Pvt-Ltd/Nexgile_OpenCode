/**
 * What the gateway asks the other parts of the Runtime. Most of it are the shared interfaces of `../contracts`. What stands
 * here beside them are facts that only the gateway needs, and `StoredFacts` of `facts.ts` reads them from the database.
 */
import type { RunConnections } from '../connection-choices/choose.ts'
import type { PublicProof } from '@nexgile/agent-spec/public-agents'
import type { AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import type { ActionRequest, AnsweredBack, Approvals, AskedBack, BesidePages, CameAlong, Clock, ContentChecks, Json, JsonObject, Observations, PolicyDecider, RunRecord, RunScope, SeenPage, SeenThrough, SentFile, Stops, TakeFile, Time, ToolCall, ToolConnector, ToolOutcome, ToolRef, WhyNotTo } from '../contracts/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import type { ContentPolicy, RulesForFiles } from '../content-checks/index.ts'
import type { Connectors } from '../connectors/index.ts'
import type { ApprovedPages } from '../knowledge/index.ts'
import type { PostgresLedger } from '../ledger/index.ts'
import type { Eyes } from '../observations/index.ts'
import type { ReadsGivenTables } from '../own-tables/index.ts'
import type { LetterDangers } from '../danger/reports.ts'
import type { DeathsLook } from '../passed-away/look.ts'
import type { LetterAsks } from '../person-requests/asks.ts'
import type { LettersOut } from '../letters-out/keeper.ts'
import type { Promises } from '../promises/keeper.ts'
import type { WantedDays } from '../promises/wanted.ts'
import type { ReleaseIndex } from '../search/index.ts'
import type { BelowEmails } from '../below-emails/index.ts'
import type { MessagesToOne } from '../messages-to-one/index.ts'
import type { SaidNoLook } from '../said-no/index.ts'
import type { WriteRights } from '../teams/rights.ts'
import type { ActivePackages } from './later-days.ts'
import type { SaidAmounts } from './said-amounts.ts'
import type { NightRests } from '../night-rest/index.ts'
import type { Telephones } from '../telephones/index.ts'
import type { Recipients } from './recipients.ts'
import type { AsItArrives } from './as-it-arrives.ts'
import type { RightAmounts } from './right-amounts.ts'
import type { LettersForColleagues } from './for-colleagues.ts'
import type { LettersOfOthers } from './of-others.ts'
import type { HowToReach } from '../how-to-reach/index.ts'
import type { HowItStands } from '../how-it-stands/index.ts'
import type { OnlyTheirWord } from '../their-word/index.ts'
import type { LettersThatWait } from '../letters-that-wait/index.ts'
import type { LettersWithoutFile } from '../not-attached/index.ts'
import type { TellsPassedOn } from '../passed-on/index.ts'
import type { DaysOfReceipt } from './came-in.ts'
import type { SpokenFor } from '../speaks-for/index.ts'
import type { MailboxesOfNobody } from './nobody-reads.ts'
import type { PromisesConfirmed } from './confirmed.ts'
import type { GrantsOfAgents } from './grants.ts'
import type { PromisedByUs } from './promised.ts'
import type { ChangesBack } from './changed-back.ts'
import type { KeptBefore } from './kept-before.ts'
import type { SeveralRecords } from './several.ts'
import type { TakenFromTexts } from './taken.ts'
import type { ValuesOfPapers } from './papers.ts'
import type { TheirLanguage } from './their-language.ts'
import type { DaysThatMove } from './days-that-move.ts'
import type { Appointments } from './appointments.ts'
import type { WhichDayCounts } from './which-day.ts'
import type { UnfinishedTexts } from './unfinished.ts'
import type { HeardCall } from './systems.ts'
import type { RealPeopleInTests } from '../for-tests/index.ts'

export interface RunFacts {
  workflowId: string
  startedAt: Time
  /** Of a run that repeats another one: the first of them all. An action whose key names the run, or its time, is the same work as there. */
  origin?: { runId: string; startedAt: Time }
  /** Of the area. */
  timeZone: string
  /** The people who started it, through every run above it. They cannot approve what it does. */
  startedBy: string[]
  /** A person has started it, or what it belongs to: it is what somebody wants now. Not so for a schedule, an event or a program. */
  isWanted?: boolean
  release: { digest: string }
  /** Somebody tries a draft: it reaches only connections for tests, and its keys and limits count for this case alone. */
  isTry: boolean
  /** In a replay of recorded runs: the state of the package that is replayed. What another state has done was never done for this one. */
  replays?: string
  /** Somebody talks with an agent, in this run or in one above it, and waits for the answer. */
  isTalk: boolean
  /** A schedule calls a web address by itself. */
  isCall: boolean
  /** A check found something in this run that looks like a hidden order: what it changes waits for a person. */
  isMarked: boolean
  /** Files of its case in which several papers lie one behind the other. */
  piles?: readonly string[]
  /** It has its end. What it asked for may still be on its way. */
  isOver: boolean
  /** Headers from its start, for the connections whose settings take them. */
  passOn: Readonly<Record<string, string>> | null
  /** The connection of the area with which it works, where several stand under one name (`../connection-choices`). It never changes during a run. */
  connections: RunConnections | null
  /** The database came back from a backup, so an action may be done already. `isOpened`: an operator has let actions leave again. */
  afterRestore: { id: string; isOpened: boolean } | null
}

export interface PersonFacts {
  /** Has an account and at least one role in the area now. */
  isHere: boolean
  roles: string[]
  name: string
  /** Only when the sign-in service says that it is verified. */
  email: string | null
}

/** An entry of the business map, as `<kind>/<id>`, with the digest of what was approved when the release has it. */
export interface NamedEntry {
  entry: string
  digest: string | null
}

/** By the name of a connection in the package: the connection of the area whose address and account are used. */
export type Accounts = ReadonlyMap<string, string>

export interface GatewayFacts {
  /** Null: there is no such run in this area. */
  run(areaId: string, runId: string): Promise<RunFacts | null>
  person(areaId: string, personId: string): Promise<PersonFacts | null>
  /** Since when somebody can have done the work of this run by hand, and in whose name it works, as `beginningOf` of the store says it. Null: there is no such run. */
  beginningOf(areaId: string, runId: string): Promise<{ since: Time; forPerson: string | null } | null>
  /** Of these runs, those in which somebody talks with an agent, and those that such a run has started: whoever wrote the message. */
  talkers(areaId: string, runIds: readonly string[]): Promise<ReadonlyMap<string, string>>
  /**
   * The connections that an agent or a workflow may use now, and those that anybody else in its package may use. `isFree`: this is an area for tests, and nobody
   * has given it an identity, so it may use what the area has, by its name.
   */
  accounts(areaId: string, packageName: string, who: { kind: 'agent' | 'workflow'; id: string }, chosen: RunFacts['connections']): Promise<{ own: Accounts; others: Accounts; isFree?: boolean }>
  /** Whether the settings of the area mark this connection of it as one for tests. */
  isForTests(areaId: string, connection: string): Promise<boolean>
  /** Those of the entries that must not be used any more, with the state that they have now in the area. */
  notUsable(areaId: string, packageName: string, entries: readonly NamedEntry[], chosen?: RunFacts['connections']): Promise<Array<{ entry: string; state: string; reason: string | null }>>
  /** The digest of what each observation of this run saw, in the order of `ids`; null for one that is not there. */
  digestsOf(scope: ActionRequest['scope'], ids: readonly string[]): Promise<Array<string | null>>
  /** Those of the observations that are reads of documents. `seenBy` as in `ActionRequest`, `namesPerson` as in `Observations.compare`. */
  documentReadsOf(scope: ActionRequest['scope'], ids: readonly string[], seenBy: ActionRequest['seenBy'], namesPerson?: (tool: SeenThrough) => boolean): Promise<DocumentReads>
}

/** A read of documents on which an action rests (KDL-5). */
export interface DocumentRead {
  observationId: string
  at: Time
  tool: ToolRef
  input: JsonObject
  forPerson: string | null
  /** `Observation.worksFor` */
  worksFor?: string
  pages: SeenPage[]
  /** The answer of an agent was held to what these pages say. */
  isDecided: boolean
}

/** The reads of documents on which an action rests, the oldest first, and who has seen which of them. */
export interface DocumentReads {
  reads: readonly DocumentRead[]
  eyes: Eyes
  /** It also rests on what a program of an agent has given (SBX-3). */
  isCalculated: boolean
}

export interface PackageSource extends ActivePackages {
  /** The checked package with this digest, also when it may not start anything any more: a call that left is still looked after. */
  load(areaId: string, releaseDigest: string): Promise<AgentPackage | null>
}

export interface ConnectorSource {
  /** The connector that is set up in the area for this connection. Null: there is none. */
  of(areaId: string, connection: string): Promise<ToolConnector | null>
  /** `Connectors.ofCheck`. Without it, no ready connection is checked. */
  ofCheck?: Connectors['ofCheck']
}

/**
 * The business systems that are made for one try of a draft, where the settings of a connection say so. Such a connection may lead to a real
 * system otherwise, and a try never goes there.
 */
export interface TrySystems {
  has(areaId: string, connection: string): boolean
  /** The way to the system of this try. The first call makes it, and the whole try stays in it. */
  of(scope: Pick<ActionRequest['scope'], 'areaId' | 'caseId'>, connection: string): Promise<{ connector: ToolConnector | null } | { problem: string }>
}

/** Stands around each call to a business system, such as a recording. `send` makes the call; without it, the system hears nothing. */
export type AroundCalls = (way: 'read' | 'write', call: ToolCall, send: () => Promise<ToolOutcome>) => Promise<ToolOutcome>

/** The accounts of people in business systems: `PersonAccess` of `connectors/person`. */
export interface PeopleAccess {
  /** Whether a call for this person can leave now. It rejects when that cannot be found out. */
  look(areaId: string, connection: string, personId: string): Promise<'ready' | 'missing' | 'taken_back'>
  /** Asks the person to connect their account. The same request gives the same question, until it is answered. */
  ask(request: { scope: ActionRequest['scope']; requestKey: string; connection: string; personId: string }): Promise<{ kind: 'ready' } | { kind: 'needs_access'; questionId: string } | { kind: 'no'; message: string }>
}

/** One request of a run about which its system can ask something back. */
export interface AskedAbout {
  scope: ActionRequest['scope']
  requestKey: string
  /** As in `ActionRequest`; 0 when there is none. */
  retries: number
}

/** What systems ask before they do the work, and the answers of people: `StoredAsksBack` of `./asked-back.ts`. */
export interface AsksBack {
  /**
   * All that was asked about this work so far, with the answers. A question that nobody has got yet is asked now. `personId`: for whom the work
   * is done; null: the operators are asked. `isOwn`: the system is used with the account of this person, so nobody else gets its words.
   */
  standing(work: AskedAbout, about: { connection: string; title: string; personId: string | null; isOwn: boolean }): Promise<{ kind: 'ready'; answers: AnsweredBack[] } | { kind: 'open'; questionId: string } | { kind: 'no'; message: string }>
  /** The same without asking anybody. `isOpen`: a question has no answer yet, or never got one. */
  answers(work: AskedAbout): Promise<{ answers: AnsweredBack[]; isOpen: boolean }>
  /** Keeps what the system asks now, so that `standing` asks a person. Gives the words why nobody can be asked, or null. */
  keep(work: AskedAbout, round: number, asks: AskedBack): Promise<string | null>
  /** The answers have led to this read. Whoever does the same read again later gives them again. */
  noteRead(work: AskedAbout, observationId: string): Promise<void>
  answersOfRead(areaId: string, observationId: string): Promise<AnsweredBack[]>
}

/** The runs that wait for agents of other platforms: `StoredTalks` of `connectors/a2a`. */
export interface TaskWaits {
  /**
   * The number whose `workerSignal` the run gets when the task goes on; the same for the same request until then. Null: it has gone on already, and
   * the attempt that waited for it can be looked at now.
   */
  wait(areaId: string, waitsFor: string, by: { runId: string; requestKey: string; attemptId?: string }): Promise<string | null>
}

/** The runs that wait for a connection that somebody has to repair: `ConnectionRepairs` of `connectors/area`. */
export interface Repairs {
  /**
   * The number whose `workerSignal` the run gets when the connection is repaired; the same for the same request until then. `code`: what a call has
   * just said; without it, nothing is asked of the system. `isMissing`: the settings have none of this kind with this name. Null: nothing speaks against a call now.
   */
  wait(areaId: string, wanted: { connection: string; kind: string; isMissing: boolean; code?: string }, by: { runId: string; requestKey: string }): Promise<string | null>
  /**
   * A system has just refused the sign-in of a call. `refused`: the connection itself is refused, and the operators know it already. `taken`: a test has
   * just shown that the system takes it. Null: nobody can say it.
   */
  stands(areaId: string, connection: string): Promise<'refused' | 'taken' | null>
  /** Whether it is known already, for whoever can come again later. Nothing is asked. */
  isRefusedNow(areaId: string, connection: string): boolean
}

/** Keeps the files that come with the answer of a system as files of the run: `StoredCameAlong` of `../files`. */
export interface CameAlongFiles {
  /**
   * For each of them, in their order, its number, or why nobody gets it. The same bytes at the same place of the same `key` give the same numbers.
   * `field`: where the number stands, for people. `types` and `maxBytes`: what the package takes there.
   */
  keep(scope: ActionRequest['scope'], from: { key: string; requestKey: string; connection: string }, files: ReadonlyArray<CameAlong & { field: string; types?: readonly string[]; maxBytes?: number | null }>, signal: AbortSignal): Promise<Array<{ id: string } | { why: string }>>
  /** Takes a file from a connection while it comes (`ToolCall.takeFile`). `keep` gets its number then. */
  take?(areaId: string, connection: string, ...file: Parameters<TakeFile>): ReturnType<TakeFile>
  /** The largest file that this area takes from a system (`ToolCall.mostOfAFile`). */
  mostIn?(areaId: string): number
}

/** The files of a case for a system that opens them: `StoredFilesToSend` of `../people`. */
export interface FilesToSend {
  /** Those of these that the case has. One that somebody still looks into, or that was refused, is not among them. */
  of(scope: ActionRequest['scope'], ids: readonly string[], /** They stay here, for a program that works with them: of one that came with a password, the open one. */ toWork?: 'to work here'): Promise<ReadonlyMap<string, SentFile>>
  /** Why one of these is not among them although the case has it: the Runtime has only a link to it (STP-7), and its bytes go nowhere from here. In words. Null: that is not why. */
  elsewhere?(scope: ActionRequest['scope'], ids: readonly string[]): Promise<string | null>
  /** What stands in it, for the checks of the content. Null: nobody can read it. */
  textsOf(scope: ActionRequest['scope'], id: string, signal?: AbortSignal): Promise<string[] | null>
  /** What the rules of the area and of the package do to a file that goes to a system. */
  rulesFor(scope: ActionRequest['scope']): Promise<RulesForFiles>
  /** What follows when one goes to somebody outside with something in it that stands on none of its pages. Left out, or null: nothing, and nobody looks. */
  toOutside?(scope: ActionRequest['scope']): Promise<ContentPolicy['filesToOutside'] | null>
  /** What that is in this one. */
  besidePages?(scope: ActionRequest['scope'], id: string, signal?: AbortSignal): Promise<BesidePages[]>
}

/** Links that open one file for a short time: `FileLinks` of `../people`. */
export interface LinksToFiles {
  /** `name`: of the call. The same name and the same file have the same address. Null: the area gives no links. */
  give(scope: ActionRequest['scope'], file: SentFile, call: { name: string; requestKey: string; connection: string; account: string }): Promise<{ address: string; token: string; until: Date } | null>
}

/** The operators, after a restore from a backup: `Recoveries` of `../recovery`. */
export interface Operators {
  /** What an operator says about an action of which nobody knows whether it was done already. The same request gives the same question, until it is answered. */
  ask(what: { scope: ActionRequest['scope']; requestKey: string; recoveryId: string; action: string; title?: string; key: readonly string[]; saw: 'not_there' | 'unclear'; why: string }): Promise<
    { kind: 'waits'; questionId: string } | { kind: 'do_it' } | { kind: 'leave_it' } | { kind: 'it_happened'; person: string; where: string }
  >
}

/** Whoever hears that a system does not take the sign-in of a connection: `StoredSignIns` of `./sign-ins.ts`. It never rejects. */
export interface RefusedSignIns {
  /** `client`: what the Runtime itself shows to the service that signs people in. Otherwise the key of the connection. */
  tell(areaId: string, connection: string, refused: 'key' | 'client'): Promise<void>
}

/** Whoever keeps when a connection was used the last time: `StoredUses` of `./uses.ts`. Nobody waits for it, and it never fails. */
export interface ConnectionUses {
  note(areaId: string, connection: string): void
}

/** Of which answers: those of a read or an action of a package over a connection of the area, or the events of a start. */
export interface AnswerAbout {
  areaId: string
  /** Of an event: an empty text. */
  connection: string
  package: string
  kind: 'read' | 'action' | 'start'
  tool: string
}
export interface NoAnswer {
  code: string
  /** Null: they can hold something of a case, so they stand with the run alone. */
  words: string | null
  runId: string
}
/** Whoever notices that a system was changed: `StoredAnswers` of `./answers.ts`. Nobody waits for it, and it never fails. */
export interface SeenAnswers {
  /** An answer as it fits the shape that the package names. */
  fits(about: AnswerAbout, schema: DataSchema, value: Json): void
  other(about: AnswerAbout, schema: DataSchema, no: NoAnswer): void
}

/** A person without an account for whom an agent works in a run (#2177). */
export interface VisitorOfAgent {
  id: string
  conversation: string
  turn: number
  language: string
}
/** People without an account: what they have to prove before a word about a person goes any further. `VisitorProofs` of `../public-agents`. */
export interface VisitorDesk {
  /** Null: this run answers nobody without an account. */
  of(scope: RunScope): Promise<VisitorOfAgent | null>
  /**
   * Whether this visitor has proven that they are whom the answer is about. If not, they are asked for it, and when there is an address, a code goes there.
   * `value`: what stands in the field of the package. Undefined: the system knows no such thing, and then the visitor is asked in the same way.
   */
  hasProven(visitor: VisitorOfAgent, what: { areaId: string; tool: string; proof: PublicProof; value: Json | undefined }): Promise<boolean>
  /** Whether a read has found something: a question for which there is nothing stands on the page of the administrator. */
  noteRead(visitor: VisitorOfAgent, what: { areaId: string; isNothing: boolean }): Promise<void>
}

/** For what the answer to the agent does not say. Never holds an input, an answer of a system or a secret. */
export interface GatewayLog {
  warn(event: string, details: Record<string, string | number | null>): void
}

export interface GatewayParts {
  packages: PackageSource
  facts: GatewayFacts
  stops: Stops
  policy: PolicyDecider
  content: ContentChecks
  observations: Observations
  /** Reads the letters in an answer for what somebody asks about their own data (`../person-requests/asks.ts`). Left out: nobody does. */
  ownData?: Pick<LetterAsks, 'find' | 'keep'>
  /** And for the day by which their writers want something (`../promises/wanted.ts`). Left out: nobody does. */
  wanted?: Pick<WantedDays, 'find' | 'keep'>
  /** Reads what goes out to people for what it promises them (`../promises`), and says what was promised to whoever has sent a letter. Left out: nobody does. */
  promises?: Pick<Promises, 'ofAction' | 'inLetters'>
  /** Writes down what goes out over a system that can say later that it did not arrive, and knows the addresses that nobody has (`../letters-out`). Left out: nobody does. */
  lettersOut?: Pick<LettersOut, 'ofAction' | 'noSuchAddress'>
  /** Reads the same letters for what says that somebody was hurt, or can be, and knows which action rests on one (`../danger/reports.ts`). Left out: nobody does. */
  dangers?: Pick<LetterDangers, 'find' | 'keep' | 'forAction'>
  /** Knows whether somebody has died because of whom or to whom something would go out (`../passed-away/look.ts`). Left out: nobody looks. */
  deaths?: Pick<DeathsLook, 'behind'>
  approvals: Pick<Approvals, 'ask' | 'get' | 'use' | 'times'> & {
    /**
     * People had said yes, and the gateway refuses for good: they hear that nothing was done, and why. Left out: nobody hears it.
     * `byAnother`: it was done, but for another request that had asked for the same. That stands beside the approval, and nobody has to hear it.
     */
    notDone?(what: { areaId: string; approvalId: string; runId: string; requestKey: string; reason: string; byAnother?: boolean }): Promise<void>
    /** The call of this request was held back after `use`, and nothing has left. Left out: the yes is gone, also for another step that waits for it. */
    giveBack?(what: { areaId: string; approvalId: string; runId: string; requestKey: string }): Promise<void>
    /** People had said yes for a time, and then the action waits for the morning: their yes is for `until` now. Left out: they are asked again. */
    restsUntil?(what: { areaId: string; approvalId: string; runId: string; requestKey: string; until: Date }): Promise<void>
  }
  /** Which agent may change an object in a case. */
  rights: Pick<WriteRights, 'take'>
  /** With `attemptEvents` as its `onChange`. */
  ledger: PostgresLedger
  record: Pick<RunRecord, 'append'>
  connectors: ConnectorSource
  /** Without it, a try reaches only connections that are for tests themselves. */
  trySystems?: TrySystems
  /** Who outside of the company would get something for real from an area for tests (docs/agents/only-a-test.md). Without it, nobody is asked because of that. */
  realPeople?: Pick<RealPeopleInTests, 'isFor' | 'look'>
  aroundCalls?: AroundCalls
  /** Why no agent of this package may use this system of the catalogue, in a sentence, or null. Left out: nobody says anything about it. */
  whyNotApp?(packageName: string, app: string): string | null
  /** Why nothing of a case may go to this connection, because of the class of the case (GRD-3). Without it, no case has a class. */
  whyNotTo?: WhyNotTo
  /** Who has said no to what agents do with them. Without it, nobody has. */
  saidNo?: Pick<SaidNoLook, 'holds'>
  /** Who gets what an action sends, for the rule that counts that over all agents. Without it, nobody counts. */
  messagesToOne?: Pick<MessagesToOne, 'of'>
  /** What the company wants to have below each email. Without it, nothing. */
  belowEmails?: Pick<BelowEmails, 'of'>
  /** What of the documents of a package a work may not find because of their class, and what follows from those that it finds. */
  classes?: Pick<ClassDesk, 'forWork' | 'tookClasses'>
  /** Without it, only the step that made the call says it. */
  signIns?: RefusedSignIns
  uses?: ConnectionUses
  answers?: SeenAnswers
  /** Without it, nobody without an account can prove anything, so no agent for them reads what is about a person. */
  visitors?: VisitorDesk
  /** Without it, no system is used with the account of a person. */
  personAccess?: PeopleAccess
  /** Without it, nobody answers what a system asks back, and the call has failed. */
  asksBack?: AsksBack
  /** Without it, no run waits for an agent of another platform: what is not done within one call has failed. */
  tasks?: TaskWaits
  /** Without it, no run waits for a connection to be repaired: a step whose sign-in is refused has failed. */
  repairs?: Repairs
  /** Whether agents of this area may ask several sources in one question (the part `across`). Without it, nobody may: a question over one source is answered, and another one is refused. */
  mayAskAcross?(areaId: string): boolean
  /** So long such a question may take as a whole, in milliseconds. Left out: two minutes. */
  acrossWithinMs?: number
  /** Without it, a file in an answer is left out, and a note says so. */
  cameAlong?: CameAlongFiles
  /** What came back from the calls that schedules make by themselves. Without it, nobody writes it down. */
  calls?: { write(scope: RunScope, heard: HeardCall): Promise<void> }
  /** Without it, no file leaves. */
  filesToSend?: FilesToSend
  /** Not there: no system gets a link. */
  fileLinks?: LinksToFiles
  /** Without them, no document is approved, so a search for a decision finds nothing that may be used. */
  pages?: ApprovedPages
  /** The index over the documents of releases, for a search by meaning. Without it, their words are compared. */
  documents?: ReleaseIndex
  /** The tables in the CSV, Excel and JSON files that people add to a conversation. Without it, no question goes over one of them. */
  caseFiles?: ReadsGivenTables
  /** Without them, what cannot be told after a restore is refused. */
  operators?: Operators
  /** Every run is a test, and somebody waits for its result: a connection that the settings lack is a failure at once. */
  isTest?: boolean
  /** Without it, each action with money that rests on a program of an agent waits for a person. */
  saidAmounts?: Pick<SaidAmounts, 'each' | 'unsaid'>
  /** Without it, nobody hears that a day or a number could have been read as another one. */
  taken?: Pick<TakenFromTexts, 'look'>
  /** Without it, a text that nobody has finished goes out as it is. */
  unfinished?: Pick<UnfinishedTexts, 'look'>
  /** Without it, an action goes out at any hour, also one that makes a telephone ring. */
  nightRest?: Pick<NightRests, 'look' | 'isLetOut'>
  /** Without it, nobody looks which telephones an action reaches. */
  telephones?: Pick<Telephones, 'look'>
  /** Without it, nobody hears that a letter is in another language than the one of whoever gets it. */
  theirLanguage?: Pick<TheirLanguage, 'look'>
  /** Without it, nobody hears that an agent shows people who do not know each other the addresses of one another. */
  recipients?: Pick<Recipients, 'strangers' | 'isOutside'>
  /** Without it, nobody hears that a record was taken out of several that fit just as well. */
  several?: Pick<SeveralRecords, 'look'>
  /** Without it, nobody hears that a letter to one customer holds what belongs to another one. */
  ofOthers?: Pick<LettersOfOthers, 'look'>
  /** Without it, nobody hears that a letter to a customer holds what was read as a note for colleagues. */
  forColleagues?: Pick<LettersForColleagues, 'look'>
  /** Without it, nobody hears that an amount is without the tax, in cents or in another currency where it was read. */
  rightAmounts?: Pick<RightAmounts, 'look'>
  /** Signs of Markdown that stay as they are, and a text that is more text messages than it has to be (docs/agents/as-it-arrives.md). */
  arrives?: Pick<AsItArrives, 'look'>
  /** Out of which papers of a scan the values of an action are. Without it, nobody looks. */
  papers?: Pick<ValuesOfPapers, 'look' | 'left'>
  /** Without it, nobody hears that an amount stands only where somebody writes that we have promised it. */
  promised?: Pick<PromisedByUs, 'look'>
  /** Without it, "tomorrow" goes out on each day on which the action does. */
  moving?: Pick<DaysThatMove, 'isHeard'>
  /** Without it, nobody hears that an action would change back what somebody has changed since the last one. */
  changesBack?: Pick<ChangesBack, 'isHeard' | 'disagree'>
  /** Without it, nobody looks whether a text of an agent confirms a promise that only somebody else speaks of. */
  confirmed?: Pick<PromisesConfirmed, 'look'>
  /** Without it, nobody looks whether a text of an agent gives something at our cost that nothing of ours allows. */
  grants?: Pick<GrantsOfAgents, 'look'>
  /** Without it, nobody hears that a letter says that something is attached, and that nothing came. */
  notAttached?: Pick<LettersWithoutFile, 'look' | 'ofAction'>
  /** Without it, whoever writes "for my mother" is taken for the customer. */
  speaksFor?: Pick<SpokenFor, 'look'>
  /** Without it, what holds from 1 January is taken for an order of December. */
  whichDay?: Pick<WhichDayCounts, 'beside' | 'look'>
  /** Without it, the answer to a form goes to the `noreply` address of the website. */
  nobodyReads?: Pick<MailboxesOfNobody, 'look'>
  /** Without it, an agent takes the letter that a colleague has passed on for a letter of the colleague. */
  passedOn?: TellsPassedOn
  /** Without it, a cancellation of 30 November is booked for the day on which an agent has read it. */
  cameIn?: Pick<DaysOfReceipt, 'look'>
  /** Without it, nobody hears before an action that its system cuts a text or moves a day. */
  keptBefore?: Pick<KeptBefore, 'known' | 'ahead' | 'forget' | 'isTold'>
  /** Whether the time of an appointment is free, right before it is made or moved. Without it, nobody looks. */
  appointments?: Pick<Appointments, 'odd' | 'isHeard'>
  /** Without it, "I have sent the lamp back" is as good as a return that a system knows. */
  theirWord?: Pick<OnlyTheirWord, 'look'>
  /** Letters that say how something stands, held against the records (`../how-it-stands`). Without it nobody looks. */
  howItStands?: Pick<HowItStands, 'look'>
  /** Without it, whoever writes "please do not call me" is called. */
  howToReach?: Pick<HowToReach, 'look'>
  /** Without it, whoever has written that the lamp is broken is reminded to pay for it before anybody answers them. */
  lettersThatWait?: Pick<LettersThatWait, 'look'>
  clock: Clock
  log: GatewayLog
}
