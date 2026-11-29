/**
 * Settings pages a host hides (FND-03): every list of settings pages reads them through
 * `useSettingsPages` / `useSettingsMenuItems`, so a host hides a page by answering
 * `isSettingsPageAvailable(id)` with false. On desktop the lists are the full ones.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { availableSettings, useSettingsMenuItems, useSettingsPages } from '../settings-pages'
import { installAppHost, resetAppHostForTests } from '../index'
import { DESKTOP_CAPABILITIES } from '../desktop/capabilities'
import { NOOP_CRASH_REPORTER, createConsoleLogger } from '../console'
import { createTestHost } from '../test'
import { SETTINGS_PAGES } from '../../../shared/settings-registry'
import { SETTINGS_ITEMS } from '../../../shared/menu-schema'
import { buildMobileMenuPages } from '../../components/app-menu/mobile-menu-pages'
import type { ElectronAPI } from '../../../shared/types'
import type { SettingsSubpage } from '../../../shared/settings-registry'

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })

function hiding(...hidden: SettingsSubpage[]) {
  return createTestHost({ logger: quiet, capabilities: { isSettingsPageAvailable: id => !hidden.includes(id) } })
}

afterEach(() => resetAppHostForTests())

describe('availableSettings', () => {
  test('keeps every entry when the host hides nothing, in their order', () => {
    expect(availableSettings(SETTINGS_PAGES, DESKTOP_CAPABILITIES)).toEqual([...SETTINGS_PAGES])
  })

  test('drops the entries whose page the host hides, and only those', () => {
    const pages = availableSettings(SETTINGS_PAGES, { isSettingsPageAvailable: id => id !== 'app' && id !== 'browser' })
    expect(pages.map(page => page.id)).toEqual(SETTINGS_PAGES.map(page => page.id).filter(id => id !== 'app' && id !== 'browser'))
  })

  test('an empty list stays empty; a host that hides everything leaves nothing', () => {
    expect(availableSettings([], DESKTOP_CAPABILITIES)).toEqual([])
    expect(availableSettings(SETTINGS_ITEMS, { isSettingsPageAvailable: () => false })).toEqual([])
  })
})

describe('useSettingsPages and useSettingsMenuItems', () => {
  test('on the desktop host they are the full lists', () => {
    installAppHost({ api: {} as ElectronAPI, capabilities: DESKTOP_CAPABILITIES, logger: quiet, crash: NOOP_CRASH_REPORTER, filesPlatform: 'posix' })
    expect(useSettingsPages()).toEqual([...SETTINGS_PAGES])
    expect(useSettingsMenuItems()).toEqual(SETTINGS_ITEMS)
  })

  test('leave out the pages the host hides', () => {
    installAppHost(hiding('app', 'shortcuts'))
    expect(useSettingsPages().some(page => page.id === 'app' || page.id === 'shortcuts')).toBe(false)
    expect(useSettingsPages()).toHaveLength(SETTINGS_PAGES.length - 2)
    expect(useSettingsMenuItems().map(item => item.id)).toEqual(SETTINGS_ITEMS.map(item => item.id).filter(id => id !== 'app' && id !== 'shortcuts'))
  })

  test('return the same array on every render (safe in hook dependency lists)', () => {
    installAppHost(hiding('app'))
    expect(useSettingsPages()).toBe(useSettingsPages())
    expect(useSettingsMenuItems()).toBe(useSettingsMenuItems())
  })
})

// The settings page's rows, less its first row (Settings itself)
const pageRows = (rows: { id: string }[] | undefined) => rows?.filter(row => row.id.startsWith('settings-') && row.id !== 'settings-overview').map(row => row.id)

describe('the mobile menu', () => {
  test('lists every settings row by default, as before', () => {
    const settings = buildMobileMenuPages({ hasNewWindow: true, isDebugMode: false }).find(page => page.id === 'settings')
    expect(settings?.rows[0]?.id).toBe('settings-overview')
    expect(pageRows(settings?.rows)).toEqual(SETTINGS_ITEMS.map(item => `settings-${item.id}`))
  })

  test('lists only the rows it is given', () => {
    const offered = availableSettings(SETTINGS_ITEMS, { isSettingsPageAvailable: id => id !== 'app' })
    const settings = buildMobileMenuPages({ hasNewWindow: false, isDebugMode: false, settingsItems: offered }).find(page => page.id === 'settings')
    const ids = pageRows(settings?.rows)
    expect(ids).not.toContain('settings-app')
    expect(ids).toHaveLength(SETTINGS_ITEMS.length - 1)
  })
})
