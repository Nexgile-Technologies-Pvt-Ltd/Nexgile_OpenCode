/**
 * WEB-08: the Browser panel's own menu in the web app. Reload, Copy link and Open in a new tab, the last only for a
 * public address (a loopback one is inside the workspace and says so); never Import cookies; no Reload for a viewer.
 * The panel draws it only where the host has no native menu.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isInsideWorkspaceAddress, panelMenuItems } from '../panel-menu'

describe('the panel\'s own menu', () => {
  test('a public page: reload, copy link and open in a new tab, all on; no cookie import', () => {
    expect(panelMenuItems({ hasTab: true, url: 'https://example.com/docs', mayReload: true })).toEqual([
      { action: 'reload', enabled: true },
      { action: 'copyLink', enabled: true },
      { action: 'openExternal', enabled: true },
    ])
  })

  test('a server inside the workspace: open in a new tab is off and says why', () => {
    for (const url of ['http://localhost:3000/', 'http://app.localhost:5173', 'http://127.0.0.1:8080', 'http://[::1]:3000', 'http://0.0.0.0:3000', 'https://LOCALHOST./x']) {
      expect(isInsideWorkspaceAddress(url)).toBe(true)
      expect(panelMenuItems({ hasTab: true, url, mayReload: true }).at(-1)).toEqual({ action: 'openExternal', enabled: false, insideWorkspace: true })
    }
    for (const url of ['https://example.com', 'http://10.0.0.5:3000', 'file:///etc/passwd', 'not a url', 'http://localhost.example.com']) {
      expect(isInsideWorkspaceAddress(url)).toBe(false)
    }
  })

  test('no page: only reload, when there is a tab; a viewer gets no reload', () => {
    expect(panelMenuItems({ hasTab: true, url: null, mayReload: true })).toEqual([
      { action: 'reload', enabled: true },
      { action: 'copyLink', enabled: false },
      { action: 'openExternal', enabled: false },
    ])
    expect(panelMenuItems({ hasTab: false, url: null, mayReload: true })[0]).toEqual({ action: 'reload', enabled: false })
    expect(panelMenuItems({ hasTab: true, url: 'https://example.com', mayReload: false }).map(item => item.action)).toEqual(['copyLink', 'openExternal'])
  })

  test('the panel draws it only without a native menu, with the same actions', () => {
    const dock = readFileSync(join(import.meta.dir, '..', 'BrowserDock.tsx'), 'utf8')
    expect(dock).toContain("const nativeMenu = hostOffersMethod('showBrowserPanelMenu')")
    expect(dock).toContain('panelMenuItems({')
    expect(dock).toContain('data-browser-panel-menu')
  })

  test('Copy link says that it copied, and a refused clipboard is told in the product\'s words', () => {
    const dock = readFileSync(join(import.meta.dir, '..', 'BrowserDock.tsx'), 'utf8')
    expect(dock).toContain("toast.success(t('toast.linkCopied'))")
    expect(dock).toContain("toast.error(t('toast.copyFailed'))")
    expect(dock.match(/clipboard\.writeText\(/g)).toHaveLength(1)
  })
})
