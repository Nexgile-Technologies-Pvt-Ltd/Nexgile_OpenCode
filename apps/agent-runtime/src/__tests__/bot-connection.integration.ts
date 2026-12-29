/**
 * One account for the chat of an area and for its actions (CNX-6, #2014): a ready connection signs in as the bot of the channel, with the key that an
 * administrator entered there. Nobody enters it twice, and what stops the bot stops the connection. The whole program, with the made-up Slack and Telegram.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject, ToolCall, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { DEV_SLACK_APP, DEV_TELEGRAM_BOT, type FakeApps, PEOPLE, startFakeApps, telegramUser, type World } from '../../../../infra/dev/fake-apps.ts'
import { idOf } from '../../../../infra/dev/fake-apps/core.ts'
import type { PartsBase, Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { SLACK, SLACK_SECRETS, TELEGRAM, TELEGRAM_SECRETS } from './made-up-channels.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const GENERAL = idOf('C0', 'general')
const MIA = String(telegramUser(PEOPLE.find(({ key }) => key === 'mia')!))
const PARTS = ({ areaSettingsPart, channels, actions }: PartsBase) => [areaSettingsPart, channels, actions]
const FEATURES = '    features: [chat, channels, connections, settings]\n'
let apps: FakeApps
let chat: World
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  chat = apps.openWorld()
  t = await createInstallation((text) => text.replace('    name: Finance\n', `$&${FEATURES}`).replace('    name: Sales\n', `$&${FEATURES}`))
  program = await t.start({ parts: PARTS, channels: { madeUp: chat.url } })
  ;[ada, max] = [await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }), await addPerson(program, 'Max', { finance: ['administrator'], sales: ['administrator'] })]
})
afterAll(async () => {
  await t?.drop()
  await apps?.stop()
})
beforeEach(() => {
  chat.reset()
  chat.limits(false)
})

const api = (method: string, path: string, body?: unknown, { who = ada, area = AREA } = {}) => call(program, who, method, `${area}${path}`, body)
const newestOf = async (name: string, area = AREA): Promise<number | null> => (await api('GET', '/settings', undefined, { area })).body.settings.find((one: { name: string }) => one.name === name)?.change?.number ?? null
async function setUp(kind: string, settings: object, secrets: object, more: object = {}) {
  const { status, body } = await api('PUT', `/channels/${kind}`, { settings, secrets, replaces: await newestOf(`channels.${kind}`), reason: 'We talk there', ...more })
  expect([status, body.state]).toEqual([200, 'changed'])
}
const back = async (name: string) => expect((await api('POST', `/settings/${name}/back`, { to: 0, replaces: await newestOf(name), reason: 'Not needed' })).body.state).toBe('changed')
/** Whoever leads a connection to a new place needs a second person. */
async function connect(name: string, settings: JsonObject, area = AREA, test?: true) {
  const { status, body } = await api('PUT', `/settings/connections.${name}`, { value: { kind: 'app', settings, test }, replaces: await newestOf(`connections.${name}`, area), reason: 'We write there' }, { area })
  if (body.error) return { status, fields: body.error.fields as Array<{ field: string; message: string }> }
  if (body.state !== 'waits') return { status, state: body.state }
  const { proposals } = (await api('GET', '/settings/proposals', undefined, { area, who: max })).body
  const asked = proposals.find((one: { name: string }) => one.name === `connections.${name}`)
  return { status, state: (await api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, { area, who: max })).body.state }
}
const OF_SLACK = { app: 'slack', sign_in: 'channel', only: { 'send-message': { channel: [GENERAL] } } }
const OF_TELEGRAM = { app: 'telegram', sign_in: 'channel', only: { 'send-message': { chat: [MIA] } } }

let count = 0
/** What the gateway does for a step of an agent. */
async function send(app: string, input: JsonObject, areaId = 'finance'): Promise<ToolOutcome> {
  const connector = (await program.runtime.connectors.of(areaId, app))!
  return connector.write({ areaId, connection: app, operation: { app, action: 'send-message', version: '1' }, input, outputSchema: null, forPerson: null, attemptId: attemptOf(++count, new Date()), key: null, expectVersion: null, timeoutMs: 20_000 } as unknown as ToolCall)
}
const toSlack = (text: string, areaId?: string) => send('slack', { channel: GENERAL, text }, areaId)
const inSlack = (): string[] => chat.state('slack').channels.find((one: { id: string }) => one.id === GENERAL).messages.map(({ text }: { text: string }) => text)
const inTelegram = (): string[] => chat.state('telegram').messages.filter(({ bot }: { bot: boolean }) => bot).map(({ text }: { text: string }) => text)
const shown = async (name: string) => (await api('GET', '/connections')).body.connections.find((one: { name: string }) => one.name === name)

describe('Slack', () => {
  test('one key does both: the page of the connection asks for none, and the bot writes as soon as its channel is there', async () => {
    expect(await connect('slack', OF_SLACK)).toMatchObject({ state: 'changed' })
    expect(await shown('slack')).toMatchObject({ kind: 'app', secret: null })
    expect(await toSlack('Too early')).toMatchObject({ kind: 'not_sent', code: 'no_secret', message: expect.stringContaining('the bot of the channel "slack"') })
    await setUp('slack', SLACK, SLACK_SECRETS)
    expect(await toSlack('Gate 4 is open')).toMatchObject({ kind: 'done' })
    expect(inSlack()).toEqual(['Gate 4 is open'])
    // the test of the connection says whose account it is
    expect((await api('POST', '/connections/slack/test')).body).toMatchObject({ ok: true, ready: { way: 'channel', look: { account: { name: expect.any(String) } } } })
    // the key lies in one place, sealed
    expect((await api('PUT', '/connections/slack/secret', { value: 'xoxb-another-key' })).status).toBeGreaterThanOrEqual(400)
    const secrets = (await t.owner`select name from secrets where area_id = 'finance'`) as Array<{ name: string }>
    expect(secrets.filter(({ name }) => name === 'slack')).toEqual([])
  })
  test('a new key of the bot is the key of the connection at once', async () => {
    await setUp('slack', SLACK, { ...SLACK_SECRETS, botToken: 'xoxb-made-up-and-wrong' })
    expect(await toSlack('Nobody reads it')).toMatchObject({ code: 'sign_in_needed' })
    await setUp('slack', SLACK, SLACK_SECRETS)
    expect(await toSlack('Here again')).toMatchObject({ kind: 'done' })
    expect(inSlack()).toEqual(['Here again'])
  })
  test('only where an administrator allows it, as with every other key', async () => {
    expect(await send('slack', { channel: idOf('C0', 'finance'), text: 'x' })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
  })
  test('what only a person can do is no question for a bot, and its page asks for no right for it', async () => {
    const connector = (await program.runtime.connectors.of('finance', 'slack'))!
    const search = { areaId: 'finance', connection: 'slack', operation: { app: 'slack', action: 'find-messages', version: '1' }, input: { words: 'gate' }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
    expect(await connector.read(search as unknown as Parameters<typeof connector.read>[0])).toMatchObject({ kind: 'not_sent', code: 'person_needed', message: expect.stringContaining('Slack lets only a person do this') })
    const { ready } = (await api('POST', '/connections/slack/test')).body
    expect(JSON.stringify(ready)).not.toContain('search:read')
  })
  test('another area has no part in it', async () => {
    const sales = '/api/v1/areas/sales'
    expect(await connect('slack', OF_SLACK, sales)).toMatchObject({ state: 'changed' })
    expect(await toSlack('Not ours', 'sales')).toMatchObject({ kind: 'not_sent', code: 'no_secret' })
    expect(inSlack()).toEqual([])
  })
  test('without the channel nothing is sent any more', async () => {
    await back('channels.slack')
    expect(await toSlack('Too late')).toMatchObject({ kind: 'not_sent', code: 'no_secret' })
    expect(inSlack()).toEqual([])
    expect((await api('POST', '/connections/slack/test')).body).toMatchObject({ ok: false, code: 'no_secret' })
  })
})

test('Telegram: without the yes of the area the bot writes to nobody, also not for an agent', async () => {
  expect(await connect('telegram', OF_TELEGRAM)).toMatchObject({ state: 'changed' })
  await setUp('telegram', TELEGRAM, TELEGRAM_SECRETS)
  await chat.do('telegram', 'say', { person: 'mia', text: 'Hello' })
  const agree = (agrees: boolean) => api('PUT', '/channels/telegram/agreement', { agrees, reason: 'Our lawyers say so' })
  expect(await send('telegram', { chat: MIA, text: 'Too early' })).toMatchObject({ kind: 'not_sent', code: 'no_secret' })
  expect((await agree(true)).status).toBe(204)
  expect(await send('telegram', { chat: MIA, text: 'Gate 4' })).toMatchObject({ kind: 'done' })
  expect((await agree(false)).status).toBe(204)
  expect(await send('telegram', { chat: MIA, text: 'Too late' })).toMatchObject({ kind: 'not_sent', code: 'no_secret' })
  expect(inTelegram().filter((text) => /Gate|Too/.test(text))).toEqual(['Gate 4'])
})

describe('what cannot be right', () => {
  test('is refused on the page with its field', async () => {
    const wrong = async (settings: JsonObject, test?: true) => (await connect('wrong', settings, AREA, test)).fields?.map(({ field, message }) => `${field}: ${message}`).join('\n')
    expect(await wrong({ ...OF_SLACK, app: 'discord', only: {} })).toMatch(/sign_in.*Discord/)
    // the key of a real bot goes to its system and nowhere else
    expect(await wrong({ ...OF_SLACK, made_up: 'https://elsewhere.test' }, true)).toMatch(/made_up: is no place for the key of a bot/)
    expect((await api('PUT', '/settings/connections.wrong', { value: { kind: 'app', settings: OF_SLACK, secret: 'stored' }, replaces: null, reason: 'x y z' })).body.error.fields[0].message).toMatch(/never sent/)
  })
  test('and in the settings file with its line', async () => {
    const withConnection = (lines: string) => settingsError(Promise.resolve().then(() => t.start({ parts: PARTS }, t.settings((text) => text.replace('  sales:\n', `    connections:\n${lines}  sales:\n`)))))
    expect(await withConnection('      slack: { kind: app, settings: { app: slack, sign_in: channel }, secret: stored }\n')).toMatch(/never sent/)
    expect(await withConnection('      slack: { kind: app, settings: { app: slack, sign_in: channel }, test: { worlds: "http://127.0.0.1:4150", system: slack } }\n')).toMatch(/sign_in/)
  })
})

test('no key stands in the log', () => {
  for (const key of [DEV_SLACK_APP.botToken, DEV_TELEGRAM_BOT.token]) expect(JSON.stringify(t.lines)).not.toContain(key)
})
