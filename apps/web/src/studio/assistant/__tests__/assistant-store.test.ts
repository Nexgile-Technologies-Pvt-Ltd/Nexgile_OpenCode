/**
 * The chat with the assistant without a page (STU-3): what it asks the service and when, the answer while it is written, and what it shows
 * when something was too slow, was lost, or came in another order. In a browser: apps/web/e2e/studio/assistant.e2e.ts.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { StudioDraft } from '@nexgile/platform-client'
import type { RestOptions } from '../../../notifications/out-of-sight'
import { StreamWay, type WayTimes } from '../../../notifications/stream-way'
import { AssistantStore, writtenNow, type AssistantClient } from '../assistant-store'
import { assistant, CHAT, draft, idOf, message, summary, writing } from './made-up'

const ORG = idOf(1)
const PROJECT = idOf(2)
const OTHER = idOf(101)
const error = (status: number, code: string, details: Record<string, unknown> = {}) => Object.assign(new Error(code), { status, code, details })

interface Call {
  route: string
  chatId: string | undefined
  body: unknown
  key: string | undefined
}
type Answer = unknown | ((call: Call) => unknown)

const stores: AssistantStore[] = []
afterEach(() => { for (const store of stores.splice(0)) store.end() })

/** Answers by the last word of the route. What the test changes in `answers` counts from the next call on. */
function setUp(answers: Record<string, Answer> = {}, times: Partial<WayTimes> = {}, unseen: RestOptions = {}) {
  const calls: Call[] = []
  const streams: { chatId: string; from: string | undefined; send(event: string, data: unknown): void; end(): void; signal: AbortSignal }[] = []
  const world: Record<string, Answer> = { get: assistant(), chat: { chat: summary(), messages: [] }, draft: { draft: null }, events: null, ...answers }
  const client = {
    async call(route: string, { params, body }: { params: { chatId?: string }; body?: unknown }, options?: { idempotencyKey?: string }) {
      const call = { route: route.replace('studio.assistant.', ''), chatId: params.chatId, body, key: options?.idempotencyKey }
      calls.push(call)
      const answer = world[call.route]
      const value = await (typeof answer === 'function' ? answer(call) : answer)
      if (value instanceof Error) throw value
      return value
    },
    async events(_route: string, { params }: { params: { chatId: string } }, { signal, lastEventId }: { signal: AbortSignal; lastEventId?: string }) {
      if (world.events instanceof Error) throw world.events
      let to!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start: (controller) => { to = controller } })
      streams.push({ chatId: params.chatId, from: lastEventId, signal, send: (event, data) => to.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)), end: () => to.close() })
      return { body }
    },
  } as unknown as AssistantClient
  const missed: { chatId: string | null; why: string }[] = []
  const store = new AssistantStore(client, ORG, PROJECT, (why, chatId) => missed.push({ chatId, why: (why as Error).message }), new StreamWay(times), unseen)
  stores.push(store)
  return { store, world, calls, streams, missed, now: () => store.getSnapshot(), asked: () => calls.splice(0).map(({ route }) => route) }
}
/** Until everything that is on its way has arrived. */
const settled = async () => { for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }
const until = async (isTrue: () => boolean) => {
  const end = Date.now() + 5_000
  while (!isTrue()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
/** A promise that the test answers when it wants to. */
const later = <T,>() => Promise.withResolvers<T>()

describe('opening a chat', () => {
  test('reads its messages and its draft; the same chat again asks nothing, and a new chat has neither', async () => {
    const { store, now, asked } = setUp({ chat: { chat: summary(), messages: [message(1, 'person', { text: 'Hello' })] }, draft: { draft: draft() } })
    store.open(CHAT)
    expect(now()).toMatchObject({ chatId: CHAT, chat: null, draft: null })
    await settled()
    expect(asked().sort()).toEqual(['chat', 'draft'])
    expect([now().chat?.messages.length, now().draft?.revision]).toEqual([1, 3])
    store.open(CHAT)
    await settled()
    expect(asked()).toEqual([])
    store.open(null)
    expect(now()).toMatchObject({ chatId: null, chat: null, draft: null })
  })
  test('the slow answer about the chat before does not come into the one that is open now', async () => {
    const [slowChat, slowDraft] = [later<unknown>(), later<unknown>()]
    const { store, now } = setUp({
      chat: ({ chatId }: Call) => (chatId === CHAT ? slowChat.promise : { chat: summary({ id: OTHER, title: 'Other' }), messages: [] }),
      draft: ({ chatId }: Call) => (chatId === CHAT ? slowDraft.promise : { draft: null }),
    })
    store.open(CHAT)
    store.open(OTHER)
    await settled()
    slowChat.resolve({ chat: summary(), messages: [message(1, 'person')] })
    slowDraft.resolve({ draft: draft() })
    await settled()
    expect([now().chat?.chat.title, now().chat?.messages.length, now().draft]).toEqual(['Other', 0, null])
  })
  test('a failed read keeps what was there and says so, and the next one that works takes the problem away', async () => {
    const { store, world, now } = setUp({ chat: { chat: summary(), messages: [message(1, 'person')] } })
    store.open(CHAT)
    await settled()
    const works = world.chat
    world.chat = error(500, 'internal')
    await store.readChat()
    expect([now().chat?.messages.length, (now().chatError as Error).message]).toEqual([1, 'internal'])
    world.chat = works
    await store.readChat()
    expect(now().chatError).toBeNull()
  })
})

describe('the answer while it is written', () => {
  const open = async (more: Record<string, Answer> = {}, times: Partial<WayTimes> = {}, unseen: RestOptions = {}) => {
    const all = setUp({ chat: { chat: summary({ busy: true }), messages: [message(1, 'person', { text: 'Go' }), writing(2, { text: 'The', seq: 4 })] }, get: assistant({ chats: [summary({ busy: true })] }), ...more }, times, unseen)
    void all.store.readAbout()
    all.store.open(CHAT)
    await settled()
    all.asked()
    return { ...all, text: () => all.now().chat?.messages.at(-1)?.text }
  }
  test('is followed from where the page is; each piece goes to its place, and the end closes the stream and reads the draft', async () => {
    const { store, world, streams, now, asked, text } = await open()
    const [stream] = streams
    expect([streams.length, stream!.from]).toEqual([1, `${idOf(2)}:4`])
    stream!.send('delta', { messageId: idOf(2), seq: 5, offset: 3, text: ' order' })
    stream!.send('delta', { messageId: idOf(2), seq: 6, offset: 9, text: ' is paid' })
    await settled()
    expect(text()).toBe('The order is paid')
    // The same piece again, as after a new stream
    stream!.send('delta', { messageId: idOf(2), seq: 6, offset: 9, text: ' is paid' })
    await settled()
    expect([text(), asked()]).toEqual(['The order is paid', []])
    world.draft = { draft: draft() }
    world.get = assistant({ chats: [summary({ draftFiles: 2 })] })
    stream!.send('done', { message: message(2, 'assistant', { text: 'The order is paid.', seq: 7 }) })
    await settled()
    expect([text(), stream!.signal.aborted, asked().sort(), now().draft?.revision, now().chat?.chat.busy, now().about?.chats[0]?.draftFiles]).toEqual(['The order is paid.', true, ['draft', 'get'], 3, false, 2])
    expect(writtenNow(store.getSnapshot().chat!.messages)).toBeUndefined()
  })
  test('a new round reads the draft at once, and only when it is a new one', async () => {
    const { world, streams, now, asked } = await open()
    world.draft = { draft: draft({ revision: 1 }) }
    streams[0]!.send('delta', { messageId: idOf(2), seq: 5, offset: 3, text: '', rounds: 1 })
    streams[0]!.send('delta', { messageId: idOf(2), seq: 6, offset: 3, text: ' x', rounds: 1 })
    await settled()
    expect([asked(), now().draft?.revision]).toEqual([['draft'], 1])
    streams[0]!.send('delta', { messageId: idOf(2), seq: 7, offset: 5, text: '', rounds: 2 })
    await settled()
    expect(asked()).toEqual(['draft'])
  })
  test('how far the documents are read comes before the first word, and stays when the words come', async () => {
    const { streams, now, asked } = await open({ chat: { chat: summary({ busy: true }), messages: [writing(2, { seq: 1 })] } })
    const [stream] = streams
    const last = () => now().chat!.messages.at(-1)!
    stream!.send('delta', { messageId: idOf(2), seq: 2, offset: 0, text: '', reading: { done: 3, of: 12, rules: null } })
    await settled()
    expect([last().text, last().reading]).toEqual(['', { done: 3, of: 12, rules: null }])
    stream!.send('delta', { messageId: idOf(2), seq: 3, offset: 0, text: '', reading: { done: 12, of: 12, rules: 4 } })
    stream!.send('delta', { messageId: idOf(2), seq: 4, offset: 0, text: 'Four rules' })
    await settled()
    expect([last().text, last().reading, asked()]).toEqual(['Four rules', { done: 12, of: 12, rules: 4 }, []])
  })
  test('words that are missing in between are read with the chat', async () => {
    const { world, streams, text } = await open()
    world.chat = { chat: summary({ busy: true }), messages: [message(1, 'person'), writing(2, { text: 'The order is paid', seq: 9 })] }
    streams[0]!.send('delta', { messageId: idOf(2), seq: 9, offset: 12, text: 'paid' })
    await settled()
    expect(text()).toBe('The order is paid')
  })
  test('a stream that ends too early is opened again from the last piece', async () => {
    const { streams } = await open()
    streams[0]!.send('delta', { messageId: idOf(2), seq: 5, offset: 3, text: ' order' })
    streams[0]!.end()
    await until(() => streams.length === 2)
    expect(streams[1]!.from).toBe(`${idOf(2)}:5`)
  })
  test('a chat that is gone meanwhile is said and not asked for again', async () => {
    const { store, world, streams, now } = await open()
    world.events = error(404, 'not_found')
    const timers = spyOn(globalThis, 'setTimeout')
    try {
      streams[0]!.end()
      await until(() => now().chatError !== null)
      await settled()
      // One second try, which found it gone (and was watched for four seconds), and no timer for a third
      expect(timers.mock.calls.map(([, wait]) => wait ?? 0).filter((wait) => wait > 100)).toEqual([500, 4_000])
    } finally {
      timers.mockRestore()
    }
    expect(streams).toHaveLength(1)
    expect((store.getSnapshot().chatError as Error).message).toBe('not_found')
  })
  test('where something on the way holds streams back, the chat is asked again and again, and its draft with each round', async () => {
    const { world, streams, now, calls, text } = await open({}, { greetedMs: 30, askEveryMs: 5 })
    world.chat = { chat: summary({ busy: true }), messages: [message(1, 'person'), writing(2, { text: 'The order', seq: 9, rounds: 1 })] }
    world.draft = { draft: draft({ revision: 1 }) }
    await until(() => text() === 'The order')
    await until(() => now().draft?.revision === 1)
    expect(streams[0]!.signal.aborted).toBe(true)
    world.chat = { chat: summary(), messages: [message(1, 'person'), message(2, 'assistant', { text: 'The order is paid.', seq: 12, rounds: 1 })] }
    await until(() => text() === 'The order is paid.')
    await settled()
    expect([now().chat?.chat.busy, streams.length]).toEqual([false, 1])
    calls.length = 0
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(calls).toEqual([])
  })
  test('when dead streams have taken every place of the person, the page asks, and the end of the answer is there all the same (#2563)', async () => {
    const full = Object.assign(new Error('Too many open answer streams.'), { status: 429, code: 'rate_limited', details: { limit: 'agent_chat_streams', max: 5 } })
    const { world, streams, now, text } = await open({ events: full }, { askEveryMs: 5 })
    world.chat = { chat: summary({ busy: true }), messages: [message(1, 'person'), writing(2, { text: 'The order', seq: 9 })] }
    await until(() => text() === 'The order')
    world.chat = { chat: summary(), messages: [message(1, 'person'), message(2, 'assistant', { text: 'The order is paid.', seq: 12 })] }
    await until(() => text() === 'The order is paid.')
    expect([now().chat?.chat.busy, now().chatError, streams.length]).toEqual([false, null, 0])
  })
  test('somebody who asks too often is refused too, and that is no reason to ask each second', async () => {
    const { calls } = await open({ events: Object.assign(new Error('Too many requests.'), { status: 429, code: 'rate_limited', details: { retryAfterSeconds: 20 } }) }, { askEveryMs: 5 })
    calls.length = 0
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(calls).toEqual([])
  })
  test('a stream that says nothing any more is dead, and another one is opened from where the page is', async () => {
    const { streams } = await open({}, { silentMs: 30 })
    streams[0]!.send('delta', { messageId: idOf(2), seq: 5, offset: 3, text: ' order' })
    await until(() => streams.length === 2)
    expect([streams[0]!.signal.aborted, streams[1]!.from]).toEqual([true, `${idOf(2)}:5`])
  })
  test('when the questions do not arrive either it is not about streams, and the next try is one', async () => {
    const { world, streams } = await open({}, { greetedMs: 30, askEveryMs: 5 })
    world.chat = error(0, 'network')
    await until(() => streams.length === 2)
  })
  test('a tab that nobody sees gives the stream back, and goes on from where the page is when somebody looks', async () => {
    const looks = new Set<() => void>()
    let [seen, later] = [true, null as (() => void) | null]
    const look = (to: boolean) => { seen = to; for (const then of looks) then() }
    const { store, streams, text } = await open({}, {}, {
      sight: { isSeen: () => seen, onChange: (then) => (looks.add(then), () => void looks.delete(then)) },
      setTimer: (fn) => { later = fn; return 1 },
      clearTimer: () => { later = null },
    })
    store.begin()
    await settled()
    look(false)
    expect(streams[0]!.signal.aborted).toBe(false)
    later!()
    expect(streams[0]!.signal.aborted).toBe(true)
    await store.readChat()
    await settled()
    expect(streams.length).toBe(1)
    look(true)
    await settled()
    expect(streams.map(({ from }) => from)).toEqual([`${idOf(2)}:4`, `${idOf(2)}:4`])
    streams[1]!.send('delta', { messageId: idOf(2), seq: 5, offset: 3, text: ' order' })
    await settled()
    expect(text()).toBe('The order')
    store.end()
    expect(looks.size).toBe(0)
  })
  test('leaving the page stops the stream, and what still comes changes nothing', async () => {
    const { store, streams, text } = await open()
    store.end()
    expect(streams[0]!.signal.aborted).toBe(true)
    await settled()
    expect([text(), streams.length]).toEqual(['The', 1])
  })
})

describe('writing', () => {
  const sent = (chatId = CHAT) => ({ chat: summary({ id: chatId, busy: true }), message: message(11, 'person', { text: 'Go' }), answer: writing(12) })
  test('the first message makes the chat, which is open then with its answer on the way', async () => {
    const { store, calls, streams, now } = setUp({ start: sent() })
    await store.readAbout()
    calls.length = 0
    expect(await store.send({ text: 'Go' })).toBe(CHAT)
    await settled()
    expect(calls.map(({ route, body }) => [route, body])).toEqual([['start', { text: 'Go' }]])
    expect([now().chatId, now().chat?.messages.map(({ id }) => id), now().about?.chats.map(({ id }) => id), streams.length]).toEqual([CHAT, [idOf(11), idOf(12)], [CHAT], 1])
    // The address names the chat now, which is open already
    store.open(CHAT)
    await settled()
    expect(now().chat?.messages).toHaveLength(2)
  })
  test('documents go with the first message and with a later one', async () => {
    const { store, calls } = setUp({ start: sent(), send: sent() })
    await store.send({ text: 'Go', documents: [idOf(50)] })
    await store.send({ text: 'And this', documents: [idOf(51), idOf(52)] })
    expect(calls.flatMap(({ route, body }) => (route === 'start' || route === 'send' ? [body] : []))).toEqual([{ text: 'Go', documents: [idOf(50)] }, { text: 'And this', documents: [idOf(51), idOf(52)] }])
  })
  test('a second press sends nothing, and the same words after a lost answer have the same key', async () => {
    const answer = later<unknown>()
    const { store, world, calls, now } = setUp({ start: () => answer.promise })
    const first = store.send({ text: 'Go' })
    expect([now().doing, await store.send({ text: 'Go' })]).toEqual(['send', null])
    answer.reject(error(0, 'network'))
    expect(await first).toBeNull()
    expect(now()).toMatchObject({ doing: null, chatId: null, problem: { doing: 'send' } })
    world.start = sent()
    expect(await store.send({ text: 'Go' })).toBe(CHAT)
    const [lost, again] = calls.filter(({ route }) => route === 'start')
    expect([calls.filter(({ route }) => route === 'start').length, lost!.key === again!.key, typeof lost!.key, now().problem]).toEqual([2, true, 'string', null])
  })
  test('other words, and the same words later, have another key', async () => {
    const { store, calls, world } = setUp({ send: error(500, 'internal') })
    store.open(CHAT)
    await settled()
    await store.send({ text: 'One' })
    await store.send({ text: 'Two' })
    world.send = { ...sent(), answer: message(12, 'assistant', { text: 'Yes' }) }
    await store.send({ text: 'Two' })
    await store.send({ text: 'Two' })
    const keys = calls.filter(({ route }) => route === 'send').map(({ key }) => key)
    expect([keys.length, keys[1] === keys[2], new Set(keys).size]).toEqual([4, true, 3])
  })
  test('another window was faster: the page reads the chat as it is now, and says why', async () => {
    const { store, world, now, asked } = setUp({ send: error(409, 'turn_in_progress') })
    store.open(CHAT)
    await settled()
    asked()
    world.chat = { chat: summary({ busy: true }), messages: [message(1, 'person', { text: 'From the other window' }), writing(2)] }
    expect(await store.send({ text: 'Go' })).toBeNull()
    await settled()
    expect([asked().sort(), now().chat?.messages.length]).toEqual([['chat', 'draft', 'send'], 2])
    expect(now().problem).not.toBeNull()
  })
  test('the AI connection is gone: whether it can work is asked again', async () => {
    const { store, world, now } = setUp({ start: error(409, 'agent_not_ready') })
    await store.readAbout()
    world.get = assistant({ readiness: { ready: false, reason: 'no_default_connection', canFix: false, connection: null } })
    await store.send({ text: 'Go' })
    await settled()
    expect(now().about?.readiness.ready).toBe(false)
  })
  test('the person opened another chat while the message was on its way: that one stays open', async () => {
    const answer = later<unknown>()
    const { store, now } = setUp({ send: () => answer.promise, chat: ({ chatId }: Call) => ({ chat: summary({ id: chatId }), messages: [] }) })
    store.open(CHAT)
    await settled()
    const sending = store.send({ text: 'Go' })
    store.open(OTHER)
    answer.resolve(sent())
    await sending
    await settled()
    expect(now()).toMatchObject({ chatId: OTHER, doing: null, chat: { chat: { id: OTHER }, messages: [] } })
  })
  test('what fails after the person went on is told with its chat, and the open one says nothing about it', async () => {
    for (const goOn of ['another chat', 'another page'] as const) {
      const answer = later<unknown>()
      const { store, now, missed } = setUp({ send: () => answer.promise, chat: ({ chatId }: Call) => ({ chat: summary({ id: chatId }), messages: [] }) })
      store.open(CHAT)
      await settled()
      const sending = store.send({ text: 'Go' })
      if (goOn === 'another chat') store.open(OTHER)
      else store.end()
      answer.reject(error(503, 'unavailable'))
      expect(await sending).toBeNull()
      expect(missed).toEqual([{ chatId: CHAT, why: 'unavailable' }])
      if (goOn === 'another chat') expect(now()).toMatchObject({ chatId: OTHER, doing: null, problem: null })
    }
  })
  test('back at the chat before the answer: the message is still on its way, and what went wrong stands there', async () => {
    const answer = later<unknown>()
    const { store, now, missed, calls } = setUp({ send: () => answer.promise, chat: ({ chatId }: Call) => ({ chat: summary({ id: chatId }), messages: [] }) })
    store.open(CHAT)
    await settled()
    const sending = store.send({ text: 'Go' })
    store.open(OTHER)
    store.open(CHAT)
    expect([now().doing, await store.send({ text: 'Go' })]).toEqual(['send', null])
    answer.reject(error(503, 'unavailable'))
    await sending
    expect([now().doing, now().problem?.doing, missed, calls.filter(({ route }) => route === 'send').length]).toEqual([null, 'send', [], 1])
  })
  test('the chat of a first message is in the list, also when the person looks at another one by then', async () => {
    const answer = later<unknown>()
    const { store, now } = setUp({ start: () => answer.promise, get: assistant({ chats: [summary({ id: OTHER })] }), chat: ({ chatId }: Call) => ({ chat: summary({ id: chatId }), messages: [] }) })
    await store.readAbout()
    const sending = store.send({ text: 'Go' })
    store.open(OTHER)
    answer.resolve(sent())
    expect(await sending).toBe(CHAT)
    expect([now().chatId, now().about?.chats.map(({ id }) => id)]).toEqual([OTHER, [CHAT, OTHER]])
  })
  test('nothing is followed for a page that is gone', async () => {
    const answer = later<unknown>()
    const { store, now, streams } = setUp({ start: () => answer.promise })
    store.begin()
    const sending = store.send({ text: 'Go' })
    store.end()
    answer.resolve(sent())
    expect(await sending).toBe(CHAT)
    await settled()
    expect([now().chatId, streams.length]).toEqual([null, 0])
  })
})

describe('stopping', () => {
  test('what is there stays, and the page can write again', async () => {
    const { store, streams, now } = setUp({ chat: { chat: summary({ busy: true }), messages: [writing(2, { text: 'Half' })] }, stop: { answer: message(2, 'assistant', { status: 'canceled', text: 'Half an' }) } })
    store.open(CHAT)
    await settled()
    await store.stop()
    await settled()
    expect([now().chat?.messages[0], streams[0]!.signal.aborted, now().chat?.chat.busy]).toEqual([expect.objectContaining({ status: 'canceled', text: 'Half an' }), true, false])
  })
  test('an answer that ended by itself just before: its last words are read', async () => {
    const { store, world, now } = setUp({ chat: { chat: summary({ busy: true }), messages: [writing(2, { text: 'Half' })] }, stop: { answer: null } })
    store.open(CHAT)
    await settled()
    world.chat = { chat: summary(), messages: [message(2, 'assistant', { text: 'All of it' })] }
    await store.stop()
    await settled()
    expect(now().chat?.messages[0]?.text).toBe('All of it')
  })
})

describe('the decision about a draft', () => {
  const VERSION = { version: { version: 3 }, check: null, left: 1 }
  const open = async (more: Record<string, Answer>) => {
    const all = setUp({ draft: { draft: draft() }, ...more })
    all.store.open(CHAT)
    await settled()
    all.calls.length = 0
    return all
  }
  test('names the draft that the person saw, and the files when it is a part; then the chat and what is left are read', async () => {
    const { store, world, calls, now } = await open({ accept: VERSION, refuse: { left: 0 } })
    world.draft = { draft: draft({ revision: 4, files: [{ path: 'a.yaml', change: 'added', content: 'x' }] }) }
    expect(await store.take(3, ['workflows/refund.yaml'])).toEqual(VERSION as never)
    expect(calls[0]).toMatchObject({ route: 'accept', body: { revision: 3, files: ['workflows/refund.yaml'] }, key: expect.any(String) })
    await settled()
    expect([calls.map(({ route }) => route).sort(), now().draft?.files.length]).toEqual([['accept', 'chat', 'draft', 'get'], 1])
    await store.take(4)
    expect(calls.filter(({ route }) => route === 'accept')[1]?.body).toEqual({ revision: 4 })
    expect(await store.refuse(5)).toBe(true)
    expect(calls.find(({ route }) => route === 'refuse')?.body).toEqual({ revision: 5 })
  })
  test('somebody changed the draft or the project meanwhile: nothing is saved, and the page shows the draft of now', async () => {
    const { store, world, now } = await open({ accept: error(409, 'conflict', { reason: 'draft_changed' }) })
    world.draft = { draft: draft({ revision: 9 }) }
    expect(await store.take(3)).toBeNull()
    await settled()
    expect(now()).toMatchObject({ doing: null, problem: { doing: 'take' }, draft: { revision: 9 } satisfies Partial<StudioDraft> })
  })
})

describe('deleting a chat', () => {
  test('it is not in the list any more, and the page has no chat open; one that is gone already is no problem', async () => {
    const { store, world, now } = setUp({ get: assistant({ chats: [summary(), summary({ id: OTHER })] }), delete: undefined })
    await store.readAbout()
    store.open(CHAT)
    await settled()
    world.get = assistant({ chats: [summary({ id: OTHER })] })
    await store.remove(CHAT)
    expect([now().chatId, now().about?.chats.map(({ id }) => id)]).toEqual([null, [OTHER]])
    world.delete = error(404, 'not_found')
    await store.remove(OTHER)
    world.delete = error(500, 'internal')
    await expect(store.remove(OTHER)).rejects.toThrow('internal')
  })
})
