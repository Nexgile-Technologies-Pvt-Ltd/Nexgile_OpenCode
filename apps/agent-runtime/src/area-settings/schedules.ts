/**
 * The schedules of an area as settings `schedules.<name>` (FLW-1, #2062). A page changes them as freely as the settings file: a schedule gives no right, and
 * its runs go through the same gateway, limits and approvals as every other one. The clock looks into the row of the start, so a change is written there too.
 */
import { actorOfChange, type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type AreaSchedule, type AreaSchedules, type CallMethod, changes, isOwnSchedule, MOST_SCHEDULES, placeOfSchedule, problemsOfKey, SCHEDULE_KEY, scheduleSchema } from '@nexgile/agent-runtime/schedules'
import { type AreaTx, getAccessKey, getPersonInArea } from '@nexgile/agent-runtime/store'
import { followArea } from '@nexgile/agent-runtime/triggers'
import { CALL_MAKERS, readValue, type Settings } from '../settings.ts'

export interface AroundSchedules {
  /** Whether the active release has what the schedule names, and whether its input fits. */
  look?(areaId: string, name: string, value: AreaSchedule): Promise<SettingProblem[]>
  /** The roles that may make a call that can change something. */
  callMakers?(areaId: string): readonly string[]
}

/** Why somebody with these roles may not let a schedule make this call, or call it now with what a form says. Null: they may. */
export function whyNotMade(method: CallMethod, makers: readonly string[], roles: Iterable<string>): string | null {
  if (!changes(method) || [...roles].some((role) => makers.includes(role))) return null
  const words = makers.length === 0 ? 'This area lets nobody make a call that can change something in another system' : `A call that can change something in another system needs the role ${makers.join(' or ')} in this area`
  return `${words} (callMakers). With GET or HEAD it only reads.`
}

/** Of whoever has made a change, as its row names them. */
async function rolesNow(tx: AreaTx, by: string): Promise<string[]> {
  const { kind, id } = actorOfChange(by)
  if (kind === 'person') return (await getPersonInArea(tx, id))?.roles ?? []
  const key = await getAccessKey(tx, id)
  return key && key.revokedAt === null ? [key.role] : []
}

export function schedulesKind({ areas }: Pick<Settings, 'areas'>, { look, callMakers }: AroundSchedules = {}): KeyedKind<AreaSchedule> {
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
    users: async (id) => ({
      hold: async () => {},
      problems: async () => [],
      // whoever stops a call needs no more than the right to change settings
      mayNot: async (tx, { after, by }) => (after?.call ? whyNotMade(after.call.method, callMakers?.(id) ?? CALL_MAKERS, await rolesNow(tx, by)) : null),
    }),
    async apply(tx, { key, after, at }) {
      await followArea(tx, placeOfSchedule(key), after ?? null, at)
    },
  })
}
