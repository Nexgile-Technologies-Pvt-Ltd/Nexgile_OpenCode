/** A system that knows no account (APP-3, #2148): `sign_in: none`. Nobody gives a secret, none goes out, and the test of the connection says so. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { readApp } from '@nexgile/agent-connectors/files'
import { NO_PAUSES } from '../../http/__tests__/paces-world.ts'
import { NOBODY } from '../connector.ts'
import { appSettingsProblem, createAppConnector } from '../index.ts'
import type { Json } from '../../../contracts/index.ts'

const NEWS = readApp('hacker-news')
const SETTINGS = { app: 'hacker-news', sign_in: 'none' }
let server: Bun.Server<undefined>
let seen: Array<{ path: string; headers: Record<string, string> }> = []
let says: () => Response = () => Response.json({ id: 1, type: 'story' })
beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
    seen.push({ path: new URL(request.url).pathname, headers: Object.fromEntries(request.headers) })
    return says()
  } })
})
afterAll(() => server.stop(true))

const connector = (settings: Json = SETTINGS, secret: string | null = null) => createAppConnector({
  apps: { 'hacker-news': NEWS }, paces: NO_PAUSES,
  connectionOf: async () => ({ settings: { ...(settings as object), made_up: `http://127.0.0.1:${server.port}` } as never, secret, scope: null }),
})
const asked = { areaId: 'office', connection: 'news', forPerson: null }

test('it is ready without a secret, and the test says why it asks for none', async () => {
  seen = []
  const { test: result, account } = await connector().tested(asked)
  expect([result.ok, account]).toEqual([true, { ok: true, id: NOBODY, name: 'Hacker News', granted: null }])
  expect(result.steps.slice(2, 4).map(({ state, message }) => [state, message])).toEqual([['yes', 'Hacker News needs no account, and it answers.'], ['yes', 'Hacker News tells everybody the same, so nobody has to give a right.']])
  // first whether anybody is there, then the one question
  expect(seen.map(({ path }) => path.replace(/^\/[^/]+/, ''))).toEqual(['/v0', '/v0/item/1.json'])
})

test('a secret that somebody has given all the same goes nowhere', async () => {
  seen = []
  expect((await connector(SETTINGS, 'made-up-secret-MARKER').tested(asked)).test.ok).toBe(true)
  expect(JSON.stringify(seen)).not.toContain('MARKER')
  for (const { headers } of seen) expect(Object.keys(headers).filter((name) => /auth|key|token|cookie/i.test(name))).toEqual([])
})

test('an answer of somebody else is no proof, and neither is a no', async () => {
  const answers: Array<[() => Response, string]> = [
    [() => Response.json({ hello: 'world' }), 'bad_answer'], [() => Response.json(null), 'bad_answer'], [() => new Response('<html>Welcome</html>', { headers: { 'content-type': 'text/html' } }), 'not_json'],
    [() => new Response('no', { status: 403 }), 'not_allowed'], [() => new Response('no', { status: 503 }), 'server_error'],
  ]
  for (const [answer, code] of answers) {
    says = answer
    const { test: result, account } = await connector().tested(asked)
    expect([code, result.ok, account.ok]).toEqual([code, false, false])
  }
  says = () => Response.json({ hello: 'world' })
  expect(await connector().account('office', 'news', null)).toMatchObject({ ok: false, message: 'This is no answer of Hacker News.' })
  says = () => Response.json({ id: 1 })
})

test('no other way to sign in is taken there, and nobody can go without one elsewhere', () => {
  const apps = { 'hacker-news': NEWS, todoist: readApp('todoist') }
  expect(appSettingsProblem(SETTINGS, apps)).toBeNull()
  for (const signIn of ['key', 'channel', { area: { client_id: 'c-1' } }, { program: { client_id: 'c-1' } }]) expect(appSettingsProblem({ ...SETTINGS, sign_in: signIn }, apps)).toContain('none')
  expect(appSettingsProblem({ app: 'todoist', sign_in: 'none' }, apps)).toContain('key')
})

test('whatever needs no account changes nothing and asks for no right', () => {
  const without = SUMMARIES.filter(({ signIn }) => signIn.includes('none')).map(({ id }) => id)
  expect(without).toEqual(['arxiv', 'hacker-news'])
  for (const { id, rights, actions, starts = {} } of without.map((one) => readApp(one))) expect([id, Object.keys(rights), Object.values(actions).filter(({ changes }) => changes).length, Object.values(starts).filter(({ event }) => event).length]).toEqual([id, [], 0, 0])
})
