/** What ends by itself beside connections to systems (#2215): the operators read it before, once more when it is over, and it goes away with a new one. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { causesOf, titleOf } from '@nexgile/agent-runtime/alerts'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { listTroubles } from '@nexgile/agent-runtime/store'
import { createTestStore, type TestStore } from '@nexgile/agent-runtime/store/testing'
import { yardlyKeys } from '../../../../infra/dev/fake-business.ts'
import { parseSettings, type SecretToRenew } from '../settings.ts'
import { WhatEnds, type WhatEndsDeps } from '../what-ends.ts'
import { addPerson, call } from './callers.ts'
import { ENV, SOUND } from './sound-settings.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const DAY = 86_400_000
const START = Date.parse('2027-03-01T09:00:00Z')
const clock = { at: START, now: () => new Date(clock.at) }
let t: TestStore
let sql: SQL
/** What the pages and the file have now. */
let have: { channels: object; models: object; modelConnections: object; eventAddresses: object }
let bot: string | null | Error
let renewBy: SecretToRenew[]
let keys: Record<string, string>
let telemetry: WhatEndsDeps['settings']['telemetry']
let program: WhatEnds
let authorities: string
let places: Partial<Pick<WhatEndsDeps['settings'], 'objects' | 'record' | 'secrets'>>
let said: Array<Record<string, unknown>>

const made = (name: string, ends: number, from = -300) => {
  const { certificate, key } = yardlyKeys().issue(name, { from: new Date(START + from * DAY), until: new Date(START + ends * DAY) })
  return { certificate, both: `${certificate}\n${key}` }
}
const start = (): WhatEnds => {
  const settings = parseSettings(SOUND.replaceAll('    roles:', '    features: [channels]\n    roles:'), { folder: tmpdir(), env: ENV })
  return new WhatEnds({
    settings: { ...settings, ...places, get renewBy() { return renewBy }, get telemetry() { return telemetry } },
    areaSettings: { of: (area: string, kind: keyof typeof have) => (area === 'finance' ? have[kind] : {}) } as unknown as WhatEndsDeps['areaSettings'],
    store: t.store, clock,
    channelSecret: async () => { if (bot instanceof Error) throw bot; return bot },
    keys: { read: async (place) => { const found = keys[JSON.stringify(place)]; if (found === undefined) throw new SecretUnreadable('not_there', 'is not there'); return found } } as WhatEndsDeps['keys'],
    get authorities() { return authorities },
    log: { warn: (event: string, more: object) => said.push({ event, ...more }) } as unknown as WhatEndsDeps['log'],
  })
}
const after = async (days: number, area = 'finance') => {
  clock.at += days * DAY
  await program.round(area)
}
const troubles = (area = 'finance') => t.store.inArea(area, (tx) => listTroubles(tx, { limit: 100 }))
const told = async (area?: string) => (await troubles(area)).map(({ code, about: { state, until: _, ...about } }) => `${code} ${Object.values(about).join('/')} ${state}`).sort()

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
  for (const [id, zone] of [['finance', 'Europe/Berlin'], ['sales', 'America/New_York']]) await sql`insert into areas (id, name, time_zone, settings, created_at) values (${id}, ${id}, ${zone}, '{}', now()) on conflict (id) do update set time_zone = excluded.time_zone`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  await sql`delete from troubles`
  clock.at = START
  have = { channels: {}, models: {}, modelConnections: {}, eventAddresses: {} }
  bot = null
  renewBy = []
  keys = {}
  authorities = ''
  telemetry = { record: null, openTelemetry: null } as unknown as typeof telemetry
  said = []
  places = {}
  program = start()
})

describe('the certificate of a bot', () => {
  test('two weeks before, once more when it is over, and gone with a new one', async () => {
    have.channels = { teams: { certificate: 'stored' } }
    bot = made('bot', 30).both
    await after(15)
    expect(await told()).toEqual([])
    await after(2)
    expect(await told()).toEqual(['channel.certificate_ends teams ends'])
    expect((await troubles())[0]!.message).toBe('The certificate with which the bot of Microsoft Teams signs in ends on 2027-03-31 at 11:00 (Europe/Berlin). From then on Microsoft Teams refuses the bot: nobody gets an answer there. An administrator makes a new one, gives it to the app at Microsoft Teams first, and then to the Runtime on the page "Chat programs".')
    await after(14)
    expect(await told()).toEqual(['channel.certificate_ends teams ended'])
    bot = made('bot', 400).both
    await after(0)
    expect(await told()).toEqual([])
  })

  test('while it cannot be read, what was said stays. Without one, and for another area, nothing is said', async () => {
    have.channels = { teams: {}, slack: {}, nobodys: {} }
    bot = made('bot', 5).both
    await after(0)
    await after(0, 'sales')
    for (const broken of [new SecretUnreadable('not_there', 'is not there'), 'no certificate']) {
      bot = broken
      await after(1)
      expect(await told()).toEqual(['channel.certificate_ends teams ends'])
    }
    expect(await told('sales')).toEqual([])
    bot = null
    await after(0)
    expect(await told()).toEqual([])
  })
})

test('a connection to models: of the page always, of the file only where the area uses it', async () => {
  const azure = (certificate: object) => ({ kind: 'azure-openai', address: 'https://x.openai.azure.com', access: { tenant: 't', clientId: 'c', certificate } })
  have.modelConnections = { page: azure({ kept: 'a' }), file: azure({ env: 'CERTIFICATE' }), used: azure({ env: 'CERTIFICATE' }), word: { kind: 'openai', key: { env: 'KEY' } }, gone: azure({ env: 'GONE' }) }
  have.models = { main: { connection: 'used', model: 'm' } }
  keys = { '{"kept":"a"}': made('models', 3).both, '{"env":"CERTIFICATE"}': made('models', 4).both }
  await after(0)
  expect(await told()).toEqual(['model.certificate_ends page ends', 'model.certificate_ends used ends'])
  const [page, used] = ['page', 'used'].map(async (name) => (await troubles()).find(({ about }) => about.connection === name)!.message)
  expect(await page).toBe('The certificate with which the Runtime signs in to the models of the connection "page" ends on 2027-03-04 at 10:00 (Europe/Berlin). From then on its models answer no agent. An administrator makes a new one, gives it to the cloud first, and then to the Runtime on the page "Models".')
  expect(await used).toContain('Whoever runs this Runtime makes a new one')
})

test('who sends events: each certificate by its name, and the new one of the same sender beside the old one is enough', async () => {
  const [shop, bank] = [made('shop.example', 5).certificate, made('bank.example', 900).certificate]
  have.eventAddresses = {
    'loans.orders': { title: 'Orders', sign: { form: 'certificate', certificates: [shop, bank] } },
    'loans.accounts': { sign: { form: 'salesforce', certificate: { certificates: [made('sf', -1).certificate] } } },
    'loans.word': { sign: { form: 'github' } }, 'loans.open': {},
  }
  await after(0)
  expect(await told()).toEqual(['event_address.certificate_ends loans.accounts/sf ended', 'event_address.certificate_ends loans.orders/shop.example ends'])
  expect((await troubles()).find(({ about }) => about.trigger === 'loans.orders')!.message).toBe('The certificate "shop.example" of whoever sends events to the address "Orders" ends on 2027-03-06 at 10:00 (Europe/Berlin). From then on events that come with it are refused. Ask the sender for the new one, and add it to this address beside the old one: both hold until you take the old one away. If nobody sends with this one any more, take it away.')
  have.eventAddresses = { 'loans.orders': { title: 'Orders', sign: { form: 'certificate', certificates: [shop, bank, made('shop.example', 500).certificate] } } }
  await after(0)
  expect(await told()).toEqual([])
})

describe('the settings file', () => {
  test('a day that somebody wrote: 30, 7 and 1 days before, and when it is over, each time anew', async () => {
    renewBy = [{ setting: 'signIn.clientSecret', by: '2027-04-10', area: null }, { setting: 'areas.sales.secret', by: '2027-04-10', area: 'sales' }]
    const heard: string[] = []
    for (let day = 0; day < 45; day++) {
      const before = await told()
      await after(day === 0 ? 0 : 1)
      const now = await told()
      if (now.join() !== before.join()) heard.push(`${new Date(clock.at).toISOString().slice(5, 10)} ${now.join()}`)
      expect(now.length).toBeLessThan(2)
    }
    expect(heard).toEqual(['03-11 settings.ends_soon 30/signIn.clientSecret ends', '04-03 settings.ends_soon 7/signIn.clientSecret ends', '04-09 settings.ends_soon 1/signIn.clientSecret ends', '04-11 settings.ends_soon 0/signIn.clientSecret ended'])
    expect((await troubles())[0]!.message).toBe('The secret "signIn.clientSecret" of the settings file should have been renewed by 2027-04-10. Nobody can sign in to this Runtime once its time is over. Whoever runs this Runtime makes a new one, puts it in its place and starts the program again.')
    await program.round('sales')
    expect(await told('sales')).toEqual(['settings.ends_soon 0/areas.sales.secret ended', 'settings.ends_soon 0/signIn.clientSecret ended'])
    renewBy = [{ setting: 'signIn.clientSecret', by: '2029-04-10', area: null }]
    for (const area of ['finance', 'sales']) {
      await after(0, area)
      expect(await told(area)).toEqual([])
    }
  })

  test('the last hour of the day is still that day', async () => {
    renewBy = [{ setting: 'signIn.clientSecret', by: '2027-03-01', area: null }]
    const at = async (time: string) => {
      clock.at = Date.parse(time)
      await program.round('finance')
      return (await told())[0]
    }
    expect(await at('2027-03-01T22:30:00Z')).toBe('settings.ends_soon 1/signIn.clientSecret ends')
    expect(await at('2027-03-01T22:59:58Z')).toBe('settings.ends_soon 1/signIn.clientSecret ends')
    expect(await at('2027-03-01T23:00:01Z')).toBe('settings.ends_soon 0/signIn.clientSecret ended')
  })

  test('an authority of the company network: each by its name, a new one beside it is enough, and nobody answers for those of a whole system', async () => {
    authorities = [made('Proxy of Acme', 20), made('Old proxy', -100), made('Root of Acme', 3000)].map(({ certificate }) => certificate).join('\n')
    await after(0)
    expect(await told()).toEqual(['settings.ends_soon network.certificates/Old proxy ended', 'settings.ends_soon network.certificates/Proxy of Acme ends'])
    expect((await troubles()).find(({ about }) => about.certificate === 'Proxy of Acme')!.message).toStartWith('The certificate authority "Proxy of Acme" of "network.certificates" in the settings file ends on 2027-03-21 at 10:00 (Europe/Berlin). From then on the Runtime believes no proxy')
    expect(said.map(({ setting }) => setting)).toEqual(['network.certificates Proxy of Acme', 'network.certificates Old proxy'])
    authorities = [made('Proxy of Acme', 20), made('Proxy of Acme', 2000)].map(({ certificate }) => certificate).join('\n')
    await after(0)
    expect(await told()).toEqual([])
    authorities = Array.from({ length: 21 }, (_, at) => made(`Public ${at}`, 3).certificate).join('\n')
    await after(0)
    expect(await told()).toEqual([])
  })

  test('a client of Azure that signs in with a certificate: the key vault, the files and the copies of the record', async () => {
    const azure = (name: string) => ({ kind: 'azure', address: 'https://x.example', access: { tenant: 't', clientId: 'c', certificate: { env: name } } })
    places = { secrets: { azure: azure('VAULT') }, objects: azure('FILES'), record: { copies: azure('GONE') } } as unknown as typeof places
    keys = { '{"env":"VAULT"}': made('vault', 20).both, '{"env":"FILES"}': made('files', 40).both }
    program = start()
    await after(0)
    expect(await told()).toEqual(['settings.ends_soon secrets.azure.access.certificate ends'])
    await after(41)
    expect((await troubles()).map(({ about, message }) => [about.setting, message]).sort()).toEqual([
      ['objects.azure.access.certificate', expect.stringContaining('ended on 2027-04-10 at 11:00 (Europe/Berlin). Since then no file and no long answer can be kept or opened, and work stops.')],
      ['secrets.azure.access.certificate', expect.stringContaining('Since then no secret that lies in the key vault can be read.')],
    ])
  })

  test('a certificate the program reads itself needs no day. The log says both once a day', async () => {
    const target = { url: 'https://collector.example.com', tls: { ca: null, cert: made('runtime', 40).certificate, key: 'x' } }
    telemetry = { record: { to: { kind: 'https', target } }, openTelemetry: { target } } as unknown as typeof telemetry
    await after(9)
    expect([await told(), said]).toEqual([[], []])
    await after(2)
    await after(0.1)
    await after(0, 'sales')
    expect(await told()).toEqual(['settings.ends_soon telemetry.openTelemetry.certificate ends', 'settings.ends_soon telemetry.record.certificate ends'])
    expect((await troubles()).map(({ message }) => message)[0]).toMatch(/^The certificate "telemetry\.\w+\.certificate" of the settings file ends on 2027-04-10 at 11:00 \(Europe\/Berlin\)\. From then on the system behind it takes nothing more from this Runtime\./)
    expect(said).toEqual(['record', 'openTelemetry'].map((name) => ({ event: 'settings_end_soon', setting: `telemetry.${name}.certificate`, until: new Date(START + 40 * DAY).toISOString() })))
    await after(1)
    expect(said).toHaveLength(4)
  })
})

test('an alert for what ends names each of them', async () => {
  have.channels = { teams: {} }
  bot = made('bot', 5).both
  have.eventAddresses = { 'loans.orders': { sign: { form: 'certificate', certificates: [made('shop.example', 5).certificate] } } }
  have.modelConnections = { azure: { kind: 'azure-openai', access: { certificate: { kept: 'a' } } } }
  keys = { '{"kept":"a"}': made('models', 5).both }
  renewBy = [{ setting: 'signIn.clientSecret', by: '2027-03-06', area: null }]
  await after(0)
  const when = { kind: 'ends_soon', days: 2 } as const
  // the day that somebody wrote counts as it is, whatever the alert says of the others
  const titles = async (days: number) => {
    const { there } = await t.store.inArea('finance', (tx) => causesOf(tx, { ...when, days }, clock.now(), { alert: 'ends', timeZone: 'Europe/Berlin', budgets: [], isStopped: false }))
    return there.map((cause) => titleOf(when, cause, clock.now(), 'Europe/Berlin')).sort()
  }
  expect(await titles(2)).toEqual(['The time of "signIn.clientSecret" of the settings file ends on 2027-03-06'])
  expect(await titles(14)).toEqual([
    'The certificate "shop.example" of the address "loans.orders" ends on 2027-03-06',
    'The certificate of the bot of "teams" ends on 2027-03-06',
    'The certificate of the connection "azure" to models ends on 2027-03-06',
    'The time of "signIn.clientSecret" of the settings file ends on 2027-03-06',
  ])
})

test('the whole program looks at it from its start on, and an operator of each area reads it', async () => {
  const whole = await createInstallation()
  try {
    const day = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10)
    const running = await whole.start({}, whole.settings((text) => `${text}\nrenewBy: { signIn.clientSecret: ${day} }\n`))
    for (const area of ['finance', 'sales']) {
      const ada = await addPerson(running, `Ada of ${area}`, { [area]: ['administrator'] })
      const read = async () => ((await call(running, ada, 'GET', `/api/v1/areas/${area}/troubles`)).body.troubles as Array<{ code: string; about: object; message: string }>).filter(({ code }) => code === 'settings.ends_soon')
      await until('it is said', async () => (await read()).length > 0)
      expect(await read()).toEqual([expect.objectContaining({ about: expect.objectContaining({ setting: 'signIn.clientSecret', days: '7', state: 'ends' }), message: expect.stringContaining(`should be renewed by ${day}. Nobody can sign in`) })])
    }
    expect(whole.lines.filter(({ event }) => event === 'settings_end_soon')).toMatchObject([{ setting: 'signIn.clientSecret' }])
  } finally {
    await whole.drop()
  }
}, 60_000)
