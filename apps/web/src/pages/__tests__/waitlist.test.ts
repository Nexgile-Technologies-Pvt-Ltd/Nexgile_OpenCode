/**
 * OPS-16 step 5: the waitlist form's rules on the real client with a mocked `fetch`: the body it
 * sends, the same thanks for a new and an already-listed address (the server answers both alike),
 * fields the client or the server refuses, 429, anything else; and the sign-in page's two new codes.
 */
import { describe, expect, test } from 'bun:test'
import { SIGN_IN_ERRORS } from '@nexgile/platform-client/schemas/auth'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, type Answer } from '../../shell/__tests__/fake-fetch'
import { SIGN_IN_ERROR_KEYS, signInErrorKey } from '../SignInPage'
import { fieldErrorKey, joinWaitlist, maxLengthOf, waitlistBody, waitlistProblem, type WaitlistInput } from '../waitlist'

const INPUT: WaitlistInput = { email: ' ana@example.test ', name: ' Ana ', company: '', useCase: 'Specs for our team.\n' }

function client(answer: Answer) {
  const { fetch, requests } = fakeFetch(() => answer)
  return { c: createWebPlatformClient({ onUnauthorized: () => {}, fetch }), requests }
}

describe('the body', () => {
  test('values are trimmed and empty optional fields left out', () => {
    expect(waitlistBody(INPUT)).toEqual({ email: 'ana@example.test', name: 'Ana', useCase: 'Specs for our team.' })
    expect(waitlistBody({ email: 'a@b.test', name: '  ', company: '', useCase: '' })).toEqual({ email: 'a@b.test' })
  })

  test('the limits are the route schema’s', () => {
    expect([maxLengthOf('email'), maxLengthOf('name'), maxLengthOf('company'), maxLengthOf('useCase')]).toEqual([254, 200, 200, 2000])
  })
})

describe('joinWaitlist', () => {
  test('202: one public POST without a CSRF token or an Idempotency-Key, and the thanks', async () => {
    const { c, requests } = client({ status: 202, body: { status: 'received' } })
    expect(await joinWaitlist(c, INPUT)).toEqual({ kind: 'received' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/api/v1/waitlist', body: { email: 'ana@example.test', name: 'Ana', useCase: 'Specs for our team.' } })
    expect(requests[0]!.headers['x-csrf-token']).toBeUndefined()
    expect(requests[0]!.headers['idempotency-key']).toBeUndefined()
  })

  test('an invalid email or a 2,001-character use case is refused by the client before any request', async () => {
    for (const [input, field] of [
      [{ ...INPUT, email: 'not an email' }, 'email'],
      [{ ...INPUT, email: `${'a'.repeat(250)}@b.test` }, 'email'],
      [{ ...INPUT, useCase: 'x'.repeat(2001) }, 'useCase'],
      [{ ...INPUT, company: 'c'.repeat(201) }, 'company'],
    ] as const) {
      const { c, requests } = client({ status: 202, body: { status: 'received' } })
      expect(await joinWaitlist(c, input)).toEqual({ kind: 'invalid', fields: [field] })
      expect(requests).toHaveLength(0)
    }
  })

  test('the server’s 400 names its fields the same way', () => {
    expect(waitlistProblem({ status: 400, code: 'validation_failed', details: [{ path: 'body.useCase', message: 'too long' }, { path: 'body.email', message: 'bad' }] })).toEqual({ kind: 'invalid', fields: ['useCase', 'email'] })
    // A 400 without a field it knows still points at the email, the one required field
    expect(waitlistProblem({ status: 400, code: 'validation_failed', details: [] })).toEqual({ kind: 'invalid', fields: ['email'] })
  })

  test('429 waits Retry-After; anything else is unexpected with the request id', async () => {
    expect(await joinWaitlist(client(errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '3400' })).c, INPUT)).toEqual({ kind: 'rateLimited', seconds: 3400 })
    expect(await joinWaitlist(client(errorAnswer(503, 'unavailable')).c, INPUT)).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
  })

  test('every message the form shows exists in en.json', () => {
    const keys = ['web.waitlist.title', 'web.waitlist.body', 'web.waitlist.email', 'web.waitlist.name', 'web.waitlist.company', 'web.waitlist.useCase', 'web.waitlist.submit', 'web.waitlist.sending', 'web.waitlist.thanks', 'web.waitlist.error.fields', fieldErrorKey('email'), fieldErrorKey('useCase'), 'web.beta.notInBeta', 'web.flags.disabled']
    for (const key of keys) expect([key, typeof (en as Record<string, string>)[key]]).toEqual([key, 'string'])
    expect((en as Record<string, string>)['web.flags.disabled']).toBe('This feature is turned off for now.')
  })
})

describe('the sign-in page', () => {
  test('not_in_beta shows web.beta.notInBeta (the waitlist form follows) and signup_closed its own message', () => {
    expect(signInErrorKey('not_in_beta')).toBe('web.beta.notInBeta')
    expect(signInErrorKey('signup_closed')).toBe('web.signIn.error.signup_closed')
    expect(Object.keys(SIGN_IN_ERROR_KEYS).sort()).toEqual([...SIGN_IN_ERRORS].sort())
    for (const key of Object.values(SIGN_IN_ERROR_KEYS)) expect([key, typeof (en as Record<string, string>)[key]]).toEqual([key, 'string'])
  })
})
