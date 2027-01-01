/** SHW-9 (#2347): which environment a page is of, where a shared password may be typed, and what of a browser belongs to a sign-in. Without Chromium. */
import { describe, expect, test } from 'bun:test'
import type { Cookie } from 'playwright-core'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { environmentAt, hiddenValuesOf, mayTypeAt, onlyOf, withoutEnvironment } from '../shared-sign-ins'
import { isSignInAddress, isSignOutAddress } from '../sign-in-form'

const cookie = (name: string, domain: string, value = `${name}-value`): Cookie => ({ name, value, domain, path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' })
const file = (environments: Record<string, unknown>) => parseBrowserProjectFile(JSON.stringify({ environments }))

describe('the environment of a page', () => {
  test('where several are on one host the path says which, and a page of none of them is of none', () => {
    const parsed = file({
      one: { kind: 'staging', url: 'https://shop.test/one' },
      oneMore: { kind: 'staging', url: 'https://shop.test/one-more' },
      deep: { kind: 'dev', url: 'https://shop.test/one/deep' },
      live: { kind: 'production', url: 'https://shop.test/live' },
    })
    const names = ['/one', '/one/x', '/one-more/x', '/one/deep/y', '/live', '/login', '/on'].map((path) => environmentAt(parsed, `https://shop.test${path}`)?.name ?? null)
    expect(names).toEqual(['one', 'one', 'oneMore', 'deep', 'live', null, null])
    expect(environmentAt(file({ one: { kind: 'staging', url: 'https://shop.test/one' } }), 'https://shop.test/login')?.name).toBe('one')
  })
})

describe('where a shared password may be typed', () => {
  test('on the hosts that it was shared for, encrypted, or at the address of the environment itself', () => {
    const at = (url: string, environment = 'https://staging.shop.test/app') => mayTypeAt(url, { url: environment }, { sites: ['staging.shop.test', 'login.shop.test'] })
    expect([at('https://staging.shop.test/login'), at('https://login.shop.test/x'), at('https://staging.shop.test:8443/login')]).toEqual([true, true, true])
    for (const url of ['http://staging.shop.test/login', 'https://evil.test/', 'https://staging.shop.test.evil.test/', 'https://x.login.shop.test/', 'about:blank', 'data:text/html,x', '']) expect([url, at(url)]).toEqual([url, false])
    expect(at('http://staging.shop.test/login', 'http://staging.shop.test')).toBe(true)
  })
})

describe('what belongs to a sign-in', () => {
  const parsed = file({ staging: { kind: 'staging', url: 'https://staging.shop.test', sites: ['https://login.shop.test'] }, live: { kind: 'production', url: 'https://www.shop.test' } })
  const [staging] = parsed.environments
  test('the cookies of its hosts, and none that production would get too', () => {
    const cookies = [cookie('sid', 'staging.shop.test'), cookie('sso', 'login.shop.test'), cookie('both', '.shop.test'), cookie('live', 'www.shop.test'), cookie('other', 'news.test')]
    expect(onlyOf(staging!, parsed, cookies).map((c) => c.name)).toEqual(['sid', 'sso'])
    expect(onlyOf(staging!, { environments: [staging!] }, cookies).map((c) => c.name)).toEqual(['sid', 'sso', 'both'])
  })
  test('a profile without it keeps the rest', () => {
    const state = { cookies: [cookie('sid', 'staging.shop.test'), cookie('other', 'news.test')], origins: [{ origin: 'https://staging.shop.test', localStorage: [] }, { origin: 'https://news.test', localStorage: [] }] }
    const left = withoutEnvironment(state, { url: 'https://staging.shop.test', sites: [] })
    expect([left.cookies.map((c) => c.name), left.origins.map((o) => o.origin)]).toEqual([['other'], ['https://news.test']])
  })
  test('its keys are hidden, also those inside of JSON, and words of a page are not', () => {
    const items = (value: string) => ({ name: 'x', value })
    const hidden = hiddenValuesOf({
      format: 'playwright',
      cookies: [cookie('sid', 's', 'a'.repeat(32)), cookie('theme', 's', 'dark')],
      origins: [{ origin: 'https://staging.shop.test', localStorage: [items(JSON.stringify({ token: 'b'.repeat(40), user: { name: 'Olivia Owner of the shop' }, list: ['c'.repeat(20), 1, null] })), items('a sentence that is long enough'), items('{not json at all')] }],
    })
    expect(hidden.sort()).toEqual(['a'.repeat(32), 'b'.repeat(40), 'c'.repeat(20)])
  })
})

test('addresses where one signs in and out', () => {
  for (const url of ['https://a.test/login', 'https://a.test/users/sign_in', 'https://a.test/auth/sign-in/', 'https://a.test/app/login.php', 'https://a.test/anmelden']) expect([url, isSignInAddress(url)]).toEqual([url, true])
  for (const url of ['https://a.test/', 'https://a.test/blogin', 'https://a.test/orders?next=/login', 'https://a.test/catalogins', 'nothing']) expect([url, isSignInAddress(url)]).toEqual([url, false])
  for (const url of ['https://a.test/logout', 'https://a.test/users/sign_out', 'https://a.test/abmelden']) expect([url, isSignOutAddress(url)]).toEqual([url, true])
  expect(isSignOutAddress('https://a.test/logouts-of-today')).toBe(false)
})
