/**
 * QAL-1: a press that is the question itself sends its request once; what stays in the box, unsent, is what the person has to see first.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentChat, SkillSummary } from '@nexgile/platform-client'
import { askAtOnce, chatAtIt, holdsOnly, type AskAtOnceInput } from '../ask-at-once'
import { agentDrawerSnapshot, closeAgentDrawer, resetAgentDrawer } from '../chat/drawer-state'
import { chatSkillOf } from '../chat/skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../chat/store'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const ORG = ID(1)
const DOC = ID(7)
const REQUEST = 'Write the requirements of “Keep the basket”.'
const SOURCE = 'builtin/executive-summary'
// the skills are kept per project for the whole run, so no other test may have the same ids
let last = 818_100

const chat = (over: Partial<AgentChat>): AgentChat =>
  ({ id: ID(50), projectId: ID(2), title: REQUEST, context: { kind: 'document', documentId: DOC }, automation: null, messageCount: 2, streaming: true, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z', ...over }) as AgentChat
const skill = { id: ID(30), name: 'executive-summary', title: 'One-page summary', description: 'A skill', category: 'documents', source: SOURCE } as unknown as SkillSummary

/** A project of its own per test: the stores are kept per project. `refuse`: the question is not taken. */
function setUp({ chats = [], refuse = false, isReady = true }: { chats?: AgentChat[]; refuse?: boolean; isReady?: boolean } = {}) {
  const projectId = ID(++last)
  const sent: Array<Record<string, unknown>> = []
  const routes: string[] = []
  const client = {
    async call(route: string, input: { body?: Record<string, unknown>; params: { chatId?: string } }) {
      routes.push(route)
      if (route === 'specs.agentJobs.readiness') return { ready: isReady, reason: isReady ? null : 'no_default_connection', canFix: true, connection: null }
      if (route === 'specs.agentChats.list') return { items: chats, nextCursor: null }
      if (route === 'specs.skills.list') return { items: [skill] }
      if (route === 'specs.agentChats.create') return { chat: chat({ id: ID(60), title: '', streaming: false, messageCount: 0, context: (input.body?.context ?? null) as AgentChat['context'] }) }
      if (route === 'specs.agentChats.get') return { chat: chats.find((one) => one.id === input.params.chatId), messages: [] }
      if (route !== 'specs.agentChats.send') throw new Error(`no answer for ${route}`)
      sent.push(input.body!)
      if (refuse) throw new Error('the network is gone')
      const at = { chatId: input.params.chatId, createdAt: '2026-12-29T00:00:00.000Z', proposals: [], status: 'streaming' }
      return { question: { ...at, id: ID(61), role: 'person', text: input.body!.text, status: 'done' }, answer: { ...at, id: ID(62), role: 'agent', text: '' } }
    },
    events: async () => new Response(new ReadableStream()),
  } as unknown as ChatClient
  const input: AskAtOnceInput = { orgId: ORG, projectId, request: REQUEST, source: null, context: { kind: 'document', documentId: DOC }, client }
  return { input, sent, routes, store: chatStoreFor(client, { orgId: ORG, projectId }) }
}

afterEach(() => {
  resetChatStores()
  resetAgentDrawer()
})

describe('a press', () => {
  test('sends the request about the page, in a new chat of the drawer, and empties the box', async () => {
    const { input, sent, store } = setUp()
    expect(await askAtOnce(input)).toBe('sent')
    expect(sent).toEqual([{ text: REQUEST, context: { kind: 'document', documentId: DOC } }])
    expect(store.snapshot()).toMatchObject({ chatId: ID(60), draft: '' })
    expect(agentDrawerSnapshot().open).toBe(true)
  })

  test('without an AI connection leaves the request in the box, also where nobody read that yet: no empty chat is made for it', async () => {
    const { input, sent, routes, store } = setUp({ isReady: false })
    expect(await askAtOnce(input)).toBe('filled')
    expect(routes).not.toContain('specs.agentChats.create')
    expect(sent).toEqual([])
    expect(store.snapshot()).toMatchObject({ chatId: null, draft: REQUEST })
    expect(agentDrawerSnapshot().open).toBe(true)
  })

  test('takes the built-in skill with it', async () => {
    const { input, sent } = setUp()
    expect(await askAtOnce({ ...input, source: SOURCE })).toBe('sent')
    expect(sent).toMatchObject([{ skillId: ID(30) }])
  })

  test('twice asks once, and again while the agent writes only opens that chat', async () => {
    const { input, sent, store } = setUp()
    expect(await Promise.all([askAtOnce(input), askAtOnce(input)])).toEqual(['sent', 'sent'])
    closeAgentDrawer()
    expect(await askAtOnce(input)).toBe('goesOn')
    expect(sent).toHaveLength(1)
    expect(store.snapshot().chatId).toBe(ID(60))
    expect(agentDrawerSnapshot().open).toBe(true)
  })

  test('opens the chat that asks something for the same page, from before a reload', async () => {
    const { input, sent, store } = setUp({ chats: [chat({ streaming: false, needsInput: true })] })
    store.setDraft('My own words')
    expect(await askAtOnce(input)).toBe('goesOn')
    expect(sent).toEqual([])
    expect(store.snapshot()).toMatchObject({ chatId: ID(50), draft: 'My own words' })
  })

  test('leaves the request in the box beside words, a chip or a skill of the person', async () => {
    const words = setUp()
    words.store.setDraft('Only by card')
    expect(await askAtOnce(words.input)).toBe('filled')
    expect(words.store.snapshot().draft).toBe(`${REQUEST}\n\nOnly by card`)
    const chip = setUp()
    chip.store.addReferences([{ key: 'document:x', ref: { kind: 'document', id: ID(8) }, kind: 'document', label: 'Tech' }])
    expect(await askAtOnce(chip.input)).toBe('filled')
    const chosen = setUp()
    chosen.store.chooseSkill(chatSkillOf(skill))
    expect(await askAtOnce(chosen.input)).toBe('filled')
    expect([...words.sent, ...chip.sent, ...chosen.sent]).toEqual([])
  })

  test('that is refused leaves the request in the box with the reason', async () => {
    const { input, sent, store } = setUp({ refuse: true })
    expect(await askAtOnce(input)).toBe('filled')
    expect(sent).toHaveLength(1)
    expect(store.snapshot().draft).toBe(REQUEST)
    expect(store.snapshot().problem).not.toBeNull()
    // the press again tries again
    expect(await askAtOnce(input)).toBe('filled')
    expect(sent).toHaveLength(2)
  })

  test('sends nothing once the person closed the drawer', async () => {
    const { input, sent } = setUp()
    let looks = 0
    const watch = { closed: () => ++looks > 2, stop: () => {} }
    expect(await askAtOnce({ ...input, watch })).toBe('filled')
    expect(await askAtOnce({ ...input, watch: { closed: () => true, stop: () => {} } })).toBe('closed')
    expect(sent).toEqual([])
  })
})

test('the chat that is at it: the same words about the same page, being written or waiting for answers', () => {
  const asked = { request: REQUEST, context: { kind: 'document' as const, documentId: DOC } }
  expect(chatAtIt([chat({})], asked)).toBe(ID(50))
  expect(chatAtIt([chat({ context: { kind: 'document', documentId: ID(8) } })], asked)).toBeNull()
  expect(chatAtIt([chat({ title: 'What is it?' })], asked)).toBeNull()
  expect(chatAtIt([chat({ streaming: false })], asked)).toBeNull()
  expect(chatAtIt(undefined, asked)).toBeNull()
  expect(chatAtIt([chat({ context: { kind: 'page', page: 'specs' } })], { request: REQUEST, context: null })).toBe(ID(50))
})

test('only the request and its own skill go unseen', () => {
  const box = { draft: REQUEST, references: [], files: [], skill: null, busy: false }
  const own = chatSkillOf(skill)
  expect(holdsOnly(box, { request: REQUEST, source: null })).toBe(true)
  expect(holdsOnly({ ...box, skill: own }, { request: REQUEST, source: SOURCE })).toBe(true)
  expect(holdsOnly({ ...box, skill: own }, { request: REQUEST, source: null })).toBe(false)
  expect(holdsOnly({ ...box, busy: true }, { request: REQUEST, source: null })).toBe(false)
  expect(holdsOnly({ ...box, files: [{}] as never }, { request: REQUEST, source: null })).toBe(false)
})
