/** What a start needs, and what comes of it (RTM-7). docs/agents/starts.md is the page. */
import type { ChoicesToSee, ConnectionChoices, NamedChoices } from '../connection-choices/index.ts'
import type { PersonNeed } from '@nexgile/agent-spec/changes'
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { AgentPackage, ObjectData } from '@nexgile/agent-spec/schema'
import type { BudgetDesk, BudgetStopTold, OwnBudget } from '../budgets/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import type { HarmDesk, HidesInName } from '../content-checks/index.ts'
import type { AppEntry, Clock, ContentChecks, Json, JsonObject } from '../contracts/index.ts'
import type { BroughtFiles, FileBeside, Files } from '../files/index.ts'
import type { SeenAnswers } from '../gateway/parts.ts'
import type { RunStart } from '../interpreter/index.ts'
import type { StoredOthers } from '../others/index.ts'
import type { LetterDangers } from '../danger/reports.ts'
import type { LetterAsks } from '../person-requests/asks.ts'
import type { WantedDays } from '../promises/wanted.ts'
import type { RuntimeKeys, StoredRunRecord } from '../record/index.ts'
import type { TryAgainSetting } from '../series/index.ts'
import type { StoppedForNow } from '../stops/for-new.ts'
import type { AreaTx, FileGiver, ReadyTrigger, Store, TriggerKind, WholeRoom } from '../store/index.ts'
import type { FieldCode } from './field-code.ts'
import type { HeadersOfStart } from './passed-on.ts'

/** The words are part of the API, so they never change. */
export type StartRefusal =
  | 'no_such_workflow'
  /** The workflow is there, and begins in other ways. */
  | 'not_started_this_way'
  /** The start names no role of this person. Whoever sees only their own runs hears in its place that there is no such workflow. */
  | 'not_open'
  /** The case has a run that is not of this person, who sees only their own. */
  | 'case_taken'
  /** Several starts fit: two packages have a workflow of this name, or the workflow has two starts of this kind. */
  | 'say_which'
  /** Nobody trusts the key any more that signed the active release. */
  | 'release_revoked'
  | 'release_unusable'
  /** Of a schedule that calls a web address: its connection is not there any more, or it cannot use it. */
  | 'no_connection'
  | 'input_wrong'
  /** The expression for the key of the case gives nothing. All cases would become one. */
  | 'no_case_key'
  /** The key of a case is shown in lists, and this one holds what the area hides. */
  | 'case_key_hidden'
  | 'content_refused'
  /** A header that a connection of the area passes on (`pass_on`) cannot go through, or holds what the area hides. */
  | 'header_wrong'
  /** The start names a choice of a connection that is not there for whoever starts it, or none, and the area has no usual one (`../connection-choices`). */
  | 'choice_wrong'
  /** The case is open, and its run works with another choice than this start names. */
  | 'other_choice'
  /** The body of an event is no JSON. */
  | 'no_json'
  /** The same `Idempotency-Key` came with another input before. */
  | 'other_input'
  /** The releases change all the time, or a colleague of this request does. */
  | 'busy'
  /** The program that looks for viruses is away, or not done yet, and no run begins with a file that nobody has looked at. */
  | 'files_wait'
  /** A budget of the area is used up, or the rest of it is set aside for runs at work, and it says that new runs are refused then. */
  | 'budget_over'
  /** What the request says about tries (`StartRequest.tryAgain`) cannot be: the area has none, or the package calls this way to begin them not safe. */
  | 'tries_wrong'
  /** An event, or an entry of a ready connection, says nothing but thanks, and the package says that it begins no run then (`thanks: nothing`). It is counted, and nobody has to do anything. */
  | 'only_thanks'
  /** The storage of the whole Runtime is full, where it has a limit. */
  | 'runtime_full'

export interface StartRefused {
  kind: 'refused'
  reason: StartRefusal
  message: string
  /** For whoever wrote the input, when it can hurt people: where help is, or that a person looks at it (SAF-4). In German or English. */
  say?: string
  /** What is wrong in the input, by the way to the field: `customer.address`. */
  fields?: Array<{ field: string; message: string; code: FieldCode }>
  /** Of `budget_over`. */
  stop?: BudgetStopTold
}

/** What a page needs for a form of a start: the workflow in words for people, and its input. */
export interface StartForm {
  id: string
  kind: TriggerKind
  /** Of the start itself, when it has a title. */
  title: string | null
  package: string
  packageTitle: string
  workflow: string
  workflowTitle: string
  description: string | null
  input: ObjectData
  /** What holds its work, at once or at the step of an agent. Null: nothing does. */
  stopped: StoppedForNow | null
  /** What the workflow cannot do unless it is started in the name of a person. Null: it works as the agents themselves. */
  needsPerson: PersonNeed | null
  /** What this start works with, where the area has several connections under one name (docs/agents/connection-choices.md). Empty: there is nothing to choose. */
  connections: ChoicesToSee[]
  /** Inputs that the tests of the package have for it, each with what the test is about. */
  examples: Array<{ id: string; title: string; input: Record<string, unknown> }>
}

/** What a start with one input would come to (`Starts.lookAt`). */
export interface LookedAt {
  /** What does not fit the workflow: `customer.country`, or an empty place when its case cannot be named for another reason. */
  problems: Array<{ field: string; code: FieldCode }>
  /** Of its case. Two inputs with the same one are one case. Null: it has problems. */
  key: string | null
  /** The case has its run already. */
  isThere: boolean
}

export type StartResult =
  /** `isNew: false`: the case has this run already, and nothing was started. */
  | {
      kind: 'started'
      runId: string
      isNew: boolean
      /** Something else came for a case that has its run already: as which one it stands there now, 1 for the first. */
      cameAs?: number
      /** The run is written down and waits for a budget of the area. */
      waitsFor?: BudgetStopTold
      /** Of a start with an access key that has a budget: what is left of it now. */
      own?: OwnBudget & { seconds: number }
      /** Of `StartRequest.asksForPerson`: where help is, for whoever may hurt themselves. In German or English. */
      say?: string
    }
  | StartRefused

export interface StartRequest {
  areaId: string
  workflow: string
  /** Only needed when two packages of the area have a workflow of this name. */
  package?: string
  /** Only needed when the workflow has several starts of this kind. */
  trigger?: string
  input: unknown
  /** Files that came with the request, and the fields of the input that they are for. */
  filesBeside?: readonly FileBeside[]
  /** The caller's own name for this request: the same name again gives the same run. */
  idempotencyKey?: string
  /** Of the request. Only those are read that `StartsOptions.passesOn` names. */
  headers?: HeadersOfStart
  /** Which of several connections of the area the run works with, by what the package calls it: `{ supplier: 'south' }` (`../connection-choices`). Who starts it has to have the right to it. */
  connections?: NamedChoices
  /** The class that a new case has from the beginning, as whoever starts it says. */
  class?: InformationClass | undefined
  /** A person, or an access key. */
  by: { kind: 'person' | 'api'; id: string }
  /** The run acts in the name and with the rights of the person who starts it. A key has no rights to give. */
  inTheirName?: boolean
  /** The access key of the program that speaks for this person (TLK-3): the record names it, and its limits count beside theirs. */
  throughKey?: string
  /** The roles of a person who may only use the starts that are open to one of them (`open_to`). Left out: every start. */
  openTo?: readonly string[]
  /** The person sees only the runs in their own name, and the access key those that it has begun. When the case has another run, they do not hear which one. */
  seesOnlyOwn?: boolean
  /** Somebody tries the workflow, again and again: a case that has a run begins anew, and every kind of start will do. Only where all runs are tests. */
  isTrial?: boolean
  /** For a test of a package: words in the field of a file that are the number of none stay words, and an agent that reads them hears that there is no such file. */
  takesWordsForFiles?: boolean
  /** When the run fails, it is tried again as a whole, as this says (STP-5). Not when the case has its run already. */
  tryAgain?: TryAgainSetting
  /**
   * Whoever writes this wants a person of the company (TLK-2). Signs that they may hurt themselves hold nothing back then, or nobody could reach them: the case begins at once,
   * the people of the area hear of it, and `say` tells the writer where help is.
   */
  asksForPerson?: boolean
  /** Written with the new run, in the same transaction, and not when the case has its run already. What it throws takes the start back. */
  alsoWrite?(tx: AreaTx, runId: string): Promise<void>
}

/** An event that its sender has proven. */
export interface EventStart {
  areaId: string
  /** `refunds.refund.order-returned` */
  trigger: string
  /** The sender's name for this event. Null: it gave none, and only the key of the case protects against a second start. */
  id: string | null
  /** The access key that the sender showed, or null when it signed. */
  accessKey: string | null
  input: unknown
  /** In place of `input`: what the run gets, made of the message as the area says (`event-addresses`), once it is known what the workflow wants. */
  makesInput?(shape: ObjectData): Json
  /** `StartRequest.headers`. Not there when the sender signed the event: the signature says nothing about them. */
  headers?: HeadersOfStart
  /** What the area says at the address: which choice this event gets (`StartRequest.connections`). The sender has no say in what stands there to choose from. */
  connections?: NamedChoices
  /** Every event is a case of its own, with this name. */
  ownCase?: string
  /** A person wants it read once more: then it begins a run also where the package leaves out what says nothing but thanks. */
  evenThanks?: boolean
  /** `StartRequest.alsoWrite` */
  alsoWrite?: StartRequest['alsoWrite']
  /** The same event was here before: the answer is the run of then, or why it cannot be said. */
  onSameEvent?(): void
}

/** Something that has happened in a ready connection. */
export interface AppStart {
  areaId: string
  trigger: string
  /** Its name, the same each time that somebody hears of it, and what the catalogue says that it has. */
  entry: Pick<AppEntry, 'name' | 'output' | 'personal' | 'things'> & { at?: Date }
}

/** The time of a schedule has come. */
export interface ScheduleStart {
  areaId: string
  trigger: string
  /** What the schedule was due for when somebody looked. When it says something else by now, another program was faster, or a new release has other times. */
  due: Date
  /** When it was planned for. In the input of the schedule and in the key of its case, `today()` is this day, also when the start is late. */
  plannedAt: Date
  /** `StartRequest.alsoWrite` */
  alsoWrite?: StartRequest['alsoWrite']
}

/** Somebody starts a schedule by its button. */
export interface StartNow {
  areaId: string
  trigger: string
  by: StartRequest['by']
  /** The time for which it stands: now, or one that was missed. The values of the time and the key of the case go by it. */
  plannedAt: Date
  idempotencyKey?: string
  alsoWrite?: StartRequest['alsoWrite']
  /** What the schedule would be, when somebody tries it before they keep it. Its row is there. Left out: as it stands in the database. */
  row?: ReadyTrigger
}

export interface StartsOptions {
  store: Store
  /** Where a case gets its class. Without it, none has one. */
  classes?: Pick<ClassDesk, 'stateIn'>
  releases: {
    /** Null: there is no such release here, or it cannot be read any more. */
    load(areaId: string, releaseDigest: string): Promise<AgentPackage | null>
  }
  content: Pick<ContentChecks, 'check' | 'knownIn'>
  /** Where something stands that comes for a case which has its run already (`came-again.ts`). */
  record: Pick<StoredRunRecord, 'appendIn' | 'readIn'>
  hidesInName: HidesInName
  /** Whom to tell and what to say when an input can hurt people. Left out: what holds until an area writes something else. */
  harm?: HarmDesk
  /** Reads what a run begins with for what somebody asks about their own data (`../person-requests/asks.ts`). Left out: nobody does. */
  ownData?: Pick<LetterAsks, 'find' | 'write'>
  /** And for what says that somebody was hurt, or can be (`../danger/reports.ts`). Left out: nobody does. */
  dangers?: Pick<LetterDangers, 'find' | 'write'>
  /** And for the day by which its writer wants something (`../promises/wanted.ts`). Left out: nobody does. */
  wanted?: Pick<WantedDays, 'find' | 'write'>
  /** The keys of the Runtime, for the digest of an input or of a name that holds something hidden. */
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  /** The headers that the connections of an area pass on from the start of a run (`pass_on`). Left out: none. */
  passesOn?(areaId: string): readonly string[]
  /** Notices when the events of a start have another shape than before. Left out: nobody does. */
  answers?: Pick<SeenAnswers, 'fits'>
  /** What people and programs hand in to begin a run with (FIL-1), and the areas that take it. Elsewhere a field for a file takes any text, as before. */
  files?: Pick<Files, 'sizesOf' | 'whenAllLookedAt'> & {
    isOn(areaId: string): boolean
    /** For the files that one event brings along. */
    broughtBy(areaId: string, by: FileGiver): BroughtFiles
  }
  /** The budgets of the areas (ORG-2). Left out: no area has one. */
  budgets?: BudgetDesk
  /** The storage of the whole Runtime, where it has a limit. */
  room?: WholeRoom | undefined
  /** Under which names the packages of an area have several connections to choose from (TOL-2). Left out: under none. */
  choices?(areaId: string): ConnectionChoices
  /** What a workflow calls of other packages. Left out: a form does not say what these need of the person who fills it in. */
  others?: Pick<StoredOthers, 'personNeed'>
  /** Whether the area tries a run again that failed, when its start says so (STP-5). Left out: none does. */
  triesAgain?(areaId: string): boolean
  /** A run may begin now. Its rows are written, so nothing is lost when this is never called: the keeper finds it. */
  onReady(start: RunStart): void
  /** A start waits in line. */
  onWaits(): void
  /** A new run is written down, and begins after this. `input` is what came, before the checks of the content hide something in it. */
  onNew?(run: { areaId: string; runId: string; caseId: string; workflow: string; input: JsonObject; at: Date }): void | Promise<void>
  /** Every run that begins here counts as a test: a Runtime in development. */
  isTest?: boolean
}
