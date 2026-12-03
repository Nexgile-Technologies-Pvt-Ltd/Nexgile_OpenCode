/**
 * WEB-03 step 2: `returnTo` never sends a person to another site. The cases are PLT-03's
 * (`apps/platform-api/src/modules/identity/return-to.test.ts`), so both sides agree.
 */
import { describe, expect, test } from 'bun:test'
import { currentReturnTo, reauthBackTo, returnToFromQuery, safeReturnTo, signInPathFor, ssoBackTo } from '../return-to'

describe('safeReturnTo', () => {
  test('local paths of the web app are kept, with their query and fragment', () => {
    for (const path of ['/', '/o/acme-dev/agents', '/api/v1/me', '/o/acme/specs/42?tab=history#c-3', '/a/b/../c', '/%2F%2Fevil.example', '/o/acme/é']) {
      expect(safeReturnTo(path)).toBe(path)
    }
  })

  test('the four attacks of the acceptance criteria go to /', () => {
    expect(safeReturnTo('//evil.example')).toBe('/')
    expect(safeReturnTo('https://evil.example')).toBe('/')
    expect(safeReturnTo('/\\evil.example')).toBe('/')
    expect(safeReturnTo('javascript:alert(1)')).toBe('/')
  })

  test('other ways browsers turn a path into another site go to /', () => {
    for (const value of [
      '///evil.example',
      '\\\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r\n/evil.example',
      '/ /evil.example',
      '/\u0000/evil.example',
      '/\u2028/evil.example',
      '/ ',
      '/\u0085x',
      '/\u007f',
      '/\u2028x',
      'http:/evil.example',
      'HTTPS://evil.example',
      ' /o/acme',
      'o/acme',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example/%2e%2e',
      '/\\/evil.example',
      '/x\\y',
    ]) {
      expect(safeReturnTo(value)).toBe('/')
    }
  })

  test('nothing, an empty value and a value over 2,048 characters go to /; 2,048 is kept', () => {
    expect(safeReturnTo(undefined)).toBe('/')
    expect(safeReturnTo(null)).toBe('/')
    expect(safeReturnTo('')).toBe('/')
    const max = `/${'a'.repeat(2047)}`
    expect(max.length).toBe(2048)
    expect(safeReturnTo(max)).toBe(max)
    expect(safeReturnTo(`${max}a`)).toBe('/')
  })
})

describe('the sign-in address of a page', () => {
  test('signInPathFor: the path and query, encoded; `/` and an unsafe value give /sign-in alone', () => {
    expect(signInPathFor('/o/acme-dev/agents')).toBe('/sign-in?returnTo=%2Fo%2Facme-dev%2Fagents')
    expect(signInPathFor('/account?tab=x&y=1')).toBe('/sign-in?returnTo=%2Faccount%3Ftab%3Dx%26y%3D1')
    expect(signInPathFor('/')).toBe('/sign-in')
    expect(signInPathFor('//evil.example')).toBe('/sign-in')
  })

  test('currentReturnTo keeps the path and query, never the fragment (an invitation token sits there)', () => {
    expect(currentReturnTo({ pathname: '/o/acme/agents', search: '?ws=1' })).toBe('/o/acme/agents?ws=1')
    expect(currentReturnTo({ pathname: '/invite', search: '' })).toBe('/invite')
  })

  test('returnToFromQuery reads ?returnTo and checks it', () => {
    expect(returnToFromQuery('?returnTo=%2Fo%2Facme%2Fagents')).toBe('/o/acme/agents')
    expect(returnToFromQuery('?returnTo=%2F%2Fevil.example')).toBe('/')
    expect(returnToFromQuery('?returnTo=https%3A%2F%2Fevil.example')).toBe('/')
    expect(returnToFromQuery('')).toBe('/')
  })
})

describe('reauthBackTo (WEB-15)', () => {
  const SIGN_IN = '/api/v1/auth/sign-in'
  test('a returnTo of / or none becomes the page; any other returnTo is kept', () => {
    expect(reauthBackTo(`${SIGN_IN}?prompt=login&returnTo=%2F`, '/account/api-tokens')).toBe(`${SIGN_IN}?prompt=login&returnTo=%2Faccount%2Fapi-tokens`)
    expect(reauthBackTo(`${SIGN_IN}?prompt=login`, '/inbox')).toBe(`${SIGN_IN}?prompt=login&returnTo=%2Finbox`)
    expect(reauthBackTo(SIGN_IN, '/inbox')).toBe(`${SIGN_IN}?returnTo=%2Finbox`)
    expect(reauthBackTo(`${SIGN_IN}?prompt=login&returnTo=%2Fo%2Facme%2Fsettings%2Fgeneral`, '/account/api-tokens')).toBe(`${SIGN_IN}?prompt=login&returnTo=%2Fo%2Facme%2Fsettings%2Fgeneral`)
  })

  test('the page must be a safe path of this site; else nothing changes', () => {
    const url = `${SIGN_IN}?prompt=login&returnTo=%2F`
    expect(reauthBackTo(url, 'https://evil.example/x')).toBe(url)
    expect(reauthBackTo(url, '//evil.example')).toBe(url)
    expect(reauthBackTo(url, '/')).toBe(url)
  })
})

describe('ssoBackTo (PLT-18)', () => {
  const SSO = '/api/v1/auth/sso/acme-dev'
  test("the organisation's home the server names becomes the page the person is on", () => {
    expect(ssoBackTo(`${SSO}?returnTo=%2Fo%2Facme-dev%2Fagents`, '/o/acme-dev/specs/42?tab=history')).toBe(`${SSO}?returnTo=%2Fo%2Facme-dev%2Fspecs%2F42%3Ftab%3Dhistory`)
    expect(ssoBackTo(SSO, '/o/acme-dev/agents')).toBe(`${SSO}?returnTo=%2Fo%2Facme-dev%2Fagents`)
  })

  test('a page that is / or not a safe path of this site changes nothing', () => {
    const url = `${SSO}?returnTo=%2Fo%2Facme-dev%2Fagents`
    for (const page of ['/', 'https://evil.example/x', '//evil.example', '/\\evil.example']) expect(ssoBackTo(url, page)).toBe(url)
  })
})
