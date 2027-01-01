/** The test of a ready connection (CNX-1, #2009), at the odd system that no real one is like. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ConnectionTest } from '../../../contracts/index.ts'
import { type AppConnectorOptions, createAppConnector } from '../index.ts'
import { ODD, ODD_FUNCTIONS } from './odd-app.ts'
import { connectorTo, OddSystem, settingsAt } from './system.ts'

let system: OddSystem
beforeAll(async () => {
  system = await OddSystem.open()
  system.accounts.set('key-1', 'mia')
})
afterAll(() => system.close())

const states = ({ ok, steps }: ConnectionTest) => [ok, ...steps.map(({ state, code }) => (code === undefined ? state : `${state} ${code}`))]
const asked = (connection: string, forPerson: string | null = null) => ({ areaId: 'finance', connection, forPerson })

test('a key: whose account it is, a wrong one, and none', async () => {
  const connector = connectorTo({ good: { settings: settingsAt(system.url), secret: 'key-1' }, wrong: { settings: settingsAt(system.url), secret: 'wrong-MARKER' }, none: { settings: settingsAt(system.url), secret: null } })
  const { test: good, account } = await connector.tested(asked('good'))
  expect([states(good), account]).toEqual([[true, 'yes', 'not_tested', 'yes', 'not_tested not_told', 'not_tested'], { ok: true, id: 'mia', name: 'Account mia', granted: null }])
  expect(good.steps[2]!.message).toEndWith('takes the account. It is "Account mia" (mia).')
  const wrong = await connector.tested(asked('wrong'))
  expect([states(wrong.test), wrong.account]).toEqual([[false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'], { ok: false, code: 'sign_in_needed', message: expect.any(String) }])
  expect(JSON.stringify(wrong)).not.toContain('MARKER')
  expect(states(await connector.test(asked('none')))).toEqual([false, 'yes', 'not_tested', 'no no_secret', 'not_tested', 'not_tested'])
  expect(await connector.test(asked('other'))).toMatchObject({ ok: false, steps: [], code: 'no_connection' })
})

test('a program: the rights that its token has, and those that it lacks', async () => {
  const connector = connectorTo({ program: { settings: settingsAt(system.url, { sign_in: { program: { client_id: 'agents' } } }), secret: 'secret' } })
  system.scope = 'nothing'
  const lacks = await connector.test(asked('program'))
  expect(states(lacks)).toEqual([false, 'yes', 'not_tested', 'yes', 'no rights_missing', 'not_tested'])
  expect(lacks.steps[3]!.message).toStartWith('The account works, but it lacks rights that the connection allows: ')
  system.scope = null
})

test('a system that is not there, and one that breaks', async () => {
  const connector = connectorTo({ away: { settings: settingsAt('http://127.0.0.1:1'), secret: 'key-1' }, good: { settings: settingsAt(system.url), secret: 'key-1' } })
  const { test: away, account } = await connector.tested(asked('away'))
  expect([states(away), account]).toEqual([[false, 'no not_reachable', 'not_tested', 'not_tested', 'not_tested', 'not_tested'], { ok: false, code: 'not_reachable', message: expect.any(String) }])
  system.fault = 'server_error'
  expect(states(await connector.test(asked('good')))).toEqual([false, 'yes', 'not_tested', 'not_tested', 'no server_error', 'not_tested'])
  system.fault = 'none'
})

test('the name of the account can stand at one of two places, for a system that answers otherwise than its documents say', async () => {
  const about = async (account: object) => {
    const own = createAppConnector({ apps: { odd: { ...ODD, account: { ...ODD.account!, ...account } } }, functions: ODD_FUNCTIONS, connectionOf: async () => ({ settings: settingsAt(system.url), secret: 'key-1', scope: null }) })
    return (await own.tested(asked('good'))).account
  }
  const right = { name: 'user.name', id: 'user.id' }
  const usual = { ok: true as const, id: 'mia', name: 'Account mia', granted: null }
  const other = { name: ['data', 0, 'name'], id: ['data', 0, 'id'] }
  expect([await about({ ...other, or: right }), await about({ ...right, or: other })]).toEqual([usual, usual])
  expect(await about(other)).not.toMatchObject({ id: 'mia' })
})

describe('a system that tells what its keys may do', () => {
  const RIGHTS = { 'key-read': ['records.read'], 'key-all': ['records.write', 'mail.send', 'records.delete', 'pages.read', 'pages.write', 'logs.read', 'logs.write'], 'key-other': ['logs.read'] }
  const app = (more: object = {}) => ({ odd: { ...ODD, sign_in: { key: { ...ODD.sign_in.key!, as: { header: 'X-Odd-Key', asks_itself: '/keys' }, rights: { told_at: 'may' }, ...more } }, account: { request: { method: 'GET' as const, path: '/keys' }, name: 'title', id: 'made' } } }) as unknown as AppConnectorOptions['apps']
  const asks: Array<{ url: string; key: string | null }> = []
  const answers = (async (url: string, init: RequestInit) => {
    asks.push({ url, key: new Headers(init.headers).get('x-odd-key') })
    const key = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    return Object.hasOwn(RIGHTS, key) ? Response.json({ title: 'The key of the shop', made: 17, may: RIGHTS[key as keyof typeof RIGHTS] }) : url.endsWith(':1') || url.endsWith('/') ? new Response('here') : Response.json({ message: `Who is ${key}?` }, { status: 403 })
  }) as unknown as typeof globalThis.fetch
  const tested = (secret: string, actions?: string[], more?: object) =>
    createAppConnector({ apps: app(more), functions: ODD_FUNCTIONS, fetch: answers, connectionOf: async () => ({ settings: settingsAt('http://127.0.0.1:1', { sign_in: 'key', ...(actions && { actions }) }), secret, scope: null }) }).tested(asked('good'))

  test('the key is asked about itself, and what it lacks is named', async () => {
    asks.length = 0
    const { test: found, account } = await tested('key-other', ['read-record'])
    expect(account).toEqual({ ok: true, id: '17', name: 'The key of the shop', granted: 'logs.read' })
    expect(asks.at(-1)).toEqual({ url: 'http://127.0.0.1:1/acme.odd.example.test/api/v2/keys/key-other', key: 'key-other' })
    expect(states(found)).toEqual([false, 'yes', 'not_tested', 'yes', 'no rights_missing', 'not_tested'])
    expect(found.steps[3]!.message).toContain('it lacks rights that the connection allows: records.read.')
  })
  test('one that may do just what is allowed is right, and of a larger one the connection says so', async () => {
    const small = await tested('key-read', ['read-record'])
    expect([states(small.test), small.test.warnings]).toEqual([[true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'], []])
    const large = await tested('key-all', ['read-record'])
    expect([states(large.test), large.test.warnings]).toEqual([
      [true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'],
      ['The key may do more in Odd Records than this connection allows: records.write, mail.send, records.delete, pages.read, pages.write and 2 more. Take one that has only this: records.read.'],
    ])
  })
  test('nobody hears the key in what went wrong, and one that cannot stand in an address goes nowhere', async () => {
    const wrong = await tested('key-MARKER')
    expect(wrong.account).toMatchObject({ ok: false })
    expect(JSON.stringify(wrong)).not.toContain('MARKER')
    asks.length = 0
    const odd = await tested('key/../other?x=1')
    expect(odd.account).toMatchObject({ ok: false, code: 'bad_secret' })
    expect(asks.filter(({ url }) => url.includes('/keys'))).toEqual([])
  })
  test('without the place of its rights, nobody claims to know them', async () => {
    const { test: found, account } = await tested('key-all', ['read-record'], { rights: 'not_told' })
    expect([account, states(found), found.warnings]).toEqual([{ ok: true, id: '17', name: 'The key of the shop', granted: null }, [true, 'yes', 'not_tested', 'yes', 'not_tested not_told', 'not_tested'], []])
  })
})
