/**
 * The memory service of another company that an area uses (MEM-3, #2083), as the setting `memoryServices.<kind>`: where it is, where its key lies, and
 * the yes to that texts leave the network. The settings file names none: who says yes, when and why stands in the record of the area. With the change
 * that sets it up the entries begin to go there, and with the one that takes it away they come back (agent-memory/service). An area reads from one, and
 * moves to another one at most.
 *
 * What the settings file says about them: which ones an area may use at all (`memory.services`), and at which cloud the Runtime signs in as its own
 * machine (`connectionHosts`), because what this identity may do is a right of the installation. Above it stand the rules of the whole organisation,
 * which can name the memory services that any area may use, or say that there are none (docs/agents/content-rules.md).
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { beginService, dropServiceKey, isMachineSignIn, leaveService, MEMORY_SERVICE_NAMES, memoryServiceKind, memoryServiceSchema, type MemoryServiceKind, type MemoryServiceSettings, movedMeanwhile, setService, setTalks, whyNotService } from '@nexgile/agent-runtime/agent-memory'
import type { Clock, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AreaSettings, readValue, type Settings } from '../settings.ts'
import type { ServerRules } from './connections.ts'

/** Every address that these settings lead to, with the field that says it. */
const addressesOf = (kind: MemoryServiceKind, settings: MemoryServiceSettings): Array<[field: string, address: string]> => [['address', kind.addressOf(settings)], ...(settings.signInAddress === undefined ? [] : [['signInAddress', settings.signInAddress] as [string, string]])]

/** Whether the rules of the organisation let any area use this service. It is asked each time, because a new version of them holds within seconds. Null: they do. */
export type OrganizationAbove = (service: string) => string | null
/** By what it is asked about: a memory service, a place outside in which code and browsers run, or a service of a cloud that checks texts. */
export interface OrganizationRulesAbove {
  memory?: OrganizationAbove
  outside?: OrganizationAbove
  cloud?: OrganizationAbove
}
export interface Forbidden {
  by: 'organization' | 'settings_file'
  message: string
}

/** Why this area may not use the service, whatever its settings are. Null: it may. */
export function whyNotHere({ memory }: Pick<AreaSettings, 'memory'>, service: string, above: OrganizationAbove): Forbidden | null {
  const rule = above(service)
  if (rule !== null) return { by: 'organization', message: rule }
  const message = whyNotInFile(memory, service)
  return message === null ? null : { by: 'settings_file', message }
}
function whyNotInFile(memory: AreaSettings['memory'], service: string): string | null {
  if (memory.services === null || memory.services.includes(service)) return null
  return memory.services.length === 0 ? 'Whoever runs the Runtime has said in the settings file that what agents remember stays in this network ("memory.services" of the area).' : 'Whoever runs the Runtime has said in the settings file which memory services this area may use, and this one is not among them ("memory.services" of the area).'
}

/** The Runtime signs in as its own machine only where whoever runs it has said so. Null: it may. */
export function whyNotMachine({ connectionHosts }: Pick<AreaSettings, 'connectionHosts'>, isInDevelopment: boolean, address: string): string | null {
  const host = new URL(address).hostname
  return isInDevelopment || connectionHosts.includes(host) ? null : `is the identity of the installation, so the settings file says where it signs in. Whoever runs the Runtime can name the host "${host}" there, under "connectionHosts" of the area`
}

export function memoryServicesKind({ areas, development }: Pick<Settings, 'areas' | 'development'>, clock: Pick<Clock, 'now'>, rules: ServerRules, above: OrganizationAbove = () => null): KeyedKind<MemoryServiceSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return keyedKind<MemoryServiceSettings>({
    key: new RegExp(`^(?:${MEMORY_SERVICE_NAMES.join('|')})$`),
    console: { how: 'free' },
    onPagesAlone: true,
    second: 'never',
    forRuns: 'at_once',
    isThere: (id) => byId.get(id)?.features.includes('memory') ?? false,
    ofFile: () => ({}),
    read(id, value, key) {
      const kind = memoryServiceKind(key!)!
      const reading = readValue(memoryServiceSchema(kind), value)
      if (!reading.ok) return reading
      const area = byId.get(id)
      // the rules of the organisation are not a part of reading it: with another version of them the same setting holds again (`mayUse`)
      const isForbidden = area ? whyNotInFile(area.memory, key!) : null
      if (isForbidden !== null) return { ok: false, problems: [{ path: [], message: isForbidden }] }
      const notMachine = area && isMachineSignIn(reading.value) ? whyNotMachine(area, development !== null, kind.addressOf(reading.value)) : null
      const problems: SettingProblem[] = [
        ...addressesOf(kind, reading.value).flatMap(([field, address]) => {
          const message = rules.check(id, address, 'memory')
          return message === null ? [] : [{ path: [field], message }]
        }),
        ...(notMachine === null ? [] : [{ path: ['signIn'], message: notMachine }]),
      ]
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (value) => value as unknown as JsonObject,
    // the fields of a tool can be called "key" or "token". What stands in them is looked at when the setting is read
    isNoSecret: (path) => path[0] === 'join' || (path.length === 1 && path[0] === 'key'),
    async look(id, value, key) {
      const rule = above(key!)
      if (rule !== null) return [{ path: [], message: rule }]
      const looked = await Promise.all(addressesOf(memoryServiceKind(key!)!, value).map(async ([field, address]) => ({ path: [field], message: await rules.look(id, address, 'memory') })))
      return looked.flatMap(({ path, message }) => (message === null ? [] : [{ path, message }]))
    },
    users: async () => ({
      hold: async () => {},
      async problems(tx, { key, before, after }) {
        const message = after ? await whyNotService(tx, key, before, after) : null
        return message === null ? [] : [{ path: [], message }]
      },
      async doubts(tx, { key, after }) {
        const message = after ? null : await movedMeanwhile(tx, key)
        return message === null ? [] : [{ code: 'has_moved', message }]
      },
    }),
    async apply(tx, { key: kind, before, after, number, by, at }) {
      if (after === undefined) return leaveService(tx, kind, at)
      if (before === undefined) {
        await beginService(tx, { kind, setting: number, at })
        return setTalks(tx, kind, after, at)
      }
      await setService(tx, kind, number)
      if (before.talks !== after.talks) await setTalks(tx, kind, after, at)
      // the one that was given on the page is not needed where the key service of the company has it
      if (after.key !== 'stored') await dropServiceKey(tx, clock, kind, { kind: 'person', id: by })
    },
  })
}
