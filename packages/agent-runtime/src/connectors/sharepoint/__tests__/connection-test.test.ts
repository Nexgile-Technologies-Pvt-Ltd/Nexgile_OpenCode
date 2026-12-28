/** The test of a connection to SharePoint (CNX-1, #2009): with the account of whoever tests it. */
import { afterAll, expect, test } from 'bun:test'
import type { ConnectionTest } from '../../../contracts/index.ts'
import { CallFailure, NO_PERSON_ACCESS } from '../../failure.ts'
import { closeDocuments, own, settingsFor, World } from './world.ts'

afterAll(closeDocuments)

const ONE = { areaId: 'support', connection: 'handbook' }
const states = ({ ok, steps }: ConnectionTest) => [ok, ...steps.map(({ state, code }) => (code === undefined ? state : `${state} ${code}`))]

test('the sites that a person may open, and those that they may not', async () => {
  const world = await World.open()
  world.library.addFile('budget.txt', 'What a site shows to those who may read a part of it.')
  const mia = await world.connector().test({ ...ONE, forPerson: 'mia' })
  expect([states(mia), mia.steps[3]!.message]).toEqual([[true, 'yes', 'yes', 'yes', 'yes', 'not_tested'], 'Your account can open the site.'])
  const name = own('council')
  const council = world.docs.graph.site(`/sites/${name}`, name)
  const closed = council.library('Documents')
  closed.permissions('', [{ person: world.victor }])
  closed.addFile('secret.txt', 'Not for Mia.')
  const missing = `${new URL(world.site.address).origin}/sites/${own('nothing')}`
  world.settings = settingsFor([world.site.address, council.address, missing])
  const both = await world.connector().test({ ...ONE, forPerson: 'mia' })
  expect(states(both)).toEqual([false, 'yes', 'yes', 'yes', 'no no_site', 'not_tested'])
  expect(both.steps[3]!.message).toContain(`"${missing}"`)
  expect(both.steps[3]!.message).not.toContain(`"${world.site.address}"`)
})

test('nobody is there to test it for, a person without an account, and one whose access has ended', async () => {
  const world = await World.open()
  const none = await world.connector().test({ ...ONE, forPerson: null })
  expect(states(none)).toEqual([true, 'yes', 'yes', 'not_tested no_person_access', 'not_tested', 'not_tested'])
  expect(none.steps[2]!.message).toContain('Connect yours under "My connections"')
  const without = world.connector({ connectionOf: async (_, __, person) => { if (person === null) return { settings: world.settings, secret: null }; throw new CallFailure('not_sent', NO_PERSON_ACCESS, 'No account.') } })
  expect(states(await without.test({ ...ONE, forPerson: 'otto' }))).toEqual(states(none))
  world.tokens.set('mia', 'over-MARKER')
  const over = await world.connector().test({ ...ONE, forPerson: 'mia' })
  expect([states(over), JSON.stringify(over).includes('MARKER')]).toEqual([[false, 'yes', 'yes', 'no sign_in_needed', 'not_tested', 'not_tested'], false])
})
