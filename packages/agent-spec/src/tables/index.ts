/**
 * Rules of the business map: decision tables and expressions. `checkRule` finds what is wrong with a rule before anything runs, and
 * `evaluateRule` decides a case with it. The Runtime, a test and the page "Try it" of Studio use the same two.
 */
export { checkCell, sayCell, sayWhen } from './cells.ts'
export type { CellCheck } from './cells.ts'
export { isOfNumbers, numbersIn, readCondition, readResult, writeCondition, writeResult } from './cell-text.ts'
export type { ReadCellOptions, ReadCondition, ReadResult, Writing, Wrong } from './cell-text.ts'
export { addColumn, changeColumn, changeFits, changeWhole, columnsIn, columnsOf, fieldsUsed, hasNewNames, newNames, removeColumn, renameRow, sidesOf, valuesIn, wholeIn, wholeOf, withNames, withNewFields } from './columns.ts'
export type { ColumnSaid, NewNames, Scalar, TableColumn, Whole } from './columns.ts'
export { clarified, draftOf, emptyRow, newRowIds, paste, readDraft, sheetOf, tidied } from './draft.ts'
export type { CellMistake, DraftCheck, DraftRow, Pasted, PasteOptions, TableDraft } from './draft.ts'
export { joinDrafts } from './join-drafts.ts'
export type { BothChanged, DraftSide, JoinedDraft } from './join-drafts.ts'
export { MOST_SHEET_CELLS, readSheet, writeSheet, writeSheetHtml } from './sheet.ts'
export { checkTable } from './table-check.ts'
export type { NeverReached, Overlap, TableCheck, TableCheckOptions } from './table-check.ts'
export type { Cases } from './cases.ts'
export type { Spelling } from './spellings.ts'
export { checkRule, evaluateRule } from './rule.ts'
export { isFixed, rowsForRecord } from './together.ts'
export type { GivenByRow } from './together.ts'
export type { CheckedRule, RuleCheck, RuleProblem, RuleResult } from './rule.ts'
