import { describe, expect, it } from 'bun:test'
import { buildSemanticHistoryKey, canRunInitialRestore, settingsRedirect, shouldFollowNewSession, shouldOpenDefaultRoute, standsOnNoSession, writeHistoryAfterRender } from '../navigation-history'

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

describe('shouldFollowNewSession (#287)', () => {
  it('a new session opens where the panel still is', () => {
    expect(shouldFollowNewSession('allSessions', 'allSessions')).toBe(true)
    expect(shouldFollowNewSession(null, undefined)).toBe(true)
  })
  it('a panel that moved while the session was being made stays where the person went', () => {
    expect(shouldFollowNewSession('allSessions', 'artifacts/packing-list-8b9fbe')).toBe(false)
  })
})

describe('standsOnNoSession', () => {
  it('on all sessions with none selected the app starts one by itself', () => {
    expect(standsOnNoSession('allSessions')).toBe(true)
    expect(standsOnNoSession(null)).toBe(true)
  })
  it('not for somebody who went to a session or to another page meanwhile, though that is not drawn yet', () => {
    expect(standsOnNoSession('allSessions/session/260926-calm-fern')).toBe(false)
    expect(standsOnNoSession('artifacts')).toBe(false)
    expect(standsOnNoSession('artifacts/packing-list-8b9fbe')).toBe(false)
    expect(standsOnNoSession('settings/ai')).toBe(false)
  })
})

describe('settingsRedirect (#1198)', () => {
  const visit = { isCompact: false, isOnSettings: true, isRestored: true, redirected: false, canGoBack: false }

  it('waits for the restore of the address, which would put the settings page back', () => {
    expect(settingsRedirect({ ...visit, isRestored: false })).toBeNull()
    expect(settingsRedirect(visit)).toBe('replace')
  })

  it('goes back to the view the settings were opened from, once per visit', () => {
    expect(settingsRedirect({ ...visit, canGoBack: true })).toBe('back')
    expect(settingsRedirect({ ...visit, canGoBack: true, redirected: true })).toBeNull()
  })

  it('leaves the narrow layout\'s settings page and every other view alone', () => {
    expect(settingsRedirect({ ...visit, isCompact: true })).toBeNull()
    expect(settingsRedirect({ ...visit, isOnSettings: false })).toBeNull()
  })
})

describe('writeHistoryAfterRender', () => {
  const visit = (pushPending: boolean) => {
    const entries = ['projects']
    writeHistoryAfterRender({
      pushPending,
      push: () => { entries.push('projects/project/ganglia') },
      replace: () => { entries[entries.length - 1] = 'projects/project/ganglia' },
    })
    return entries
  }

  it('keeps the page the person came from when the new view is drawn before its history entry is added', () => {
    expect(visit(true)).toEqual(['projects', 'projects/project/ganglia'])
  })

  it('updates the current entry when no navigation waits', () => {
    expect(visit(false)).toEqual(['projects/project/ganglia'])
  })
})
