/**
 * ADR 0013: the rules of the sign-in by email on the real client with a mocked `fetch`: what the page asks the
 * deployment, the code as it is typed and as the email's link carries it, what asking for a code and typing it send,
 * and what each answer means for the form.
 */
import { describe, expect, test } from 'bun:test'
import { EMAIL_SIGN_IN_CODE_REASONS, EMAIL_SIGN_IN_REFUSALS } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import {
  cleanCode,
  companySignInAgain,
  codeFromHash,
  codeProblemKey,
  domainOf,
  FALLBACK_METHODS,
  findCompanySignIn,
  isCompleteCode,
  loadSignInMethods,
  looksLikeEmail,
  refusalPath,
  startEmailSignIn,
  takeCodeFromHash,
  verifyEmailCode,
} from '../email-sign-in'
import { SIGN_IN_ERROR_KEYS } from '../SignInPage'

function client(handler: (request: RecordedRequest) => Answer) {
  const { fetch, requests } = fakeFetch(handler)
  return { c: createWebPlatformClient({ onUnauthorized: () => {}, fetch }), requests }
}

const DISCOVER = '/api/v1/auth/sso/discover'
const START = '/api/v1/auth/email/start'
const VERIFY = '/api/v1/auth/email/verify'
/** Discovery says `default`; `start` answers what the test gives. */
const starting = (start: Answer) => client(r => (r.path === DISCOVER ? { status: 200, body: { method: 'default' } } : start))

describe('which sign-ins the page offers', () => {
  test('the deployment’s answer, and the account sign-in alone when it cannot be asked', async () => {
    const asked = client(() => ({ status: 200, body: { email: true, account: false } }))
    expect(await loadSignInMethods(asked.c)).toEqual({ email: true, account: false })
    expect(asked.requests.map(r => [r.method, r.path])).toEqual([['GET', '/api/v1/auth/methods']])
    for (const answer of [errorAnswer(404, 'not_found'), errorAnswer(500, 'internal'), { status: 200, body: { email: 'yes' } }]) {
      expect(await loadSignInMethods(client(() => answer).c)).toEqual(FALLBACK_METHODS)
    }
    expect(FALLBACK_METHODS).toEqual({ email: false, account: true })
  })
})

describe('the code as it is typed and as the link carries it', () => {
  test('typed or pasted: its digits, at most 8', () => {
    expect(cleanCode('1234 5678')).toBe('12345678')
    expect(cleanCode(' 1234-5678\n')).toBe('12345678')
    expect(cleanCode('12a34')).toBe('1234')
    expect(cleanCode('1234567890')).toBe('12345678')
    expect(cleanCode('')).toBe('')
    expect([isCompleteCode('12345678'), isCompleteCode('1234567'), isCompleteCode('123456789'), isCompleteCode('1234 567')]).toEqual([true, false, false, false])
  })

  test('#code=…: 8 digits or nothing', () => {
    expect(codeFromHash('#code=12345678')).toBe('12345678')
    expect(codeFromHash('code=00000001&x=y')).toBe('00000001')
    for (const hash of ['', '#', '#code=', '#code=1234567', '#code=123456789', '#code=1234%205678', '#token=12345678', '#code=abcdefgh']) expect(codeFromHash(hash)).toBeNull()
  })

  test('the code leaves the address bar and the history entry; another fragment stays', () => {
    const replaced: unknown[][] = []
    const win = (hash: string) => ({ location: { hash, pathname: '/sign-in', search: '?returnTo=%2Finvite' } as Location, history: { state: { n: 1 }, replaceState: (...args: unknown[]) => void replaced.push(args) } as unknown as History })
    expect(takeCodeFromHash(win('#code=12345678'))).toBe('12345678')
    expect(replaced).toEqual([[{ n: 1 }, '', '/sign-in?returnTo=%2Finvite']])
    expect(takeCodeFromHash(win('#section'))).toBeNull()
    expect(replaced).toHaveLength(1)
  })

  test('an address is checked before the server is asked', () => {
    expect([looksLikeEmail(' ada@acme.example '), looksLikeEmail('ada@acme'), looksLikeEmail('')]).toEqual([true, false, false])
  })
})

describe('asking for a code', () => {
  test('discovery first, then one public POST with the trimmed address; returnTo only when it is not the start page', async () => {
    const plain = starting({ status: 200, body: { expiresInSeconds: 600 } })
    expect(await startEmailSignIn(plain.c, ' ada@acme.example ', '/')).toEqual({ kind: 'sent', email: 'ada@acme.example', expiresInSeconds: 600 })
    expect(plain.requests.map(r => [r.method, r.path, r.body])).toEqual([
      ['POST', DISCOVER, { email: 'ada@acme.example' }],
      ['POST', START, { email: 'ada@acme.example' }],
    ])
    expect(plain.requests[1]!.headers['x-csrf-token']).toBeUndefined()
    expect(plain.requests[1]!.headers['idempotency-key']).toBeUndefined()

    const back = starting({ status: 200, body: { expiresInSeconds: 600 } })
    await startEmailSignIn(back.c, 'ada@acme.example', '/o/acme/specs?tab=open')
    expect(back.requests[1]!.body).toEqual({ email: 'ada@acme.example', returnTo: '/o/acme/specs?tab=open' })
    const unsafe = starting({ status: 200, body: { expiresInSeconds: 600 } })
    await startEmailSignIn(unsafe.c, 'ada@acme.example', 'https://evil.example')
    expect(unsafe.requests[1]!.body).toEqual({ email: 'ada@acme.example' })
    // whoever comes with a link names it, so that everybody of a company can sign in from one address
    const invited = starting({ status: 200, body: { expiresInSeconds: 600 } })
    await startEmailSignIn(invited.c, 'ada@acme.example', '/invite', { link: 'A'.repeat(43) })
    expect(invited.requests[1]!.body).toEqual({ email: 'ada@acme.example', returnTo: '/invite', link: 'A'.repeat(43) })
  })

  test('an organisation that signs in through its own provider: no code, the sign-in start with the address as hint', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { method: 'sso' } }))
    expect(await startEmailSignIn(c, 'ada@acme.example', '/o/acme/specs')).toEqual({ kind: 'sso', url: '/api/v1/auth/sign-in?returnTo=%2Fo%2Facme%2Fspecs&loginHint=ada%40acme.example' })
    expect(requests.map(r => r.path)).toEqual([DISCOVER])
  })

  test('back from the company’s sign-in: the code is offered too, and asking for it skips the discovery', async () => {
    const map = new Map<string, string>()
    const store = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) }
    const minute = 60_000
    expect(companySignInAgain(store, 100 * minute)).toBe(false)
    expect(companySignInAgain(store, 103 * minute)).toBe(true)
    expect(companySignInAgain(store, 120 * minute)).toBe(false)
    expect([...map.values()].join()).not.toContain('@')
    expect(companySignInAgain(null)).toBe(false)

    const { c, requests } = client(r => (r.path === DISCOVER ? { status: 200, body: { method: 'sso' } } : { status: 200, body: { expiresInSeconds: 600 } }))
    expect((await startEmailSignIn(c, 'ada@acme.example', '/', { byCode: true })).kind).toBe('sent')
    expect(requests.map(r => r.path)).toEqual([START])
  })

  test('looking for a company’s sign-in alone: where it is, that there is none, or why nobody knows; never a code', async () => {
    const found = client(() => ({ status: 200, body: { method: 'sso' } }))
    expect(await findCompanySignIn(found.c, ' ada@acme.example ', '/o/acme/specs')).toEqual({ kind: 'sso', url: '/api/v1/auth/sign-in?returnTo=%2Fo%2Facme%2Fspecs&loginHint=ada%40acme.example' })
    expect(found.requests.map(r => [r.path, r.body])).toEqual([[DISCOVER, { email: 'ada@acme.example' }]])
    expect(await findCompanySignIn(client(() => ({ status: 200, body: { method: 'default' } })).c, 'ada@acme.example', '/')).toEqual({ kind: 'none' })
    expect(await findCompanySignIn(client(() => errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '30' })).c, 'ada@acme.example', '/')).toEqual({ kind: 'rateLimited', seconds: 30 })
    expect((await findCompanySignIn(client(() => errorAnswer(500, 'internal')).c, 'ada@acme.example', '/')).kind).toBe('unexpected')
  })

  test('the domain of an address, for the page to name', () => {
    expect([' Ada@Acme.Example ', '"a@b"@acme.example'].map(domainOf)).toEqual(['acme.example', 'acme.example'])
  })

  test('a discovery that fails still sends the code', async () => {
    const { c, requests } = client(r => (r.path === DISCOVER ? errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '30' }) : { status: 200, body: { expiresInSeconds: 600 } }))
    expect((await startEmailSignIn(c, 'ada@acme.example', '/')).kind).toBe('sent')
    expect(requests.map(r => r.path)).toEqual([DISCOVER, START])
  })

  test('what each refusal means for the form', async () => {
    const out = async (answer: Answer) => startEmailSignIn(starting(answer).c, 'ada@acme.example', '/')
    expect(await out(errorAnswer(400, 'validation_failed', [{ path: 'body.email', message: 'The mail server does not take this address.' }]))).toEqual({ kind: 'invalidEmail' })
    for (const error of EMAIL_SIGN_IN_REFUSALS) expect(await out(errorAnswer(403, 'sign_in_refused', { error }))).toEqual({ kind: 'refused', error })
    expect(await out(errorAnswer(403, 'sign_in_refused', { error: 'made_up' }))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
    expect(await out(errorAnswer(429, 'rate_limited', { retryAfterSeconds: 840 }, { 'retry-after': '840' }))).toEqual({ kind: 'rateLimited', seconds: 840 })
    expect(await out(errorAnswer(503, 'unavailable'))).toEqual({ kind: 'sendFailed' })
    expect(await out(errorAnswer(403, 'csrf_invalid'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
  })

  test('an address the route schema refuses is named without a request for a code', async () => {
    const { c, requests } = starting({ status: 200, body: { expiresInSeconds: 600 } })
    expect(await startEmailSignIn(c, `${'a'.repeat(250)}@b.test`, '/')).toEqual({ kind: 'invalidEmail' })
    expect(requests.some(r => r.path === START)).toBe(false)
  })
})

describe('typing the code', () => {
  test('a right code: one public POST, and the page the sign-in was started for (a path of the app, else /)', async () => {
    const ok = client(() => ({ status: 200, body: { returnTo: '/o/acme/specs' } }))
    expect(await verifyEmailCode(ok.c, '12345678')).toEqual({ kind: 'signedIn', returnTo: '/o/acme/specs' })
    expect(ok.requests.map(r => [r.method, r.path, r.body])).toEqual([['POST', VERIFY, { code: '12345678' }]])
    expect(ok.requests[0]!.headers['x-csrf-token']).toBeUndefined()
    expect(await verifyEmailCode(client(() => ({ status: 200, body: { returnTo: '//evil.example' } })).c, '12345678')).toEqual({ kind: 'signedIn', returnTo: '/' })
  })

  test('a code that is not taken, with the tries left for a wrong one', async () => {
    const out = async (answer: Answer) => verifyEmailCode(client(() => answer).c, '12345678')
    expect(await out(errorAnswer(400, 'sign_in_code_invalid', { reason: 'wrong', attemptsLeft: 3 }))).toEqual({ kind: 'code', reason: 'wrong', attemptsLeft: 3 })
    for (const reason of ['expired', 'attempts', 'no_request'] as const) expect(await out(errorAnswer(400, 'sign_in_code_invalid', { reason }))).toEqual({ kind: 'code', reason })
    expect(await out(errorAnswer(400, 'sign_in_code_invalid', { reason: 'made_up' }))).toEqual({ kind: 'code', reason: 'wrong' })
    for (const error of EMAIL_SIGN_IN_REFUSALS) expect(await out(errorAnswer(403, 'sign_in_refused', { error }))).toEqual({ kind: 'refused', error })
    expect(await out(errorAnswer(429, 'rate_limited', { retryAfterSeconds: 120 }, { 'retry-after': '120' }))).toEqual({ kind: 'rateLimited', seconds: 120 })
    expect(await out(errorAnswer(500, 'internal'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
  })

  test('a code that is not 8 digits is refused by the client before any request', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { returnTo: '/' } }))
    expect(await verifyEmailCode(c, '1234')).toEqual({ kind: 'code', reason: 'wrong' })
    expect(requests).toEqual([])
  })
})

describe('messages', () => {
  const strings = en as Record<string, string>

  test('every reason a code is not taken has its message, with a plural for the tries left', () => {
    expect(codeProblemKey('wrong', 3)).toEqual({ key: 'web.signIn.code.error.wrongLeft', count: 3 })
    expect(codeProblemKey('wrong', undefined)).toEqual({ key: 'web.signIn.code.error.wrong' })
    expect(codeProblemKey('wrong', 0)).toEqual({ key: 'web.signIn.code.error.wrong' })
    for (const reason of EMAIL_SIGN_IN_CODE_REASONS) {
      const { key, count } = codeProblemKey(reason, reason === 'wrong' ? 2 : undefined)
      const names = count === undefined ? [key] : [`${key}_one`, `${key}_other`]
      for (const name of names) expect([name, typeof strings[name]]).toEqual([name, 'string'])
    }
    expect(strings['web.signIn.code.error.wrongLeft_one']).toContain('{{count}}')
  })

  test('a refused sign-in goes to /sign-in?error=<code>, which has a message for each', () => {
    expect(refusalPath('not_in_beta', '/')).toBe('/sign-in?error=not_in_beta')
    expect(refusalPath('account_exists', '/o/acme/specs')).toBe('/sign-in?error=account_exists&returnTo=%2Fo%2Facme%2Fspecs')
    expect(refusalPath('signup_closed', 'https://evil.example')).toBe('/sign-in?error=signup_closed')
    for (const error of EMAIL_SIGN_IN_REFUSALS) expect([error, typeof strings[SIGN_IN_ERROR_KEYS[error]]]).toEqual([error, 'string'])
  })
})
