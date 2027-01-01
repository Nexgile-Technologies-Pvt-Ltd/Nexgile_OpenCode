/**
 * What the service worker does (EVR-1, docs/cloud/on-the-phone.md), apart from the browser's objects so that it can be tested alone:
 * `service-worker.ts` hands it the browser.
 *
 * - **A message** (`push`) is shown, or takes one away. The server has put into it all that is said; the worker adds no word. One that
 *   it cannot read (a server of tomorrow, a browser that lost its keys) says only that there is something in the app: a browser shows a
 *   sentence of its own for a message that shows nothing, and Safari takes the permission away.
 * - **Nothing twice**: an open page of the app that the person looks at says by itself that it told them (`PageAsks`), and no message is
 *   shown then.
 * - **A press** opens the page of the message in a window that is there, when its page agrees, else in a new one; on one of the two
 *   answers it sends which of them it was, with the person's own session, and says what became of it.
 * - **No connection**: a page of its own. It answers only in the place of a page that could not be fetched, never of anything else, and it
 *   keeps nothing: there is no cache.
 */
import type { PushShownPayload } from '@nexgile/platform-client'

/** What the worker asks an open page, which answers with true or false. */
export type PageAsks =
  /** Did you tell the person of these, or do they have them in front of them? */
  | { type: 'nexgile:push-told'; user: string; notes: string[] }
  /** Go to this page. */
  | { type: 'nexgile:push-open'; path: string }

/** The words that the worker needs by itself; everything else comes with a message. The build puts them in (build/service-worker.ts). */
export interface WorkerWords {
  lang: string
  /** A message that cannot be read. */
  news: string
  open: string
  /** The page without a connection. */
  offlineTitle: string
  offlineText: string
  offlineAgain: string
}

/** What stays with a message that is shown: enough for a press, and to know later what it was about. */
export interface NoteData {
  path: string
  notes: string[]
  user: string | null
  at: number
  answers?: PushShownPayload['answers']
}

export interface NoteOptions {
  body: string
  tag?: string
  data: NoteData
  icon: string
  badge: string
  lang?: string
  renotify?: boolean
  silent?: boolean
  requireInteraction?: boolean
  timestamp?: number
  actions?: Array<{ action: string; title: string }>
}

export interface ShownNote {
  title: string
  body: string
  tag: string
  data: unknown
  close(): void
}

export interface WorkerWindow {
  url: string
  visible: boolean
  focused: boolean
  /** The page's answer, or null when none comes in time. */
  ask(message: PageAsks, ms: number): Promise<unknown>
  focus(): Promise<unknown>
}

export interface WorkerBrowser {
  origin: string
  now(): number
  /** The platform, with the cookies of the person. */
  ask(path: string, init?: RequestInit): Promise<Response>
  show(title: string, options: NoteOptions): Promise<void>
  shown(tag?: string): Promise<ShownNote[]>
  windows(): Promise<WorkerWindow[]>
  openWindow(url: string): Promise<unknown>
  sleep(ms: number): Promise<void>
  /** How many buttons this browser shows in a message. */
  maxActions: number
  /** `mustShowEach` (device.ts). */
  mustShowEach: boolean
  /** In the language of the app in this browser. */
  words(): Promise<WorkerWords>
}

/** Only a page that the person looks at is asked, and on a busy computer it can need a moment: a short wait would tell them twice. */
const TOLD_MS = 1_500
/** The browser lets a press open one window, for some seconds after it. */
const OPEN_MS = 600
/** More windows than these are not asked, one after the other. */
const ASKED_WINDOWS = 3
/** How long "Your answer is on its way" stands there. */
const SAID_MS = 6_000

const isText = (v: unknown): v is string => typeof v === 'string'
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText)

type Message = { do: 'show'; m: PushShownPayload } | { do: 'close'; tag: string; at: number }

/** The message, when it is one that this version understands. What it says was encrypted for this browser by our server: only its form is looked at. */
export function readPayload(text: string | null): Message | null {
  let p: Record<string, unknown>
  try {
    p = JSON.parse(text ?? '') as Record<string, unknown>
  } catch {
    return null
  }
  if (typeof p !== 'object' || p === null || p.v !== 1 || !isText(p.tag) || typeof p.at !== 'number') return null
  if (p.do === 'close') return { do: 'close', tag: p.tag, at: p.at }
  if (p.do !== 'show' || !isText(p.title) || !isText(p.body) || !isText(p.path) || !isText(p.user) || !isText(p.arrived) || !isTexts(p.notes) || !isTexts(p.over)) return null
  const a = p.answers as Record<string, unknown> | undefined
  const areAnswers = a && isText(a.to) && isTexts(a.texts) && a.texts.length === 2 && isTexts(a.said) && a.said.length === 2 && isText(a.before) && isText(a.late) && isText(a.failed)
  return { do: 'show', m: { ...p, again: p.again === true, answers: areAnswers ? a : undefined } as unknown as PushShownPayload }
}

export function noteData(data: unknown): NoteData | null {
  const d = data as Partial<NoteData> | null | undefined
  return d && isText(d.path) && typeof d.at === 'number' && isTexts(d.notes) ? (d as NoteData) : null
}

/** The address of a page of the app; the inbox when it is none. */
function pageOf(path: string, origin: string): URL {
  try {
    const url = new URL(path, origin)
    if (path.startsWith('/') && url.origin === origin) return url
  } catch {
    // below
  }
  return new URL('/inbox', origin)
}

export function createPushWorker(b: WorkerBrowser) {
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => b.ask(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

  const look = { icon: '/icon-192.png', badge: '/badge-96.png' } as const

  async function show(m: PushShownPayload): Promise<void> {
    const before = await b.shown()
    // about something that is over
    for (const note of before) if (note.tag !== m.tag && m.over.includes(note.tag)) note.close()
    const newer = before.find((note) => note.tag === m.tag && (noteData(note.data)?.at ?? 0) > m.at)
    if (newer) {
      // an older one that came late: what stands there stays, and is shown once more where each message has to show something
      if (b.mustShowEach) await b.show(newer.title, { ...look, body: newer.body, tag: newer.tag, data: newer.data as NoteData, silent: true })
      return
    }
    if (m.notes.length > 0 && !b.mustShowEach && (await isToldInApp(m))) return
    const actions = m.answers && b.maxActions >= 2 ? m.answers.texts.map((title, i) => ({ action: String(i), title })) : []
    await b.show(m.title, {
      ...look,
      body: m.body,
      tag: m.tag,
      data: { path: m.path, notes: m.notes, user: m.user, at: m.at, ...(m.answers && actions.length > 0 ? { answers: m.answers } : {}) },
      timestamp: m.at,
      // one that only says what is left of the one before makes no sound
      ...(m.again ? { renotify: true } : { silent: true }),
      ...(actions.length > 0 ? { actions } : {}),
    })
  }

  /** The person has the app in front of them, and it told them. */
  async function isToldInApp(m: PushShownPayload): Promise<boolean> {
    const front = (await b.windows()).filter((w) => w.visible && w.focused)
    const said = await Promise.all(front.map((w) => w.ask({ type: 'nexgile:push-told', user: m.user, notes: m.notes }, TOLD_MS)))
    return said.includes(true)
  }

  async function take(tag: string, at: number): Promise<void> {
    for (const note of await b.shown(tag)) if ((noteData(note.data)?.at ?? 0) <= at) note.close()
  }

  async function open(path: string): Promise<void> {
    const page = pageOf(path, b.origin)
    const windows = await b.windows()
    const there = windows.find((w) => w.url === page.href)
    // the one that was looked at last is the best guess of where the person wants to go on
    const others = windows.toSorted((x, y) => Number(y.focused) - Number(x.focused) || Number(y.visible) - Number(x.visible)).slice(0, ASKED_WINDOWS)
    const asked: PageAsks = { type: 'nexgile:push-open', path: page.pathname + page.search + page.hash }
    try {
      if (there) return void (await there.focus())
      for (const w of others) if ((await w.ask(asked, OPEN_MS)) === true) return void (await w.focus())
    } catch {
      // a window that went away meanwhile, or one that the browser does not bring to the front
    }
    await b.openWindow(page.href)
  }

  async function answer(note: { title: string; tag: string; data: NoteData }, answers: NonNullable<NoteData['answers']>, index: 0 | 1): Promise<void> {
    const say = (title: string, isOver: boolean) =>
      b.show(title, { ...look, body: note.title, tag: note.tag, data: { path: note.data.path, notes: note.data.notes, user: note.data.user, at: note.data.at }, silent: true, ...(isOver ? {} : { requireInteraction: true }) })
    const state = await send(answers.to, index, note.data.user).catch(() => null)
    if (state === null) return say(answers.failed, false)
    await say(state === 'sending' ? answers.said[index]! : state === 'before' ? answers.before : answers.late, true)
    await b.sleep(SAID_MS)
    await take(note.tag, note.data.at)
  }

  /** What became of it; null when it did not arrive: no connection, signed out, or somebody else is signed in here now. */
  async function send(to: string, index: 0 | 1, user: string | null): Promise<string | null> {
    const page = pageOf(to, b.origin)
    if (!page.pathname.startsWith('/api/v1/orgs/')) return null
    const me = await b.ask('/api/v1/me')
    if (!me.ok) return null
    const { user: person, csrfToken } = (await me.json()) as { user?: { id?: string }; csrfToken?: string }
    if (!csrfToken || person?.id !== user) return null
    const done = await post(page.pathname, { answer: index }, { 'X-CSRF-Token': csrfToken })
    if (!done.ok) return null
    const { state } = (await done.json()) as { state?: string }
    return state === 'sending' || state === 'before' || state === 'too_late' ? state : null
  }

  return {
    async push(text: string | null): Promise<void> {
      const message = readPayload(text)
      if (!message) {
        const words = await b.words()
        return b.show(words.news, { ...look, body: words.open, lang: words.lang, data: { path: '/inbox', notes: [], user: null, at: b.now() } })
      }
      if (message.do === 'close') return take(message.tag, message.at)
      const arrived = post('/api/v1/push/arrived', { t: message.m.arrived }).catch(() => undefined)
      await show(message.m)
      await arrived
    },

    /** `action`: '0' or '1' for an answer; '' for the message itself. */
    async press(note: ShownNote, action: string): Promise<void> {
      note.close()
      const data = noteData(note.data)
      if (!data) return open('/inbox')
      if (data.answers && (action === '0' || action === '1')) return answer({ title: note.title, tag: note.tag, data }, data.answers, action === '0' ? 0 : 1)
      return open(data.path)
    },

    /** Whether the worker answers this request: only a page that a person opens, never a form that is sent, a frame or the API. */
    answersFor(request: { method: string; mode: string; destination: string; url: string }): boolean {
      return request.method === 'GET' && request.mode === 'navigate' && request.destination === 'document' && !new URL(request.url).pathname.startsWith('/api/')
    },

    async page(fetched: () => Promise<Response>): Promise<Response> {
      try {
        return await fetched()
      } catch {
        return offlinePage(await b.words())
      }
    },
  }
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** The page without a connection: no script, no file, and nothing of the person. */
export function offlinePage(w: WorkerWords): Response {
  const html = `<!doctype html>
<html lang="${escape(w.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escape(w.offlineTitle)}</title>
<style>
:root { color-scheme: light dark }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1f1f24; background: #fff }
main { max-width: 26rem; padding: 24px; text-align: center }
h1 { margin: 0 0 8px; font-size: 20px; line-height: 1.3 }
p { margin: 0 0 24px }
a { display: inline-block; padding: 10px 20px; border-radius: 8px; color: #fff; background: #0b7a6b; font-weight: 600; text-decoration: none }
a:focus-visible { outline: 3px solid #0b7a6b; outline-offset: 3px }
@media (prefers-color-scheme: dark) { body { color: #f2f2f5; background: #1f1f24 } a { color: #10201d; background: #5fd3c0 } a:focus-visible { outline-color: #5fd3c0 } }
</style>
</head>
<body><main><h1>${escape(w.offlineTitle)}</h1><p>${escape(w.offlineText)}</p><a href="">${escape(w.offlineAgain)}</a></main></body>
</html>`
  return new Response(html, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  })
}
