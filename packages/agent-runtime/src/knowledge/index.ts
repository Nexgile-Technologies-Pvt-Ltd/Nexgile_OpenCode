/** Which content may be used for a decision, and what happens when two approved sources disagree (KDL-5, docs/agents/knowledge.md). */
export { type AnswerPlace, type KeptAnswer, type SaidOfSource, type SourceAnswers, StoredSourceAnswers } from './answers.ts'
export { type SourceAnswer } from './compare.ts'
export { DeskRefused, type DeskParts, type DeskRefusal, type FoundOnDesk, type NewApproval, PageDesk, type PageOnDesk, type PageState, type ReadOnDesk, SEE_ALL_PAGES } from './desk.ts'
export { draftOf, type RuleDraft } from './draft.ts'
export { approvalsIn, isStillApproved, notesFor, type NowAndHere, type PageApproval, pagesOf, sourcesOf, usableOf, versionsOf, whyNot } from './found.ts'
export { operationFor } from './for-case.ts'
export { type HoldsFor, isCloser, isForCase, isOnDay } from './holds.ts'
export { type ApprovedPages, StoredPages } from './pages.ts'
