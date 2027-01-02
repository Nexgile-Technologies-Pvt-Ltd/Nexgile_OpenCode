/**
 * Microsoft Teams, set up by an administrator on a page (CHN-2, #1990), with the whole program: the made-up Teams of `infra/dev` sends its events to it
 * over HTTP, and the example "helpdesk" answers with its real conversations, files, checks and record.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { $ } from 'bun'
import { unzipSync } from 'fflate'
import { cardProblem, DEV_ENTRA, entraId, type FakeApps, PEOPLE, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import type { PartsBase, Program } from '../program.ts'
import { SavedChannels } from '../saved-channels.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { TEAMS } from './made-up-channels.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const PAGE = '/api/v1/areas/finance/channels'
const SECRET = DEV_ENTRA.bot.clientSecret
const ISSUER = `https://login.microsoftonline.com/${DEV_ENTRA.tenantId}/v2.0`
const desk = new HelpdeskWorld()
let apps: FakeApps
let teams: World
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let mia: Talker

const settingsOf = (text: string): string => desk.settings(text).replace('features: [chat]', 'features: [chat, channels, files, settings]').replace('https://sign-in.example.com', ISSUER)
const signIn: typeof desk.fetch = (url, init) => (String(url).startsWith(ISSUER) ? Promise.resolve(Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/keys` })) : desk.fetch(url, init))
/** Only one program of a process has an engine. The others give their work to it. */
const ANOTHER = ({ areaSettingsPart, channels }: PartsBase) => [areaSettingsPart, channels]

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  teams = apps.openWorld()
  teams.limits(false)
  t = await createInstallation(settingsOf)
  program = await t.start({ fetch: signIn, channels: { madeUp: teams.url } })
  await helpdeskIn(program)
  ;[ada, max] = [await addPerson(program, 'Ada', { finance: ['administrator'] }), await addPerson(program, 'Max', { finance: ['administrator'] })]
  mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
  // as her sign-in at Microsoft Entra says it
  await t.owner`update people set directory_id = ${`${DEV_ENTRA.tenantId}/${entraId(PEOPLE.find(({ key }) => key === 'mia')!)}`} where id = ${mia.who.id}`
})
afterAll(async () => {
  await t?.drop()
  await apps?.stop()
  await desk.stop()
})
const another = () => t.start({ fetch: signIn, channels: { madeUp: teams.url }, parts: ANOTHER })
/** A certificate for the bot with its key, which Microsoft Entra knows. */
async function certificate(): Promise<string> {
  const pem = await $`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=bot -keyout - -out - 2>/dev/null`.text()
  await teams.do('microsoft', 'certificate', { app: 'bot', pem: pem.slice(pem.indexOf('-----BEGIN CERTIFICATE-----')) })
  return pem
}
beforeEach(async () => {
  desk.script = () => 'Good morning.'
  desk.heard.length = 0
  teams.reset()
  teams.clearFaults()
  teams.limits(false)
  await teams.do('teams', 'bot', { messaging_endpoint: `${program.url}/api/v1/channels/teams/finance` })
})

const ask = (method: string, path: string, body?: unknown, who = ada, by = program) => call(by, who, method, `${PAGE}${path}`, body)
const channel = async (by = program) => (await ask('GET', '/teams', undefined, ada, by)).body
async function save(settings: object = TEAMS, secrets: object = {}, who = ada) {
  const { status, body } = await ask('PUT', '/teams', { settings, secrets, replaces: (await channel()).change, reason: 'We work in Teams' }, who)
  return body.error ? { status, reason: body.error.reason, fields: body.error.fields } : { status, ...body }
}
const takeAway = async () => {
  const { from, change } = await channel()
  if (from === 'page') expect((await call(program, ada, 'POST', '/api/v1/areas/finance/settings/channels.teams/back', { to: 0, replaces: change, reason: 'Not needed' })).status).toBe(200)
}
const listed = async (by = program) => (await ask('GET', '', undefined, ada, by)).body
const events = async (): Promise<Array<[string, unknown]>> => (await t.owner`select type, details from area_events where area_id = 'finance' and type like 'channel.secret%' order by number` as Array<{ type: string; details: unknown }>).map(({ type, details }) => [type, details])
const has = async (words: string): Promise<string[]> => {
  const tables = await t.owner`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'` as Array<{ name: string }>
  const found: string[] = []
  for (const { name } of tables) if ((await t.owner.unsafe(`select 1 from "${name}" t where t::text ilike '%${words}%' limit 1`) as unknown[]).length > 0) found.push(name)
  return found
}

interface Shown { id: string; from: string; text: string; root: string; deleted?: boolean; attachments?: Array<{ contentType: string; name?: string; content: any }> }
const wordsOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(wordsOf)
  if (typeof value !== 'object' || value === null) return []
  const { text, inlines, ...rest } = value as Record<string, any>
  return [...(typeof text === 'string' ? [text] : []), ...(inlines ? [inlines.map((run: { text: string }) => run.text).join('')] : []), ...['body', 'items', 'columns', 'rows', 'cells'].flatMap((name) => wordsOf(rest[name]))]
}
const inPlace = (person: string | null, name = ''): Shown[] => {
  const all = teams.state('teams').conversations as Array<{ name: string; person: string | null; messages: Shown[] }>
  return (person !== null ? all.find((one) => one.person === person) : all.find((one) => one.name === name))?.messages ?? []
}
const said = (person: string | null, name?: string): string[] => inPlace(person, name).filter(({ from, deleted }) => from === 'bot' && !deleted).map(({ text, attachments = [] }) => [text, ...attachments.flatMap(({ contentType, name: file, content }) => (contentType.includes('card.file') ? [`[${file}]`] : wordsOf(content)))].filter((one) => one !== '').join('\n'))
const hears = async (what: string | RegExp, person: string | null = 'mia', name?: string): Promise<string> => {
  let found: string | undefined
  await until(`the bot says ${what}`, async () => (found = said(person, name).find((text) => (typeof what === 'string' ? text.includes(what) : what.test(text)))) !== undefined, 10_000).catch((err: Error) => {
    throw new Error(`${err.message}. It says ${JSON.stringify(said(person, name))}`)
  })
  return found!
}

describe('on the page', () => {
  test('nobody has set it up: the page says what there is, and the address knows nobody', async () => {
    expect(await listed()).toEqual({ timeZone: 'Europe/Berlin', channels: [], others: [{ channel: 'teams', title: 'Microsoft Teams' }, { channel: 'slack', title: 'Slack' }, { channel: 'telegram', title: 'Telegram' }] })
    const now = await channel()
    expect(now).toMatchObject({
      channel: 'teams', title: 'Microsoft Teams', from: null, change: null, settings: null, isReady: false, canKnowPeople: true, hasAppFile: true, canChange: true, timeZone: 'Europe/Berlin',
      address: 'https://tools.example.com/agents/api/v1/channels/teams/finance', agents: [{ id: 'helpdesk.refunds', title: 'Refunds' }],
      secrets: [{ name: 'secret', state: 'missing', changedBy: null, changedAt: null, until: null }, { name: 'certificate', state: 'missing' }],
    })
    expect(now.reach).not.toBe('seen')
    await teams.do('teams', 'say', { person: 'mia', text: 'Hello' })
    expect(said('mia')).toEqual([])
    for (const [method, path] of [['GET', '/app-file'], ['PUT', '/secrets/secret'], ['DELETE', '/secrets/secret']] as const) expect([method, path, (await ask(method, `/teams${path}`, method === 'PUT' ? { value: 'x-y-z' } : undefined)).status]).toEqual([method, path, 404])
    for (const other of ['pigeons', '__proto__', 'constructor']) {
      expect([other, (await ask('GET', `/${other}`)).status]).toEqual([other, 404])
      expect([other, (await ask('PUT', `/${other}`, { settings: TEAMS, replaces: null, reason: 'We need it' })).status]).toEqual([other, 404])
    }
  })

  test('set up with its secret in one step, it answers at once, on every copy of the program and after a new start', async () => {
    const second = await another()
    desk.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : answers.length === 1 ? { tool: 'find-rules', input: { question: 'How long can a lamp be returned?' } } : 'INV-1 is **paid** [source 1]. A lamp can go back within 30 days [source 2].')
    expect(await save({ ...TEAMS, knowsPeople: true }, { secret: SECRET })).toMatchObject({ status: 200, state: 'changed', proposal: null })
    expect((await listed()).channels).toMatchObject([{ channel: 'teams', title: 'Microsoft Teams', state: 'works', bot: 'Finance agents', place: null, agents: [{ id: 'helpdesk.refunds', title: 'Refunds' }], address: 'https://tools.example.com/agents/api/v1/channels/teams/finance' }])
    expect((await listed()).others).toEqual([{ channel: 'slack', title: 'Slack' }, { channel: 'telegram', title: 'Telegram' }])
    const now = await channel()
    expect(now).toMatchObject({ from: 'page', isReady: true, settings: { ...TEAMS, knowsPeople: true }, secrets: [{ name: 'secret', state: 'kept', changedBy: { id: ada.id, name: 'Ada' } }, { name: 'certificate', state: 'missing' }] })
    expect(JSON.stringify([now, await listed()])).not.toContain(SECRET)

    const from = Date.now()
    await teams.do('teams', 'say', { person: 'mia', text: 'Is INV-1 paid, and can the lamp go back?' })
    const answer = await hears('A lamp can go back')
    expect(answer).toContain('INV-1 is paid [1]')
    // it is shown while it is written
    await until('the answer is whole', () => !JSON.stringify(inPlace('mia').at(-1)).includes(' …'), 10_000)
    const card = inPlace('mia').at(-1)!.attachments![0]!.content
    expect(cardProblem(card)).toBeNull()
    expect(wordsOf(card).join('\n')).toMatch(/1[^]*Read an invoice[^]*2/)
    expect(card.actions).toMatchObject([{ type: 'Action.OpenUrl', url: expect.stringMatching(/^https:\/\/tools\.example\.com\/agents\/work\/finance\/chat\//) }])
    expect(Date.now() - from).toBeLessThan(10_000)
    expect((await channel()).reach).toBe('seen')
    // it is a conversation as every other, and hers
    const { conversations } = (await mia.ask('GET', '/conversations')).body
    expect(conversations).toMatchObject([{ title: 'Is INV-1 paid, and can the lamp go back?', state: 'open' }])

    // the other copy hears of it by itself, and takes the next one
    await until('the other copy knows it', async () => (await listed(second)).channels.length === 1, 5_000)
    desk.script = () => 'From wherever.'
    await teams.do('teams', 'bot', { messaging_endpoint: `${second.url}/api/v1/channels/teams/finance` })
    await teams.do('teams', 'say', { person: 'mia', text: 'And now?' })
    await hears('From wherever.')
    await second.stop()
    const third = await another()
    await teams.do('teams', 'bot', { messaging_endpoint: `${third.url}/api/v1/channels/teams/finance` })
    desk.script = () => 'After a new start.'
    await teams.do('teams', 'say', { person: 'mia', text: 'And now?' })
    await hears('After a new start.')
    await third.stop()
    expect(await has(SECRET)).toEqual([])
    expect(JSON.stringify(t.lines)).not.toContain(SECRET)
  })

  test('its secret goes with its bot: other agents keep it, another bot does not get it', async () => {
    await save(TEAMS, { secret: SECRET })
    const before = (await events()).length
    expect(await save({ ...TEAMS, inChannels: true, agents: ['helpdesk.refunds', 'helpdesk.other'] })).toMatchObject({ status: 200, state: 'changed' })
    expect((await channel()).secrets[0].state).toBe('kept')
    expect((await listed()).channels[0].agents).toEqual([{ id: 'helpdesk.refunds', title: 'Refunds' }, { id: 'helpdesk.other', title: null }])
    expect(await save({ ...TEAMS, appId: '0f1e2d3c-4b5a-4968-8776-655443322110' })).toMatchObject({ status: 200, state: 'changed' })
    expect((await channel()).secrets[0].state).toBe('missing')
    expect((await listed()).channels[0]).toMatchObject({ state: 'no_secret', bot: null })
    expect(await save(TEAMS, { secret: SECRET })).toMatchObject({ status: 200 })
    expect((await listed()).channels[0]).toMatchObject({ state: 'works' })
    expect((await events()).slice(before)).toEqual([['channel.secret_removed', { channel: 'teams', name: 'secret' }], ['channel.secret_stored', { channel: 'teams', name: 'secret' }]])
    expect(await has(SECRET)).toEqual([])
  })

  test('the settings and the secret hold together, or neither does', async () => {
    await takeAway()
    await t.owner`alter table channel_secrets add constraint nothing_fits check (false) not valid`
    try {
      expect((await save(TEAMS, { secret: SECRET })).status).toBe(500)
      expect(await channel()).toMatchObject({ from: null, settings: null })
    } finally {
      await t.owner`alter table channel_secrets drop constraint nothing_fits`
    }
    expect(await save(TEAMS, { secret: SECRET })).toMatchObject({ status: 200, state: 'changed' })
  })

  test('another secret, a wrong one and none', async () => {
    await save(TEAMS, { secret: SECRET })
    expect((await ask('PUT', '/teams/secrets/secret', { value: 'what-nobody-knows' })).status).toBe(204)
    expect((await listed()).channels[0].state).toBe('login')
    // a line break at the end comes from copying it
    expect((await ask('PUT', '/teams/secrets/secret', { value: `${SECRET}\n` }, max)).status).toBe(204)
    expect((await listed()).channels[0].state).toBe('works')
    expect((await channel()).secrets[0].changedBy).toEqual({ id: max.id, name: 'Max' })
    // the same settings once more, with another secret in the request
    expect(await save(TEAMS, { secret: 'what-nobody-knows' })).toMatchObject({ status: 200, state: 'changed' })
    expect((await listed()).channels[0].state).toBe('login')
    expect((await ask('DELETE', '/teams/secrets/secret')).status).toBe(204)
    expect((await ask('DELETE', '/teams/secrets/secret')).status).toBe(404)
    expect((await listed()).channels[0].state).toBe('no_secret')
    expect((await channel()).isReady).toBe(false)
  })

  test('its secret is given, or taken away, at the moment in which the channel is taken away: nobody waits for the other one', async () => {
    await save(TEAMS, { secret: SECRET })
    for (const [method, body] of [['PUT', { value: SECRET }], ['DELETE', undefined]] as const) {
      const given = await t.owner.begin(async (tx) => {
        // the area first, and then what it changes, as a change of the settings does it
        await tx`select 1 from areas where id = 'finance' for no key update`
        const answer = ask(method, '/teams/secrets/secret', body)
        await until('the request waits for the area', async () => (await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length > 0)
        await tx`select 1 from channel_secrets where area_id = 'finance' for update`
        return { answer }
      })
      expect((await given.answer).status).toBe(204)
    }
  })

  test('a certificate signs in too, and the page says until when it holds', async () => {
    await save()
    const pem = await certificate()
    if ((await channel()).secrets[0].state === 'kept') await ask('DELETE', '/teams/secrets/secret')
    expect((await ask('PUT', '/teams/secrets/certificate', { value: pem })).status).toBe(204)
    expect((await listed()).channels[0].state).toBe('works')
    const { secrets, isReady } = await channel()
    expect([isReady, secrets.map(({ state }: { state: string }) => state)]).toEqual([true, ['missing', 'kept']])
    expect(Math.round((new Date(secrets[1].until).getTime() - Date.now()) / 86_400_000)).toBe(30)
    expect(await has('PRIVATE KEY')).toEqual([])
    await ask('DELETE', '/teams/secrets/certificate')
  })

  test('what cannot be right is refused with its field, and nothing of the request is saved or said again', async () => {
    await takeAway()
    const wrong: Array<[settings: object, field: string, says: RegExp]> = [
      [{ ...TEAMS, appId: 'finance-bot' }, 'settings.appId', /Application \(client\) ID/], [{ ...TEAMS, tenant: 'common' }, 'settings.tenant', /Directory \(tenant\) ID/], [{ ...TEAMS, name: '' }, 'settings.name', /empty/],
      [{ ...TEAMS, name: 'x'.repeat(31) }, 'settings.name', /30/], [{ ...TEAMS, name: 'Fi\u200Bnance' }, 'settings.name', /nobody can see/], [{ ...TEAMS, agents: [] }, 'settings.agents', /no agent/], [{ ...TEAMS, agents: ['refunds'] }, 'settings.agents.0', /package/],
      [{ ...TEAMS, agents: ['a.b', 'a.b'] }, 'settings.agents', /twice/], [{ ...TEAMS, colour: 'red' }, 'settings.colour', /colour/], [{ ...TEAMS, size: 'x' }, 'settings.size', /not a setting/], [{ ...TEAMS, agents: undefined }, 'settings.agents', /missing/],
      [{ ...TEAMS, inChannels: 'yes' }, 'settings.inChannels', /true or false/],
      // a bot without an agent is for what people are asked there, and `alsoForGood` alone lets nobody answer anything
      [{ ...TEAMS, agents: [], approvals: 'none', alsoForGood: true }, 'settings.agents', /answer no approval and no question/],
      ...['some', true, null, {}].map((approvals): [object, string, RegExp] => [{ ...TEAMS, approvals }, 'settings.approvals', /"none", "all" or the most/]),
      [{ ...TEAMS, approvals: { upTo: '500.00' } }, 'settings.approvals.upTo', /a group of settings/], [{ ...TEAMS, approvals: { upTo: { value: '500.00' } } }, 'settings.approvals.upTo.currency', /is missing/],
      [{ ...TEAMS, approvals: { upTo: { value: 500, currency: 'EUR' } } }, 'settings.approvals.upTo.value', /a text/],
      ...['0', '0.00', '-1', '1,5', '', '1e3'].map((value): [object, string, RegExp] => [{ ...TEAMS, approvals: { upTo: { value, currency: 'EUR' } } }, 'settings.approvals.upTo.value', /more than zero|"5000\.00"/]),
      [{ ...TEAMS, approvals: { upTo: { value: '5', currency: 'EUR', more: 1 } } }, 'settings.approvals.upTo.more', /not a setting/],
      ...['euro', 'eur', ''].map((currency): [object, string, RegExp] => [{ ...TEAMS, approvals: { upTo: { value: '5', currency } } }, 'settings.approvals.upTo.currency', /EUR/]),
      [{ ...TEAMS, alsoForGood: 'yes' }, 'settings.alsoForGood', /true or false/], [{ ...TEAMS, questions: 1 }, 'settings.questions', /true or false/],
    ]
    for (const [settings, field, says] of wrong) expect([field, await save(settings, { secret: SECRET })]).toMatchObject([field, { status: 400, fields: expect.arrayContaining([{ field, message: expect.stringMatching(says) }]) }])
    // whoever is no administrator of the machine names no place on it
    for (const [name, place] of [['secret', { env: 'CLIENT_SECRET' }], ['certificate', { file: '/etc/passwd' }], ['madeUp', 'http://127.0.0.1:4154']] as const) {
      const answer = await save({ ...TEAMS, [name]: place })
      expect([name, answer.status, answer.fields?.[0]?.field]).toEqual([name, 400, expect.stringContaining(`settings.${name}`)])
    }
    const secrets: Array<[secrets: object, field: string, says: RegExp]> = [
      [{ secret: crypto.randomUUID() }, 'secrets.secret', /"Secret ID"/], [{ secret: '\n' }, 'secrets.secret', /empty/], [{ secret: 'two words' }, 'secrets.secret', /space/], [{ certificate: 'no-pem-at-all' }, 'secrets.certificate', /BEGIN CERTIFICATE/], [{ token: 'x' }, 'secrets.token', /none of the secrets/],
    ]
    for (const [given, field, says] of secrets) {
      const answer = await save(TEAMS, given)
      expect([field, answer]).toMatchObject([field, { status: 400, reason: 'wrong_secret', fields: [{ field, message: expect.stringMatching(says) }] }])
      expect(JSON.stringify(answer)).not.toContain(Object.values(given)[0])
    }
    for (const body of [{}, { settings: TEAMS, reason: 'x' }, { settings: TEAMS, replaces: null, reason: '' }, { settings: TEAMS, replaces: null, reason: 'We need it', more: 1 }, { settings: [], replaces: null, reason: 'We need it' }, []]) expect([body, (await ask('PUT', '/teams', body)).status]).toEqual([body, 400])
    expect((await listed()).channels).toEqual([])
    expect((await channel()).secrets.map(({ state }: { state: string }) => state)).toEqual(['missing', 'missing'])
  })

  test('what people may answer there is kept as it was saved, also for a bot without an agent, and is nothing as long as nobody says it', async () => {
    await takeAway()
    expect(await save()).toMatchObject({ status: 200 })
    expect((await channel()).settings).toEqual(TEAMS)
    // without what goes without saying
    for (const answers of [{ approvals: { upTo: { value: '500.00', currency: 'EUR' } }, questions: true }, { approvals: 'all', alsoForGood: true }, { questions: true, knowsPeople: true }]) {
      expect(await save({ ...TEAMS, agents: [], approvals: 'none', alsoForGood: false, questions: false, ...answers })).toMatchObject({ status: 200 })
      expect((await channel()).settings).toEqual({ ...TEAMS, agents: [], ...answers })
    }
    // nobody can talk with such a bot, and it says so instead of nothing
    expect((await ask('PUT', '/teams/secrets/secret', { value: SECRET })).status).toBe(204)
    await teams.do('teams', 'say', { person: 'mia', text: 'Hello' })
    await hears('There is no agent here that you may talk to.')
  })

  test('two people at the same moment, and the same request twice', async () => {
    await takeAway()
    const { change } = await channel()
    const body = (name: string) => ({ settings: { ...TEAMS, name }, secrets: { secret: SECRET }, replaces: change, reason: 'We work in Teams' })
    const twice = await Promise.all([ask('PUT', '/teams', body('Finance agents')), ask('PUT', '/teams', body('Finance agents'))])
    expect(twice.map(({ status }) => status)).toEqual([200, 200])
    expect(new Set(twice.map(({ body: answer }) => answer.number)).size).toBe(1)
    const now = (await channel()).change
    const both = await Promise.all([[ada, 'Ada was here'], [max, 'Max was here']].map(([who, name]) => ask('PUT', '/teams', { ...body(name as string), replaces: now }, who as TestCaller)))
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.reason).toBe('behind')
    expect((await channel()).settings.name).toMatch(/was here$/)
  })

  test('who may do what: an auditor reads, nobody else gets near it, and a key of a program changes nothing', async () => {
    await save(TEAMS, { secret: SECRET })
    const [auditor, operator, builder, employee, other] = await Promise.all(['auditor', 'operator', 'builder', 'employee'].map((role) => addPerson(program, role, { finance: [role] })).concat(addPerson(program, 'Sam', { sales: ['administrator'] })))
    const tries = [['GET', '/teams'], ['GET', '/teams/app-file'], ['PUT', '/teams', { settings: TEAMS, replaces: 1, reason: 'We need it' }], ['PUT', '/teams/secrets/secret', { value: 'another-one' }], ['DELETE', '/teams/secrets/secret']] as const
    const statuses = async (who: TestCaller) => Promise.all(tries.map(async ([method, path, body]) => (await ask(method, path, body, who)).status))
    expect(await statuses(auditor!)).toEqual([200, 403, 403, 403, 403])
    for (const who of [operator!, builder!, employee!]) expect(await statuses(who)).toEqual([403, 403, 403, 403, 403])
    expect(await statuses(other!)).toEqual([404, 404, 404, 404, 404])
    expect(await statuses(await addKey(program, 'finance', 'administrator'))).toEqual([200, 200, 403, 403, 403])
    expect((await listed()).channels[0].state).toBe('works')
  })

  test('the app file has the name and the address of this company, and no secret', async () => {
    await save({ ...TEAMS, name: 'Finanz-Agenten', company: 'Acme Dev', colour: '#123ABC', knowsPeople: true, inChannels: true }, { secret: SECRET })
    const response = await fetch(`${program.url}${PAGE}/teams/app-file`, { headers: ada.headers })
    expect([response.status, response.headers.get('content-type'), response.headers.get('content-disposition')]).toEqual([200, 'application/zip', 'attachment; filename="teams-app-finance.zip"'])
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()))
    expect(Object.keys(files).toSorted()).toEqual(['color.png', 'de.json', 'manifest.json', 'outline.png'])
    const text = new TextDecoder().decode(files['manifest.json'])
    expect(JSON.parse(text)).toMatchObject({ name: { short: 'Finanz-Agenten' }, developer: { name: 'Acme Dev', websiteUrl: 'https://tools.example.com/agents' }, accentColor: '#123abc', bots: [{ botId: TEAMS.appId }], webApplicationInfo: { id: TEAMS.appId } })
    expect(text).not.toContain(SECRET)
  })

  test('taken away, its address knows nobody, its secret is gone, and it can be set up anew', async () => {
    await save({ ...TEAMS, knowsPeople: true }, { secret: SECRET })
    await takeAway()
    expect(await listed()).toEqual({ timeZone: 'Europe/Berlin', channels: [], others: [{ channel: 'teams', title: 'Microsoft Teams' }, { channel: 'slack', title: 'Slack' }, { channel: 'telegram', title: 'Telegram' }] })
    expect((await channel()).secrets[0].state).toBe('missing')
    const { answer } = await teams.do('teams', 'say', { person: 'mia', text: 'Hello?' })
    expect(answer.status).toBe(401)
    expect(await t.owner`select count(*)::int as n from channel_secrets`).toEqual([{ n: 0 }] as never)
    // without the number of the change that took it away
    expect((await ask('PUT', '/teams', { settings: { ...TEAMS, knowsPeople: true }, secrets: { secret: SECRET }, replaces: null, reason: 'Again' })).status).toBe(200)
    expect((await listed()).channels[0].state).toBe('works')
  })
})

describe('an agent in Teams', () => {
  beforeEach(async () => {
    if ((await channel()).from === null || (await channel()).settings.inChannels !== true) await save({ ...TEAMS, knowsPeople: true, inChannels: true }, { secret: SECRET })
  })

  test('takes a file from a chat, and Stop ends an answer that is being written', async () => {
    const send = () => teams.do('teams', 'say', { person: 'mia', text: 'What does it say?', files: [{ name: 'Brief für Mia.txt', base64: Buffer.from('The lamp was broken.').toString('base64'), type: 'text/plain' }] })
    await send()
    await hears('I could not open what you have sent.')
    expect((await t.owner`select about, message from troubles where code = 'channel.file_not_read'`)[0]).toMatchObject({ about: { channel: 'teams', code: 'no_certificate' }, message: expect.stringContaining('needs a certificate for files') })
    expect((await ask('PUT', '/teams/secrets/certificate', { value: await certificate() })).status).toBe(204)
    desk.script = ({ asked }) => (asked.at(-1)!.includes('The lamp was broken.') ? 'The lamp was broken when it came.' : 'I see no file.')
    await send()
    await hears('The lamp was broken when it came.')

    let goOn = (): void => {}
    desk.script = () => ({ pieces: ['This is a long story about invoices. It begins ', () => new Promise<void>((resolve) => (goOn = resolve)), 'here. And this is its end.'] })
    await teams.do('teams', 'say', { person: 'mia', text: 'Tell me a story' })
    await hears('This is a long story')
    await teams.do('teams', 'say', { person: 'mia', text: '/stop' })
    await hears(/stopped/i)
    goOn()
    await Bun.sleep(500)
    expect(said('mia').join('\n')).not.toContain('And this is its end.')
    // the next test has a Microsoft Entra that knows nothing of this certificate
    expect((await ask('DELETE', '/teams/secrets/certificate')).status).toBe(204)
  })

  test('in a channel it answers whoever names it, in the same thread; what only the asker may see comes privately', async () => {
    desk.script = () => 'A lamp can go back within 30 days.'
    await teams.do('teams', 'say', { person: 'mia', in: 'Finance/General', text: 'Can a lamp go back?' })
    await hears(/within 30 days|chat/, null, 'Finance/General')
    const messages = inPlace(null, 'Finance/General').filter(({ from }) => from === 'bot')
    expect(new Set(messages.map(({ root }) => root)).size).toBe(1)
    // somebody whom nobody knows here
    await teams.do('teams', 'say', { person: 'victor', in: 'Finance/General', text: 'And what about me?' })
    await hears(/^Victor Viewer, write to me in a chat with me alone first\./, null, 'Finance/General')
    expect(desk.heard.some(({ asked }) => asked.some((text) => text.includes('And what about me?')))).toBe(false)
  })

  test('the limits, the stops and the checks of the area hold there as everywhere', async () => {
    const olga = new Talker(() => program, await addPerson(program, 'Olga', { finance: ['operator'] }))
    const { body } = await olga.ask('POST', '/stops', { covers: 'agent', id: 'refunds', form: 'pause', reason: 'A look at the agents' })
    await teams.do('teams', 'say', { person: 'mia', text: 'Are you there?' })
    await Bun.sleep(1_500)
    expect(desk.heard).toEqual([])
    await olga.ask('DELETE', `/stops/${body.stop.stopId}`, { reason: 'It is over' })
    await hears('Good morning.')
  })

  test('shows within 1.5 seconds that it works, however long it thinks', async () => {
    desk.script = async ({ asked }) => {
      await Bun.sleep(1_700)
      return `${/INV-\d+/.exec(asked.at(-1)!)![0]} was paid.`
    }
    const took: number[] = []
    for (let time = 0; time < 10; time++) {
      const from = teams.log.length
      const begun = performance.now()
      await teams.do('teams', 'say', { person: 'mia', text: `Is INV-${time} paid?` })
      const calls = () => teams.log.slice(from).filter(({ way, what }) => way === 'call' && /^POST .*\/activities$/.test(what))
      await until('the bot says something', () => calls().length > 0)
      took.push(performance.now() - begun)
      await hears(`INV-${time} was paid.`)
    }
    console.log(`the first sign: ${took.map(Math.round).toSorted((a, b) => a - b).join(', ')} ms`)
    expect(Math.max(...took)).toBeLessThan(1_500)
  })
})

describe('in the settings file', () => {
  const named = (lines: string) => (text: string) => text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n    channels:\n      teams:\n${lines}`)
  const LINES = `        appId: ${TEAMS.appId}\n        tenant: ${TEAMS.tenant}\n        name: From the file\n        agents: [helpdesk.refunds]\n`

  test('a bot of the file works with a secret from its place, and no page changes it', async () => {
    const own = await createInstallation(settingsOf)
    try {
      await writeFile(join(own.folder, 'bot-secret'), `${SECRET}\n`)
      const one = await own.start({ fetch: signIn, parts: ANOTHER }, own.settings((text) => named(`${LINES}        secret: { file: ./bot-secret }\n        madeUp: ${teams.url}\n`)(text).replace('  finance:\n', '  finance:\n    forTests: true\n')))
      const admin = await addPerson(one, 'Ada', { finance: ['administrator'] })
      await until('the bot has signed in', async () => (await call(one, admin, 'GET', PAGE)).body.channels[0]?.state === 'works', 10_000)
      const { body } = await call(one, admin, 'GET', `${PAGE}/teams`)
      expect(body).toMatchObject({ from: 'file', canChange: false, isReady: true, secrets: [{ name: 'secret', state: 'elsewhere' }, { name: 'certificate', state: 'missing' }] })
      expect(JSON.stringify(body)).not.toContain('bot-secret')
      expect((await call(one, admin, 'PUT', `${PAGE}/teams`, { settings: TEAMS, replaces: null, reason: 'We need another one' })).body.error).toMatchObject({ code: 'forbidden', reason: 'locked' })
      expect((await call(one, admin, 'PUT', `${PAGE}/teams/secrets/secret`, { value: 'another-one' })).body.error).toMatchObject({ code: 'conflict', reason: 'not_stored' })
      // the list of all settings does not say what the file says of it
      expect((await call(one, admin, 'GET', '/api/v1/areas/finance/settings')).body.settings.map(({ name }: { name: string }) => name)).not.toContain('channels.teams')
    } finally {
      await own.drop()
    }
  })

  test('says what is missing beside it, with its line', async () => {
    const problems = (change: (text: string) => string) => settingsError(Promise.resolve().then(() => t.settings(change)))
    expect(await problems((text) => named(LINES)(text).replace('features: [chat, channels, files, settings]', 'features: [files]'))).toMatch(/areas\.finance\.channels\.teams[^]*"channels" and "chat"/)
    expect(await problems((text) => named(`${LINES}        madeUp: ${teams.url}\n`)(text))).toMatch(/channels\.teams\.madeUp[^]*forTests/)
    expect(await problems((text) => named(`${LINES}        madeUp: https://elsewhere.example.com\n`)(text))).toMatch(/channels\.teams\.madeUp[^]*this machine/)
    expect(await problems((text) => named(`${LINES}        knowsPeople: true\n`)(text).replace(ISSUER, 'https://sign-in.example.com'))).toMatch(/channels\.teams\.knowsPeople[^]*Microsoft Entra/)
    expect(await problems((text) => named(`${LINES}        secret: { vault: secret/data/bot#key }\n`)(text))).toMatch(/channels\.teams\.secret\.vault[^]*secrets\.vault/)
    expect(await problems((text) => named(`${LINES}        secret: a-secret-in-the-file\n`)(text))).toMatch(/channels\.teams\.secret[^]*does not stand in this file/)
    expect(await problems((text) => text.replace('    timeZone: Europe/Berlin\n', '    timeZone: Europe/Berlin\n    channels: { pigeons: {} }\n'))).toMatch(/channels\.pigeons[^]*is not a setting/)
    expect(await problems(named(LINES))).toBe('it started')
  })

  test('without the part "settings", only the file sets up channels', async () => {
    const own = await createInstallation((text) => settingsOf(text).replace('files, settings]', 'files]'), undefined, { off: ['settings'] })
    try {
      const one = await own.start({ fetch: signIn, parts: ANOTHER })
      const admin = await addPerson(one, 'Ada', { finance: ['administrator'] })
      expect((await call(one, admin, 'GET', PAGE)).body).toEqual({ timeZone: 'Europe/Berlin', channels: [], others: [] })
      expect((await call(one, admin, 'GET', `${PAGE}/teams`)).body.canChange).toBe(false)
      expect((await call(one, admin, 'PUT', `${PAGE}/teams`, { settings: TEAMS, replaces: null, reason: 'We need it' })).body.error).toMatchObject({ code: 'conflict', reason: 'only_in_file' })
    } finally {
      await own.drop()
    }
  })
})

test('the page says whether Teams can reach this Runtime at all', async () => {
  await takeAway()
  await t.owner`update channels set last_at = null`
  const { runtime } = program
  const reach = async (origin: string, lookup: (host: string) => Promise<string[]>) =>
    (await new SavedChannels({ ...runtime, settings: { ...runtime.settings, address: { ...runtime.settings.address, origin } }, desk: runtime.settingsDesk, setAsking: () => Promise.resolve(), lookup }).get('finance', 'teams'))!.reach
  const at = (...numbers: string[]) => () => Promise.resolve(numbers)
  expect(await reach('https://agents.acme.test', at('93.184.216.34'))).toBe('open')
  expect(await reach('https://agents.acme.test', at('10.0.0.7'))).toBe('inside')
  expect(await reach('https://agents.corp', at('93.184.216.34'))).toBe('inside')
  expect(await reach('http://agents.acme.test', at('93.184.216.34'))).toBe('not_encrypted')
})
