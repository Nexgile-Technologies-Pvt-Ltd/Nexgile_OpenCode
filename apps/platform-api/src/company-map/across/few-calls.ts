/**
 * What the small questions beside one question may take of the calls of Salesforce, SAP, ServiceNow or Dynamics (#2562). A company has only so many of them in a day, for all of its programs, and a system that does not
 * add up by itself gives its records by the page. So a small one is asked only while it is cheap, and never in place of the next question of a person.
 */
import { type DataSystem, isDataApp } from '@nexgile/platform-client'
import { callsOn, type ConnectionRow } from '../../data-connections/store.ts'

/** So much of what one question may take is there for them. */
const OF_ONE_QUESTION = 0.5
/** From here on the calls of a day are for what people ask. */
const OF_A_DAY = 0.75

/** "Berlin" and "BERLIN" are one value to them, so nobody has to look for other ways in which it is written. */
export const IGNORES_LETTERS: ReadonlySet<DataSystem> = new Set<DataSystem>(['salesforce', 'servicenow', 'dynamics'])
/** Whether a small question may go to an app. `calls`: only while there are some left for it. `isOfLetters`: it asks for other ways in which a value is written. */
export interface BesideOfApps { ofApps?: boolean; calls?: FewCalls; isOfLetters?: boolean }

export interface FewCalls {
  /** Waits until there are enough for one small question, and takes them. Null: there are not. Whoever has them says at the end how many it took. */
  take(row: Pick<ConnectionRow, 'id' | 'system' | 'calls'>, tables: number): Promise<((calls: number | null) => void) | null>
}

/** What a part of the question itself took, and how many tables it read. */
export interface Took { connectionId: string; calls: number | null; tables: number }

export function fewCalls(parts: readonly Took[], at: Date): FewCalls {
  const places = new Map<string, { left: number; /** Those that run may give some of theirs back. */ running: Set<Promise<void>> }>()
  return {
    async take({ id, system, calls }, tables) {
      if (!isDataApp(system) || calls === null) return () => undefined
      const own = parts.filter(({ connectionId }) => connectionId === id)
      // it reads records of the question once more, so for each table it takes about as many calls
      const needs = Math.max(1, ...own.map((one) => Math.ceil(((one.calls ?? 1) * tables) / Math.max(one.tables, tables))))
      if (!places.has(id)) {
        const most = Math.floor(calls.question * OF_ONE_QUESTION)
        const isLate = callsOn({ calls }, at) + own.reduce((sum, one) => sum + (one.calls ?? 1), 0) + most > calls.day * OF_A_DAY
        places.set(id, { left: isLate ? 0 : most, running: new Set() })
      }
      const place = places.get(id)!
      while (place.left < needs) {
        if (place.running.size === 0) return null
        await Promise.race(place.running)
      }
      place.left -= needs
      const { promise, resolve } = Promise.withResolvers<void>()
      place.running.add(promise)
      return (took) => { place.left += needs - (took ?? needs); place.running.delete(promise); resolve() }
    },
  }
}
