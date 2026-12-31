/**
 * The service worker, `/service-worker.js` (EVR-1): it joins the browser's events to `worker.ts`. It is only there for messages and for
 * the page without a connection. The build makes one script of it (build/service-worker.ts).
 *
 * A new version takes over at once (`skipWaiting`, `claim`): it holds nothing that an older page needs, so no page waits for another
 * tab to close, and nobody is stuck on an old one.
 */
import { deviceIs, mustShowEach } from './device'
import { renewSubscription, type RenewBrowser } from './renew'
import { readWorkerLanguage } from './worker-language'
import { createPushWorker, type NoteOptions, type PageAsks, type ShownNote, type WorkerWindow, type WorkerWords } from './worker'

/** Put in by the build: the words in every language of the app (build/service-worker.ts). */
declare const __PUSH_WORKER_WORDS__: readonly WorkerWords[]

// TypeScript has the names of a worker and of a page only in two libraries that exclude each other: this is what is used here.
interface ExtendableEvent extends Event {
  waitUntil(work: Promise<unknown>): void
}
interface WindowClient {
  url: string
  visibilityState: string
  focused: boolean
  focus(): Promise<unknown>
  postMessage(message: unknown, transfer: Transferable[]): void
}
interface WorkerScope {
  registration: ServiceWorkerRegistration
  clients: { matchAll(options: { type: 'window'; includeUncontrolled: true }): Promise<WindowClient[]>; claim(): Promise<void>; openWindow(url: string): Promise<unknown> }
  skipWaiting(): Promise<void>
  addEventListener(type: 'install' | 'activate' | 'pushsubscriptionchange', listener: (event: ExtendableEvent) => void): void
  addEventListener(type: 'push', listener: (event: ExtendableEvent & { data: { text(): string } | null }) => void): void
  addEventListener(type: 'notificationclick', listener: (event: ExtendableEvent & { notification: Notification; action: string }) => void): void
  addEventListener(type: 'fetch', listener: (event: ExtendableEvent & { request: Request; respondWith(answer: Promise<Response>): void }) => void): void
}
const worker = globalThis as unknown as WorkerScope

async function words(): Promise<WorkerWords> {
  const language = await readWorkerLanguage()
  return __PUSH_WORKER_WORDS__.find((w) => w.lang === language) ?? __PUSH_WORKER_WORDS__[0]!
}

function windowOf(client: WindowClient): WorkerWindow {
  return {
    url: client.url,
    visible: client.visibilityState === 'visible',
    focused: client.focused,
    focus: () => client.focus(),
    ask: (message: PageAsks, ms: number) =>
      new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel()
        const late = setTimeout(() => resolve(null), ms)
        port1.onmessage = (event) => {
          clearTimeout(late)
          resolve(event.data)
        }
        client.postMessage(message, [port2])
      }),
  }
}

const notes = async (tag?: string) => (await worker.registration.getNotifications(tag === undefined ? undefined : { tag })) as unknown as ShownNote[]

const push = createPushWorker({
  origin: location.origin,
  now: () => Date.now(),
  ask: (path, init) => fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init }),
  show: (title: string, options: NoteOptions) => worker.registration.showNotification(title, options as NotificationOptions),
  shown: notes,
  windows: async () => (await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })).map(windowOf),
  openWindow: (url) => worker.clients.openWindow(url),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxActions: (globalThis as { Notification?: { maxActions?: number } }).Notification?.maxActions ?? 0,
  mustShowEach: mustShowEach(navigator),
  words,
})

worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()))
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()))
worker.addEventListener('push', (event) => event.waitUntil(push.push(event.data?.text() ?? null)))
worker.addEventListener('notificationclick', (event) => event.waitUntil(push.press(event.notification as unknown as ShownNote, event.action)))
// Without navigation preload: a browser sends the preload for every address, and once more itself where the worker does not answer. The way back
// from a sign-in (`/api/v1/auth/callback`) has a code that counts once, so the second request would refuse it
worker.addEventListener('fetch', (event) => {
  if (push.answersFor(event.request)) event.respondWith(push.page(() => fetch(event.request)))
})
// The browser gave this browser another address (Firefox does it after a long time): the server has to know it, or messages stop without a word
worker.addEventListener('pushsubscriptionchange', (event) => {
  const browser: RenewBrowser = {
    ask: (path, init) => fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init }),
    pushManager: worker.registration.pushManager,
    device: deviceIs(navigator),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
  event.waitUntil(renewSubscription(browser).catch(() => undefined))
})
