/**
 * What the tables of a company mean (DAT-4, docs/agents/questions.md): the conditions that say which rows a role sees, and the formulas of the
 * numbers that have one meaning. Both name the fields of a business object, and both are checked against it here.
 */
export { ROW_FUNCTIONS, ROW_HELP, allOf, checkRows, columnOf, columnsIn, fixedIn, isKept, isNever, partsOf, rightsOf, rowTypes } from './rows.ts'
export type { AskedTable, CheckedRows, Columns, RowsOptions } from './rows.ts'
export { NOT_OF_SEVERAL, NUMBER_FUNCTIONS, NUMBER_HELP, checkFormula, checkNumber, unitLike } from './number.ts'
export { hasPlace, MIDDLE } from './middle.ts'
export { differByTax, HAS, looksLikeRate, mixedTax, taxOf, taxOfField, taxOfTree, unsaidTax } from './tax.ts'
export type { TaxMixed, TaxOf, TaxSaid } from './tax.ts'
export { COINS, factorOf, keptOf, madeTwice, moved, movesOf, placesOfCoin, sayMadeTwice } from './kept.ts'
export type { Kept, MadeTwice } from './kept.ts'
export { changedInRow, fixedRate, RATE_IN_ROW, rateOf, ratesFor, ratesOfTable, sayRate, withRates } from './rate.ts'
export type { ChangedInRow, RateAt } from './rate.ts'
export { countsWorkingDays, isInWorkingDays, withWorkingDays, WORKING_DAY_IN_ROW, WORKING_DAYS, workingDaysOf } from './working-days.ts'
export { differByUnit, isMoneyField, isOpenUnit, isSameUnit, mixedUnit, openUnit, unitOfField, unitOfNumber, unitOfTree, unitWith, unsaidUnit } from './units.ts'
export type { UnitMixed, UnitOf, UnitSide } from './units.ts'
export type { CheckedFormula, CheckedNumber, NumberFunction, NumberProblem } from './number.ts'
export { DAY_SPLITS, DEEPEST_NUMBER, MOST_LINES_BACK, MOST_PARTS, Reach, backFrom, checkAcross, daysOfPart, fieldOfThing, idOfName, isCycle, isObjectPlace, isWay, linesBack, mapOfOne, mapColumns, nameOfId, namesInNumber, namesInText, objectPlace, placeId, splitsOf, thingPlace, whyIn, whyNotSplit, WHOLE } from './across/index.ts'
export type { AcrossNumber, AskedNumber, ChangedWith, CheckedAcross, ChosenRows, DaySpan, DaySplit, FieldAt, LevelOf, MapForNumbers, MapForReach, NameAt, NumberPart, Place, Split, Splits, Step, WantedOf } from './across/index.ts'
