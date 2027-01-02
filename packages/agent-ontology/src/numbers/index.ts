/** Numbers that are made of several sources (#2462, docs/agents/questions.md): what is asked of each table, and how the sums come together. */
export { WHOLE } from '@nexgile/agent-spec/meanings'
export type { DaySplit, WantedOf } from '@nexgile/agent-spec/meanings'
export { NoNumber } from './ask.ts'
export { answerOf, KNOWN_SINCE, type AcrossQuestion, type NumbersAnswer, type Titles } from './answer.ts'
export type { Ask, PartCall, PartKey, PartLine, PartQuestion, RateLine, RatesQuestion } from './ask.ts'
export { exactOf, minus, written } from '../questions/exact.ts'
export { notAddedUp, wholeOf, workOut } from './work-out.ts'
export type { NoValue, Worked, WorkedLine, WorkedValue } from './work-out.ts'
