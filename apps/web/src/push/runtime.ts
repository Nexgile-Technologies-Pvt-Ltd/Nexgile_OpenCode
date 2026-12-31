/**
 * The messages of this browser, joined to the app (EVR-1): the one `PushStore` of the page, on the browser's own objects, what an open
 * page answers to the service worker (`PageAsks`), and what goes off the screen because it was read here. Loaded with the notifications
 * once somebody is signed in, never at the start of the page.
 */
import { quietUntil } from '@nexgile/platform-client'
import { browserTimeZone } from '../format'
import { readStored, writeStored } from '../host/methods/stored-preference'
import { notificationTypeInfo } from '../notifications/catalogue'
import type { InboxItem } from '../notifications/inbox-store'
import { onPauseChange, pausedUntil } from '../notifications/paused'
import type { CenterEvent, NotificationCenter } from '../notifications/stream'
import { switchValue } from '../account/preferences'
import { typedNow } from '../shell/kept-typing'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore } from '../shell/session'
import { deviceIs } from './device'
import { sayFailed } from './failed'
import { isApp } from './install'
import { PushStore, type Kept, type PushBrowser, type RegistrationLike } from './store'
import { noteData, type PageAsks } from './worker'

export const SERVICE_WORKER = '/service-worker.js'
/** Who allowed messages in this browser: a choice of the browser, which stays over a sign-out as the switch for browser notifications does. */
export const PUSH_KEPT_KEY = 'nexgile.web.push.v1' // gitleaks:allow: a storage key name, not a secret (OPS-05)
/** A browser that does not start a worker in this time will not. */
const READY_MS = 15_000

const page = {
  storage: () => {
    try {
      // eslint-disable-next-line craft-agent/no-localstorage -- a choice of this browser, as the switch for browser notifications is
      return window.localStorage
    } catch {
      return null
    }
  },
}

const container = (): ServiceWorkerContainer | null => (typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator ? navigator.serviceWorker : null)

export async function currentWorker(): Promise<RegistrationLike | undefined> {
  const found = await container()?.getRegistration('/')
  // only our own: another page of this address does not register one, and an extension cannot
  return found && [found.active, found.waiting, found.installing].some((w) => w && new URL(w.scriptURL).pathname === SERVICE_WORKER) ? (found as unknown as RegistrationLike) : undefined
}

const pageBrowser: PushBrowser = {
  workers: container() && {
    current: currentWorker,
    register: async () => {
      const at = container()!
      await at.register(SERVICE_WORKER, { scope: '/', updateViaCache: 'none' })
      return (await Promise.race([at.ready, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the service worker did not start')), READY_MS))])) as unknown as RegistrationLike
    },
  },
  hasPush: typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window,
  device: deviceIs(navigator),
  isInstalled: isApp,
  permission: () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission),
  askPermission: () => Notification.requestPermission(),
  timeZone: () => browserTimeZone() ?? 'UTC',
  readKept: () => {
    const kept = readStored(page, PUSH_KEPT_KEY) as Partial<Kept> | null | undefined
    return typeof kept?.user === 'string' && typeof kept.mark === 'string' ? { user: kept.user, mark: kept.mark } : null
  },
  writeKept: (kept) => void writeStored(page, PUSH_KEPT_KEY, kept),
  markOf: async (endpoint) => {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)))
    return Array.from(hash.slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('')
  },
  pausedUntil: (user) => pausedUntil(user),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export const pushStore = new PushStore({ client: platform, browser: pageBrowser, failed: sayFailed })

/** Whether a message of the platform tells the person of this one on this very browser: the page then shows none of its own (`alerts.ts`). */
export function isToldByPush(item: Pick<InboxItem, 'orgId' | 'type'>): boolean {
  const { state } = pushStore.snapshot()
  const info = notificationTypeInfo(item.type)
  if (!info?.push || !pushStore.thisDevice() || !state?.orgs.some((o) => o.orgId === item.orgId)) return false
  return switchValue(pushStore.rowsNow(), item.orgId, info, 'push').enabled
}

/** The person wants it quiet now. */
export function isQuietNow(now = Date.now()): boolean {
  const settings = pushStore.snapshot().state?.settings
  return !!settings && quietUntil(settings, now) !== null
}

type Center = Pick<NotificationCenter, 'subscribe' | 'isLeader' | 'hasSeen'>

/** What this page answers the service worker, or undefined for a message that is none of its questions. */
export function answerWorker(asked: unknown, center: Center): boolean | undefined {
  const m = asked as Partial<PageAsks> | null
  if (m?.type === 'nexgile:push-told') {
    const { user, notes } = m as Extract<PageAsks, { type: 'nexgile:push-told' }>
    const isFront = document.visibilityState === 'visible' && document.hasFocus()
    // only the tab that holds the stream shows what comes in, and one that is paused shows nothing
    return isFront && center.isLeader() && sessionStore.snapshot().session?.user.id === user && pausedUntil(user) === null && notes.some((id) => center.hasSeen(id))
  }
  if (m?.type === 'nexgile:push-open') {
    const { path } = m as Extract<PageAsks, { type: 'nexgile:push-open' }>
    // somebody writes here: the page opens beside it
    if (sessionStore.snapshot().state !== 'signed-in' || typedNow().length > 0) return false
    navigateShell(path, { byLink: true })
    return true
  }
  return undefined
}

/** Takes the messages off this screen that are about what was read or archived in the app. */
async function closeRead(event: CenterEvent): Promise<void> {
  const isRead = event.kind === 'archived' ? (id: string) => id === event.id : event.kind === 'read' ? (id: string) => (event.ids === 'all' ? event.orgId === null : event.ids.includes(id)) : null
  if (!isRead) return
  for (const note of (await (await currentWorker())?.getNotifications?.()) ?? []) {
    const notes = noteData(note.data)?.notes ?? []
    if (notes.length > 0 && notes.every(isRead)) note.close()
  }
}

/** Starts it for the person who is signed in; returns the end of it. */
export function startPush(user: string, center: Center): () => void {
  pushStore.signedInAs(user)
  const workers = container()
  const onMessage = (event: MessageEvent) => {
    const answer = answerWorker(event.data, center)
    if (answer !== undefined) event.ports[0]?.postMessage(answer)
  }
  workers?.addEventListener('message', onMessage)
  workers?.startMessages()
  const offCenter = center.subscribe((event) => void closeRead(event).catch(() => undefined))
  const offPause = onPauseChange(() => void pushStore.pauseChanged())
  // after what the person opened: nothing of it is needed for the page
  const whenIdle = typeof requestIdleCallback === 'function' ? requestIdleCallback(() => void pushStore.start(user), { timeout: 5_000 }) : setTimeout(() => void pushStore.start(user), 1_000)
  return () => {
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(whenIdle as number)
    else clearTimeout(whenIdle)
    workers?.removeEventListener('message', onMessage)
    offCenter()
    offPause()
    pushStore.stop()
  }
}
