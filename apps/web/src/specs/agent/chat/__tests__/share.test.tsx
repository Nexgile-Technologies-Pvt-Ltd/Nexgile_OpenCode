/**
 * AGT-6 in the web app without a DOM: Share on work item in the chat (the button, the dialog's form and list, the
 * sentences of its refusals), the item's Agent chats (the list and a copy's messages, read-only), and Start agent
 * chat (the drawer opens on a new chat with the item's chip back).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type AgentChat, type AgentChatMessage, type SharedAgentChatMessage, type SharedAgentChatSummary } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { SharedChatsList, SharedMessage, type ItemSharedChatsProps } from '../../../items/ItemSharedChats'
import { AskAgentView, type AskAgentViewProps } from '../AskAgentPanel'
import { agentDrawerSnapshot, removeAgentChip, resetAgentDrawer, startAgentChat, useAgentContext } from '../drawer-state'
import { canShareChat, itemKeyOf, itemKeyOfLabel, shareProblem, sharedChatsProblem } from '../share'
import { SharedOnList, shareForm, type ShareListState } from '../ShareChatDialog'
import type { ChatState } from '../store'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const AT = '2026-12-19T10:00:00.000Z'
const NOW = Date.parse('2026-12-19T10:05:00.000Z')
const place = { orgSlug: 'acme', projectKey: 'NEX' }

const chat: AgentChat = { id: CHAT, projectId: CHAT, title: 'Why 15 minutes?', context: null, automation: null, messageCount: 2, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT }
const message = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: '01a2273d-97a2-7000-9e62-0000000000b2',
  chatId: CHAT,
  role: 'agent',
  text: 'Support asked for it.',
  status: 'done',
  errorCode: null,
  seq: 2,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: 0.01,
  model: null,
  createdAt: AT,
  finishedAt: AT,
  ...over,
})
const question = message({ id: '01a2273d-97a2-7000-9e62-0000000000b1', role: 'person', text: 'Why 15 minutes?', costUsd: null })

const view = (state: Partial<ChatState> = {}, over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [chat], chatId: CHAT, messages: [question, message()], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state },
      place,
      locale: 'en',
      confirmingDelete: null,
      onOpen: () => {},
      onDraft: () => {},
      onSend: () => {},
      onCancel: () => {},
      onAskDelete: () => {},
      onDelete: () => {},
      onApply: () => {},
      ...over,
    }),
  )

const share = (over: Partial<SharedAgentChatSummary> = {}): SharedAgentChatSummary => ({
  id: '01a2273d-97a2-7000-9e62-0000000000c1',
  chatId: CHAT,
  item: { id: '01a2273d-97a2-7000-9e62-0000000000d1', key: 'NEX-12', title: 'Lock the account 🔒' },
  title: 'Why 15 minutes?',
  messageCount: 2,
  sharedBy: '01a2273d-97a2-7000-9e62-0000000000e1',
  sharedByName: 'Olivia Owner',
  sharedAt: AT,
  canUnshare: false,
  ...over,
})
const apiError = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code, message: code, ...(details !== undefined ? { details } : {}) } as never)

describe('Share on work item in the chat', () => {
  test('beside Delete once an answer is finished, for a person who may share; never while the only answer streams', () => {
    const html = view({}, { onShare: () => {} })
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*data-chat-share=""[^>]*>Share on work item…<\/button>/)
    expect(html.indexOf('data-chat-share=""')).toBeLessThan(html.indexOf('data-chat-delete=""'))
    // no Share without the right (a Viewer) or while sharing is off: the view is given no onShare
    expect(view()).not.toContain('data-chat-share=""')
    // nothing finished yet
    expect(view({ messages: [question, message({ status: 'streaming', finishedAt: null })] }, { onShare: () => {} })).not.toContain('data-chat-share=""')
    // a failed answer is a finished turn (the copy says it failed)
    expect(view({ messages: [question, message({ status: 'failed', text: '' })] }, { onShare: () => {} })).toContain('data-chat-share=""')
    // while a request of the chat runs, it waits
    expect(view({ busy: true }, { onShare: () => {} })).toMatch(/<button[^>]*disabled=""[^>]*data-chat-share=""/)
  })

  test('the key typed: capitals, spaces trimmed, anything else refused before a request; already shared there says Share again replaces it', () => {
    expect(itemKeyOf(' nex-12 ')).toBe('NEX-12')
    for (const bad of ['', 'NEX', '12', 'NEX-0', 'NEX-12-3', 'N-1', 'NEX 12', '<b>NEX-1</b>', 'NEX-1🔒']) expect(itemKeyOf(bad)).toBeNull()
    expect(itemKeyOfLabel('NEX-12 Lock the account')).toBe('NEX-12')
    expect(itemKeyOfLabel('Requirements')).toBeNull()
    expect(shareForm('', [])).toEqual({ key: null, typed: false, already: false, hint: 'specs.agent.chat.share.itemHint' })
    expect(shareForm('nex', [])).toMatchObject({ key: null, typed: true, hint: 'specs.agent.chat.share.notAKey' })
    expect(shareForm('nex-12', [share()])).toMatchObject({ key: 'NEX-12', already: true, hint: 'specs.agent.chat.share.againHint' })
    expect(shareForm('NEX-13', [share()])).toMatchObject({ key: 'NEX-13', already: false, hint: 'specs.agent.chat.share.itemHint' })
    expect(canShareChat([question])).toBe(false)
    expect(canShareChat([question, message({ status: 'canceled' })])).toBe(true)
  })

  test('each refusal has its sentence; the session’s own show nothing', () => {
    const say = (error: unknown) => {
      const p = shareProblem(error, 'NEX-99')
      return p.silent ? null : en(p.key, p.values)
    }
    expect(say(apiError(403, 'feature_disabled', { flag: 'specs.agent_chat_sharing' }))).toBe('Sharing chats is turned off for now.')
    expect(say(apiError(400, 'validation_failed', [{ path: 'body.item', message: 'x' }]))).toBe('There is no work item NEX-99 here.')
    expect(say(apiError(400, 'validation_failed', [{ path: 'chatId', message: 'x' }]))).toBe('This chat has no finished answer yet. Share it once the agent has answered.')
    expect(say(apiError(403, 'forbidden'))).toBe('Your role here lets you read shared chats, not share them.')
    expect(say(apiError(404, 'not_found'))).toBe('This chat is no longer there.')
    expect(say(apiError(422, 'limit_reached', { limit: 'shared_chat_chars', max: 400000 }))).toContain('too long to share')
    expect(say(apiError(422, 'limit_reached', { limit: 'shared_chats_per_item', max: 20 }))).toContain('NEX-99 already has as many shared chats')
    expect(say(apiError(429, 'rate_limited'))).toContain('Try again in a few minutes')
    expect(say(apiError(500, 'internal'))).toBe('The chat could not be shared. Try again.')
    expect(say(apiError(401, 'unauthenticated'))).toBeNull()
    expect(en(sharedChatsProblem(apiError(403, 'forbidden')).key)).toContain('Only the person who shared this chat')
    expect(sharedChatsProblem(apiError(404, 'not_found')).key).toBe('specs.workItems.sharedChats.errors.gone')
  })

  test('the dialog’s list: reading, refused with Try again, none, and each item linked with Unshare named for it', () => {
    const list = (state: ShareListState, unsharing: string | null = null) =>
      render(createElement(SharedOnList, { list: state, place, now: NOW, locale: 'en', unsharing, busy: false, onRetry: () => {}, onUnshare: () => {}, onFollow: () => {} }))
    expect(textOf(list({ status: 'loading' }))).toBe('Reading where this chat is shared…')
    expect(textOf(list({ status: 'error', problem: { key: 'specs.workItems.sharedChats.errors.unexpected' } }))).toBe('The shared chats could not be read. Try again. Try again')
    expect(textOf(list({ status: 'ready', items: [] }))).toBe('This chat is not shared on any work item.')
    const html = list({ status: 'ready', items: [share({ canUnshare: true }), share({ id: '01a2273d-97a2-7000-9e62-0000000000c2', item: { id: '01a2273d-97a2-7000-9e62-0000000000d2', key: 'NEX-13', title: '<img src=x onerror=alert(1)>' } })] })
    expect(html).toContain('href="/o/acme/specs/NEX/items/NEX-12"')
    expect(textOf(html)).toContain('NEX-12 Lock the account 🔒 shared 5 minutes ago Unshare')
    expect(html).toContain('aria-label="Unshare from NEX-13"')
    // a title is text, never markup
    expect(html).not.toContain('<img')
    // one Unshare at a time
    expect(list({ status: 'ready', items: [share()] }, share().id)).toMatch(/disabled=""[^>]*data-chat-unshare=""[^>]*>Unsharing…/)
  })
})

describe('the Agent chats of a work item', () => {
  const props: ItemSharedChatsProps = { client: { call: (() => Promise.reject(new Error('not here'))) as never }, orgId: 'o', orgSlug: 'acme', projectKey: 'NEX', itemKey: 'NEX-12', now: NOW, locale: 'en' }
  const section = (list: Parameters<typeof SharedChatsList>[0]['list']) => render(createElement(SharedChatsList, { list, props, onRetry: () => {}, onUnshare: () => {} }))

  test('none yet says how to share one; each chat: title, who shared it and when, its messages, Show chat; Unshare only for the sharer and the managers', () => {
    expect(textOf(section({ status: 'ready', items: [] }))).toBe(en('specs.workItems.sharedChats.none'))
    const html = section({ status: 'ready', items: [share(), share({ id: '01a2273d-97a2-7000-9e62-0000000000c2', title: '  ', sharedBy: null, sharedByName: null, messageCount: 1, canUnshare: true })] })
    const text = textOf(html)
    expect(text).toContain('Why 15 minutes? Olivia Owner · 5 minutes ago · 2 messages Show chat')
    // a chat without a title, by a person deleted since; the one who may unshare sees Unshare
    expect(text).toContain('Untitled chat Former member · 5 minutes ago · 1 message Show chat Unshare')
    expect(html.match(/data-shared-chat-unshare=""/g)).toHaveLength(1)
    expect(html).toMatch(/aria-expanded="false"[^>]*data-shared-chat-toggle=""/)
    expect(textOf(section({ status: 'loading' }))).toBe('Reading the shared chats…')
    expect(textOf(section({ status: 'error', problem: { key: 'specs.workItems.sharedChats.errors.unexpected' } }))).toContain('Try again')
  })

  test('a copy’s messages, read-only: a question as written, an answer as Markdown, its skills, a Questions card and the answers', () => {
    const m = (over: Partial<SharedAgentChatMessage>): string =>
      render(createElement('ol', null, createElement(SharedMessage, { message: { role: 'agent', text: '', status: 'done', citations: [], skills: [], createdAt: AT, ...over }, place, id: 'copy:0' })))
    const asked = m({ role: 'person', text: 'Why **15** minutes?\n<script>alert(1)</script>' })
    expect(textOf(asked)).toBe('Person Why **15** minutes? <script>alert(1)</script>')
    expect(asked).not.toContain('<script>')
    const answered = m({ text: 'Because **support** asked.', skills: ['Lockout rules'], questions: [{ text: 'How many tries?', options: ['3', '5'] }, { text: 'Who signs off?', options: [] }] })
    expect(answered).toContain('<strong>support</strong>')
    expect(textOf(answered)).toBe('Agent Used skill: Lockout rules Because support asked. How many tries? (3 / 5) Who signs off?')
    expect(textOf(m({ role: 'person', answers: { skipped: false, items: [{ question: 'How many tries?', answer: '5' }], note: 'Keep it cheap' } }))).toBe('Person How many tries? 5 Note: Keep it cheap')
    expect(textOf(m({ role: 'person', answers: { skipped: true, items: [], note: null } }))).toBe('Person Skipped the questions.')
    expect(textOf(m({ text: 'Guests can pay.', summary: true }))).toBe('Summary of the chat before this one Guests can pay.')
    expect(textOf(m({ status: 'failed' }))).toBe('Agent Did not finish')
    expect(textOf(m({ status: 'canceled', text: 'Partly' }))).toBe('Agent Canceled Partly')
  })
})

describe('Start agent chat', () => {
  afterEach(() => resetAgentDrawer())

  test('opens the drawer on a new chat with the focus asked for, and brings back the item’s chip if it was removed', () => {
    resetAgentDrawer()
    const before = agentDrawerSnapshot()
    // the item's page named it, and the person removed its chip earlier
    function Page() {
      useAgentContext({ context: { kind: 'workItem', itemId: '01a2273d-97a2-7000-9e62-0000000000d1' }, label: 'NEX-12 Lock the account', itemKey: 'NEX-12' })
      return null
    }
    render(createElement(Page))
    removeAgentChip()
    startAgentChat()
    const after = agentDrawerSnapshot()
    expect(after.open).toBe(true)
    expect(after.removed).toBeNull()
    expect(after.newChatRequest).toBe(before.newChatRequest + 1)
    expect(after.focusRequest).toBe(before.focusRequest + 1)
  })
})
