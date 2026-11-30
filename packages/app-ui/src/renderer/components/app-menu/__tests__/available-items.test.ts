/**
 * The app menu's rows the host can carry out (WEB-02, ../available-items.ts): on desktop every
 * row stays; in a browser the zoom, window and developer tools rows go, with tidy separators.
 */
import { describe, expect, test } from 'bun:test'
import { DEBUG_MENU, EDIT_MENU, VIEW_MENU, WINDOW_MENU, type MenuItem } from '../../../../shared/menu-schema'
import type { ElectronAPI } from '../../../../shared/types'
import { availableMenuItems, DEBUG_METHODS, menuItemMethod, ROLE_METHODS, tidySeparators } from '../available-items'

const all = () => true
// The web host's answers for these methods (apps/web/src/host/method-dispositions.ts)
const WEB_HIDDEN = new Set<keyof ElectronAPI>(['menuZoomIn', 'menuZoomOut', 'menuZoomReset', 'menuMinimize', 'menuMaximize', 'menuToggleDevTools', 'checkForUpdates', 'installUpdate'])
const web = (name: keyof ElectronAPI) => !WEB_HIDDEN.has(name)

describe('availableMenuItems', () => {
  test('every method available (desktop): the menus are as before', () => {
    for (const section of [EDIT_MENU, VIEW_MENU, WINDOW_MENU, DEBUG_MENU]) expect(availableMenuItems(section.items, all)).toEqual([...section.items])
  })

  test('the web host: Edit stays, View keeps its actions without zoom or a leading separator, Window and Debug are empty', () => {
    expect(availableMenuItems(EDIT_MENU.items, web)).toEqual([...EDIT_MENU.items])
    const view = availableMenuItems(VIEW_MENU.items, web)
    expect(view.some(item => item.type === 'role')).toBe(false)
    expect(view[0]!.type).not.toBe('separator')
    expect(view.map(item => (item.type === 'action' ? item.id : item.type))).toEqual(['toggleFocusMode', 'toggleSidebar', 'toggleSidebarPosition', 'toggleEditorPosition'])
    expect(availableMenuItems(WINDOW_MENU.items, web)).toEqual([])
    expect(availableMenuItems(DEBUG_MENU.items, web)).toEqual([])
  })

  test('every role and debug action of the menus has its method, and each method exists on the API type', () => {
    for (const section of [EDIT_MENU, VIEW_MENU, WINDOW_MENU]) {
      for (const item of section.items) if (item.type === 'role') expect(ROLE_METHODS[item.role]).toBeDefined()
    }
    for (const item of DEBUG_MENU.items) if (item.type === 'action') expect(DEBUG_METHODS[item.id]).toBeDefined()
    expect(menuItemMethod({ type: 'separator' })).toBeUndefined()
  })
})

describe('tidySeparators', () => {
  const row = (id: string): MenuItem => ({ type: 'action', id, labelKey: id, icon: 'x' } as MenuItem)
  const sep: MenuItem = { type: 'separator' }
  test('none first, last or twice', () => {
    expect(tidySeparators([sep, row('a'), sep, sep, row('b'), sep])).toEqual([row('a'), sep, row('b')])
    expect(tidySeparators([sep, sep])).toEqual([])
    expect(tidySeparators([])).toEqual([])
  })
})
