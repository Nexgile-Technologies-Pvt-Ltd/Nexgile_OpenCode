import { describe, expect, it } from 'bun:test'
import { DEBUG_MENU, HELP_LINKS, MENU_SECTIONS, ROOT_MENU, SETTINGS_ITEMS } from '../../../shared/menu-schema'
import { getMenuIcon } from './menu-icons'
import { buildMobileMenuPages } from './mobile-menu-pages'

describe('menu icons', () => {
  it('every icon the menus name resolves', () => {
    const names = new Set<string>()
    for (const section of [...MENU_SECTIONS, DEBUG_MENU]) {
      names.add(section.icon)
      for (const item of section.items) if ('icon' in item && item.icon) names.add(item.icon)
    }
    for (const item of Object.values(ROOT_MENU)) if (item && typeof item === 'object' && 'icon' in item && item.icon) names.add(item.icon as string)
    for (const link of HELP_LINKS) names.add(link.icon)
    for (const item of SETTINGS_ITEMS) names.add(item.icon)
    for (const page of buildMobileMenuPages({ hasNewWindow: true, isDebugMode: true })) for (const row of page.rows) names.add(row.iconName)
    expect(names.size).toBeGreaterThan(40)
    const missing = [...names].filter(name => !getMenuIcon(name))
    expect(missing).toEqual([])
  })

  it('an unknown name has no icon', () => {
    expect(getMenuIcon('NoSuchIcon')).toBeNull()
    expect(getMenuIcon('constructor')).toBeNull()
    expect(getMenuIcon(undefined)).toBeNull()
  })
})
