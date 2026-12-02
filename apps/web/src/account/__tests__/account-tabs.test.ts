/**
 * WEB-15 step 1: the account area's tabs. One array (`ACCOUNT_TABS`) later issues add to; `/account` and
 * `/account/profile` are the profile; an unknown tab is not found; the API tokens tab shows only while
 * platform-client's ROUTES has PLT-14's `me.apiTokens.list`.
 */
import { describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { ACCOUNT_TABS, accountTabOf, accountTabPath, hasRoute, visibleAccountTabs, type AccountTab } from '../AccountLayout'

describe('ACCOUNT_TABS', () => {
  test('profile, notifications, api-tokens and OPS-07\'s privacy, each with its label key and page', () => {
    expect(ACCOUNT_TABS.map(tab => [tab.id, tab.labelKey])).toEqual([
      ['profile', 'web.account.tabs.profile'],
      ['notifications', 'web.account.tabs.notifications'],
      ['api-tokens', 'web.account.tabs.apiTokens'],
      ['privacy', 'web.account.tabs.privacy'],
    ])
    for (const tab of ACCOUNT_TABS) expect(typeof tab.load).toBe('function')
  })

  test('/account and /account/profile are the profile; an unknown tab is not found', () => {
    expect(accountTabOf(undefined)?.id).toBe('profile')
    expect(accountTabOf('')?.id).toBe('profile')
    expect(accountTabOf('profile')?.id).toBe('profile')
    expect(accountTabOf('notifications')?.id).toBe('notifications')
    expect(accountTabOf('security')).toBeNull()
    expect(accountTabOf('../inbox')).toBeNull()
    expect([accountTabPath('profile'), accountTabPath('api-tokens')]).toEqual(['/account', '/account/api-tokens'])
  })

  test("the API tokens tab follows PLT-14's route ids: with them it shows, without them it is not found", () => {
    expect(hasRoute('me.apiTokens.list')).toBe(true)
    expect(accountTabOf('api-tokens')?.id).toBe('api-tokens')
    const withoutPlt14 = Object.fromEntries(Object.entries(ROUTES).filter(([id]) => !id.startsWith('me.apiTokens.')))
    expect(hasRoute('me.apiTokens.list', withoutPlt14)).toBe(false)
    const tabs: AccountTab[] = ACCOUNT_TABS.map(tab => (tab.id === 'api-tokens' ? { ...tab, available: () => hasRoute('me.apiTokens.list', withoutPlt14) } : tab))
    expect(visibleAccountTabs(tabs).map(tab => tab.id)).toEqual(['profile', 'notifications', 'privacy'])
    expect(accountTabOf('api-tokens', tabs)).toBeNull()
  })

  test('a tab another issue adds (HND-06) is one entry', () => {
    const tabs: AccountTab[] = [...ACCOUNT_TABS, { id: 'connected-apps', labelKey: 'web.account.tabs.connectedApps', load: async () => ({ default: () => null }) }]
    expect(accountTabOf('connected-apps', tabs)?.id).toBe('connected-apps')
  })
})
