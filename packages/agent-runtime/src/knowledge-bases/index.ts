/** Knowledge bases of an area, which many agents share (KBS-2, docs/agents/knowledge-bases.md). */
export { approvedOn, isApprovedNow } from './approval.ts'
export {
  BASE_ID, type BasesParts, type BaseState, type BaseView, type GivenDocument, giverOf, type IndexOfBase, KnowledgeBases, type Looked, MOST_BASES, MOST_IN_A_CHANGE, type VersionSeen,
} from './bases.ts'
export { type BaseRefusal, BaseRefused } from './allowed.ts'
export { Drafts, type DraftsParts, type NotDrafted } from './drafts.ts'
export { type FilledDocument, fillBase } from './fill.ts'
export {
  type BaseDesk, type BaseOfStep, baseSignal, type DeedInBase, type DoneInBase, fieldsOfStep, type KeptDocument, type LookedUp, madeByWorkflow, NotKept, type PlaceOfStep, StepsInBases, type StepsInBasesParts, tellSteps, workflowIn,
} from './from-runs.ts'
export { AMONG, comparedWith, isSameText, type Numbers, numbersOf, placesOf, saidOfPart, timeOf } from './known.ts'
export { addressOfPart } from './part-address.ts'
export { BaseKeeper, type BaseKeeperParts } from './keeper.ts'
export { Measurer, type MeasurerParts, MEASURES_ITSELF, questionIn } from './measurer.ts'
export { type ComparedWay, type MeasuredFilter, type MeasuredQuestion, type MeasurementView, Measurements, type MeasurementsNow, MOST_COMPARED, USUALLY_COMPARED, waysOf, type WayView } from './measurements.ts'
export { type GivenQuestion, KnownQuestions, LONGEST_QUESTION, type MarkView, MOST_DRAFTED, MOST_QUESTIONS, type PartSeen, type QuestionProblem, type QuestionView, type RightPlace } from './questions.ts'
export { type Asker, type BaseRights, EVERY_AGENT, isFromThere, isOpenTo, mayMake, mayWrite, NOBODY, readerOf, rightsOf } from './rights.ts'
export { type AskedOfBase, BaseSearching, type BaseSearchingParts, type FoundInBase, type HowItSearches, type SearchAs, type SearchedBase } from './searching.ts'
export type { SlowSearch } from './slow.ts'
export { type LookedAt, type LookOptions, type RightsThere } from './there.ts'
export { askersIn, type BaseAsker, type BaseUser, basesIn, broughtTo, cannotSearch, usersIn } from './users.ts'
export { titleOf, whyNotRead } from './words.ts'
