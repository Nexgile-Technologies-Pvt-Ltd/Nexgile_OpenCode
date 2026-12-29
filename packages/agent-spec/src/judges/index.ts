/**
 * Judges: who says whether an answer is good, where no business system can show it (QUA-1, docs/agents/judges.md). Here is what needs no
 * model: the ready judges, what each one of a package asks and how it counts, and the judges that are a program. `packages/agent-runtime`
 * asks the models.
 */
export { agreementOf, agreesWithPerson, ENOUGH_MARKS, percentOf, type Agreement } from './agree.ts'
export { costOfEach, expectedCost, judgingRoles, plannedJudges, testsThatAsk, withLast, type ExpectedJudge, type PlannedJudge } from './cost.ts'
export { languageOf } from './language.ts'
export { needsAnswer, patternProblem, runCheck, textOf, titleOfCheck, type Checked } from './program.ts'
export { READY, readyJudge, type ReadyJudge } from './ready.ts'
export { JUDGE_ROLE, judgementsOf, judgeNeedsKnown, judgeOf, type AnyJudge, type Judgement, type ModelJudge, type ProgramJudge } from './resolve.ts'
export { judgedAlike, judgeText, middleOf, sayResult, type JudgeResult } from './result.ts'
