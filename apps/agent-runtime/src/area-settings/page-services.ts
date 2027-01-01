/**
 * The service of another company that reads everything on the pages of an area (BLD-4, #2203), as the setting `pageServices.<kind>`: where it is, how the
 * Runtime signs in, in which secret of the area its key lies, what a page costs there, and the yes to pictures of pages that leave the network. Nothing
 * goes there before `pageReading` names it, and that needs a second administrator.
 *
 * What the settings file says about them: which ones an area may use at all (`files.pictures.services`), and at which cloud the Runtime signs in as its own
 * machine (`connectionHosts`), because what this identity may do is a right of the installation.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { asMachine, PAGE_SERVICE_NAMES, type PageReading, pageServiceKind, pageServiceSchema, type PageServiceSettings } from '@nexgile/agent-runtime/recognition'
import { type AreaSettings, readValue, type Settings } from '../settings.ts'
import type { ServerRules } from './connections.ts'
import { whyNotMachine } from './memory-services.ts'

/** Files of runs have pages, and so have the documents of a knowledge base. */
export const readsPages = (area: Pick<AreaSettings, 'features'> | undefined): boolean => area !== undefined && (area.features.includes('files') || area.features.includes('knowledge'))

/** Why this area may not use the service, whatever its settings are. Null: it may. */
export function whyNotPageService({ files }: Pick<AreaSettings, 'files'>, service: string): string | null {
  const { services } = files.pictures
  if (services === null || services.includes(service)) return null
  return services.length === 0 ? 'Whoever runs the Runtime has said in the settings file that the pages of this area go to no service ("files.pictures.services" of the area).' : 'Whoever runs the Runtime has said in the settings file which services may read the pages of this area ("files.pictures.services"), and this one is not among them.'
}

export function pageServicesKind({ areas, development }: Pick<Settings, 'areas' | 'development'>, rules: ServerRules): KeyedKind<PageServiceSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return keyedKind<PageServiceSettings>({
    key: new RegExp(`^(?:${PAGE_SERVICE_NAMES.join('|')})$`),
    console: { how: 'free' },
    onPagesAlone: true,
    // the pages go to another place from then on
    second: 'looser',
    looser: (from, to) => (from.address === to.address && Bun.deepEquals(from.place, to.place) ? [] : [{ path: from.address === to.address ? ['place'] : ['address'], message: 'lets the pictures of pages go to another place' }]),
    forRuns: 'at_once',
    isThere: (id) => readsPages(byId.get(id)),
    ofFile: () => ({}),
    read(id, value, key) {
      const kind = pageServiceKind(key!)!
      const reading = readValue(pageServiceSchema(kind), value)
      if (!reading.ok) return reading
      const area = byId.get(id)
      const isForbidden = area ? whyNotPageService(area, key!) : null
      if (isForbidden !== null) return { ok: false, problems: [{ path: [], message: isForbidden }] }
      const address = kind.addressOf(reading.value)
      const [notThere, notMachine] = [rules.check(id, address, 'page_service'), area && asMachine(reading.value) ? whyNotMachine(area, development !== null, address) : null]
      const problems: SettingProblem[] = [...(notThere === null ? [] : [{ path: ['address'], message: notThere }]), ...(notMachine === null ? [] : [{ path: ['signIn'], message: notMachine }])]
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (value) => value as unknown as JsonObject,
    isNoSecret: (path) => path.length === 1 && path[0] === 'key',
    async look(id, value, key) {
      const message = await rules.look(id, pageServiceKind(key!)!.addressOf(value), 'page_service')
      return message === null ? [] : [{ path: ['address'], message }]
    },
    needs(_id, would, now, key) {
      return key !== undefined && !Object.hasOwn(would, key) && (now('pageReading') as PageReading).by === key ? [{ path: [], message: 'reads the pages of this area now ("pageReading"). Name another reader first' }] : []
    },
  })
}
