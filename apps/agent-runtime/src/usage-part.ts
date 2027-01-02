/**
 * What agents cost, kept by the day for years (OBS-3): begins to count an area that has the part, follows its settings, counts what the record has
 * from before beside the work, and cleans up. docs/agents/usage.md is the page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { listAreas, type Store } from '@nexgile/agent-runtime/store'
import { UsageDesk } from '@nexgile/agent-runtime/usage'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { AfterParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import type { BeingMadeOptions } from './use/being-made.ts'
import { UseReports } from './use/reports.ts'

/** Somebody whose account was closed is not named for longer than this. */
const LOOK_EVERY_MS = 3_600_000
const AGAIN_MS = 30_000
/** Between two pieces of the old record: whoever writes a call down waits for a piece, and never for two of them. */
const BREATH_MS = 200

export interface UsageBase {
  settings: Pick<Settings, 'areas'>
  areaSettings: AreaSettingsNow
  store: Store
  clock: Clock
  log: Log
}

export function createUsage({ settings, areaSettings, store, clock, log }: UsageBase, { lookEveryMs = LOOK_EVERY_MS, breathMs = BREATH_MS, reports }: { lookEveryMs?: number; breathMs?: number; reports?: Omit<BeingMadeOptions, 'clock'> } = {}): { usage: UsageDesk; useReports: UseReports; part: Part } {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'usage')
  const usage = new UsageDesk({ store, clock, rulesOf: (area) => (isOn(area) ? areaSettings.of(area, 'usage') : null) })
  const stopped = new AbortController()
  const after = new AfterParts({ clock, log, signal: stopped.signal })
  let loop = Promise.resolve()

  const count = async (area: string): Promise<void> => {
    if (isOn(area)) {
      let pieces = 0
      while (!stopped.signal.aborted && (await usage.countOld(area))) {
        if (pieces++ === 0) log.info('usage_counts_the_old_record', { area })
        await pause(clock, breathMs, stopped.signal)
      }
    }
    const { gone, deletedDays } = await usage.clean(area)
    if (gone + deletedDays > 0) log.info('usage_cleaned', { area, gone, deletedDays })
  }
  /** What goes wrong in one area does not stop the others. Answers with those in which it went well. */
  const inEach = async (areas: readonly string[], does: (area: string) => Promise<void>): Promise<string[]> => {
    const done: string[] = []
    for (const area of areas) {
      if (stopped.signal.aborted) break
      try {
        await does(area)
        done.push(area)
      } catch (err) {
        if (!stopped.signal.aborted) log.warn('usage_not_looked_at', { area, ...errorWords(err) })
      }
    }
    return done
  }
  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      let wait = lookEveryMs
      // also the closed ones: whoever has left gets a number in place of their name there too
      const areas = await store.asAdministrator((tx) => listAreas(tx), 'usage.areas').catch((err: unknown) => {
        wait = AGAIN_MS
        if (!stopped.signal.aborted) log.warn('usage_not_looked_at', errorWords(err))
        return []
      })
      // An area has no reports before it has begun to count. That takes a moment in each, and what the record of a large one still has can take hours: so first they all begin
      const begun = await inEach(areas.map(({ id }) => id), (area) => usage.ready(area))
      if ((await inEach(begun, count)).length < areas.length) wait = AGAIN_MS
      await pause(clock, wait, stopped.signal).catch(() => {})
    }
  }
  const forget = areaSettings.onChange(({ areaId, names }) => {
    // the part went on: nobody waits for the next round, and until the area is counted there is no report
    if (names.includes('parts.usage') && isOn(areaId)) after.do(`usage ${areaId}`, async () => {
      await usage.ready(areaId)
      await count(areaId)
    })
    if (names.includes('usage')) void usage.ready(areaId).catch((err: unknown) => log.error('usage_rules_failed', { area: areaId, ...errorWords(err) }))
  })
  return {
    usage,
    useReports: new UseReports({ store, clock, areaSettings, ...reports }),
    part: {
      name: 'usage',
      start: async () => {
        loop = run()
      },
      stop: async () => {
        forget()
        stopped.abort()
        await loop
        await after.idle()
      },
    },
  }
}
