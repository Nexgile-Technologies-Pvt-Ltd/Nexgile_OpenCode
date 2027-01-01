/** The topics that an agent speaks about, and texts without sense (GRD-5, docs/agents/only-these-topics.md). */
export { ByMeaning, type VectorOf } from './by-meaning.ts'
export { decideFits, type FitIs, type Fits, TALK_FITS, topicsOf } from './decide.ts'
export { TopicsInSearch, type TopicsInSearchParts } from './in-search.ts'
export { type Judged, type JudgedPart, judgeByModel, questionFor, readJudged, TOPICS_ASKED } from './question.ts'
export { whenForeign, whenOnlyAFile, whenSenseless } from './says.ts'
export { alwaysGoes, isBareAnswer, isSmallTalk, type SaidBefore } from './talk.ts'
export { judgeSense, KINDS_TO_JUDGE, readSenseModel, type SenseVerdict, senseModel } from '../sense/judge.ts'
