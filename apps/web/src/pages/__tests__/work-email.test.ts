/**
 * PLT-18 step 9: "Sign in with your work email" on the sign-in page. Discovery says whether the address's organisation
 * signs in through its own provider; the sign-in start carries the address as its hint either way (the server routes
 * by it), and a failed discovery still signs in.
 */
import { describe, expect, test } from 'bun:test'
import { looksLikeEmail, workEmailSignIn } from '../SignInPage'

describe('looksLikeEmail', () => {
  test('an address with a local part and a dotted domain, trimmed', () => {
    for (const email of ['ada@acme.example', ' ada@acme.example ', 'a.b+c@mail.acme.co.uk']) expect(looksLikeEmail(email)).toBe(true)
  })

  test('anything else, and an address over 254 characters', () => {
    for (const email of ['', 'ada', 'ada@', '@acme.example', 'ada@acme', 'ada smith@acme.example', 'ada@@acme.example', `${'a'.repeat(250)}@acme.example`]) {
      expect(looksLikeEmail(email)).toBe(false)
    }
  })
})

describe('workEmailSignIn', () => {
  test('an organisation that signs in through its provider: sso, and the sign-in start with the address as hint', async () => {
    const asked: string[] = []
    const next = await workEmailSignIn(' ada@acme.example ', '/o/acme/specs', async email => {
      asked.push(email)
      return { method: 'sso' }
    })
    expect(asked).toEqual(['ada@acme.example'])
    expect(next).toEqual({ sso: true, url: '/api/v1/auth/sign-in?returnTo=%2Fo%2Facme%2Fspecs&loginHint=ada%40acme.example' })
  })

  test('the default sign-in, and a discovery that fails, go to the same start; an unsafe returnTo becomes /', async () => {
    expect(await workEmailSignIn('ada@gmail.example', '/', async () => ({ method: 'default' }))).toEqual({ sso: false, url: '/api/v1/auth/sign-in?returnTo=%2F&loginHint=ada%40gmail.example' })
    const failed = await workEmailSignIn('ada@acme.example', 'https://evil.example', async () => {
      throw new Error('rate_limited')
    })
    expect(failed).toEqual({ sso: false, url: '/api/v1/auth/sign-in?returnTo=%2F&loginHint=ada%40acme.example' })
  })
})
