/** SHW-9: what Settings, Browser sign-ins says of each sign-in. The page with a server behind it is in apps/web/e2e/browser-sign-ins.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { PlatformApiError, type BrowserSignIn } from '@nexgile/platform-client'
import { badgeOf, problemWords, shownAddress, signInProblem, stateWords, wordsOfUse } from '../../cloud/browser-sign-ins/model'
import { en } from '../../specs/__tests__/fixtures'

const t = en as unknown as TFunction
const MINUTE = 60_000
const DAY = 86_400_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const adam = { id: 'a', name: 'Adam Admin' }
const shop = { id: 'w', name: 'shop-demo' }
const one: BrowserSignIn = {
  id: '1',
  environment: 'staging',
  address: 'https://test.shop.acme.test/',
  kind: 'staging',
  state: 'works',
  account: 'buyer',
  by: adam,
  at: ago(DAY),
  renewedAt: null,
  endsAt: ago(-6 * DAY - MINUTE),
  ended: null,
  problem: null,
  used: { last: { at: ago(12 * MINUTE), workspace: shop }, week: 9, workspaces: 2 },
  version: 1,
}
const state = (part: Partial<BrowserSignIn> = {}) => stateWords({ ...one, ...part }, 'en', t)

describe('a sign-in of the browser', () => {
  test('is called by its address, as people say it', () => {
    expect(['https://test.shop.acme.test/', 'https://acme.test/shop/', 'http://10.0.0.4:8080/', 'https://acme.test:8443/a'].map(shownAddress)).toEqual(['test.shop.acme.test', 'acme.test/shop', 'http://10.0.0.4:8080', 'acme.test:8443/a'])
  })
  test('says who shared it, with which test account, and until when', () => {
    expect(state()).toBe('Test account “buyer”, by Adam Admin, ends in 6 days')
    expect(state({ account: null })).toBe('By Adam Admin, ends in 6 days')
    expect(state({ account: null, by: null })).toBe('By somebody who left, ends in 6 days')
    expect(state({ state: 'renews', account: 'admin-test' })).toBe('Ended. The next workspace that opens it signs in again by itself with “admin-test”')
    expect(state({ account: 'admin-test', renewedAt: ago(5 * MINUTE) })).toBe('Ended. Signed in again by itself with “admin-test” 5 minutes ago, ends in 6 days')
  })
  test('says how it ended, each way in its own words', () => {
    const ended = (why: 'person' | 'time' | 'site' | 'left' | 'production') => state({ state: 'ended', ended: { at: '2026-12-29T10:00:00.000Z', why, by: why === 'person' ? adam : null } })
    const words = (['person', 'time', 'site', 'left', 'production'] as const).map(ended)
    expect(words[0]).toBe('Adam Admin ended it on Dec 29, 2026')
    expect(new Set(words).size).toBe(5)
    for (const sentence of words) expect(sentence).toContain('Dec 29, 2026')
  })
  test('says who used it last, and how often', () => {
    const used = (part: Partial<BrowserSignIn['used']> = {}) => wordsOfUse({ used: { ...one.used, ...part } }, 'en', t)
    expect(used()).toBe('Used 12 minutes ago by shop-demo, 9 times this week')
    expect(used({ week: 1 })).toBe('Used 12 minutes ago by shop-demo, 1 time this week')
    expect(used({ last: { at: ago(9 * DAY), workspace: null }, week: 0 })).toBe('Used 1 week ago by a deleted workspace')
    expect(used({ last: null, week: 0 })).toBe('Not used yet')
  })
  test('that could not sign in again says why, and when a person has to do it', () => {
    const problem = (why: NonNullable<BrowserSignIn['problem']>['why'], stopped = false) => problemWords({ problem: { at: ago(12 * MINUTE), why, stopped }, ended: null }, 'en', t)
    expect(problem('asks_more')).toBe('It could not sign in again 12 minutes ago: the site asks for more, for example a picture or a message to a phone.')
    expect(problem('not_let_in', true)).toBe('It could not sign in again 12 minutes ago: the site did not take the test account. It does not try again by itself. Sign in in a workspace and share it again, or press Renew.')
    expect(new Set((['no_form', 'not_let_in', 'asks_more', 'not_open'] as const).map((why) => problem(why))).size).toBe(4)
    expect(problemWords({ ...one }, 'en', t)).toBeNull()
    // when nothing signs in again by itself, the line above it does not say that it does
    const words = (stopped: boolean) => stateWords({ ...one, state: 'renews', problem: { at: ago(0), why: 'asks_more', stopped } }, 'en', t)
    expect([words(false), words(true)]).toEqual([expect.stringContaining('signs in again by itself'), 'Ended. Test account “buyer”, by Adam Admin'])
  })
  test('has one badge at most', () => {
    const badge = (part: Partial<BrowserSignIn>) => badgeOf({ ...one, ...part })
    const problem = (stopped: boolean) => ({ at: ago(0), why: 'no_form' as const, stopped })
    expect([badge({}), badge({ renewedAt: ago(0) }), badge({ state: 'renews' }), badge({ state: 'renews', problem: problem(false) }), badge({ state: 'renews', problem: problem(true) }), badge({ state: 'ended', problem: problem(true), renewedAt: ago(0) })]).toEqual([null, 'renewed', 'waits', 'waits', 'problem', 'ended'])
  })
  test('a refusal is told in its own words, everything else as on the other pages', () => {
    const refused = (reason: string) => signInProblem(new PlatformApiError({ code: 'conflict', message: 'no', status: 409, details: { reason } })).key
    expect(['changed_meanwhile', 'production', 'too_many', 'no_account'].map(refused).map((key) => t(key)).filter((words) => words.length > 20)).toHaveLength(4)
    expect(refused('last_owner')).toBe('web.settings.members.lastOwner')
  })
})
