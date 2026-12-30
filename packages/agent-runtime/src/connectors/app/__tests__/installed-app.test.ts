/** An app that somebody has installed at a system (CNX-7): it says who it is with a statement in the header, and the address says as whom it works. GitHub signs its apps in like this. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import { AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import { exampleSettings, settingsText, waysOf } from '@nexgile/agent-connectors/settings'
import { DEV_GITHUB, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { appSettingsProblem, createAppConnector, openApp } from '../index.ts'

const START = new Date('2027-03-31T09:00:00Z')
let time = START
const apps = await startFakeApps({ port: 0, now: () => time })
afterAll(() => apps.stop())
let secret: string
let asked: Array<{ path: string; headers: Headers; body: unknown }> = []
beforeEach(async () => {
  time = START
  apps.reset()
  secret = ((await apps.do('github', 'app_key')) as { private_key: string }).private_key
  asked = []
})
const later = (minutes: number) => { time = new Date(time.getTime() + minutes * 60_000) }
const connectorOf = ({ user = DEV_GITHUB.installation, client = DEV_GITHUB.clientId, held = secret, now = () => time }: { user?: string; client?: string; held?: string | null; now?: () => Date } = {}) =>
  createAppConnector({
    now, connectionOf: async () => ({ settings: { made_up: apps.url, app: 'github', sign_in: { certificate: { client_id: client, user } } }, secret: held }),
    fetch: (async (address: string, init: RequestInit) => {
      if (/access_tokens$/.test(address)) asked.push({ path: new URL(address).pathname, headers: new Headers(init.headers), body: init.body })
      return fetch(address, init)
    }) as unknown as typeof fetch,
  })
const call = (action: string, input: JsonObject): ToolCall => ({ areaId: 'office', connection: 'code', operation: { app: 'github', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 })
const issue = call('read-issue', { repo: 'acme/shop', issue: 2 })

describe('an app that is installed', () => {
  test('says who it is in the header, with a statement that holds for less than ten minutes and was made a little before', async () => {
    const connector = connectorOf()
    expect([(await connector.read(issue)).kind, (await connector.read(issue)).kind]).toEqual(['done', 'done'])
    // one access serves many calls
    expect(asked).toHaveLength(1)
    const [{ path, headers, body }] = asked as [(typeof asked)[number]]
    expect(path).toBe(`/api.github.com/app/installations/${DEV_GITHUB.installation}/access_tokens`)
    expect([body, headers.has('content-type')]).toEqual([undefined, false])
    const [head, claims] = headers.get('authorization')!.replace(/^Bearer /, '').split('.').map((part, at) => (at < 2 ? JSON.parse(Buffer.from(part, 'base64url').toString()) as JsonObject : {})) as [JsonObject, JsonObject]
    const seconds = START.getTime() / 1000
    expect([head.alg, claims.iss, claims.exp, claims.iat]).toEqual(['RS256', DEV_GITHUB.clientId, seconds - 30 + 540, seconds - 30])
    // the system has no use for these, and an app is nobody's
    expect(claims).not.toHaveProperty('aud')
    expect(claims).not.toHaveProperty('sub')
  })
  test('gets a new access when the one before has ended, or when the system does not take it any more', async () => {
    const connector = connectorOf()
    await connector.read(issue)
    later(61)
    expect((await connector.read(issue)).kind).toBe('done')
    expect(asked).toHaveLength(2)
    apps.fault({ fault: 'token_ended', service: 'github' })
    expect((await connector.read(issue)).kind).toBe('done')
    expect(asked).toHaveLength(3)
  })
  test('takes the key as the system gives it, and in the newer form too', async () => {
    expect(secret).toContain('BEGIN RSA PRIVATE KEY')
    const newer = createPrivateKey(secret).export({ type: 'pkcs8', format: 'pem' }) as string
    for (const held of [secret, `\n${secret}\n`, newer]) expect((await connectorOf({ held }).read(issue)).kind).toBe('done')
  })
  test('hears what is wrong, and never reads its key in it', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }) as string
    const wrong = async (how: Parameters<typeof connectorOf>[0]) => {
      const outcome = await connectorOf(how).read(issue) as { kind: string; code: string; message: string }
      for (const line of (how?.held ?? secret).split('\n').slice(1, -2)) expect(outcome.message).not.toContain(line)
      return outcome
    }
    expect(await wrong({ held: other })).toMatchObject({ code: 'sign_in_needed' })
    expect(await wrong({ client: 'another-app' })).toMatchObject({ code: 'sign_in_needed' })
    const gone = await wrong({ user: '999' })
    expect(gone.message).toContain('not installed there any more')
    // a clock that goes wrong is a likely reason, and hard to find
    const ahead = await wrong({ now: () => new Date(time.getTime() + 20 * 60_000) })
    expect(ahead.message).toMatch(/clock/)
    expect(await wrong({ held: 'no key' })).toMatchObject({ kind: 'not_sent', code: 'bad_secret' })
  })
  test('that is not answered, or in another form, has sent nothing of the call', async () => {
    for (const fault of ['error_500', 'wrong_shape', 'lost_answer'] as const) {
      apps.clearFaults()
      apps.fault({ fault, service: 'github', path: 'access_tokens', times: 10 })
      const outcome = await connectorOf().read({ ...issue, timeoutMs: 1_500 })
      expect({ fault, kind: outcome.kind }).toEqual({ fault, kind: 'not_sent' })
    }
    apps.clearFaults()
  })
})

test('the settings name the installation, and it has to be a number', () => {
  const problem = (sign_in: unknown) => appSettingsProblem({ app: 'github', sign_in }, APPS)
  expect(problem({ certificate: { client_id: 'c', user: '123' } })).toBeNull()
  expect(problem({ certificate: { client_id: 'c' } })).toContain('Number of the installation')
  for (const user of ['acme', '12/../7', '1 2', '']) expect(problem({ certificate: { client_id: 'c', user } })).toContain('"sign_in.certificate.user"')
  expect(openApp({ app: 'github', sign_in: { certificate: { client_id: 'c', user: '123' } } }, APPS)!.sign_in).toMatchObject({ oauth: { token_url: 'https://api.github.com/app/installations/123/access_tokens', signed: { as: 'bearer' } } })
})

test('the lines to copy keep the number a text', () => {
  expect(waysOf(APPS.github!)).toContain('certificate')
  expect(exampleSettings(APPS.github!, 'certificate').sign_in).toEqual({ certificate: { client_id: 'the-id-of-your-program', user: '12345678' } })
  expect(settingsText(APPS.github!, { name: 'code', way: 'certificate' })).toContain('user: "12345678"')
})

test('a description that signs in like this says where the access stands, and as whom it works', () => {
  const { certificate } = APPS.github!.sign_in
  const said = (change: object) => {
    const found = AppDescriptionSchema.safeParse({ ...APPS.github!, sign_in: { ...APPS.github!.sign_in, certificate: { ...certificate!, ...change } } })
    return found.success ? null : JSON.stringify(found.error.issues.map(({ message }) => message))
  }
  expect(said({})).toBeNull()
  expect([{ answer: undefined }, { account: undefined }, { token_url: 'https://api.github.com/access_tokens' }, { as: 'client' }, { audience: 'x' }, { scope: 'x' }].filter((change) => said(change) === null)).toEqual([])
})
