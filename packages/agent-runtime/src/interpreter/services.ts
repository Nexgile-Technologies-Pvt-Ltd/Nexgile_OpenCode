/** What the interpreter needs from the other parts of the Runtime, and how a run is started. */
import type { Telephones } from '../telephones/index.ts'
import type { LettersInFiles } from '../letter-files/index.ts'
import type { KeptValues } from '../kept-values/index.ts'
import type { RunPerson, StepResult } from '@nexgile/agent-spec/expr'
import type { Danger } from '@nexgile/agent-spec/danger'
import type { Agent, AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import type { TellsPassedOn } from '../passed-on/index.ts'
import type { AgentRequestInput, AgentStepRequest, AgentStepServices, BudgetLimits, Budgets, CallRoom, CallsAtWork, CaseFiles, CasePictures, ConfirmedPromises, FindsGrants, FindsNotAttached, HoldsTheirWord, HoldsHowItStands, PapersOfValues, RulesInUse, SharedBudget, TopicsByMeaning } from '../agent-step/index.ts'
import type { AgentMemory } from '../agent-memory/index.ts'
import type { Calculations } from '../calculations/index.ts'
import type { PictureModels } from '../pictures/index.ts'
import type { ProtectedFiles, ProtectKeys } from '../protect/index.ts'
import type { SameLetter } from '../came-again/before.ts'
import type { Promises } from '../promises/keeper.ts'
import type { WrittenFiles } from '../written-files/index.ts'
import type { SourceAnswers } from '../knowledge/index.ts'
import type { CodeDesk } from '../code/index.ts'
import type { HarmDesk } from '../content-checks/harm/desk.ts'
import type { ContentNote } from '../content-checks/note.ts'
import type { CameAlongFiles, FilesToSend } from '../gateway/parts.ts'
import type { BaseDesk } from '../knowledge-bases/from-runs.ts'
import type {
  ActionGateway, Approvals, CameAlong, Clock, ContentChecks, DurableEngine, Json, JsonObject, ModelClient, ModelRequest, Problem, Questions, RunEvent, RunRecord, RunScope, SeenBy, Stops, Time,
} from '../contracts/index.ts'
import type { LetterAsk, OtherUse } from '../store/index.ts'
import type { WriteRights } from '../teams/rights.ts'
import type { PlanTalk } from '../plans/talk.ts'
import type { ComputersOfRun } from './computers.ts'
import type { WorkbenchesOfRun } from './workbenches.ts'
import type { DeedsDone } from '../deeds/index.ts'
import type { ChatTurns } from './chat-turn.ts'

export type StartedBy = Extract<RunEvent, { type: 'run.started' }>['startedBy']

/** A budget of a workflow under which a run works: the run that holds it, the workflow that names it, and its key there. */
export interface HeldBudget {
  runId: string
  workflow: string
  key: string
}

/** The input of the program: everything about a run that its release does not say. */
export interface RunStart {
  scope: RunScope
  /** The id of the workflow in the release. */
  workflow: string
  startedBy: StartedBy
  /** The person in whose name and with whose rights the actions happen; null: the agents act as themselves. */
  forPerson: string | null
  /** As the content checks gave it back, and in the shape that the workflow asks for. */
  input: JsonObject
  /** What the content checks found in the input, or null. */
  content: ContentNote | null
  /** When the case was taken. The deadline of the workflow counts from here, and `today()` is this day. */
  startedAt: Time
  /** When that happened which began the work, such as the mail of a customer that was fetched days later (`NewStart.happenedAt`). Left out: nobody knows it. */
  happenedAt?: Time
  /** The email that began the work is written to somebody else, and our mailbox stands only in its copy (`NewRun.mailInCopy`). Left out: nobody says so. */
  mailInCopy?: true
  /** The letter with which it began had come before (`NewStart.letterBefore`): the run that began with it then, and when it was written. Left out: it had not, or nobody knows it. */
  letterBefore?: { runId: string; at: Time }
  /** Of a run that repeats another one: when it began itself. Its deadline counts from here, and `startedAt` is still the time of the first run. */
  begunAt?: Time
  /** The run that this one repeats (`../repeats`). Left out: it repeats none. */
  repeats?: Repeats
  /** 1; one more for a run that a step of another run started. */
  level: number
  /** The run whose step started this one, or null. It hears how this one ended, by the signal `runSignal(runId)`. */
  parentRunId: string | null
  /** What the runs above this one have read and this one rests on. Missing: nothing. */
  rests?: RestsAbove
  /** The budgets of the runs above this one. Its agents take from them too. Those that another package has say themselves what they hold. */
  budgets?: ReadonlyArray<HeldBudget | SharedBudget>
  /** The releases of other packages that were chosen when the run above all others began, for it and all below it. Left out: nothing in it uses another package. */
  uses?: readonly OtherUse[]
  /** Headers from the start of the run above all others, which its calls bring to the systems that take them (`NewRun.passOn`). Left out: none. */
  passOn?: Readonly<Record<string, string>>
  /** The choice with which it works, for each connection as its package calls it: `{ supplier: 'south' }`. For the record: what the run uses stands in its row (`NewRun.connections`). Left out: there was nothing to choose. */
  connections?: Readonly<Record<string, string>>
  /** Somebody tries a draft (`../tries`). Left out: it is no try. */
  trial?: Trial
  /**
   * While a model is away, the agents of this run wait for it until the deadline, because nobody has an answer to a failure. Left out: a person
   * watches (a test, a try), a step with an `on_failure` started the run, or it began before this was there.
   */
  waitsForModels?: true
}

/** A release of another package that a run uses. */
export interface OtherRelease {
  id: string
  digest: string
  package: string
  version: string
}

/** Chooses the releases of other packages for a run, when it begins (`../others`). */
export interface OthersOfRun {
  /** Null: nothing in this run uses another package. `problem`: the run cannot begin. Rejects with `CannotRun` when its own release cannot be read. */
  choose(start: RunStart): Promise<{ uses: OtherUse[]; problem: { message: string } | null } | null>
}

/** What a run repeats, and from where. */
export interface Repeats {
  /** The run before. For one that a step has started: what the same step had started before. */
  runId: string
  /** The first run of them all. `run.id` is this one, so an action whose key names the run counts as the same work. */
  origin: string
  /** The run whose record says who wanted it, and with which values: this one, or the one above all others. */
  askedIn: string
  /**
   * The keys of the step with which it begins, and of that in the run which this step has started: `["pay/2", "check"]`. What was done before it
   * is taken over. Left out: it begins at the beginning.
   */
  from?: readonly string[]
}

/** A step that the run before has done, as the record of this one says it too. */
export interface TakenStep {
  key: string
  id: string
  kind: string
  result: 'done' | 'failed' | 'skipped'
  output: Json
  problem: Problem | null
  /** What it rests on, all of it seen by the run before or by one that belongs to it. */
  observationIds: string[]
}

/** What only a run needs that repeats another one. */
export interface RepeatSupport {
  /**
   * What the run before has done and this one takes over, with the values that the step `from` gets in place of what its file says. Rejects with
   * `StepProblem` when it is gone, or when the release says something else about it.
   */
  takenBy(start: RunStart): Promise<{ steps: TakenStep[]; input: JsonObject | null }>
  /** What the run before has found of the values that a workflow keeps, when it began. Null: it has taken none. */
  keptBefore(start: RunStart): Promise<{ names: string[]; found: string[]; values: JsonObject } | null>
}

/**
 * Answers that stand in a try in place of a step or a system (FLW-10). By the place of the step in its run, such as `check/2`, or `pay>check` for one
 * in the run that the step `pay` starts; and by the read of the package.
 */
export interface Pins {
  steps: Readonly<Record<string, Json>>
  reads: Readonly<Record<string, Json>>
}

/** What whoever tries a draft wants to be otherwise. The runs that it starts have it too, without `from`, and with the pins of their own steps. */
export interface Trial {
  /** The role of the model that every agent gets in place of its own. */
  model?: string
  /** Begins in the middle: what an earlier try did before `step` is taken over from it. */
  from?: {
    runId: string
    /** The id of a step of the workflow that stands in no other step. */
    step: string
    /** What this step gets in place of what its file says. */
    input?: JsonObject
  }
  pins?: Pins
}

/** The name of the signal that tells a run how the run that one of its steps started has ended. */
export const runSignal = (runId: string): string => `run:${runId}`
/** The name of the signal that brings an event from outside to the step of a run that waits for it. */
export const eventSignal = (step: string): string => `event:${step}`
/** The name of the signal with which somebody who tries a draft ends the wait of a step. */
export const goOnSignal = (step: string): string => `go-on:${step}`

/** The releases that are installed here (RTM-6). */
export interface Releases {
  /**
   * The package of a release. Its content never changes, so a run asks for it after every restart. It rejects only with `CannotRun`, when
   * there is no such release or its signature is wrong: while the database or the store is away, it waits.
   */
  open(areaId: string, releaseDigest: string): Promise<AgentPackage>
}

/** Makes the request of an agent step from the agent's file (RTM-4). The same input always gives the same request. */
export interface AgentRequests {
  requestFor(input: AgentRequestInput): AgentStepRequest
  /** What a budget holds in the money of the models. The same budget always gives the same. */
  budgetOf(budget: Agent['budget']): BudgetLimits
}

export interface FunctionCall {
  scope: RunScope
  requestKey: string
  /** `DurableContext.retries`: whoever lets the step go again wants a new answer, and not the last one once more. */
  retries: number
  /** It was held back by a stop before, and the run comes back from there. */
  afterStop: boolean
  /** Whose access is used: the name of the package, and the workflow in it. */
  package: string
  workflow: string
  /** Of the package, and of the kind `worker`. */
  connection: string
  function: string
  version: string
  /** With the true values. */
  input: JsonObject
  /** What the step needs of the answer. A worker whose function says that it gives something else does not get the call. */
  output: DataSchema
  /** From the moment when the function begins. How long it waits for a worker, only the time of the run limits. */
  timeoutMs: number
}

export type FunctionResult =
  /** `files`: those that the function has made. In the output stands `placeOfFile(n)` for each, until the step has kept it. */
  | { kind: 'done'; output: Json; files?: CameAlong[] }
  | { kind: 'failed'; code: string; message: string; /** Another attempt may go better. */ again: boolean }
  /** The run hears `workerSignal(waitId)`, and then asks the same again. */
  | { kind: 'waiting'; waitId: string }
  /** A person holds the system back. The run hears of its end like of every stop (`untilContinued`), and then asks the same again. */
  | { kind: 'stopped'; stopId: string }

/** Functions of the customer that only read or calculate (ADK-4). One that changes something is an action, behind the gateway. */
export interface Functions {
  /**
   * The same request is the same call, also after a restart, until it has failed: then it is a new one. Rejects when `signal` is aborted, and
   * the call goes on, or when the database cannot be asked.
   */
  call(call: FunctionCall, signal: AbortSignal): Promise<FunctionResult>
}

/** The hash keys of an area (docs/agents/reshape-data.md): with one, a step `data` signs a text, or makes a number for a person that nobody can guess. */
export interface HashKeys {
  /**
   * The bytes of the key with this name. Null: the area has none. Rejects with `StepProblem` when it cannot be used, and with `NotNow` while it
   * cannot be read. A run of a draft does not ask: it gets a made-up one.
   */
  read(areaId: string, name: string): Promise<Uint8Array | null>
}

/** Observations of other runs: a run that another one starts rests on what that one has read. */
export interface RestsAbove {
  /** What its input rests on. */
  input: string[]
  /** What the conditions rest on for which it was started at all. */
  because: string[]
  /** Who has seen which of them, as in `ActionRequest`. */
  seenBy?: SeenBy
  /** The fields of its input in which a model has written more than a line. Left out: none. */
  words?: string[]
}

/** How a run ended, for the run that started it. */
export type RunResult = { result: 'done' | 'failed' | 'canceled' | 'overdue'; output: Json; problem: Problem | null }

/** Runs that a step of another run starts. */
/** The budget of the package that is called has nothing left for now. Whoever calls waits, and asks again. */
export class NoRoomNow extends Error {
  override readonly name = 'NoRoomNow'
  /** `until`: its next window begins then. `isHeld`: runs at work hold the rest, so there may be something free long before. */
  constructor(message: string, readonly more: { until: Date; isHeld: boolean }) {
    super(message)
  }
}

export interface InnerRuns {
  /**
   * Starts a run in the case of its parent, with the release of its parent or with `other`. The same parent and `key` give the same run, however it
   * stands. When it ends, the parent gets the signal `runSignal(runId)`. Rejects with `NoRoomNow` when a budget of the other package makes it wait:
   * nothing has begun then, and the same call asks again.
   */
  start(input: {
    parent: RunStart; key: string; workflow: string; input: JsonObject; rests: RestsAbove; /** What it is about, for lists and searches. */ subject: string | null
    /** The release of another package. Its limits are its own, so what the parent hands down has to say itself what it holds. */
    other?: OtherRelease & { /** The package of the parent. */ calledBy: string }
    /** The choices that the step names, for connections of the package of the new run (`../connection-choices`). Rejects with `StepProblem` when one of them cannot be. */
    connections?: Readonly<Record<string, string>>
    /** The agents that ask, the nearest first, when an agent wants the run and not a step. A stop of one of them holds the run too. */
    askedBy?: readonly string[]
    /** What the rules of that package found in the input. */
    content?: ContentNote | null
  }): Promise<string>
  /** How it ended, and the observations that its output rests on: its own, and those of the runs that belong together with it. Null: it is open. */
  resultOf(areaId: string, runId: string): Promise<(RunResult & { observationIds: string[] }) | null>
  /** Cancels all open runs that this run started, and what they started. */
  cancelAll(areaId: string, parentRunId: string, reason: string): Promise<void>
}

/** Runs that wait for an event from outside. */
export interface EventWaits {
  /** From now on, the event with this key goes to the run as the signal `eventSignal(step)`, looked at by `lookAtEvent`. The same step twice is once. */
  expect(wait: { scope: RunScope; step: string; event: string; key: string; /** The key holds a value that the area hides, so nobody may read it where it is kept. */ isHidden: boolean; /** What the step takes from the event. */ takes: DataSchema; until: Date }): Promise<void>
  /** The step waits no longer. */
  forget(wait: { scope: RunScope; step: string }): Promise<void>
}

/** A step that an earlier try has done, as those after it see it. */
export interface DoneBefore {
  id: string
  end: 'finished' | 'skipped'
  result: StepResult
}

/** What only a run of a draft needs. */
export interface TrySupport {
  /** Whether the settings mark this connection for tests: a function of a worker is not called through the gateway, which asks for the others. */
  isForTests(areaId: string, connection: string): Promise<boolean>
  /**
   * What the try `runId` did of these steps, for the try `scope`: the values that the area hides have the signs of this one. A step is left
   * out when it did not come to its end, or when the draft says something else about it now. What was done in a loop is left out too, but for an
   * `end` that was reached there. Rejects with `StepProblem` when its data is gone.
   */
  stepsOf(scope: RunScope, runId: string, ids: readonly string[]): Promise<DoneBefore[]>
  /** The try `scope` keeps what these steps of the try `runId` had kept, and what the workflows that they started had. */
  takeKept(scope: RunScope, runId: string, ids: readonly string[]): Promise<void>
  /** Of a chat with an agent of a draft: keeps what its model gets now, until the next call of this answer. */
  keepTold(scope: RunScope, given: { request: ModelRequest; call: number }): Promise<void>
}

/** Which step of a run something is about. */
export interface StepName {
  /** The id, with the places in the loops around it: `book/3/2`. */
  key: string
  id: string
  kind: string
  /** `DurableContext.retries`: after a person let a step go again, the run tells of it and of what comes after it a second time. */
  retries: number
}

export interface StepEnding extends StepName {
  result: 'done' | 'failed' | 'skipped' | 'canceled'
  output: Json
  problem: Problem | null
  observationIds: string[]
}

export interface RunEnding {
  result: 'done' | 'failed' | 'overdue'
  output: Json
  problem: Problem | null
  /** What the output rests on, or the failure. */
  observationIds: string[]
  retries: number
}

/**
 * Writes down how a run goes: the event for the record, and in the same transaction the rows that a page reads. Each call can come twice,
 * and the second one changes nothing. When something cannot be written, it rejects, and the run does not go on.
 */
export interface Journal {
  /** Gives the releases that stand for this run: when it began before a stop of the program, they were chosen then. */
  runBegins(start: RunStart): Promise<RunStart['uses']>
  /** A person let the step on which the run had failed go again. */
  runGoesOn(scope: RunScope, retries: number): Promise<void>
  /** Gives how the run has ended: another end may have been first, such as a cancel. */
  runEnds(scope: RunScope, ending: RunEnding): Promise<RunResult>
  /**
   * Ends an open run that was canceled, with every step of it that is open, and with the calls of models that were broken off. It waits a moment for
   * the program at `atWork` to say what such a call has used. False: the run had ended before.
   */
  runIsCanceled(areaId: string, runId: string, problem: Problem, atWork?: () => Promise<string | null>): Promise<boolean>
  stepBegins(scope: RunScope, step: StepName & { input: Json }): Promise<void>
  /** The step waits for a person, an event, a time or another run. `until`: that time, for a page. `because`: the code of the outcome after which the call is made again then. */
  stepWaits(scope: RunScope, step: StepName, until?: Date, because?: string): Promise<void>
  /** The step works again after it has waited for a person in its middle. */
  stepWorks(scope: RunScope, step: StepName): Promise<void>
  /** Gives what is kept: when the step was done before a stop and once more after it, the first end counts. */
  stepEnds(scope: RunScope, ending: StepEnding): Promise<Pick<StepEnding, 'output' | 'observationIds'>>
  /** The run has these from the one that it repeats (`from`): their rows, all with their end, and one event for all of them. */
  takesOver(scope: RunScope, from: string, steps: readonly TakenStep[]): Promise<void>
  /** Says in the record of a try which answers are pinned, before its first step. */
  hasPins(scope: RunScope, pins: { steps: string[]; reads: string[] }): Promise<void>
}

export interface InterpreterServices {
  releases: Releases
  agents: AgentRequests
  models: ModelClient
  gateway: ActionGateway
  /** Whether a rule of the business map may decide now, in a step of its own and as a tool of an agent. */
  rules: RulesInUse
  functions: Functions
  /** The sealed boxes, for the scripts of a package. Left out: there are none here, and a script is refused. */
  code?: CodeDesk
  /** For agents that work on a computer of their own. Left out: a step `computer` fails here. */
  computers?: ComputersOfRun
  /** For agents that work on a computer with a shell. Left out: a step `workbench`, and each step of an agent that has a workbench, fails here. */
  workbenches?: WorkbenchesOfRun
  /** For agents that calculate with code. Left out: no program of an agent runs, and the agent goes on without. */
  calculations?: Calculations
  /** Left out: no area has one. */
  hashKeys?: HashKeys
  questions: Questions
  approvals: Pick<Approvals, 'withdraw'>
  content: ContentChecks
  /** Keeps the files that a function of the customer has made. Left out: nobody keeps them. */
  cameAlong?: CameAlongFiles
  /** Whom to ask and what to say when a text can hurt people. Left out: the words and the role that hold until an area names others. */
  harm?: HarmDesk
  stops: Stops
  /** The right to change an object, which one agent hands over to its helper. */
  rights: Pick<WriteRights, 'give' | 'takeBack'>
  budgets: Budgets
  /** The budgets of the area that are asked before each call of a model. Left out: none is. */
  room?: CallRoom
  /** Keeps each call of a model while it is on its way, for the record of a run that is canceled in its middle. Left out: nobody does. */
  callsAtWork?: CallsAtWork
  /** What people have said about approved sources that disagree. */
  sources: SourceAnswers
  /** Says to which topics a text belongs in an area that has no model `judge` (GRD-5). Without it, nobody does. */
  topicsByMeaning?: TopicsByMeaning
  /** What agents remember from one case for the next one. */
  memory: AgentMemory
  /** What workflows keep from one run for the next one. */
  kept: KeptValues
  /** What steps put into the knowledge bases of the area. Left out: a step `keep-in-knowledge` fails here. */
  bases?: BaseDesk
  /** The files of a case with their bytes, for whoever takes them out of it. Left out: no step puts a file into a knowledge base. */
  filesToSend?: FilesToSend
  /** Looks for what people of the company have to know in the letters that came as files, when an agent reads them (`../letter-files`). Left out: nobody looks. */
  letters?: Pick<LettersInFiles, 'look'>
  /** Out of which papers of a scan the values of an agent's answer are. Left out: nobody looks. */
  papers?: PapersOfValues
  /** Whether an agent's answer confirms a promise that only somebody else speaks of. Left out: nobody looks. */
  confirmed?: ConfirmedPromises
  /** Whether an agent's answer gives something at our cost that nothing of ours allows. Left out: nobody looks. */
  grants?: FindsGrants
  theirWord?: HoldsTheirWord
  /** The same of sentences about how an order, an invoice or an application stands (docs/agents/how-it-stands.md). */
  howItStands?: HoldsHowItStands
  /** Whether a letter speaks of a file that did not come (`../not-attached`). Left out: nobody looks. */
  notAttached?: FindsNotAttached
  /** How those write who write to an area, such as the day first. Left out: nobody has said it. */
  writtenHere?: AgentStepServices['writtenHere']
  /** Says whose letter it is that a colleague has passed on (`../passed-on`). Left out: nobody does. */
  passedOn?: TellsPassedOn
  /** Where a telephone number is at home that says no country. Left out: nobody looks at the numbers that an agent gives on. */
  telephones?: Pick<Telephones, 'homeOf'>
  /** The files that people gave with an answer in this case, for an agent whose input names one. */
  files: CaseFiles
  /** Those that steps have written from data. Left out: a step `write-file` fails here. */
  writtenFiles?: WrittenFiles
  /** The files that a step `protect` encrypts, opens or signs. Left out: it works with values alone. */
  protectedFiles?: ProtectedFiles
  /** The keys of the area for such a step. Left out: it fails here. */
  protectKeys?: ProtectKeys
  /** The models that make pictures for agents. Left out: no agent has a tool for it. */
  pictureModels?: PictureModels
  /** The same files as pictures, for a model that can see. */
  pictures?: CasePictures
  record: RunRecord
  journal: Journal
  runs: InnerRuns
  /** Left out: no run uses another package here. */
  others?: OthersOfRun
  events: EventWaits
  /** Left out: no run repeats another one here. */
  repeats?: RepeatSupport
  /** Left out: nobody can try a draft here. */
  tries?: TrySupport
  /** Left out: nobody says anything to an agent that plans its work here, or stops one of its workers. */
  plans?: PlanTalk
  /** Left out: nobody can talk with an agent here. */
  chats?: ChatTurns
  /** What was done in a case or a conversation, for an answer that says so. Left out: only what the step itself and the workflow around it have done is known. */
  deeds?: DeedsDone
  /** Knows what somebody asks about their own data in what a run works on (`../person-requests/asks.ts`). Left out: nobody looks for it. */
  ownData?: { inWork(scope: Pick<RunScope, 'areaId' | 'runId'>, input?: Json): Promise<LetterAsk[]> }
  /** Knows what was promised before in the case of a run, or to whoever writes in it (`../promises`). Left out: nobody looks for it. */
  promises?: Pick<Promises, 'before'>
  /** And what says that somebody was hurt, or can be (`../danger/reports.ts`). Left out: nobody looks for it. */
  dangers?: { inWork(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>, input?: Json): Promise<Danger[]> }
  /** What became of the same letter when it came before (`../came-again/before.ts`). Left out: nobody says it. */
  sameLetter?: { of(areaId: string, before: NonNullable<RunStart['letterBefore']>): Promise<SameLetter | null> }
  /** Who the person is for whom a run works, now. Left out: nobody is known here. */
  people?: { of(start: Pick<RunStart, 'scope' | 'forPerson'>): Promise<RunPerson | null> }
  engine: Pick<DurableEngine, 'signal'>
  clock: Clock
  /** Hears of what went wrong beside the work of an agent. The work goes on. */
  onProblem?: AgentStepServices['onProblem']
}
