/**
 * Makes test cases out of the rules and limits of a package (EVL-4), without a model: a rule knows its own edges. `docs/agents/make-tests.md`
 * says which cases there are and what happens when a rule changes.
 *
 *   const { add, change, remove } = await remakeTests(pkg)
 */
export { isChangedByHand, makeTests, MOST_FOR_ONE, oldTests, remakeTests, signed, withRemade } from './make.ts'
export type { Made, MakeTestsOptions, OldTests, Remade } from './make.ts'
export { surelyReached, untouched } from './coverage.ts'
export type { Untouched } from './coverage.ts'
export { example } from './points.ts'
export { inTestOrder, lateFor } from './in-order.ts'
export type { StepInTime, WaitInTime } from './in-order.ts'
export { SaidByOthers } from './own-words.ts'
export { ruleRunner } from './run-rule.ts'
export type { RuleRun, RunInVariant } from './run-rule.ts'
export { overVariants } from './over-variants.ts'
export type { TestInVariant } from './over-variants.ts'
export { CHARACTER_SETS, LARGEST_PAST_FILE, MOST_PAST_ROWS, readPastFile, SEPARATORS } from './past/read-file.ts'
export type { CharacterSet, PastFile, PastRow, ReadFile, ReadFileOptions, Separator, Unusable, UnusableCode } from './past/read-file.ts'
export { guessWriting, readCell, type CellValue, type Writing } from './past/read-cell.ts'
export { checkReading, fieldPlaces, PAST_KINDS, PastReadingSchema, proposeReading, schemaAt, testedOf } from './past/reading.ts'
export type { FieldPlace, From, PastReading, ReadingProblem, Tested } from './past/reading.ts'
export { PERSONAL_COLUMNS } from './past/personal.ts'
export type { PersonalColumn, PersonalFinder, PersonalHit } from './past/personal.ts'
export { dayOfTest, readPastCases, testOfPastCase } from './past/cases.ts'
export type { Differs, PastCase, PastCases, PastQuestion } from './past/cases.ts'
export { choicesOfRun, type ChoicesOfRun, type DoneInRun, type EndOfRun, EndOfRunSchema, endOfRun, inputToShow, isAsItCame, problemOfEnd, sameEnd, withRight } from './runs/right.ts'
export * from './saved/index.ts'
