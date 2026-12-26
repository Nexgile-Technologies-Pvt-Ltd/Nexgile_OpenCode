/** What a person and the log hear when something is encrypted with a key that this program has not (RTM-8, #1643). No database. */
import { describe, expect, test } from 'bun:test'
import { KeyNotHere } from '@nexgile/agent-runtime/record'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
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

  test('every other error stays what it is', () => {
    for (const err of [new SecretUnreadable('away', 'The key service does not answer.'), new Error('x'), 'x']) {
      expect(httpError(err).code).toBe('internal')
      expect(errorWords(err)).not.toHaveProperty('key')
    }
  })
})
