/** A run that failed is tried again as a whole (STP-5). docs/agents/tries.md is the page. */
export { type SeriesWhy, timesAfter } from './next.ts'
export { RunSeries, seriesGoesOn, type RunSeriesOptions, type SeriesActor, type SeriesChange, type SeriesNow } from './series.ts'
export { asJson, BEGINNINGS, type Beginning, isClock, lastMoment, seriesOf, type SeriesSetting, TRIED_FAILURES, type TriedFailure, tryAgainSchema, type TryAgainSetting, USUAL_FAILURES, USUAL_PAUSE, whyNotBegins } from './setting.ts'
export type { FailedAs } from './why.ts'
export { TRIES_ASK, TRIES_OVER, WHY_NO_TRY, wordsOfTry } from './words.ts'
