/**
 * Who uses the secrets of an area (TOL-1, docs/agents/named-secrets.md): every place that can name one is found, on a page and in the settings file. One that is not
 * found would be missing on the page of its secret, would not be asked before a new value holds, and would lose its secret when somebody deletes it.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { Glob } from 'bun'
import { areaSettingKinds } from '../area-settings/kinds.ts'
import { SETTINGS_OF_PAGES } from '../area-settings/names.ts'
import { inWords, SecretUses, SETTINGS_WITH_SECRETS, type SettingWithSecrets, type UseOf, USES_OF, withSecretAt } from '../area-settings/secret-uses.ts'
import { parseSettings } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const NAMED = { named: 'shop-key' }
const PERSON = { person: { authorize_url: 'https://sign-in.example.com/authorize', token_url: 'https://sign-in.example.com/token', client_id: 'agents' } }
/** Values of pages with every place in which a secret can stand, and what each one is called there. A new kind of place has a line here. */
const ON_PAGES: Array<[of: UseOf, setting: string, value: JsonObject, parts: Array<string | null>, goesTo: string[]]> = [
  ['connection', 'connections.shop', { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: 'bearer' }, secret: 'stored' }, [null], ['shop.example.com']],
  ['connection', 'connections.with-people', { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: PERSON }, secret: 'stored' }, [null], ['shop.example.com', 'sign-in.example.com']],
  ['connection', 'connections.to-dos', { kind: 'app', settings: { app: 'todoist', sign_in: 'key' }, secret: 'stored', events: { secret: 'stored' } }, [null, 'events'], ['api.todoist.com']],
  ['connection', 'connections.books', { kind: 'sql', settings: { system: 'postgresql', host: 'db.example.com', port: 6432, database: 'books', user: 'reader' }, secret: 'stored' }, [null], ['db.example.com:6432']],
  ['worker', 'connections.prices', { kind: 'worker', settings: { functions: { computeTax: { secrets: ['tariff-key', 'log-key'] } } }, secrets: { 'tariff-key': 'stored', 'log-key': 'stored' } }, ['tariff-key', 'log-key'], ['worker prices']],
  ['mcp', 'connections.help-desk', { kind: 'mcp', settings: { url: 'https://mcp.example.com/mcp', sign_in: 'bearer' }, secret: 'stored' }, [null], ['mcp.example.com']],
  ['other_agent', 'connections.freight', { kind: 'a2a', settings: { url: 'https://freight.example.com', sign_in: 'bearer', skills: { 'find-shipment': 'reads' } }, secret: 'stored' }, [null], ['freight.example.com']],
  ['site', 'connections.portals', { kind: 'web', settings: { browser: true, sites: ['portal.example.com'], sign_ins: { 'portal.example.com': { name: 'agents' } } }, secrets: { 'portal.example.com': 'stored' } }, ['portal.example.com'], ['portal.example.com']],
  ['model', 'modelConnections.house', { kind: 'openai-compatible', address: 'https://models.example.com/v1', key: 'stored' }, ['key'], ['models.example.com']],
  ['model', 'modelConnections.azure', { kind: 'azure-openai', address: 'https://acme.openai.azure.com', access: { tenant: 'acme.example.com', clientId: 'agents', secret: 'stored' } }, ['secret'], ['acme.openai.azure.com']],
  ['model', 'modelConnections.bedrock', { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: 'stored' } }, ['key'], ['bedrock-runtime.eu-central-1.amazonaws.com']],
  ['model', 'modelConnections.bedrock-keys', { kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: 'stored', secretAccessKey: 'stored' } }, ['accessKeyId', 'secretAccessKey'], ['bedrock-runtime.eu-central-1.amazonaws.com']],
  ['model', 'modelConnections.vertex', { kind: 'google-vertex', project: 'acme-agents', location: 'europe-west4', access: { serviceAccount: 'stored' } }, ['serviceAccount'], ['europe-west4-aiplatform.googleapis.com']],
  ['channel', 'channels.slack', { name: 'Agents', agents: ['help-desk.clerk'], botToken: 'stored', signingSecret: 'stored' }, ['botToken', 'signingSecret'], ['channel slack']],
  ['channel', 'channels.telegram', { agents: ['help-desk.clerk'], botToken: 'stored' }, ['botToken'], ['channel telegram']],
  ['event_address', 'eventAddresses.nights_returns__k3f9a2xy', { title: 'Returned orders', sign: { form: 'standard' } }, [null], []], // gitleaks:allow: a test value, not a secret (OPS-05)
  // it is signed with a secret of the area alone, so there is none of its own
  ['report', 'reports.costs', { what: { time: 'last_week', by: 'agent' }, each: 'monday', at: '07:00', to: { by: 'webhook', address: 'https://bi.example.com/use', secret: { named: 'other-key' } } }, [null], []], // gitleaks:allow: a test value, not a secret (OPS-05)
  ['memory', 'memoryServices.mem0', { address: 'https://api.mem0.ai', key: 'stored', textsLeaveTheNetwork: true }, [null], ['api.mem0.ai']],
  ['outside_place', 'outsidePlaces.e2b', { key: { named: 'other-key' }, leavesTheNetwork: true, template: 'nexgile-box' }, [null], ['api.e2b.app']], // gitleaks:allow: a test value, not a secret (OPS-05)
  ['outside_place', 'outsidePlaces.browserbase', { key: { named: 'other-key' }, leavesTheNetwork: true, region: 'eu-central-1' }, [null], ['api.browserbase.com']], // gitleaks:allow: a test value, not a secret (OPS-05)
  // its key never lies in the setting itself, so the place that it has before is another secret of the area
  ['page_service', 'pageServices.azure-document-intelligence', { address: 'https://pages.cognitiveservices.azure.com', key: { named: 'other-key' }, priceOf1000: '10.00', pagesLeaveTheNetwork: true }, [null], ['pages.cognitiveservices.azure.com']], // gitleaks:allow: a test value, not a secret (OPS-05)
]

/** The settings file with a secret of the area in every place that takes one. */
const FILE = `${SOUND.replace(/^( {4})timeZone: Europe\/Berlin\n/m, `$&    features: [connections, settings, mcp, a2a, models, chat, channels, event_addresses, memory, usage, web, computers, sealed_box]
    secrets: { shop-key: { place: stored } }
    connections:
      shop: { kind: http, settings: { url: https://shop.example.com/v1, sign_in: bearer }, secret: { named: shop-key } }
      help-desk: { kind: mcp, settings: { url: https://mcp.example.com/mcp, sign_in: bearer }, secret: { named: shop-key } }
      freight: { kind: a2a, settings: { url: https://freight.example.com, sign_in: bearer, skills: { find-shipment: reads } }, secret: { named: shop-key } }
      prices: { kind: worker, settings: { functions: { computeTax: { secrets: [tariff-key] } } }, secrets: { tariff-key: { named: shop-key } } }
      to-dos: { kind: app, settings: { app: todoist, sign_in: key }, secret: { named: shop-key }, events: { secret: { named: shop-key }, oldSecret: { named: shop-key } } }
      portals: { kind: web, settings: { browser: true, sites: [portal.example.com], sign_ins: { portal.example.com: { name: agents } } }, secrets: { portal.example.com: { named: shop-key } } }
    channels:
      telegram: { agents: [help-desk.clerk], botToken: { named: shop-key } }
    events:
      orders.returns.sent: { secret: { named: shop-key }, oldSecret: { named: shop-key } }
    eventAddresses:
      nights_returns__k3f9a2xy: { title: Returned orders, sign: { form: standard }, secret: { named: shop-key } }
    reports:
      costs: { what: { time: last_month, by: cost_centre }, each: month, to: { by: webhook, address: https://bi.example.com/use, secret: { named: shop-key } } }
    checks:
      content-safety: { places: [input] }
`)}checks:
  content-safety: { kind: azure-content-safety, url: https://safety.example.com, access: { key: { named: shop-key } } }
models:
  connections: {}
  areaConnections:
    finance:
      house: { kind: openai-compatible, address: https://models.example.com/v1, key: { named: shop-key } }
  areas:
    finance:
      main: { connection: house, model: large }
`
const read = (text = SOUND.replace(/^( {4})timeZone: /gm, '$1features: [connections, settings, mcp, a2a, models, chat, channels, event_addresses, memory, usage, web, computers, sealed_box]\n$1timeZone: ')) => parseSettings(text, { folder: '/tmp', env: ENV })
const usesIn = (settings = read()): { uses: SecretUses; kinds: ReturnType<typeof areaSettingKinds> } => {
  const kinds = areaSettingKinds(settings)
  return { kinds, uses: new SecretUses(settings, () => kinds as never) }
}

describe('on a page', () => {
  test.each(ON_PAGES)('%s: %s', (of, setting, own, parts, goesTo) => {
    const { kinds, uses } = usesIn()
    const [id, key] = [setting.slice(0, setting.indexOf('.')) as SettingWithSecrets, setting.slice(setting.indexOf('.') + 1)]
    // with secrets of its own there is nobody to tell
    expect(uses.inValue('finance', setting, own).map(({ secret }) => secret)).toEqual(of === 'report' || of === 'page_service' || of === 'outside_place' ? ['other-key'] : [])
    expect(kinds[id].read('finance', own as never, key)).toMatchObject({ ok: true })
    for (const part of parts) {
      const value = withSecretAt(setting, part, own, NAMED)!
      // the setting takes it, writes it as it was, and it is found at this place and at no other one
      const reading = kinds[id].read('finance', value as never, key)
      expect(reading).toMatchObject({ ok: true })
      const written = kinds[id].write((reading as unknown as { value: never }).value) as Json
      const found = uses.inValue('finance', setting, written)
      expect(found).toMatchObject([{ id: part === null ? setting : `${setting}#${part}`, secret: 'shop-key', of, name: key, part, from: 'page' }])
      // it stays here where only a signature is checked with it
      expect(found[0]!.goesTo).toEqual(goesTo)
    }
    expect(withSecretAt(setting, 'nobody', own, NAMED)).toBeNull()
  })

  test('every setting with a place for a secret has a value above, and every setting of a page that takes one is known', () => {
    expect([...new Set(ON_PAGES.map(([, setting]) => setting.split('.')[0]!))].toSorted()).toEqual([...SETTINGS_WITH_SECRETS].toSorted())
    expect(SETTINGS_WITH_SECRETS.filter((name) => !Object.hasOwn(SETTINGS_OF_PAGES, name))).toEqual([])
  })
})

describe('in the settings file', () => {
  const settings = read(FILE)
  const { uses } = usesIn(settings)

  /** Each `{ named: … }` that stands anywhere in the settings of an area, and in the connections and checks that it uses. */
  function* namedIn(value: unknown): Generator<string> {
    if (typeof value !== 'object' || value === null) return
    if ('named' in value && typeof value.named === 'string') yield value.named
    else for (const one of Object.values(value)) yield* namedIn(one)
  }

  test('every place that names a secret is found', () => {
    const found = uses.of('finance', [])
    expect(found.map(({ id }) => id)).toEqual([
      'channels.telegram#botToken', 'checks.content-safety#key', 'connections.freight', 'connections.help-desk', 'connections.portals#portal.example.com', 'connections.prices#tariff-key', 'connections.shop', 'connections.to-dos', 'connections.to-dos#events',
      'connections.to-dos#events.old', 'eventAddresses.nights_returns__k3f9a2xy', 'events.orders.returns.sent', 'events.orders.returns.sent#old', 'modelConnections.house#key', 'reports.costs',
    ])
    expect(found.every(({ secret, from }) => secret === 'shop-key' && from === 'file')).toBe(true)
    const { areas: [finance], checks, models } = settings
    // the newer secret for events stands in `moreSecrets` too
    const connections = finance!.connections.map(({ events, ...one }) => [one, events?.places.slice(1)])
    expect(found).toHaveLength([...namedIn([{ ...finance, connections }, checks, models])].length)
    expect(uses.of('sales', [])).toEqual([])
  })

  test('what a page says in the place of the file counts, and what it takes away beside the file does not', () => {
    const ids = (newest: Array<{ name: string; value: Json | null }>) => uses.of('finance', newest).map(({ id, from }) => `${id} ${from}`)
    const own = { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: 'bearer' }, secret: 'stored' }
    // the file goes on with its own connection, so its secret is in use as long as the page does not say that its own stands instead of it
    expect(ids([{ name: 'connections.shop', value: own }])).toContain('connections.shop file')
    expect(ids([{ name: 'connections.other', value: { ...own, secret: NAMED } }])).toContain('connections.other page')
  })
})

test('every kind of place is tried above, and has words of its own', () => {
  const tried = new Set<string>(ON_PAGES.map(([of]) => of))
  for (const { of } of usesIn(read(FILE)).uses.of('finance', [])) tried.add(of)
  expect([...tried].toSorted()).toEqual([...USES_OF].toSorted())
  const all = USES_OF.map((of) => inWords([{ of, name: 'x' }]))
  expect(new Set(all).size).toBe(USES_OF.length)
  expect(inWords(USES_OF.map((of) => ({ of, name: 'x' })))).toEndWith(`and ${USES_OF.length - 5} more`)
})

/** Where the settings read a place that a secret of the area can stand in. Whoever adds one adds the place to `secret-uses.ts`, a line to `ON_PAGES` or to `FILE`, and the file here. */
const READERS = [
  'apps/agent-runtime/src/area-settings/channels.ts', 'apps/agent-runtime/src/area-settings/connections.ts', 'apps/agent-runtime/src/channel-programs.ts', 'apps/agent-runtime/src/cloud-check-settings.ts', 'apps/agent-runtime/src/connectors-part.ts',
  'apps/agent-runtime/src/event-secrets.ts', 'apps/agent-runtime/src/hash-keys.ts', 'apps/agent-runtime/src/routes/memory-services.ts',
  'packages/agent-runtime/src/agent-memory/service/settings.ts', 'packages/agent-runtime/src/event-addresses/setting.ts', 'packages/agent-runtime/src/models/settings.ts',
  'packages/agent-runtime/src/outside-places/settings.ts', 'packages/agent-runtime/src/recognition/pieces/services/settings.ts', 'packages/agent-runtime/src/usage/planned.ts',
]
test('no other part of the settings reads one', async () => {
  const root = join(import.meta.dir, '../../../..')
  const found: string[] = []
  for (const folder of ['apps/agent-runtime/src', 'packages/agent-runtime/src']) {
    for await (const name of new Glob('**/*.ts').scan(join(root, folder))) {
      const file = name.replaceAll('\\', '/')
      if (file.includes('__tests__/') || file.startsWith('secrets/')) continue
      if (/\b(secretPlace|outerPlace|namedPlace|serviceKeyPlace|isPlaceOfPage)\b/.test(await Bun.file(join(root, folder, file)).text())) found.push(`${folder}/${file}`)
    }
  }
  expect(found.toSorted()).toEqual(READERS)
})
