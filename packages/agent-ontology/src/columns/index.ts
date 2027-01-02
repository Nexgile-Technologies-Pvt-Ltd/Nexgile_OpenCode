/** What a column is, by its name and by what stands in it: the same words for a table of a database and for one that comes as a file. */
export { keptInName, keptSaid, keptsIn, withKept, type KeptGuess, type KeptSaid } from './kept.ts'
export { amountsOfRates, askOfRates, ratesIn, withRate, type RateGuess } from './rate.ts'
export { taxesIn, taxSaid, withTaxes, type TaxGuess } from './tax.ts'
export { unitsIn, unitSaid, withUnits, type UnitGuess, type UnitSaid } from './units.ts'
export { rightInFile } from '../from-sql/meanings.ts'
export { isShortCode, looksPersonal, mayHoldAnything, saysWho } from '../from-sql/personal.ts'
