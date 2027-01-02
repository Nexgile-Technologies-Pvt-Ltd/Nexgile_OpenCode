/** What a person and the log hear when something is encrypted with a key that this program has not (RTM-8, #1643). No database. */
import { describe, expect, test } from 'bun:test'
import { KeyNotHere, PrivatePartLost } from '@nexgile/agent-runtime/record'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { StoreError } from '@nexgile/agent-runtime/store'
import { httpError } from '../http/errors.ts'
import { errorResponse } from '../http/handler.ts'
import { errorWords } from '../log.ts'

const KEYS = { current: 'next', keys: new Map([['next', new Uint8Array(32)]]) }
const LOST = { ...KEYS, lost: ['old'] }

describe('the answer names the key and says who can do something', () => {
  test.each([
    ['of a case', new KeyNotHere(KEYS, 'old', 'the personal data of this case')],
    ['of a secret', new SecretUnreadable('away', 'It is not there.', 'old')],
  ])('a key %s that this program has not', async (_, err) => {
    const answer = errorResponse(httpError(err), 'r-1')
    expect(answer.status).toBe(503)
    const { error } = (await answer.json()) as { error: Record<string, unknown> }
    expect(error).toMatchObject({ code: 'unavailable', reason: 'key_missing', message: expect.stringContaining('"old", which this program of the Runtime does not have. Nothing was changed. An operator puts the key into its settings') })
    expect(errorWords(err)).toMatchObject({ error: err.name, key: 'old' })
  })

  test.each([
    ['of a case', new KeyNotHere(LOST, 'old', 'the personal data of this case')],
    ['of a secret', new SecretUnreadable('not_usable', 'It is not there.', 'old')],
  ])('a key %s that nobody has any more: to try again does not help', async (_, err) => {
    const answer = errorResponse(httpError(err), 'r-1')
    expect(answer.status).toBe(409)
    expect(await answer.json()).toMatchObject({ error: { code: 'conflict', reason: 'key_lost', message: 'This is encrypted with the key "old" of the Runtime, and nobody has that any more. It cannot be read again.' } })
    expect(errorWords(err)).toMatchObject({ key: 'old' })
  })

  test('a database that refuses the login, or shows another certificate, is not there for a while', () => {
    for (const [code, says] of [['login_refused', 'refuses the login of the Runtime'], ['certificate_refused', 'shows a certificate that the Runtime does not trust']] as const) {
      const { code: is, message, more } = httpError(new StoreError(code, 'x'))
      expect([is, message, more.headers]).toEqual(['unavailable', expect.stringContaining(says), { 'retry-after': '5' }])
    }
  })

  test('a database with too much to do is not called away, and neither is one that took too long', () => {
    for (const objectStore of [undefined, 'the service does not answer']) {
      const which = objectStore === undefined ? 'database' : 'object store'
      const said = (['busy', 'too_slow', 'unreachable', 'closed'] as const).map((code) => httpError(new StoreError(code, 'x', { ...(objectStore !== undefined && { objectStore }) })))
      expect(said.map(({ message }) => message)).toEqual([
        `The Runtime has too much to do now, or its ${which} does not answer. Try again in a moment.`,
        `The ${which} of the Runtime took too long for this. Try again in a moment.`,
        ...Array.from({ length: 2 }, () => `The Runtime cannot reach its ${which} now. Try again in a moment.`),
      ])
      expect(said.map(({ code, more }) => [code, more.headers])).toEqual(Array.from({ length: 4 }, () => ['unavailable', { 'retry-after': '5' }]))
    }
  })

  test('what the object store has lost is no mistake of the program: the answer says what is missing, and that a second try does not help', async () => {
    for (const err of [new StoreError('value_lost', 'The object store has no bytes for the value 12ab of runs/r-1.'), new PrivatePartLost('the object store has no bytes for its personal data')]) {
      const answer = errorResponse(httpError(err), 'r-1')
      expect(answer.status).toBe(500)
      expect(await answer.json()).toMatchObject({ error: { code: 'internal', reason: 'value_lost', message: expect.stringMatching(/not in its object store any more, or was changed there.*again does not help.*from a copy/) } })
    }
  })

  test('every other error stays what it is', () => {
    for (const err of [new SecretUnreadable('away', 'The key service does not answer.'), new Error('x'), 'x']) {
      expect(httpError(err).code).toBe('internal')
      expect(errorWords(err)).not.toHaveProperty('key')
    }
  })
})
