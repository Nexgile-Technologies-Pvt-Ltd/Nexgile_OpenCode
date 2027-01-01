/** EVR-1: what the service worker does with a message, a press and a page without a connection (`worker.ts`), on a made-up browser. */
import { describe, expect, test } from 'bun:test'
import { PushPayload, type PushShownPayload } from '@nexgile/platform-client'
import { createPushWorker, noteData, offlinePage, readPayload, type NoteOptions, type PageAsks, type WorkerBrowser, type WorkerWindow, type WorkerWords } from '../worker'

const ORIGIN = 'https://app.example.test'
const ORG = '00000000-0000-4000-8000-0000000000a1'
const ME = '00000000-0000-4000-8000-0000000000c1'
const NOTE = '00000000-0000-7000-8000-000000000001'
const WORDS: WorkerWords = { lang: 'en', news: 'News', open: 'Open the app', offlineTitle: 'No "connection" <now>', offlineText: 'Wait', offlineAgain: 'Again' }

const shown = (over: Partial<PushShownPayload> = {}): PushShownPayload => ({
  v: 1, do: 'show', tag: 'thread-1', title: 'Something waits for you', body: 'Open the app to see it', path: '/o/acme/agents/w/1?thread=2', again: true,
  notes: [NOTE], over: [], user: ME, at: 1_000, arrived: 'token-1', ...over,
})
const answers = { to: `/api/v1/orgs/${ORG}/push-messages/00000000-0000-7000-8000-000000000009/answer`, texts: ['Yes', 'No, only new'], said: ['On its way: Yes', 'On its way: No, only new'], before: 'Answered before', late: 'Too late', failed: 'Did not arrive' }

interface Note { title: string; options: NoteOptions; open: boolean }

function world(over: Partial<WorkerBrowser> & { api?: Record<string, () => Response | Promise<Response>>; pages?: Array<Partial<WorkerWindow> & { says?(m: PageAsks): unknown }> } = {}) {
  const notes: Note[] = []
  const calls: Array<{ path: string; method: string; body: unknown; headers: Record<string, string> }> = []
  const opened: string[] = []
  const focused: string[] = []
  const asked: PageAsks[] = []
  const { api = {}, pages = [], ...rest } = over
  const browser: WorkerBrowser = {
    origin: ORIGIN,
    now: () => 5_000,
    ask: async (path, init) => {
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: (init?.headers ?? {}) as Record<string, string> })
      const answer = api[path] ?? (() => Response.json({ ok: true }))
      return answer()
    },
    show: async (title, options) => {
      for (const n of notes) if (options.tag && n.options.tag === options.tag) n.open = false
      notes.push({ title, options, open: true })
    },
    shown: async (tag) => notes.filter((n) => n.open && (tag === undefined || n.options.tag === tag)).map((n) => ({ title: n.title, body: n.options.body, tag: n.options.tag ?? '', data: n.options.data, close: () => (n.open = false) })),
    windows: async () =>
      pages.map((p) => ({
        url: p.url ?? `${ORIGIN}/`, visible: p.visible ?? false, focused: p.focused ?? false,
        focus: p.focus ?? (async () => focused.push(p.url ?? `${ORIGIN}/`)),
        ask: async (m: PageAsks) => {
          asked.push(m)
          return p.says?.(m) ?? null
        },
      })),
    openWindow: async (url) => opened.push(url),
    sleep: async () => undefined,
    maxActions: 2,
    mustShowEach: false,
    words: async () => WORDS,
    ...rest,
  }
  const worker = createPushWorker(browser)
  const press = async (action = '') => worker.press((await browser.shown())[0]!, action)
  return { worker, browser, notes, calls, opened, focused, asked, press, standing: () => notes.filter((n) => n.open) }
}
const send = (w: ReturnType<typeof world>, m: unknown) => w.worker.push(JSON.stringify(m))

describe('a message', () => {
  test('is shown as the server wrote it, and the server hears that it arrived', async () => {
    const w = world()
    await send(w, shown())
    expect(w.standing()).toHaveLength(1)
    const [{ title, options }] = w.standing() as [Note]
    expect(title).toBe('Something waits for you')
    expect(options).toMatchObject({ body: 'Open the app to see it', tag: 'thread-1', renotify: true, timestamp: 1_000, icon: '/icon-192.png', badge: '/badge-96.png' })
    expect(options.data).toEqual({ path: '/o/acme/agents/w/1?thread=2', notes: [NOTE], user: ME, at: 1_000 })
    expect(options).not.toHaveProperty('actions')
    expect(w.calls).toEqual([{ path: '/api/v1/push/arrived', method: 'POST', body: { t: 'token-1' }, headers: { 'Content-Type': 'application/json' } }])
  })

  test('one that only says what is left rings no more, and has no `renotify`, which a browser refuses beside `silent`', async () => {
    const w = world()
    await send(w, shown({ again: false }))
    expect(w.standing()[0]!.options.silent).toBe(true)
    expect(w.standing()[0]!.options).not.toHaveProperty('renotify')
  })

  test('the server cannot be told: the message stands all the same', async () => {
    const w = world({ api: { '/api/v1/push/arrived': () => Promise.reject(new TypeError('no network')) } })
    await send(w, shown())
    expect(w.standing()).toHaveLength(1)
  })

  test('the newer one of a thread takes the place of the older; an older one that comes late does not', async () => {
    const w = world()
    await send(w, shown({ at: 2_000, title: 'Second' }))
    await send(w, shown({ at: 1_000, title: 'First' }))
    expect(w.standing().map((n) => n.title)).toEqual(['Second'])
    expect(w.notes).toHaveLength(1)
  })

  test('where every message has to show something, the late one shows the newer again, without a sound', async () => {
    const w = world({ mustShowEach: true })
    await send(w, shown({ at: 2_000, title: 'Second' }))
    await send(w, shown({ at: 1_000, title: 'First' }))
    expect(w.notes.map((n) => [n.title, n.options.silent])).toEqual([['Second', undefined], ['Second', true]])
    expect(w.standing()).toHaveLength(1)
  })

  test('takes away what is over, and nothing else', async () => {
    const w = world()
    await send(w, shown({ tag: 'a' }))
    await send(w, shown({ tag: 'b' }))
    await send(w, shown({ tag: 'c', over: ['a'] }))
    expect(w.standing().map((n) => n.options.tag)).toEqual(['b', 'c'])
  })

  test('`close` takes one away, but none that was made later', async () => {
    const w = world()
    await send(w, shown({ tag: 'a', at: 1_000 }))
    await send(w, shown({ tag: 'b', at: 3_000 }))
    await send(w, { v: 1, do: 'close', tag: 'a', at: 2_000 })
    await send(w, { v: 1, do: 'close', tag: 'b', at: 2_000 })
    await send(w, { v: 1, do: 'close', tag: 'not there', at: 2_000 })
    expect(w.standing().map((n) => n.options.tag)).toEqual(['b'])
  })

  test.each([
    ['nothing', null],
    ['no JSON', 'x{'],
    ['another version', JSON.stringify({ ...shown(), v: 2 })],
    ['no title', JSON.stringify({ ...shown(), title: undefined })],
    ['a list', '[]'],
    ['null', 'null'],
    ['something else to do', JSON.stringify({ ...shown(), do: 'run' })],
  ])('%s says only that there is something', async (_what, text) => {
    const w = world()
    await w.worker.push(text)
    expect(w.standing().map((n) => [n.title, n.options.body, n.options.data.path])).toEqual([['News', 'Open the app', '/inbox']])
    expect(w.calls).toEqual([])
  })

  test('reads every message that the platform may send, by its own schema', () => {
    const all: PushPayload[] = [shown(), shown({ answers }), shown({ notes: [], over: ['x'], again: false }), { v: 1, do: 'close', tag: 'a', at: 5 }]
    for (const one of all) {
      expect(PushPayload.safeParse(one).success).toBe(true)
      expect(readPayload(JSON.stringify(one))?.do).toBe(one.do)
    }
    expect((readPayload(JSON.stringify(shown({ answers }))) as { m: PushShownPayload }).m.answers).toEqual(answers)
  })

  test('answers that are not two whole ones are left out, and the question is shown', async () => {
    const w = world()
    await send(w, { ...shown(), answers: { ...answers, texts: ['Yes'] } })
    expect(w.standing()[0]!.options).not.toHaveProperty('actions')
  })
})

describe('nothing twice', () => {
  const front = (says: unknown) => ({ visible: true, focused: true, says: () => says })
  test('a page in front of the person that told them: no message', async () => {
    const w = world({ pages: [front(true)] })
    await send(w, shown())
    expect(w.notes).toEqual([])
    expect(w.asked).toEqual([{ type: 'nexgile:push-told', user: ME, notes: [NOTE] }])
    // it did arrive
    expect(w.calls).toHaveLength(1)
  })

  test.each([
    ['a page that knows nothing of it', front(false)],
    ['a page that does not answer', front(null)],
    ['a page behind another window', { visible: true, focused: false, says: () => true }],
    ['a page in the background', { visible: false, focused: false, says: () => true }],
  ])('%s: the message is shown', async (_what, page) => {
    const w = world({ pages: [page] })
    await send(w, shown())
    expect(w.standing()).toHaveLength(1)
  })

  test('Safari takes the permission away for a message that shows nothing: it is shown there', async () => {
    const w = world({ mustShowEach: true, pages: [front(true)] })
    await send(w, shown())
    expect(w.standing()).toHaveLength(1)
  })

  test('one that is in no inbox cannot be in the app: it is shown', async () => {
    const w = world({ pages: [front(true)] })
    await send(w, shown({ notes: [] }))
    expect(w.standing()).toHaveLength(1)
  })
})

describe('a press on the message', () => {
  test('nothing is open: a new window with the page', async () => {
    const w = world()
    await send(w, shown())
    await w.press()
    expect(w.opened).toEqual([`${ORIGIN}/o/acme/agents/w/1?thread=2`])
    expect(w.standing()).toEqual([])
  })

  test('the page is open already: it comes to the front and is not asked', async () => {
    const w = world({ pages: [{ url: `${ORIGIN}/account` }, { url: `${ORIGIN}/o/acme/agents/w/1?thread=2` }] })
    await send(w, shown())
    await w.press()
    expect(w.focused).toEqual([`${ORIGIN}/o/acme/agents/w/1?thread=2`])
    expect(w.asked).toEqual([])
    expect(w.opened).toEqual([])
  })

  test('another page of the app is open: the one that was used last goes there', async () => {
    const w = world({ pages: [{ url: `${ORIGIN}/a`, says: () => true }, { url: `${ORIGIN}/b`, visible: true, focused: true, says: (m) => m.type === 'nexgile:push-open' }] })
    await send(w, shown())
    await w.press()
    expect(w.focused).toEqual([`${ORIGIN}/b`])
    expect(w.asked.at(-1)).toEqual({ type: 'nexgile:push-open', path: '/o/acme/agents/w/1?thread=2' })
    expect(w.opened).toEqual([])
  })

  test('somebody writes in the open page, or it sleeps: a new window, and only one', async () => {
    const w = world({ pages: [{ says: () => false }, { says: () => null }] })
    await send(w, shown())
    await w.press()
    expect(w.focused).toEqual([])
    expect(w.opened).toHaveLength(1)
  })

  test('at most three windows are asked', async () => {
    const w = world({ pages: Array.from({ length: 9 }, () => ({ says: () => false })) })
    await send(w, shown())
    await w.press()
    expect(w.asked).toHaveLength(3)
    expect(w.opened).toHaveLength(1)
  })

  test('a window that cannot be brought to the front: a new one', async () => {
    const w = world({ pages: [{ says: () => true, focus: () => Promise.reject(new Error('InvalidAccessError')) }] })
    await send(w, shown())
    await w.press()
    expect(w.opened).toHaveLength(1)
  })

  test.each(['//evil.example.test/x', 'https://evil.example.test/', 'javascript:alert(1)', '\\\\evil.example.test', 'inbox', ''])('%j is no page of the app: the inbox', async (path) => {
    const w = world()
    await send(w, shown({ path }))
    await w.press()
    expect(w.opened).toEqual([`${ORIGIN}/inbox`])
  })

  test('a message of another version of the worker, or of an extension, opens the inbox', async () => {
    const w = world()
    await w.worker.press({ title: 'x', body: '', tag: '', data: null, close: () => undefined }, '')
    expect(w.opened).toEqual([`${ORIGIN}/inbox`])
    expect(noteData({ path: '/x' })).toBeNull()
  })
})

describe('an answer in the message', () => {
  const me = (user = ME) => ({ '/api/v1/me': () => Response.json({ user: { id: user }, csrfToken: 'csrf-1' }) })
  const taken = (state: string) => ({ [answers.to]: () => Response.json({ state }) })

  test('both answers are shown, and the one that was pressed goes to the thread by its number', async () => {
    const w = world({ api: { ...me(), ...taken('sending') } })
    await send(w, shown({ answers }))
    expect(w.standing()[0]!.options.actions).toEqual([{ action: '0', title: 'Yes' }, { action: '1', title: 'No, only new' }])
    await w.press('1')
    expect(w.calls.at(-1)).toEqual({ path: answers.to, method: 'POST', body: { answer: 1 }, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-1' } })
    expect(w.notes.at(-1)).toMatchObject({ title: 'On its way: No, only new', options: { silent: true, body: 'Something waits for you', tag: 'thread-1' } })
    // it says so for a moment, and no window opens
    expect(w.standing()).toEqual([])
    expect(w.opened).toEqual([])
  })

  test('what it says of an answer offers no answer again', async () => {
    const w = world({ api: { ...me(), ...taken('sending') } })
    await send(w, shown({ answers }))
    await w.press('0')
    expect(w.notes.at(-1)!.options.data).not.toHaveProperty('answers')
    expect(w.notes.at(-1)!.options).not.toHaveProperty('actions')
  })

  test.each([['before', 'Answered before'], ['too_late', 'Too late']])('%s says so', async (state, title) => {
    const w = world({ api: { ...me(), ...taken(state) } })
    await send(w, shown({ answers }))
    await w.press('0')
    expect(w.notes.at(-1)!.title).toBe(title)
  })

  test.each<[string, Record<string, () => Response | Promise<Response>>]>([
    ['no connection', { '/api/v1/me': () => Promise.reject(new TypeError('no network')) }],
    ['signed out', { '/api/v1/me': () => Response.json({ error: {} }, { status: 401 }) }],
    ['somebody else is signed in here now', me('00000000-0000-4000-8000-0000000000ff')],
    ['refused', { ...me(), [answers.to]: () => Response.json({ error: {} }, { status: 403 }) }],
    ['an answer that is none', { ...me(), [answers.to]: () => Response.json({ state: 'what' }) }],
    ['a broken answer', { ...me(), [answers.to]: () => new Response('<html>') }],
  ])('%s: it says that the answer did not arrive, stays there, and a press opens the thread', async (_what, api) => {
    const w = world({ api })
    await send(w, shown({ answers }))
    await w.press('0')
    expect(w.standing().map((n) => [n.title, n.options.requireInteraction])).toEqual([['Did not arrive', true]])
    if (_what === 'somebody else is signed in here now') expect(w.calls.some((c) => c.path === answers.to)).toBe(false)
    await w.press()
    expect(w.opened).toEqual([`${ORIGIN}/o/acme/agents/w/1?thread=2`])
  })

  test('a browser without buttons shows none, and a press opens the question', async () => {
    const w = world({ maxActions: 0 })
    await send(w, shown({ answers }))
    expect(w.standing()[0]!.options).not.toHaveProperty('actions')
    await w.press('')
    expect(w.opened).toHaveLength(1)
  })

  test('the address of an answer is only ever one of the platform', async () => {
    const w = world({ api: me() })
    await send(w, shown({ answers: { ...answers, to: '//evil.example.test/api/v1/orgs/' } }))
    await w.press('0')
    expect(w.calls.map((c) => c.path)).toEqual(['/api/v1/push/arrived'])
    expect(w.standing()[0]!.title).toBe('Did not arrive')
  })
})

describe('a page without a connection', () => {
  const request = (over: object = {}) => ({ method: 'GET', mode: 'navigate', destination: 'document', url: `${ORIGIN}/inbox`, ...over })
  const { worker } = world()

  test('the worker answers for a page that a person opens, and for nothing else', () => {
    expect(worker.answersFor(request())).toBe(true)
    expect(worker.answersFor(request({ method: 'POST' }))).toBe(false)
    expect(worker.answersFor(request({ destination: 'iframe' }))).toBe(false)
    expect(worker.answersFor(request({ mode: 'cors', destination: '' }))).toBe(false)
    expect(worker.answersFor(request({ mode: 'no-cors', destination: 'script' }))).toBe(false)
    // sign-in, downloads and callbacks of the platform
    expect(worker.answersFor(request({ url: `${ORIGIN}/api/v1/auth/callback?code=1` }))).toBe(false)
  })

  test('gives what the server answers, also when that is an error', async () => {
    const answer = new Response('down', { status: 502 })
    expect(await worker.page(async () => answer)).toBe(answer)
  })

  test('says it in a page of its own, which loads and runs nothing', async () => {
    const page = await worker.page(() => Promise.reject(new TypeError('Failed to fetch')))
    expect(page.status).toBe(503)
    expect(page.headers.get('content-security-policy')).toStartWith("default-src 'none'")
    expect(page.headers.get('cache-control')).toBe('no-store')
    const html = await page.text()
    expect(html).toContain('No &#34;connection&#34; &#60;now&#62;')
    expect(html).toContain('<a href="">Again</a>')
    expect(html).not.toMatch(/<script|<img|<link|url\(/)
    expect(await offlinePage({ ...WORDS, lang: 'de' }).text()).toContain('<html lang="de">')
  })
})
