/**
 * AGT-5: the chat store's history without React. Pin, Archive and Rename change the list as the platform answers
 * (an archived chat leaves it while archived ones are hidden; the open one stays open), a refusal comes back with its
 * sentence (the pins' limit, a chat deleted in another tab), Show archived and Show more read the list, a list read
 * again keeps the chats read meanwhile read, an answer that ends while a view shows the chat is read and otherwise
 * leaves it unread, a chat opened unread is read, a list with another chat's answer being written is read again every
 * 5 seconds while a view shows it, and Download saves the Markdown under the platform's name in the browser's zone.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat, AgentChatMessage } from '@nexgile/platform-client'
import { createChatStore, LIST_POLL_MS, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000a2'
const A = '01a2273d-97a2-7000-9e62-0000000000b2'
const AT = '2026-12-19T10:00:00.000Z'

const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: CHAT, projectId: PROJECT, title: 'Sign-in', context: null, automation: null, messageCount: 2, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
const answer = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({ id: A, chatId: CHAT, role: 'agent', text: '', status: 'streaming', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null, ...over })
const refusal = (status: number, code: string, details?: unknown) => Object.assign(new Error(code), { status, code, ...(details ? { details } : {}) })

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 8; i++) await tick()
}

type Answer = (input: { params?: Record<string, string>; body?: unknown; query?: Record<string, unknown> }) => unknown

function setup(answers: Record<string, Answer>, opts: { visible?: boolean; download?: (input: unknown) => Response } = {}) {
  const calls: Array<{ route: string; input: { params?: Record<string, string>; body?: unknown; query?: Record<string, unknown> } }> = []
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const saved: Array<{ name: string; text: Promise<string> }> = []
  const enc = new TextEncoder()
  let streamCtl: ReadableStreamDefaultController<Uint8Array> | null = null
  const visible = { now: opts.visible ?? true }
  const client = {
    async call(route: string, input: never) {
      calls.push({ route, input })
      const a = answers[route]
      if (!a) throw new Error(`no answer for ${route}`)
      const out = a(input)
      if (out instanceof Error) throw out
      return out
    },
    async events() {
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (streamCtl = c) })
      return new Response(body)
    },
    ...(opts.download
      ? {
          async download(route: string, input: unknown) {
            calls.push({ route, input: input as never })
            const res = opts.download!(input)
            if (!res.ok) throw refusal(res.status, res.status === 404 ? 'not_found' : 'internal')
            return res
          },
        }
      : {}),
  } as unknown as ChatClient
  const store = createChatStore({
    client,
    orgId: ORG,
    projectId: PROJECT,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms, cleared: false })
      return timers.length - 1
    },
    clearTimer: (h) => {
      const t = timers[h as number]
      if (t) t.cleared = true
    },
    save: (blob, name) => void saved.push({ name, text: blob.text() }),
    visible: () => visible.now,
  })
  const done = (message: AgentChatMessage) => streamCtl?.enqueue(enc.encode(`event: done\ndata: ${JSON.stringify({ message })}\n\n`))
  return { store, calls, timers, saved, visible, done, routes: () => calls.map((c) => c.route) }
}

describe('Pin, Archive, Rename', () => {
  test('a pinned chat is the platform answer; an archived one leaves the list while archived chats are hidden; the open one stays open', async () => {
    let answerWith = chat()
    const t = setup({
      'specs.agentChats.list': () => ({ items: [chat(), chat({ id: OTHER, title: 'Other' })], nextCursor: null }),
      'specs.agentChats.update': () => ({ chat: answerWith }),
      'specs.agentChats.get': () => ({ chat: chat(), messages: [] }),
    })
    await t.store.load()
    await t.store.open(CHAT)
    answerWith = chat({ pinnedAt: AT })
    expect(await t.store.update(CHAT, { pinned: true })).toEqual({ ok: true, problem: null })
    expect(t.calls.at(-1)!.input).toEqual({ params: { orgId: ORG, chatId: CHAT }, body: { pinned: true } })
    expect(t.store.snapshot().chats?.find((c) => c.id === CHAT)?.pinnedAt).toBe(AT)
    answerWith = chat({ archivedAt: AT })
    await t.store.update(CHAT, { archived: true })
    const s = t.store.snapshot()
    expect(s.chats?.map((c) => c.id)).toEqual([OTHER])
    expect([s.chatId, s.current?.archivedAt]).toEqual([CHAT, AT])
    answerWith = chat({ title: 'Renamed' })
    await t.store.update(CHAT, { title: 'Renamed' })
    expect(t.store.snapshot().chats?.map((c) => [c.id, c.title])).toEqual([
      [CHAT, 'Renamed'],
      [OTHER, 'Other'],
    ])
    expect(t.store.snapshot().current?.title).toBe('Renamed')
  })

  test("a refusal comes back with its sentence and changes nothing: the pins' limit; a chat deleted in another tab leaves the list", async () => {
    let refuse: Error = refusal(422, 'limit_reached', { limit: 'pinned_chats', max: 10 })
    const t = setup({ 'specs.agentChats.list': () => ({ items: [chat()], nextCursor: null }), 'specs.agentChats.update': () => refuse })
    await t.store.load()
    expect(await t.store.update(CHAT, { pinned: true })).toEqual({ ok: false, problem: { key: 'specs.agent.chat.history.errors.pinLimit', values: { max: 10 } } })
    expect(t.store.snapshot().chats?.[0]?.pinnedAt).toBeNull()
    expect(t.store.snapshot().problem).toBeNull()
    refuse = refusal(404, 'not_found')
    expect((await t.store.update(CHAT, { archived: true })).problem).toEqual({ key: 'specs.agent.chat.errors.chatGone' })
    expect(t.store.snapshot().chats).toEqual([])
    refuse = refusal(400, 'validation_failed')
    expect((await t.store.update(CHAT, { title: 'x' })).problem).toEqual({ key: 'specs.agent.chat.history.errors.title', values: { max: 200 } })
  })

  test('Show archived reads the list with them; Show more reads the next page and keeps both; a list read again keeps as many', async () => {
    const page2 = chat({ id: OTHER, title: 'Older' })
    const t = setup({
      'specs.agentChats.list': (input) => (input.query?.cursor ? { items: [page2, chat()], nextCursor: null } : { items: [chat()], nextCursor: 'c1' }),
    })
    await t.store.load()
    expect(t.calls[0]!.input.query).toEqual({ limit: 30 })
    expect(t.store.snapshot().nextCursor).toBe('c1')
    await t.store.loadMore()
    expect(t.calls[1]!.input.query).toEqual({ limit: 30, cursor: 'c1' })
    expect(t.store.snapshot().chats?.map((c) => c.id)).toEqual([CHAT, OTHER])
    expect(t.store.snapshot().nextCursor).toBeNull()
    await t.store.setShowArchived(true)
    expect(t.calls[2]!.input.query).toEqual({ limit: 30, archived: 'include' })
    expect(t.store.snapshot().showArchived).toBe(true)
    // the same again reads nothing
    await t.store.setShowArchived(true)
    expect(t.calls).toHaveLength(3)
  })
})

describe('a list that cannot be read', () => {
  test('is not a list without chats: it says so until a read answers, and a list that is there stays', async () => {
    let isBroken = true
    const t = setup({ 'specs.agentChats.list': () => (isBroken ? refusal(500, 'internal') : { items: [chat()], nextCursor: null }) })
    await t.store.load()
    expect(t.store.snapshot()).toMatchObject({ chats: [], chatsFailed: true })
    await t.store.load()
    expect(t.store.snapshot().chatsFailed).toBe(true)
    isBroken = false
    await t.store.load()
    expect(t.store.snapshot()).toMatchObject({ chatsFailed: false, problem: null })
    expect(t.store.snapshot().chats).toHaveLength(1)
    isBroken = true
    await t.store.load()
    expect(t.store.snapshot()).toMatchObject({ chatsFailed: false })
    expect(t.store.snapshot().chats).toHaveLength(1)
  })
})

describe('a list that was asked for before something changed here', () => {
  const later = () => {
    let release!: (v: unknown) => void
    const slow = new Promise((r) => (release = r))
    return { slow, release: (items: AgentChat[]) => release({ items, nextCursor: null }) }
  }

  test('a chat that began meanwhile stays in the list: the page never says "No chats yet" beside an open chat', async () => {
    const list = later()
    const t = setup({
      'specs.agentChats.list': () => list.slow,
      'specs.agentChats.create': () => ({ chat: chat({ messageCount: 0 }) }),
      'specs.agentChats.send': () => ({ messageId: A, question: answer({ id: OTHER, role: 'person', status: 'done', text: 'Why?' }), answer: answer() }),
    })
    const reading = t.store.load()
    t.store.setDraft('Why?')
    expect(await t.store.send()).toBe(true)
    expect(t.store.snapshot().chats?.map((c) => c.id)).toEqual([CHAT])
    list.release([chat({ id: '01a2273d-97a2-7000-9e62-0000000000a3', title: 'Before' })])
    await reading
    expect(t.store.snapshot().chats?.map((c) => c.title)).toEqual(['Sign-in', 'Before'])
    expect(t.store.snapshot().chats?.[0]?.streaming).toBe(true)
    t.store.stop()
  })

  test('a chat that was renamed or deleted meanwhile stays so', async () => {
    let list: ReturnType<typeof later> | null = null
    const t = setup({
      'specs.agentChats.list': () => list?.slow ?? { items: [chat(), chat({ id: OTHER, title: 'Other' })], nextCursor: null },
      'specs.agentChats.update': () => ({ chat: chat({ title: 'Renamed' }) }),
      'specs.agentChats.delete': () => undefined,
    })
    await t.store.load()
    list = later()
    const reading = t.store.load()
    await t.store.update(CHAT, { title: 'Renamed' })
    await t.store.remove(OTHER)
    list.release([chat(), chat({ id: OTHER, title: 'Other' })])
    await reading
    expect(t.store.snapshot().chats?.map((c) => c.title)).toEqual(['Renamed'])
    // a list asked for afterwards says what the platform says
    list = null
    await t.store.load()
    expect(t.store.snapshot().chats?.map((c) => c.title)).toEqual(['Sign-in', 'Other'])
  })
})

describe('unread', () => {
  test('a chat opened unread is read while a view shows it; not while no view does', async () => {
    const t = setup({
      'specs.agentChats.list': () => ({ items: [chat({ unread: true })], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ unread: true }), messages: [] }),
      'specs.agentChats.read': () => undefined,
    })
    await t.store.load()
    await t.store.open(CHAT)
    // the drawer is closed: nothing read
    expect(t.routes()).not.toContain('specs.agentChats.read')
    expect(t.store.snapshot().chats?.[0]?.unread).toBe(true)
    // the drawer opens on it
    const release = t.store.attach()
    await settle()
    expect(t.routes().filter((r) => r === 'specs.agentChats.read')).toHaveLength(1)
    expect([t.store.snapshot().chats?.[0]?.unread, t.store.snapshot().current?.unread]).toEqual([false, false])
    release()
    release()
  })

  test("an answer that ends while a view shows the chat is read; with the browser tab hidden, or no view, it is unread", async () => {
    for (const [viewing, visible, read] of [
      [true, true, true],
      [true, false, false],
      [false, true, false],
    ] as const) {
      const t = setup(
        {
          'specs.agentChats.list': () => ({ items: [chat({ streaming: true })], nextCursor: null }),
          'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [answer()] }),
          'specs.agentChats.read': () => undefined,
        },
      )
      await t.store.load()
      const release = viewing ? t.store.attach() : () => {}
      await t.store.open(CHAT)
      await settle()
      // somebody went to another tab a moment ago
      t.visible.now = visible
      t.done(answer({ status: 'done', text: 'Two steps.', seq: 1, finishedAt: '2026-12-19T10:01:00.000Z' }))
      await settle()
      const c = t.store.snapshot().chats![0]!
      expect({ viewing, visible, read: t.routes().includes('specs.agentChats.read'), unread: c.unread, streaming: c.streaming, updatedAt: c.updatedAt }).toEqual({
        viewing,
        visible,
        read,
        unread: !read,
        streaming: false,
        updatedAt: '2026-12-19T10:01:00.000Z',
      })
      release()
      t.store.stop()
    }
  })

  test('an answer that ended at once (no runner) is read while a view shows the chat, and unread otherwise', async () => {
    const Q = '01a2273d-97a2-7000-9e62-0000000000b1'
    for (const viewing of [true, false]) {
      const t = setup({
        'specs.agentChats.list': () => ({ items: [chat()], nextCursor: null }),
        'specs.agentChats.get': () => ({ chat: chat(), messages: [] }),
        'specs.agentChats.send': () => ({
          chat: chat({ unread: true, messageCount: 4 }),
          question: answer({ id: Q, role: 'person', text: 'Why?', status: 'done', finishedAt: AT }),
          answer: answer({ status: 'failed', errorCode: 'runner_unavailable', finishedAt: AT }),
        }),
        'specs.agentChats.read': () => undefined,
      })
      await t.store.load()
      const release = viewing ? t.store.attach() : () => {}
      await t.store.open(CHAT)
      t.store.setDraft('Why?')
      expect(await t.store.send()).toBe(true)
      await settle()
      const c = t.store.snapshot().chats![0]!
      expect({ viewing, read: t.routes().includes('specs.agentChats.read'), unread: c.unread, streaming: c.streaming }).toEqual({ viewing, read: viewing, unread: !viewing, streaming: false })
      release()
      t.store.stop()
    }
  })

  test('a canceled answer leaves the chat as it was', async () => {
    const t = setup({
      'specs.agentChats.list': () => ({ items: [chat({ streaming: true })], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [answer()] }),
    })
    await t.store.load()
    await t.store.open(CHAT)
    await settle()
    t.done(answer({ status: 'canceled', seq: 1, finishedAt: AT }))
    await settle()
    expect(t.store.snapshot().chats![0]!.unread).toBe(false)
    t.store.stop()
  })

  test('a list that was on its way while the chat was marked read does not mark it unread again', async () => {
    let release!: (v: unknown) => void
    const slow = new Promise((r) => (release = r))
    let reads = 0
    const t = setup({
      'specs.agentChats.list': () => (++reads === 1 ? { items: [chat({ unread: true })], nextCursor: null } : slow),
      'specs.agentChats.read': () => undefined,
    })
    await t.store.load()
    const again = t.store.load()
    await t.store.markRead(CHAT)
    release({ items: [chat({ unread: true })], nextCursor: null })
    await again
    expect(t.store.snapshot().chats![0]!.unread).toBe(false)
    // a list asked for after the mark says what the platform says
    await t.store.load()
    expect(t.store.snapshot().chats![0]!.unread).toBe(true)
  })

  test('a list asked for while the mark "read" is on its way does not say "Unread answer" on the chat that is open', async () => {
    let marked!: (v: unknown) => void
    const mark = new Promise((r) => (marked = r))
    const t = setup({
      'specs.agentChats.list': () => ({ items: [chat({ unread: true })], nextCursor: null }),
      'specs.agentChats.read': () => mark,
    })
    await t.store.load()
    const reading = t.store.markRead(CHAT)
    await t.store.load()
    expect(t.store.snapshot().chats![0]!.unread).toBe(false)
    marked(undefined)
    await reading
    // the mark came: from here on the platform says what holds
    await t.store.load()
    expect(t.store.snapshot().chats![0]!.unread).toBe(true)
  })

  test('the open chat with an answer that this page did not see end (asked in another tab) is read again, and marked read', async () => {
    let elsewhere = false
    const t = setup({
      'specs.agentChats.list': () => ({ items: [chat({ unread: elsewhere }), chat({ id: OTHER, unread: true })], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ unread: elsewhere }), messages: elsewhere ? [answer({ status: 'done', text: 'Asked in the other tab', finishedAt: AT })] : [] }),
      'specs.agentChats.read': () => undefined,
    })
    const release = t.store.attach()
    await t.store.load()
    await t.store.open(CHAT)
    elsewhere = true
    await t.store.load()
    await settle()
    const s = t.store.snapshot()
    expect(s.messages.map((m) => m.text)).toEqual(['Asked in the other tab'])
    expect([s.current?.unread, ...s.chats!.map((c) => c.unread)]).toEqual([false, false, true])
    expect(t.calls.filter((c) => c.route === 'specs.agentChats.read').map((c) => c.input.params!.chatId)).toEqual([CHAT])
    // without a view nobody read it: it stays unread
    release()
    await t.store.load()
    await settle()
    expect(t.store.snapshot().chats![0]!.unread).toBe(true)
  })

  test("while a view shows the list and another chat's answer is being written, the list is read again every 5 s", async () => {
    let streaming = true
    const t = setup({ 'specs.agentChats.list': () => ({ items: [chat({ id: OTHER, streaming })], nextCursor: null }) })
    await t.store.load()
    // no view: no timer
    expect(t.timers).toHaveLength(0)
    const release = t.store.attach()
    expect(t.timers.map((x) => x.ms)).toEqual([LIST_POLL_MS])
    t.timers[0]!.fn()
    await settle()
    expect(t.routes()).toEqual(['specs.agentChats.list', 'specs.agentChats.list'])
    expect(t.timers).toHaveLength(2)
    streaming = false
    t.timers[1]!.fn()
    await settle()
    // nothing is written any more: no more reads
    expect(t.timers).toHaveLength(2)
    release()
  })

  test('a list that got no answer is read again, and "No connection" goes with the first read that works', async () => {
    let cut = true
    const t = setup({ 'specs.agentChats.list': () => (cut ? refusal(0, 'timeout') : { items: [chat({ id: OTHER })], nextCursor: null }) })
    const release = t.store.attach()
    await t.store.load()
    expect(t.store.snapshot().problem?.key).toBe('specs.agent.errors.offline')
    expect(t.timers.map((x) => x.ms)).toEqual([LIST_POLL_MS])
    cut = false
    t.timers[0]!.fn()
    await settle()
    expect(t.store.snapshot().problem).toBeNull()
    expect(t.store.snapshot().chats?.map((c) => c.id)).toEqual([OTHER])
    expect(t.timers).toHaveLength(1)
    release()
  })

  test('a list that is read again leaves a problem of something else, and a refusal is not asked again', async () => {
    let refused = true
    const t = setup({ 'specs.agentChats.list': () => (refused ? refusal(403, 'forbidden') : { items: [], nextCursor: null }) })
    const release = t.store.attach()
    await t.store.load()
    expect(t.store.snapshot().problem?.key).toBe('specs.agent.errors.forbidden')
    expect(t.timers).toHaveLength(0)
    const other = { key: 'specs.agent.chat.errors.notQueued', at: 'question' } as const
    t.store.showProblem(other)
    refused = false
    await t.store.load()
    expect(t.store.snapshot().problem).toEqual(other)
    release()
  })
})

describe('Download', () => {
  test("saves the Markdown under the platform's name, asked in the browser's time zone", async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const t = setup(
      {},
      {
        download: () =>
          new Response('# Sign-in\n', { headers: { 'content-type': 'text/markdown', 'content-disposition': `attachment; filename="__.md"; filename*=UTF-8''${encodeURIComponent('登录.md')}` } }),
      },
    )
    expect(await t.store.download(CHAT)).toEqual({ ok: true, problem: null })
    expect(t.calls[0]).toEqual({ route: 'specs.agentChats.export', input: { params: { orgId: ORG, chatId: CHAT }, query: zone ? { timeZone: zone } : {} } } as never)
    expect(t.saved.map((x) => x.name)).toEqual(['登录.md'])
    expect(await t.saved[0]!.text).toBe('# Sign-in\n')
  })

  test('a chat deleted meanwhile says so; nothing is saved; a client that cannot download offers nothing', async () => {
    const t = setup({}, { download: () => new Response('', { status: 404 }) })
    expect(await t.store.download(CHAT)).toEqual({ ok: false, problem: { key: 'specs.agent.chat.errors.chatGone' } })
    expect(t.saved).toEqual([])
    const none = setup({})
    expect(await none.store.download(CHAT)).toEqual({ ok: false, problem: null })
  })
})
