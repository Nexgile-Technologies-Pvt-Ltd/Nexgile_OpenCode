/**
 * Judges: who says whether an answer is good, where no business system can show it (QUA-1, docs/agents/judges.md). Here is what needs no
 * model: the ready judges, what each one of a package asks and how it counts, and the judges that are a program. `packages/agent-runtime`
 * asks the models.
 */
export { agreementOf, agreesWithPerson, ENOUGH_MARKS, percentOf, type Agreement } from './agree.ts'
export { CHARACTERS_OF_TOKEN, costAtPrice, costLike, costOfEach, expectedCost, judgingRoles, LENGTHS_OF_WORK, plannedJudges, testsThatAsk, TOKENS_SAID, usualLength, USUAL_LENGTHS, withLast, type ExpectedJudge, type PlannedJudge } from './cost.ts'
export { type AboutAnswer, type Beginning, type BeginningId, BEGINNINGS, beginWith } from './beginnings.ts'
export { ALWAYS_SEEN, type ForProgram, MARK_FIELDS, MARK_LIMITS, markShape, marksOf, type ProgramMark, readMark, type ReadMark, SEEN_CALL, seenByProgram, seenNames, seenShape, valuesWith } from './code.ts'
export { languageOf } from './language.ts'
export { needsAnswer, patternProblem, runCheck, textOf, titleOfCheck, type Checked, type CheckedWork } from './program.ts'
export { hasFor, isSearchRead } from './fits.ts'
export { type PartsOfPackage, toldTo, toolsOf } from './from-package.ts'
export { ableKinds, kindsOf, READY_KINDS } from './kinds.ts'
export { groupOf, LOOKS_AT, looksAt, type LooksAt } from './looks.ts'
export { PAGES, type JudgePage } from './pages.ts'
export { type JudgeProposal, newSince, PROPOSAL_REASONS, PROPOSAL_STATES, type ProposalReason, type ProposalState, proposeJudges, seesPeople } from './propose.ts'
export { type AnyReady, isReadyCheck, JUDGE_GROUPS, type JudgeGroup, type JudgeNeeds, READY, type ReadyCheck, readyJudge, type ReadyJudge, readyModelJudges } from './ready.ts'
export { JUDGE_ROLE, judgementsOf, judgeNeedsKnown, judgeOf, missingFor, type AnyJudge, type CodeJudge, type Judgement, type ModelJudge, type ProgramJudge } from './resolve.ts'
export { judgedAlike, type JudgedPlace, judgeText, middleOf, placeOf, sayPlace, sayResult, type JudgeResult } from './result.ts'
export { answerFieldOf, answerIn, type BesideAnswer, dataFor, type JudgedRun, type LookedAt, type Looks, looksAtRun } from './run.ts'
export { looserAt, looserThan, rangesOf, rankOf, READY_SEVERITIES, type SaysHowBad, severityOf, severityScale, type SeverityScale, uselessIn, worstOf } from './severity.ts'
export {
  cut, factsOf, isSearch, JUDGE_NAMES, type JudgeNames, type JudgePoint, OF_WORK_SEEN, sayCall, searchesIn, type SeenCall, type SeenFact, type SeenMessage, type SeenOfWork, type SeenState, seenText, type SeenText, type SeenTool, type SeenWork, seesWork, textsOfWork, titleOfCall,
} from './seen.ts'
