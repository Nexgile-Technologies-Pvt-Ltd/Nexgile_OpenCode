/** The test of a ready connection (CNX-1, #2009), at the odd system that no real one is like. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ConnectionTest } from '../../../contracts/index.ts'
import { createAppConnector } from '../index.ts'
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
