/**
 * An area that the settings do not name any more is closed (docs/agents/close-an-area.md). Its rules are gone with its settings, and the people who wrote in it were told for how long that
 * stays. So each start writes these days beside the area, and they hold on after its end.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { AreaRow } from '@nexgile/agent-runtime/store'
import type { AreaSettings } from './settings.ts'

export interface DaysOfArea {
  recordDays: number | null
  messageDays: number | null
  summaryDays: number | null
}

/** What stands beside an area in the database. Without days it is not there. */
export const daysToNote = ({ recordDays, conversations: { messageDays, summaryDays } }: Pick<AreaSettings, 'recordDays' | 'conversations'>): Partial<Record<keyof DaysOfArea, number>> => ({
  ...(recordDays !== null && { recordDays }), ...(messageDays !== null && { messageDays }), ...(summaryDays !== null && { summaryDays }),
})

/** The last days of each area that is closed. */
export const daysOfClosed = (areas: readonly AreaRow[]): ReadonlyMap<string, DaysOfArea> =>
  new Map(areas.filter(({ closedAt }) => closedAt !== null).map(({ id, settings }) => [id, { recordDays: daysIn(settings, 'recordDays'), messageDays: daysIn(settings, 'messageDays'), summaryDays: daysIn(settings, 'summaryDays') }]))

const daysIn = (settings: Json, name: keyof DaysOfArea): number | null => {
  const days = settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? settings[name] : undefined
  return typeof days === 'number' ? days : null
}
