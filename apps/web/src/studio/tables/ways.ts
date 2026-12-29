/** The ways to read a decision table when several of its rows fit (FLW-4), with what the standard DMN calls each of them. */
import type { TFunction } from 'i18next'
import type { Fits } from '@nexgile/agent-spec/schema'

/** Those of a table in which one row decides, as they were before the others came (`studio.gaps.flw`). */
const WAYS_BEFORE = { one: 'studio.tables.fits.one', first: 'studio.tables.fits.first' } as const
const isBefore = (fits: Fits): fits is keyof typeof WAYS_BEFORE => Object.hasOwn(WAYS_BEFORE, fits)

/** In the order of the list. `dmn/own.ts` has the same words, and it is loaded only with a file. */
export const POLICY = {
  one: 'UNIQUE', any: 'ANY', first: 'FIRST', priority: 'PRIORITY',
  list: 'COLLECT', sum: 'COLLECT, sum', count: 'COLLECT, count', smallest: 'COLLECT, min', largest: 'COLLECT, max',
  list_by_row: 'RULE ORDER', list_by_priority: 'OUTPUT ORDER',
} as const satisfies Record<Fits, string>
const WAYS = Object.keys(POLICY) as readonly Fits[]

/** The ways that a person can choose. The way that the file says is always one of them, also when it came without this page. */
export const waysFor = (hasAll: boolean, fits: Fits): readonly Fits[] => (hasAll ? WAYS : WAYS.filter((one) => isBefore(one) || one === fits))

export const wayWords = (t: TFunction, fits: Fits, hasAll: boolean): string => (!hasAll && isBefore(fits) ? t(WAYS_BEFORE[fits]) : t('studio.tables.ways.option', { words: t(`studio.tables.ways.${fits}`), policy: POLICY[fits] }))

/** The words of the standard, each with its ways here. */
export const GROUPS = { unique: ['one'], any: ['any'], first: ['first'], priority: ['priority'], collect: ['list', 'sum', 'count', 'smallest', 'largest'], rule_order: ['list_by_row'], output_order: ['list_by_priority'] } as const satisfies Record<string, readonly Fits[]>
