import { beforeEach, describe, expect, it, mock } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'

let clickHandler: (() => void) | null = null

mock.module('electron', () => {
  class MockNotification {
    constructor(_opts: unknown) {}

    static isSupported(): boolean {
      return true
    }

    private clickListeners: Array<() => void> = []

    // Like Electron's EventEmitter: every 'click' listener runs (the app adds its own to
    // forget the notification, besides the one that routes the click)
    on(event: string, cb: () => void): void {
      if (event === 'click') {
        this.clickListeners.push(cb)
        const listeners = this.clickListeners
        clickHandler = () => { for (const listener of listeners) listener() }
      }
    }

    close(): void {}

    show(): void {}
  }

  return {
    Notification: MockNotification,
    app: {
      dock: { setIcon: () => {} },
      setBadgeCount: () => {},
    },
    BrowserWindow: {
      getAllWindows: () => [],
    },
    nativeImage: {
      createFromPath: () => ({}),
      createFromDataURL: () => ({}),
    },
  }
})

describe('notification click routing', () => {
  beforeEach(() => {
    clickHandler = null
  })

  it('routes notification navigation to resolved client target when resolver is provided', async () => {
    const notifications = await import('../notifications')

    const mockWindow = {
      isDestroyed: () => false,
      isMinimized: () => false,
      restore: () => {},
      focus: () => {},
      webContents: {
        id: 101,
        isDestroyed: () => false,
      },
    }

    notifications.initNotificationService({
      getWindowByWorkspace: () => mockWindow,
      createWindow: () => mockWindow,
    } as any)

    const pushed: Array<{ channel: string; target: unknown; args: unknown[] }> = []
    notifications.setNotificationEventSink(((channel: string, target: unknown, ...args: unknown[]) => {
      pushed.push({ channel, target, args })
    }) as any, (wcId) => wcId === 101 ? 'client-101' : undefined)

    notifications.showNotification('Title', 'Body', 'ws-1', 'sess-1')
    expect(clickHandler).toBeTruthy()
    clickHandler?.()

    expect(pushed.length).toBe(1)
    expect(pushed[0]?.channel).toBe(RPC_CHANNELS.notification.NAVIGATE)
    expect(pushed[0]?.target).toEqual({ to: 'client', clientId: 'client-101' })
    expect(pushed[0]?.args[0]).toEqual({ workspaceId: 'ws-1', sessionId: 'sess-1' })
  })

  it('falls back to workspace-targeted navigation when resolver is not provided', async () => {
    const notifications = await import('../notifications')

    const mockWindow = {
      isDestroyed: () => false,
      isMinimized: () => false,
      restore: () => {},
      focus: () => {},
      webContents: {
        id: 202,
        isDestroyed: () => false,
      },
    }

    notifications.initNotificationService({
      getWindowByWorkspace: () => mockWindow,
      createWindow: () => mockWindow,
    } as any)

    const pushed: Array<{ channel: string; target: unknown; args: unknown[] }> = []
    notifications.setNotificationEventSink(((channel: string, target: unknown, ...args: unknown[]) => {
      pushed.push({ channel, target, args })
    }) as any)

    notifications.showNotification('Title', 'Body', 'ws-2', 'sess-2')
    expect(clickHandler).toBeTruthy()
    clickHandler?.()

    expect(pushed.length).toBe(1)
    expect(pushed[0]?.target).toEqual({ to: 'workspace', workspaceId: 'ws-2' })
    expect(pushed[0]?.args[0]).toEqual({ workspaceId: 'ws-2', sessionId: 'sess-2' })
  })

  it('opens a window on the chat when none shows its workspace, and on the page of a project', async () => {
    const notifications = await import('../notifications')
    const shown: string[][] = []
    notifications.initNotificationService({
      getWindowByWorkspace: () => null,
      showRouteInWorkspace: (...args: string[]) => { shown.push(args) },
    } as any)
    const pushed: unknown[] = []
    notifications.setNotificationEventSink(((...args: unknown[]) => { pushed.push(args) }) as any)

    notifications.showNotification('Title', 'Body', 'ws-3', 'sess-3')
    clickHandler?.()
    notifications.showProjectNotification('Title', 'Body', 'ws-3', 'sky')
    clickHandler?.()

    notifications.showTaskNotification({ workspaceId: 'ws-3', taskId: 'k3xw9a', taskName: 'Sort alarms', kind: 'skipped', why: 'skipped', by: 'hour', count: 47 })
    clickHandler?.()

    expect(shown).toEqual([['ws-3', 'allSessions/session/sess-3'], ['ws-3', 'projects/project/sky'], ['ws-3', 'automations/scheduled/automation/k3xw9a']])
    // The new window does not listen yet: an event sent now would be lost
    expect(pushed).toEqual([])
  })
})
