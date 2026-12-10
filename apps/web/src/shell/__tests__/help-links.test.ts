/**
 * OPS-04 step 9: the Help menu's items. OPS-09's "Documentation" (the Cloud and Specs help page on the docs site) is
 * always first. With `NEXGILE_WEB_PUBLIC_STATUS_URL` set to a safe address, "Service status" links there; unset, empty,
 * blank or unsafe, there is no status item. With `NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL` set to one plain address, OPS-09's
 * "Report a problem" follows (a `mailto:` draft, filled by report-problem.ts); anything else hides it. OPS-14's "Terms
 * and privacy" (`/legal/terms`) is always there, last. The menu itself (shown only with an item, its
 * keyboard behaviour, axe) is checked in a browser by apps/web/e2e/help-menu.e2e.ts, and the shell without the variable
 * by crash-fallback.browser.test.ts. No React rendering here: `bun test` runs every file in one process, and setting up
 * react-i18next globally changed what other files' renders print.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { getDocPageUrl } from '@nexgile/shared/docs/doc-links'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { HELP_DOCS_PAGE, helpLinks, safeExternalUrl, supportAddress, type HelpLink } from '../help-links'

const DOCS: HelpLink = { id: 'documentation', labelKey: 'web.help.documentation', href: getDocPageUrl('cloud-help') }
const LEGAL: HelpLink = { id: 'legal', labelKey: 'web.legal.links.menu', href: '/legal/terms' }
const SUPPORT = 'support@nexgile.com'

describe('helpLinks', () => {
  test('with the status page set: "Service status" with that address', () => {
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_STATUS_URL: 'https://status.nexgile.example/' })).toEqual([
      DOCS,
      { id: 'status', labelKey: 'web.help.status', href: 'https://status.nexgile.example/' },
      LEGAL,
    ])
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_STATUS_URL: '  https://status.nexgile.example/incidents?x=1  ' })[1]!.href).toBe('https://status.nexgile.example/incidents?x=1')
    expect(en['web.help.status']).toBe('Service status')
    expect(en['web.help.menu']).toBe('Help')
  })

  test('unset, empty or blank: no status item; a bundle without import.meta.env has none either; "Documentation" and "Terms and privacy" always', () => {
    const always: HelpLink[] = [DOCS, LEGAL]
    for (const env of [{}, { NEXGILE_WEB_PUBLIC_STATUS_URL: '' }, { NEXGILE_WEB_PUBLIC_STATUS_URL: '   ' }]) expect(helpLinks(env)).toEqual(always)
    expect(helpLinks(undefined)).toEqual(always)
    expect(en['web.legal.links.menu']).toBe('Terms and privacy')
  })

  test('"Documentation" opens cloud-help on the docs site, a page that ships in the docs folder', () => {
    expect(en['web.help.documentation']).toBe('Documentation')
    expect(HELP_DOCS_PAGE).toBe('cloud-help')
    expect(helpLinks({})[0]).toEqual(DOCS)
    // The default site, unless the environment moves it (DSK-15); the web bundle has no process.env, so it is always this
    if (!process.env.NEXGILE_DOCS_URL && !process.env.NEXGILE_SITE_URL) expect(DOCS.href).toBe('https://code.nexgile.com/docs/cloud-help')
    expect(existsSync(join(import.meta.dir, '../../../../../packages/agent-resources/resources/docs/cloud-help.md'))).toBe(true)
  })

  test('with the support address: "Report a problem" after "Service status", before "Send feedback" and "Terms and privacy"', () => {
    const report: HelpLink = { id: 'report', labelKey: 'web.help.reportProblem', href: `mailto:${SUPPORT}` }
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL: SUPPORT })).toEqual([DOCS, report, LEGAL])
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL: ` mailto:${SUPPORT} ` })).toEqual([DOCS, report, LEGAL])
    const all = helpLinks(
      { NEXGILE_WEB_PUBLIC_STATUS_URL: 'https://status.nexgile.example/', NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL: SUPPORT, NEXGILE_WEB_PUBLIC_FEEDBACK_URL: 'https://feedback.nexgile.example/' },
      { beta: true },
    )
    expect(all.map(link => link.id)).toEqual(['documentation', 'status', 'report', 'feedback', 'legal'])
    expect(en['web.help.reportProblem']).toBe('Report a problem')
  })

  test('"Report a problem" is hidden while the address is unset or not one plain address: no second recipient, header or script', () => {
    const hostile = [
      '', '   ', 'support', '@nexgile.com', 'support@', 'support@localhost', 'support@nexgile.com?bcc=x@evil.example',
      'support@nexgile.com&cc=x@evil.example', 'support@nexgile.com,x@evil.example', 'support@nexgile.com x@evil.example',
      'support@nexgile.com\r\nBcc: x@evil.example', 'support%40nexgile.com', 'javascript:alert(1)', 'https://help.nexgile.example/',
      'mailto:support@nexgile.com?subject=x', '"support"@nexgile.com', 'support@nexgile.com#x',
    ]
    for (const value of hostile) {
      expect([value, supportAddress(value)]).toEqual([value, null])
      expect([value, helpLinks({ NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL: value }).map(link => link.id)]).toEqual([value, ['documentation', 'legal']])
    }
    expect(supportAddress('first.last+help@support.nexgile.co.in')).toBe('first.last+help@support.nexgile.co.in')
  })

  test('only https (and http to this machine) is linked: never javascript:, data:, a relative path or credentials', () => {
    for (const unsafe of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hi', '/status', 'status.nexgile.example', 'http://status.nexgile.example', 'ftp://status.nexgile.example', 'https://user:pass@status.nexgile.example', 'not a url']) {
      expect([unsafe, safeExternalUrl(unsafe)]).toEqual([unsafe, null])
    }
    expect(safeExternalUrl('http://localhost:8099/')).toBe('http://localhost:8099/')
    expect(safeExternalUrl('http://127.0.0.1:8099/')).toBe('http://127.0.0.1:8099/')
  })
})
