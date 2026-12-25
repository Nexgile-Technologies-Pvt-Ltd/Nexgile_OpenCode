/**
 * AGT-9: Queue and Steer while the agent answers, in the store and as drawn. While an answer streams, Queue sends the
 * question with its chips, files and skill and `delivery: 'queue'`; Steer sends text only with `delivery: 'steer'`, and
 * is refused (and disabled) while anything else is in the box; at most 3 wait. When the answer ends and a message
 * waited, the chat is read again (and every 5 s while one still waits and nothing streams); Remove takes one back, gives
 * its files back to the box, and a refusal (it started meanwhile) reads the chat again with why. As drawn: Queue
 * (the form's submit) and Steer replace Ask while an answer streams and the switch is on; the queue full and Steer's
 * text only say so; a waiting message is greyed with Remove; one that could not start says why; a steer is labelled
 * and comes before the answer that read it; the second live region says what happened.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AGENT_CHAT_LIMITS, type AgentChat, type AgentChatAttachment, type AgentChatMessage } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, inChatOrder, queueWords, type AskAgentViewProps } from '../AskAgentPanel'
import { sendProblem, waitingProblemKey } from '../model'
import { createChatStore, QUEUE_FOLLOW_MS, QUEUE_FOLLOW_TRIES, steerable, waitingMessages, type ChatClient, type ChatState } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const Q1 = '01a2273d-97a2-7000-9e62-0000000000b1'
const A1 = '01a2273d-97a2-7000-9e62-0000000000b2'
const Q2 = '01a2273d-97a2-7000-9e62-0000000000b3'
const A2 = '01a2273d-97a2-7000-9e62-0000000000b4'
const FILE = '01a2273d-97a2-7000-9e62-0000000000f1'
const AT = '2026-12-19T10:00:00.000Z'

const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: CHAT, projectId: PROJECT, title: 'Sign-in', context: null, automation: null, messageCount: 2, streaming: true, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
const msg = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: A1,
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
const first = msg({ id: Q1, role: 'person', text: 'Which pages need a sign-in?', status: 'done' })
const answering = msg()
const queued = (id: string, text: string, over: Partial<AgentChatMessage> = {}) => msg({ id, role: 'person', text, status: 'queued', delivery: 'queue', queuedAt: AT, ...over })
const file = (over: Partial<AgentChatAttachment> = {}): AgentChatAttachment =>
  ({ id: FILE, chatId: CHAT, name: 'screen.png', contentType: 'image/png', sizeBytes: 1024, status: 'ready', reason: null, width: 10, height: 10, createdAt: AT, ...over }) as AgentChatAttachment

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
      try {
        controller.close()
      } catch {
        // closed already
      }
    },
  }
}
type Stream = ReturnType<typeof sseStream>
const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick()
}
const apiError = (code: string, status: number, details?: unknown) => Object.assign(new Error(code), { code, status, ...(details ? { details } : {}) })

function setup(answers: Record<string, (input: { params?: Record<string, string>; body?: unknown }) => unknown>, opts: { filesOn?: boolean } = {}) {
  const calls: Array<{ route: string; input: { params?: Record<string, string>; body?: unknown } }> = []
  const streams: Stream[] = []
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const client = {
    async call(route: string, input: never) {
      calls.push({ route, input })
      const answer = answers[route]
      if (!answer) throw new Error(`no answer for ${route}`)
      const out = answer(input as never)
      if (out instanceof Error) throw out
      return out
    },
    async events(_route: string, _input: unknown, o: { signal: AbortSignal }) {
      const stream = sseStream()
      streams.push(stream)
      o.signal.addEventListener('abort', () => stream.end())
      return new Response(stream.body)
    },
  } as unknown as ChatClient
  let n = 0
  const store = createChatStore({
    client,
    orgId: ORG,
    projectId: PROJECT,
    newKey: () => `key-${++n}`,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms, cleared: false })
      return timers.length - 1
    },
    clearTimer: (h) => {
      const t = timers[h as number]
      if (t) t.cleared = true
    },
    ...(opts.filesOn ? { filesOn: () => true } : {}),
  })
  return { store, calls, streams, timers }
}

const routes = (c: Array<{ route: string }>) => c.map((x) => x.route)

describe('the store', () => {
  test('Queue while the answer streams: the question goes with its chips and skill and `delivery: queue`; it waits in the chat', async () => {
    let messages = [first, answering]
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages }),
      'specs.agentChats.send': (input) => ({ messageId: A1, question: queued(Q2, (input.body as { text: string }).text), answer: answering, delivered: 'queued' }),
    })
    await store.open(CHAT)
    store.setDraft('And the admin pages?')
    store.chooseSkill({ id: '01a2273d-97a2-7000-9e62-0000000000c1', name: 'review', title: 'Review', description: '' } as never)
    // without a delivery nothing is sent while the answer streams, as before
    expect(await store.send({ context: null })).toBe(false)
    expect(await store.send({ context: null }, 'queue')).toBe(true)
    const sent = calls.find((c) => c.route === 'specs.agentChats.send')!
    expect(sent.input.body).toEqual({ text: 'And the admin pages?', context: null, skillId: '01a2273d-97a2-7000-9e62-0000000000c1', delivery: 'queue' })
    const s = store.snapshot()
    expect(s.draft).toBe('')
    expect(s.skill).toBeNull()
    expect(s.messages.map((m) => [m.id, m.status])).toEqual([
      [Q1, 'done'],
      [A1, 'streaming'],
      [Q2, 'queued'],
    ])
    expect(waitingMessages(s.messages).map((m) => m.id)).toEqual([Q2])
    messages = s.messages
    store.stop()
  })

  test('Steer sends text only (no context, chips, files or skill) and is refused while anything else is in the box', async () => {
    const steered = msg({ id: Q2, role: 'person', text: 'Only admin pages', status: 'done', delivery: 'steer', queuedAt: AT, steeredInto: A1 })
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [first, answering] }),
      'specs.agentChats.send': () => ({ messageId: A1, question: steered, answer: answering, delivered: 'steered' }),
    })
    await store.open(CHAT)
    store.setDraft('Only admin pages')
    store.chooseSkill({ id: '01a2273d-97a2-7000-9e62-0000000000c1', name: 'review', title: 'Review', description: '' } as never)
    expect(steerable(store.snapshot())).toBe(false)
    expect(await store.send({ context: null }, 'steer')).toBe(false)
    expect(routes(calls)).not.toContain('specs.agentChats.send')
    store.chooseSkill(null)
    expect(await store.send({ context: { kind: 'document', documentId: PROJECT } }, 'steer')).toBe(true)
    expect(calls.find((c) => c.route === 'specs.agentChats.send')!.input.body).toEqual({ text: 'Only admin pages', delivery: 'steer' })
    expect(store.snapshot().messages.at(-1)).toMatchObject({ id: Q2, steeredInto: A1 })
    store.stop()
  })

  test('at most 3 wait: a fourth is not sent; a refusal from the platform says why', async () => {
    const waiting = [queued(Q2, 'one'), queued('01a2273d-97a2-7000-9e62-0000000000b5', 'two'), queued('01a2273d-97a2-7000-9e62-0000000000b6', 'three')]
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: [first, answering, ...waiting] }),
      'specs.agentChats.send': () => apiError('limit_reached', 422, { limit: 'queued_messages', max: 3 }),
    })
    await store.open(CHAT)
    store.setDraft('four')
    expect(await store.send({}, 'queue')).toBe(false)
    expect(routes(calls)).not.toContain('specs.agentChats.send')
    expect(sendProblem(apiError('limit_reached', 422, { limit: 'queued_messages', max: 3 }))).toEqual({ key: 'specs.agent.chat.errors.queueFull', values: { max: AGENT_CHAT_LIMITS.queuedPerChat } })
    expect(sendProblem(apiError('feature_disabled', 403, { flag: 'specs.agent_chat_queue' }))).toEqual({ key: 'specs.agent.chat.errors.queueDisabled' })
    expect(sendProblem(apiError('not_queued', 409))).toEqual({ key: 'specs.agent.chat.errors.notQueued' })
    store.stop()
  })

  test('when the answer ends and a message waited, the chat is read again; and every 5 s while it still waits and nothing streams', async () => {
    let reads = 0
    const done = msg({ status: 'done', text: 'Only the sign-in page.', finishedAt: AT, seq: 3 })
    const started = msg({ id: A2, createdAt: AT })
    const { store, calls, streams, timers } = setup({
      'specs.agentChats.get': () => {
        reads++
        if (reads === 1) return { chat: chat(), messages: [first, answering, queued(Q2, 'next')] }
        // the next turn has not started yet (another instance starts it), then it has
        if (reads === 2) return { chat: chat({ streaming: false }), messages: [first, done, queued(Q2, 'next')] }
        return { chat: chat(), messages: [first, done, { ...queued(Q2, 'next'), status: 'done' }, started] }
      },
      'specs.agentChats.read': () => undefined,
    })
    await store.open(CHAT)
    await settle()
    expect(streams).toHaveLength(1)
    streams[0]!.send('done', { message: done }, `${A1}:3`)
    await settle()
    expect(reads).toBe(2)
    const follow = timers.filter((t) => t.ms === QUEUE_FOLLOW_MS && !t.cleared)
    expect(follow).toHaveLength(1)
    follow[0]!.fn()
    await settle()
    expect(reads).toBe(3)
    expect(store.snapshot().messages.map((m) => [m.id, m.status])).toEqual([
      [Q1, 'done'],
      [A1, 'done'],
      [Q2, 'done'],
      [A2, 'streaming'],
    ])
    // the new answer streams: the stream is open again, and no more reads are planned
    expect(streams.length).toBe(2)
    expect(timers.filter((t) => t.ms === QUEUE_FOLLOW_MS && !t.cleared)).toHaveLength(1)
    expect(routes(calls).filter((r) => r === 'specs.agentChats.get')).toHaveLength(3)
    expect(QUEUE_FOLLOW_TRIES).toBe(12)
    store.stop()
  })

  test('Remove takes a waiting message back and gives its files back to the box; one that started meanwhile reads the chat again with why', async () => {
    const withFile = queued(Q2, 'with a file', { attachments: [{ id: FILE, name: 'screen.png', contentType: 'image/png', sizeBytes: 1024, width: 10, height: 10 }] })
    let removeAnswer: unknown = undefined
    let attachments: AgentChatAttachment[] = []
    const { store, calls } = setup(
      {
        'specs.agentChats.get': () => ({ chat: chat(), messages: [first, answering, withFile] }),
        'specs.agentChats.attachments': () => ({ attachments }),
        'specs.agentChats.removeQueued': () => removeAnswer,
      },
      { filesOn: true },
    )
    await store.open(CHAT)
    await settle()
    attachments = [file()]
    expect(await store.removeQueued(Q2)).toBe(true)
    await settle()
    expect(calls.find((c) => c.route === 'specs.agentChats.removeQueued')!.input.params).toEqual({ orgId: ORG, chatId: CHAT, messageId: Q2 })
    expect(store.snapshot().messages.map((m) => m.id)).toEqual([Q1, A1])
    expect(store.snapshot().files.map((f) => [f.attachmentId, f.status])).toEqual([[FILE, 'ready']])
    // an id the chat does not show: nothing is sent
    expect(await store.removeQueued(A2)).toBe(false)

    await store.open(CHAT)
    removeAnswer = apiError('not_queued', 409)
    expect(await store.removeQueued(Q2)).toBe(false)
    expect(store.snapshot().problem).toEqual({ key: 'specs.agent.chat.errors.notQueued', at: 'question' })
    expect(store.snapshot().busy).toBe(false)
    store.stop()
  })
})

// ── as drawn ────────────────────────────────────────────────────────────────

const view = (state: Partial<ChatState> = {}, over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [chat()], chatId: CHAT, messages: [first, answering], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state },
      place: { orgSlug: 'acme', projectKey: 'AGT' },
      locale: 'en',
      confirmingDelete: null,
      onOpen: () => {},
      onDraft: () => {},
      onSend: () => {},
      onCancel: () => {},
      onAskDelete: () => {},
      onDelete: () => {},
      onApply: () => {},
      queueOn: true,
      onRemoveQueued: () => {},
      ...over,
    }),
  )

describe('as drawn', () => {
  test('while the answer streams: Queue and Steer instead of Ask, with what each does; off, Ask waits as before', () => {
    const html = view({ draft: 'And the admin pages?' })
    expect(html).toContain('data-chat-queue=""')
    expect(html).toContain('data-chat-steer=""')
    expect(html).not.toContain('data-chat-send=""')
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-queue=""/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-steer=""/)
    expect(textOf(html)).toContain(en('specs.agent.chat.queue.hint'))
    // an empty box sends nothing
    expect(view()).toMatch(/<button[^>]*disabled=""[^>]*data-chat-queue=""/)
    // the switch off: Ask, disabled while the answer streams
    const off = view({ draft: 'And?' }, { queueOn: false })
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    expect(off).not.toContain('data-chat-queue=""')
    // nothing streams: Ask
    expect(view({ messages: [first, msg({ status: 'done', text: 'Done.', finishedAt: AT })], draft: 'Next' })).toContain('data-chat-send=""')
  })

  test('Steer is text only: with a skill (or chips, or files) it is disabled and says why; Queue still goes', () => {
    const html = view({ draft: 'Only admin', skill: { id: 'k', name: 'review', title: 'Review', description: '' } as never })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-chat-steer=""/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-queue=""/)
    expect(textOf(html)).toContain(en('specs.agent.chat.queue.steerTextOnly'))
  })

  test('three waiting: Queue and Steer are off and the box says so', () => {
    const waiting = [queued(Q2, 'one'), queued('01a2273d-97a2-7000-9e62-0000000000b5', 'two'), queued('01a2273d-97a2-7000-9e62-0000000000b6', 'three')]
    const html = view({ messages: [first, answering, ...waiting], draft: 'four' })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-chat-queue=""/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-chat-steer=""/)
    expect(textOf(html)).toContain(en('specs.agent.chat.queue.full', { max: '3' }))
  })

  test('a waiting message is greyed with Remove; one that could not start says why; a steer is labelled before its answer', () => {
    const LATER = '2026-12-19T10:00:05.000Z'
    const steer = msg({ id: '01a2273d-97a2-7000-9e62-0000000000b7', role: 'person', text: 'Only admin', status: 'done', delivery: 'steer', queuedAt: AT, steeredInto: A1 })
    const failed = queued('01a2273d-97a2-7000-9e62-0000000000b8', 'no room', { status: 'failed', errorCode: 'limit_reached' })
    const html = view({ messages: [first, answering, steer, queued(Q2, 'And the admin pages?'), failed] })
    // greyed by a dashed border and a muted background, not by opacity (the Remove button keeps its contrast)
    expect(html).toMatch(/<li[^>]*border-dashed[^>]*data-chat-waiting=""/)
    expect(html).not.toContain('opacity-60')
    expect(textOf(html)).toContain(en('specs.agent.chat.queue.waiting'))
    expect(html).toContain(`aria-label="${en('specs.agent.chat.queue.removeLabel', { text: 'And the admin pages?' })}"`)
    expect(html.match(/data-chat-remove-queued=""/g)).toHaveLength(2)
    expect(textOf(html)).toContain(en('specs.agent.chat.queue.failed.limitReached'))
    expect(textOf(html)).toContain(en('specs.agent.chat.queue.steered'))
    // the steer comes right before the answer that read it
    expect(html.indexOf('Only admin')).toBeLessThan(html.indexOf('data-chat-message="agent"'))
    expect(inChatOrder([first, answering, steer]).map((m) => m.id)).toEqual([Q1, steer.id, A1])
    // the messages that still wait come last: once the first one is asked, it and its answer stand above the second
    const later = queued('01a2273d-97a2-7000-9e62-0000000000b9', 'third', { queuedAt: LATER })
    expect(inChatOrder([later, queued(Q2, 'second'), first, answering]).map((m) => m.id)).toEqual([Q1, A1, Q2, later.id])
    // a steer that waits says the answer could not take it
    expect(textOf(view({ messages: [first, answering, queued(Q2, 'late', { delivery: 'steer' })] }))).toContain(en('specs.agent.chat.queue.waitingSteer'))
  })

  test('the reasons of a message that could not start, and the second live region', () => {
    const p = (code: 'feature_disabled' | 'limit_reached' | 'runner_unavailable') => waitingProblemKey(queued(Q2, 'x', { status: 'failed', errorCode: code }))
    expect([p('feature_disabled'), p('limit_reached'), p('runner_unavailable')]).toEqual(['specs.agent.chat.queue.failed.featureDisabled', 'specs.agent.chat.queue.failed.limitReached', 'specs.agent.chat.queue.failed.runnerUnavailable'])
    expect(waitingProblemKey(msg({ status: 'failed', errorCode: 'timeout' }))).toBeNull()
    const t = (k: string) => en(k)
    expect(queueWords([first, answering, queued(Q2, 'x')], t)).toBe(en('specs.agent.chat.queue.queuedLive'))
    expect(queueWords([first, answering, msg({ id: Q2, role: 'person', status: 'done', steeredInto: A1 })], t)).toBe(en('specs.agent.chat.queue.steeredLive'))
    // with one that waits, the words are those of the message sent last
    const waits = queued(Q2, 'x', { queuedAt: '2026-12-24T10:00:01.000Z' })
    const steered = (at: string) => msg({ id: '01a2273d-97a2-7000-9e62-0000000000b7', role: 'person', status: 'done', delivery: 'steer', queuedAt: at, steeredInto: A1 })
    expect(queueWords([first, steered('2026-12-24T10:00:02.000Z'), answering, waits], t)).toBe(`${en('specs.agent.chat.queue.steeredLive')}\u00a0`)
    expect(queueWords([first, steered('2026-12-24T10:00:00.000Z'), answering, waits], t)).toBe(`${en('specs.agent.chat.queue.queuedLive')}\u00a0`)
    expect(queueWords([first, msg({ status: 'done' })], t)).toBe('')
    // steered while another message waits: the newest is said, and a second one of a kind is said again
    const LATER = '2026-12-19T10:00:05.000Z'
    const steer = msg({ id: Q2, role: 'person', status: 'done', steeredInto: A1, createdAt: LATER })
    expect(queueWords([first, answering, queued(Q1, 'x'), steer], t).trim()).toBe(en('specs.agent.chat.queue.steeredLive'))
    expect(queueWords([first, answering, queued(Q1, 'x'), { ...queued(Q2, 'y'), createdAt: LATER }], t)).not.toBe(queueWords([first, answering, queued(Q1, 'x')], t))
  })
})
