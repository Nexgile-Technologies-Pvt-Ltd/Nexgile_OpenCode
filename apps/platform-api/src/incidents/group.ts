/**
 * Which incident an alarm belongs to (AUT-6). One incident is one thread, so alarms that have one cause should be one incident, and two that have
 * nothing to do with each other should be two. Nobody knows the cause yet, so this goes by what the alarms say:
 *
 * 1. While a storm goes on, everything that comes belongs to it.
 * 2. The same service in the same environment as an incident that goes on, or that was over less than an hour ago, belongs to that one.
 * 3. The others are put together by their service and environment. Those without a service that come together are one.
 * 4. When that makes more than two incidents within ten minutes, it is a storm: one cause that many alarms notice. They all go to the newest incident
 *    of these ten minutes, or are one new one.
 *
 * Pure.
 */
import { serviceKey } from '../feedback/alarms/parts.ts'
import type { IncidentTimes } from './env.ts'

export interface OpenIncident {
  id: string
  service: string | null
  environment: string | null
  isStorm: boolean
  createdAt: number
  lastAlarmAt: number
  overAt: number | null
}
export interface NewAlarm {
  itemId: string
  service: string | null
  environment: string | null
  /** The item "Many alarms at once". */
  isMany: boolean
  beganAt: number
}
export interface Grouped {
  /** Alarms for an incident that is there. */
  joins: Array<{ incidentId: string; itemIds: string[]; becomesStorm: boolean }>
  /** Alarms for a new one, the first of them first. */
  begins: Array<{ itemIds: string[]; isStorm: boolean }>
}

const placeOf = ({ service, environment }: Pick<NewAlarm, 'service' | 'environment'>): string => JSON.stringify([service ? serviceKey(service) : null, environment ? environment.toLowerCase().trim() : null])
const byBeginning = (a: NewAlarm, b: NewAlarm): number => a.beganAt - b.beganAt || (a.itemId < b.itemId ? -1 : 1)

export function groupAlarms(alarms: readonly NewAlarm[], incidents: readonly OpenIncident[], now: number, times: Pick<IncidentTimes, 'sameAfterMs' | 'stormMs' | 'stormFrom'>): Grouped {
  const news = [...alarms].sort(byBeginning)
  const newestFirst = [...incidents].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
  const joins = new Map<string, { itemIds: string[]; becomesStorm: boolean }>()
  const join = (incidentId: string, itemId: string, becomesStorm = false) => {
    const one = joins.get(incidentId) ?? { itemIds: [], becomesStorm: false }
    one.itemIds.push(itemId)
    one.becomesStorm ||= becomesStorm
    joins.set(incidentId, one)
  }
  const done = (begins: Grouped['begins'] = []): Grouped => ({ joins: [...joins].map(([incidentId, one]) => ({ incidentId, ...one })), begins })

  const storm = newestFirst.find((one) => one.isStorm && now - one.lastAlarmAt < times.stormMs)
  if (storm) {
    for (const { itemId } of news) join(storm.id, itemId)
    return done()
  }
  const places = new Map<string, NewAlarm[]>()
  let isMany = false
  for (const alarm of news) {
    const place = placeOf(alarm)
    const same = alarm.isMany || !alarm.service ? undefined : newestFirst.find((one) => (one.overAt === null || now - one.overAt < times.sameAfterMs) && placeOf(one) === place)
    if (same) {
      join(same.id, alarm.itemId)
      continue
    }
    isMany ||= alarm.isMany
    places.set(place, [...(places.get(place) ?? []), alarm])
  }
  if (places.size === 0) return done()
  const recent = newestFirst.filter((one) => now - one.createdAt < times.stormMs)
  if (isMany || places.size + recent.length > times.stormFrom) {
    const rest = [...places.values()].flat().sort(byBeginning)
    if (recent[0]) {
      for (const { itemId } of rest) join(recent[0].id, itemId, true)
      return done()
    }
    return done([{ itemIds: rest.map(({ itemId }) => itemId), isStorm: true }])
  }
  // one without a service that comes right after another one of them is about the same thing
  const nameless = recent.find((one) => one.service === null)
  const begins: Grouped['begins'] = []
  for (const group of places.values()) {
    if (nameless && !group[0]!.service) for (const { itemId } of group) join(nameless.id, itemId)
    else begins.push({ itemIds: group.map(({ itemId }) => itemId), isStorm: false })
  }
  return done(begins)
}
