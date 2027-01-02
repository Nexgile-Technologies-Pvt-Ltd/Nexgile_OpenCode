import type { InformationClass } from './classes.ts'
import type { BoxLanguage, BoxLimit, BoxLimits, BoxTimes, BoxWay, CodeRefusal } from './boxes.ts'
import type { ApprovalDecision } from './approvals.ts'
import type { BesideFinding, CheckFinding, ContentFinding, ContentGap, ContentMark, ContentPlace, HarmFinding, Judging } from './content.ts'
import type { LeftOut, SourceDocument } from './documents.ts'
import type { WayStep } from './questions.ts'
import type { TextFits } from './fit.ts'
import type { BenchImage, PackageKind } from './benches.ts'
import type { ComputerReason } from './computers.ts'
import type { Decimal, Json, JsonObject, Time } from './json.ts'
import type { ModelMeasured, ModelName, ModelUsage, RequestLevel } from './model.ts'
import type { Problem, ToolRef } from './scope.ts'
import type { AskShare, BelowLeast, CheckedSentences, DeedShare, HeldAsk, SentenceShare } from './sentences.ts'
import type { CameBackWhy, ExchangeMark, KeptOtherwise, LeavesRecord, ReadUse } from './tools.ts'

/**
 * What can happen in a run. The run record (RTM-8) keeps these events, the Console shows them, and the tests of a package read them.
 *
 * `v` is the version of the form of one type. An event is never changed after it was written, so old versions stay readable: a new field
 * that an old event lacks, or another meaning, is a new `v` beside the old one.
 */
export type RunEvent =
  | RunStarted
  | RunStartedWithHeaders
  | RunStartedWithChoices
  | FileGiven
  | FileCame
  | FileSent
  | FileFetched
  | FilePlaced
  | FileTakenAway
  | FileDeleted
  | FileMade
  | FileWritten
  | FileNotWritten
  | SheetMade
  | FileRead
  | FileReadWhole
  | FileRows
  | ProtectUsed
  | FileCorrected
  | FilePageRead
  | FilePieceCorrected
  | FileReadingAsked
  | FileShown
  | FileUnlocked
  | ListsSent
  | ListsRead
  | StepStarted
  | StepFinished
  | StepRetried
  | RunRepeated
  | RunTriedAgain
  | RunSettled
  | StepsTaken
  | AnswersPinned
  | HelperAsked
  | RuleDecided1
  | RuleDecided2
  | RuleDecided3
  | AnswerScored
  | PlanMade
  | JobAsked
  | JobStopped
  | PlanTold
  | PlanEnded
  | MemoryUsed
  | MemoryUsed2
  | MemoryProposed
  | KeptFound
  | KnowledgeKept
  | SourcesCompared
  | SentencesCheckedAlone
  | SentencesCheckedWithDeeds
  | SentencesCheckedOfAction
  | SentencesCheckedWithAsks
  | FitChecked
  | CodeAsked
  | CodeEnded
  | CodeEnded2
  | CodeKept
  | ComputerOpenedNow
  | ComputerOpenedThere
  | ComputerActed
  | ComputerTaken
  | ComputerGivenBack
  | ComputerEnded
  | WorkbenchOpened
  | WorkbenchDid
  | WorkbenchLoaded
  | WorkbenchTaken
  | WorkbenchGivenBack
  | WorkbenchEnded
  | WorkbenchFolderDeleted
  | ModelCalled
  | ModelThought
  | ModelLevelSaid
  | ActionAsked
  | ActionDone
  | ResultsLeft
  | ActionRefused
  | ActionFailed
  | ActionUnknown
  | ActionLookedFor
  | ActionCameBack
  | ActionPutOff
  | ActionLetOut
  | ApprovalAsked
  | ApprovalSaid
  | ApprovalTakenBack
  | ApprovalDecided
  | QuestionAsked
  | QuestionAnswered
  | OutsideAsked
  | OutsideSent
  | OutsideOpened
  | OutsideAnswered
  | OutsideEnded
  | ContentChecked
  | DatabaseAsked
  | DatabaseAskedInPart
  | DatabasePutTogether
  | DatabasePutTogetherOverMap
  | DatabasePutTogetherWithPartners
  | OtherAgentTold
  | OtherAgentAnswered
  | ConversationHeard
  | CaseCameAgain
  | CaseCameWithThanks
  | CaseCameTwice
  | CaseLookedAt
  | CaseGivenOut
  | CaseGivenOutWithNote
  | CaseKeptBack
  | CaseClassed
  | CaseClassAsked
  | CaseClassDecided
  | TextTranslated
  | RunStopped
  | RunPausedUntil
  | RunContinued
  | RunFinished

export type RunEventType = RunEvent['type']

/** Who stopped an action before it left, or said no to it. */
export const PROBLEM_SAID_BY = ['gateway', 'system', 'stop'] as const

/**
 * A problem as the record has it. Its words and its details can quote what came in, or what a person typed: they are personal data of the case
 * and go with it. The code, and who said it, stay.
 */
export interface RecordedProblem extends Problem {
  by: (typeof PROBLEM_SAID_BY)[number] | null
}

export function recordedProblem(problem: Problem): RecordedProblem
export function recordedProblem(problem: Problem | null): RecordedProblem | null
export function recordedProblem(problem: Problem | null): RecordedProblem | null {
  if (problem === null) return null
  const { code, message, details } = problem
  const said = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.by : null
  return { code, by: PROBLEM_SAID_BY.find((by) => by === said) ?? null, message, ...(details === undefined ? {} : { details }) }
}

interface RunStarted {
  type: 'run.started'
  v: 1
  workflow: string
  startedBy: { kind: 'person' | 'schedule' | 'event' | 'api' | 'workflow'; id: string; /** Of a run that a flow of another package has started: that package. */ package?: string; /** Of a run in which an agent answers one of another package: the agent that asked. */ agent?: string }
  input: Json
}
/** Newer: with the headers of its start that go to the systems which it calls (`pass_on`). */
interface RunStartedWithHeaders extends Omit<RunStarted, 'v'> {
  v: 2
  /** By names in small letters. Mostly there are none. They are personal. */
  headers: Record<string, string>
  /** Only of runs that began in the last two days of 2026. Since then such a run has version 3. */
  connections?: Record<string, string>
  /** The releases of other packages that this run and all below it take. Only of a run that no other one has started. Left out: it uses none. */
  uses?: Array<{ package: string; /** As the package writes it: `^3.2`. */ range: string } & ({ version: string; digest: string; problem?: undefined } | { /** There was none. */ problem: string; version?: undefined; digest?: undefined })>
}
/** With choices of the area, which a version of the Runtime from before 1 January 2027 does not know. Without any, version 2 is written. */
interface RunStartedWithChoices extends Omit<RunStartedWithHeaders, 'v' | 'connections'> {
  v: 3
  /** The choice with which it works, for each connection as the package calls it: `{ supplier: 'south' }` (`../connection-choices`). */
  connections: Record<string, string>
}

/** A file with which the run began (FIL-1), one event for each. An event of its own says when an agent reads one. */
interface FileGiven1 {
  type: 'file.given'
  v: 1
  file: string
  /** Of the input: `invoice`, or `papers.2` for the second one of a list. */
  field: string
  name: string
  /** By a look into the file: `application/pdf`. */
  mediaType: string
  size: number
  /** SHA-256 of the file. */
  digest: string
  /** The program that found no virus in it. Null: the area names none, so nobody has looked for viruses. */
  lookedBy: string | null
}

/** Newer: also a file to which somebody has handed in a link (STP-7). */
interface FileGiven2 extends Omit<FileGiven1, 'v' | 'digest'> {
  v: 2
  /** SHA-256 of the file. Null: it stays where it is, so nobody has read all of it. `link.version` is what tells it from every other version then. */
  digest: string | null
  /** Null: somebody has handed in the file itself. */
  link: {
    /** As the settings of the area name it, and as people called it then. */
    place: string
    title: string
    connection: string
    /** Below the place, as people read it there. */
    path: string
    /** What the system calls this version of the file. When it says something else, nothing more is read. */
    version: string
    /** Its bytes are not here: each reading asks the system for the part that it needs. */
    stays: boolean
    /** The system looks for viruses, as an administrator has said. */
    looksItself: boolean
  } | null
}

type FileGiven = FileGiven1 | FileGiven2

/** A file that came with the answer of a system (OPN-3), such as an agent of another platform. It belongs to the run from then on. */
interface FileCame {
  type: 'file.came'
  v: 1
  requestKey: string
  connection: string
  file: string
  /** Where its number stands: `ask-freight.files.1` for the first one that this read has brought. */
  field: string
  name: string
  mediaType: string
  size: number
  digest: string
  /** As in `file.given`. */
  lookedBy: string | null
}

/** A file of the case that a call hands over to a system (CNX-5), written down before anything leaves: once for each call and file. */
interface FileSent {
  type: 'file.sent'
  v: 1
  requestKey: string
  connection: string
  file: string
  name: string
  mediaType: string
  size: number
  digest: string
  /** A link to it went with the call, and opens it until then. Not there: only its bytes went. */
  until?: Time
}

/** The system behind a connection has opened a file by the link that it was given (FIL-5), one event for each time. `file.sent` has `until` then. */
interface FileFetched {
  type: 'file.fetched'
  v: 1
  requestKey: string
  connection: string
  file: string
}

/** A file of the case is in another system now, by the word of the system (FIL-5), once for each call and file. Also when that is found out later. */
interface FilePlaced {
  type: 'file.placed'
  v: 1
  requestKey: string
  connection: string
  /** What kind of system it is: `sharepoint`. */
  kind: string
  file: string
  /** What the system calls it by. `file.taken_away` has the same. */
  there: string
  /** Either the folder below the one of the connection, "/" for that one itself, or the table and the number of the record that has it. */
  folder: string | null
  table: string | null
  record: string | null
  /** Its name there. */
  name: string
  /** Where a person opens it there. */
  address: string | null
  /** False: it has taken the place of another one, or it was there already. */
  isNew: boolean
}

/** An action has taken a file away in another system (FIL-5), whoever had put it there. */
interface FileTakenAway {
  type: 'file.taken_away'
  v: 1
  requestKey: string
  connection: string
  kind: string
  there: string
}

/**
 * A file of the case is deleted here, after the case was over (FIL-7): its bytes, and every copy of its text. Who did it is the actor. This event and the
 * one with which the file came are all that is left of it.
 */
interface FileDeleted {
  type: 'file.deleted'
  v: 1
  file: string
  name: string
  size: number
  /** `person`: somebody has deleted it, and says why in `reason`. `time`: it was kept for `days` after the end of its case. */
  because: 'person' | 'time'
  reason: string | null
  days: number | null
  /** Of a PDF that went along: the file of which it was made. */
  madeFrom: string | null
}

/** A file that a program of an agent has written, such as a chart or a table, belongs to the case from now on (SBX-3), one event for each. */
interface FileMade {
  type: 'file.made'
  v: 1
  step: string
  /** That of the program: its `code.asked` has the text. */
  requestKey: string
  file: string
  name: string
  /** By a look into the file: `image/png`. */
  mediaType: string
  size: number
  /** SHA-256 of the file. */
  digest: string
  /** The program that found no virus in it. Null: the area names none. */
  lookedBy: string | null
  /** The file of this step that had the same name, and in whose place this one is now. */
  replaces: string | null
}

/** The Runtime wrote a file from data (FIL-4), for a step of a workflow or for an agent. It belongs to the case. */
interface FileWritten1 {
  type: 'file.written'
  v: 1
  step: string
  file: string
  /** With the signs of what the area hides, as everywhere in the record. */
  name: string
  mediaType: string
  size: number
  /** SHA-256 of the file. */
  digest: string
  /** The program that found no virus in it. Null: the area names none. */
  lookedBy: string | null
  /** A file with the name of an earlier one in this case is its next version. Counted from 1. */
  version: number
  /** False: the version is one of before, because this file would have been the same, byte for byte. */
  isNew: boolean
  /** The template of the package that was filled. Null: it was written from a text or from a list. */
  template: string | null
  /** Of a PDF: the file that it was made of. */
  madeFrom: string | null
}

/** It says of a picture which model made it (FIL-6). A picture is a file of the case, as every other one that the Runtime writes. */
interface FileWritten2 extends Omit<FileWritten1, 'v'> {
  v: 2
  /** Null: no model drew it. */
  drawn: {
    connection: string
    model: string
    width: number
    height: number
    /** The words that went to the model, after the rules of the area have looked at them. Null: the picture is of an earlier run of the case, whose record has them. */
    words: string | null
  } | null
}

type FileWritten = FileWritten1 | FileWritten2

/** A file of JSON was not written, because what it was to hold does not fit the shape that the package says (BLD-5). What came is kept for people to look at, and nothing gets it. */
interface FileNotWritten {
  type: 'file.not_written'
  v: 1
  step: string
  /** What came, with all that does not fit. The next one of this step with the same name takes its place. */
  file: string
  /** With the signs of what the area hides, as everywhere in the record. */
  name: string
  /** So many values do not fit, up to 50. */
  misfits: number
}

/** An agent has put something beside a chat, or made its next version (TLK-1). What stands in it lies with the conversation, and the record names it alone. */
interface SheetMade {
  type: 'sheet.made'
  v: 1
  step: string
  /** Which sheet of the conversation, and which version of it. Both are counted from 1. */
  sheet: number
  version: number
  kind: 'page' | 'chart' | 'table' | 'document' | 'diagram' | 'picture' | 'code'
  /** The version that it was made from. Null: it is the first one. */
  basedOn: number | null
  /** Bytes of its content. */
  size: number
  /** SHA-256 of the encrypted content. */
  digest: string
}

/** The text of the pictures in a file was recognised, so that an agent can read it (FIL-2), once for each file. The words themselves lie with the file. */
interface FileRead {
  type: 'file.read'
  v: 1
  file: string
  /** Pages of which an agent gets the text, and the words on them. */
  pages: number
  words: number
  /** The words that are not sure. An agent hears which ones they are. */
  unsure: number
  /** Pages on which something stands that nobody could read. */
  unread: number
}

/**
 * An agent has got a file, or heard why it cannot be read (FIL-3), once for each file: what is in it and what of it is not in the text, in numbers. What
 * stands in the file is not here. Version 1 came for files with pictures alone.
 */
interface FileReadWhole {
  type: 'file.read'
  v: 2
  file: string
  /** Null: the agent has its text. Otherwise why there is none: `password`, `damaged`, `old_office`. */
  why: string | null
  /** `pages`, `sheets`, `rows`, `formulas`, `slides`, `notes` or `files`, and how many. */
  holds: Array<{ what: string; count: number }>
  /** What the reader has noticed, by its code: `hidden_sheets`, `pictures` that have no text, `cells_left_out`. */
  noticed: Array<{ code: string; count: number }>
  /** What a program has recognised in the pictures. Null: it has none. */
  recognised: { pages: number; words: number; unsure: number; unread: number } | null
}

/** A step has worked with a key of the area (STP-1): the record says with which one and on how much, and never on what. */
interface ProtectUsed {
  type: 'protect.used'
  v: 1
  step: string
  does: 'encrypt' | 'decrypt' | 'sign' | 'check'
  /** `aes-256-gcm`, `openpgp`. */
  way: string
  /** The names of the keys with their numbers: `north-pgp.5f0c93ab12de7781`. For whom something is encrypted, with which it is opened, or whose signature is right. */
  keys: string[]
  /** The keys whose signature is inside what was encrypted or opened. Not there: it is not signed, or nobody has asked whose it is. */
  signers?: string[]
  /** How many values. Null: it was a file. */
  count: number | null
  file: string | null
  /** Of a signature that was checked. */
  valid: boolean | null
  /** Why it does not count: `changed`, `unknown_key`. */
  why: string | null
}

/** A step has taken the rows of a table in a file as data (FIL-3). They are in what the step gives, and not here. */
interface FileRows {
  type: 'file.rows'
  v: 1
  step: string
  file: string
  /** The name of the result that holds them. */
  result: string
  /** The name of the sheet or its number, as the package says it. Null: the first one. */
  sheet: string | null
  rows: number
}

/** A person has looked at a word that was recognised in a picture (FIL-2). Agents read it as it is `now` from then on. `was` and `now` are the same when it was read rightly, and `now` is empty when no word stands there. */
interface FileCorrected {
  type: 'file.corrected'
  v: 1
  file: string
  page: number
  /** The place of the word on its page, in the order in which a person reads. The first one is 1. */
  word: number
  was: string
  now: string
}

/** A person has looked at a thing that was found on a page (BLD-4): agents read it as it is `now`. Null: nothing stands there. */
interface FilePieceCorrected {
  type: 'file.piece_corrected'
  v: 1
  file: string
  page: number
  /** Its place in the list of the page. The first one is 1. */
  piece: number
  /** `handwriting`, `table`, `formula`, `chart`, `stamp`, `signature`, `picture`, `tick` or `print`. */
  kind: string
  was: JsonObject
  now: JsonObject | null
}

/** A person has said for a file how much is read on its pages that are pictures (BLD-4), or wants one page read with everything on it. So many pages are read next. */
interface FileReadingAsked {
  type: 'file.reading_asked'
  v: 1
  file: string
  /** `text`, `everything` or `itself`, for the whole file from now on. Null: only for `page`. */
  level: string | null
  page: number | null
  pages: number
}

/**
 * Everything on a page that is a picture was looked for (BLD-4): what is written by hand, charts, stamps and more. `reader`: `here` for the small models of
 * this machine, so nothing left it. Else the role of the model in the settings of the area, and the picture of the page went to `model`.
 */
interface FilePageRead {
  type: 'file.page_read'
  v: 1
  file: string
  page: number
  reader: string
  /** The connection and the name of the model or of the service. Null: `here`. */
  model: string | null
  /** So many things were found, and so many of them a person should look at. */
  pieces: number
  unsure: number
  /** `too_much`, `broken`, `not_allowed` or `away`. Null: it was read. */
  why: string | null
  /** With what was paid for an answer that nobody could use. */
  costUsd: Decimal
}

/** A file that opens only with a password is open for the work (docs/agents/locked-files.md). The password stands nowhere, and what goes out is the file with its lock. */
interface FileUnlocked {
  type: 'file.unlocked'
  v: 1
  file: string
  name: string
  /** `own`: with one that the area has written down. `typed`: somebody has typed it in, or a program has sent it. `read`: an agent has read it, such as in a second email. */
  how: 'own' | 'typed' | 'read'
  /** The name of the secret of the area. Null: it was none of the area. */
  named: string | null
  /** Of the agent that has read it. */
  step: string | null
  /** An archive in which a file has another password still. */
  isPartly: boolean
}

/** The model of an agent has got pages of a file as pictures (FIL-2). Once for each file and step, and once more when something about it has changed. */
interface FileShown {
  type: 'file.shown'
  v: 1
  step: string
  file: string
  pages: number[]
  /** Those of them on which no program could read everything that stands there. */
  unread: number[]
  /** So many words were covered in black. */
  covered: number
}

/** Lists that a model has read, by an agent that wants them in a short form (STP-4). Once for each call that has a new one, or one in that form. */
interface ListsSent {
  type: 'lists.sent'
  v: 1
  step: string
  /** Those that no call before had, at the places where the agent does not want JSON: where they stood, what they are, what the agent says about lists at that place, how many entries the longest table in each has, and about how many tokens it has and would have as JSON. */
  lists: Array<{ place: 'input' | 'tools' | 'knowledge'; source: string; setting: 'table' | 'itself'; rows: number; form: 'json' | 'table'; tokens: number; asJson: number }>
  /** So many lists the whole call had, and their tokens. */
  of: number
  tokens: number
  asJson: number
  /** What the tokens between the two would have cost in this call. Null: nobody has set a price for the model. */
  savedUsd: Decimal | null
  /** The names of the fields in `lists`, in the order in which the model read them. The values stand in the events of the tools, in another order. */
  order: string[]
}

/** An answer of an agent came in the short form (STP-4). `isRead` false: it was not written as that form has to be, and the model was asked again. */
interface ListsRead {
  type: 'lists.read'
  v: 1
  step: string
  /** What the agent says about its own answer. */
  setting: 'table' | 'itself'
  /** The lists of the answer, by their field, each with as many entries as it says itself. */
  lists: Array<{ field: string; rows: number }>
  isRead: boolean
}

interface StepStarted {
  type: 'step.started'
  v: 1
  /** The key of the step in this run: its id, with the item of an `each` and the round of a `repeat`. */
  step: string
  kind: string
}

interface StepFinished1 {
  type: 'step.finished'
  v: 1
  step: string
  result: 'done' | 'failed' | 'skipped' | 'canceled'
  output: Json
  problem: Problem | null
  /** What the output rests on. */
  observationIds: string[]
}

interface StepFinished2 extends Omit<StepFinished1, 'v' | 'problem'> {
  v: 2
  problem: RecordedProblem | null
}

type StepFinished = StepFinished1 | StepFinished2

/**
 * A person let the step that ended a run have its attempts once more. It comes after `run.finished` with `failed`: the run goes on from
 * this step, and ends with another `run.finished`.
 */
interface StepRetried {
  type: 'step.retried'
  v: 1
  step: string
  person: string
  reason: string
}

/**
 * A person repeats a run from one of its steps, as a run of its own in the same case (FLW-10). It stands in the record of both: in that of the run
 * before it comes after the end, and in that of the new run it is the first event.
 */
interface RunRepeated {
  type: 'run.repeated'
  v: 1
  /** The run before, and the new one. */
  run: string
  as: string
  /** The key of the step from which the new run begins, and that of the step in the run which this one has started, and so on. */
  from: string[]
  person: string
  reason: string
  /** The fields that this step gets with another value than before. The values stand in the record of the new run. */
  changed: string[]
  /** What this step gets in place of what the package says. Null: what the package says, and in the record of the run before. */
  input: JsonObject | null
}

/**
 * A person has looked at a run that ended in the middle, and nothing is left to do there: what it has done in other systems may stay or was taken back, and somebody has done the
 * rest by hand or nobody needs it. It comes after the end, once in a run. From then on no step of the run is tried again.
 */
interface RunSettled {
  type: 'run.settled'
  v: 1
  person: string
  reason: string
}

/**
 * A run that failed is tried again as a whole, because its start says so (STP-5): by itself, or because a person did not want to wait (the actor). It
 * stands in the record of both, as `run.repeated`.
 */
interface RunTriedAgain {
  type: 'run.tried_again'
  v: 1
  /** The run before, and the new one. */
  run: string
  as: string
  /** The keys of the step with which it goes on, as in `run.repeated`. Empty: it begins at the beginning. */
  from: string[]
  /** Which one it is: 2 for the first one after the first run. */
  number: number
}

/** A run that repeats another one has the results of these steps from it, and has not done them itself. */
interface StepsTaken {
  type: 'steps.taken'
  v: 1
  run: string
  steps: Array<{ step: string; kind: string; result: 'done' | 'failed' | 'skipped'; observationIds: string[] }>
}

/**
 * Somebody tries a draft with pinned answers (FLW-10): these steps of the run are not done, and these systems are not asked. What they give stands
 * where it always does, in `step.finished` and `action.done`.
 */
interface AnswersPinned {
  type: 'answers.pinned'
  v: 1
  /** The places of the steps, such as `check/2`, or `pay>check` in the run that the step `pay` starts. */
  steps: string[]
  /** The reads of the package. */
  reads: string[]
}

/**
 * An agent hands a task over to a helper of its team. The helper then works in a step of its own, with `step.started` (kind `helper`) and
 * `step.finished`: a call that was refused has them too. Who asked is the actor of this event.
 */
interface HelperAsked {
  type: 'helper.asked'
  v: 1
  /** The key of the helper's step: that of the agent that asks, the helper and the number of the call, such as `assess/payments/1`. Of another package: `assess/credit-check.expert/1`. */
  step: string
  /** Of another package: `credit-check/expert`. */
  helper: string
  input: JsonObject
  /** The objects of the business map that the helper may change until it answers. The right to it comes back then. */
  handsOver: string[]
}

/** A rule of the package decided something. Which version of the rule it was says the release of the run. */
interface RuleDecided1 {
  type: 'rule.decided'
  v: 1
  step: string
  rule: string
  by: 'expressions' | 'table' | 'person'
  /** The row of the table that decided, or `otherwise`. Null when no table decided, and when several rows did it together. */
  row: string | null
  /** Who decided, for a rule that a person decides. */
  person: string | null
  input: JsonObject
  output: JsonObject
}

/** Newer: a table in which several rows may fit. */
interface RuleDecided2 extends Omit<RuleDecided1, 'v' | 'by' | 'person'> {
  v: 2
  by: 'table'
  person: null
  /** Those that did, in the order in which they count. */
  rows: string[]
  /** What each of them gave, where the output does not show it: the numbers of a sum. Null for a list and for a number of rows. */
  gives: JsonObject[] | null
}

/** Newer: a table with variants. */
interface RuleDecided3 extends Omit<RuleDecided2, 'v' | 'rows'> {
  v: 3
  /** The variant that decided. Null: the basis did, because no variant has the value of this case. */
  variant: string | null
  /** As above. Null for a table in which one row decides. */
  rows: string[] | null
}

/** What one judge said about an answer, on its own scale. */
export interface JudgeSaid {
  judge: string
  result: number
  least: number
  most: number
  reason: string
}

/**
 * A planner has written a plan, or has looked at one and changed it (FLW-7). Each version is an event of its own. What becomes of the jobs says
 * `job.asked`, with the `step.finished` of its worker.
 */
interface PlanMade {
  type: 'plan.made'
  v: 1
  step: string
  /** Counted from 1. */
  version: number
  /** Why it is as it is, and from the second one on: why it was changed. */
  why: string
  /** The planner says that nothing more has to be done. Then `jobs` is empty, and what nobody had begun is not done. */
  enough: boolean
  missing: string[]
  /** What has to be done from now on. `parts`: the shares for one worker each; empty, when one does all of it. */
  jobs: Array<{ id: string; title: string; what: string; parts: string[]; needs: string[]; tools: string[] }>
}

/** A worker begins with one share of a job. How it ended says the `step.finished` with the same step. */
interface JobAsked {
  type: 'job.asked'
  v: 1
  /** The key of the worker's own step: `offer/workers/12`. */
  step: string
  /** The key of the step that plans. */
  plan: string
  version: number
  job: string
  /** Empty: all of the job. */
  part: string
  /** The tools that it may use, by their names in the package. */
  tools: string[]
}

/** A person has stopped one worker. The others go on. */
interface JobStopped {
  type: 'job.stopped'
  v: 1
  step: string
  person: string
}

/** A person has said something to the planner while the work goes on. No other worker begins, and the planner looks at its plan once more. */
interface PlanTold {
  type: 'plan.told'
  v: 1
  step: string
  person: string
  words: string
}

/** Nobody works on the plan any more, and what is there is put together. */
interface PlanEnded {
  type: 'plan.ended'
  v: 1
  step: string
  version: number
  stopped: 'enough' | 'rounds' | 'budget' | 'time' | 'planner'
  complete: boolean
  missing: string[]
}

/** One of several answers of an agent to the same input got its score (FLW-6). What became of the others, and which one went on, stands in the output of the step. */
interface AnswerScored {
  type: 'answer.scored'
  v: 1
  step: string
  /** Counted from 1 through all rounds. */
  number: number
  round: number
  answer: Json
  /** As a text: `4.6`. */
  score: Decimal
  /** The highest score that there is. Null: the rule that scored it names none. */
  most: Decimal | null
  reason: string
  /** Empty when a rule has scored it. */
  judges: JudgeSaid[]
}

/** What the runs before have kept, as this one has found it when it began (#2084). What a step looks up or changes stands in the output of the step. */
interface KeptFound {
  type: 'kept.found'
  v: 1
  /** The names that the workflow takes. */
  names: string[]
  /** Those of them under which an earlier run or a person has kept something. */
  found: string[]
  /** What the run goes on with. A name under which nothing is kept has the value of the package, or none. */
  values: JsonObject
}

/** A step has put documents into a knowledge base, or taken its own out (KNW-10). When people find them there stands in the output of the step. */
interface KnowledgeKept {
  type: 'knowledge.kept'
  v: 1
  step: string
  base: string
  what: 'put' | 'remove'
  /** How many documents that are. */
  count: number
  /** The number of the change of the base. Null: nothing was to change there. */
  change: number | null
  /** With the signs of what the area hides, as everywhere in the record. `wasThere`: the base had one with this key. */
  documents: Array<{ key: string; title: string | null; wasThere: boolean }>
  /** Somebody tried a draft, and the base has nothing of it. */
  isTry?: true
}

/** An agent looked into its memory, or kept something in it for a later case (#1773). */
interface MemoryUsed {
  type: 'memory.used'
  v: 1
  step: string
  does: 'recall' | 'remember'
  /** The number of the memory. Null when it is empty, or nothing was kept. */
  memory: string | null
  /** The entries that the model got or wrote: `3.1` is the first version of the third one. `customer-3.1` is one that a program has written about the customer. */
  entries: string[]
  /** The memories of programs that such entries are in, by what stands before the number, such as `customer`. */
  programs?: Record<string, string>
  /** The agent asked with words, in an area that finds entries by their meaning: how many of `entries`, the best ones first, were found and by what. The others are what comes next. */
  found?: { words: number; meaning: number; both: number }
  /** Why only words were compared, such as `no_model` or `away`. Without it, the meaning was compared, too. */
  only_words?: string
  /** Whose vectors were compared, or would have been. */
  model?: string
  /** Why nothing was kept, or null. `known`: the same text stood there already. */
  refused: 'known' | 'not_there' | 'full' | 'hidden' | 'harmful' | 'marked' | 'of_a_person' | 'classed' | 'changed' | 'objected' | null
  input: JsonObject
  /** `texts`: what the model got. */
  output: JsonObject
}
/** With a reason that a version of the Runtime from before 1 January 2027 does not know. For all others, version 1 is written. */
interface MemoryUsed2 extends Omit<MemoryUsed, 'v' | 'refused'> {
  v: 2
  refused: 'classed'
}

/** After the answer of an agent, a model looked through the case for what is worth keeping (#2081). At most three facts. */
interface MemoryProposed {
  type: 'memory.proposed'
  v: 1
  step: string
  /** The number of the memory. Null: nothing was compared with it or written there. */
  memory: string | null
  /** Why nothing was looked for, or why the model gave nothing that can be used. Null: it answered. */
  without: string | null
  /**
   * What became of each one. `waits`: for a person. `kept`: at once, as the package says. `known`: an entry says it already, and `waited`: a proposal
   * does. `left_out`: `why` says the reason, such as `no_sentence`. `try`: in a try nobody is asked.
   */
  facts: Array<{ as: 'waits' | 'kept' | 'known' | 'waited' | 'left_out' | 'try'; proposal?: string; entry?: string; against?: string; why?: string }>
  /** `facts`: in the same order, what the model wrote, and the sentence of the case that says it. */
  output: JsonObject
}

/**
 * The sentences of an answer were held against what its agent has read (SAF-5). It is written for each answer that was looked at, and once more when
 * a person has decided: the last one of a step says what holds.
 */
interface SentencesCheckedAlone extends Omit<SentenceShare, 'deeds' | 'asks'> {
  type: 'sentences.checked'
  v: 1
  step: string
  /** Which answer of the step it is, from 1 on. */
  answer: number
  below: BelowLeast
  /**
   * `enough`: so many sentences have a source as the package wants. `said`: too few, and the answer goes on and says which. `again`: the agent answers
   * once more. `asks`: a person is asked. Then `let_go`, `taken_out`, after which `texts` are those without these sentences, or `stopped`: `person` said so, or
   * nobody did in time.
   */
  became: 'enough' | 'said' | 'again' | 'asks' | 'let_go' | 'taken_out' | 'stopped'
  person: string | null
  /** Why no model has said what the sentences mean, such as `unavailable`. Null: one has, or a program was enough. */
  without: string | null
  output: CheckedSentences
}

/** The sentences about what was done or will be done were held against that. In `sentences`, those have a `deed`. */
interface SentencesCheckedWithDeeds extends Omit<SentencesCheckedAlone, 'v'> {
  v: 2
  deeds: DeedShare
}

/**
 * An agent was about to do something with a text that says what was done, such as a mail: "We have refunded you". `output` is this text. `said`: nothing shows it,
 * and it goes out all the same. `again`: nothing was done, and the agent hears why. `stopped`: the action was not done.
 */
interface SentencesCheckedOfAction extends Omit<SentencesCheckedWithDeeds, 'v'> {
  v: 3
  /** The name of its tool, and the key of the call. */
  action: { id: string; requestKey: string }
}

/** The answer, or the text of an action, was held against what was asked: each question and each wish of whoever wrote. */
interface SentencesCheckedWithAsks extends Omit<SentencesCheckedAlone, 'v' | 'output'> {
  v: 4
  asks: AskShare
  /** Left out: what it says of its own work was not looked at. */
  deeds?: DeedShare
  /** Left out: it is an answer. */
  action?: { id: string; requestKey: string }
  output: CheckedSentences & { asked: HeldAsk[] }
}

/**
 * The text of a person was held against the topics of an agent, or says nothing at all (GRD-5). It is written each time when somebody had to look at the
 * topics, and otherwise when something was found.
 */
interface FitChecked extends TextFits {
  type: 'fit.checked'
  v: 1
  step: string
  /** `goes_on`: the agent works on it. `part`: only on what belongs to its topics. `held`: the text does not go on, and the agent never hears of it. */
  became: 'goes_on' | 'part' | 'held'
}

/**
 * An agent decides by what approved sources say (KDL-5). Each one was read alone, and here is what it says about each field, with what was
 * found and may not be used. It is written each time when it is clear, also before the owners of two sources are asked.
 */
interface SourcesCompared {
  type: 'sources.compared'
  v: 1
  step: string
  /** `not_known`: nobody approved says it, or none of two is right. `conflict`: people are asked. `not_compared`: the answer has only free texts, and nobody can say whether they agree. */
  result: 'decided' | 'not_known' | 'conflict' | 'not_compared'
  /** Who has said which of two sources is right, when somebody was asked in this step. */
  person: string | null
  sources: Array<{
    key: string
    version: string
    title: string
    /** Null for a rule of the business map. */
    address: string | null
    changedAt: Time | null
    owner: string
    until: string | null
    holdsFor: Record<string, string[]>
  }>
  fields: Array<{
    field: string
    /** What was decided, or null. */
    value: Json
    said: Array<{
      /** `key` of the source. */
      source: string
      value: Json
      quote: string
      /** `wider`: another source holds more closely for this case. `other_is_right`: a person has said so. `open`: nobody has decided it. */
      stands: 'holds' | 'wider' | 'other_is_right' | 'open'
    }>
  }>
  notUsed: Array<Pick<SourceDocument, 'title' | 'address' | 'version' | 'changedAt'> & { why: LeftOut }>
}

/** A file that goes into a sealed box or comes out of it. The digest tells whether a file is the same one, and lets nobody guess what is in it: it goes with the personal data. */
export interface CodeFile {
  name: string
  bytes: number
  digest: string
}

/** A program is to run in a sealed box (SBX-1). Exactly one `code.ended` with the same `requestKey` follows. */
interface CodeAsked {
  type: 'code.asked'
  v: 1
  step: string
  requestKey: string
  language: BoxLanguage
  /** `people`: it stands in the package, and somebody has read it. `agent`: a model wrote it just now. */
  writtenBy: 'people' | 'agent'
  /** The whole text. A model writes what it has read into it, so it is personal data of the case. */
  program: string
  files: CodeFile[]
  /** The hosts that it may reach. Empty: no network at all. */
  sites: string[]
}

interface CodeEnded {
  type: 'code.ended'
  v: 1
  step: string
  requestKey: string
  /** `failed`: it ended with an error of its own. `broke_off`: it came to a limit. `lost`: the box died. `refused`: nothing ran. */
  result: 'done' | 'failed' | 'broke_off' | 'lost' | 'refused'
  /** The one that it came to, or null. */
  limit: BoxLimit | null
  /** Why it was refused, or null. */
  refusal: CodeRefusal | null
  /** In what kind of box it ran, or null. */
  way: BoxWay | null
  /** What it had at most, or null when nothing ran. */
  limits: BoxLimits | null
  times: BoxTimes | null
  /** The number with which it ended; 0 is no error. Null: it did not end by itself. */
  exit: number | null
  output: string
  errors: string
  files: CodeFile[]
}
/** In a kind of box that a version of the Runtime from before 1 January 2027 does not know. For all others, version 1 is written. */
interface CodeEnded2 extends Omit<CodeEnded, 'v' | 'way'> {
  v: 2
  way: 'e2b'
}

/** What a program of an agent has given is kept as an answer of its own (SBX-3), so that a decision and an action can rest on it, as on a read. */
interface CodeKept {
  type: 'code.kept'
  v: 1
  step: string
  /** That of the program: its `code.ended` says what came out. */
  requestKey: string
  /** The number of the observation. */
  receipt: string
}

/** A box with a browser began for a step `computer` (SBX-4). `times`: 1 is the first one, and each later one goes on where the one before was. */
interface ComputerOpenedNow {
  type: 'computer.opened'
  v: 1
  step: string
  times: number
  sites: string[]
  /** Out of `sites`, these are left alone. */
  never: string[]
  /** Only these get what is filled in. */
  forms: string[]
  /** Until it was ready. */
  ms: number
  /** Only of boxes from the last two days of 2026. Left out: the own box. */
  place?: string
}
/** Somewhere else, which a version of the Runtime from before 1 January 2027 does not know. */
interface ComputerOpenedThere extends Omit<ComputerOpenedNow, 'v' | 'place'> {
  v: 2
  /** The browser runs in this account of the customer (APP-4). */
  place: string
}

/** What people see of the page. The bytes lie with the values of the run under this digest, encrypted with the key of the case. */
export interface ComputerPicture {
  digest: string
  bytes: number
  width: number
  height: number
  /** How many words are black in it, because the area hides them. */
  covered: number
  /** What the act is about, in dots of the picture. */
  mark: { x: number; y: number; w: number; h: number } | null
}
/** `refused`: a rule or a person did not let it be done. `gone`: the browser had ended, and nobody knows whether it was done. */
export const COMPUTER_ENDS = ['done', 'asks', 'stopped', 'code', 'refused', 'gone'] as const
export type ComputerEnd = (typeof COMPUTER_ENDS)[number]
export const COMPUTER_DOES = ['look', 'open', 'press', 'enter', 'fill', 'choose', 'attach', 'back', 'tab', 'sign_in', 'code', 'point', 'type', 'key', 'scroll'] as const
export type ComputerDoes = (typeof COMPUTER_DOES)[number]

/** One act on a computer, by the agent or by a person who has taken over (`actor`). */
interface ComputerActed {
  type: 'computer.acted'
  v: 1
  step: string
  /** Counts the acts of the step from 1 on. */
  number: number
  act: ComputerDoes
  /** The address, or what stands on the page, as a person reads it. */
  on: string | null
  /** What was filled in or chosen. Null too for what a person types, and for a sign-in: it could be a secret. */
  with: string | null
  /** Why the agent does it, in its own words. */
  why: string | null
  end: ComputerEnd
  /** Why it was not done, or what is left to know about it. */
  says: string | null
  /** Why a person had to say yes, and which approval that was. */
  asks: ComputerReason | null
  approvalId: string | null
  /** The page afterwards, as the agent read it. Null: there is none, or the rules of the area do not let it in. */
  page: { address: string; title: string; text: string } | null
  /** The page before, with a mark at what the act is about. */
  before: ComputerPicture | null
  picture: ComputerPicture | null
  /** The hosts that the pages wanted and that are on no list. */
  refused: string[]
  /** The number of a file of the case that the site gave. */
  file: string | null
  ms: number
}

/** A person works on it in place of the agent, who waits. `for`: they were asked to sign in or to give a code. */
interface ComputerTaken {
  type: 'computer.taken'
  v: 1
  step: string
  person: string
  for: 'own' | 'sign_in' | 'code'
}

/** `quiet`: the person did nothing for a while, so the agent goes on. */
interface ComputerGivenBack {
  type: 'computer.given_back'
  v: 1
  step: string
  person: string
  because: 'person' | 'quiet' | 'over'
}

/** Its box is gone with everything in it. */
interface ComputerEnded {
  type: 'computer.ended'
  v: 1
  step: string
  acts: number
  /** How often a box was begun. */
  times: number
}

/** A box with a shell began for a workbench (TOL-4). `times`: 1 is the first one, and each later one has the folder as it was after the last command. */
interface WorkbenchOpened {
  type: 'workbench.opened'
  v: 1
  step: string
  times: number
  image: BenchImage
  sites: string[]
  /** Out of `sites`, these are left alone. */
  never: string[]
  /** From where packages come, and which ones by name. `only`: null is every one that the area allows. */
  packages: Array<{ from: PackageKind; host: string; only: string[] | null }>
  /** So many files and folders of before were put into it. */
  entries: number
  /** Until it was ready. */
  ms: number
}

export const WORKBENCH_DOES = ['run', 'start', 'look_at', 'stop', 'read', 'write', 'change', 'list', 'find', 'bring_in', 'hand_out', 'ask_for_package', 'fetch_repository', 'prepare_push', 'read_checks'] as const
export type WorkbenchDoes = (typeof WORKBENCH_DOES)[number]
/**
 * `failed`: a command that ended with another code than 0 or was ended by a limit, or something that could not be done. `runs`: it goes on in the background. `stopped`: somebody ended it.
 * `refused`: a rule, a limit of the step or a person did not let it be done. `gone`: the box ended in the middle of it. `asks`: a person has to say yes first.
 */
export const WORKBENCH_ENDS = ['done', 'failed', 'runs', 'stopped', 'refused', 'gone', 'asks'] as const
export type WorkbenchEnd = (typeof WORKBENCH_ENDS)[number]

/** One act on a workbench, by the agent or by a person who has taken over (`actor`). */
interface WorkbenchDid {
  type: 'workbench.did'
  v: 1
  step: string
  /** Counts the acts of the step from 1 on. */
  number: number
  act: WorkbenchDoes
  /** The command, a path, what is looked for, or the name of a package. Words that the area hides have their sign. */
  on: string | null
  /** The text that was written, or the new text of a change. */
  with: string | null
  /** Where the command began. */
  folder: string | null
  end: WorkbenchEnd
  /** With which code the command ended. */
  code: number | null
  /** What ended it, why it was not done, or what is left to know about it. */
  says: string | null
  /** What it printed or found, as the agent read it: its beginning and its end. Null: the rules of the area do not let it in. */
  output: string | null
  /** So many bytes there were in all. */
  outputBytes: number
  /** Under which observation the output is kept, because what a later action takes from it is the work of a program. */
  receipt: string | null
  /** Hosts that it reached, and what it wanted and did not get. */
  reached: string[]
  refused: Array<{ what: string; why: string }>
  /** How many packages came. `workbench.loaded` names them. */
  loaded: number
  /** The numbers of the files of the case that it made or took. */
  files: string[]
  approvalId: string | null
  /** The folder afterwards. */
  entries: number
  bytes: number
  ms: number
}

/** Packages that a command brought in, from the place that the area names. `because`: it stands on the list, another one needs it, or there is no list. */
interface WorkbenchLoaded {
  type: 'workbench.loaded'
  v: 1
  step: string
  /** The act that brought them. */
  number: number
  packages: Array<{ from: PackageKind; name: string; version: string; digest: string; bytes: number; because: 'listed' | 'needed' | 'open' }>
}

/** A person works on it in place of the agent, who waits. */
interface WorkbenchTaken {
  type: 'workbench.taken'
  v: 1
  step: string
  person: string
}

/** `quiet`: the person did nothing for a while, so the agent goes on. */
interface WorkbenchGivenBack {
  type: 'workbench.given_back'
  v: 1
  step: string
  person: string
  because: 'person' | 'quiet' | 'over'
}

/** The step is over, and its box is gone. `keptUntil`: so long its folder stays with the case. Null: nothing was in it. */
interface WorkbenchEnded {
  type: 'workbench.ended'
  v: 1
  step: string
  acts: number
  times: number
  entries: number
  bytes: number
  keptUntil: Time | null
}
/** The time of its folder is over, and nobody can open it any more. */
interface WorkbenchFolderDeleted {
  type: 'workbench.folder_deleted'
  v: 1
  step: string
}

type ModelCalled = ModelCalled1 | ModelCalled2 | ModelCalled3 | ModelCalled4 | ModelCalled5

interface ModelCalled1 {
  type: 'model.called'
  v: 1
  step: string
  role: string
  model: ModelName | null
  usage: ModelUsage | null
  /** Null when nobody set a price for the model. */
  costUsd: Decimal | null
  /** The code of the failure, or null for an answer. */
  failure: string | null
}

/** A role with a list of models (MDL-2), and not the first one of them answered. */
interface ModelCalled2 extends Omit<ModelCalled1, 'v'> {
  v: 2
  /** The ones before it in the list, in their order, each with why it did not answer, and since when when it is away. */
  passedOver: Array<{ connection: string; model: string; reason: string; since: Time | null }>
}

/** The model for easy or for hard requests answered, or the one that says how hard a request is (MDL-3). */
interface ModelCalled3 extends Omit<ModelCalled1, 'v'> {
  v: 3
  level: 'easy' | 'hard' | 'decides'
  /** What the same tokens cost with the model of the role. `"0"`: without levels nobody would have asked. Null: nobody set a price. */
  normalUsd: Decimal | null
}

/** With how long it took and what the model thought (SEE-1), in an area with the part `models`. The rest as in the versions before, where there is something to say. */
interface ModelCalled4 extends Omit<ModelCalled1, 'v'> {
  v: 4
  measured: Omit<ModelMeasured, 'tries' | 'savedUsd'> & { tries: Array<{ connection: string; model: string; failure: string | null }> }
  passedOver?: ModelCalled2['passedOver']
  level?: ModelCalled3['level']
  /** Only beside a level. */
  normalUsd?: Decimal | null
}

/** As version 4, with what the cache of the vendor has saved (SEE-3). */
interface ModelCalled5 extends Omit<ModelCalled4, 'v' | 'measured'> {
  v: 5
  measured: ModelCalled4['measured'] & Pick<ModelMeasured, 'savedUsd'>
}

/** What a model thought before it answered: only where the area keeps it (SEE-1). It is a text of the case, and goes with it. */
interface ModelThought {
  type: 'model.thought'
  v: 1
  step: string
  role: string
  /** Null: the rules of the area do not let it out. */
  text: string | null
  /** It was longer than what is kept of it. */
  isCut: boolean
}

/** How hard the request of an agent step is, so which model works on it (MDL-3). A step can move up in the middle, and never down. */
interface ModelLevelSaid {
  type: 'model.level'
  v: 1
  step: string
  role: string
  level: RequestLevel
  /** `again`: the model of this level writes its answer once more, because the last one had another shape. */
  by: 'rule' | 'model' | 'moved' | 'again'
  why: string
  /** How sure the small model was, from 0 to 1: "0.92". Null when it was not asked. */
  sure: string | null
  /** What the answers that nobody used cost with the model of the role: they have saved nothing. */
  lostUsd: Decimal | null
}

/**
 * An agent or a step asked the gateway. Each one is followed by one of done, refused, failed or unknown. Only when the step may try again
 * (`retry` of the package), a `failed` stands there for each try that went wrong before.
 */
interface ActionAsked {
  type: 'action.asked'
  v: 1
  requestKey: string
  step: string
  tool: ToolRef
  agentId: string | null
  forPerson: string | null
  input: JsonObject
  /** The receipt of the action that this one takes back, or null. */
  undoes: string | null
}

type ActionDone = ActionDone1 | ActionDone2 | ActionDone3 | ActionDone4 | ActionDone5 | ActionDone6 | ActionDone7 | ActionDone8

interface ActionDone1 {
  type: 'action.done'
  v: 1
  requestKey: string
  receipt: string
  output: Json
  /** The policies that allowed it, and the approval that was given for it. */
  allowedBy: string[]
  /** Filled in when a person said how an unknown attempt ended: what they saw, and where. */
  saw: string | null
}

interface ActionDone2 extends Omit<ActionDone1, 'v'> {
  v: 2
  /** What else was told about the answer (`ActionResult.notes`). */
  notes: string[]
}

interface ActionDone3 extends Omit<ActionDone2, 'v'> {
  v: 3
  /** Those that a read has found, also what could not be used. Their text is in `output`. */
  documents: Omit<SourceDocument, 'parts' | 'places' | 'holds'>[]
}

interface ActionDone4 extends Omit<ActionDone3, 'v'> {
  v: 4
  /** What a read took over at a system where each question costs money. Null everywhere else. */
  used: ReadUse | null
}

interface ActionDone5 extends Omit<ActionDone4, 'v'> {
  v: 5
  /** This request did not do it: another one had done it with the same key before, as the run that this one repeats. It was not done a second time. */
  before: boolean
}

interface ActionDone6 extends Omit<ActionDone5, 'v'> {
  v: 6
  /** The terms of its system do not allow to keep the answer, so it leaves the record after the run (`results.left`). Null: it stays with the run. */
  leaves: LeavesRecord | null
}

interface ActionDone7 extends Omit<ActionDone6, 'v' | 'documents'> {
  v: 7
  /** Of a read that finds documents, also on which days each of them holds (`SourceDocument.holds`). */
  documents: Omit<SourceDocument, 'parts' | 'places'>[]
}

/** From an action, when something else stands there now than what was sent. Everything else stays version 7. */
interface ActionDone8 extends Omit<ActionDone7, 'v'> {
  v: 8
  /** At least one field, and no value of it. */
  otherwise: KeptOtherwise[]
}

/**
 * What the terms of a system did not allow to keep has left the record of this run, after its end: the answers, and what its steps had copied from
 * them. The events stay, and the chain holds. What the run was asked for, what people decided and what it changed outside stays too.
 */
interface ResultsLeft {
  type: 'results.left'
  v: 1
  /** Whose terms say so, and where they say it. */
  systems: Array<{ name: string; docs: string }>
  /** Of so many answers. The answers can be those of a run that belongs together with this one. */
  answers: number
  /** The numbers of the events of this run whose values are gone. */
  events: number[]
  /** The steps whose result is gone, or a part of it. */
  steps: string[]
  /** Files that had come with the answers. */
  files: string[]
  /** What may be kept of them, such as the numbers of places, by the receipt of the answer. */
  stays: Array<{ receipt: string; values: string[] }>
}

interface ActionRefused1 {
  type: 'action.refused'
  v: 1
  requestKey: string
  /** The full reason. The agent got a shorter one. */
  problem: Problem
}

interface ActionRefused2 extends Omit<ActionRefused1, 'v' | 'problem'> {
  v: 2
  problem: RecordedProblem
  /** As in `action.done`, when a system refused what it was sent. Empty: the gateway refused it, and nothing was sent. */
  allowedBy: string[]
}

type ActionRefused = ActionRefused1 | ActionRefused2

/** Proven: nothing happened. */
interface ActionFailed1 {
  type: 'action.failed'
  v: 1
  requestKey: string
  attemptId: string | null
  problem: Problem
  /** Filled in when a person said how an unknown attempt ended: what they saw, and where. */
  saw: string | null
}

interface ActionFailed2 extends Omit<ActionFailed1, 'v' | 'problem'> {
  v: 2
  problem: RecordedProblem
  /** As in `action.done`. */
  allowedBy: string[]
}

type ActionFailed = ActionFailed1 | ActionFailed2

/** Nobody can say whether it happened. A later `action.done` or `action.failed` with the same `requestKey` says how it ended. */
interface ActionUnknown1 {
  type: 'action.unknown'
  v: 1
  requestKey: string
  attemptId: string
  problem: Problem
}

interface ActionUnknown2 extends Omit<ActionUnknown1, 'v' | 'problem'> {
  v: 2
  problem: RecordedProblem
  /** As in `action.done`. */
  allowedBy: string[]
}

type ActionUnknown = ActionUnknown1 | ActionUnknown2

/** It may go out, and would make a telephone ring at night. The run waits, and asks again at that time. The same again writes nothing when it is for the same time. */
interface ActionPutOff {
  type: 'action.put_off'
  v: 1
  requestKey: string
  until: Time
  /** Too early or too late in the day, a day of the week that is free, or a public holiday. */
  because: 'early' | 'late' | 'day' | 'holiday'
  /** The time zone by whose clock it is the wrong time. */
  clock: string
  /** All of them by which `until` is a right one. */
  clocks: string[]
}

/** Somebody who looks after the runs did not want it to wait for the morning: it may go out at this hour. */
interface ActionLetOut {
  type: 'action.let_out'
  v: 1
  requestKey: string
  person: string
  reason: string
}

/** A person looked what became of an attempt that nobody knows about, and could not tell. Nothing changes: the next person reads it. */
interface ActionLookedFor {
  type: 'action.looked_for'
  v: 1
  requestKey: string
  attemptId: string
  person: string
  /** Where the person looked. */
  where: string
  /** What they saw there, in their own words. */
  words: string
}

/** What an action has sent did not arrive, and its system said so minutes or days later (#2215). The run is over by then. Its result does not change. */
interface ActionCameBack {
  type: 'action.came_back'
  v: 1
  requestKey: string
  attemptId: string
  /** The system goes on trying, so it can arrive after all. */
  isLate: boolean
  why: CameBackWhy
  /** When the system said so. */
  at: Time
  /** Whom it did not reach, as far as the system says it. */
  who: string[]
  /** In the words of the other side. */
  said: string
}

interface ApprovalAsked1 {
  type: 'approval.asked'
  v: 1
  approvalId: string
  requestKey: string
  /** What the approver read. */
  title: string
  digest: string
  role: string
  deadline: Time
  askedBy: string
}

/** The digest is made from the input of the action, so whoever has it can try values until one fits. Now it goes with the personal data of the case. */
interface ApprovalAsked2 extends Omit<ApprovalAsked1, 'v'> {
  v: 2
}

/** Says how many people have to say yes, so that a request that was changed later to need fewer is found. */
interface ApprovalAsked3 extends Omit<ApprovalAsked2, 'v'> {
  v: 3
  peopleNeeded: number
}

/** So many people outside the company have to say yes before all of them together count as one (STP-3). Each of them has an `outside.answered`. */
interface ApprovalAsked4 extends Omit<ApprovalAsked3, 'v'> {
  v: 4
  outsideNeeded: number
}

type ApprovalAsked = ApprovalAsked1 | ApprovalAsked2 | ApprovalAsked3 | ApprovalAsked4

/**
 * One person said yes or no, written at that moment. Of two people the first one ends nothing, so without this event nothing but a row of
 * the database would say that they were there.
 */
interface ApprovalSaid1 {
  type: 'approval.said'
  v: 1
  approvalId: string
  requestKey: string
  person: string
  answer: 'yes' | 'no'
  /** The role with which they were asked: that of the approver, or of the stand-in. */
  role: string
  /** How many more people have to say yes. 0: this one ended it, and `approval.decided` comes next. */
  moreNeeded: number
  reason: string | null
  /** What stood on the page for this person, word for word. */
  saw: string
}

/** `channel` is the chat program in which they said it, such as `teams`: `saw` is then what stood on the card there. Null: in the Console or over the API. */
interface ApprovalSaid2 extends Omit<ApprovalSaid1, 'v'> {
  v: 2
  channel: string | null
}

/** `goesAt`: with a yes, when it is to go out; null: at once, or with a no. With several people it goes out when the last of their times has come. Until then the same person can say another time, or no. */
interface ApprovalSaid3 extends Omit<ApprovalSaid2, 'v'> {
  v: 3
  goesAt: Time | null
}

type ApprovalSaid = ApprovalSaid1 | ApprovalSaid2 | ApprovalSaid3

/** Whoever said this has taken it back, before anything came of it. Their `approval.said` stays. If enough people say yes after that, it is without this one. `channel` as in `approval.said`. */
interface ApprovalTakenBack {
  type: 'approval.taken_back'
  v: 1
  approvalId: string
  requestKey: string
  person: string
  said: 'yes' | 'no'
  channel: string | null
}

interface ApprovalDecided1 {
  type: 'approval.decided'
  v: 1
  approvalId: string
  requestKey: string
  /** `over` and `withdrawn` come without a person. */
  result: 'given' | 'refused' | 'over' | 'withdrawn'
  people: string[]
  reason: string | null
  /** The rule or the policy that asked for it. */
  askedBy: string
  /** Who said what and when, in the order of time. With two people there are two. */
  decisions: ApprovalDecision[]
  /** What stood on the page when they decided, word for word. */
  saw: string
}

/** Each of `people` has an `approval.said` before it. Version 1 is from the time before there was such an event. */
interface ApprovalDecided2 extends Omit<ApprovalDecided1, 'v'> {
  v: 2
}

type ApprovalDecided = ApprovalDecided1 | ApprovalDecided2

interface QuestionAsked {
  type: 'question.asked'
  v: 1
  questionId: string
  step: string
  title: string
  role: string
  deadline: Time
}

interface QuestionAnswered1 {
  type: 'question.answered'
  v: 1
  questionId: string
  result: 'answered' | 'over' | 'withdrawn'
  answer: Json
  person: string | null
}

/** `channel` as in `approval.said`. */
interface QuestionAnswered2 extends Omit<QuestionAnswered1, 'v'> {
  v: 2
  channel: string | null
}

type QuestionAnswered = QuestionAnswered1 | QuestionAnswered2

/** Why somebody outside was not asked, although the package names them. `twice`: the address stands there twice. `said_no`: they want no email of an agent. */
export const NOT_ASKED = ['address', 'twice', 'domain', 'account', 'no_mail', 'content', 'said_no'] as const
export type NotAsked = (typeof NOT_ASKED)[number]
/** The ones that the first two versions of `outside.asked` have: a version of the Runtime from before reads no other one. */
export const NOT_ASKED_BEFORE = ['address', 'twice', 'domain', 'account', 'no_mail', 'content'] as const satisfies readonly NotAsked[]

/** Somebody outside the company is asked (FLW-9), or gets a new link. `question.answered` and `approval.said` name them as `outside:<outsideId>`. */
interface OutsideAsked1 {
  type: 'outside.asked'
  v: 1
  outsideId: string
  about: 'approval' | 'question'
  /** Of the question or the approval. */
  askedId: string
  address: string
  name: string | null
  language: string
  until: Time
  /** The first link is 1. A new one ends the one of before. */
  link: number
  /** Who made the new link. Null: the package asks. */
  by: string | null
  /** Null: they are asked. */
  refused: (typeof NOT_ASKED_BEFORE)[number] | null
}

/** Of several, of whom so many have to say yes, or of somebody whom a person of the area has added (STP-3): `by` with the first link says who it was. */
interface OutsideAsked2 extends Omit<OutsideAsked1, 'v'> {
  v: 2
  group: string | null
  /** The one whose place they take. */
  insteadOf: string | null
}

/** Written when they have said no to what agents do with them. */
interface OutsideAsked3 extends Omit<OutsideAsked2, 'v' | 'refused'> {
  v: 3
  refused: NotAsked | null
}

type OutsideAsked = OutsideAsked1 | OutsideAsked2 | OutsideAsked3

/**
 * An email to them went out. The text is word for word what they got, without the link. `unsure`: a program ended while it sent it, and then
 * nobody needed it any more, so nobody knows whether it arrived.
 */
interface OutsideSent1 {
  type: 'outside.sent'
  v: 1
  outsideId: string
  kind: 'asked' | 'remind' | 'again' | 'taken_back'
  link: number
  address: string
  subject: string
  text: string
  unsure?: true
}

/** `design`: of the organization, in which it was sent (STP-3). `settled`: so many have answered that nobody waits for this one. */
interface OutsideSent2 extends Omit<OutsideSent1, 'v' | 'kind'> {
  v: 2
  kind: OutsideSent1['kind'] | 'settled'
  design: { name: string; number: number } | null
}

type OutsideSent = OutsideSent1 | OutsideSent2

/** The code from the email was right, and the page opened. */
interface OutsideOpened {
  type: 'outside.opened'
  v: 1
  outsideId: string
  codeSentAt: Time
}

/** They answered. What they said is in `question.answered` or in `approval.said`. */
interface OutsideAnswered1 {
  type: 'outside.answered'
  v: 1
  outsideId: string
  address: string
  /** When the code opened the page on which they answered. */
  openedAt: Time
  /** What stood on the page, word for word. */
  saw: string
}

/**
 * One of several has said this, or somebody does not answer the question (STP-3). `question.answered` and `approval.said` have only the word that
 * settled it.
 */
interface OutsideAnswered2 extends Omit<OutsideAnswered1, 'v'> {
  v: 2
  about: 'approval' | 'question'
  askedId: string
  said: 'yes' | 'no'
  /** The form. Null: there was none, or they said no without it. */
  answer: Json
  reason: string | null
}

type OutsideAnswered = OutsideAnswered1 | OutsideAnswered2

/** They can answer no more, and have not. */
interface OutsideEnded {
  type: 'outside.ended'
  v: 1
  outsideId: string
  result: 'not_needed' | 'taken_back' | 'over' | 'closed' | 'not_delivered' | 'not_allowed'
  /** Who took it back. Null: nobody did, or the run is over. */
  by: string | null
}

/**
 * A question in plain language has gone to a database (DAT-5), one event for each query. It is the text that the program wrote, never the one of the
 * model: that one stands in the input of the same request.
 */
interface DatabaseAsked {
  type: 'database.asked'
  v: 1
  requestKey: string
  /** Of the package. */
  connection: string
  /** `postgresql`, `snowflake`, … */
  system: string
  /** With a sign such as `$1` in the place of each value. */
  sql: string
  /** As texts. What the area hides stands here as a sign, and the address of the person who asks as "person.email". */
  values: string[]
  /** Only of questions from the last two days of 2026. Left out: the source knows all of it. */
  part?: string
  /** The business objects, links and numbers of the map that it rests on. */
  tables: string[]
  links: string[]
  numbers: string[]
  /** Whose rows it reads. */
  person: string
  /** Year-month-day: what "today" was in it. */
  today: string
  /** The most lines of the answer, and what the database may read for it by its own word. Null: it does not say that. */
  limits: { rows: number; bytes: number | null }
  /** The example of a right answer whose query this is, with other values (DAT-6). */
  example?: string
  /** Those of `tables` of which the person may see only some rows. Not there: every row of each of them, or it was written before #1965. */
  partly?: string[]
  /** Of documents (KNW-6): the steps of the query in one short line, and what each of them did. Not there: it is SQL, or it was written before #2160. */
  brief?: string
  way?: WayStep[]
}
/** Of a question over several sources (#2459), which a version of the Runtime from before 1 January 2027 does not know. */
interface DatabaseAskedInPart extends Omit<DatabaseAsked, 'v' | 'part'> {
  v: 2
  /** Which part of the question this is, `p0`, or `x2` when it is asked only to count which rows have no partner. Keys of another source stand in neither `sql` nor `values`. */
  part: string
}

/**
 * What several sources gave for one question was put together in a closed process, or it did not come that far (#2459). Beside it stands one `database.asked` for each query. It says how many
 * rows and keys there were, and holds none of them and no value.
 */
interface DatabasePutTogether {
  type: 'database.put_together'
  v: 1
  requestKey: string
  /** The things of the map that the question is about: each lies in several sources. */
  things: string[]
  sources: Array<{
    /** As in `database.asked`: `p0`, and `x2` for one that was asked only to count which rows have no partner. */
    id: string
    /** Of the package. */
    connection: string
    /** What it was asked about, in the words of the map: `Order line and Order`. */
    title: string
    /** The business objects. */
    tables: string[]
    /** That came from the source, and the signs in them. */
    rows: number
    bytes: number
    /** What it read for them, as it says itself. Null: it does not say it. */
    readBytes: number | null
    /** How often it was asked. 0: the part before had no key, so there was nothing to ask for. */
    times: number
    /** Only for what belongs to so many keys of another part. Null: for all of its rows. */
    keys: { count: number; from: string } | null
    /** From the first question to the last row. */
    ms: number
  }>
  /** Of the answer. Null: there is none. */
  rows: number | null
  /** From the question to the answer. */
  ms: number
  /** Of the closed process: its own work, and the most memory that it held. Null: it gave no answer. */
  together: { ms: number; memoryBytes: number } | null
  /** Why there is no answer, as in `action.failed`. Null: there is one. */
  code: string | null
}
/** With what it rests on (#2471). Without any entry of the map, version 1 is written. */
interface DatabasePutTogetherOverMap extends Omit<DatabasePutTogether, 'v'> {
  v: 2
  /** The entries of the map that it rests on, as the release has them. */
  map: MapEntryUsed[]
  /** As in version 3, without the two that it added. Null: nobody has counted it. */
  partners: Array<Omit<PartnersFound, 'keys' | 'why'>> | null
}
/** Also with the rows that found no partner (#2461). Where no row had to have one, version 1 or 2 is written. */
interface DatabasePutTogetherWithPartners extends Omit<DatabasePutTogetherOverMap, 'v' | 'partners'> {
  v: 3
  /** Each link once, and the worst one first. */
  partners: PartnersFound[]
}
/** What belongs together over two sources, and how many rows of the one have nothing in the other. Counts only, and no key. */
export interface PartnersFound {
  /** `lost`: a row without a partner is not in the answer. `empty`: it is, and what the partner would say of it is empty. */
  kind: 'lost' | 'empty'
  /** Whose rows were looked at, and where their partners are. */
  of: { connection: string; object: string; title: string }
  partner: { connection: string; object: string; title: string }
  /** The link of the map that they go over. Null: none has a name. */
  link: string | null
  /** So many rows were looked at, and so many of them have no partner. Null: nobody may know it, or nobody counted. */
  rows: number | null
  without: number | null
  /** So many different keys found nobody. A row without a key is none of them. */
  keys: number | null
  /** `without` of `rows`, in percent. */
  share: number | null
  /** `beside`: so many that it has to stand beside the number. `no_number`: so many that there is none. `not_counted`: nobody can say it. */
  level: 'none' | 'below' | 'beside' | 'no_number' | 'not_counted'
  /**
   * Why nobody counted them. `rights`: whoever asks may see only some rows of the partner, and that one is missing would tell them of a row that is not for them. `too_large`: too much would be read
   * for this alone. `not_possible`: a row counts only together with others. `failed`: a source gave no answer to it in time. Null: they are counted.
   */
  why: 'rights' | 'too_large' | 'not_possible' | 'failed' | null
}
/** One entry of the map that an answer rests on, and which of its versions. */
export interface MapEntryUsed {
  /** `thing/customer`, `number/turnover` */
  entry: string
  title: string
  /** A copy from the company map: from this moment on its text counted there. Null: an entry of this package alone. */
  from: string | null
}

/** A text of ours has gone to an agent of another platform (OPN-3), one event for each. With signs in place of what the area hides, and of what the other agent is not told. */
interface OtherAgentTold {
  type: 'other_agent.told'
  v: 1
  requestKey: string
  /** Of the package. */
  connection: string
  /** The name on its card, and the host that was asked. */
  agent: string
  host: string
  skill: string
  /** Our number of the talk, the same in all of its events. `turn`: 1 is the first text, and each answer of ours to a question is one more. */
  talk: string
  turn: number
  text: string | null
  data: Json
  /** What was said is longer than a record takes, and only its beginning stands here. */
  isCut?: true
}

/** What the other agent said to that: its answer, its question, or that it will not do it. All of it is a text from outside. */
interface OtherAgentAnswered {
  type: 'other_agent.answered'
  v: 1
  requestKey: string
  connection: string
  agent: string
  talk: string
  turn: number
  /** A word of the protocol, such as "completed", "input_required" or "canceled". */
  state: string
  text: string | null
  data: Json[]
  /** The names of the files that came with it. */
  files: string[]
  /** Words with which it may want more than it gets. They do nothing here. */
  marks: ExchangeMark[]
  isCut?: true
}

/** A check of the content found something, or could not look at a part (SHP-3). Without either there is no event. */
interface ContentChecked1 {
  type: 'content.checked'
  v: 1
  /** The step whose value it was; null for the input of the run. */
  step: string | null
  /** The request to the gateway whose input or answer it was, or null. */
  requestKey: string | null
  place: ContentPlace
  verdict: 'pass' | 'ask' | 'refuse'
  /** Kinds, numbers and places, never a value. */
  found: ContentFinding[]
  /** What can hurt people, by subject, with its worst level. Never a word of it. */
  harms?: HarmFinding[]
  /** What servers of the company said, with their reasons, and what a model found against rules in words. */
  checks?: CheckFinding[]
  /** Of the model that judges rules in words: its cost is a part of the cost of the run. */
  judging?: Judging
  marks: ContentMark[]
  gaps: ContentGap[]
  /** From here on, an action of the run that changes something waits for a person. */
  raisesApproval: boolean
}

/** The same, and the reasons, the sentences and the words of `checks` go with the personal data of the case: version 1 kept them. */
interface ContentChecked2 extends Omit<ContentChecked1, 'v'> {
  v: 2
}

/** The same of a file for somebody outside that holds something which stands on none of its pages. */
interface ContentChecked3 extends Omit<ContentChecked1, 'v'> {
  v: 3
  /** By kind, and no name of a sheet: it can be called after somebody. */
  beside: BesideFinding[]
}

type ContentChecked = ContentChecked1 | ContentChecked2 | ContentChecked3

/** In a long conversation the agent has not heard every message word for word (CHT-5). Without this event it has. */
interface ConversationHeard {
  type: 'conversation.heard'
  v: 1
  step: string
  /** The message of the person that is answered, and the first one that the agent has read word for word, by their numbers. */
  turn: number
  from: number
  /** What stood in the place of those before. Null: there was no summary. */
  summary: {
    /** Null: it was made for this answer alone, because the person corrected the one before at the same moment. */
    number: number | null
    /** SHA-256 of the summary as it is kept, encrypted. */
    digest: string | null
    /** The last message that is in it. */
    upTo: number
    /** The person has corrected it, or one of those that it goes on from. */
    isCorrected: boolean
    /** It was made for this answer. */
    isNew: boolean
  } | null
  /** Of these it has heard nothing, or their numbers and amounts alone. */
  leftOut: { from: number; to: number } | null
  /** Why no summary of these could be made: `no_connection`. Null: none was wanted. */
  noSummary: string | null
}

/**
 * Something else has come for the case of this run, such as a second letter about the same invoice (#2215). Nothing began because of it: it stands here, and whoever has to say yes
 * reads it first. It can come before the run has begun, and after its end.
 */
interface CaseCameAgain {
  type: 'case.came_again'
  v: 1
  /** 1 for the first thing that came after the start of the case, also when the run is repeated in between. */
  number: number
  /** The start over which it came, by its id. */
  start: string
  startedBy: { kind: 'person' | 'event' | 'api'; id: string }
  /** After the checks of the content, as the input of a run. */
  input: JsonObject
  /** The fields that are different from what came before it: `amount`, or `lines.2.price`. */
  changed: string[]
  /** The run waits since then until somebody has looked. */
  waits: boolean
}
/** It says nothing but thanks (`../came-again/only-thanks.ts`): nobody has to read it, and nothing waits for it. */
interface CaseCameWithThanks extends Omit<CaseCameAgain, 'v' | 'waits'> {
  v: 2
  waits: false
}
/** It is the letter that the case has already, and came over another way, such as to another address of ours (`../came-again/letters.ts`): nobody has to read it. Nothing has to be different in it. */
interface CaseCameTwice extends Omit<CaseCameAgain, 'v' | 'waits'> {
  v: 3
  waits: false
}
/** A person has read what came for the case, up to this number. */
interface CaseLookedAt {
  type: 'case.looked_at'
  v: 1
  person: string
  upTo: number
}

/**
 * Two people have made a test of this case with made-up data in it, and it goes to Studio (QUA-3). Written when the second one says yes, so nothing
 * leaves that does not stand here. The actor is the one who said yes.
 */
interface CaseGivenOut {
  type: 'case.given_out'
  v: 1
  /** The number of the test. */
  test: string
  askedBy: string
  agreedBy: string
  /** How many values made-up ones took the place of, by their kind: `name`, `id`. */
  replaced: Array<{ kind: string; count: number }>
  /** SHA-256 of `file`. */
  digest: string
  /** All that goes there, word for word. */
  file: string
  /** Only of cases that were given out in the last two days of 2026. */
  note?: string
}
/** Of a set of tests, with more than a version of the Runtime from before 1 January 2027 knows. */
interface CaseGivenOutWithNote extends Omit<CaseGivenOut, 'v' | 'note'> {
  v: 2
  /** Beside the file: what people wrote about the run, and why judges gave it a low mark. */
  note: string
}

/** The actor took it back before Studio had said that it is there. */
interface CaseKeptBack {
  type: 'case.kept_back'
  v: 1
  test: string
  /** It was on its way already, so it can be in Studio all the same. */
  mayHaveLeft: boolean
}

/** The case of the run has got a class of information such as PROTECTED (GRD-3), or a higher one: from here on only some models, systems and people get something of it. */
interface CaseClassed {
  type: 'case.classed'
  v: 1
  class: InformationClass
  /** Null: it had none. */
  before: InformationClass | null
  /** What has said it. `not_read`: nobody could read the class of a file, so it counts as the highest one that a rule names. */
  because: 'text' | 'file' | 'not_read' | 'document' | 'workflow' | 'person' | 'run' | 'kept'
  /** The file, the document, the person, the kept value, or the case of the run that belongs to it. */
  source: string | null
}

/** A person wants the class of the case, or of one of its files, to go down. Another person decides. */
interface CaseClassAsked {
  type: 'case.class_asked'
  v: 1
  change: string
  /** Null: it is about the case itself. */
  file: string | null
  before: InformationClass
  /** Null: none at all. */
  class: InformationClass | null
  person: string
  reason: string
}

interface CaseClassDecided {
  type: 'case.class_decided'
  v: 1
  change: string
  file: string | null
  before: InformationClass
  class: InformationClass | null
  /** `withdrawn`: whoever asked has taken it back. `outdated`: a higher class has come in the meantime, so nobody can agree any more. */
  decision: 'approved' | 'rejected' | 'withdrawn' | 'outdated'
  askedBy: string
  /** Who has decided. Null: the Runtime, because it is outdated. */
  person: string | null
  note: string | null
}

/** A text that a model has put into another language, paragraph by paragraph (`../translations`). */
export interface TranslatedWords {
  text: string
  /** The language in which it is written, as the model says: `pl`. */
  from: string
  /** `said` is null where nothing had to be translated. */
  pieces: Array<{ text: string; said: string | null }>
  /** Numbers, amounts, days, codes and addresses that stand in one of the two alone. `isShort`: whole sentences are missing. */
  differs: { missing: string[]; added: string[]; isShort: boolean }
}

/**
 * Somebody has read what an approval or a question says in their own language (#2215). What they decide on is the text itself, and its translation stands here word
 * for word: so it can be seen later what they had before them.
 */
interface TextTranslated {
  type: 'text.translated'
  v: 1
  /** One of the two. */
  approvalId: string | null
  questionId: string | null
  person: string
  /** Into which one: `de`. */
  language: string
  /** `house/large`. Null: there was no text in it. */
  model: string | null
  /** What it cost for this person. Zero when somebody else had read the same in this language before. */
  costUsd: Decimal
  /** Those that were in another language. */
  texts: TranslatedWords[]
  /** So many more texts were not translated, because all of them together are longer than a person reads. */
  leftOut: number
}

/** A person stopped it. `pause` keeps the run, `end` cancels it. */
interface RunStopped {
  type: 'run.stopped'
  v: 1
  stopId: string
  form: 'pause' | 'end'
  person: string
  reason: string
}

/** A pause that ends by itself. Every other stop is written as version 1. */
interface RunPausedUntil extends Omit<RunStopped, 'v' | 'form'> {
  v: 2
  form: 'pause'
  /** As it was said at that moment: somebody can change it. */
  until: Time
  /** Somebody had planned it for this time. */
  planned: boolean
}

interface RunContinued {
  type: 'run.continued'
  v: 1
  stopId: string
  /** `system`: its time was over, or nothing was left that it could stop. */
  person: string
  reason: string
}

interface RunFinished1 {
  type: 'run.finished'
  v: 1
  /** `overdue`: the deadline of the workflow came first. */
  result: 'done' | 'failed' | 'canceled' | 'overdue'
  output: Json
  problem: Problem | null
  costUsd: Decimal
}

interface RunFinished2 extends Omit<RunFinished1, 'v' | 'problem'> {
  v: 2
  problem: RecordedProblem | null
}

type RunFinished = RunFinished1 | RunFinished2

/**
 * Every type with the versions that can be read, the newest last. The compiler fails when a type of the union is missing here, so a new type
 * cannot be forgotten by those who go through this list.
 */
export const RUN_EVENTS = {
  'run.started': [1, 2, 3],
  'file.given': [1, 2],
  'file.came': [1],
  'file.sent': [1],
  'file.fetched': [1],
  'file.placed': [1],
  'file.taken_away': [1],
  'file.deleted': [1],
  'file.made': [1],
  'file.written': [1, 2],
  'file.not_written': [1],
  'sheet.made': [1],
  'file.read': [1, 2],
  'file.rows': [1],
  'protect.used': [1],
  'file.corrected': [1],
  'file.page_read': [1],
  'file.piece_corrected': [1],
  'file.reading_asked': [1],
  'file.shown': [1],
  'file.unlocked': [1],
  'lists.sent': [1],
  'lists.read': [1],
  'step.started': [1],
  'step.finished': [1, 2],
  'step.retried': [1],
  'run.repeated': [1],
  'run.tried_again': [1],
  'run.settled': [1],
  'steps.taken': [1],
  'answers.pinned': [1],
  'helper.asked': [1],
  'rule.decided': [1, 2, 3],
  'answer.scored': [1],
  'plan.made': [1],
  'job.asked': [1],
  'job.stopped': [1],
  'plan.told': [1],
  'plan.ended': [1],
  'memory.used': [1, 2],
  'memory.proposed': [1],
  'kept.found': [1],
  'knowledge.kept': [1],
  'sources.compared': [1],
  'sentences.checked': [1, 2, 3, 4],
  'fit.checked': [1],
  'code.asked': [1],
  'code.ended': [1, 2],
  'code.kept': [1],
  'computer.opened': [1, 2],
  'computer.acted': [1],
  'computer.taken': [1],
  'computer.given_back': [1],
  'computer.ended': [1],
  'workbench.opened': [1],
  'workbench.did': [1],
  'workbench.loaded': [1],
  'workbench.taken': [1],
  'workbench.given_back': [1],
  'workbench.ended': [1],
  'workbench.folder_deleted': [1],
  'model.called': [1, 2, 3, 4, 5],
  'model.thought': [1],
  'model.level': [1],
  'action.asked': [1],
  'action.done': [1, 2, 3, 4, 5, 6, 7, 8],
  'results.left': [1],
  'action.refused': [1, 2],
  'action.failed': [1, 2],
  'action.unknown': [1, 2],
  'action.looked_for': [1],
  'action.came_back': [1],
  'action.put_off': [1],
  'action.let_out': [1],
  'approval.asked': [1, 2, 3, 4],
  'approval.said': [1, 2, 3],
  'approval.taken_back': [1],
  'approval.decided': [1, 2],
  'question.asked': [1],
  'question.answered': [1, 2],
  'outside.asked': [1, 2, 3],
  'outside.sent': [1, 2],
  'outside.opened': [1],
  'outside.answered': [1, 2],
  'outside.ended': [1],
  'content.checked': [1, 2, 3],
  'database.asked': [1, 2],
  'database.put_together': [1, 2, 3],
  'other_agent.told': [1],
  'other_agent.answered': [1],
  'conversation.heard': [1],
  'case.came_again': [1, 2, 3],
  'case.looked_at': [1],
  'case.given_out': [1, 2],
  'case.kept_back': [1],
  'case.classed': [1],
  'case.class_asked': [1],
  'case.class_decided': [1],
  'text.translated': [1],
  'run.stopped': [1, 2],
  'run.continued': [1],
  'run.finished': [1, 2],
} as const satisfies { [T in RunEventType]: ReadonlyArray<Extract<RunEvent, { type: T }>['v']> }

/** The end of a `switch` over a union: it does not compile when a case is missing. */
export function neverEvent(event: never): never {
  throw new Error(`Unknown event ${JSON.stringify(event)}`)
}
