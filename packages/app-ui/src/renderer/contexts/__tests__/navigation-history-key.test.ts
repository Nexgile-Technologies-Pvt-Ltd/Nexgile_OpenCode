import { describe, expect, it } from 'bun:test'
import { buildSemanticHistoryKey, canRunInitialRestore, shouldFollowNewSession, shouldOpenDefaultRoute, shouldRestoreUrlPanels } from '../navigation-history'

describe('buildSemanticHistoryKey', () => {
  it('changes when focused panel index changes even if routes are identical', () => {
    const panelRoutes = ['allSessions/session/s1', 'allSessions/session/s1']

    const keyA = buildSemanticHistoryKey({
      workspaceSlug: 'ws',
      panelRoutes,
      focusedPanelIndex: 0,
      sidebarParam: '',
    })

    const keyB = buildSemanticHistoryKey({
      workspaceSlug: 'ws',
      panelRoutes,
      focusedPanelIndex: 1,
      sidebarParam: '',
    })

    expect(keyA).not.toBe(keyB)
  })

  it('stays stable for identical semantic inputs', () => {
    const input = {
      workspaceSlug: 'ws',
      panelRoutes: ['allSessions/session/s1', 'sources/source/github'],
      focusedPanelIndex: 1,
      sidebarParam: 'files',
    }

    const keyA = buildSemanticHistoryKey(input)
    const keyB = buildSemanticHistoryKey(input)

    expect(keyA).toBe(keyB)
  })
})

describe('canRunInitialRestore', () => {
  it('returns false until session metadata is ready', () => {
    expect(canRunInitialRestore({
      isReady: true,
      isSessionsReady: false,
      workspaceId: 'ws-1',
      initialRouteRestored: false,
    })).toBe(false)
  })

  it('returns true only when all restore conditions are satisfied', () => {
    expect(canRunInitialRestore({
      isReady: true,
      isSessionsReady: true,
      workspaceId: 'ws-1',
      initialRouteRestored: false,
    })).toBe(true)

    expect(canRunInitialRestore({
      isReady: true,
      isSessionsReady: true,
      workspaceId: 'ws-1',
      initialRouteRestored: true,
    })).toBe(false)
  })
})

describe('shouldOpenDefaultRoute (#287)', () => {
  it('a fresh start with nothing in the URL opens the default', () => {
    expect(shouldOpenDefaultRoute({ hasUrlRoute: false, navigatedBeforeRestore: false })).toBe(true)
  })
  it('a navigation made while the sessions were loading is kept, not replaced by the default', () => {
    expect(shouldOpenDefaultRoute({ hasUrlRoute: false, navigatedBeforeRestore: true })).toBe(false)
  })
  it('a route in the URL is restored instead', () => {
    expect(shouldOpenDefaultRoute({ hasUrlRoute: true, navigatedBeforeRestore: false })).toBe(false)
  })
})

describe('shouldRestoreUrlPanels', () => {
  it('a start where nobody went anywhere yet reopens the panels of the URL', () => {
    expect(shouldRestoreUrlPanels({ navigatedBeforeRestore: false })).toBe(true)
  })
  it('a place the person opened while the sessions were loading is kept, not replaced by the URL\'s', () => {
    expect(shouldRestoreUrlPanels({ navigatedBeforeRestore: true })).toBe(false)
  })
})

describe('shouldFollowNewSession (#287)', () => {
  it('a new session opens where the panel still is', () => {
    expect(shouldFollowNewSession('allSessions', 'allSessions')).toBe(true)
    expect(shouldFollowNewSession(null, undefined)).toBe(true)
  })
  it('a panel that moved while the session was being made stays where the person went', () => {
    expect(shouldFollowNewSession('allSessions', 'artifacts/packing-list-8b9fbe')).toBe(false)
  })
})
