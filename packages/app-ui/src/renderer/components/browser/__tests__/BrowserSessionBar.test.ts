/**
 * BRW-02: the Browser panel's session list — "Your browsing", then the chat's agent sessions.
 */
import { describe, expect, it } from 'bun:test'
import { currentBrowserPanelSession, listBrowserPanelSessions, YOUR_BROWSING_KEY } from '../BrowserSessionBar'
import type { BrowserInstanceInfo } from '../../../../shared/types'

function info(id: string, extra: Partial<BrowserInstanceInfo> = {}): BrowserInstanceInfo {
  return {
    id, url: 'about:blank', title: '', favicon: null, isLoading: false, canGoBack: false, canGoForward: false,
    boundSessionId: null, ownerType: 'manual', ownerSessionId: null, isVisible: false, agentControlActive: false,
    themeColor: null, ...extra,
  }
}

const infos = {
  'b-main': info('b-main', { ownerType: 'session', ownerSessionId: 's1', boundSessionId: 's1', browserSession: 'main' }),
  'b-guest': info('b-guest', { ownerType: 'session', ownerSessionId: 's1', browserSession: 'guest' }),
  'b-admin': info('b-admin', { ownerType: 'session', ownerSessionId: 's1', boundSessionId: 's1', browserSession: 'admin' }),
  'b-other-chat': info('b-other-chat', { ownerType: 'session', ownerSessionId: 's2', browserSession: 'admin' }),
  'b-mine': info('b-mine'),
}

describe('listBrowserPanelSessions', () => {
  it('lists Your browsing, then Task (main), then the named sessions of this chat by name', () => {
    const sessions = listBrowserPanelSessions({ sessionId: 's1', tabs: ['b-main', 'b-mine'], boundId: 'b-main', infos })
    expect(sessions.map(s => [s.key, s.instanceId])).toEqual([
      [YOUR_BROWSING_KEY, 'b-mine'],
      ['task:main', 'b-main'],
      ['task:admin', 'b-admin'],
      ['task:guest', 'b-guest'],
    ])
  })

  it('Your browsing has no tab until the user opens one', () => {
    const sessions = listBrowserPanelSessions({ sessionId: 's1', tabs: ['b-main', 'b-admin'], boundId: 'b-main', infos })
    expect(sessions[0]).toEqual({ key: YOUR_BROWSING_KEY, name: null, instanceId: null })
  })

  it('the current session follows the active tab', () => {
    const sessions = listBrowserPanelSessions({ sessionId: 's1', tabs: ['b-main', 'b-mine'], boundId: 'b-main', infos })
    expect(currentBrowserPanelSession(sessions, 'b-admin')?.key).toBe('task:admin')
    expect(currentBrowserPanelSession(sessions, 'b-main')?.key).toBe('task:main')
    expect(currentBrowserPanelSession(sessions, 'b-mine')?.key).toBe(YOUR_BROWSING_KEY)
    expect(currentBrowserPanelSession(sessions, null)?.key).toBe(YOUR_BROWSING_KEY)
  })

  it('after the main browser closes, the chat\'s other sessions stay listed', () => {
    const { 'b-main': _gone, ...rest } = infos
    const sessions = listBrowserPanelSessions({ sessionId: 's1', tabs: ['b-mine'], boundId: null, infos: rest })
    expect(sessions.map(s => s.key)).toEqual([YOUR_BROWSING_KEY, 'task:admin', 'task:guest'])
  })
})

describe('BrowserSessionBar badges (BRW-10)', () => {
  const render = async (extra: Partial<BrowserInstanceInfo>) => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { BrowserSessionBar } = await import('../BrowserSessionBar')
    const withInfo = { ...infos, 'b-main': info('b-main', { ownerType: 'session', ownerSessionId: 's1', boundSessionId: 's1', browserSession: 'main', ...extra }) }
    const sessions = listBrowserPanelSessions({ sessionId: 's1', tabs: ['b-main'], boundId: 'b-main', infos: withInfo })
    const noop = () => {}
    return renderToStaticMarkup(createElement(BrowserSessionBar, {
      sessions, current: currentBrowserPanelSession(sessions, 'b-main'), infos: withInfo, waitingForUser: false,
      onSelect: noop, onClose: noop, onTakeOver: noop, onGiveBack: noop, onPause: noop, onStep: noop, onResume: noop,
    }))
  }

  it('says what device the session is, and what it emulates', async () => {
    const html = await render({ device: 'phone', media: { colorScheme: 'dark' }, offline: true })
    expect(html).toContain('data-browser-device="phone"')
    expect(html).toContain('browser.sessions.device.phone')
    expect(html).toContain('title="browser.sessions.device.phoneHint"')
    expect(html).toContain('browser.sessions.mediaDark')
    expect(html).toContain('data-browser-offline')
  })

  it('shows no badge for a session that never named a device', async () => {
    const html = await render({})
    expect(html).not.toContain('data-browser-device')
    expect(html).not.toContain('data-browser-media')
    expect(html).not.toContain('data-browser-offline')
  })
})

describe('the session bar\'s actions', () => {
  const render = async (extra: Partial<BrowserInstanceInfo>, active = 'b-main', memberId?: string) => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { BrowserSessionBar } = await import('../BrowserSessionBar')
    const withInfo = { ...infos, 'b-main': info('b-main', { ownerType: 'session', ownerSessionId: 's1', boundSessionId: 's1', browserSession: 'main', ...extra }) }
    const sessions = listBrowserPanelSessions({ sessionId: 's1', tabs: ['b-main', 'b-mine'], boundId: 'b-main', infos: withInfo })
    const noop = () => {}
    return renderToStaticMarkup(createElement(BrowserSessionBar, {
      sessions, current: currentBrowserPanelSession(sessions, active), infos: withInfo, waitingForUser: false,
      onSelect: noop, onClose: noop, onTakeOver: noop, onGiveBack: noop, onPause: noop, onStep: noop, onResume: noop,
      ...(memberId ? { memberId } : {}),
    }))
  }
  /** The buttons in the actions group, by their text */
  const actions = (html: string) => {
    const start = html.indexOf('data-browser-session-actions')
    expect(start).toBeGreaterThan(-1)
    const group = html.slice(start)
    // Nothing of the bar comes after the group: it is the bar's last element
    expect(group.match(/<button/g)?.length).toBe(group.match(/<\/button>/g)?.length)
    return [...group.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ''))
  }

  it('Pause, Take over and Close are one group, so they keep to one line together', async () => {
    const html = await render({ agentControlActive: true })
    expect(actions(html)).toEqual(['browser.sessions.pause', 'browser.sessions.takeOver', 'browser.sessions.closeShort'])
    expect(html).toMatch(/data-browser-session-actions="" class="ml-auto flex shrink-0 items-center/)
  })

  it('Close says "Close" and is named "Close this session" for screen readers and on hover', async () => {
    const html = await render({})
    expect(html).toContain('aria-label="browser.sessions.close" title="browser.sessions.close"')
  })

  it('paused, Step and Resume take Pause\'s place in the group; with control, Give back takes Take over\'s', async () => {
    expect(actions(await render({ pause: { paused: true, held: null } }))).toEqual(['browser.sessions.step', 'browser.sessions.resume', 'browser.sessions.takeOver', 'browser.sessions.closeShort'])
    expect(actions(await render({ takeover: { kind: 'user', since: 1 } }))).toEqual(['browser.sessions.pause', 'browser.sessions.giveBack', 'browser.sessions.closeShort'])
  })

  it('your own browsing has no actions', async () => {
    expect(await render({}, 'b-mine')).not.toContain('data-browser-session-actions')
  })

  it('in the cloud (WEB-08), another member\'s takeover is named and neither Give back nor Take over is offered', async () => {
    const theirs = { takeover: { kind: 'user' as const, since: 1, holder: { sub: 'u-ana', name: 'Ana' } } }
    const html = await render(theirs, 'b-main', 'u-ben')
    expect(html).toContain('data-driver="member"')
    expect(html).toContain('cloud.browser.holder')
    expect(actions(html)).toEqual(['browser.sessions.pause', 'browser.sessions.closeShort'])
    // The holder herself gets Give back, as on the desktop
    expect(actions(await render(theirs, 'b-main', 'u-ana'))).toEqual(['browser.sessions.pause', 'browser.sessions.giveBack', 'browser.sessions.closeShort'])
  })

  it('in the cloud, a request nobody took yet says the agent waits for someone, not that this person has control', async () => {
    const asked = { takeover: { kind: 'request' as const, since: 1, reason: 'Sign in' } }
    const html = await render(asked, 'b-main', 'u-ben')
    expect(html).toContain('data-driver="waiting"')
    expect(html).toContain('browser.sessions.agentWaitsForSomeone')
    expect(actions(html)).toEqual(['browser.sessions.pause', 'browser.sessions.closeShort'])
    // On the desktop the one person has it as soon as the agent asks
    expect(await render(asked)).toContain('browser.sessions.agentAsksYou')
  })

  it('a workspace viewer (D11) watches: no Take over, Pause or Close', async () => {
    const { installAppHost, resetAppHostForTests } = await import('../../../host')
    const { createTestHost } = await import('../../../host/test')
    const host = createTestHost()
    installAppHost({ ...host, workspaceAccess: 'viewer', minRoleOf: channel => (channel === 'browser-pane:takeover' ? 'editor' : undefined) })
    try {
      const html = await render({ agentControlActive: true }, 'b-main', 'u-viewer')
      expect(html).not.toContain('data-browser-session-actions')
      expect(html).toContain('browser.sessions.agentWorking')
    } finally {
      resetAppHostForTests()
    }
  })
})

describe('In a browser window status (BRW-13)', () => {
  const statusOf = async (args: { isTask: boolean; info?: Partial<BrowserInstanceInfo>; waitingForUser?: boolean }) => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { useInWindowStatusText } = await import('../BrowserSessionBar')
    let result: { text: string; driver: string } | undefined
    function Probe() {
      const status = useInWindowStatusText()
      result = status({ isTask: args.isTask, info: args.info ? info('b-main', args.info) : undefined, waitingForUser: !!args.waitingForUser })
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    return result!
  }

  it('the panel\'s own browsing only says it is in a window', async () => {
    expect(await statusOf({ isTask: false, info: {} })).toEqual({ text: 'browser.sessions.inWindowOnly', driver: 'yours' })
  })

  it('one of the agent\'s sessions says who drives it: nobody, the agent, or the user (and what the agent waits to do)', async () => {
    expect(await statusOf({ isTask: true, info: {} })).toEqual({ text: 'browser.sessions.inWindowIdle', driver: 'idle' })
    expect(await statusOf({ isTask: true, info: { agentControlActive: true } })).toEqual({ text: 'browser.sessions.inWindowWorking', driver: 'agent' })
    expect(await statusOf({ isTask: true, info: { takeover: { kind: 'user', since: 1 } } })).toEqual({ text: 'browser.sessions.inWindowYours', driver: 'user' })
    expect((await statusOf({ isTask: true, info: { takeover: { kind: 'user', since: 1, awaiting: { command: 'click', target: '@e5' } } } })).text).toBe('browser.sessions.inWindowYoursAwaiting')
  })

  it('a request, Pause and a question in the chat keep the session bar\'s words', async () => {
    expect((await statusOf({ isTask: true, info: { takeover: { kind: 'request', reason: 'Sign in', since: 1 } } })).text).toBe('browser.sessions.agentAsksYou')
    expect((await statusOf({ isTask: true, info: { pause: { paused: true, held: null } } })).text).toBe('browser.sessions.paused')
    expect((await statusOf({ isTask: true, info: {}, waitingForUser: true })).text).toBe('browser.sessions.agentWaiting')
  })
})
