/**
 * On which days a document holds, and of which day the thing is that a case is about (docs/agents/which-day-counts.md). New terms hold from 1 January, and the
 * order is of December: the text is right, its owner has approved it, and for this customer it is the wrong one. Without a model and without a clock.
 */
export { dayAsked, fieldOfDay } from './asked.ts'
export { type CaseDay, type CaseDayKind, caseDaysIn, caseDaysOfText } from './case-days.ts'
export { type HoldingBy, type HoldingSpan, holdsOn, type NamedFields, spanOutside, spansOfDocument, spansOfFields, spansOfText } from './spans.ts'
export { type SaidNumber, saidNumbersIn } from './numbers.ts'
