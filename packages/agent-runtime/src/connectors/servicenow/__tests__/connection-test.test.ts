/** The test of a connection to ServiceNow (CNX-1, #2009). */
import { afterAll, expect, test } from 'bun:test'
import type { ConnectionTest } from '../../../contracts/index.ts'
import { answersWith, closeServicely, connected, ignoredBy, openServicely, signInAs } from './world.ts'

afterAll(closeServicely)

const ONE = { areaId: 'finance', connection: 'desk', forPerson: null }
const states = ({ ok, steps }: ConnectionTest) => [ok, ...steps.map(({ state, code }) => (code === undefined ? state : `${state} ${code}`))]

test('an account that may read the columns, a wrong password, and the one before that goes on', async () => {
  const world = await openServicely()
  const { sign_in, secret } = signInAs('svc.agents')
  const { connector, connection } = connected({ url: world.urls.servicely, sign_in }, secret)
  expect(states(await connector.test!(ONE))).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
  expect(ignoredBy(world)).toEqual([])
  connection.secret = 'wrong-MARKER'
  const wrong = await connector.test!(ONE)
  expect(states(wrong)).toEqual([false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'])
  expect(JSON.stringify(wrong)).not.toContain('MARKER')
  connection.old = { value: secret, used() {} }
  expect((await connector.test!(ONE)).old).toEqual({ works: true, until: null })
})

test('an account that may not read which columns there are: the words say what it lacks', async () => {
  const world = await openServicely()
  const { sign_in, secret } = signInAs('svc.agents')
  const { connector } = connected({ url: world.urls.servicely, sign_in }, secret, { fetch: answersWith((_, { pathname }) => pathname.endsWith('/sys_dictionary'), (body) => (body.includes('"result"') ? '{"result":[]}' : body)) })
  const result = await connector.test!(ONE)
  expect(states(result)).toEqual([false, 'yes', 'not_tested', 'yes', 'no no_dictionary', 'not_tested'])
  expect(result.steps[3]!.message).toContain('An administrator of ServiceNow gives it that right.')
})
