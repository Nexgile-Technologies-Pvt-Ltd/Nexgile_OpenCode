import { describe, expect, it } from 'bun:test'
import { opensInBrowserPanel, type LinkClick } from '../link-destination'

const click = (part: Partial<LinkClick>): LinkClick => ({
  url: 'https://example.test/docs', external: false, host: 'web', panelId: 'project:w:p', panelAvailable: true, ...part,
})

describe('where a clicked web address opens', () => {
  it("opens the address of a workstream's Run in the workstream's Browser panel in the web app", () => {
    for (const url of ['http://localhost:5300/', 'http://127.0.0.1:3000', 'http://0.0.0.0:8080/x', 'http://[::1]:5173/']) {
      expect(opensInBrowserPanel(click({ url }))).toBe(true)
      expect(opensInBrowserPanel(click({ url, external: true }))).toBe(true)
    }
  })

  it('opens every other address in a new tab in the web app', () => {
    expect(opensInBrowserPanel(click({}))).toBe(false)
    expect(opensInBrowserPanel(click({ url: 'https://localhost.example.test/' }))).toBe(false)
    expect(opensInBrowserPanel(click({ url: 'mailto:olga@example.test' }))).toBe(false)
  })

  it('opens web addresses in the panel on the desktop, unless they were asked for outside the app', () => {
    expect(opensInBrowserPanel(click({ host: 'desktop' }))).toBe(true)
    expect(opensInBrowserPanel(click({ host: 'desktop', external: true }))).toBe(false)
    expect(opensInBrowserPanel(click({ host: 'desktop', url: 'nexgilecode://settings' }))).toBe(false)
  })

  it('opens nothing in a panel that is not there', () => {
    expect(opensInBrowserPanel(click({ url: 'http://localhost:5300/', panelId: null }))).toBe(false)
    expect(opensInBrowserPanel(click({ url: 'http://localhost:5300/', panelAvailable: false }))).toBe(false)
  })
})
