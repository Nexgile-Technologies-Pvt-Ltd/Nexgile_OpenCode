/**
 * Whose texts the work at hand is about (GRD-3), for everything below it that hands a text on: a search deep inside of a read makes a vector of the question of a
 * case, and nobody between the two has a use for the case. A run and a call of a system say it once, at their beginning. Work that says nothing, and does not
 * stand below such a beginning, counts as about texts of the highest class.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { OfTexts } from '../contracts/index.ts'

/** `reader`: the role of the model that gets what comes back, such as the one of the agent that searches. */
export type AtWork = OfTexts & { reader?: string }

const whose = new AsyncLocalStorage<AtWork>()

export const withTextsOf = <T>(of: OfTexts, work: () => T): T => whose.run(of, work)
/** What is found or read from here on goes to the model of this role. */
export const forModelOf = <T>(reader: string, work: () => T): T => whose.run({ ...whose.getStore(), reader }, work)
/** For texts of no case: made-up ones, those of a package, and a text that somebody tries. What stands in them can still have a class. */
export const OF_NO_CASE: OfTexts = { textsOf: [] }
/** For work whose texts are all made up, such as the test of a connection: it asks no rule. */
export const NO_CLASSES = { isOn: () => false, whyNoModel: async () => null, whyNoSystem: async () => null, whyNotWithBase: async () => null, staysInCase: async () => false }
/** Runs work that finds nothing with a class that not everybody may see (`ClassDesk.openOnly`). */
export type OpenOnly = <T>(areaIds: readonly string[], work: () => T) => T
/** For a program without rules for classes. */
export const ALL_IS_OPEN: OpenOnly = (_, work) => withTextsOf(OF_NO_CASE, work)
export const whoseTexts = (): AtWork => whose.getStore() ?? {}
