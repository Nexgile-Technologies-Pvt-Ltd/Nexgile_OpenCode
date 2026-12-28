/** What the tables of a company mean (DAT-4, docs/agents/questions.md), as queries: which rows a condition takes, and what a number is worked out from. */
export { shiftsOf, type Clocks } from './clock.ts'
export { exactOf, isAsWritten, minus, times, written, writtenWith, type Exact } from './exact.ts'
export { writeFormula, writeNumber, type FormulaValues, type NumberQuery, type NumberRows, type WrittenFormula } from './number.ts'
export { QUESTION_SQL, type QuestionSql, type TimeSort } from './sql.ts'
export { NotWritten, RowsWriter, type AskedRows, type Asking } from './write.ts'
