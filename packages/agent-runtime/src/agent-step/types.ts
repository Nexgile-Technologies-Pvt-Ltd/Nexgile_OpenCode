/** What an agent step gets and gives back (RTM-4). */

import type { Askable } from '@nexgile/agent-spec/asked'
import type { RunPerson } from '@nexgile/agent-spec/expr'
import type { WrittenHere } from '@nexgile/agent-spec/claims'
import type { Danger } from '@nexgile/agent-spec/danger'
import type { DataSchema, AgentLanguages, DocumentUse, GitAction, Lists, ObjectData, Workbench } from '@nexgile/agent-spec/schema'
import type { SheetKind } from '@nexgile/agent-spec/sheets'
import type { Unfinished, UnfinishedKind, WrittenText } from '@nexgile/agent-spec/unfinished'
import type {
  ActionGateway,
  AskedAsHelper,
  ContentAllowed,
  ContentChecks,
  Decimal,
  DurableContext,
  FitRules,
  HarmFinding,
  HeldSentences,
  Json,
  JsonObject,
  ModelClient, ModelRequest,
  ModelFailure,
  ModelMessage,
  OutOfPapers,
  PagesOfPaper,
  PapersLeft,
  Questions,
  RunRecord,
  RunScope,
  SeenBy,
  SentenceShare,
  Stops,
  ToolRef, UnfinishedText, UnreadAddress,
  Time,
} from '../contracts/index.ts'
import type { SameLetter } from '../came-again/before.ts'
import type { Telephones } from '../telephones/index.ts'
import type { Budgets, SharedBudget } from './budget.ts'
import type { TopicsByMeaning } from './fitting-step.ts'
import type { StepHelper } from './helper-step.ts'
import type { AsksOther } from './other-helper.ts'
import type { Places } from './places.ts'
import type { CaseFiles, InputFile } from './input-files.ts'
import type { CasePictures } from './pictures.ts'
import type { LettersInFiles } from '../letter-files/look.ts'
import type { NotAttachedLetter } from '../not-attached/letters.ts'
import type { TellsPassedOn } from '../passed-on/index.ts'
import type { ConfirmsClaim } from '../their-word/told.ts'
import type { SaidOtherwise } from '../how-it-stands/index.ts'
import type { PromisedInWork } from '../promises/told.ts'
import type { WriteRights } from '../teams/rights.ts'
import type { LimitCode, StepLimits, StepUse } from './limits.ts'
import type { RulesInUse, RunTime, StepRule } from './own-tools.ts'
import type { StepSkill } from './skills.ts'
import type { ToRepair } from './model-step.ts'
import type { KnowledgeEntry, SourceText, WithheldEntry, WrittenName } from './prompt.ts'
import type { SameQuestions } from './same-questions.ts'
import type { AnswerReader } from './live-answer.ts'
import type { AnswerSource, Source } from './sources.ts'
import type { Deed } from '../claims/index.ts'
import type { ChatSummary, KeptAct, OlderMessage } from './older-messages.ts'
import type { SourceAnswers } from '../knowledge/answers.ts'
import type { AgentMemory } from '../agent-memory/index.ts'
import type { CodeDesk } from '../code/index.ts'
import type { StepMemory } from './memory-step.ts'
import type { StepCalculate } from './calculate-step.ts'
import type { Calculations } from '../calculations/index.ts'
import type { ToolOutcome } from './tool-step.ts'
import type { StepWrites, WroteFile } from './write-step.ts'
import type { LookedAt, StepSources } from './sentences-step.ts'
import type { ReadThing } from './read-here.ts'
import type { CallRoom } from './room.ts'
import type { CallsAtWork } from './calls-at-work.ts'
import type { PictureModels } from '../pictures/index.ts'
import type { WrittenFiles } from '../written-files/index.ts'
import type { TalkSheets } from '../sheets/types.ts'
import type { LetterAsk } from '../store/index.ts'
import type { StoredWorkbenches } from '../workbenches/desk.ts'
import type { RepositoryOfWork } from '../workbenches/work.ts'

/** A read or an action that the agent's file names. */
export interface StepTool {
  ref: ToolRef
  /** The name by which the model calls it: the id of its file, or with its kind when another tool of the agent has the same id. */
  name: string
  description: string
  /** JSON Schema of the input. */
  input: JsonObject
  /** For a read of documents: what they are for, and the connection as the package names it. */
  documents?: { use: DocumentUse; connection: string }
  /** For a read by an agent of another platform: the agent may answer what that one asks back, in the field `ANSWERS_QUESTION`. */
  answersQuestions?: true
  /** As people call it. */
  title?: string
  /** The connection, as people call it. */
  place?: string
  /** For a question about tables: what it can be about. The model writes a query over it. */
  asks?: Askable
  /** It can be about the tables in the files of the person too. `taken`: what those are never called, because it means something else in the package. */
  asksGiven?: { taken: readonly string[] }
  /** An action at a Git server. On a workbench with a repository of this connection, the agent has a tool of the workbench in its place (TOL-5). */
  git?: { does: GitAction; connection: string }
}

/** The files that came with an earlier message. */
export interface CameWith {
  /** Their numbers, in the order in which they came. */
  files: readonly string[]
  /** The message as it was before their names were written below it. */
  words: string
}

/** What an agent works on in a conversation (CHT-1): it answers the person in words, and not in the shape of `output`. */
export interface ChatMessage {
  /** What was said before, the oldest first. The answers of the agent name `sources` by their signs. */
  history: ReadonlyArray<{ by: 'person'; text: string; sentAt: string; /** As `from` of the message. */ from?: MessageWriter; came?: CameWith } | { by: 'agent'; text: string }>
  sources: readonly Source[]
  /** What the earlier answers have shown of their sources (SAF-5). */
  shown?: ReadonlyArray<Pick<HeldSentences, 'passages' | 'sources'>>
  /** What stands before them. Left out: nothing does. */
  older?: OlderMessages
  /** What the person says now. */
  text: string
  sentAt: string
  /** Who has written it, as the area knows them. Left out: the package does not ask for it, or nothing is known. */
  from?: MessageWriter
  /** What stands beside the chat, and what the agent may put there (TLK-1). Left out: the package gives it nothing of that. */
  sheets?: TalkSheets
}
export type MessageWriter = { name?: string; email?: string }

/** The older messages of a long conversation (CHT-5), of which the model hears no word that was said, but a summary. */
export interface OlderMessages {
  /** Names the durable steps in which the summary is made: the same for every try of the step, so it is paid once. */
  key: string
  /** The number of the message that is answered now, and of the first one that the model hears word for word. */
  turn: number
  from: number
  /** The summary that is there. */
  summary: StoredSummary | null
  /** Those that go into a summary now, the oldest first, with what a program keeps of them. */
  messages: readonly OlderMessage[]
  acts: readonly KeptAct[]
  /** The role of the model that writes it, such as `small`. Left out: that of the agent. */
  model?: string
  /** The messages of which the model hears nothing, because the package says so: the first and the last. */
  leftOut: [first: number, last: number] | null
  /**
   * Keeps a summary that goes up to this message.
   *
   * - Repeat: a run keeps one, and the same comes back.
   * - Restart: it is there, or it is not.
   * - Cancel: a conversation that was deleted takes none.
   *
   * Null: another one has come in between, such as that of the person, which counts from the next message on.
   */
  keep(summary: ChatSummary, upTo: number): Promise<{ number: number; digest: string } | null>
}
export interface StoredSummary {
  /** Null: nobody keeps it, because another one came in between. */
  number: number | null
  /** SHA-256 of the encrypted summary. */
  digest: string | null
  /** The last message that is in it. */
  upTo: number
  /** The person has corrected it, or one of those that it goes on from. */
  isCorrected: boolean
  holds: ChatSummary
}

/** What the step gives in a conversation. */
/**
 * `by`: the area has written it, and no model (SAF-4). A later answer does not hear of the message that it was for. `why`: that one is about something
 * else, or says nothing (GRD-5). Left out: it can hurt somebody.
 */
/** `held`: whether each of its sentences has a source, when the package wants that (SAF-5). */
export type ChatAnswer = { text: string; sources: AnswerSource[]; by?: 'area'; why?: 'off_topic' | 'no_sense'; held?: HeldInAnswer }
/** `became`: a person has let it go, or has taken sentences out. */
export type HeldInAnswer = SentenceShare & HeldSentences & { became: 'enough' | 'said' | 'let_go' | 'taken_out'; without: string | null }

/** A prompt of a server that belongs to the instructions of the agent. People have approved it with a sign in place of each value. */
export interface StepPrompt {
  ref: ToolRef
  title: string
  /** What its read gets: a sign for each value, so the server never sees the value itself. */
  signs: JsonObject
  /** The values, which the agent gets as data. A text says why they cannot be made out of this input. */
  values: JsonObject | string
}

/** `calledBy` and `askedBy`: it works as a helper. */
export interface AgentStepRequest extends AskedAsHelper {
  /** Unique in the run: the step's id, with the item of an `each` and the round of a `repeat`. */
  key: string
  /** What people call the step, in a question about it. */
  stepTitle?: string
  scope: RunScope
  workflowId: string
  packageName: string
  agent: {
    id: string
    /** What people call it, in a question about its answer. */
    title?: string
    role: string
    instructions: string
    prompts?: readonly StepPrompt[]
    /** A role of `models.yaml`, such as `main`. */
    model: string
    /** Exactly the reads and actions that the agent's file names. */
    tools: readonly StepTool[]
    /** Exactly the rules that it names as tools. */
    rules: readonly StepRule[]
    skills: readonly StepSkill[]
    /** What it remembers from one case for the next one. */
    memory?: StepMemory
    /** It may write programs to calculate, and how much one of them may use. */
    calculate?: StepCalculate
    /** It has a computer of its own with a shell. In a step of the kind `workbench` the step gives it the tools in place of this. */
    workbench?: Workbench
    /** The repositories on it, as the input of the agent names them. */
    repositories?: RepositoryOfWork[] | { problem: string }
    /** One of its tools gives files, so it may open them. */
    opensFiles?: true
    /** It may write files into the case. */
    writes?: StepWrites
    /** What it may put beside a chat. */
    sheets?: readonly SheetKind[]
    /** `PromptParts.isPublic` */
    isPublic?: { proof: boolean; handsOver: boolean }
    /** Every sentence of its answer needs a source. Left out: nobody looks. */
    sources?: StepSources
    /** The agents that it may ask, and how many of them work side by side. */
    team?: { helpers: readonly StepHelper[]; atOnce: number }
    /** The names of tools as the instructions write them, where the model knows them by another one. */
    writtenNames: readonly WrittenName[]
    outputSchema: JsonObject
    /** How lists stand in what its model reads and writes (STP-4). Left out: as JSON. */
    lists?: Lists
    /** Those in which it writes to people. Left out: in every one. */
    languages?: AgentLanguages
    /** An action of its package reaches telephones, so each number that it gives on is held against what it has read (docs/agents/telephone-numbers.md). */
    phones?: true
    /** The same as the package writes it: it also knows amounts, which a JSON Schema cannot compare. */
    output?: ObjectData
    maxOutputTokens: number
    /** What its file asks for in place of what the role has. The area says how far that goes. */
    temperature?: number
    topP?: number
    /** What has to hold for the connection of every model that it asks. */
    modelLabels?: readonly string[]
    limits: StepLimits
  }
  /** An action uses what this agent answers, or what decides about one does: no small model ever answers it (MDL-3). */
  decides?: true
  /** The person in whose name the agent acts, or null. */
  forPerson: string | null
  /** Who the person of the run is, for its rules. Left out: nobody, or none of them speaks of the person. */
  person?: RunPerson
  /** The approved entries of the business map that the agent needs. */
  knowledge: readonly KnowledgeEntry[]
  /** Entries that the agent's file names and that are not in use on this day. */
  withheld: readonly WithheldEntry[]
  time: RunTime
  /** When that happened which began the work, as in `RunStart`. Left out: nobody knows it. */
  happenedAt?: Time
  input: Json
  /** Not there: it works on `input`, in a workflow. */
  chat?: ChatMessage
  /**
   * What the work is about, as the workflow says it: pages that were approved for some cases only are compared with it. For a helper it is
   * the input of the agent of the workflow, because the helper's own comes from a model.
   */
  about?: JsonObject
  documents: readonly SourceText[]
  /** The files that the input names. Their text stands below it, and is read when the step begins. */
  files: readonly InputFile[]
  /** They lie on a workbench too, which the step has begun for its agent. */
  onBench?: true
  /** What the input and the documents rest on. */
  observationIds: readonly string[]
  /** Who has seen which of them before the agent, as in `ActionRequest`. */
  seenBy?: SeenBy
  /** The same. */
  pinned?: Readonly<Record<string, Json>>
  /** The package has a read for a decision, so what this agent hears from others may have been decided by documents. */
  hasDecisions: boolean
  /** When the time of the run is over. From then on the step waits for nobody and starts nothing, and ends with `overdue`. */
  until?: Date | null
  /**
   * While its model is away, the step waits for it until then, however long that is: nobody has said what else to do, so the run would fail.
   * Without it, the step fails with `model_unavailable` after four tries over about six minutes.
   */
  waitsForModel?: boolean
  /** So it waits too for whoever repairs one of these. The step fails at once with every other one, and without this with each of them. */
  waitsForRepair?: readonly ToRepair[]
  /** What a person let through already for this run, before it began. */
  allowed?: readonly ContentAllowed[]
  /** What the text of the person has to be before the agent works on it (GRD-5). Left out: anything. A helper has none, because an agent has written to it. */
  fit?: FitRules
  /** What somebody asks about their own data in what the agent works on, and people of the company have it before them (`../person-requests/asks.ts`). Left out: nothing. */
  ownData?: readonly LetterAsk[]
  /** What was promised before in the matter that the agent works on, and nothing was done since (`../promises`). Left out: nothing. */
  promised?: PromisedInWork
  /** What says that somebody was hurt, or can be, in what the agent works on, and people of the company look after it (`../danger/reports.ts`). Left out: nothing. */
  danger?: readonly Danger[]
  /** The email that began the work is written to somebody else, and our mailbox stands only in its copy (docs/agents/only-in-copy.md). Left out: nobody says so. */
  mailInCopy?: true
  /** The letter with which the run began says nothing but thanks (`../came-again/only-thanks.ts`). Left out: it says more, or nobody has written one. */
  onlyThanks?: true
  /** It had come before, word for word, and what became of it then (`../came-again/before.ts`). The actions by their titles. Left out: it had not, or nobody knows it. */
  sameLetter?: SameLetter
  /** It was looked at before, and only this part of it is for the agent. */
  onlyPart?: { topics: readonly string[]; says: string }
  /** A person waits for the answer at this moment: they hear early that a model does not answer. */
  isWatched?: boolean
  /** Reads the answer in a conversation while the model writes it, and hears of the tools, also of those of a helper. Left out: nobody does. */
  reader?: AnswerReader
  /** Hears what the model gets for the next part of its work, after the content checks, and which call of this step it is. Left out: nobody looks at it. */
  onAsked?(given: { request: ModelRequest; call: number }): Promise<void>
  /** The budgets that this agent shares with others, beside its own limits. */
  budgets?: readonly SharedBudget[]
  /** Asks agents of other packages (docs/agents/other-packages.md), for this agent and its helpers. Left out: nobody can, and the model hears it. */
  asksOther?: AsksOther
  /** Somebody tries a draft, as `FileToPrint.isTrial` says it. */
  isTrial?: true
  /** It is one of several answers to the same input, and the best one is used (FLW-6). */
  draft?: Draft
  /** Which part of a planned work this is (FLW-7). Left out: it has the whole work for itself. */
  part?: StepPart
  /** Tools that the step itself gives its agent, beside those of the package: those of its computer (SBX-4). Their calls are done one after the other. */
  own?: readonly OwnTool[]
  /** Looks at an answer that has its shape: what is wrong with it, in words for the model, which then answers once more. The same answer always gets the same. */
  accepts?(answer: Json): string | null
  /**
   * For an answer that a later step sends as it stands: its texts that are in another language than the one of whoever gets them, hold what is for
   * colleagues, or an amount that is another one than it says. `observationIds`: what the agent has read. Left out: no step sends it.
   */
  sentLater?(answer: Json, observationIds: readonly string[]): Promise<UnfinishedText[]>
  /** A person can end this work alone while others go on. Left out: only a stop holds it. */
  ends?: StepEnds
  /** What it has read besides its documents, in place of its input. For a helper: what the agent that asks it has read, because that one wrote the input. */
  readBefore?: readonly ReadThing[]
  /** What was done before this step in the same case or conversation, and what surely comes after it. Left out: nothing, or nobody holds the answer against it. */
  done?: readonly Deed[]
  /** What the workflow around this step does by itself, each action as `id title`: a letter can say what a later step does. Left out: nothing. */
  acts?: readonly string[]
  /** Whoever starts it needs to know what it has read (`AgentStepResult.things`): the agent that asks a helper, or a judge that holds its sentences against that. */
  tellsThings?: true
  /** For a helper: what others of its team ask a person too. The team is that of the first agent, with every level below it. */
  sameQuestions?: SameQuestions
  /** For a helper: the places of that team. It has one of them. */
  places?: Places
}

/** Which of the answers this one is, and what is known of those before it. */
export interface Draft {
  number: number
  most: number
  /** The best one so far, with its score and what was said about it. Null: nobody has scored one yet. */
  best: { answer: Json; score: string; said: string } | null
}

/** What the agent hears of a planned work, beside its input. */
export interface StepPart {
  /** The heading above the rule. */
  title: string
  /** What it does now and what it does not. The same for all who do the same, so that a vendor reads it for a part of the price. */
  rule: string
  /** What others have written: jobs, results, the words of a person. It is something to read, like all data. */
  data: ReadonlyArray<{ name: string; text: string }>
  /** The last sentence. */
  last: string
}

/** What an agent with a workbench needs of `StoredWorkbenches`. */
export type WorkbenchesOfAgent = Pick<StoredWorkbenches, 'whyNot' | 'act' | 'sent' | 'end'>

/** A tool that a step gives its agent. What it does, the step itself keeps in its durable steps, under `key`. */
export interface OwnTool {
  /** Under another name when the package has a tool that is called so. */
  name: string
  title: string
  description: string
  input: JsonObject
  /** What it gives is what a program of the agent has worked out, and no system has said it. Left out: it is read, as a page is. */
  gives?: 'read' | 'calculation'
  /** Rejects when the step cannot go on at all. */
  call(key: string, input: JsonObject): Promise<OwnOutcome>
}
/** `files`: what it has put into the case. The programs of the agent find it in their folder. */
export type OwnOutcome =
  | Extract<ToolOutcome, { kind: 'unknown' }>
  | (Extract<ToolOutcome, { kind: 'told' }> & { files: readonly WroteFile[] })
  /** An action of the package has to do it, with its limits, its question to a person and its record. `after`: hears what came of it. */
  | { kind: 'acts'; ref: ToolRef; title: string; input: JsonObject; ms: number; after(came: ToolOutcome): Promise<Exclude<OwnOutcome, { kind: 'acts' }>> }

/** Whether a person still wants this work. */
export interface StepEnds {
  /** Fires when they do not. */
  signal: AbortSignal
  /** Asks now, so that a program that has just begun knows it too. */
  look(): Promise<void>
  /** Asks again and again while the call runs, so that the signal fires in the middle of it. */
  during<T>(call: () => Promise<T>): Promise<T>
}

/** Finds the papers of a scan in which the values of an action or of an answer stand (#2215). */
export interface PapersOfValues {
  /**
   * `piles`: files of the case in which several papers lie one behind the other. `value`: with its true values. Null: none of them stands in one of these files.
   *
   * - Repeat: the same, as long as nobody has corrected a word that was read from a picture.
   * - Restart: it is looked up again.
   * - Cancel: it ends by itself, after the files are read.
   */
  look(scope: RunScope, piles: readonly string[], schema: DataSchema, value: JsonObject, observationIds: readonly string[]): Promise<FoundPapers | null>
  /** Of this file, with which papers nothing was done in this case, apart from those that were found now. Null: nobody can say. Repeat, restart and cancel: the same. */
  left(scope: RunScope, found: Pick<FoundPapers, 'file' | 'all' | 'parts'>): Promise<PapersLeft | null>
}
export interface FoundPapers extends OutOfPapers {
  /** Each paper of the file, in their order. Empty: there are more than anybody reads, or several files in an archive have some. */
  all: PagesOfPaper[]
}

/** Finds the sentences of an answer that say that we have promised something, where only somebody else says so (#2215). */
export interface ConfirmedPromises {
  /**
   * `observationIds`: what the agent has read.
   *
   * - Repeat: the same, as long as nobody of ours has said more about it.
   * - Restart: it is looked up again.
   * - Cancel: it ends by itself, after what was said in the case is read.
   */
  unfounded(scope: RunScope, texts: readonly WrittenText[], observationIds: readonly string[]): Promise<Unfinished[]>
}

/** Finds the sentences of an answer that give something at our cost which nothing of ours allows (docs/agents/what-an-agent-gives-away.md). */
export interface FindsGrants {
  /** As `unfounded` of `ConfirmedPromises`. `told`: what the company has told the agent. `isVisitor`: whoever talks with it is nobody of the company. */
  unallowed(scope: RunScope, texts: readonly WrittenText[], asked: { observationIds: readonly string[]; told: readonly string[]; isVisitor: boolean }): Promise<Unfinished[]>
}

/** Finds the sentences of an answer that say that somebody has paid, or that something is back, when only they say so (docs/agents/their-word.md). */
export interface HoldsTheirWord {
  /** As `unfounded` of `ConfirmedPromises`. `told`: what the company has told the agent. */
  inTexts(texts: readonly WrittenText[], asked: { scope: RunScope; observationIds: readonly string[]; told: readonly string[] }): Promise<ConfirmsClaim[]>
}

/** Finds the sentences of an answer that say that something stands otherwise than the records say it (docs/agents/how-it-stands.md). */
export interface HoldsHowItStands {
  /** As `unfounded` of `ConfirmedPromises`. `told`: what the company has told the agent. `acts`: what the workflow around it does by itself. */
  inTexts(texts: readonly WrittenText[], asked: { scope: RunScope; observationIds: readonly string[]; told: readonly string[]; acts: readonly string[] }): Promise<SaidOtherwise[]>
}

/** Finds the sentences of an answer that speak of a photo or a receipt as if it were here, when it did not come with the letter that says so (docs/agents/not-attached.md). */
export interface FindsNotAttached {
  /** The sentences of these letters for which no file has come to the case since. `isTalk`: a file of before can be the one that they mean. */
  stillWithout(letters: readonly NotAttachedLetter[], asked: { scope: RunScope; isTalk: boolean }): Promise<string[]>
  /** As `unfounded` of `ConfirmedPromises`. `known`: letters of the conversation, or of the input, that the step has looked at. */
  inTexts(texts: readonly WrittenText[], asked: { scope: RunScope; observationIds: readonly string[]; known?: readonly NotAttachedLetter[] }): Promise<Unfinished[]>
}

export interface AgentStepServices {
  ctx: DurableContext
  models: ModelClient
  /** Looks at everything before a model gets it, and hides what the area hides (SHP-3). */
  content: ContentChecks
  /** For an area that wants a person to decide whether a kind of value may go to a model. */
  questions: Questions
  gateway: ActionGateway
  /** Whether a rule may decide now. An action asks the same at the gateway. */
  rules: RulesInUse
  record: RunRecord
  stops: Stops
  /** Who may change what in a case. An agent hands its right over to a helper for one call. */
  rights: Pick<WriteRights, 'give' | 'takeBack'>
  budgets: Budgets
  /** The budgets of the area that are asked before each call of a model. Left out: none is. */
  room?: CallRoom
  /** Keeps each call of a model while it is on its way, so that a run that is canceled in its middle does not lose it. Left out: nobody does. */
  callsAtWork?: CallsAtWork
  /** What people have said about approved sources that disagree. */
  sources: SourceAnswers
  /** The files that people gave with an answer in this case. */
  files: CaseFiles
  /** Looks for what people of the company have to know in the letters that came as files (`../letter-files`). Left out: nobody looks. */
  letters?: Pick<LettersInFiles, 'look'>
  /** Out of which papers of a scan the values of its answer are. Left out: nobody looks. */
  papers?: PapersOfValues
  /** Whether its answer confirms a promise that only somebody else speaks of. Left out: nobody looks. */
  confirmed?: ConfirmedPromises
  /** Whether its answer gives something at our cost that nothing of ours allows. Left out: nobody looks. */
  grants?: FindsGrants
  /** How those write who write to this area: whether 03/04/2027 is 3 April, and 1.234 more than a thousand. Left out: nobody has said it. */
  writtenHere?: (areaId: string) => WrittenHere
  /** Whether its answer says that something is so of which only somebody outside says that. Left out: nobody looks. */
  theirWord?: HoldsTheirWord
  /** Sentences of an answer about how something stands, held against the records. Without it nobody looks. */
  howItStands?: HoldsHowItStands
  /** Whether a letter speaks of a file that did not come, and its answer of what is in it. Left out: nobody looks. */
  notAttached?: FindsNotAttached
  /** Says whose letter it is that a colleague has passed on. Left out: nobody does. */
  passedOn?: TellsPassedOn
  /** Where a telephone number is at home that says no country. Left out: nobody looks at the numbers that an agent gives on. */
  telephones?: Pick<Telephones, 'homeOf'>
  /** The same files as pictures, for a model that can see. Without it, and in an area that does not allow it, an agent reads only their text. */
  pictures?: CasePictures
  /** Says by meaning to which topics a text belongs, for an area without a model `judge`. Left out: nobody can. */
  topicsByMeaning?: TopicsByMeaning
  /** What agents remember from one case for the next one. */
  memory: AgentMemory
  /** The folder, the box and the place for the files of the programs that an agent writes. Left out: no program runs, and the model hears it. */
  calculations?: Calculations
  /** For an agent with a computer of its own (TOL-4). Left out: its steps fail before a model is asked. */
  workbenches?: WorkbenchesOfAgent
  /** The sealed boxes, for the programs of skills. Without them such a program can be read, and does not run. */
  code?: CodeDesk
  /** Makes the files that an agent writes, and keeps them for the case. Left out: none is written, and the model hears it. */
  writtenFiles?: WrittenFiles
  /** The models that make pictures for agents. Left out: none is made, and no agent has a tool for it. */
  pictureModels?: PictureModels
  /** Hears of what went wrong beside the work, such as an answer that could not be shown while it came. The work goes on. */
  onProblem?(what: 'answer_not_shown', error: unknown): void
}

export type AgentStepFailure =
  | LimitCode
  | Exclude<ModelFailure, 'too_long' | 'stopped' | 'canceled'>
  /** The provider could not answer, also not after several tries over some minutes. Only of a step that does not wait for it (`waitsForModel`). */
  | 'model_unavailable'
  /** The messages are longer than the model can read. */
  | 'step_too_large'
  /** The answer did not fit the output schema, also not after two repairs. */
  | 'answer_invalid'
  /** It had to decide by approved sources, and none says it, or two disagree and nobody has said which one is right (KDL-5). */
  | 'not_known'
  /** The answer was cut at its highest length, also after two repairs. */
  | 'answer_cut'
  /** The rules of the area do not let a value go to a model, or a person said no to it. */
  | 'content_refused'
  /** An action was started and nobody knows its result. A person has to look before the work goes on. */
  | 'action_unknown'
  /** A prompt of its instructions cannot be used: the server has changed it, does not answer, or may not be used. */
  | 'prompt_refused'
  /** The person who asked has stopped the answer. */
  | 'not_wanted'
  /** It made the same call again and again, also after it was told that nothing new comes. Or it asked a helper the same three times, and nothing new came in between. */
  | 'in_circles'
  /** Too few sentences of the answer have a source, and no person has let it go on (SAF-5). */
  | 'not_sourced'
  /** What came in belongs to none of the topics that the agent speaks about (GRD-5). Its model was not asked. */
  | 'off_topic'
  /** By what came in nobody means anything: random letters, the same again and again (GRD-5). No model was asked. */
  | 'no_sense'
  /** The agent has a workbench, and here is none: the settings do not turn it on, no service makes its box, or the area does not allow what it would reach (TOL-4). */
  | 'no_workbench'
  /** The data of the case was deleted while the agent worked with it. */
  | 'data_deleted'
  /** The time of the run was over. What was under way came to its end. */
  | 'overdue'

/** What is odd in an answer, and only whoever was given the same texts can see it. */
export type OddInText = Extract<UnfinishedKind, 'signed' | 'human' | 'form_of_you' | 'other_day' | 'other_number' | 'other_clock'>

export type AgentStepResult = {
  use: StepUse
  costUsd: Decimal
  /** Every message of the step, in order: what the model was told, what it said and what the tools answered. */
  messages: ModelMessage[]
  /** Everything the model saw in this step, by the numbers of the observations. The output rests on all of it (KDL-4). */
  observationIds: string[]
  /** The receipts of the actions that were done, in the order of the answers. */
  receipts: string[]
  /** The models that have answered, by their exact names and by the versions that the vendors named. Also those of its helpers. */
  models: string[]
  /** The text of the files that its input names, as the model got it. */
  read: readonly SourceText[]
  /** What it has read that a sentence can rest on. Empty when nobody needs it. */
  things: readonly ReadThing[]
  /** What it has done itself, and what its helpers have done for it, in this order. */
  deeds: readonly Deed[]
  /** The actions that its helpers and theirs have done, by the names of their tools. */
  helpersDid: readonly string[]
  /** Telephone numbers, accounts, addresses and links in its answer that stand in nothing that it was given (docs/agents/unfinished-letters.md). */
  nowhere: readonly string[]
  /**
   * "Herr Kim" in its answer, when nothing that it was given says so. `read`: what there says the other. With `kind`, as whom it signs: a name that stands
   * nowhere, or the one of the reader, and that it is a human being. `form_of_you`: "du" in place of "Sie". `other_day`, `other_number`, `other_clock`: what
   * the reader takes for something else, with `is` for what. Left out: there is none.
   */
  salutations?: readonly { kind?: OddInText; written: string; read?: string; is?: string | null; inField?: boolean }[]
  /** The addresses of its answer that it has read nowhere, when it stayed with them after it had heard of it. Left out: there is none. */
  unread?: readonly UnreadAddress[]
} & (
  /** `sentences`: whether they have a source, when that was looked at. */
  | { kind: 'done'; output: Json; sentences?: LookedAt }
  /** `attemptId` is set for `action_unknown`. */
  /** `harms`: what can hurt people in the messages, when the area did not let them go to a model for that. */
  /** `says`: with `off_topic` and `no_sense`, what whoever has written the text reads in place of an answer. Left out: that it was not taken. */
  | { kind: 'failed'; code: AgentStepFailure; message: string; attemptId: string | null; harms?: readonly HarmFinding[]; says?: string }
)
