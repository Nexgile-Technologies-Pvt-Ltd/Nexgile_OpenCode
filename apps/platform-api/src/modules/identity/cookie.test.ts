/** PLT-03: the session and sign-in cookies, their names and attributes per environment. */
import { describe, expect, test } from 'bun:test'
import { testConfig } from '../../config.ts'
import { clearSessionCookie, clearSignInCookie, cookieNames, readCookie, sessionCookie, SIGN_IN_COOKIE_MAX_AGE_SECONDS, signInCookie } from './cookie.ts'

const https = cookieNames(testConfig({ publicUrl: 'https://app.nexgile.com' }))
const http = cookieNames(testConfig({ publicUrl: 'http://localhost:8080' }))

function attributes(setCookie: string): { name: string; value: string; attrs: Record<string, string | true> } {
  const [pair, ...rest] = setCookie.split('; ')
  const eq = pair!.indexOf('=')
  const attrs: Record<string, string | true> = {}
  for (const a of rest) {
    const i = a.indexOf('=')
    attrs[i < 0 ? a : a.slice(0, i)] = i < 0 ? true : a.slice(i + 1)
  }
  return { name: pair!.slice(0, eq), value: pair!.slice(eq + 1), attrs }
}

describe('cookie names', () => {
  test('an https public URL uses __Host- names with Secure; plain http (development) uses plain names without it', () => {
    expect(https).toEqual({ session: '__Host-nexgile_session', signIn: '__Host-nexgile_signin', secure: true })
    expect(http).toEqual({ session: 'nexgile_session', signIn: 'nexgile_signin', secure: false })
  })
})

describe('session cookie', () => {
  const now = Date.UTC(2026, 10, 29, 12)
  const expires = now + 30 * 86_400_000

  test('on https: HttpOnly, SameSite=Lax, Secure, Path=/, no Domain, Max-Age up to the absolute expiry', () => {
    const c = attributes(sessionCookie(https, 'tok', now, expires))
    expect(c.name).toBe('__Host-nexgile_session')
    expect(c.value).toBe('tok')
    expect(c.attrs).toEqual({ Path: '/', 'Max-Age': String(30 * 86_400), HttpOnly: true, SameSite: 'Lax', Secure: true })
    expect('Domain' in c.attrs).toBe(false)
  })

  test('on http: the same without Secure', () => {
    const c = attributes(sessionCookie(http, 'tok', now, expires))
    expect(c.name).toBe('nexgile_session')
    expect(c.attrs).toEqual({ Path: '/', 'Max-Age': String(30 * 86_400), HttpOnly: true, SameSite: 'Lax' })
  })

  test('Max-Age is whole seconds and never negative', () => {
    expect(attributes(sessionCookie(http, 't', now, now + 1500)).attrs['Max-Age']).toBe('1')
    expect(attributes(sessionCookie(http, 't', now, now - 5000)).attrs['Max-Age']).toBe('0')
  })

  test('clearing sets an empty value with Max-Age=0 and the same name and attributes', () => {
    expect(clearSessionCookie(https)).toBe('__Host-nexgile_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure')
    expect(clearSessionCookie(http)).toBe('nexgile_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
  })
})

describe('sign-in (browser binding) cookie', () => {
  test('lasts 10 minutes, HttpOnly and SameSite=Lax (the provider redirects back with a top-level GET)', () => {
    expect(SIGN_IN_COOKIE_MAX_AGE_SECONDS).toBe(600)
    expect(signInCookie(https, 'b')).toBe('__Host-nexgile_signin=b; Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure')
    expect(signInCookie(http, 'b')).toBe('nexgile_signin=b; Path=/; Max-Age=600; HttpOnly; SameSite=Lax')
    expect(clearSignInCookie(http)).toBe('nexgile_signin=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
  })
})

describe('readCookie', () => {
  test('finds the cookie by its exact name among others', () => {
    expect(readCookie('a=1; nexgile_session=abc; b=2', 'nexgile_session')).toBe('abc')
    expect(readCookie('xnexgile_session=no; nexgile_session_x=no', 'nexgile_session')).toBeNull()
    expect(readCookie('nexgile_session="quoted"', 'nexgile_session')).toBe('quoted')
    expect(readCookie('nexgile_session=', 'nexgile_session')).toBe('')
    expect(readCookie('  nexgile_session = spaced ', 'nexgile_session')).toBe('spaced')
  })

  test('only the first cookie of a name is read (a second, planted one is never tried)', () => {
    expect(readCookie('nexgile_session=first; nexgile_session=second', 'nexgile_session')).toBe('first')
  })

  test('no header, a header without it, a malformed part or an oversized header gives null', () => {
    expect(readCookie(null, 'n')).toBeNull()
    expect(readCookie(undefined, 'n')).toBeNull()
    expect(readCookie('', 'n')).toBeNull()
    expect(readCookie('garbage; other', 'n')).toBeNull()
    expect(readCookie(`n=v; ${'x'.repeat(16_400)}`, 'n')).toBeNull()
  })
})
