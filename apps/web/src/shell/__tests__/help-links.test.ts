/**
 * OPS-04 step 9: the Help menu's items. With `NEXGILE_WEB_PUBLIC_STATUS_URL` set to a safe address, "Service status"
 * links there; unset, empty, blank or unsafe, there is no status item. OPS-14's "Terms and privacy" (`/legal/terms`) is
 * always there, after it. The menu itself (shown only with an item, its
 * keyboard behaviour, axe) is checked in a browser by apps/web/e2e/help-menu.e2e.ts, and the shell without the variable
 * by crash-fallback.browser.test.ts. No React rendering here: `bun test` runs every file in one process, and setting up
 * react-i18next globally changed what other files' renders print.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { helpLinks, safeExternalUrl, type HelpLink } from '../help-links'

describe('helpLinks', () => {
  test('with the status page set: "Service status" with that address', () => {
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_STATUS_URL: 'https://status.nexgile.example/' })).toEqual([
      { id: 'status', labelKey: 'web.help.status', href: 'https://status.nexgile.example/' },
      { id: 'legal', labelKey: 'web.legal.links.menu', href: '/legal/terms' },
    ])
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_STATUS_URL: '  https://status.nexgile.example/incidents?x=1  ' })[0]!.href).toBe('https://status.nexgile.example/incidents?x=1')
    expect(en['web.help.status']).toBe('Service status')
    expect(en['web.help.menu']).toBe('Help')
  })

  test('unset, empty or blank: no status item; a bundle without import.meta.env has none either; "Terms and privacy" always', () => {
    const legal: HelpLink[] = [{ id: 'legal', labelKey: 'web.legal.links.menu', href: '/legal/terms' }]
    for (const env of [{}, { NEXGILE_WEB_PUBLIC_STATUS_URL: '' }, { NEXGILE_WEB_PUBLIC_STATUS_URL: '   ' }]) expect(helpLinks(env)).toEqual(legal)
    expect(helpLinks(undefined)).toEqual(legal)
    expect(en['web.legal.links.menu']).toBe('Terms and privacy')
  })

  test('only https (and http to this machine) is linked: never javascript:, data:, a relative path or credentials', () => {
    for (const unsafe of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hi', '/status', 'status.nexgile.example', 'http://status.nexgile.example', 'ftp://status.nexgile.example', 'https://user:pass@status.nexgile.example', 'not a url']) {
      expect([unsafe, safeExternalUrl(unsafe)]).toEqual([unsafe, null])
    }
    expect(safeExternalUrl('http://localhost:8099/')).toBe('http://localhost:8099/')
    expect(safeExternalUrl('http://127.0.0.1:8099/')).toBe('http://127.0.0.1:8099/')
  })
})
