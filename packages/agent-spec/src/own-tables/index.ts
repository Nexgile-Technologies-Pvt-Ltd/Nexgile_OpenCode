/**
 * Tables that somebody brings as a file, CSV, Excel or JSON (DAT-6, docs/agents/questions.md, "Tables from files"): what stands in the file, how it lies in a
 * package, and whether the two fit. Studio, the check of a package and the Runtime use this one place.
 */
export { linesOfTable, writeTable, type TableLine } from './csv.ts'
export { columnTypeOf, fitsColumn, readTable, type TableFields, type TableFileProblem, type TableOfFiles } from './table.ts'
export { areRows, cellFields, fileOfRows, isWanted, madeUpRows, problemsOfRows, type MadeUpProblem } from './made-up.ts'
export { fieldNames, tableId } from './names.ts'
export { textOfRows, typedMadeUp, typedRowsBack, type TypedRows } from './typed.ts'
export { noteWords, problemWords } from './words.ts'
export { isJsonName, linkUp, readJsonTable, tablesOfJson, type JsonProblem, type JsonRead, type JsonTable, withoutLists } from './json.ts'
export type { DayOrder } from './days.ts'
export type { Point } from './numbers.ts'
export { LONGEST_TEXT, tableIn, type FoundColumn, type FoundTable, type OddCell, type TableNote, type TableProblem, type TableRead, type TableReading } from './read.ts'
