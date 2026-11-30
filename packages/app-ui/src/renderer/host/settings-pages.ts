/**
 * The settings pages this host offers (FND-03). Every place that lists settings pages (the app
 * menu, the mobile menu, the settings window and the settings navigator) reads them through these
 * helpers, so a host hides a page by answering `isSettingsPageAvailable(id)` with false (the web
 * values are WEB-02's). On desktop every page is available, so the lists are the full ones.
 */
import { SETTINGS_PAGES, type SettingsPageDefinition, type SettingsSubpage } from '../../shared/settings-registry'
import { SETTINGS_ITEMS, type SettingsMenuItem } from '../../shared/menu-schema'
import { useHostCapabilities } from './index'
import type { HostCapabilities } from './types'

type Availability = Pick<HostCapabilities, 'isSettingsPageAvailable'>

/** The entries whose page the host offers, in their order. */
export function availableSettings<T extends { id: string }>(items: readonly T[], capabilities: Availability): T[] {
  return items.filter(item => capabilities.isSettingsPageAvailable(item.id as SettingsSubpage))
}

// The host never changes once installed, so each list is worked out once per capabilities object
// and stays the same array (safe in hook dependency lists).
const pagesCache = new WeakMap<Availability, SettingsPageDefinition[]>()
const itemsCache = new WeakMap<Availability, SettingsMenuItem[]>()

/** SETTINGS_PAGES (shared/settings-registry.ts) less the pages this host hides. */
export function useSettingsPages(): SettingsPageDefinition[] {
  const capabilities = useHostCapabilities()
  let pages = pagesCache.get(capabilities)
  if (!pages) {
    pages = availableSettings(SETTINGS_PAGES as readonly SettingsPageDefinition[], capabilities)
    pagesCache.set(capabilities, pages)
  }
  return pages
}

/** The settings menu rows (SETTINGS_ITEMS, shared/menu-schema.ts) less the pages this host hides. */
export function useSettingsMenuItems(): SettingsMenuItem[] {
  const capabilities = useHostCapabilities()
  let items = itemsCache.get(capabilities)
  if (!items) {
    items = availableSettings(SETTINGS_ITEMS, capabilities)
    itemsCache.set(capabilities, items)
  }
  return items
}
