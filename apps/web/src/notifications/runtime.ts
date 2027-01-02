/**
 * The tab's notifications (WEB-15): the one notification center (`stream.ts`) and the inbox stores
 * of this tab, on the shell's platform client, with the alerts of step 5. The shell starts it once
 * someone is signed in and stops it when the session ends (`NotificationsRuntime` in `ShellApp`).
 *
 * The toast library loads on first use, so the shell's first load carries none of it; on a
 * workspace page the shared app's own `Toaster` shows the toasts, elsewhere the shell's
 * (`ShellToaster`).
 */
import { i18n } from '@nexgile/shared/i18n'
import { onComesBack } from '@nexgile/spec-editor/collab/comes-back'
import { createWebNotifications, NOTIFICATIONS_KEY, type NotificationsPage } from '../host/methods/notifications'
import { readStored } from '../host/methods/stored-preference'
import type { NotificationApi, WebHostMethodContext } from '../host/methods/types'
import { guestOrgs } from '../guest/orgs'
import { guestItemLink } from '../guest/notification-link'
import { webCrashReporter, webLogger } from '../host/shell-host'
import { serverNow } from '../server-clock'
import { lastWords, wasMaybeDone } from '../shell/errors'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore } from '../shell/session'
import { wordingOfSpace } from '../shell/space-wording'
import { spaceName } from '../shell/spaces'
import { alertOf, alertSubject, isSaidOn, showBrowserNotification, showOnDesktop, TOAST_ONLY_TYPES, type Alert, type NotificationConstructor } from './alerts'
import { isEmailOnly, lineWords, linesOf, notificationTypeInfo, titleKeyOf } from './catalogue'
import { INBOX_OF_ALL } from './format'
import { InboxStores, type InboxFailure, type InboxItem, type InboxScope, type InboxStore } from './inbox-store'
import { linkFor } from './links'
import { ALL_TOGETHER, DesktopPile, NoticePile, ReadTogether } from './many-at-once'
import { NewOrgs } from './new-org'
import { pausedUntil } from './paused'
import { isThreadInView } from '../specs/comments/read-event'
// SPC-16: the `specs.` links register here too, so the inbox and alerts have them before the Specs area ever loaded
import '../specs/notification-links'
// #1580: and those of Studio
import '../studio/notification-links'
import { isQuietNow, isToldByPush, startPush } from '../push/runtime'
import { NOTIFICATIONS_CHANNEL, NotificationCenter, type CenterEvent, type ChannelLike, type LockManagerLike } from './stream'

const notificationsPage: NotificationsPage = {
  storage: () => {
    try {
      // eslint-disable-next-line craft-agent/no-localstorage -- WEB-02's per-browser notification switch lives here; the web app has no preferences file
      return window.localStorage
    } catch {
      return null
    }
  },
  notificationApi: () => (typeof Notification === 'undefined' ? undefined : (Notification as unknown as NotificationApi)),
  isHidden: () => document.visibilityState === 'hidden',
  focus: () => window.focus(),
}

/** WEB-02's browser notification switch and permission, shared with Settings > App of the workspace page. */
export const browserNotifications = createWebNotifications(notificationsPage, (message, detail) => webLogger.warn(message, detail))
// The switch's methods use nothing of a runner connection
export const browserNotificationSwitch = browserNotifications.methods({} as WebHostMethodContext)

function locks(): LockManagerLike | null {
  const manager = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManagerLike }).locks : undefined
  return manager && typeof manager.request === 'function' ? manager : null
}

function openChannel(): ChannelLike | null {
  try {
    return typeof BroadcastChannel === 'function' ? new BroadcastChannel(NOTIFICATIONS_CHANNEL) : null
  } catch {
    return null
  }
}

function breadcrumb(message: string, data: Record<string, string | number>): void {
  try {
    webCrashReporter.addBreadcrumb({ category: 'notifications', message, data: { area: 'account', ...data } })
  } catch {
    // Breadcrumbs never break the page
  }
}

/** The tab's notification center. */
export const notificationCenter = new NotificationCenter({
  open: (lastEventId, signal, page) => platform.events('me.notifications.stream', { query: page === undefined ? {} : { page } }, { signal, ...(lastEventId ? { lastEventId } : {}) }),
  pollUnread: async () => (await platform.call('me.notifications.unreadCount', { query: {} })).count,
  locks: typeof window === 'undefined' ? null : locks(),
  channel: openChannel,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  isVisible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
  onVisibilityChange: listener => {
    if (typeof document === 'undefined') return () => {}
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
  onComesBack,
  breadcrumb,
})

/** sonner, loaded the first time a toast shows. */
function withToast(show: (toast: typeof import('sonner').toast) => void): void {
  void import('@/lib/host-toast').then(({ toast }) => show(toast)).catch(() => undefined)
}

/** An error toast with the words of an en.json key (the account tabs' failed saves). */
export function toastError(key: string): void {
  withToast(toast => toast.error(i18n.t(key)))
}

const FAILURE_KEYS: Record<InboxFailure, string> = {
  read: 'web.notifications.error.update',
  archive: 'web.notifications.error.update',
  loadMore: 'web.notifications.error.load',
}

/** The stores of this tab. */
export const inboxStores = new InboxStores(() => ({
  client: platform,
  center: notificationCenter,
  failed: (kind, error) => toastError(wasMaybeDone(error) ? lastWords(error).key : FAILURE_KEYS[kind]),
}))

export function inboxStore(scope: InboxScope): InboxStore {
  return inboxStores.get(scope)
}

/** The organisation (slug) of an item, if the person is still a member of it, or a guest of it (SGN-2.2). */
export function orgOfItem(item: Pick<InboxItem, 'orgId'>): { slug: string; name: string } | null {
  const membership = sessionStore.snapshot().session?.memberships.find(m => m.orgId === item.orgId)
  if (membership) return { slug: membership.slug, name: membership.name }
  const guest = guestOrgs.byId(item.orgId)
  return guest ? { slug: guest.slug, name: guest.name } : null
}

/** An item of an organisation the person is not a member of: it is a guest's (or of one they left). */
function isGuestItem(item: Pick<InboxItem, 'orgId'>): boolean {
  return !sessionStore.snapshot().session?.memberships.some(m => m.orgId === item.orgId)
}

/** The page of an item (null when it has none yet). */
export function itemLink(item: InboxItem): string | null {
  // the pages of an organisation are its members': a guest's item leads to their own, or to a project they have a role on
  const guest = isGuestItem(item) ? guestOrgs.byId(item.orgId) : undefined
  if (guest) return guestItemLink(item, guest, linkFor)
  return linkFor(item, orgOfItem(item))
}

async function readOnPlatform(ids: string[]): Promise<void> {
  await platform.call('me.notifications.read', { body: { ids } })
  notificationCenter.publish({ kind: 'read', ids, orgId: null, at: new Date(serverNow()).toISOString() })
}

/** Marks an item read through the store of its view and the other tabs (a click on an alert or a row). */
export async function markItemRead(item: InboxItem, store?: InboxStore): Promise<void> {
  if (item.readAt !== null) return
  if (store) return store.markRead([item.id])
  try {
    await readOnPlatform([item.id])
  } catch {
    withToast(toast => toast.error(i18n.t('web.notifications.error.update')))
  }
}

/** Opens an item: marks it read and goes to its page. */
export function openItem(item: InboxItem, store?: InboxStore): void {
  void markItemRead(item, store)
  const link = itemLink(item)
  if (link) navigateShell(link, { byLink: true })
}

export function describeItem(item: InboxItem): Omit<Alert, 'item'> {
  // whose organisation it is, for the link of the alert's click
  if (isGuestItem(item)) void guestOrgs.load()
  // Outside React, so outside `SpaceWording`: the item's own space decides the wording (ADR 0014)
  // An alert also comes up while others look at the screen: what somebody asked stands in the inbox only
  const { subject, detail } = linesOf({ ...item, comment: undefined }, lineWords((key, values) => i18n.t(key, values), i18n.language || 'en'))
  const words = [subject, detail && i18n.t(detail.key, detail.values)].filter(Boolean).join(' · ')
  const session = sessionStore.snapshot().session
  const own = session?.memberships.find(m => m.orgId === item.orgId)
  const space = own ? { slug: own.slug, name: spaceName(own, key => i18n.t(key)) } : orgOfItem(item)
  const current = session?.memberships.find(m => m.orgId === session.currentOrgId)?.slug ?? null
  return { title: i18n.t(titleKeyOf(item.type, item.payload), wordingOfSpace(session?.memberships, item.orgId)), subject: alertSubject(words, space, window.location.pathname, current), link: itemLink(item) }
}

/** About a comment thread that the person has open: they see the comment itself. */
const isInOpenThread = (item: InboxItem): boolean => item.type.startsWith('specs.comment.') && typeof item.payload.threadId === 'string' && isThreadInView(item.payload.threadId)

const readTogether = new ReadTogether(readOnPlatform)
const pile = new NoticePile({
  together: count => ({
    title: i18n.t('web.notifications.bell.announce', { count }),
    // the notice counts what came from every organisation
    action: { label: i18n.t('web.notifications.toast.view'), onClick: () => navigateShell(INBOX_OF_ALL, { byLink: true }) },
  }),
  setTimeout: (work, ms) => setTimeout(work, ms),
})

const desktopApi = () => notificationsPage.notificationApi() as unknown as NotificationConstructor | undefined
const desktop = new DesktopPile({
  together: count => {
    // signed out meanwhile, or back at the page, whose bell says it
    if (!alertsOff || document.visibilityState === 'visible') return
    showOnDesktop(desktopApi(), { title: i18n.t('web.notifications.bell.announce', { count }), body: '', tag: ALL_TOGETHER }, () => {
      window.focus()
      navigateShell(INBOX_OF_ALL, { byLink: true })
    })
  },
  setTimeout: (work, ms) => setTimeout(work, ms),
  now: () => performance.now(),
})

/** Alerts the person of what came in, if it calls for it. */
function alertEvent(event: CenterEvent): void {
  alertOf(event, {
    isLeader: () => notificationCenter.isLeader(),
    isPaused: () => pausedUntil(sessionStore.snapshot().session?.user.id) !== null,
    isVisible: () => document.visibilityState === 'visible',
    browserNotificationsAllowed: () => browserNotifications.state() === 'granted' && browserSwitchOn() && !isQuietNow(),
    toldByPush: isToldByPush,
    shownInApp: type => {
      const info = notificationTypeInfo(type)
      return !info || !isEmailOnly(info)
    },
    describe: describeItem,
    isOnScreen: (item, link) => document.visibilityState === 'visible' && document.hasFocus() && (isSaidOn(item.type, link, window.location) || isInOpenThread(item)),
    markRead: item => void readTogether.add(item.id),
    toast: alert =>
      withToast(toast =>
        pile.show(
          toast,
          alert.title,
          {
            id: `nexgile-notification-${alert.item.id}`,
            ...(alert.subject ? { description: alert.subject } : {}),
            ...(alert.link ? { action: { label: i18n.t('web.notifications.toast.view'), onClick: () => openItem(alert.item) } } : {}),
          },
          !TOAST_ONLY_TYPES.has(alert.item.type),
        ),
      ),
    browserNotification: alert =>
      desktop.show(() =>
        showBrowserNotification(desktopApi(), alert, () => {
          window.focus()
          openItem(alert.item)
        }),
      ),
    breadcrumb,
  })
}

const newOrgs = new NewOrgs({
  knows: orgId => orgOfItem({ orgId }) !== null,
  ask: () => Promise.all([sessionStore.refresh(), guestOrgs.refresh()]),
})

let alertsOff: (() => void) | null = null
let pushOff: (() => void) | null = null

/** Starts the stream and the alerts (signed in). */
export function startNotifications(): void {
  notificationCenter.start()
  if (alertsOff) return
  alertsOff = notificationCenter.subscribe(event => {
    // `OrgRoute` then closes the pages of an organisation that they do not belong to any more
    if (event.kind === 'me') void sessionStore.refresh()
    if (event.kind === 'unread') {
      pile.count(event.count)
      desktop.count(event.count)
    }
    newOrgs.whenKnown(event, () => {
      // signed out meanwhile
      if (alertsOff) alertEvent(event)
    })
  })
  const person = sessionStore.snapshot().session?.user.id
  if (person) pushOff = startPush(person, notificationCenter)
}

/** WEB-02's master switch (on unless the person turned it off in this browser). */
function browserSwitchOn(): boolean {
  const stored = readStored(notificationsPage, NOTIFICATIONS_KEY) as { enabled?: unknown } | undefined
  return !stored || typeof stored !== 'object' || stored.enabled !== false
}

/** Closes the stream and forgets this tab's inbox (the session ended). */
export function stopNotifications(): void {
  alertsOff?.()
  alertsOff = null
  pushOff?.()
  pushOff = null
  notificationCenter.stop()
  inboxStores.clear()
}
