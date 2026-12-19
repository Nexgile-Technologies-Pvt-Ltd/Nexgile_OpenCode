/**
 * GRN-7: the **Plan first** switch of the question box, in the store and as drawn. While it is on (and its kill switch
 * is), a question goes with `planOnly: true`, a queued one too; a steer and the answers to a card never do. It is
 * remembered per chat: as set on the page, otherwise as the chat's last question was sent (a reload); a new chat starts
 * off, and the switch set before its first question goes with the chat that question starts. As drawn: a checkbox beside
 * the buttons, hidden while the kill switch is off, with what it does while it is checked; a question sent so says
 * "Plan first".
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChat, AgentChatMessage } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, type AskAgentViewProps } from '../AskAgentPanel'
import { waitingProblemKey } from '../model'
import { createChatStore, lastQuestionPlanned, type ChatClient, type ChatState } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000a2'
const NEW = '01a2273d-97a2-7000-9e62-0000000000a3'
const Q1 = '01a2273d-97a2-7000-9e62-0000000000b1'
const A1 = '01a2273d-97a2-7000-9e62-0000000000b2'
const Q2 = '01a2273d-97a2-7000-9e62-0000000000b3'
const A2 = '01a2273d-97a2-7000-9e62-0000000000b4'
const AT = '2026-12-19T10:00:00.000Z'

const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: CHAT, projectId: PROJECT, title: 'Sign-in', context: null, automation: null, messageCount: 2, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
const msg = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: A1,
  chatId: CHAT,
  role: 'agent',
  text: 'Two options.',
  status: 'done',
  errorCode: null,
  seq: 0,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: null,
  model: null,
  createdAt: AT,
  finishedAt: AT,
  ...over,
})
const question = (over: Partial<AgentChatMessage> = {}) => msg({ id: Q1, role: 'person', text: 'Add recovery codes', ...over })
const CARD = [{ id: 'q1', kind: 'choice' as const, text: 'Which option should I carry out?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], recommended: 'a', other: true }]
const planned = [question({ planOnly: true }), msg({ planOnly: true, questions: CARD })]

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup(answers: Record<string, (input: { params?: Record<string, string>; body?: unknown }) => unknown>, opts: { planOn?: () => boolean } = {}) {
  const calls: Array<{ route: string; input: { params?: Record<string, string>; body?: unknown } }> = []
  const client = {
    async call(route: string, input: never) {
      calls.push({ route, input })
      const answer = answers[route]
      if (!answer) throw new Error(`no answer for ${route}`)
      return answer(input as never)
    },
    // the chat's stream stays open and says nothing
    async events(_route: string, _input: unknown, o: { signal: AbortSignal }) {
      const body = new ReadableStream<Uint8Array>({ start: (c) => o.signal.addEventListener('abort', () => c.close()) })
      return new Response(body)
    },
  } as unknown as ChatClient
  let n = 0
  const store = createChatStore({ client, orgId: ORG, projectId: PROJECT, newKey: () => `key-${++n}`, setTimer: () => 0, clearTimer: () => {}, ...(opts.planOn ? { planOn: opts.planOn } : {}) })
  return { store, calls }
}

const sentBodies = (calls: Array<{ route: string; input: { body?: unknown } }>) => calls.filter((c) => c.route === 'specs.agentChats.send').map((c) => c.input.body as Record<string, unknown>)
/** The send's answer: the question as the platform stores it (Plan first when asked so), and its streaming answer. */
const sending = (chatId = CHAT) => (input: { body?: unknown }) => {
  const body = input.body as { text?: string; planOnly?: boolean; answers?: unknown; delivery?: string }
  const planOnly = body.planOnly ? { planOnly: true as const } : {}
  return {
    messageId: A2,
    question: question({ id: Q2, chatId, text: body.text ?? '', ...planOnly, ...(body.answers ? { answers: body.answers as never } : {}) }),
    answer: msg({ id: A2, chatId, text: '', status: 'streaming', finishedAt: null, ...planOnly }),
  }
}

describe('the store', () => {
  test('on: a question goes with planOnly; off: without it; the switch stays on for the next question of the chat', async () => {
    const { store, calls } = setup({ 'specs.agentChats.get': () => ({ chat: chat(), messages: [question(), msg()] }), 'specs.agentChats.send': sending() })
    await store.open(CHAT)
    expect(store.snapshot().planFirst).toBe(false)
    store.setDraft('Plain question')
    expect(await store.send({})).toBe(true)
    store.setPlanFirst(true)
    expect(store.snapshot().planFirst).toBe(true)
    // the answer streams: the next waits (queue), Plan first too; a steer never is
    store.setDraft('Plan the recovery codes')
    expect(await store.send({}, 'queue')).toBe(true)
    store.setDraft('Keep it short')
    expect(await store.send({}, 'steer')).toBe(true)
    expect(sentBodies(calls)).toEqual([{ text: 'Plain question' }, { text: 'Plan the recovery codes', delivery: 'queue', planOnly: true }, { text: 'Keep it short', delivery: 'steer' }])
    expect(store.snapshot().planFirst).toBe(true)
    store.stop()
  })

  test('the answers to a card never carry planOnly, whatever the switch says', async () => {
    const { store, calls } = setup({ 'specs.agentChats.get': () => ({ chat: chat({ needsInput: true }), messages: planned }), 'specs.agentChats.send': sending() })
    await store.open(CHAT)
    expect(store.snapshot().planFirst).toBe(true)
    expect(await store.answer({ messageId: A1, answers: [{ questionId: 'q1', optionId: 'a' }] })).toBe(true)
    expect(sentBodies(calls)).toEqual([{ answers: { messageId: A1, answers: [{ questionId: 'q1', optionId: 'a' }] } }])
    // the pick is not a question: the switch still shows on
    expect(store.snapshot().planFirst).toBe(true)
    store.stop()
  })

  test('with the kill switch off, nothing is sent with planOnly even when the switch was on', async () => {
    let on = true
    const { store, calls } = setup({ 'specs.agentChats.get': () => ({ chat: chat(), messages: [] }), 'specs.agentChats.send': sending() }, { planOn: () => on })
    await store.open(CHAT)
    store.setPlanFirst(true)
    on = false
    store.setDraft('Plan it')
    expect(await store.send({})).toBe(true)
    expect(sentBodies(calls)).toEqual([{ text: 'Plan it' }])
    store.stop()
  })

  test("remembered per chat: as set on the page, else as the chat's last question was sent (a reload)", async () => {
    const byChat: Record<string, AgentChatMessage[]> = {
      [CHAT]: [question(), msg()],
      [OTHER]: [question({ chatId: OTHER, planOnly: true }), msg({ chatId: OTHER, planOnly: true, questions: CARD }), question({ id: Q2, chatId: OTHER, text: 'My answers', answers: { messageId: A1, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }] } }), msg({ id: A2, chatId: OTHER })],
    }
    const { store } = setup({ 'specs.agentChats.get': (input) => ({ chat: chat({ id: input.params!.chatId! }), messages: byChat[input.params!.chatId!] }) })
    await store.open(CHAT)
    expect(store.snapshot().planFirst).toBe(false)
    store.setPlanFirst(true)
    // a chat whose last question was Plan first (the answers to its card are not a question) opens with it on
    await store.open(OTHER)
    expect(store.snapshot().planFirst).toBe(true)
    store.setPlanFirst(false)
    await store.open(CHAT)
    expect(store.snapshot().planFirst).toBe(true)
    await store.open(OTHER)
    expect(store.snapshot().planFirst).toBe(false)
    // a store of a new page (a reload) reads it from the chat again
    const again = setup({ 'specs.agentChats.get': (input) => ({ chat: chat({ id: input.params!.chatId! }), messages: byChat[input.params!.chatId!] }) })
    await again.store.open(OTHER)
    expect(again.store.snapshot().planFirst).toBe(true)
    again.store.stop()
    store.stop()
  })

  test('a new chat starts off; the switch set before its first question goes with the chat it starts, and the next new chat starts off', async () => {
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat(), messages: planned }),
      'specs.agentChats.create': () => ({ chat: chat({ id: NEW, title: '', messageCount: 0 }) }),
      'specs.agentChats.send': sending(NEW),
    })
    await store.open(CHAT)
    expect(store.snapshot().planFirst).toBe(true)
    await store.open(null)
    expect(store.snapshot().planFirst).toBe(false)
    store.setPlanFirst(true)
    store.setDraft('Plan the audit log')
    expect(await store.send({})).toBe(true)
    expect(sentBodies(calls)).toEqual([{ text: 'Plan the audit log', planOnly: true }])
    expect(store.snapshot()).toMatchObject({ chatId: NEW, planFirst: true })
    await store.open(null)
    expect(store.snapshot().planFirst).toBe(false)
    await store.open(NEW)
    await tick()
    expect(store.snapshot().planFirst).toBe(true)
    store.stop()
  })

  test("lastQuestionPlanned reads the last question: not the answers to a card, not a steer", () => {
    expect(lastQuestionPlanned([])).toBe(false)
    expect(lastQuestionPlanned(planned)).toBe(true)
    expect(lastQuestionPlanned([...planned, question({ id: Q2 })])).toBe(false)
    expect(lastQuestionPlanned([...planned, question({ id: Q2, delivery: 'steer', steeredInto: A1 })])).toBe(true)
    expect(lastQuestionPlanned([...planned, question({ id: Q2, answers: { messageId: A1, skipped: true, answers: [] } })])).toBe(true)
  })
})

// ── as drawn ────────────────────────────────────────────────────────────────

const view = (state: Partial<ChatState> = {}, over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [chat()], chatId: CHAT, messages: [question(), msg()], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state },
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
      onPlanFirst: () => {},
      ...over,
    }),
  )
const planSwitch = (html: string) => html.match(/<input[^>]*data-chat-plan-first-switch=""[^>]*\/?>/)?.[0] ?? ''

describe('as drawn', () => {
  test('a labelled checkbox beside the buttons, unchecked by default; checked, it says what it does (described by)', () => {
    const off = view()
    const input = planSwitch(off)
    expect(input).toContain('type="checkbox"')
    expect(input).not.toContain('checked=""')
    expect(input).not.toContain('aria-describedby')
    const id = input.match(/id="([^"]+)"/)![1]!
    expect(off).toContain(`for="${id}"`)
    expect(textOf(off)).toContain(en('specs.agent.chat.planFirst.label'))
    expect(off).not.toContain('data-chat-plan-first-hint')
    const on = view({ planFirst: true })
    const checked = planSwitch(on)
    expect(checked).toContain('checked=""')
    const described = checked.match(/aria-describedby="([^"]+)"/)![1]!
    expect(on).toContain(`id="${described}"`)
    expect(textOf(on)).toContain(en('specs.agent.chat.planFirst.hint'))
  })

  test('hidden while the kill switch is off (no handler); a question sent with Plan first says so, its answer and other questions do not', () => {
    expect(planSwitch(view({}, { onPlanFirst: undefined }))).toBe('')
    const html = view({ messages: [...planned, question({ id: Q2, text: 'Plain' }), msg({ id: A2 })] })
    expect(html.match(/data-chat-plan-first=""/g)).toHaveLength(1)
    expect(textOf(html)).toContain(en('specs.agent.chat.planFirst.sent'))
  })

  test('a waiting Plan first question that could not start because a switch was turned off names Plan first too', () => {
    const failed = question({ id: Q2, status: 'failed', errorCode: 'feature_disabled', delivery: 'queue', queuedAt: AT, planOnly: true })
    expect(waitingProblemKey(failed)).toBe('specs.agent.chat.queue.failed.featureDisabledPlan')
    expect(waitingProblemKey({ ...failed, planOnly: undefined })).toBe('specs.agent.chat.queue.failed.featureDisabled')
    expect(waitingProblemKey({ ...failed, errorCode: 'limit_reached' })).toBe('specs.agent.chat.queue.failed.limitReached')
    expect(textOf(view({ messages: [...planned, failed] }))).toContain(en('specs.agent.chat.queue.failed.featureDisabledPlan'))
  })
})
