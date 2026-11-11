import { beforeEach, describe, expect, it } from 'bun:test'
import { handleDeepLink, rendererListensForDeepLinks, resetDeepLinkDelivery } from '../deep-link'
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
