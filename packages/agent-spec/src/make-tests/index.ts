/**
 * Makes test cases out of the rules and limits of a package (EVL-4), without a model: a rule knows its own edges. `docs/agents/make-tests.md`
 * says which cases there are and what happens when a rule changes.
 *
 *   const { add, change, remove } = await remakeTests(pkg)
 */
export { isChangedByHand, makeTests, MOST_FOR_ONE, oldTests, remakeTests } from './make.ts'
export type { Made, MakeTestsOptions, OldTests, Remade } from './make.ts'
