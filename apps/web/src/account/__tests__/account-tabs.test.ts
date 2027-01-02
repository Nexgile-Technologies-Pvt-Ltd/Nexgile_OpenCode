/**
 * WEB-15 step 1: the account area's tabs. One array (`ACCOUNT_TABS`) later issues add to; `/account` and
 * `/account/profile` are the profile; an unknown tab is not found, and neither is one whose switch is off.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ACCOUNT_TABS, accountTabOf, accountTabPath, visibleAccountTabs, type AccountTab } from '../AccountLayout'
import { DEPUTIES_PAGE } from '../../specs/deputies/model'

describe('ACCOUNT_TABS', () => {
  test("profile, notifications, CTL-1's usage, SGN-8's deputies, CTL-8's secrets, api-tokens, HND-06's connected-apps, BRN-4's git-accounts and OPS-07's privacy, each with its label key and page", () => {
    expect(ACCOUNT_TABS.map(tab => [tab.id, tab.labelKey])).toEqual([
      ['profile', 'web.account.tabs.profile'],
      ['notifications', 'web.account.tabs.notifications'],
      ['usage', 'web.account.tabs.usage'],
      ['deputies', 'web.account.tabs.deputies'],
      ['secrets', 'web.account.tabs.secrets'],
      ['api-tokens', 'web.account.tabs.apiTokens'],
      ['connected-apps', 'web.account.tabs.connectedApps'],
      ['terminal', 'web.account.tabs.terminal'],
      ['git-accounts', 'web.account.tabs.gitAccounts'],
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

  test('the pages that are there for everybody: API tokens, Connected apps, Deputies and Git accounts', () => {
    expect(visibleAccountTabs().map(tab => tab.id)).toEqual(['profile', 'notifications', 'deputies', 'api-tokens', 'connected-apps', 'git-accounts', 'privacy'])
    for (const id of ['api-tokens', 'connected-apps', 'deputies', 'git-accounts']) expect([accountTabOf(id)?.id, accountTabPath(id)]).toEqual([id, `/account/${id}`])
    expect(accountTabPath('deputies')).toBe(DEPUTIES_PAGE)
  })

  test('the Usage tab shows only while the budgets in money are on in one of the spaces (/account/usage)', () => {
    expect(accountTabOf('usage')).toBeNull()
    expect(visibleAccountTabs().map(tab => tab.id)).not.toContain('usage')
    const isOn = (flag: string) => flag === 'cloud.person_budgets'
    expect(accountTabOf('usage', ACCOUNT_TABS, isOn)?.id).toBe('usage')
    expect(visibleAccountTabs(ACCOUNT_TABS, isOn).map(tab => tab.id).slice(0, 3)).toEqual(['profile', 'notifications', 'usage'])
    expect(accountTabPath('usage')).toBe('/account/usage')
  })

  test('the Terminal tab shows only while the terminal program is on in one of the spaces, and the budgets show nothing of it', () => {
    expect(accountTabOf('terminal')).toBeNull()
    const ids = (flag: string) => visibleAccountTabs(ACCOUNT_TABS, one => one === flag).map(tab => tab.id)
    expect(ids('cloud.terminal_program')).toEqual(['profile', 'notifications', 'deputies', 'api-tokens', 'connected-apps', 'terminal', 'git-accounts', 'privacy'])
    expect(ids('cloud.person_budgets')).not.toContain('terminal')
  })

  // Vite serves src/ as its root and answers an address without an extension with the module of that name, so a file
  // src/account/connected-apps.ts would answer a reload of /account/connected-apps with its source in development
  test('no module in src/account has the name of a tab, so a reload of the tab is the page in development', () => {
    const dir = join(import.meta.dir, '..')
    for (const tab of ACCOUNT_TABS) {
      for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json']) expect(existsSync(join(dir, `${tab.id}${ext}`))).toBe(false)
      expect(existsSync(join(dir, tab.id, 'index.ts'))).toBe(false)
    }
  })

  test('a tab another issue adds is one entry', () => {
    const tabs: AccountTab[] = [...ACCOUNT_TABS, { id: 'security', labelKey: 'web.account.tabs.security', load: async () => ({ default: () => null }) }]
    expect(accountTabOf('security', tabs)?.id).toBe('security')
  })
})
