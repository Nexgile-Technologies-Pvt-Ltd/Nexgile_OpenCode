/**
 * SAG-09 step 8: the chat store without React. A question starts a chat once and is sent with an idempotency key; the
 * answer streams from the events route (deltas at their offset, `done` replaces it and closes the stream); a broken
 * stream is opened again with `Last-Event-ID` after 1 s, doubling to 15 s; a gap reads the whole text again; a chat
 * that is gone stops the stream; reads of an older chat never land in the one open now.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat, AgentChatMessage, AgentChatProposal } from '@nexgile/platform-client'
import { changedFeedback, changedHere, PROPOSAL_APPLIED } from '../applied'
import { StreamWay } from '../../../../notifications/stream-way'
import { BREAK_SAID_AFTER_MS, chatTitleOf, createChatStore, RECONNECT_MAX_MS, RECONNECT_MS, STREAM_SILENCE_MS, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000a2'
const Q = '01a2273d-97a2-7000-9e62-0000000000b1'
const A = '01a2273d-97a2-7000-9e62-0000000000b2'
const AT = '2026-12-04T10:00:00.000Z'

const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: CHAT, projectId: PROJECT, title: 'How does sign-in work?', context: null, automation: null, messageCount: 0, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
const message = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: A,
  chatId: CHAT,
  role: 'agent',
  text: '',
  status: 'streaming',
  errorCode: null,
  seq: 0,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: null,
  model: null,
  createdAt: AT,
  finishedAt: null,
  ...over,
})
const question = (text: string) => message({ id: Q, role: 'person', text, status: 'done' })

/** A stream the test writes Server-Sent Events into. */
function sseStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
  const enc = new TextEncoder()
  return {
    body,
    send(event: string, data: unknown, id?: string) {
      controller.enqueue(enc.encode(`${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
    },
    end() {
      controller.close()
    },
  }
}

type Stream = ReturnType<typeof sseStream>
const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 8; i++) await tick()
}

function setup(answers: Record<string, (input: { params?: Record<string, string>; body?: unknown; query?: unknown }, opts?: { idempotencyKey?: string }) => unknown> = {}) {
  const calls: Array<{ route: string; input: unknown; opts?: unknown }> = []
  const streams: Array<{ stream: Stream | Error; lastEventId?: string; signal: AbortSignal }> = []
  const next: Array<Stream | Error> = []
  const timers: Array<{ fn: () => void; ms: number }> = []
  let key = 0
  const client = {
    async call(route: string, input: never, opts?: { idempotencyKey?: string }) {
      calls.push({ route, input, opts })
      const answer = answers[route]
      if (!answer) throw new Error(`no answer for ${route}`)
      const out = answer(input as never, opts)
      if (out instanceof Error || (out && typeof out === 'object' && 'status' in out && 'code' in out)) throw out
      return out
    },
    async events(_route: string, _input: unknown, opts: { signal: AbortSignal; lastEventId?: string }) {
      const stream = next.shift() ?? sseStream()
      streams.push({ stream, signal: opts.signal, ...(opts.lastEventId ? { lastEventId: opts.lastEventId } : {}) })
      if (stream instanceof Error || (stream as unknown as { status?: number }).status) throw stream
      opts.signal.addEventListener('abort', () => {
        try {
          ;(stream as Stream).end()
        } catch {
          // closed already
        }
      })
      return new Response((stream as Stream).body)
    },
  } as unknown as ChatClient
  const way = new StreamWay({ greetedMs: 4_001 })
  const store = createChatStore({
    client,
    orgId: ORG,
    projectId: PROJECT,
    newKey: () => `key-${++key}`,
    way,
    setTimer: (fn, ms) => {
      // LIV-2's watch over the stream (store-progress.test.ts) opens nothing here
      if (ms !== BREAK_SAID_AFTER_MS && ms !== STREAM_SILENCE_MS && ms !== way.times.greetedMs) timers.push({ fn, ms })
      return timers.length
    },
    clearTimer: () => {},
  })
  return { store, calls, streams, next, timers }
}

const sending = (text: string) => ({
  'specs.agentChats.create': () => ({ chat: chat({ title: '' }) }),
  'specs.agentChats.send': () => ({ messageId: A, question: question(text), answer: message() }),
})

describe('asking', () => {
  test('the first question starts the chat, both with their own idempotency key; the answer streams and done ends it', async () => {
    const { store, calls, streams } = setup({ ...sending('How does sign-in work?'), 'specs.agentChats.list': () => ({ items: [], nextCursor: null }) })
    await store.load()
    store.setDraft('How does sign-in work?')
    expect(await store.send()).toBe(true)
    expect(calls.map((c) => c.route)).toEqual(['specs.agentChats.list', 'specs.agentChats.create', 'specs.agentChats.send'])
    expect(calls[1]!.opts).toEqual({ idempotencyKey: 'key-1' })
    expect(calls[2]!.opts).toEqual({ idempotencyKey: 'key-2' })
    expect(calls[2]!.input).toEqual({ params: { orgId: ORG, chatId: CHAT }, body: { text: 'How does sign-in work?' } })
    let s = store.snapshot()
    expect(s.draft).toBe('')
    expect(s.chatId).toBe(CHAT)
    expect(s.chats?.map((c) => [c.id, c.streaming])).toEqual([[CHAT, true]])
    expect(s.messages.map((m) => m.role)).toEqual(['person', 'agent'])

    await settle()
    const stream = streams[0]!.stream as Stream
    stream.send('delta', { messageId: A, seq: 1, offset: 0, text: 'Two ' }, `${A}:1`)
    stream.send('delta', { messageId: A, seq: 2, offset: 4, text: 'steps.' }, `${A}:2`)
    // a delta already applied (a stream opened again) changes nothing
    stream.send('delta', { messageId: A, seq: 2, offset: 0, text: 'X' }, `${A}:2`)
    await settle()
    expect(store.snapshot().messages[1]!.text).toBe('Two steps.')

    stream.send('done', { message: message({ text: 'Two steps.', status: 'done', seq: 2, finishedAt: AT }) })
    await settle()
    s = store.snapshot()
    expect(s.messages[1]!.status).toBe('done')
    expect(s.chats?.[0]!.streaming).toBe(false)
    expect(streams[0]!.signal.aborted).toBe(true)
  })

  test('a question that a button wrote goes out without the signs that hold a name in Arabic in its place on a page, from the box and by itself', async () => {
    const name = 'شركة النور'
    const { store, calls } = setup({ ...sending(`Look at "${name}", 3 rules.`), 'specs.agentChats.list': () => ({ items: [], nextCursor: null }) })
    await store.load()
    store.setDraft(`Look at "\u2068${name}\u2069", 3 rules.`)
    expect(store.snapshot().draft).toBe(`Look at "${name}", 3 rules.`)
    await store.send()
    await store.ask(`\u200e\u2068${name}\u2069, 3 rules.`)
    expect(calls.filter((c) => c.route === 'specs.agentChats.send').map((c) => (c.input as { body: { text: string } }).body.text)).toEqual([`Look at "${name}", 3 rules.`, `${name}, 3 rules.`])
  })

  test('RPO-5.1: what the answer reads of the code moves with a delta, also one without new text; one without it keeps what is known', async () => {
    const { store, streams } = setup({ ...sending('What does billing retry?'), 'specs.agentChats.list': () => ({ items: [], nextCursor: null }) })
    await store.load()
    store.setDraft('What does billing retry?')
    await store.send()
    await settle()
    const stream = streams[0]!.stream as Stream
    const codeRead = (percent: number | null) => ({ main: 5, onDemand: 7, opened: [{ id: Q, fullName: 'acme/billing', state: percent === null ? 'open' : 'opening', step: percent === null ? null : 'cloning', percent, error: null }] })
    stream.send('delta', { messageId: A, seq: 1, offset: 0, text: 'I open it. ', codeRead: codeRead(10) }, `${A}:1`)
    await settle()
    stream.send('delta', { messageId: A, seq: 2, offset: 11, text: '', codeRead: codeRead(60) }, `${A}:2`)
    await settle()
    expect(store.snapshot().messages[1]).toMatchObject({ text: 'I open it. ', codeRead: codeRead(60) })
    stream.send('delta', { messageId: A, seq: 3, offset: 11, text: 'Three times.' }, `${A}:3`)
    // something that is not what an answer read changes nothing of it
    stream.send('delta', { messageId: A, seq: 4, offset: 23, text: '', codeRead: 'all of it' }, `${A}:4`)
    await settle()
    expect(store.snapshot().messages[1]).toMatchObject({ text: 'I open it. Three times.', seq: 4, codeRead: codeRead(60) })
  })

  test('the panel starts its chats on its document; a blank question, or one while an answer streams, is not sent', async () => {
    const calls: string[] = []
    const store = createChatStore({
      client: {
        async call(route: string, input: { body?: unknown }) {
          calls.push(`${route} ${JSON.stringify(input.body ?? null)}`)
          return route === 'specs.agentChats.create' ? { chat: chat() } : { messageId: A, question: question('Why?'), answer: message() }
        },
        async events() {
          return new Response(new ReadableStream())
        },
      } as unknown as ChatClient,
      orgId: ORG,
      projectId: PROJECT,
      documentId: OTHER,
      newKey: () => 'k',
    })
    store.setDraft('   ')
    expect(await store.send()).toBe(false)
    store.setDraft('Why?')
    expect(await store.send()).toBe(true)
    store.setDraft('And?')
    expect(await store.send()).toBe(false)
    expect(calls).toEqual([`specs.agentChats.create {"context":{"kind":"document","documentId":"${OTHER}"}}`, 'specs.agentChats.send {"text":"Why?"}'])
    store.stop()
  })

  test('AGT-1: a question carries the chip; a new chat starts on it without the passage; null starts one on nothing', async () => {
    const bodies: string[] = []
    const made = (title: string) =>
      createChatStore({
        client: {
          async call(route: string, input: { body?: unknown }) {
            bodies.push(`${route} ${JSON.stringify(input.body ?? null)}`)
            return route === 'specs.agentChats.create' ? { chat: chat({ title }) } : { messageId: A, question: question('Why?'), answer: message() }
          },
          async events() {
            return new Response(new ReadableStream())
          },
        } as unknown as ChatClient,
        orgId: ORG,
        projectId: PROJECT,
        documentId: OTHER,
        newKey: () => 'k',
      })
    const selection = { exact: 'Locks for 10', suffix: ' minutes.' }
    const withPassage = made('')
    withPassage.setDraft('Why?')
    expect(await withPassage.send({ context: { kind: 'document', documentId: Q, headingId: 'lockout', selection } })).toBe(true)
    // the chat's title shows at once (the server gives it the same one), not "New chat" until a reload
    expect(withPassage.snapshot().chats?.[0]!.title).toBe('Why?')
    withPassage.stop()
    const onNothing = made('Kept title')
    onNothing.setDraft('And?')
    expect(await onNothing.send({ context: null })).toBe(true)
    expect(onNothing.snapshot().chats?.[0]!.title).toBe('Kept title')
    onNothing.stop()
    expect(bodies).toEqual([
      `specs.agentChats.create {"context":{"kind":"document","documentId":"${Q}","headingId":"lockout"}}`,
      `specs.agentChats.send {"text":"Why?","context":{"kind":"document","documentId":"${Q}","headingId":"lockout","selection":{"exact":"Locks for 10","suffix":" minutes."}}}`,
      'specs.agentChats.create {}',
      'specs.agentChats.send {"text":"And?","context":null}',
    ])
  })

  test("a chat's title holds the question as it was stored: without the personal data hidden on the way", async () => {
    const { store } = setup({ ...sending('Was [IBAN hidden] paid?'), 'specs.agentChats.list': () => ({ items: [], nextCursor: null }) })
    await store.load()
    store.setDraft('Was DE59 6474 3673 4820 9907 88 paid?')
    expect(await store.send()).toBe(true)
    expect(store.snapshot().chats?.[0]!.title).toBe('Was [IBAN hidden] paid?')
    store.stop()
  })

  test("AGT-1: a chat's title from its first question is the server's: one line, 200 characters, never half an emoji", () => {
    expect(chatTitleOf('  How\ndoes\tsign-in   work? ')).toBe('How does sign-in work?')
    expect(chatTitleOf('x'.repeat(250))).toBe('x'.repeat(200))
    expect(chatTitleOf(`${'x'.repeat(199)}😀`)).toBe('x'.repeat(199))
    expect(chatTitleOf('\u0007')).toBe('')
  })

  test('AGT-3.2: a chosen skill goes with the next question only; a refused one stays with its sentence', async () => {
    const skill = { id: OTHER, name: 'review-requirements', title: 'Review requirements', description: null, category: 'requirements' as const, builtin: false }
    const bodies: unknown[] = []
    let refuse: { status: number; code: string; details?: Record<string, unknown> } | null = { status: 404, code: 'not_found', details: { reason: 'skill_not_found' } }
    const { store } = setup({
      'specs.agentChats.create': () => ({ chat: chat({ title: '' }) }),
      'specs.agentChats.send': (input) => {
        bodies.push(input.body)
        return refuse ?? { messageId: A, question: question('Review it'), answer: message() }
      },
    })
    store.chooseSkill(skill)
    store.setDraft('Review it')
    expect(await store.send()).toBe(false)
    expect(store.snapshot().skill).toEqual(skill)
    expect(store.snapshot().draft).toBe('Review it')
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.skillGone')
    refuse = { status: 403, code: 'feature_disabled', details: { flag: 'specs.agent_chat_skills' } }
    expect(await store.send()).toBe(false)
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.skillsOff')
    // choosing again clears the sentence
    store.chooseSkill(skill)
    expect(store.snapshot().problem).toBeNull()
    refuse = null
    expect(await store.send()).toBe(true)
    expect(store.snapshot().skill).toBeNull()
    expect(bodies).toEqual([
      { text: 'Review it', skillId: OTHER },
      { text: 'Review it', skillId: OTHER },
      { text: 'Review it', skillId: OTHER },
    ])
    store.stop()
  })

  test('a refused question keeps the draft and shows its sentence', async () => {
    const { store } = setup({ 'specs.agentChats.create': () => ({ status: 409, code: 'chat_full', details: { max: 200 } }) })
    store.setDraft('One more?')
    expect(await store.send()).toBe(false)
    expect(store.snapshot().draft).toBe('One more?')
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.chatFull')
    expect(store.snapshot().busy).toBe(false)
  })
})

describe('the answer stream', () => {
  test('the first stream names the answer the page follows, so one that ended before the stream was open still ends here', async () => {
    const { store, streams } = setup({ 'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [question('Q'), message()] }) })
    await store.open(CHAT)
    await settle()
    expect(streams.map((s) => s.lastEventId)).toEqual([`${A}:${message().seq}`])
    ;(streams[0]!.stream as Stream).send('done', { message: message({ status: 'done', text: 'Quick.', seq: message().seq + 1 }) }, `${A}:${message().seq + 1}`)
    await settle()
    expect(store.snapshot().messages[1]).toMatchObject({ status: 'done', text: 'Quick.' })
    expect(streams[0]!.signal.aborted).toBe(true)
    store.stop()
  })

  test('a break opens it again with Last-Event-ID after 1 s, doubling to 15 s', async () => {
    const { store, streams, timers } = setup({ 'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [question('Q'), message({ text: 'Ab', seq: 3 })] }) })
    await store.open(CHAT)
    await settle()
    const first = streams[0]!.stream as Stream
    first.send('delta', { messageId: A, seq: 4, offset: 2, text: 'c' }, `${A}:4`)
    first.end()
    await settle()
    expect(store.snapshot().messages[1]!.text).toBe('Abc')
    expect(timers.map((t) => t.ms)).toEqual([RECONNECT_MS])
    timers[0]!.fn()
    await settle()
    expect(streams[1]!.lastEventId).toBe(`${A}:4`)
    // the stream answered, so the delay starts again at 1 s
    ;(streams[1]!.stream as Stream).end()
    await settle()
    expect(timers.map((t) => t.ms)).toEqual([RECONNECT_MS, RECONNECT_MS])
    store.stop()
  })

  test('a stream that keeps failing waits longer each time, up to 15 s', async () => {
    const { store, next, timers } = setup({ 'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [message()] }) })
    for (let i = 0; i < 7; i++) next.push(Object.assign(new Error('network'), { status: 0, code: 'network' }) as never)
    await store.open(CHAT)
    await settle()
    for (let i = 0; i < 6; i++) {
      timers.at(-1)!.fn()
      await settle()
    }
    expect(timers.map((t) => t.ms)).toEqual([1_000, 2_000, 4_000, 8_000, RECONNECT_MAX_MS, RECONNECT_MAX_MS, RECONNECT_MAX_MS])
    store.stop()
  })

  test('a delta past the text read so far is a gap: the stream is opened again at what the page has, for the whole text', async () => {
    const { store, streams } = setup({ 'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [message({ text: 'Ab', seq: 3 })] }) })
    await store.open(CHAT)
    await settle()
    ;(streams[0]!.stream as Stream).send('delta', { messageId: A, seq: 5, offset: 9, text: 'z' }, `${A}:5`)
    await settle()
    expect(streams[0]!.signal.aborted).toBe(true)
    expect(streams).toHaveLength(2)
    expect(streams[1]!.lastEventId).toBe(`${A}:3`)
    ;(streams[1]!.stream as Stream).send('delta', { messageId: A, seq: 5, offset: 0, text: 'Abcdefghiz' }, `${A}:5`)
    await settle()
    expect(store.snapshot().messages[0]!.text).toBe('Abcdefghiz')
    store.stop()
  })

  test('a chat that is gone stops the stream and says so; nothing streams: no stream at all', async () => {
    const gone = setup({ 'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [message()] }) })
    gone.next.push({ status: 404, code: 'not_found' } as never)
    await gone.store.open(CHAT)
    await settle()
    expect(gone.timers).toHaveLength(0)
    expect(gone.store.snapshot().problem?.key).toBe('specs.agent.chat.errors.chatGone')

    const quiet = setup({ 'specs.agentChats.get': () => ({ chat: chat(), messages: [question('Q'), message({ status: 'done', text: 'A.' })] }) })
    await quiet.store.open(CHAT)
    await settle()
    expect(quiet.streams).toHaveLength(0)
  })

  test('an answer this page has not read (another tab asked) reads the chat again', async () => {
    let reads = 0
    const { store, streams } = setup({
      'specs.agentChats.get': () => (++reads === 1 ? { chat: chat({ streaming: true }), messages: [message({ id: OTHER })] } : { chat: chat({ streaming: true }), messages: [message({ id: OTHER, status: 'done' }), message()] }),
    })
    await store.open(CHAT)
    await settle()
    ;(streams[0]!.stream as Stream).send('delta', { messageId: A, seq: 1, offset: 0, text: 'Hi' })
    await settle()
    expect(reads).toBe(2)
    expect(store.snapshot().messages.map((m) => m.id)).toEqual([OTHER, A])
    store.stop()
  })
})

describe('the open chat', () => {
  test('a slow read of an older chat never lands in the one open now', async () => {
    let release!: () => void
    const { store } = setup({
      'specs.agentChats.get': (input) =>
        input.params?.chatId === OTHER
          ? new Promise((r) => (release = () => r({ chat: chat({ id: OTHER }), messages: [message({ id: Q, chatId: OTHER, status: 'done', text: 'old' })] })))
          : { chat: chat(), messages: [message({ status: 'done', text: 'new' })] },
    })
    const slow = store.open(OTHER)
    await store.open(CHAT)
    release()
    await slow
    expect(store.snapshot().chatId).toBe(CHAT)
    expect(store.snapshot().messages.map((m) => m.text)).toEqual(['new'])
  })

  test('cancel replaces the answer and closes the stream; delete forgets the chat and opens a new one', async () => {
    const { store, streams, calls } = setup({
      'specs.agentChats.list': () => ({ items: [chat({ streaming: true }), chat({ id: OTHER })], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [question('Q'), message({ text: 'Par' })] }),
      'specs.agentChats.cancel': () => ({ canceled: true, message: message({ text: 'Par', status: 'canceled', finishedAt: AT }) }),
      'specs.agentChats.delete': () => ({}),
    })
    await store.load()
    await store.open(CHAT)
    await settle()
    await store.cancel()
    expect(store.snapshot().messages[1]!.status).toBe('canceled')
    expect(store.snapshot().chats?.[0]!.streaming).toBe(false)
    expect(streams[0]!.signal.aborted).toBe(true)
    expect(await store.remove(CHAT)).toBe(true)
    expect(store.snapshot().chats?.map((c) => c.id)).toEqual([OTHER])
    expect(store.snapshot().chatId).toBeNull()
    expect(store.snapshot().messages).toEqual([])
    expect(calls.at(-1)!.input).toEqual({ params: { orgId: ORG, chatId: CHAT } })
  })

  test('a chat deleted in another tab: each call in it says so in the words of a chat, and the question stays in the box', async () => {
    const GONE = { status: 404, code: 'not_found' }
    const open = async (messages: AgentChatMessage[]) => {
      const t = setup({
        'specs.agentChats.get': () => ({ chat: chat({ streaming: messages.at(-1)!.status === 'streaming' }), messages }),
        'specs.agentChats.send': () => GONE,
        'specs.agentChats.cancel': () => GONE,
        'specs.agentChats.delete': () => GONE,
      })
      await t.store.open(CHAT)
      await settle()
      expect(t.store.snapshot().problem).toBeNull()
      return t.store
    }
    const inQuestion = { key: 'specs.agent.chat.errors.chatGone', at: 'question' }
    const quiet = await open([question('Q'), message({ status: 'done', text: 'A.' })])
    quiet.setDraft('And then?')
    expect(await quiet.send()).toBe(false)
    expect(quiet.snapshot().problem).toEqual(inQuestion as never)
    expect(quiet.snapshot().draft).toBe('And then?')
    const again = await open([question('Q'), message({ status: 'done', text: 'A.' })])
    expect(await again.ask('Fix it.')).toBe(false)
    expect(again.snapshot().problem).toEqual(inQuestion as never)
    const card = await open([question('Q'), message({ status: 'done', text: 'Two fit.' })])
    expect(await card.answer({ messageId: A, answers: [{ questionId: 'q1', optionId: 'a' }] })).toBe(false)
    expect(card.snapshot().problem).toEqual(inQuestion as never)
    const running = await open([question('Q'), message({ text: 'Par' })])
    await running.cancel()
    expect(running.snapshot().problem).toEqual(inQuestion as never)
    const deleted = await open([question('Q'), message({ status: 'done', text: 'A.' })])
    // to delete it is what was wanted, so there is nothing to say
    expect(await deleted.remove(CHAT)).toBe(true)
    expect(deleted.snapshot()).toMatchObject({ problem: null, chatId: null, messages: [] })
  })

  test('a first question refused with 404 is not a chat that is gone: there is none yet', async () => {
    const { store } = setup({ 'specs.agentChats.create': () => ({ status: 404, code: 'not_found' }) })
    store.setDraft('How does sign-in work?')
    expect(await store.send()).toBe(false)
    expect(store.snapshot().problem).toEqual({ key: 'specs.agent.errors.gone', at: 'question' })
    expect(store.snapshot().draft).toBe('How does sign-in work?')
  })

  test('apply sends the proposal with an idempotency key and puts the applied answer in place', async () => {
    const proposal = { id: 'p1', kind: 'suggestion' as const, documentId: OTHER, documentTitle: 'Requirements', summary: 'Say two steps', changes: [{ find: 'one step', replace: 'two steps' }], applied: null }
    const applied = { ...proposal, applied: { at: AT, suggestionIds: [Q], skipped: 0 } }
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [proposal] })] }),
      'specs.agentChats.apply': () => ({ message: message({ status: 'done', proposals: [applied] }), proposal: applied }),
    })
    await store.open(CHAT)
    expect(await store.apply(A, 'p1')).toEqual(applied)
    expect(calls.at(-1)).toEqual({ route: 'specs.agentChats.apply', input: { params: { orgId: ORG, chatId: CHAT, messageId: A }, body: { proposalId: 'p1' } }, opts: { idempotencyKey: 'key-1' } })
    expect(store.snapshot().messages[0]!.proposals[0]!.applied?.suggestionIds).toEqual([Q])
  })

  test('Take back sends the card and shows what stayed; refused, the sentence stands at the card and the card stays as it was', async () => {
    const applied = { id: 'p1', kind: 'work_items' as const, summary: 'Create the work', specId: null, items: [{ title: 'One' }], applied: { at: AT, backUntil: AT, workItems: [{ id: Q, key: 'AGT-9' }] } }
    const back = { ...applied, applied: null, takenBack: { at: AT, gone: 0, stays: [{ id: Q, name: 'AGT-9' }] } }
    let late = true
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [applied] })] }),
      'specs.agentChats.takeBack': () => (late ? { status: 409, code: 'conflict', details: { reason: 'not_kept' } } : { message: message({ status: 'done', proposals: [back] }), proposal: back }),
    })
    await store.open(CHAT)
    expect(await store.takeBack(A, 'p1')).toBeNull()
    expect(store.snapshot().problem).toEqual({ key: 'specs.agent.chat.errors.notKept', at: { messageId: A, proposalId: 'p1' } })
    expect(store.snapshot().messages[0]!.proposals[0]!.applied).not.toBeNull()
    late = false
    expect(await store.takeBack(A, 'p1')).toEqual(back)
    expect(calls.at(-1)).toMatchObject({ route: 'specs.agentChats.takeBack', input: { params: { orgId: ORG, chatId: CHAT, messageId: A }, body: { proposalId: 'p1' } } })
    expect(store.snapshot()).toMatchObject({ busy: false, problem: null })
    expect(store.snapshot().messages[0]!.proposals[0]!).toMatchObject({ applied: null, takenBack: { stays: [{ name: 'AGT-9' }] } })
  })

  test('an applied change to a theme is said on the window, so the open theme’s page reads it again; a refused one is not', async () => {
    const proposal = { id: 'p1', kind: 'feedback' as const, summary: 'A draft', change: { tool: 'update_feedback_theme' as const, theme: { id: Q, number: 1, title: 'Refund reasons' }, fields: {} }, reason: null, applied: null }
    const applied = { ...proposal, applied: { at: AT } }
    let refused = true
    const { store } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [proposal as never] })] }),
      'specs.agentChats.apply': () => (refused ? { status: 403, code: 'forbidden' } : { message: message({ status: 'done', proposals: [applied as never] }), proposal: applied }),
    })
    const heard: Event[] = []
    const before = globalThis.window
    const page = new EventTarget()
    page.addEventListener(PROPOSAL_APPLIED, (event) => void heard.push(event))
    globalThis.window = page as never
    try {
      await store.open(CHAT)
      await store.apply(A, 'p1')
      expect(heard).toEqual([])
      refused = false
      await store.apply(A, 'p1')
    } finally {
      globalThis.window = before
    }
    expect(heard.map((event) => [changedFeedback(event, ORG), changedFeedback(event, OTHER)])).toEqual([[true, false]])
    expect(heard.map((event) => [changedHere(event, ORG), changedHere(event, OTHER)])).toEqual([[true, false]])
  })

  test('AGT-2.2: a confirmed move or delete sends confirm: true; refused without it, the sentence says to confirm', async () => {
    const proposal = { id: 'p1', kind: 'delete' as const, summary: 'A duplicate', target: { type: 'work_item' as const, id: Q, label: 'AGT-7 Lock' }, applied: null }
    const applied = { ...proposal, applied: { at: AT } }
    let confirmed = false
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [proposal] })] }),
      'specs.agentChats.apply': () => (confirmed ? { message: message({ status: 'done', proposals: [applied] }), proposal: applied } : { status: 409, code: 'confirmation_required', details: { kind: 'delete' } }),
    })
    await store.open(CHAT)
    expect(await store.apply(A, 'p1')).toBeNull()
    expect(calls.at(-1)!.input).toEqual({ params: { orgId: ORG, chatId: CHAT, messageId: A }, body: { proposalId: 'p1' } })
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.confirmationRequired')
    expect(store.snapshot().busy).toBe(false)
    confirmed = true
    expect(await store.apply(A, 'p1', true)).toEqual(applied)
    expect(calls.at(-1)!.input).toEqual({ params: { orgId: ORG, chatId: CHAT, messageId: A }, body: { proposalId: 'p1', confirm: true } })
    expect(store.snapshot().problem).toBeNull()
    expect(store.snapshot().messages[0]!.proposals[0]!.applied).toEqual({ at: AT })
  })

  test("AGT-2.2: a refused apply shows the change's own sentence (the role, a target gone), not the agent job's", async () => {
    const proposal = { id: 'p1', kind: 'rename' as const, summary: 'Clearer', target: { type: 'work_item' as const, id: Q, label: 'AGT-7 Lock' }, title: 'Lock it', applied: null }
    let answer: unknown = { status: 403, code: 'forbidden' }
    const { store } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [proposal] })] }),
      'specs.agentChats.apply': () => answer,
    })
    await store.open(CHAT)
    expect(await store.apply(A, 'p1')).toBeNull()
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.applyForbidden')
    answer = { status: 404, code: 'not_found' }
    await store.apply(A, 'p1')
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.applyGone')
    expect(store.snapshot().messages[0]!.proposals[0]!.applied).toBeNull()
  })
})

describe('TST-2.1: the rights Create drafts needs', () => {
  const cases = {
    id: 'p1',
    kind: 'test_cases' as const,
    summary: 'Cases for sign-in',
    specId: OTHER,
    specTitle: 'Sign-in',
    cases: [{ title: 'Lock after five tries', steps: [{ action: 'Try six times', expected: 'Refused' }], criteria: ['1.1'] }],
    applied: null,
  }
  const listed = (allowed: string[]) => ({ items: [], groups: null, nextCursor: null, counts: { draft: 0, active: 0, deprecated: 0 }, allowed })

  test('read once, only when the open chat shows test cases: an editor gets Create drafts, a commenter does not', async () => {
    let allowed = ['tests.read', 'tests.comment', 'tests.write']
    const { store, calls } = setup({
      'specs.agentChats.get': (input) => ({ chat: chat({ id: input.params!.chatId! }), messages: input.params!.chatId === CHAT ? [message({ status: 'done', proposals: [cases] })] : [message({ status: 'done' })] }),
      'specs.testCases.list': () => listed(allowed),
    })
    await store.open(OTHER)
    await settle()
    // no test cases shown: nothing read
    expect(calls.filter((c) => c.route === 'specs.testCases.list')).toHaveLength(0)
    expect(store.snapshot().testsWrite).toBeNull()
    await store.open(CHAT)
    await settle()
    expect(calls.filter((c) => c.route === 'specs.testCases.list')).toEqual([{ route: 'specs.testCases.list', input: { params: { orgId: ORG, projectId: PROJECT }, query: { limit: 1, groupBy: 'none' } }, opts: undefined }])
    expect(store.snapshot().testsWrite).toBe(true)
    // opened again: not read again
    allowed = ['tests.read', 'tests.comment']
    await store.open(OTHER)
    await store.open(CHAT)
    await settle()
    expect(calls.filter((c) => c.route === 'specs.testCases.list')).toHaveLength(1)

    const commenter = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [cases] })] }),
      'specs.testCases.list': () => listed(['tests.read', 'tests.comment']),
    })
    await commenter.store.open(CHAT)
    await settle()
    expect(commenter.store.snapshot().testsWrite).toBe(false)
  })

  test('a failed read (the Tests module off, the network) leaves Create drafts hidden without claiming a missing role', async () => {
    const { store } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [cases] })] }),
      'specs.testCases.list': () => ({ status: 403, code: 'feature_disabled' }),
    })
    await store.open(CHAT)
    await settle()
    expect(store.snapshot().testsWrite).toBeNull()
  })

  test('Create drafts refused for the role (it changed meanwhile) hides the button; another refusal keeps it', async () => {
    let answer: unknown = { status: 409, code: 'proposal_applied' }
    const { store } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [cases] })] }),
      'specs.testCases.list': () => listed(['tests.read', 'tests.write']),
      'specs.agentChats.apply': () => answer,
    })
    await store.open(CHAT)
    await settle()
    expect(store.snapshot().testsWrite).toBe(true)
    expect(await store.apply(A, 'p1')).toBeNull()
    expect(store.snapshot().testsWrite).toBe(true)
    answer = { status: 403, code: 'forbidden' }
    expect(await store.apply(A, 'p1')).toBeNull()
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.applyForbidden')
    expect(store.snapshot().testsWrite).toBe(false)
    expect(store.snapshot().busy).toBe(false)
  })

  test('made: the answer in place with the keys of the cases', async () => {
    const applied = { ...cases, applied: { at: AT, testCases: [{ id: Q, number: 7 }] } }
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [cases] })] }),
      'specs.testCases.list': () => listed(['tests.read', 'tests.write']),
      'specs.agentChats.apply': () => ({ message: message({ status: 'done', proposals: [applied] }), proposal: applied }),
    })
    await store.open(CHAT)
    await settle()
    expect(await store.apply(A, 'p1')).toEqual(applied)
    expect(calls.at(-1)!.input).toEqual({ params: { orgId: ORG, chatId: CHAT, messageId: A }, body: { proposalId: 'p1' } })
    expect(store.snapshot().messages[0]!.proposals[0]!.applied?.testCases).toEqual([{ id: Q, number: 7 }])
  })
})

describe('WI-1: a proposal applied in another tab', () => {
  test('Create answers 409 proposal_applied: the chat is read again, the proposal shows what was made, and the sentence stays', async () => {
    const items: AgentChatProposal = { id: 'p1', kind: 'work_items', summary: 'Items', specId: null, items: [{ title: 'Made elsewhere' }], applied: null }
    const made: AgentChatProposal = { ...items, applied: { at: AT, workItems: [{ id: Q, key: 'SHOP-1' }] } }
    let stored = items
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [stored] })] }),
      'specs.agentChats.apply': () => ({ status: 409, code: 'proposal_applied' }),
    })
    await store.open(CHAT)
    await settle()
    expect(store.snapshot().messages[0]!.proposals[0]!.applied).toBeNull()
    // the other tab pressed Create
    stored = made
    expect(await store.apply(A, 'p1')).toBeNull()
    expect(calls.filter((c) => c.route === 'specs.agentChats.get')).toHaveLength(2)
    expect(store.snapshot().messages[0]!.proposals[0]!.applied?.workItems).toEqual([{ id: Q, key: 'SHOP-1' }])
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.proposalApplied')
    // it belongs to the proposal whose button was pressed, not to the whole chat
    expect(store.snapshot().problem?.at).toEqual({ messageId: A, proposalId: 'p1' })
    expect(store.snapshot().busy).toBe(false)
  })

  test('another refusal (the role) is not read again', async () => {
    const items: AgentChatProposal = { id: 'p1', kind: 'work_items', summary: 'Items', specId: null, items: [{ title: 'Never' }], applied: null }
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [message({ status: 'done', proposals: [items] })] }),
      'specs.agentChats.apply': () => ({ status: 403, code: 'forbidden' }),
    })
    await store.open(CHAT)
    await settle()
    expect(await store.apply(A, 'p1')).toBeNull()
    expect(calls.filter((c) => c.route === 'specs.agentChats.get')).toHaveLength(1)
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.applyForbidden')
  })
})

describe('GRN-2: the Questions card', () => {
  const QUESTIONS: NonNullable<AgentChatMessage['questions']> = [{ id: 'q1', kind: 'choice', text: 'Which database?', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'a', other: false }]
  const CARD = message({ id: A, status: 'done', text: 'Two designs fit.', questions: QUESTIONS, finishedAt: AT })
  const REPLY = '01a2273d-97a2-7000-9e62-0000000000c1'
  const NEXT = '01a2273d-97a2-7000-9e62-0000000000c2'
  const answers = { messageId: A, answers: [{ questionId: 'q1', optionId: 'a' }] }
  const sentAnswers = () => ({ messageId: REPLY, question: message({ id: REPLY, role: 'person', status: 'done', text: 'My answers to your questions: …', answers: { ...answers, skipped: false } }), answer: message({ id: NEXT }) })

  test('an answer that ends with a card marks its chat as waiting for input', async () => {
    const { store, streams } = setup({
      'specs.agentChats.list': () => ({ items: [chat({ streaming: true })], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ streaming: true }), messages: [question('Design it.'), message()] }),
    })
    await store.load()
    await store.open(CHAT)
    await settle()
    ;(streams[0]!.stream as Stream).send('done', { message: CARD })
    await settle()
    expect(store.snapshot().chats?.map((c) => [c.streaming, c.needsInput])).toEqual([[false, true]])
  })

  test('Submit sends the answers with a key of its own; the reply and the next answer come in, and the chat no longer waits', async () => {
    const { store, calls } = setup({
      'specs.agentChats.list': () => ({ items: [chat({ needsInput: true })], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ needsInput: true }), messages: [question('Design it.'), CARD] }),
      'specs.agentChats.send': () => sentAnswers(),
    })
    await store.load()
    await store.open(CHAT)
    store.setDraft('a question typed meanwhile')
    expect(await store.answer(answers)).toBe(true)
    expect(calls.at(-1)).toEqual({ route: 'specs.agentChats.send', input: { params: { orgId: ORG, chatId: CHAT }, body: { answers } }, opts: { idempotencyKey: 'key-1' } })
    const s = store.snapshot()
    expect(s.messages.map((m) => m.id)).toEqual([Q, A, REPLY, NEXT])
    expect(s.chats?.map((c) => [c.streaming, c.needsInput, c.title])).toEqual([[true, false, 'How does sign-in work?']])
    // the question box keeps what the person typed
    expect(s.draft).toBe('a question typed meanwhile')
    expect(s.busy).toBe(false)
  })

  test('a double press sends once: the second waits for the first, and nothing is sent while an answer streams', async () => {
    let release!: () => void
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [question('Design it.'), CARD] }),
      'specs.agentChats.send': () => new Promise((r) => (release = () => r(sentAnswers()))),
    })
    await store.open(CHAT)
    const first = store.answer(answers)
    expect(await store.answer({ messageId: A, skipped: true })).toBe(false)
    release()
    expect(await first).toBe(true)
    expect(calls.filter((c) => c.route === 'specs.agentChats.send')).toHaveLength(1)
    // the next answer streams now: a skip waits too
    expect(await store.answer({ messageId: A, skipped: true })).toBe(false)
    expect(calls.filter((c) => c.route === 'specs.agentChats.send')).toHaveLength(1)
  })

  test('answered meanwhile in another tab: the sentence says so, and the chat is read again to show what was sent', async () => {
    let reads = 0
    const answered = message({ id: REPLY, role: 'person', status: 'done', text: 'I skipped your questions.', answers: { messageId: A, skipped: true, answers: [] } })
    const { store } = setup({
      'specs.agentChats.get': () => (++reads === 1 ? { chat: chat({ needsInput: true }), messages: [question('Design it.'), CARD] } : { chat: chat({ needsInput: false }), messages: [question('Design it.'), CARD, answered, message({ id: NEXT, status: 'done', text: 'Going on.', finishedAt: AT })] }),
      'specs.agentChats.send': () => ({ status: 409, code: 'questions_closed' }),
    })
    await store.open(CHAT)
    expect(await store.answer(answers)).toBe(false)
    const s = store.snapshot()
    expect(reads).toBe(2)
    expect(s.problem?.key).toBe('specs.agent.chat.errors.questionsClosed')
    expect(s.messages.map((m) => m.id)).toEqual([Q, A, REPLY, NEXT])
    expect(s.busy).toBe(false)
  })

  test('GRN-3.1: answered in another tab whose next turn still runs: the sentence says so, and the chat is read again', async () => {
    let reads = 0
    const answered = message({ id: REPLY, role: 'person', status: 'done', text: 'My answers to your questions: …', answers: { messageId: A, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }] } })
    const { store } = setup({
      'specs.agentChats.get': () => (++reads === 1 ? { chat: chat({ needsInput: true }), messages: [question('Design it.'), CARD] } : { chat: chat({ needsInput: false }), messages: [question('Design it.'), CARD, answered, message({ id: NEXT, status: 'streaming', text: '' })] }),
      'specs.agentChats.send': () => ({ status: 409, code: 'turn_in_progress' }),
    })
    await store.open(CHAT)
    expect(await store.answer({ messageId: A, skipped: true })).toBe(false)
    const s = store.snapshot()
    expect(reads).toBe(2)
    expect(s.problem?.key).toBe('specs.agent.chat.errors.turnInProgress')
    expect(s.messages.map((m) => m.id)).toEqual([Q, A, REPLY, NEXT])
    store.stop()
  })

  test('another refusal (the chat switched off) keeps the card open with its sentence; nothing is read again', async () => {
    let reads = 0
    const { store } = setup({
      'specs.agentChats.get': () => (reads++, { chat: chat(), messages: [question('Design it.'), CARD] }),
      'specs.agentChats.send': () => ({ status: 403, code: 'feature_disabled' }),
    })
    await store.open(CHAT)
    expect(await store.answer(answers)).toBe(false)
    expect([reads, store.snapshot().problem?.key, store.snapshot().messages.length]).toEqual([1, 'specs.agent.chat.errors.featureDisabled', 2])
  })
})

describe('DPH-5: the check of an answer\'s pages', () => {
  const depth = (state: 'working' | 'done', added = 0) => ({ id: OTHER, state, reason: null, pages: 1, requirements: 3, added, changed: 0, questions: 0, told: 0, missing: 0, notLooked: 0, costUsd: null, startedAt: AT, endedAt: null })

  test('where it is goes to its answer only; the chat read again keeps what stands in the box and the problem that shows', async () => {
    let reads = 0
    const { store } = setup({ 'specs.agentChats.get': () => ({ chat: chat(), messages: [question('Write it.'), message({ status: 'done', text: `Read ${++reads}`, finishedAt: AT })] }) })
    await store.readAgain()
    expect(reads).toBe(0)
    await store.open(CHAT)
    store.putDepth(A, depth('working', 2))
    store.putDepth('gone', depth('done'))
    expect(store.snapshot().messages.map((m) => m.depth?.added)).toEqual([undefined, 2])
    store.setDraft('And then')
    store.showProblem({ key: 'specs.agent.chat.errors.featureDisabled' })
    await store.readAgain()
    const s = store.snapshot()
    expect([reads, s.messages[1]!.text, s.draft, s.problem?.key]).toEqual([2, 'Read 2', 'And then', 'specs.agent.chat.errors.featureDisabled'])
    store.stop()
    store.putDepth(A, depth('done'))
    await store.readAgain()
    expect([reads, store.snapshot().messages[1]!.depth]).toEqual([2, undefined])
  })
})
