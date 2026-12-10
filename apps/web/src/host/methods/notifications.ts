/**
 * Notifications in a browser (WEB-02 step 7), with the browser's Notification API:
 *
 * - `showNotification` shows one only when the browser grants it, the switches allow it (the
 *   master switch, and the type when the call names one, as the desktop's main process checks)
 *   and the tab is hidden; `tag` is the session, so a second one for it replaces the first. A click
 *   focuses the tab and tells the `onNotificationNavigate` listeners `{ workspaceId, sessionId }`.
 * - The switches are kept per browser (`nexgile.web.notifications.v1`, defaults as the desktop's:
 *   everything on). Turning the master switch on asks the browser for permission from that click;
 *   the app never asks on page load (Firefox 72 and later accept the request only from a gesture).
 * - Where the browser has no `Notification`, or its constructor throws (Chrome on Android, Safari
 *   on iOS outside a home-screen app), nothing is shown and nothing throws: `state()` answers
 *   `unsupported` and Settings > App says so under the switch, as it says `denied` (blocked).
 *
 * Notifications while no tab is open (the inbox, e-mail) are WEB-15's; its alerts read the same
 * switch and permission (`notifications/runtime.ts`).
 */
import { NOTIFICATION_KINDS, isNotificationKind, resolveNotificationTypeSettings, type NotificationKind, type NotificationTypeSettings } from '@nexgile/shared/config/notification-types'
import { readStored, writeStored } from './stored-preference'
import type { HostLog, WebHostMethodContext, WebHostMethods, WebPage } from './types'

export const NOTIFICATIONS_KEY = 'nexgile.web.notifications.v1' // gitleaks:allow: a storage key name, not a secret (OPS-05)

/** What Settings > App shows under the switch (FND-03's `notificationState`). */
export type WebNotificationState = 'granted' | 'denied' | 'default' | 'unsupported'

interface StoredNotifications {
  enabled: boolean
  types: NotificationTypeSettings
}

type NavigateListener = (data: { workspaceId: string; sessionId: string; projectSlug?: string }) => void

function readSettings(page: Pick<WebPage, 'storage'>): StoredNotifications {
  const stored = readStored(page, NOTIFICATIONS_KEY)
  const source = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
  return { enabled: source.enabled !== false, types: resolveNotificationTypeSettings(source.types) }
}

export interface WebNotifications {
  methods: WebHostMethods
  /** The browser's permission, or `unsupported` (no API, or its constructor threw in this page) */
  state(): WebNotificationState
}

/** The parts of the page the notifications use (WEB-15's inbox reads the same switch without the whole host). */
export type NotificationsPage = Pick<WebPage, 'storage' | 'notificationApi' | 'isHidden' | 'focus'>

export function createWebNotifications(page: NotificationsPage, log: HostLog): WebNotifications {
  const listeners = new Set<NavigateListener>()
  let constructorFailed = false
  // The switches for this page when the browser refuses storage
  let pageSettings: StoredNotifications | null = null

  const settings = () => pageSettings ?? readSettings(page)
  const save = (next: StoredNotifications) => {
    pageSettings = writeStored(page, NOTIFICATIONS_KEY, next) ? null : next
  }
  const api = () => {
    try {
      return page.notificationApi()
    } catch {
      return undefined
    }
  }
  const state = (): WebNotificationState => {
    const notification = api()
    if (!notification || constructorFailed || typeof notification.requestPermission !== 'function') return 'unsupported'
    const permission = notification.permission
    return permission === 'granted' || permission === 'denied' ? permission : 'default'
  }

  const methods: WebHostMethods = (_context: WebHostMethodContext) => ({
    showNotification: async (title: string, body: string, workspaceId: string, sessionId: string, kind?: NotificationKind) => {
      const current = settings()
      if (!current.enabled) return
      if (kind !== undefined && isNotificationKind(kind) && !current.types[kind]) return
      const Notification = api()
      if (!Notification || constructorFailed || Notification.permission !== 'granted' || !page.isHidden()) return
      try {
        const shown = new Notification(title, { body, tag: sessionId })
        shown.onclick = () => {
          page.focus()
          shown.close()
          for (const listener of listeners) listener({ workspaceId, sessionId })
        }
      } catch (error) {
        constructorFailed = true
        log('[web-host] This browser does not show notifications for the page', error)
      }
    },
    getNotificationsEnabled: async () => settings().enabled,
    setNotificationsEnabled: async (enabled: boolean) => {
      // Ask from the person's click, before anything else is awaited
      const Notification = enabled ? api() : undefined
      const asked = Notification && Notification.permission === 'default' && typeof Notification.requestPermission === 'function'
        ? Notification.requestPermission().catch(() => 'default' as NotificationPermission)
        : undefined
      save({ ...settings(), enabled: Boolean(enabled) })
      if (asked) await asked
    },
    getNotificationTypes: async () => ({ ...settings().types }),
    setNotificationTypeEnabled: async (kind: NotificationKind, enabled: boolean) => {
      if (!NOTIFICATION_KINDS.includes(kind)) throw new Error(`Unknown notification type: ${kind}`)
      const current = settings()
      save({ ...current, types: { ...current.types, [kind]: Boolean(enabled) } })
    },
    onNotificationNavigate: callback => {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
  })

  return { methods, state }
}
