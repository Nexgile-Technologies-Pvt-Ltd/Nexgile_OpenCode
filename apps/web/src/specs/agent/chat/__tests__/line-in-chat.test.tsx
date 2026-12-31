/**
 * TIM-4: a question whose answer waits in line for a workspace, in the chat. In the store: other words for it (the page's text goes with them, so that nobody
 * changes what another tab wrote), and what each refusal does. As drawn: the card in the place of the answer, the box that can still queue a question, and
 * the time of the answer, which counts from when the work began.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type AgentChat, type AgentChatMessage, type WaitingWork } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { LineCard } from '../../../../cloud/line/LineCard'
import { AskAgentView, type AskAgentViewProps } from '../AskAgentPanel'
import { isInLine } from '../code-repositories'
import { othersInLine, questionInLine } from '../LineInChat'
import { answerSeconds, begunAt, stepSeconds } from '../progress'
import { createChatStore, type ChatClient, type ChatState } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const Q = '01a2273d-97a2-7000-9e62-0000000000b1'
const A = '01a2273d-97a2-7000-9e62-0000000000b2'
const AT = '2026-12-30T10:00:00.000Z'
const LATER = '2026-12-30T10:30:00.000Z'

const chat: AgentChat = { id: CHAT, projectId: PROJECT, title: 'Orders', context: null, automation: null, messageCount: 2, streaming: true, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, createdAt: AT, updatedAt: AT } as unknown as AgentChat
const msg = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: A, chatId: CHAT, role: 'agent', text: '', status: 'streaming', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null, ...over,
})
const wait = (state: 'getting' | 'over', at = AT) => ({ main: 0, onDemand: 0, opened: [], wait: { state, at, for: 'line' as const } })
const question = msg({ id: Q, role: 'person', text: 'How long does an order wait?', status: 'done' })
const waits = msg({ codeRead: wait('getting') })

const refusal = (status: number, code: string) => new PlatformApiError({ status, code: code as never, message: code })

function store(change: () => unknown, messages: () => AgentChatMessage[] = () => [question, waits]) {
  const calls: Array<{ route: string; input: unknown }> = []
  const client = {
    async call(route: string, input: unknown) {
      calls.push({ route, input })
      if (route === 'specs.agentChats.list') return { items: [chat], nextCursor: null }
      if (route === 'specs.agentChats.get') return { chat, messages: messages() }
      if (route !== 'specs.agentChats.changeWaiting') return {}
      const out = change()
      if (out instanceof Error) throw out
      return out
    },
    events: async () => new Promise<Response>(() => undefined),
  } as unknown as ChatClient
  return { store: createChatStore({ client, orgId: ORG, projectId: PROJECT, setTimer: () => 0, clearTimer: () => {} }), calls, routes: () => calls.map((c) => c.route) }
}

describe('other words for a question that waits', () => {
  test('they go with the words that this page showed, and stand in the chat at once', async () => {
    const { store: s, calls } = store(() => ({ message: { ...question, text: 'How long may an order wait?' } }))
    await s.open(CHAT)
    expect(await s.changeWaiting(Q, 'How long may an order wait?')).toBeNull()
    expect(calls.at(-1)).toEqual({ route: 'specs.agentChats.changeWaiting', input: { params: { orgId: ORG, chatId: CHAT, messageId: Q }, body: { text: 'How long may an order wait?', was: 'How long does an order wait?' } } })
    expect(s.snapshot().messages.find((m) => m.id === Q)!.text).toBe('How long may an order wait?')
  })

  test('changed in another tab, or begun meanwhile: it says so, and the chat is read again', async () => {
    for (const [refused, key] of [[refusal(409, 'conflict'), 'specs.agent.chat.line.changedElsewhere'], [refusal(409, 'not_queued'), 'specs.agent.chat.line.begun']] as const) {
      let text = question.text
      const { store: s, routes } = store(() => refused, () => [{ ...question, text }, waits])
      await s.open(CHAT)
      text = 'What another tab wrote'
      expect(await s.changeWaiting(Q, 'Mine')).toEqual({ key })
      expect(routes().filter((r) => r === 'specs.agentChats.get')).toHaveLength(2)
      expect(s.snapshot().messages.find((m) => m.id === Q)!.text).toBe('What another tab wrote')
    }
  })

  test('without the network the words stay as they were, with why', async () => {
    const { store: s, routes } = store(() => new TypeError('Failed to fetch'))
    await s.open(CHAT)
    expect((await s.changeWaiting(Q, 'Mine'))!.key).toStartWith('specs.agent.')
    expect(routes().filter((r) => r === 'specs.agentChats.get')).toHaveLength(1)
    expect(s.snapshot().messages.find((m) => m.id === Q)!.text).toBe(question.text)
  })

  test('words that nobody saved when the answer began go into the box, after what stands there, with a word about it', async () => {
    const { store: s } = store(() => ({}))
    await s.open(CHAT)
    s.setDraft('And what about returns?')
    s.keepWords('How long may an order wait?')
    expect(s.snapshot().draft).toContain('How long may an order wait?')
    expect(s.snapshot().draft).toContain('And what about returns?')
    expect(s.snapshot().notices.map((n) => n.key)).toEqual(['specs.agent.chat.line.wordsKept'])
  })
})

describe('which question can still be changed', () => {
  test('the last one before an answer that has not begun', () => {
    expect(isInLine(waits)).toBe(true)
    expect(questionInLine([question, waits], waits)?.id).toBe(Q)
    const old = msg({ id: 'q0', role: 'person', status: 'done' })
    expect(questionInLine([old, msg({ id: 'a0', status: 'done' }), question, waits], waits)?.id).toBe(Q)
  })

  test('not one whose answer began before, the answers to a card, or a summary', () => {
    for (const over of [{ text: 'The first part' }, { stepCount: 2 }, { summary: true as const }]) expect(questionInLine([question, { ...waits, ...over }], { ...waits, ...over })).toBeNull()
    expect(questionInLine([{ ...question, answers: [] as never }, waits], waits)).toBeNull()
    expect(questionInLine([waits], waits)).toBeNull()
  })

  test('the request of the open chat is in its place, so only the others stand below', () => {
    const entry = (chatId: string): WaitingWork => ({ id: chatId, kind: 'chat', project: null, title: null, place: 1, aboutSeconds: 60, askedAt: AT, reason: 'plan', work: { type: 'chat', projectId: PROJECT, chatId, messageId: A } })
    const mine = [entry(CHAT), entry('other'), { ...entry('x'), work: null }]
    expect(othersInLine(mine, CHAT).map((w) => w.id)).toEqual(['other', 'x'])
    expect(othersInLine(mine, null)).toHaveLength(3)
  })
})

describe('the time of an answer', () => {
  test('counts from when its workspace was free: the time in line is not work', () => {
    const begun = msg({ codeRead: wait('over', LATER) })
    const now = Date.parse(LATER) + 12_000
    expect([begunAt(begun), answerSeconds(begun, now)]).toEqual([LATER, 12])
    expect(answerSeconds({ ...begun, finishedAt: '2026-12-30T10:30:40.000Z' }, now)).toBe(40)
    expect(stepSeconds(begun, { startedAt: '2026-12-30T10:30:07.000Z' })).toBe(7)
  })

  test('an answer that did not wait, still waits, or waited for the code counts from its question', () => {
    const now = Date.parse(AT) + 30_000
    for (const codeRead of [undefined, wait('getting'), { ...wait('over', LATER), wait: { state: 'over' as const, at: LATER } }]) expect(answerSeconds(msg(codeRead ? { codeRead } : {}), now)).toBe(30)
  })
})

describe('as drawn', () => {
  const view = (messages: AgentChatMessage[], over: Partial<AskAgentViewProps> = {}, state: Partial<ChatState> = {}) =>
    render(createElement(AskAgentView, {
      state: { chats: [chat], chatId: CHAT, messages, opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state } as ChatState,
      place: { orgSlug: 'acme', projectKey: 'AGT' }, locale: 'en', confirmingDelete: null, queueOn: true,
      onOpen: () => {}, onDraft: () => {}, onSend: () => {}, onCancel: () => {}, onAskDelete: () => {}, onDelete: () => {}, onApply: () => {}, ...over,
    } as AskAgentViewProps))
  const card = createElement(LineCard, { of: 'request', waits: { place: 2, waiting: 3, aboutSeconds: 360, reason: 'plan', running: 3, max: 3 }, locale: 'en', onOut: () => {} })

  test('the card stands in the place of the answer, without a second way to cancel it and without a word that the agent answers', () => {
    const html = view([question, waits], { line: { own: card, below: createElement('i', { 'data-below': '' }) } })
    const text = textOf(html)
    expect(text).toContain('Your request waits in line: place 2')
    expect(html).not.toContain('data-chat-cancel')
    expect(text).not.toContain('The agent is answering')
    expect(html).toContain('data-below')
    expect(html).toMatch(/<li class="flex flex-col gap-1.5 " data-chat-message="agent"/)
  })

  test('the box still queues a question, says what it waits for, and steers nothing into an answer that has not begun', () => {
    const html = view([question, waits], { line: { own: card, below: null } }, { draft: 'And the returns?' })
    expect(html).toContain('data-chat-queue=""')
    expect(html).not.toContain('data-chat-steer')
    expect(textOf(html)).toContain('Your request waits in line. Queue asks this after its answer.')
  })

  test('once it began, everything is as for any answer', () => {
    const html = view([question, msg({ codeRead: wait('over', LATER) })], { line: { own: null, below: null } })
    expect(html).not.toContain('data-line-card')
    expect(html).toContain('data-chat-cancel')
    expect(html).toContain('data-chat-steer')
  })
})
