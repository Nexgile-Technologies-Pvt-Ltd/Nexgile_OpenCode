/** The way to one line of a run (EVA-1): the page of the run opens, and shows what this event is about. */
import { areaPath } from '../state/address.ts'

/** The question in the address that names the event by its number. */
export const LINE = 'line'
export const runLinePath = (area: string, run: string, event: number, depth?: 'events'): string => `${areaPath(area, 'runs', run, ...(depth ? [depth] : []))}?${LINE}=${event}`
