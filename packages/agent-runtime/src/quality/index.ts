/** Scores for real work (QUA-2): a sample of the runs is judged after they ended. docs/agents/quality.md is the page. */
export { CODES, QualityDesk, type QualityDeskOptions, type Sampled, type Warned } from './desk.ts'
export { costOfJudging, type JudgeChoice, judgesFor, kindsOfAgent, toolsOfAgent, type NotForAgent, notFor, type ScaleOfJudge, scaleOfJudge } from './choices.ts'
export { fileOfJudge, howOfJudge } from './judge-work.ts'
export { acrossTools, averageOf, DAYS_LOOKED_AT, FALLS_BY, HIGHEST, isTogether, isUnder, LEAST_JUDGED, LOWEST, type QualityWarning, round1, scoreOn, type WarningOfLot, warningsOf, warningsOfLot, weekOf, type WeekOfAgent } from './numbers.ts'
export { sawNotRight, type SeenAnswer, tellNotRightAgain } from './not-right.ts'
export { closeWords, openWords, writerOf } from './reasons.ts'
export { type JudgeOfSetting, keyOfJudge, lotFor, type LotOfSetting, lotsOf, MOST_A_DAY, MOST_JUDGES, type Quality, QUALITY_ID, type QualityOfArea, qualitySchema, QUIET_MINUTES, twiceIn } from './setting.ts'
export { LONGEST_WHY, markRun, marksWithWords, type ReadMark, type ReadScore, reasonsOf } from './words.ts'
