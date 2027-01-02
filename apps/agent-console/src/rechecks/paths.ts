/** The pages with rechecks. Apart from `address.ts`, so that a line about one on another page needs nothing of the filter of the runs. */
import { areaPath } from '../state/address.ts'

export const rechecksPath = (area: string): string => areaPath(area, 'runs', 'rechecks')
export const recheckPath = (area: string, recheck: string, more: Readonly<Record<string, string>> = {}): string => `${areaPath(area, 'runs', 'rechecks', recheck)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
