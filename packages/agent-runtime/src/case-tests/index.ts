/**
 * A test out of a real case, without the data of real people (QUA-3). docs/agents/case-tests.md is the page.
 *
 * `seeCase` reads what the Runtime holds of a run, `buildCase` makes a test of it, `makeUp` puts made-up data in place of what is of a person, and
 * `testFile` writes the file. Everything before the last two is real data, and stays in the Runtime.
 */
export type { AskedFor } from './body.ts'
export * from './build.ts'
export * from './cover.ts'
export * from './doubles.ts'
export * from './finder.ts'
export * from './made-up-case.ts'
export * from './marks.ts'
export { PackageTexts } from './package-texts.ts'
export * from './plans.ts'
export * from './replace.ts'
export * from './seen.ts'
export * from './sets.ts'
export * from './shared.ts'
export * from './desk.ts'
export * from './shown.ts'
