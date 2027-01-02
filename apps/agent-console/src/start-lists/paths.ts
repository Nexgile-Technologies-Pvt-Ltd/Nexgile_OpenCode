/** The pages with lists of starts (docs/agents/start-lists.md). No start has one of these names: that of each has two dots in it. */
import { areaPath } from '../state/address.ts'

export const LISTS = 'lists'
/** `starts/<start>/table`: where somebody gives the table. */
export const TABLE = 'table'
export const listsPath = (area: string): string => areaPath(area, 'starts', LISTS)
export const listPath = (area: string, list: string, more: Readonly<Record<string, string>> = {}): string =>
  `${areaPath(area, 'starts', LISTS, list)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
export const tablePath = (area: string, start: string): string => areaPath(area, 'starts', start, TABLE)
