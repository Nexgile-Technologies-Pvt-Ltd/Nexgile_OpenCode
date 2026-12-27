/** The groups of a project's settings: no tab is left out or there twice, and a role sees only the groups it has a tab in. */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { groupsOf, SETTINGS_TAB_GROUPS } from '../pages/settings-groups'
import { SETTINGS_TABS } from '../paths'
import { SETTINGS_TABS_BY_ROLE } from './settings-tabs'

describe('the groups of a project’s settings', () => {
  test('have each tab once, and a name', () => {
    expect(SETTINGS_TAB_GROUPS.flatMap((group) => [...group.tabs]).sort()).toEqual([...SETTINGS_TABS].sort())
    for (const { titleKey } of SETTINGS_TAB_GROUPS) expect((en as Record<string, string>)[titleKey], titleKey).toBeTruthy()
  })

  test('show what the person may open, and no empty group', () => {
    for (const [role, tabs] of Object.entries(SETTINGS_TABS_BY_ROLE)) {
      const groups = groupsOf(tabs)
      expect(groups.flatMap((group) => [...group.tabs]).sort(), role).toEqual([...tabs].sort())
      expect(groups.every((group) => group.tabs.length > 0), role).toBe(true)
    }
    expect(groupsOf(['figma']).map((group) => group.id)).toEqual(['systems'])
    expect(groupsOf([])).toEqual([])
  })
})
