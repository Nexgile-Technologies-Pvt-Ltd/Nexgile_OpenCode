/**
 * WEB-08: a workspace viewer's Browser panel watches and changes nothing. The agent's request reads as it is, with no
 * Done, Skip or Take over; the address shows as text, with no field or buttons that would move the page; the panel
 * opens no browser of its own (RUN-14's `create` needs an editor) and finds the chat's one in the list instead.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import type { BrowserInstanceInfo } from '../../../../shared/types'

const info = (extra: Partial<BrowserInstanceInfo> = {}): BrowserInstanceInfo => ({
  id: 'b-main', url: 'https://example.test/sign-in', title: 'Sign in', favicon: null, isLoading: false, canGoBack: true, canGoForward: false,
  boundSessionId: 's1', ownerType: 'session', ownerSessionId: 's1', isVisible: false, agentControlActive: true, themeColor: null, ...extra,
})

async function banner(props: { watchOnly?: boolean; onTakeOver?: () => void }) {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { BrowserTakeoverBanner } = await import('../BrowserTakeoverBanner')
  const noop = () => {}
  return renderToStaticMarkup(createElement(BrowserTakeoverBanner, {
    takeover: { kind: 'request', since: 1, reason: 'Sign in to the shop' },
    onDone: noop, onSkip: noop, memberId: 'viewer-sub', ...props,
  }))
}

async function toolbar(readOnly: boolean) {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { BrowserToolbar } = await import('../BrowserToolbar')
  const noop = () => {}
  return renderToStaticMarkup(createElement(BrowserToolbar, {
    instanceInfo: info(), onNavigate: noop, onGoBack: noop, onGoForward: noop, onReload: noop, onStop: noop, readOnly,
  }))
}

describe('a viewer\'s Browser panel', () => {
  test('the agent\'s request shows its reason and the view-only hint, with no buttons', async () => {
    const html = await banner({ watchOnly: true })
    expect(html).toContain('Sign in to the shop')
    expect(html).toContain('cloud.browser.viewOnlyHint')
    expect(html).not.toContain('<button')
  })

  test('an editor still gets Skip and Take over', async () => {
    const html = await banner({ onTakeOver: () => {} })
    expect(html).toContain('data-takeover-take')
    expect(html).toContain('browser.takeover.skip')
  })

  test('the address is text: no field, no back, forward or reload', async () => {
    const html = await toolbar(true)
    expect(html).toContain('data-browser-address')
    expect(html).toContain('https://example.test/sign-in')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('<button')
    expect(await toolbar(false)).toContain('<input')
  })

  test('the panel opens nothing for a viewer: the chat\'s browser is found in the list, and editor-only controls are left out', () => {
    const dock = readFileSync(join(import.meta.dir, '..', 'BrowserDock.tsx'), 'utf8')
    expect(dock).toContain('const watchOnly = !useRoleAllows(RPC_CHANNELS.browserPane.CREATE)')
    // The create call for the chat's browser comes after the viewer's branch has returned
    const viewerBranch = dock.indexOf('if (watchOnly) {')
    const boundCreate = dock.indexOf('browserPane.create({ bindToSessionId')
    expect(viewerBranch).toBeGreaterThan(-1)
    expect(boundCreate).toBeGreaterThan(viewerBranch)
    expect(dock.slice(viewerBranch, boundCreate)).toContain('return () => { cancelled = true; off() }')
    expect(dock).toContain('if (watchOnly || switchedOff) return')
    expect(dock).toContain('readOnly={watchOnly}')
    expect(dock).toContain("t('cloud.browser.noneOpen')")
  })

  test('each button of the toolbar says why the browser refuses it: the agent has it, or a colleague does', () => {
    const dock = readFileSync(join(import.meta.dir, '..', 'BrowserDock.tsx'), 'utf8')
    // `navigate` also tells the address box that it was refused, so its refusal is the second handler of a `then`
    const calls = [...dock.matchAll(/browserPane\.(navigate|goBack|goForward|reload|stop)\([^)]*\)(\.catch\(tellRefusal\)|\.then\(\(\) => true, error => \{ tellRefusal\(error\); return false \}\))?/g)]
    expect(new Set(calls.map(call => call[1]))).toEqual(new Set(['navigate', 'goBack', 'goForward', 'reload', 'stop']))
    expect(calls.filter(call => !call[2]).map(call => call[0])).toEqual([])
  })
})
