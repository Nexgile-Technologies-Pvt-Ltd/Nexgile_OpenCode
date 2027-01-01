/**
 * Questions in plain language (DAT-5, docs/agents/questions.md). A model writes one SELECT over the names of the map, and here a program reads it, holds each
 * table, column, function and link against the map, and gives a tree from which the query of the database is written. The text of the model goes no further.
 */
export { askableOf, objectsOfNumber, objectsOnWay, openColumns, queryName, rowsFor } from './askable.ts'
export type { AcrossSources, Askable, AskableAcross, AskableExample, AskableLink, AskableNumber, AskableTable, InUse, MapEntries, OverThings, RowsSeen } from './askable.ts'
export { evenly, keyOfPart, objectsOf, openNote, saysWhichRow, tablesOfSums, withMatches } from './things.ts'
export type { AskablePart, AskableThing, CommonKey, MatchOfMap, PairedBy, PairedPart } from './things.ts'
export { checkQuestion, everyTableOf, FIRST_MONDAY, withNames } from './check.ts'
export type { AskedAcross, CheckedChoice, CheckedColumn, CheckedKey, CheckedQuestion, CheckedTable, ColumnKind, DayPart, HowMade, QuestionCheck, QuestionOptions } from './check.ts'
export { columnsFor, type AskedOnce } from './columns.ts'
export { factsOf, type AnswerLine } from './facts.ts'
export { OWN_DAY } from './outside.ts'
export { calledIn } from './numbers.ts'
export { type AskedExpr, type AskedQuery, parseQuery } from './parse.ts'
export { aboutOf, type ChosenWords, meaningKey, meaningOf, meantBy, type Meaning, type Meant } from './meant.ts'
export { type Offer, offersFor } from './offer.ts'
export { exampleOf, namedIn, shapeOf } from './patterns.ts'
export { PERIOD_HELP, periodOf, type Days } from './periods.ts'
export type { QueryCode, QueryProblem } from './problem.ts'
export type { PeriodUsed } from './rows.ts'
export { meaningInWords, MOST_TOLD, QUERY_RULES, rulesFor, tellNamed, tellTables, type TablesTold } from './tell.ts'
export { MAX_QUERY } from './tokens.ts'
export { fold, inWords, Question, sayWords, wordsOf, type Term } from './words.ts'
