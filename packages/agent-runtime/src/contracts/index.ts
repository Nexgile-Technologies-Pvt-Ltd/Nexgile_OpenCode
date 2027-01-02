/**
 * The shared interfaces of the Runtime (AFD-4). Each part of it is behind one of them, so that the parts are built at the same time and can
 * be replaced one by one. The doubles that behave like the real parts, and the tests that both have to pass, are in `../testing`.
 *
 * Nothing here imports the library of an engine, of a model vendor or of a database. Every method says what happens on a repeat, on a
 * restart and on a cancel. Change this folder only in a commit of its own that repairs every use, and say it in a comment on #1356.
 */
export { isNoDeeperThan, notJson, type Decimal, type Json, type JsonObject, type Time } from './json.ts'
export { type Actor, asHelper, asHelperOf, type AskedAsHelper, callersOf, GOES_ON_AS_NEW, type Problem, type RunScope, type SeenThrough, type ToolRef, type UsedTool } from './scope.ts'
export type { Clock } from './clock.ts'
export type { AppEntry, AppStartWanted, DoneThere, ThingHere, AskedForStart, AskForStart, EventFound, NotProvenEvent, SentEvent, WaitingStart } from './app-starts.ts'
export type { AccountNeed } from './accounts.ts'
export { type ConnectionTest, notAsked, notTested, type OldOne, type Said, saidNo, saidYes, TEST_QUESTIONS, type TestAsked, type TestQuestion, TestSheet, type TestStep, withOldOne } from './connection-test.ts'
export { type AskedBoxes, BOX_LANGUAGES, BOX_LIMITS, BOX_REFUSALS, BOX_TRIAL_KINDS, BOX_WAYS, BROWSER, CODE_REFUSALS, COMPUTER, type BoxCall, type Boxes, type BoxEnd, type BoxFile, type BoxLanguage, type BoxLimit, type BoxLimits, type BoxRefusal, type BoxState, type BoxTimes, type BoxTrial, type BoxTrialKind, type BoxWay, type CodeRefusal, type ServiceState, WORKBENCH } from './boxes.ts'
export {
  COMPUTER_KEYS, COMPUTER_REASONS, type ComputerAct, type ComputerAnswer, type ComputerAsk, type ComputerAsks, type ComputerCall, type ComputerHand, type ComputerKey, type ComputerOpened, type ComputerPage, type ComputerPlace, type ComputerReason,
  type Computers, type ComputerSaid, type ComputerSight, type ComputerYes,
} from './computers.ts'
export {
  BENCH_IMAGES, MOST_OF_GIT, PACKAGE_KINDS, type BenchAnswer, type BenchAsk, type BenchCall, type BenchEntry, type Benches, type BenchImage, type BenchLimits, type BenchLook, type BenchNet, type BenchOpened, type BenchSaid, type GivenRepository, type PackageKind, type PackageSource, type RepositorySource,
} from './benches.ts'
export {
  CHECK_STATES, GIT_KINDS, PULL_REQUEST_STATES, type BranchesOfServer, type Changes, type CheckOfServer, type CommentOfServer, type GitKind, type GitObject, type GitPlace, type GitRefusal, type GitRepositories, type GitRules, type NotGivenByServer,
  type PreparedChange, type PullRequest, type PullRequestNow, type SeenChange,
} from './repositories.ts'
export {
  PART_KINDS, READER, READER_LANES, type PageBegin, type PageReaders, type PageSeen, type PartGiven, type PartWanted, type ReaderAnswer, type ReaderAsk, type ReaderCall, type ReaderOpened, type ReaderSaid,
} from './readers.ts'
export { NothingHappened, NotNow, notNowPauseMs, RUN_STATES, RunCanceled, StepFailed, UnknownProgram, UnknownRun, type DurableContext, type DurableEngine, type RunState, type StandsFor, type StepFailure, type StepOptions, type StepWork } from './engine.ts'
export { againSignal, approvalSignal, FOR_MORNING, TRIES_AGAIN, isUndoKey, isWaitedFor, letOutKey, morningSignal, pagesSignal, questionSignal, REFUSALS, type ActionGateway, type ActionRequest, type ActionResult, type Refusal, type OthersWords, type PauseWithEnd, type SeenBy, type ToldFirst, undoKey, waitsUntilThen, workerSignal } from './gateway.ts'
export type { AskShare, BelowLeast, CheckedSentences, DeedKind, DeedShare, DeedState, HeldAsk, HeldPassage, HeldSentence, HeldSentences, HeldSource, HeldSourceKind, SentenceIs, SentenceShare, SentencesRule } from './sentences.ts'
export type { FitRules, TextFits } from './fit.ts'
export { LEFT_OUT, type ApprovedVersion, type DocumentApproval, type DocumentDays, type DocumentPart, type DocumentSpan, type FoundDocument, type LeftOut, type SeenPage, type SourceDocument } from './documents.ts'
export { type AnsweredBack, type AnsweredSince, type AppointmentTimes, type OwnWrite, type SentBefore, type TimeSpan, ASK_REASONS, type AskedBack, type AskReason, ASKS_BACK, AT_WORK, busyPauseMs, type CallMemory, type Turn, type CameAlong, CAME_BACK_WHYS, type CameBackThen, type CameBackWhy, type DocumentCall, type DocumentOutcome, type Exchange, EXCHANGE_MARKS, type ExchangeMark, type FoundWrite, type Heard, IN_USE, isBusy, isHeaderValue, KEPT_HOW, type KeptHow, type KeptOtherwise, type LeavesRecord, type NamedRecord, type RecordsAway, type NoRecordsHere, type RecordsOfCall, type WithinOfRecords, LEFT_OUT_BECAUSE, LONGEST_BUSY_MS, LONGEST_AT_WORK_MS, longestBusyMs, DAY_USED_UP, NOBODY_ANSWERED, placeOfFile, type PlacedFile, type PartsTaken, type ReadUse, type RowsInto, STILL_AT_WORK, SYSTEM_AWAY, TOO_MANY_CALLS, type SentFile, SHOWN_KINDS, type ShownBefore, type TakeFile, type ToolCall, type ToolConnector, type ToolOutcome, type MetFile, type LastMet, WAKE_WITHIN_MS, type WorkerNeed, isHiddenFromAgents, type OpenedMark } from './tools.ts'
export type { AskedDatabase } from './questions.ts'
export { ATTEMPT_STATES, CannotLookYet, LedgerRefused, type Attempt, type AttemptState, type Claim, type ClaimResult, type HourTaken, type HourUse, type Ledger, type InTurns, type LeftUse, type LimitUse, type MessagesSent, type MessagesUse, type MessageTo, type OneOfOurs, type PartsBefore, type PartUse, type PlacesBefore, type PlaceUse, type SameLeft, type Settlement } from './ledger.ts'
export type { PolicyAnswer, PolicyDecider, PolicyQuestion, Principal } from './policy.ts'
export type { AnsweredMeanwhile, Approval, ApprovalDecision, ApprovalRequest, Approvals, ApprovalState, AskedMail, AskedOutside, AskedPeople, AskedOtherwise, CameIn, OnlyClaimed, StandsOtherwise, LetterWaits, OutsidePerson, Question, QuestionFieldDetails, QuestionRequest, Questions, FoundRecord, LetterDanger, NobodyReads, NotAttached, SpeaksFor, OddAppointment, OddPhone, OneOfSeveral, OtherDay, OutOfPapers, PagesOfPaper, PapersLeft, PhoneReached, RunsTime, SaidOutside, SaidToBePromised, TwoWays, UnfinishedText, UnreadAddress } from './approvals.ts'
export { continueSignal, type Stop, type StopPlace, type StopQuestion, type Stops } from './stops.ts'
export { type AskedObservation, MOST_OBSERVATIONS, type Change, type Comparison, type Counts, type Observation, type Observations } from './observations.ts'
export {
  CONTENT_GAPS,
  BESIDE_PAGES,
  CHECK_SAYS,
  type CheckFinding,
  type JudgedFinding,
  type Judging,
  type ContentAbout,
  CONTENT_HARMS,
  CONTENT_KINDS,
  CONTENT_OPENED,
  KINDS_FOR_AGENTS,
  KINDS_FOR_WORK,
  isOpened,
  CONTENT_MARKS,
  CONTENT_MEANINGS,
  CONTENT_PLACES,
  CONTENT_RULES,
  CONTENT_SHAPES,
  PLACE_MEANINGS,
  SHAPES_BY_CHOICE,
  USUAL_SHAPES,
  HARM_LEVELS,
  HARM_RULES,
  ORDER_MARKS,
  type Checked,
  type ContentAllowed,
  type ContentAnswer,
  type FoundInFile,
  type BesideFinding,
  type BesidePage,
  type BesidePages,
  type ContentChecks,
  type ContentFinding,
  type ContentGap,
  type ContentGapKind,
  type ContentHarm,
  type ContentKind,
  type ContentOpened,
  type FoundKind,
  type ContentMark,
  type ContentMarkKind,
  type ContentPlace,
  type ContentOf,
  type ContentRequest,
  type ContentRule,
  type ContentShape,
  type HarmFinding,
  type HarmLevel,
  type HarmRule,
  type OrderMark,
  type PersonalFields,
  type PersonalWord,
  type RevealedValue,
} from './content.ts'
export { IN_LINE } from './model.ts'
export type { LeftCall, LeftOutValue, ModelAnswer, ModelClient, ModelFailure, ModelMeasured, ModelMessage, ModelPicture, ModelName, ModelRequest, ModelTool, ModelToolCall, ModelTry, ModelUsage, ModelWatch, OfTexts, PassedOver, PassedOverReason, RequestLevel, TellsOfLine, WhyNotTo } from './model.ts'
export { type CodeFile, WORKBENCH_DOES, WORKBENCH_ENDS, type WorkbenchDoes, type WorkbenchEnd, COMPUTER_DOES, COMPUTER_ENDS, type ComputerDoes, type ComputerEnd, type ComputerPicture, type JudgeSaid, type MapEntryUsed, neverEvent, NOT_ASKED, NOT_ASKED_BEFORE, type NotAsked, type PartnersFound, PROBLEM_SAID_BY, type RecordedProblem, recordedProblem, RUN_EVENTS, type RunEvent, type RunEventType } from './events.ts'
export type { KeptEvent, NewerEvent, RunRecord } from './record.ts'
export { type LinkedBy, type LinkedFile, type LinkedFound, LinkedRefused, type LinkedSystems, type LinkedWhy } from './linked-files.ts'
