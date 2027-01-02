/**
 * Alerting the person of a new notification (WEB-15 step 5).
 *
 * - Only for a notification no tab of this browser saw before, never on a first load, and only in
 *   the tab that holds the stream (the leader): three open tabs give one alert.
 * - Tab visible: a toast with the title, the subject and "View".
 * - Tab hidden, WEB-02's switch on and permission granted: one browser notification
 *   (`tag: 'nexgile-notification-<id>'`) whose body is the subject only. A click focuses the tab,
 *   marks the item read and opens its page. Of many at once, one tells of all (`DesktopPile`).
 * - PLT-12's batched types (a thread finished or finished a turn, a member joined) are not urgent:
 *   a toast only, never a browser notification.
 * - What a workspace's project says while that project is on the screen in front of the person alerts nobody, as on the
 *   desktop: the item is marked read instead. The same for a feedback theme that is live or came back, while its page is on
 *   the screen: the page says it at that moment, with what to do. And for an answer in a comment thread that the person has open.
 * - While the person has paused them in this browser (`paused.ts`) nothing pops up, and the item stays unread in the inbox.
 * - Where a message of the platform tells the person on this very browser (EVR-1, `push/runtime.ts`), a hidden tab shows nothing: it
 *   would be the same thing twice.
 * - The inbox never asks for permission; the Notifications tab's button does, from the click.
 *
 * Breadcrumb `notifications_alert_shown` with the kind and type only, never a title.
 */
import type { CenterEvent } from './stream'
import type { InboxItem } from './inbox-store'

/** PLT-12's batched types: a toast, never a browser notification. */
export const TOAST_ONLY_TYPES: ReadonlySet<string> = new Set(['thread.finished', 'thread.turn_finished', 'member.joined'])

export interface Alert {
  item: InboxItem
  title: string
  subject: string | null
  link: string | null
}

export interface AlertDeps {
  isLeader(): boolean
  /** The person paused the notifications in this browser. */
  isPaused(): boolean
  isVisible(): boolean
  /** WEB-02's switch is on and the browser granted permission. */
  browserNotificationsAllowed(): boolean
  /** A message of the platform for phones and computers tells of it in this browser (EVR-1). */
  toldByPush?(item: InboxItem): boolean
  /** Whether the type shows in the app (not email only). */
  shownInApp(type: string): boolean
  describe(item: InboxItem): Omit<Alert, 'item'>
  toast(alert: Alert): void
  /** Whether what the item says is what this tab shows, with the window in front. */
  isOnScreen(item: InboxItem, link: string | null): boolean
  markRead(item: InboxItem): void
  /** Shows a browser notification; false when the browser refused it. */
  browserNotification(alert: Alert): boolean
  breadcrumb?(message: string, data: Record<string, string | number>): void
}

export type AlertKind = 'toast' | 'browser' | null

/** A space of the person: what its address and its name are. */
interface AlertSpace {
  slug: string
  name: string
}

/**
 * What an alert is about, with the name of its space when that is not the one in front of the person: a project's name alone
 * ("POL") could be in any of them. `space` is null for one that the person is not in any more; `current` is the space of the
 * session, for a page whose address names none.
 */
export function alertSubject(words: string, space: AlertSpace | null, pathname: string, current: string | null): string | null {
  const inFront = /^\/o\/([^/]+)/.exec(pathname)?.[1] ?? current
  return [words, space && space.slug !== inFront && space.name].filter(Boolean).join(' · ') || null
}

/** Whether `link` leads to the project that `location` shows: the same workspace and the same `?route=`. */
export function showsProjectOf(link: string | null, location: { pathname: string; search: string }): boolean {
  if (!link) return false
  const [path, query] = link.split('?', 2)
  const route = new URLSearchParams(query).get('route')
  return !!route && path === location.pathname && new URLSearchParams(location.search).get('route') === route
}

/** Types whose whole news is on the page that their link opens, at its top and without a press: that page is all the alert needed. */
const SAID_BY_ITS_PAGE: ReadonlySet<string> = new Set(['specs.theme_live.ready', 'specs.theme_live.back'])

/** Whether what an item of `type` says is already what `location` shows. */
export function isSaidOn(type: string, link: string | null, location: { pathname: string; search: string }): boolean {
  if (type.startsWith('thread.')) return showsProjectOf(link, location)
  return SAID_BY_ITS_PAGE.has(type) && !!link && link.split(/[?#]/, 1)[0] === location.pathname
}

/** What alerts an event: nothing, a toast or a browser notification. */
export function alertKindFor(event: CenterEvent, deps: Pick<AlertDeps, 'isLeader' | 'isVisible' | 'browserNotificationsAllowed' | 'shownInApp' | 'toldByPush'>): AlertKind {
  if (event.kind !== 'notification' || !event.fresh || !deps.isLeader()) return null
  if (event.item.readAt !== null || !deps.shownInApp(event.item.type)) return null
  if (deps.isVisible()) return 'toast'
  if (deps.toldByPush?.(event.item)) return null
  if (!TOAST_ONLY_TYPES.has(event.item.type) && deps.browserNotificationsAllowed()) return 'browser'
  return 'toast'
}

/** Alerts the person of `event` when it calls for it; returns what was shown. */
export function alertOf(event: CenterEvent, deps: AlertDeps): AlertKind {
  if (event.kind === 'notification' && event.fresh && event.item.readAt === null && deps.isOnScreen(event.item, deps.describe(event.item).link)) {
    deps.markRead(event.item)
    return null
  }
  if (deps.isPaused()) return null
  const kind = alertKindFor(event, deps)
  if (kind === null || event.kind !== 'notification') return null
  const alert: Alert = { item: event.item, ...deps.describe(event.item) }
  if (kind === 'browser' && deps.browserNotification(alert)) {
    deps.breadcrumb?.('notifications_alert_shown', { kind: 'browser', type: event.item.type })
    return 'browser'
  }
  deps.toast(alert)
  deps.breadcrumb?.('notifications_alert_shown', { kind: 'toast', type: event.item.type })
  return 'toast'
}

/** The browser's `Notification` as the alert uses it. */
export interface NotificationConstructor {
  new (title: string, options: { body: string; tag: string }): { onclick: ((this: unknown, ev: unknown) => unknown) | null; close(): void }
  readonly permission: string
}

/** `new Notification(title, { body: subject, tag })`; a click calls `onClick`. False when the browser refused it. */
export function showBrowserNotification(api: NotificationConstructor | undefined, alert: Alert, onClick: () => void): boolean {
  return showOnDesktop(api, { title: alert.title, body: alert.subject ?? '', tag: `nexgile-notification-${alert.item.id}` }, onClick)
}

/** One with the same `tag` takes the place of the one before. */
export function showOnDesktop(api: NotificationConstructor | undefined, { title, ...options }: { title: string; body: string; tag: string }, onClick: () => void): boolean {
  if (!api || api.permission !== 'granted') return false
  try {
    const shown = new api(title, options)
    shown.onclick = () => {
      shown.close()
      onClick()
    }
    return true
  } catch {
    return false
  }
}
