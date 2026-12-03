import { describe, expect, test } from 'bun:test'
import { isCodeChallenge, isCodeVerifier, s256, verifyPkce } from '../pkce.ts'

describe('PKCE S256', () => {
  test('the example of RFC 7636 appendix B', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    expect(s256(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    expect(verifyPkce(verifier, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true)
  })

  test('a wrong, short, long or badly formed verifier is refused', () => {
    const challenge = s256('a'.repeat(43))
    expect(verifyPkce('a'.repeat(43), challenge)).toBe(true)
    expect(verifyPkce('b'.repeat(43), challenge)).toBe(false)
    expect(verifyPkce('a'.repeat(42), s256('a'.repeat(42)))).toBe(false)
    expect(verifyPkce('a'.repeat(129), s256('a'.repeat(129)))).toBe(false)
    expect(verifyPkce(`${'a'.repeat(42)}+`, s256(`${'a'.repeat(42)}+`))).toBe(false)
    expect(verifyPkce(undefined, challenge)).toBe(false)
    expect(verifyPkce('a'.repeat(43), 'not a challenge')).toBe(false)
  })

  test('the forms of a verifier and a challenge', () => {
    expect(isCodeVerifier('A-Za-z0-9._~'.padEnd(43, 'x'))).toBe(true)
    expect(isCodeVerifier('x'.repeat(128))).toBe(true)
    expect(isCodeVerifier('x y'.padEnd(43, 'x'))).toBe(false)
    expect(isCodeChallenge('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true)
    expect(isCodeChallenge('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM=')).toBe(false)
    expect(isCodeChallenge('plain-challenge')).toBe(false)
  })
})
