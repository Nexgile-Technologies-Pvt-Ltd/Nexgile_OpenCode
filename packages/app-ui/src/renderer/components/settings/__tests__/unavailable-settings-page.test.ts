/** A settings page the host hides opens Settings > App (WEB-02, ../UnavailableSettingsPage.tsx). */
import { describe, expect, test } from 'bun:test'
import { SETTINGS_PAGES, type SettingsSubpage } from '../../../../shared/settings-registry'
import { shownSettingsPage } from '../UnavailableSettingsPage'

describe('shownSettingsPage', () => {
  test('every page on desktop is itself', () => {
    for (const page of SETTINGS_PAGES) expect(shownSettingsPage(page.id, () => true)).toBe(page.id)
  })

  test('a hidden page is Settings > App; the others stay', () => {
    const hidden = new Set<SettingsSubpage>(['office', 'extensions'])
    const available = (id: SettingsSubpage) => !hidden.has(id)
    expect(shownSettingsPage('office', available)).toBe('app')
    expect(shownSettingsPage('extensions', available)).toBe('app')
    expect(shownSettingsPage('shortcuts', available)).toBe('shortcuts')
    expect(shownSettingsPage('app', available)).toBe('app')
  })
})
