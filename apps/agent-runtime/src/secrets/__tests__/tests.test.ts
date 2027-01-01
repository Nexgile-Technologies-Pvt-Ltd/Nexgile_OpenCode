/** What a place says to a new value while the Runtime itself cannot read its settings: nobody has asked the system, so it has refused nothing. */
import { expect, test } from 'bun:test'
import type { ConnectionTest } from '@nexgile/agent-runtime/contracts'
import { type AreaSecrets, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { StoreError } from '@nexgile/agent-runtime/store'
import type { SecretUse } from '../../area-settings/secret-uses.ts'
import { SecretTests, type SecretTestsOptions } from '../tests.ts'

const AWAY = 'The settings or the secret of the connection "shop" cannot be read at the moment.'
const step = (state: 'yes' | 'no', code?: string): ConnectionTest => ({
  ok: state === 'yes', version: null, warnings: [], steps: [{ question: 'sign_in', state, message: state === 'yes' ? 'It took the account.' : (code ?? ''), ...(code && { code }) }],
  ...(state === 'no' && { code: code!, message: code === 'settings_away' ? AWAY : 'It does not take the account.' }),
})
const USE: SecretUse = { id: 'connections.shop', secret: 'shop-key', of: 'connection', name: 'shop', part: null, from: 'page', goesTo: [] }

/** One connection, which answers in this order, and with the last one from then on. */
function placeThatSays(...answers: Array<ConnectionTest | Error>) {
  let asked = 0
  const options = {
    areaSettings: { look: async () => {}, of: () => ({}) },
    now: { of: () => ({ all: [{ name: 'shop', kind: 'http', settings: { url: 'https://shop.example.com', sign_in: 'bearer' } }] }) },
    secrets: { trying: () => ({}) as AreaSecrets },
    connectorsWith: () => ({
      connectors: {
        test: async () => {
          const answer = answers[Math.min(asked++, answers.length - 1)]!
          if (answer instanceof Error) throw answer
          return answer
        },
      },
      close: async () => {},
    }),
    clock: { now: () => new Date('2027-01-01T08:00:00Z') },
    log: { warn: () => {} },
  } as unknown as SecretTestsOptions
  return { look: async () => (await new SecretTests(options).lookAt('finance', 'shop-key', 'new-value-of-a-test', [USE]))[0], asked: () => asked }
}

test.each([
  ['a test that says so', step('no', 'settings_away')], ['the database', new StoreError('unreachable', 'away')], ['the key service', new SecretUnreadable('away', 'The key service is away.')],
])('the Runtime cannot read for a moment (%s): the place is asked again and says what it says', async (_, away) => {
  const place = placeThatSays(away, step('yes'))
  expect([await place.look(), place.asked()]).toEqual([{ id: 'connections.shop', state: 'works', message: null }, 2])
})

test('it stays so: the place has given no answer, which is no "refused"', async () => {
  const place = placeThatSays(step('no', 'settings_away'))
  expect([await place.look(), place.asked()]).toEqual([{ id: 'connections.shop', state: 'no_answer', message: AWAY }, 5])
}, 15_000)

test('a system that refuses is asked once', async () => {
  const place = placeThatSays(step('no', 'sign_in_needed'), step('yes'))
  expect([await place.look(), place.asked()]).toEqual([{ id: 'connections.shop', state: 'refused', message: 'It does not take the account.' }, 1])
})
