/**
 * Messages on phones and computers (EVR-1) in a browser without a push service: Playwright's Chromium cannot reach one, so
 *
 * - `PushManager.subscribe` answers what the made-up push service of the stack gives a browser (`infra/dev/fake-push-service.ts`), which
 *   takes the platform's messages as a real one does, and opens them with the browser's keys;
 * - `bring` hands what arrived there to the page's real service worker, through the DevTools protocol, as Chromium's own push service
 *   does (https://chromedevtools.github.io/devtools-protocol/tot/ServiceWorker/#method-deliverPushMessage), with any page open or none.
 *
 * Everything between is the real thing: the platform's key and encryption, the service worker, the browser's notifications. They need
 * the whole Chromium (`channel: 'chromium'`): its headless shell denies them.
 */
import { expect, type BrowserContext, type CDPSession, type Page, type Worker } from '@playwright/test'
import type { PushPayload } from '@nexgile/platform-client'
import { stack } from './stack.ts'

export const WHOLE_CHROMIUM = 'chromium'

async function command<T>(name: string, input: object): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${name}`, { method: 'POST', body: JSON.stringify(input) })
  if (!answer.ok) throw new Error(`the made-up push service answered ${answer.status} to ${name}: ${await answer.text()}`)
  return (await answer.json()) as T
}

export interface Shown {
  title: string
  body: string
  tag: string
  actions: string[]
  path: string | null
}

export interface PushedBrowser {
  /** The id of the subscription at the push service, once the page has one. */
  id(): string | null
  /** What the push service has for this browser, the oldest first. */
  messages(): Promise<PushPayload[]>
  /** Opens the tab that hands messages over. It takes the front, so this comes before `bringToFront` of the page that the person looks at. */
  ready(): Promise<void>
  /** Hands the messages over that this browser did not get yet, and says which they were. */
  bring(): Promise<PushPayload[]>
  /** What stands on the screen now, as the service worker sees it. */
  shown(): Promise<Shown[]>
  /** A press on the message with this title, or on one of its buttons (0 or 1). Resolves with the addresses that the worker opened. */
  press(title: string, button?: 0 | 1): Promise<string[]>
  worker(): Promise<Worker>
  off(refuses: { status: number; times?: number }): Promise<void>
}

/** Before the first page of `context` is opened. */
export async function pushBrowser(context: BrowserContext): Promise<PushedBrowser> {
  await context.grantPermissions(['notifications'], { origin: new URL(stack.web).origin })
  let id: string | null = null
  let brought = 0
  await context.exposeFunction('__pushSubscribe', async (key: string) => {
    const made = await command<{ id: string; subscription: { endpoint: string; keys: Record<string, string> } }>('pushbrowser', { key })
    id = made.id
    brought = 0
    return made.subscription
  })
  await context.addInitScript(() => {
    type Made = { endpoint: string; keys: Record<string, string> }
    const KEPT = 'e2e.push.subscription'
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
    const of = (made: Made & { key: number[] }) => ({
      endpoint: made.endpoint,
      options: { userVisibleOnly: true, applicationServerKey: new Uint8Array(made.key).buffer },
      toJSON: () => ({ endpoint: made.endpoint, keys: made.keys }),
      unsubscribe: async () => (localStorage.removeItem(KEPT), true),
    })
    if (typeof PushManager === 'undefined') return
    PushManager.prototype.getSubscription = async () => {
      const kept = localStorage.getItem(KEPT)
      return (kept ? of(JSON.parse(kept)) : null) as unknown as PushSubscription | null
    }
    PushManager.prototype.subscribe = async (options) => {
      const key = new Uint8Array(options!.applicationServerKey as ArrayBuffer)
      const made = await (window as unknown as { __pushSubscribe(key: string): Promise<Made> }).__pushSubscribe(b64(key))
      const kept = { ...made, key: [...key] }
      localStorage.setItem(KEPT, JSON.stringify(kept))
      return of(kept) as unknown as PushSubscription
    }
  })

  /** A page of no site, so that the worker can be reached with no page of the app open. */
  let desk: Promise<{ cdp: CDPSession; registrations: Map<string, { registrationId: string; scopeURL: string; isDeleted: boolean }> }> | null = null
  const deskOf = () =>
    (desk ??= (async () => {
      const cdp = await context.newCDPSession(await context.newPage())
      const registrations = new Map<string, { registrationId: string; scopeURL: string; isDeleted: boolean }>()
      cdp.on('ServiceWorker.workerRegistrationUpdated', (event) => {
        for (const r of event.registrations) registrations.set(r.registrationId, r)
      })
      await cdp.send('ServiceWorker.enable')
      return { cdp, registrations }
    })())
  const messages = async () => (id === null ? [] : (await command<{ messages: Array<{ payload: PushPayload }> }>('pushmessages', { id })).messages.map((m) => m.payload))
  const isOurs = (w: Worker) => w.url() === `${stack.web}/service-worker.js`
  const worker = async () => context.serviceWorkers().findLast(isOurs) ?? (await context.waitForEvent('serviceworker', { predicate: isOurs }))
  const shown = async (): Promise<Shown[]> =>
    (await worker()).evaluate(async () => {
      const { registration } = globalThis as unknown as { registration: ServiceWorkerRegistration }
      return (await registration.getNotifications()).map((n) => ({
        title: n.title,
        body: n.body,
        tag: n.tag,
        actions: ((n as unknown as { actions?: Array<{ title: string }> }).actions ?? []).map((a) => a.title),
        path: (n.data as { path?: string } | null)?.path ?? null,
      }))
    })
  return {
    id: () => id,
    messages,
    shown,
    worker,
    ready: async () => void (await deskOf()),
    async bring() {
      const waiting = (await messages()).slice(brought)
      if (waiting.length === 0) return []
      const { cdp, registrations } = await deskOf()
      const ours = () => [...registrations.values()].find((r) => !r.isDeleted && r.scopeURL === `${stack.web}/`)
      await expect.poll(() => ours() !== undefined, { message: 'the service worker of the web app' }).toBe(true)
      for (const payload of waiting) {
        await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(stack.web).origin, registrationId: ours()!.registrationId, data: JSON.stringify(payload) })
        brought++
      }
      return waiting
    },
    async press(title, button) {
      // a browser lets a worker open a window only after a person's own press, which a test cannot make on a notification: what it would open is noted,
      // and that it brings a window to the front is taken as done
      return (await worker()).evaluate(
        async ({ title: wanted, button: pressed }) => {
          const scope = globalThis as unknown as { registration: ServiceWorkerRegistration; clients: { openWindow(url: string): Promise<unknown> }; WindowClient: { prototype: { focus(): Promise<unknown> } }; dispatchEvent(event: Event): boolean; NotificationEvent: new (type: string, init: object) => Event & { waitUntil(work: Promise<unknown>): void } }
          const note = (await scope.registration.getNotifications()).find((n) => n.title === wanted)
          if (!note) throw new Error(`no message "${wanted}" on the screen`)
          const opened: string[] = []
          scope.clients.openWindow = async (url) => (opened.push(url), null)
          scope.WindowClient.prototype.focus = async function () { return this }
          const actions = (note as unknown as { actions: Array<{ action: string }> }).actions
          const event = new scope.NotificationEvent('notificationclick', { notification: note, action: pressed === undefined ? '' : actions[pressed]!.action })
          const work: Promise<unknown>[] = []
          event.waitUntil = (one) => void work.push(one)
          scope.dispatchEvent(event)
          await Promise.all(work)
          return opened
        },
        { title, button },
      )
    },
    off: (refuses) => command('pushdevice', { id, refuses }),
  }
}

/** Every page of the app closed: what is left is a tab of no site. */
export async function closeTheApp(context: BrowserContext): Promise<void> {
  const app = context.pages().filter((p: Page) => p.url().startsWith(stack.web))
  if (app.length === context.pages().length) await context.newPage()
  await Promise.all(app.map((p) => p.close()))
}
