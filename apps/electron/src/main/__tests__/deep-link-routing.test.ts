import { beforeEach, describe, expect, it } from 'bun:test'
import { OPEN_SHARED_ARTIFACT_ACTION, handleDeepLink, isSharedArtifactPath, openSharedArtifactFile, parseDeepLink, rendererListensForDeepLinks, resetDeepLinkDelivery } from '../deep-link'
import { RPC_CHANNELS } from '../../shared/types'
import type { EventSink } from '@nexgile/server-core/transport'
import type { WindowManager } from '../window-manager'

function createMockWindow(webContentsId: number, { listening = true } = {}) {
  const listeners: Record<string, Array<(...args: any[]) => void>> = {}
  const webContents = {
    id: webContentsId,
    isLoading: () => false,
    isDestroyed: () => false,
    on: (event: string, listener: (...args: any[]) => void) => { (listeners[event] ??= []).push(listener) },
    once: (event: string, listener: (...args: any[]) => void) => { (listeners[event] ??= []).push(listener) },
    emit: (event: string, ...args: any[]) => { for (const l of listeners[event] ?? []) l(...args) },
  }
  // A window whose React app already subscribed to deep links
  if (listening) rendererListensForDeepLinks(webContents)
  return {
    isMinimized: () => false,
    restore: () => {},
    focus: () => {},
    isDestroyed: () => false,
    webContents,
  }
}

beforeEach(() => resetDeepLinkDelivery())

describe('handleDeepLink routing', () => {
  it('prefers resolved target client over preferred caller client', async () => {
    const targetWindow = createMockWindow(22)

    const windowManager = {
      focusOrCreateWindow: () => targetWindow,
      getFocusedWindow: () => targetWindow,
      getLastActiveWindow: () => targetWindow,
      getLastActiveAppWindow: () => targetWindow,
      getWorkspaceForWindow: (webContentsId: number) => webContentsId === 22 ? 'ws-target' : 'ws-other',
    } as unknown as WindowManager

    const sent: Array<{ channel: string; target: unknown; args: unknown[] }> = []
    const sink: EventSink = (channel, target, ...args) => {
      sent.push({ channel, target, args })
    }

    await handleDeepLink(
      'nexgilecode://workspace/ws-target/allSessions',
      windowManager,
      sink,
      (wcId) => wcId === 22 ? 'client-target' : undefined,
      'client-caller',
    )

    expect(sent.length).toBe(1)
    expect(sent[0]?.channel).toBe(RPC_CHANNELS.deeplink.NAVIGATE)
    expect(sent[0]?.target).toEqual({ to: 'client', clientId: 'client-target' })
  })

  it('uses preferred client only when no resolver is provided', async () => {
    const targetWindow = createMockWindow(31)

    const windowManager = {
      focusOrCreateWindow: () => targetWindow,
      getFocusedWindow: () => targetWindow,
      getLastActiveWindow: () => targetWindow,
      getLastActiveAppWindow: () => targetWindow,
      getWorkspaceForWindow: () => 'ws-target',
    } as unknown as WindowManager

    const sent: Array<{ channel: string; target: unknown; args: unknown[] }> = []
    const sink: EventSink = (channel, target, ...args) => {
      sent.push({ channel, target, args })
    }

    await handleDeepLink(
      'nexgilecode://workspace/ws-target/allSessions',
      windowManager,
      sink,
      undefined,
      'client-caller',
    )

    expect(sent.length).toBe(1)
    expect(sent[0]?.target).toEqual({ to: 'client', clientId: 'client-caller' })
  })

  it('falls back to workspace routing when resolver exists but target client is unresolved', async () => {
    const targetWindow = createMockWindow(44)

    const windowManager = {
      focusOrCreateWindow: () => targetWindow,
      getFocusedWindow: () => targetWindow,
      getLastActiveWindow: () => targetWindow,
      getLastActiveAppWindow: () => targetWindow,
      getWorkspaceForWindow: () => 'ws-target',
    } as unknown as WindowManager

    const sent: Array<{ channel: string; target: unknown; args: unknown[] }> = []
    const sink: EventSink = (channel, target, ...args) => {
      sent.push({ channel, target, args })
    }

    await handleDeepLink(
      'nexgilecode://workspace/ws-target/allSessions',
      windowManager,
      sink,
      () => undefined,
      'client-caller',
    )

    expect(sent.length).toBe(1)
    expect(sent[0]?.target).toEqual({ to: 'workspace', workspaceId: 'ws-target' })
  })
})

describe('handleDeepLink before the window listens (cold launch)', () => {
  function setup(webContentsId: number) {
    const targetWindow = createMockWindow(webContentsId, { listening: false })
    const windowManager = {
      focusOrCreateWindow: () => targetWindow,
      getFocusedWindow: () => targetWindow,
      getLastActiveWindow: () => targetWindow,
      getLastActiveAppWindow: () => targetWindow,
      getWorkspaceForWindow: () => 'ws-target',
    } as unknown as WindowManager
    const sent: unknown[][] = []
    const sink: EventSink = (channel, target, ...args) => { sent.push([channel, target, ...args]) }
    return { targetWindow, windowManager, sent, sink }
  }

  it('keeps the link until the renderer listens, then hands it over once', async () => {
    const { targetWindow, windowManager, sent, sink } = setup(51)
    await handleDeepLink('nexgilecode://mcp/install?name=docs&config=e30', windowManager, sink, () => 'client-51')
    expect(sent).toEqual([])

    const waiting = rendererListensForDeepLinks(targetWindow.webContents)
    expect(waiting).toHaveLength(1)
    expect(waiting[0]?.action).toBe('install-mcp')
    expect(waiting[0]?.actionParams).toMatchObject({ name: 'docs' })
    expect(rendererListensForDeepLinks(targetWindow.webContents)).toEqual([])

    // Listening now: the next link is sent right away
    await handleDeepLink('nexgilecode://allSessions', windowManager, sink, () => 'client-51')
    expect(sent).toHaveLength(1)
  })

  it('waits again after the window reloads', async () => {
    const { targetWindow, windowManager, sent, sink } = setup(52)
    rendererListensForDeepLinks(targetWindow.webContents)
    targetWindow.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    await handleDeepLink('nexgilecode://allSessions', windowManager, sink, () => 'client-52')
    expect(sent).toEqual([])
    expect(rendererListensForDeepLinks(targetWindow.webContents)).toHaveLength(1)
  })

  it('ignores in-page navigations', async () => {
    const { targetWindow, windowManager, sent, sink } = setup(53)
    rendererListensForDeepLinks(targetWindow.webContents)
    targetWindow.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    await handleDeepLink('nexgilecode://allSessions', windowManager, sink, () => 'client-53')
    expect(sent).toHaveLength(1)
  })
})

describe('ART-41: a shared artifact file the system opened the app with', () => {
  it('goes to the focused window as the open-shared-artifact action, with its path', () => {
    const window = createMockWindow(41)
    const windowManager = {
      getFocusedWindow: () => window,
      getLastActiveWindow: () => window,
      getLastActiveAppWindow: () => window,
    } as unknown as WindowManager
    const sent: Array<{ channel: string; target: unknown; args: unknown[] }> = []
    const sink: EventSink = (channel, target, ...args) => { sent.push({ channel, target, args }) }
    expect(openSharedArtifactFile('/home/asha/Launch plan.nexgile-artifact', windowManager, sink, () => 'client-41')).toBe(true)
    expect(sent).toEqual([{
      channel: RPC_CHANNELS.deeplink.NAVIGATE,
      target: { to: 'client', clientId: 'client-41' },
      args: [{ action: OPEN_SHARED_ARTIFACT_ACTION, actionParams: { path: '/home/asha/Launch plan.nexgile-artifact' } }],
    }])
  })

  it('waits when there is no window', () => {
    const windowManager = { getFocusedWindow: () => null, getLastActiveWindow: () => null, getLastActiveAppWindow: () => null } as unknown as WindowManager
    expect(openSharedArtifactFile('/tmp/a.nexgile-artifact', windowManager)).toBe(false)
  })

  it('a link naming the action is refused, so a web page cannot make the app open a file', async () => {
    expect(parseDeepLink('nexgilecode://action/open-shared-artifact?path=/tmp/a.nexgile-artifact')).toBeNull()
    expect(parseDeepLink('nexgilecode://workspace/ws1/action/open-shared-artifact?path=/tmp/a.nexgile-artifact')).toBeNull()
    expect(parseDeepLink('nexgilecode://action/new-chat')).not.toBeNull()
  })

  it('knows a shared artifact file on the command line', () => {
    expect(isSharedArtifactPath('C:\\Users\\asha\\Launch plan.nexgile-artifact')).toBe(true)
    expect(isSharedArtifactPath('/home/asha/plan.NEXGILE-ARTIFACT')).toBe(true)
    expect(isSharedArtifactPath('nexgilecode://x.nexgile-artifact')).toBe(false)
    expect(isSharedArtifactPath('--inspect')).toBe(false)
  })
})
