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
