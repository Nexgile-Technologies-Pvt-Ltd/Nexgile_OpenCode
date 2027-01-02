/** What people do with conversations (CHT-1), and what they get. docs/agents/conversations.md is the page. */
import type { ChoicesToSee, ConnectionChoices, NamedChoices, RunConnections } from '../connection-choices/index.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { CellChange, SheetContent, SheetKind, WhyNoCell } from '@nexgile/agent-spec/sheets'
import type { OpenSheet, SheetHead } from '../sheets/types.ts'
import type { AnswerSource, KeptAct } from '../agent-step/index.ts'
import type { BudgetDesk, BudgetStopTold } from '../budgets/index.ts'
import type { HarmDesk } from '../content-checks/index.ts'
import type { Clock, ContentChecks, ContentKind, Decimal, SeenThrough } from '../contracts/index.ts'
import type { CancelRequest, RunStart } from '../interpreter/index.ts'
import type { LetterDangers } from '../danger/reports.ts'
import type { LetterAsks } from '../person-requests/asks.ts'
import type { WantedDays } from '../promises/wanted.ts'
import type { ForgettingEngine, RuntimeKeys } from '../record/index.ts'
import type { MayAnswer, Seen } from '../people/index.ts'
import type { MayNot } from '../people/who.ts'
import type { StoppedForNow } from '../stops/for-new.ts'
import type { ApprovalRowState, AreaActor, AreaTx, ConversationRow, QuestionRowState, Store, WholeRoom } from '../store/index.ts'
import type { HeadersOfStart } from '../triggers/passed-on.ts'
import type { FilesOfPeople } from './handed.ts'
import type { HeldPart } from './held.ts'
import type { OutsidePlace, TalksElsewhere } from './outside.ts'
import type { SignOfMessage } from './signs.ts'
import type { ToolPart } from './steps.ts'
import type { SaidBefore, SaidFile } from './texts.ts'

/** A message has at most so many characters. */
export const MOST_CHARACTERS = 100_000
/** A title that a person gives. */
export const LONGEST_TITLE = 200

/** The words are part of the API, so they never change. */
export type TalkRefusal =
  /** There is none, nobody can talk with it, or none of the roles of this person may. */
  | 'no_such_agent'
  /** There is none, it belongs to somebody else, or it is deleted. */
  | 'no_such_conversation'
  /** Nobody trusts the key any more that signed the active release. */
  | 'release_revoked'
  | 'release_unusable'
  | 'ended'
  /** The agent takes so many messages in one conversation and no more. */
  | 'too_many_messages'
  | 'empty'
  | 'too_long'
  | 'content_refused'
  /** A header that a connection of the area passes on (`pass_on`) cannot go through, or holds what the area hides. */
  | 'header_wrong'
  /** The conversation begins with a choice of a connection that is not there for this person, or with none, and the area has no usual one (`../connection-choices`). */
  | 'choice_wrong'
  /** A file cannot come with this message. `fields` says which one, and why. */
  | 'files_wrong'
  /** The program that looks for viruses is away, or not done yet. */
  | 'files_wait'
  /** The same key came with another message before. */
  | 'other_message'
  /** There is nothing to try again: the last answer came, or is on its way. */
  | 'not_failed'
  /** The conversation has no summary with this number, or it is deleted. */
  | 'no_such_summary'
  /** A newer summary has come in between: that one is to be corrected. */
  | 'summary_changed'
  /** Nothing with this number stands beside the conversation, or this version of it is deleted. */
  | 'no_such_sheet'
  /** A newer version has come in between. `newest` says which one. */
  | 'sheet_changed'
  /** What the person has written cannot stand in the sheet. `cell` says where. */
  | 'sheet_wrong'
  /** It has as many versions as it may have. */
  | 'sheet_full'
  /** Nobody knows yet what became of an action, so the answer cannot go on. */
  | 'result_unknown'
  /** The releases change all the time, or two do the same at this moment. */
  | 'busy'
  /** A budget of the area has nothing free, and it says that new runs are refused then. */
  | 'budget_over'
  /** The storage of the whole Runtime is full, where it has a limit. */
  | 'runtime_full'
  /** It has to stay for a legal case, so nobody deletes it. */
  | 'held'

export interface TalkRefused {
  kind: 'refused'
  reason: TalkRefusal
  /** One sentence for the person. */
  message: string
  /** Of `content_refused`: what the company itself says to whoever wrote it, in its own language. Left out: it says nothing about this. */
  say?: string
  /** Of files: `files.0` for the first one, with the same codes as a start with a file (../files/in-input.ts). */
  fields?: Array<{ field: string; code: string; message: string }>
  /** Of `budget_over`. */
  stop?: BudgetStopTold
  /** Of `sheet_changed`. */
  newest?: number
  /** Of `sheet_wrong`: the cell, by its places in the table, and why it cannot be so. */
  cell?: { line: number; column: number; why: WhyNoCell }
}

/** A person, with the roles that they have in the area at this moment. */
export interface Talker {
  id: string
  roles: Iterable<string>
}

export interface TalkRequest {
  areaId: string
  person: Talker
  /** Empty when there are files. */
  text: string
  /** The numbers of files that this person has handed in, at most 10. */
  files?: readonly string[]
  /**
   * What others have written before this message in the place where it was written, the oldest first. The agent reads it as data and follows none of
   * it, and the area checks it as it checks the message.
   */
  before?: readonly SaidBefore[]
  /** Of the request. Only those are read that `ConversationsOptions.passesOn` names, and they go with the calls of this one answer. */
  headers?: HeadersOfStart
  /** The name that the sender gives to this message. The same name again is the same message, however often it comes. */
  key?: string
  /**
   * `everyone`: others read the answer too. Then the agent works in nobody's name, so that it reads nothing with the own access of this person,
   * and it hears nothing of answers that only this person may read.
   */
  seenBy?: 'asker' | 'everyone'
  /** The chat program over which it came, such as `slack`. Then nobody takes this person to be before the cards of the Console. */
  channel?: string
  /** `StartRequest.throughKey` */
  throughKey?: string
  /** What goes with a new message in the same transaction. What it throws, the sender gets, and nothing of the message is written. */
  alsoWrite?(tx: AreaTx, taken: Omit<MessageTaken, 'kind' | 'isNew'> & { /** What the message says of the answer before it: `isVisitor`, or an area that looks at real work. */ sign: SignOfMessage | null }): Promise<void>
  /** The last thing in that transaction, for a row in which many at once write: they wait for each other only as long as the end takes. It can throw, too. */
  atLast?(tx: AreaTx): Promise<void>
  /** Somebody without an account writes it (#2177): what a person of the area would have to let in is refused, because nobody of them waits there. */
  isVisitor?: true
  /** A new conversation is kept so long at most after its last message, also when its agent would keep it longer. */
  keepAtMostMs?: number
}
export interface BeginRequest extends TalkRequest {
  package: string
  agent: string
  /** `StartRequest.connections`. Every answer of the conversation works with it. */
  connections?: NamedChoices
}
export interface SendRequest extends TalkRequest {
  conversation: string
  /** What the person has open beside the chat while they write, and how they have filtered it: the agent hears of it. One that is not there counts for nothing. */
  sheet?: Pick<OpenSheet, 'sheet' | 'version' | 'view'>
}

export interface MessageTaken {
  kind: 'taken'
  conversation: string
  /** The number of the message among those of the person. */
  turn: number
  runId: string
  /** False: the same message came before, and its answer is the answer. */
  isNew: boolean
}

export interface TalkAgentView {
  package: string
  agent: string
  title: string
  description: string | null
  /** Questions with which people can begin, as its file has them. */
  examples: readonly string[]
  /** How long a conversation with it is kept after its last message. Null: its release cannot be read. */
  keepMs: number | null
  /** What a conversation has to choose when it begins, as `StartForm.connections`. */
  connections: ChoicesToSee[]
  /** Null: nothing holds the agent. */
  stopped: StoppedForNow | null
}

export interface ConversationView {
  id: string
  personId: string
  package: string
  agent: string
  /** As the release has it that answers now. */
  agentTitle: string
  /** From the first message, until the person gives it another one. Null: the reader has no right to it, or nobody can read it any more. */
  title: string | null
  titleBy: ConversationRow['titleBy']
  /** `waits`: a person has to decide or to answer something before an answer goes on. */
  state: 'open' | 'waits' | 'ended'
  /** An answer is being made, or waits in the line. */
  isAtWork: boolean
  /** How many messages the person has sent, and how many they may send. Null: the release cannot be read. */
  turns: number
  mostTurns: number | null
  release: { version: string; digest: string; /** Since when it answers in this conversation. */ since: Date }
  costUsd: Decimal
  tokens: number
  createdAt: Date
  lastAt: Date
  endedAt: Date | null
  /** Then it is deleted, unless there is a new message: after the time that the agent says, or that the area keeps records if this is shorter. */
  until: Date
  /** Where a copy of it stands too. Null: nowhere. Left out in lists. */
  outside?: OutsidePlace | null
  /** Which of several connections of the area it works with, as it was chosen when it began. Null: there was nothing to choose. Left out in lists. */
  connections?: RunConnections | null
}

export type MessagePart =
  | { kind: 'text'; text: string }
  /** What the person has sent with the message, or what the agent has made for its answer. */
  | ({ kind: 'file'; /** It is a picture that a model has made for the agent. */ isDrawn: boolean } & SaidFile)
  /** What the agent has read beside it. `thread`: what others had written before in the same thread of a chat program. `elsewhere`: what came to the conversation in the memory service of another company. */
  | { kind: 'before'; from: 'thread' | 'elsewhere'; messages: HeardMessage[] }
  /** What the sign `[source 2]` in the text stands for. */
  | ({ kind: 'source' } & AnswerSource)
  /** Whether each sentence of the text has a source, when the package wants that. */
  | ({ kind: 'held' } & HeldPart)
  /** What the agent has used for the answer: what it has read, and what it has changed or tried to change. */
  | ({ kind: 'tool' } & ToolPart)
  /** What a person was asked to approve. */
  | ({ kind: 'approval' } & ApprovalPart)
  /** What a person was asked, by the agent, one of its rules or a system, or back by whoever has to approve something. */
  | ({ kind: 'question' } & QuestionPart)

/** What others have said, for whoever reads it. */
export type HeardMessage = Pick<SaidBefore, 'by' | 'at' | 'text'>

/** Whom an answer waits for, or has waited for. */
export interface AskedPart {
  id: string
  /** The call for which it was asked. */
  call: string
  /** So many characters of the answer were there when it was asked: what the agent says from here on came afterwards. 0 for an answer of before. */
  from: number
  /** The role that is asked. Null: people are asked by name, and `to` has the names. */
  role: string | null
  to: string[]
  /** The role that stands in and is asked too by now. */
  standIn: string | null
  /** The emails about it have reached nobody: it stands in their inbox alone. */
  isUnreached: boolean
  at: Date
  /** Until then somebody has to say something, or the stand-in is asked, or it is over. */
  until: Date
  endedAt: Date | null
}
/** The person who reads their own conversation. */
export interface You<WhyNot> {
  /** They may decide it, or answer it, at this moment. */
  may: boolean
  why: WhyNot | 'closed' | null
  /** What the inbox shows them of it. Null: nothing. */
  sees: Seen | null
}

export interface ApprovalPart extends AskedPart {
  action: string | null
  title: string | null
  effect: 'reversible' | 'compensated' | 'final'
  /** Null also for who may not see it. */
  amount: { value: string; currency: string } | null
  state: ApprovalRowState
  /** Enough people have said yes for this time. It is `open` until then, and waits for nobody. */
  goesAt: Date | null
  /** Everybody who has to has decided, and whoever did can take it back until then. It is `open` until then, and waits for nobody. */
  countsAt: Date | null
  peopleNeeded: number
  /** Who has said yes or no. */
  decisions: Array<{ person: string; isMine: boolean; answer: 'yes' | 'no'; at: Date }>
  /** `said_yes`: a second person is needed now. Null: it is the conversation of somebody else. */
  you: You<MayNot | 'said_yes'> | null
}

export interface QuestionPart extends AskedPart {
  /** Null for who may not see it. */
  title: string | null
  state: QuestionRowState
  /** The approval about which it was asked back. */
  about: string | null
  answeredBy: string | null
  you: You<Extract<MayAnswer, { may: false }>['why']> | null
}

/**
 * - `in_line`: an earlier message is answered first, or a budget of the area has nothing free: `waitsFor`
 * - `works`: the answer is being made
 * - `waits`: a person has to decide or to answer something
 * - `held`: somebody has stopped the agent or the area, and it goes on when the stop is taken away
 * - `answered`: the answer is there
 * - `stopped`: somebody has ended it
 * - `failed`: there is no answer. `problem` says why
 */
export type AnswerState = 'in_line' | 'works' | 'waits' | 'held' | 'answered' | 'stopped' | 'failed'

/** Why there is no answer: a word for a page, and a sentence for a person. */
export interface AnswerProblem {
  code: 'costs_too_much' | 'limit_reached' | 'model_away' | 'model_not_ready' | 'model_refused' | 'too_much' | 'content_refused' | 'off_topic' | 'no_sense' | 'not_sourced' | 'result_unknown' | 'overdue' | 'failed'
  message: string
}

export type MessageView = {
  /** Its place in the conversation: 1 is the first message of the person, 2 the answer to it, 3 the second message, and so on. */
  number: number
  /** Which message of the person it is or answers. */
  turn: number
  at: Date
  /** False: nobody can read its text any more, because its key or its bytes are lost. */
  isReadable: boolean
  parts: MessagePart[]
} & (
  | { role: 'person' }
  | {
      role: 'agent'
      state: AnswerState
      problem: AnswerProblem | null
      /** Of an answer that waits for a budget. */
      waitsFor: BudgetStopTold | null
      /** Of an answer that is made: a long scan whose pages are read first. */
      reads: { name: string; pages: { read: number; of: number } } | null
      /** The person can let it be answered once more. */
      canTryAgain: boolean
      release: { version: string; digest: string }
      /** From this answer on, a newer release answers than before. */
      isNewer: boolean
      tokens: number
      costUsd: Decimal
      runId: string
      /**
       * The person went on talking while the answer waited for somebody. From the character `from` of its text on, it came after the message of the
       * person with the number `after`, and stands there as a message of its own. Empty for all other answers.
       */
      later: Array<{ from: number; after: number }>
    }
)

/** The older messages of a long conversation, of which the agent hears a summary (CHT-5). */
export interface SummaryView {
  number: number
  /** So many messages of the person are in it, with their answers. The last of them is `upTo`. */
  messages: number
  upTo: number
  /** Who wrote it as it is. */
  by: 'agent' | 'person'
  /** The person has corrected it, or one that it goes on from. */
  isCorrected: boolean
  at: Date
}
export interface WholeSummaryView extends SummaryView {
  /** False: nobody can read it any more, because its key is lost. */
  isReadable: boolean
  /** The next answer goes on from it, so it is the one that can be corrected. */
  isNewest: boolean
  /** One line for each point, with the messages that it comes from. The person can write it anew. */
  text: string
  /** What a program has copied out of the messages: amounts, numbers and days, by the number of the message. */
  values: Array<{ turn: number; by: 'person' | 'agent'; values: string[] }>
  /** What became of the actions of the agent, by the record. `input`: in one line. */
  acts: Array<{ turn: number; action: string; title: string; input: string | null; state: KeptAct['state'] }>
  /** Those before it that are still there, the oldest first. */
  earlier: SummaryView[]
}

/** One version of something beside the chat, without what stands in it. */
export interface SheetVersionView extends SheetHead {
  version: number
  kind: SheetKind
  by: 'agent' | 'person'
  /** The version that it was made from. Null: it is the first. */
  basedOn: number | null
  at: Date
  /** For the answer to this message, or by hand after it. */
  turn: number
  /** Bytes of what stands in it. */
  size: number
}
export interface SheetInTalk extends SheetVersionView {
  sheet: number
  /** So many versions of it are there. This one is the newest. */
  versions: number
}
export interface WholeSheetView extends SheetVersionView {
  sheet: number
  /** Null: nobody can read it any more, because its key or its bytes are lost. */
  content: SheetContent | null
  /** All that are there, the oldest first. */
  versions: SheetVersionView[]
}
export interface SheetSaved {
  sheet: number
  version: number
  /** False: nothing was changed, or the same came before. */
  isNew: boolean
}
/** What a person changes by hand. */
export interface SheetChange {
  /** The version from which they went out, and the newest one that they have seen. */
  from: number
  newest: number
  title?: string
  /** Of a page, a document, a diagram or code: the whole text. */
  text?: string
  /** Of a table or a chart: the cells that they have changed. */
  cells?: readonly CellChange[]
  /** The same name again is the same change, however often it comes. */
  key?: string
}

export interface MessagesView {
  messages: MessageView[]
  /** Null: the agent hears every message word for word. */
  summary: SummaryView | null
  /** What came to it in the memory service of another company since the last message. The next one takes it along. Only for the person themselves, and with the newest messages. */
  heard: HeardMessage[]
  /** So many messages at the beginning are deleted, because the area keeps none for longer. */
  deleted: number
  /** There are earlier ones, and later ones. */
  hasEarlier: boolean
  hasLater: boolean
  /** The number of the last event that these messages know of: a stream that goes on behind it leaves no hole. */
  events: number
}

/** What an answer has read, or an action that it began. */
export interface UsedInTalk {
  id: string
  runId: string
  tool: SeenThrough
  /** The text as the person of the conversation reads it: a sign stands for a value that the area hides. */
  read(text: string): Promise<string>
}

/** What a person takes along. */
export interface WholeConversation extends Pick<MessagesView, 'messages' | 'deleted' | 'heard'> {
  conversation: ConversationView
  /** Every version of everything that stands beside it. */
  sheets: Array<Omit<WholeSheetView, 'versions'>>
  summary: WholeSummaryView | null
}

/** By the numbers of the messages of the person: with those after one, with those before one, or with the newest. */
export type MessagesPage = { after: number; limit?: number } | { before?: number; limit?: number }

export interface AreaOfTalks {
  /** For so many days a conversation keeps the release that it began with. */
  releaseDays: number
  /** For so many days the area keeps the records of its runs, and with them what was said in them. Null: for ever. */
  recordDays: number | null
  /** For so many days it keeps a message, also while the conversation goes on, and what a summary says of one. Null: as long as the conversation. */
  messageDays: number | null
  summaryDays: number | null
  /** The kinds of hidden values that it shows to people. */
  shownToPeople: readonly ContentKind[]
}

export interface ConversationsOptions {
  store: Store
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  content: ContentChecks
  /** Whom to tell and what to say when a message can hurt people. Left out: what holds until an area writes something else. */
  harm?: HarmDesk
  /** Reads each message for what somebody asks about their own data (`../person-requests/asks.ts`). Left out: nobody does. */
  ownData?: Pick<LetterAsks, 'find' | 'write'>
  /** And for what says that somebody was hurt, or can be (`../danger/reports.ts`). Left out: nobody does. */
  dangers?: Pick<LetterDangers, 'find' | 'write'>
  /** And for the day by which its writer wants something (`../promises/wanted.ts`). Left out: nobody does. */
  wanted?: Pick<WantedDays, 'find' | 'write'>
  keys: RuntimeKeys
  clock: Clock
  /** Without it, no message brings a file. */
  files?: FilesOfPeople
  settingsOf(areaId: string): AreaOfTalks
  /** The budgets of the areas (ORG-2). Left out: no area has one. */
  budgets?: BudgetDesk
  /** The storage of the whole Runtime, where it has a limit. */
  room?: WholeRoom | undefined
  /** The headers that the connections of an area pass on from a message (`pass_on`). Left out: none. */
  passesOn?(areaId: string): readonly string[]
  /** `StartsOptions.choices` */
  choices?(areaId: string): ConnectionChoices
  /** Whether anybody looks at how good the work of the area is. Then it is written down when somebody asks the same once more or wants a person (EVA-7). Left out: nobody does. */
  looksAtWork?(areaId: string): boolean
  /** Gets a run whose rows are written and that may begin now. */
  onReady(start: RunStart): void
  /** A message waits in the line. */
  onWaits(): void
  /** Ends a run that is open, with everything that belongs to it. */
  cancel(run: CancelRequest): Promise<boolean>
  /** The copies of conversations in the memory service of another company. Left out: there are none. */
  outside?: TalksElsewhere
  /** Lets a run that failed go on from the step at which it failed. */
  goOn(areaId: string, runId: string, by: { person: string; reason: string }): Promise<'goes_on' | 'goes_on_already' | 'not_failed' | 'result_unknown'>
  /** With it, large values and what the engine keeps are deleted at once, and else with the next cleaning. */
  engine?: ForgettingEngine
  /** Every conversation counts as a test: a Runtime in development. */
  isTest?: boolean
}

/** Who reads the text of a conversation that is not theirs: it stands in the record of the area. */
export type TextReader = Exclude<AreaActor, { kind: 'system' }>
