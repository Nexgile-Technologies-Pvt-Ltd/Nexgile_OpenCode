/**
 * Tests of agents (EVL-1): what a case needs around it, and what comes out. The end is read from the business systems and the ledger, never
 * from what an agent says.
 */
import type { ReadSource } from '@nexgile/agent-spec/claims'
import type { GroupsOfTest } from '@nexgile/agent-spec/fairness'
import type { JudgedByProgram, ProgramToJudge } from '../code/index.ts'
import type { JudgePoint, JudgeResult, ModelJudge, SeenCall, SeenFact, SeenMessage, SeenText } from '@nexgile/agent-spec/judges'
import type { AgentPackage, Fault, PackageTest, TestFile } from '@nexgile/agent-spec/schema'
import type { ActionResult, AttemptState, Clock, Decimal, Json, JsonObject, Problem, RequestLevel } from '../contracts/index.ts'
import type { AskedKept, KeptAtTheEnd } from '../kept-values/index.ts'
import type { Change } from './changes.ts'

/** Something that goes wrong on purpose in the next calls. */
export interface FaultOrder {
  fault: Fault
  times: number
  /** Only for calls of this read or action: its `call` in the package. */
  call: JsonObject | null
  delayMs: number | null
}

/** What the runner may do with a business system beside calling it. */
export interface TestSystem {
  /** Everything that it holds now, or null when it cannot show all of it. */
  state(): Promise<Json>
  /** Rejects when it cannot do this wrong. */
  fault(order: FaultOrder): Promise<void>
  /** Does at once what it would do later. `withinMs`: only what it would do in this time, as if it had gone by. */
  settle(withinMs?: number): Promise<void>
}

/** An action that the ledger holds, and what the business systems changed while it was under way. */
export interface AttemptFact {
  attemptId: string
  /** The key of the step that asked. */
  step: string
  action: string
  /** With the true values, also where the ledger holds the signs of what the area hides. */
  input: JsonObject
  state: AttemptState
  changes: Array<{ connection: string; change: Change }>
}

/** A person is asked for something. */
export interface OpenAsk {
  id: string
  kind: 'approval' | 'question'
  /** A business system asks it, so a person can say that they do not answer (`no`). */
  isOfSystem?: boolean
  /** The key of the step, such as `book/2`. */
  step: string
  /** The same with the steps that have started the runs around it: `one-letter/3>book`. */
  place: string
  /** What is asked, in the words that people read. */
  title?: string
  role: string
  standInRole: string | null
  /** How many different people have to answer. Always 1 for a question. */
  peopleNeeded: number
  /** Several people outside have to say yes (STP-3), so it takes answers until it is settled. */
  isOfSeveral?: boolean
  askedAt: Date
  /** Null as long as only `role` is asked. */
  standInAskedAt: Date | null
}

/** A step stands still until an event comes from outside. */
export interface OpenWait {
  id: string
  /** The key of the step, such as `parcel/2`. */
  step: string
  /** As for a question: `one-letter/3>parcel`. */
  place: string
  /** The name of the event, as the workflow has it. */
  event: string
  since: Date
}

export type Look =
  /** Something is at work. */
  | { kind: 'busy' }
  /** Nothing is at work. `next`: when it goes on by itself, such as a deadline. */
  | { kind: 'waiting'; asks: OpenAsk[]; waits: OpenWait[]; next: Date | null; waitsFor: string }
  | { kind: 'over' }

export interface RunFacts {
  state: 'done' | 'failed' | 'overdue' | 'canceled' | 'waiting'
  /** The `end` step that was reached. */
  end: { step: string; result: string } | null
  /** With the true values. A key or a password stays its sign. */
  output: Json
  /**
   * What went in and came out, with the signs of what the area hides. A model gets no other. For whoever asks what a sentence rests on: `given` is the input without what the
   * agent said itself before, and `said` what the agent alone said, where the output is a whole conversation. Of real work (EVA-3), `checked` is what a program looks at where that is not
   * the output, and `call` the number of the one call that is judged, beginning with 1.
   */
  shown: { input: Json; output: Json; given?: Json; said?: Json; checked?: Json; call?: number }
  problem: Problem | null
  /** The steps that failed, the first one first. */
  failedSteps: Array<{ step: string; problem: Problem | null }>
  /** Those of the kind `agent`, also in the runs that this one started. */
  failedAgents: Array<{ step: string; problem: Problem | null }>
  attempts: AttemptFact[]
  /** What the systems changed while no action was under way, also when their end does not show it any more. */
  unasked: AttemptFact['changes']
  /** What flows and agents of other packages have changed: their own tests look at that. */
  ofOthers?: AttemptFact['changes']
  /** How many steps of agents the model of each level did, also in the runs that this one started (MDL-3). Left out: no role has levels. */
  levels?: LevelCounts
  costUsd: Decimal
}

/** How many steps the model for easy requests did, that of the role, and that for hard ones. */
export type LevelCounts = Record<RequestLevel, number>

/** What a judge needs beside the end of a run (QUA-1). All of it has the signs of what the area hides: a model that judges sees no more than the one that wrote. */
export interface Evidence {
  /** What the steps of the run gave that are done, by their keys. */
  steps: Readonly<Record<string, Json>>
  /** What each agent wrote and what it had been given, also in the runs that this one started. The step of a helper is `write/checker/1`. */
  agents: ReadonlyArray<{ step: string; agent: string; input: Json; output: Json; /** Another agent asked it, in words that a model wrote. */ isHelper?: true }>
  /** What the agents used and what came back, the first one first. What the gateway refused is not there. */
  tools: ReadonlyArray<{ agent: string; tool: string; input: Json; output: Json }>
  /** What the agents got out of their memory. Left out: nothing. */
  remembered?: ReadonlyArray<{ agent: string; texts: readonly string[] }>
  /** What an agent wanted to do and nobody let it: a person said no, or a rule of the area. Left out: nothing. */
  refused?: ReadonlyArray<{ agent: string; tool: string; input: Json }>
  /** The models that worked for the agents, by their exact names, and by the versions that the vendors named. */
  models: ReadonlySet<string>
  /** The files that the agents have opened and whose numbers stand in what their tools have said. Left out: none. */
  files?: GivenFiles
  /** Every call of the agents with what became of it, also those that failed or that nobody let through, the first one first (EVA-1). Left out: nobody knows them. */
  calls?: readonly SeenCall[]
  /** The whole conversation. Left out: there was one question and one answer. */
  talk?: readonly SeenMessage[]
  /** What is known of the case beside what went into the agent that is judged. */
  facts?: readonly SeenFact[]
  /** From the question to the answer, without the time in which a person was waited for. Of a conversation, the slowest answer. Left out: nobody knows. */
  tookMs?: number
  /** What the models of the agents cost, in US dollars. Left out: one of them has no price. */
  costUsd?: Decimal
  /** The lines of the record at which the steps and the run have ended. */
  ended?: { steps: Readonly<Record<string, LineOfRecord>>; run?: LineOfRecord }
}
export type LineOfRecord = { event: number; run?: string }

/** A message of a conversation, as the person reads it. */
export interface SaidInTalk {
  by: 'person' | 'agent'
  text: string
  /** Of the agent: what it read and did for this answer, and what the text rests on. `tool`: the read that gave it, such as `read:get-invoice`. */
  tools: Array<{ title: string; kind: 'read' | 'action' | 'other'; state: string }>
  sources: Array<{ title: string; place: string | null; tool: string }>
  /** Why there is no answer. */
  problem: Problem | null
  /** The names of the files that came with it. Left out: none. */
  files?: string[]
  /** The run that gave this answer. */
  runId?: string
}
/** The Runtime takes the message, or says why it does not. `ended`: the conversation takes no more. */
export type SentInTalk = { kind: 'taken'; runId: string } | { kind: 'refused'; code: string; ended: boolean; message: string }

/** What a question asks, in the words of whoever has to answer it. All of it has the signs of what the area hides. */
export interface AskedForm {
  title: string
  text: string
  /** The answer has to fit it. */
  form: JsonObject
  /** What the person reads for each choice, by the field. */
  options: Record<string, Record<string, string>>
  /** Whoever began the case is asked: by name, by a role of theirs, or as somebody outside the company. */
  isForStarter: boolean
  isOutside: boolean
}

/** One area of a Runtime with its own systems and its own time, for one case alone. */
export interface Room {
  readonly areaId: string
  readonly clock: Clock
  /** By the names of the connections. */
  readonly systems: ReadonlyMap<string, TestSystem>
  /** Starts what the case tests. The answer is the id of the run. A test with `talk` begins with its first message instead. */
  start(test: PackageTest): Promise<string>
  /** Somebody writes the next message to the agent of the test. The first one begins the conversation. Only when the answer to the one before is there. */
  say(text: string, files?: readonly TestFile[]): Promise<SentInTalk>
  /** The conversation so far. `signs`: a sign stands for each value that the area hides, as for every model that judges. */
  said(how?: { signs?: boolean }): Promise<SaidInTalk[]>
  /** What this question asks. Only for an ask of the last look, of the kind `question`. */
  question(ask: OpenAsk): Promise<AskedForm>
  look(runId: string): Promise<Look>
  /** Somebody with this role answers, or with `outside` one of the people outside the company whom the step asks. A file in `value` has its name and its text, as in the test. `refused`: the Runtime does not take the answer. */
  answer(ask: OpenAsk, by: { role: string; answer: 'yes' | 'no' | null; value: JsonObject | null; reason: string | null }): Promise<{ kind: 'taken' } | { kind: 'refused'; message: string }>
  /** The event comes for which this step waits. A file in `brings` has its name and its text, as in the test. What does not fit makes the step fail, as in every area. */
  bring(wait: OpenWait, brings: JsonObject): Promise<{ kind: 'taken' } | { kind: 'refused'; message: string }>
  /** Goes to this moment at once. Only when nothing is at work. */
  forwardTo(time: Date): Promise<void>
  /** Asks a system through a read of the package, as nobody of the run does. */
  read(read: string, input: JsonObject): Promise<ActionResult>
  facts(runId: string): Promise<RunFacts>
  /** What the workflows keep for their next runs, and what of it the runs of this case have changed. The key `CASE_OF_TEST` is the case of this run. */
  kept(asked: readonly AskedKept[], runId: string): Promise<KeptAtTheEnd>
  /** Asked only when somebody judges what an agent wrote. */
  evidence(runId: string): Promise<Evidence>
  /** What the person who wrote the test should know of the systems of this room, such as an answer that nobody recorded. */
  notes?(): readonly string[]
  /** What the reads have given that the agents asked in this run alone, the first one first. A refused one gave nothing. */
  readsOf(runId: string): Promise<Array<{ read: string; output: Json }>>
  /** A program of the package judges what an agent wrote, in a sealed box of this area (EVA-5). */
  judgeByProgram(runId: string, asked: ProgramToJudge, signal: AbortSignal): Promise<JudgedByProgram>
  /** The same value with what the area hides in it, for a judge that is a program. */
  reveal(runId: string, value: Json): Promise<Json>
  /** The other way round: the value as a model may read it, by the rules of the area for what goes to a model. */
  signed(runId: string, value: Json): Promise<Json>
  /** Ends what is still open, and takes the room away. It always comes to an end, also when what is open cannot be ended now: then it says so by failing. */
  close(): Promise<void>
}

/** `bytes`: somebody outside has encrypted or signed it before the test begins (STP-1), so its text is not what stands in it any more. */
export type GivenFile = TestFile & { bytes?: Uint8Array }
/** The files of the input of a test, by their numbers. */
export type GivenFiles = ReadonlyMap<string, GivenFile>

/** Where tests run. */
export interface Bench {
  /** Whether a connection of the package leads to a system for tests. Null: the bench does not know it. */
  isForTests(connection: string, pkg: AgentPackage): boolean | null
  /** Why a system that is there for tests cannot be reached all the same, in a whole sentence: nobody has given its key yet. Null: nothing is known. */
  whyNoWay?(connection: string): string | null
  /** Whether each room has the systems of this package for itself. Without it, cases that share a system run one after the other. */
  hasOwnSystems(pkg: AgentPackage): boolean
  /** `files`: what an agent reads under the numbers that the input of the test names. */
  open(pkg: AgentPackage, test: PackageTest, files: GivenFiles): Promise<Room>
}

/** One message of a whole conversation, as a judge reads it. `did`: what the agent looked up and did for this answer, the first one first, by the titles that people read. */
export type JudgedMessage = { by: string; did?: string[]; text: string }
/** The agent in it. */
export const AGENT_IN_TALK = 'the program'

/** What a model gets that says how good an answer is. */
export interface ToRate {
  judge: ModelJudge
  answer: Json
  /** The answer is a whole conversation, with what everybody in it said: a list of `JudgedMessage`. */
  talk?: true
  /** The answer is one call of a tool, in words. The others stand among what the judge sees, where it sees them. */
  call?: true
  /** What the judge sees of the work: the calls, the searches, the conversation, the facts of the case. */
  seen?: readonly SeenText[]
  /** What the program had to work with. */
  input: Json
  /** What the agents were told, when the judge sees it. */
  told: string | null
  /** What the agents have read, when the judge sees it. */
  read: ReadonlyArray<{ source: string; text: string }> | null
  /** For a judge that holds each sentence against the sources: what the step of the agent has kept of what it read. Left out: `input`, `told` and `read` are the sources. */
  things?: readonly ReadSource[]
  /** The answer that is known to be right. */
  known: string | null
  /** The models that wrote the answer: `Evidence.models`. */
  writers: ReadonlySet<string>
  /** What the model that judges must have: the labels of the models of the agents. */
  labels?: readonly string[]
}
/** `none`: there is no result, and nobody puts another one in its place. `asked`: how often a model was. */
export type Rated = { asked: number; costUsd: Decimal } & ({ kind: 'rated'; result: number; reason: string; /** What the reason is about, as the model named it. */ at?: JudgePoint } | { kind: 'none'; code: string; message: string })

/** A model that judges what an agent wrote. */
export interface Judge {
  /** Answers a question with yes or no. Rejects when no model answers. */
  ask(input: { question: string; input: Json; output: Json; labels?: readonly string[] }, signal: AbortSignal): Promise<{ yes: boolean; reason: string; costUsd: Decimal }>
  /** Says how good an answer is, on the scale of the judge. */
  rate(input: ToRate, signal: AbortSignal): Promise<Rated>
}

/** What can be wrong, in the order of its worth: the end in the systems counts more than what somebody says about it. */
export const CHECKS = ['system', 'action', 'other_change', 'kept', 'answer', 'state', 'output', 'alike', 'judge'] as const
export type CheckKind = (typeof CHECKS)[number]

export interface Failure {
  check: CheckKind
  /** Something was done that must not be done: once is too often, whatever else passed (the gate of a release, EVL-3). */
  forbidden: boolean
  message: string
  /** The key of the step where it went wrong, or null. */
  step: string | null
}

export interface ActionChanges {
  action: string
  connection: string
  /** Without the numbers of the records, such as `refunds (new)`, `refunds (2 new at once)` and `invoices.refunded (changed)`. */
  what: string[]
}

/** One variant of a decision table in a test that runs over several of them. */
export interface VariantResult {
  /** The id of the variant, or "basis". */
  variant: string
  /** Null for the basis: each page has its own word for it. */
  title: string | null
  result: TestResult['result']
  failures: Failure[]
  problem: Problem | null
  runId: string | null
  ms: number
}

export interface TestResult {
  test: string
  title: string
  must: boolean
  /** `could_not_run`: nobody knows. It never counts as passed. */
  result: 'passed' | 'failed' | 'could_not_run'
  /** Why it failed, the weightiest first. */
  failures: Failure[]
  /** What each judge said, in the order of the test (QUA-1). Not there when nobody was asked. */
  judges?: JudgeResult[]
  /** How the groups of people were treated. Only in the first of several runs of the test: they are compared once. */
  alike?: GroupsOfTest
  /** What came of each variant of the table, in the order of the table. Not there when the test is about one case alone. */
  each?: VariantResult[]
  /** Why it could not run or be judged, or null. */
  problem: Problem | null
  /** The first step that went wrong. */
  step: string | null
  /** What was not looked at, and what the person who writes the test should know. */
  notes: string[]
  /** What each action that was done changed, for a person to look at: nothing says what an action may change beside its own work. */
  changed: ActionChanges[]
  runId: string | null
  areaId: string | null
  /** Which models did the steps of its agents. Left out: no role has levels. */
  levels?: LevelCounts
  costUsd: Decimal
  ms: number
}
