/**
 * WEB-12 step 6: the web app's default shortcuts. No effective web default is a key the browsers keep
 * (`BROWSER_RESERVED`), on a Mac or elsewhere, and two actions share a key only where the desktop table already has
 * them share it. The order of override, host default and action default: packages/app-ui
 * actions/__tests__/host-hotkey-defaults.test.ts. What each browser really keeps is the manual check in
 * docs/cloud/supported-browsers.md.
 */
import { describe, expect, test } from 'bun:test'
import { actions, type ActionId } from '@/actions/definitions'
import { defaultHotkeyOf } from '@/actions/effective-hotkey'
import { hotkeysEqual, platformHotkey } from '@/actions/hotkeys'
import { sharedAppHost } from '../shared-app-host'
import { BROWSER_RESERVED, WEB_HOTKEY_DEFAULTS } from '../hotkey-defaults'

const IDS = Object.keys(actions) as ActionId[]

/** Each action's default on the web and on the desktop */
const web = (id: ActionId) => defaultHotkeyOf(id, WEB_HOTKEY_DEFAULTS)
const desktop = (id: ActionId) => defaultHotkeyOf(id, undefined)

/** The groups of actions that share one key (on one OS) */
function sharedKeys(of: (id: ActionId) => string | null, mac: boolean): string[] {
  const byKey = new Map<string, ActionId[]>()
  for (const id of IDS) {
    const key = of(id)
    if (!key) continue
    const spelled = platformHotkey(key, mac)
    byKey.set(spelled, [...(byKey.get(spelled) ?? []), id])
  }
  return [...byKey].filter(([, ids]) => ids.length > 1).map(([key, ids]) => `${key}: ${ids.sort().join(', ')}`).sort()
}

describe('the web defaults', () => {
  test('are the Proposed table', () => {
    expect(WEB_HOTKEY_DEFAULTS).toEqual({ 'app.newChat': 'alt+n', 'app.newChatInPanel': 'alt+shift+n', 'app.newWindow': null, 'app.quit': null })
    for (const id of Object.keys(WEB_HOTKEY_DEFAULTS)) expect(IDS).toContain(id as ActionId)
  })

  test.each([false, true])('no effective web default is a key the browser keeps (Mac: %p)', (mac) => {
    const taken = IDS.flatMap(id => {
      const key = web(id)
      return key && BROWSER_RESERVED.some(reserved => hotkeysEqual(key, reserved, mac)) ? [`${id}: ${key}`] : []
    })
    expect(taken).toEqual([])
  })

  test('the desktop table does use some of them: the web moves exactly those', () => {
    const moved = IDS.filter(id => {
      const key = desktop(id)
      return key && BROWSER_RESERVED.some(reserved => hotkeysEqual(key, reserved))
    })
    expect([...moved].sort()).toEqual(Object.keys(WEB_HOTKEY_DEFAULTS).sort() as typeof moved)
  })

  test.each([false, true])('two actions share a key only where the desktop table already does (Mac: %p)', (mac) => {
    expect(sharedKeys(web, mac)).toEqual(sharedKeys(desktop, mac))
  })

  test('the web host passes the table to the shared app', () => {
    const host = sharedAppHost({ api: {} as never, capabilities: {} as never })
    expect(host.hotkeyDefaults).toBe(WEB_HOTKEY_DEFAULTS)
  })
})
