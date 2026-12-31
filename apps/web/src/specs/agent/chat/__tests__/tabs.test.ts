/**
 * One person with two tabs, or a phone and a computer, in the same chat of the agent. Between tabs only the ids of a chat go: a question, one
 * that waits, Remove and Cancel are read again in the other tab at once, a hidden tab or a closed panel reads them when somebody looks, a page that is
 * busy itself reads them afterwards, and a chat deleted in one tab leaves the other with a sentence and with what stood in the box. On another
 * device nothing is told: coming back into view or into the window reads the chat that went on, a question that is refused because an answer is
 * being written shows that answer, and the answer to a question brings what was asked meanwhile.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat, AgentChatMessage } from '@nexgile/platform-client'
import { CATCH_UP_MS, createChatStore, FOCUS_READ_MS, streamingAnswer, waitingMessages, type ChatClient } from '../store'
import { createChatTabs, type ChatChange, type TabChannel } from '../tabs'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const OTHER_PROJECT = '01a2273d-97a2-7000-9e62-000000000003'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const AT = '2026-12-29T10:00:00.000Z'

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 12; i++) await tick()
}
const refusal = (status: number, code: string) => Object.assign(new Error(code), { status, code })
const message = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: 'q1', chatId: CHAT, role: 'person', text: '', status: 'done', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null, ...over })

/** The platform: one chat, whose next question starts an answer that is being written until `end` or Cancel. */
function platform() {
  let n = 0
  let deleted = false
  let messages: AgentChatMessage[] = [message({ id: 'q1', text: 'Which shops take part?' }), message({ id: 'a1', role: 'agent', text: 'All of them.' })]
  const writing = () => messages.find((m) => m.status === 'streaming')
  const chat = (): AgentChat => ({ id: CHAT, projectId: PROJECT, title: 'Which shops take part?', context: null, automation: null, messageCount: messages.length, streaming: writing() !== undefined, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT })
  const end = (status: 'done' | 'canceled') => {
    const over = writing()
    messages = messages.map((m) => (m === over ? { ...m, status, text: 'Ended.' } : m))
    return messages.find((m) => m.id === over?.id)
  }
  const routes: Record<string, (input: { params: Record<string, string>; body?: { text?: string; delivery?: string } }) => unknown> = {
    'specs.agentChats.list': () => ({ items: deleted ? [] : [chat()], nextCursor: null }),
    'specs.agentChats.get': () => (deleted ? refusal(404, 'not_found') : { chat: chat(), messages }),
    'specs.agentChats.read': () => ({}),
    'specs.agentChats.send': ({ body }) => {
      const before = writing()
      if (before && !body?.delivery) return refusal(409, 'turn_in_progress')
      n++
      const question = message({ id: `q-new-${n}`, text: body!.text!, status: before ? 'queued' : 'done' })
      const answer = before ?? message({ id: `a-new-${n}`, role: 'agent', status: 'streaming' })
      messages = [...messages, question, ...(before ? [] : [answer])]
      return { messageId: answer.id, question, answer, delivered: before ? 'queued' : 'started', messageCount: messages.length }
    },
    'specs.agentChats.cancel': () => ({ canceled: true, message: end('canceled') }),
    'specs.agentChats.removeQueued': ({ params }) => void (messages = messages.filter((m) => m.id !== params.messageId)),
    'specs.agentChats.delete': () => void (deleted = true),
    'specs.agentChats.update': () => ({ chat: { ...chat(), title: 'Shops' } }),
  }
  return { routes, end, texts: () => messages.map((m) => m.text) }
}

/** Channels that hear each other and not themselves, as `BroadcastChannel` does. */
function browser() {
  const channels: Array<{ said: ChatChange[]; hear: Array<(event: MessageEvent) => void> }> = []
  return () => {
    const own = { said: [] as ChatChange[], hear: [] as Array<(event: MessageEvent) => void> }
    channels.push(own)
    const channel = {
      postMessage(data: ChatChange) {
        own.said.push(data)
        for (const other of channels) if (other !== own) for (const hear of other.hear) hear({ data: structuredClone(data) } as MessageEvent)
      },
      addEventListener: (_type: string, hear: (event: MessageEvent) => void) => void own.hear.push(hear),
    } as unknown as TabChannel
    return { tabs: createChatTabs(channel), said: own.said }
  }
}

function page(routes: ReturnType<typeof platform>['routes'], opts: { tabs?: ReturnType<ReturnType<typeof browser>>; projectId?: string } = {}) {
  const calls: string[] = []
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const sees = { now: true }
  const clock = { now: 0 }
  const hold: { on: string | null; go: () => void } = { on: null, go: () => {} }
  const page = new EventTarget()
  const client = {
    async call(route: string, input: never) {
      calls.push(route)
      const out = routes[route]!(input)
      if (hold.on === route) await new Promise<void>((r) => (hold.go = r))
      if (out instanceof Error) throw out
      return structuredClone(out)
    },
    async events(_route: string, _input: unknown, o: { signal: AbortSignal }) {
      return new Response(new ReadableStream<Uint8Array>({ start: (c) => o.signal.addEventListener('abort', () => c.close()) }))
    },
  } as unknown as ChatClient
  const store = createChatStore({
    client,
    orgId: ORG,
    projectId: opts.projectId ?? PROJECT,
    network: page,
    now: () => clock.now,
    visible: () => sees.now,
    setTimer: (fn, ms) => timers.push({ fn, ms, cleared: false }) - 1,
    clearTimer: (h) => void (timers[h as number]!.cleared = true),
    ...(opts.tabs ? { tabs: opts.tabs.tabs } : {}),
  })
  const texts = () => store.snapshot().messages.map((m) => m.text)
  return { store, calls, timers, sees, clock, hold, texts, focus: () => page.dispatchEvent(new Event('focus')), reads: () => calls.filter((c) => c === 'specs.agentChats.get').length }
}

async function twoTabs() {
  const server = platform()
  const open = browser()
  const [first, second] = [open(), open()]
  const a = page(server.routes, { tabs: first })
  const b = page(server.routes, { tabs: second })
  for (const p of [a, b]) {
    await p.store.load()
    await p.store.open(CHAT)
  }
  const leave = a.store.attach()
  b.store.attach()
  return { server, a, b, leave, said: () => [...first.said, ...second.said] }
}

describe('two tabs of one browser', () => {
  test('a question asked in one, one that waits, Remove and Cancel are in the other at once', async () => {
    const { a, b, said } = await twoTabs()
    b.store.setDraft('And on Sunday?')
    await b.store.send()
    await settle()
    expect(a.texts()).toEqual(['Which shops take part?', 'All of them.', 'And on Sunday?', ''])
    expect(streamingAnswer(a.store.snapshot().messages)?.id).toBe('a-new-1')

    b.store.setDraft('And at Easter?')
    await b.store.send({}, 'queue')
    await settle()
    const waits = waitingMessages(a.store.snapshot().messages)
    expect(waits.map((m) => m.text)).toEqual(['And at Easter?'])

    expect(await a.store.removeQueued(waits[0]!.id)).toBe(true)
    await settle()
    expect(waitingMessages(b.store.snapshot().messages)).toEqual([])

    await a.store.cancel()
    await settle()
    expect(streamingAnswer(b.store.snapshot().messages)).toBeNull()
    expect(b.texts()).toEqual(a.texts())
    // no word of the chat goes from tab to tab
    for (const change of said()) expect(change).toEqual({ orgId: ORG, projectId: PROJECT, chatId: CHAT })
  })

  test('what is being written in the other box stays', async () => {
    const { a, b } = await twoTabs()
    a.store.setDraft('Half a ques')
    b.store.setDraft('And on Sunday?')
    await b.store.send()
    await settle()
    expect(a.store.snapshot().draft).toBe('Half a ques')
    expect(a.texts()).toContain('And on Sunday?')
  })

  test('a hidden tab, or one with the panel closed, asks nothing; it reads the chat when somebody looks at it', async () => {
    const { a, b, leave } = await twoTabs()
    a.sees.now = false
    const before = a.calls.length
    b.store.setDraft('And on Sunday?')
    await b.store.send()
    await settle()
    expect(a.calls.length).toBe(before)
    a.sees.now = true
    leave()
    await settle()
    expect(a.calls.length).toBe(before)
    a.store.attach()
    await settle()
    expect(a.texts()).toContain('And on Sunday?')
  })

  test('a page that sends itself reads what the other tab did afterwards', async () => {
    const { a, b } = await twoTabs()
    a.hold.on = 'specs.agentChats.send'
    a.store.setDraft('From the first')
    const sending = a.store.send()
    await settle()
    b.store.setDraft('From the second')
    // the first tab's question arrived, and its page does not know it yet: this one is refused, and then waits for the answer
    expect(await b.store.send()).toBe(false)
    expect(await b.store.send({}, 'queue')).toBe(true)
    await settle()
    expect(a.store.snapshot().busy).toBe(true)
    const later = a.timers.find((t) => t.ms === CATCH_UP_MS && !t.cleared)!
    a.hold.on = null
    a.hold.go()
    await sending
    later.fn()
    await settle()
    expect(a.texts()).toEqual(['Which shops take part?', 'All of them.', 'From the first', '', 'From the second'])
    expect(a.store.snapshot().draft).toBe('')
  })

  test('a chat deleted in one tab leaves the other one, which says so and keeps its box', async () => {
    const { a, b } = await twoTabs()
    a.store.setDraft('Half a ques')
    await b.store.remove(CHAT)
    await settle()
    const s = a.store.snapshot()
    expect(s.chatId).toBeNull()
    expect(s.chats).toEqual([])
    expect(s.messages).toEqual([])
    expect(s.draft).toBe('Half a ques')
    expect(s.problem?.key).toBe('specs.agent.chat.errors.chatDeleted')
  })

  test('another title is in the list of the other tab', async () => {
    const { a, b, server } = await twoTabs()
    const titled = server.routes['specs.agentChats.update']!({ params: {} }) as { chat: AgentChat }
    server.routes['specs.agentChats.list'] = () => ({ items: [titled.chat], nextCursor: null })
    await b.store.update(CHAT, { title: 'Shops' })
    await settle()
    expect(a.store.snapshot().chats?.map((c) => c.title)).toEqual(['Shops'])
  })

  test('a chat of another project is not read', async () => {
    const server = platform()
    const open = browser()
    const elsewhere = page(server.routes, { tabs: open(), projectId: OTHER_PROJECT })
    elsewhere.store.attach()
    const b = page(server.routes, { tabs: open() })
    await b.store.open(CHAT)
    await b.store.cancel()
    b.store.setDraft('And on Sunday?')
    await b.store.send()
    await settle()
    expect(elsewhere.calls).toEqual([])
  })

  test('a page that is over hears nothing', async () => {
    const { a, b } = await twoTabs()
    a.store.stop()
    const before = a.calls.length
    b.store.setDraft('And on Sunday?')
    await b.store.send()
    await settle()
    expect(a.calls.length).toBe(before)
  })
})

describe('a phone and a computer', () => {
  async function twoDevices() {
    const server = platform()
    const phone = page(server.routes)
    const computer = page(server.routes)
    for (const p of [phone, computer]) {
      await p.store.load()
      await p.store.open(CHAT)
      p.store.attach()
    }
    return { server, phone, computer }
  }

  test('back in the window, the chat that went on is read; one that did not is not', async () => {
    const { phone, computer, server } = await twoDevices()
    computer.clock.now = FOCUS_READ_MS
    computer.focus()
    await settle()
    expect(computer.reads()).toBe(1)

    phone.store.setDraft('And on Sunday?')
    await phone.store.send()
    computer.clock.now += FOCUS_READ_MS - 1
    computer.focus()
    await settle()
    expect(computer.texts()).not.toContain('And on Sunday?')
    computer.clock.now += 1
    computer.focus()
    await settle()
    expect(computer.reads()).toBe(2)
    expect(streamingAnswer(computer.store.snapshot().messages)?.id).toBe('a-new-1')

    // cancelled there: as many messages, and nothing is written any more
    server.end('canceled')
    computer.clock.now += FOCUS_READ_MS
    computer.focus()
    await settle()
    expect(streamingAnswer(computer.store.snapshot().messages)).toBeNull()
  })

  test('a question that is refused, because the answer to one from the phone is being written, shows that answer and stays in the box', async () => {
    const { phone, computer } = await twoDevices()
    phone.store.setDraft('And on Sunday?')
    await phone.store.send()
    computer.store.setDraft('And at Easter?')
    expect(await computer.store.send()).toBe(false)
    const s = computer.store.snapshot()
    expect(s.problem).toMatchObject({ key: 'specs.agent.chat.errors.turnInProgress', at: 'question' })
    expect(s.draft).toBe('And at Easter?')
    expect(computer.texts()).toContain('And on Sunday?')
    expect(streamingAnswer(s.messages)).not.toBeNull()
    expect(await computer.store.send({}, 'queue')).toBe(true)
  })

  test('refused, and the answer is over when the chat is read: no word of an answer that nobody writes', async () => {
    const { phone, computer, server } = await twoDevices()
    phone.store.setDraft('And on Sunday?')
    await phone.store.send()
    computer.hold.on = 'specs.agentChats.send'
    computer.store.setDraft('And at Easter?')
    const sending = computer.store.send()
    await settle()
    server.end('done')
    computer.hold.go()
    await sending
    const s = computer.store.snapshot()
    expect(s.problem).toBeNull()
    expect(s.draft).toBe('And at Easter?')
    expect(computer.texts()).toContain('Ended.')
  })

  test('a question after one that was asked and answered on the phone brings both', async () => {
    const { phone, computer, server } = await twoDevices()
    phone.store.setDraft('And on Sunday?')
    await phone.store.send()
    server.end('done')
    computer.store.setDraft('And at Easter?')
    await computer.store.send()
    await settle()
    expect(computer.texts()).toEqual(server.texts())
    expect(computer.texts()).toEqual(['Which shops take part?', 'All of them.', 'And on Sunday?', 'Ended.', 'And at Easter?', ''])
  })
})

describe('the channel', () => {
  test('BIG-2: what the page Take over did in a chat, the chat beside it in this tab hears too; what a chat did itself, it does not hear again', () => {
    const [sent, heard]: ChatChange[][] = [[], []]
    const tabs = createChatTabs({ postMessage: (change: ChatChange) => void sent!.push(change), addEventListener: () => undefined } as unknown as TabChannel)
    tabs.subscribe((change) => heard!.push(change))
    const change = { orgId: ORG, projectId: PROJECT, chatId: CHAT }
    tabs.tell(change)
    expect([sent, heard]).toEqual([[change], []])
    tabs.tellAll(change)
    expect([sent, heard]).toEqual([[change, change], [change]])
  })
  test('a browser without one, a closed one and a word of something else do no harm', () => {
    expect(() => createChatTabs(null).tell({ orgId: ORG, projectId: PROJECT, chatId: CHAT })).not.toThrow()
    const hear: Array<(event: MessageEvent) => void> = []
    const tabs = createChatTabs({
      postMessage: () => {
        throw new Error('closed')
      },
      addEventListener: (_type: string, listener: (event: MessageEvent) => void) => void hear.push(listener),
    } as unknown as TabChannel)
    const heard: ChatChange[] = []
    const leave = tabs.subscribe((change) => heard.push(change))
    expect(() => tabs.tell({ orgId: ORG, projectId: PROJECT, chatId: CHAT })).not.toThrow()
    for (const data of [null, 'x', { orgId: ORG }, { orgId: ORG, projectId: PROJECT, chatId: CHAT }]) hear[0]!({ data } as MessageEvent)
    expect(heard).toEqual([{ orgId: ORG, projectId: PROJECT, chatId: CHAT }])
    leave()
    hear[0]!({ data: { orgId: ORG, projectId: PROJECT, chatId: CHAT } } as MessageEvent)
    expect(heard).toHaveLength(1)
  })
})
