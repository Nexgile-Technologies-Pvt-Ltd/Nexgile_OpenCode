/** Scores for real work (QUA-2): a sample of the runs is judged after they ended. docs/agents/quality.md is the page. */
export { CODES, QualityDesk, type QualityDeskOptions, type Sampled, type Warned } from './desk.ts'
export { costOfJudging, type JudgeChoice, judgesFor } from './choices.ts'
export { fileOfJudge, howOfJudge } from './judge-work.ts'
export { averageOf, DAYS_LOOKED_AT, FALLS_BY, HIGHEST, isUnder, LEAST_JUDGED, LOWEST, type QualityWarning, round1, scoreOn, warningsOf, weekOf, type WeekOfAgent } from './numbers.ts'
export { sawNotRight, type SeenAnswer, tellNotRightAgain } from './not-right.ts'
export { closeWords, openWords } from './reasons.ts'
export { type JudgeOfSetting, keyOfJudge, MOST_A_DAY, type Quality, QUALITY_ID, type QualityOfArea, qualitySchema, twiceIn } from './setting.ts'
export { LONGEST_WHY, markRun, marksWithWords, type ReadMark, type ReadScore, reasonsOf } from './words.ts'
