/**
 * The memory service of another company that an area uses (MEM-3, #2083), as the setting `memoryServices.<kind>`: where it is, where its key lies, and
 * the yes to that texts leave the network. The settings file names none: who says yes, when and why stands in the record of the area. An area has one at
 * most. With the change that sets it up the entries begin to go there, and with the one that takes it away they come back (agent-memory/service).
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { beginService, dropServiceKey, leaveService, MEMORY_SERVICE_NAMES, memoryServiceKind, memoryServiceSchema, type MemoryServiceSettings, setService, whyNotService } from '@nexgile/agent-runtime/agent-memory'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { readValue, type Settings } from '../settings.ts'
import type { ServerRules } from './connections.ts'

const inAddress = (message: string | null): SettingProblem[] => (message === null ? [] : [{ path: ['address'], message }])

export function memoryServicesKind({ areas }: Pick<Settings, 'areas'>, clock: Pick<Clock, 'now'>, rules: ServerRules): KeyedKind<MemoryServiceSettings> {
  const withPart = new Set(areas.filter(({ features }) => features.includes('memory')).map(({ id }) => id))
  return keyedKind<MemoryServiceSettings>({
    key: new RegExp(`^(?:${MEMORY_SERVICE_NAMES.join('|')})$`),
    console: { how: 'free' },
    onPagesAlone: true,
    second: 'never',
    forRuns: 'at_once',
    isThere: (id) => withPart.has(id),
    ofFile: () => ({}),
    read(id, value, key) {
      const reading = readValue(memoryServiceSchema(memoryServiceKind(key!)!), value)
      const problems = reading.ok ? inAddress(rules.check(id, reading.value.address, 'memory')) : []
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (value) => value,
    isNoSecret: (path) => path.length === 1 && path[0] === 'key',
    look: async (id, { address }) => inAddress(await rules.look(id, address, 'memory')),
    users: async () => ({
      hold: async () => {},
      async problems(tx, { key, before, after }) {
        const message = after ? await whyNotService(tx, key, before, after) : null
        return message === null ? [] : [{ path: [], message }]
      },
    }),
    async apply(tx, { key: kind, before, after, number, by, at }) {
      if (after === undefined) return leaveService(tx, kind, at)
      if (before === undefined) return beginService(tx, { kind, setting: number, at })
      await setService(tx, kind, number)
      // the one that was given on the page is not needed where the key service of the company has it
      if (after.key !== 'stored') await dropServiceKey(tx, clock, kind, { kind: 'person', id: by })
    },
  })
}
