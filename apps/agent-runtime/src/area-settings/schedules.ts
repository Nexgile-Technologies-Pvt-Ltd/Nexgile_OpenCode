/**
 * The schedules of an area as settings `schedules.<name>` (FLW-1, #2062). A page changes them as freely as the settings file: a schedule gives no right, and
 * its runs go through the same gateway, limits and approvals as every other one. The clock looks into the row of the start, so a change is written there too.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type AreaSchedule, type AreaSchedules, isOwnSchedule, MOST_SCHEDULES, placeOfSchedule, problemsOfKey, SCHEDULE_KEY, scheduleSchema } from '@nexgile/agent-runtime/schedules'
import { followArea } from '@nexgile/agent-runtime/triggers'
import { readValue, type Settings } from '../settings.ts'

export interface AroundSchedules {
  /** Whether the active release has what the schedule names, and whether its input fits. */
  look?(areaId: string, name: string, value: AreaSchedule): Promise<SettingProblem[]>
}

export function schedulesKind({ areas }: Pick<Settings, 'areas'>, { look }: AroundSchedules = {}): KeyedKind<AreaSchedule> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const NONE: AreaSchedules = {}
  return keyedKind<AreaSchedule>({
    key: SCHEDULE_KEY,
    isThere: (id) => byId.get(id)?.features.includes('schedules') ?? false,
    console: { how: 'free' },
    second: 'never',
    forRuns: 'at_once',
    ofFile: (id) => byId.get(id)?.schedules ?? NONE,
    read(_id, value, key) {
      const reading = readValue<AreaSchedule>(scheduleSchema, value)
      const problems = reading.ok ? problemsOfKey(key!, reading.value) : []
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (value) => value as Json,
    needs: (_id, would) => (Object.keys(would).filter(isOwnSchedule).length > MOST_SCHEDULES ? [{ path: [], message: `would be more than ${MOST_SCHEDULES} schedules that this area has made` }] : []),
    look: async (id, value, key) => (await look?.(id, key!, value)) ?? [],
    async apply(tx, { key, after, at }) {
      await followArea(tx, placeOfSchedule(key), after ?? null, at)
    },
  })
}
