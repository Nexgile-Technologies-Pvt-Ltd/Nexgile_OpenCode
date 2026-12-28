/**
 * AGT-7: the model of a chat in the web app. The picker's values (a model id with "/" in it, the default), the list
 * read once and again after a minute (a failed read keeps the list shown), what the picker shows (Default naming the
 * default connection and model, a group per connection, a chat's model no longer allowed marked with its line, hidden
 * while there is nothing to choose), the store (a model chosen before the first question starts the chat with it, and
 * stays for the next new chat; for an open chat it is a change of the chat; the kill switch off starts on the
 * default), the sentences of a refused model, and an answer that names its model and its fallback.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChat, AgentChatMessage, AgentModels } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, type AskAgentViewProps } from '../AskAgentPanel'
import { choiceOfValue, createModelsSource, MODELS_FRESH_MS, modelGroups, modelValue, offersChoice, pickerShape, sameChoice, type ModelsClient, type ModelsState } from '../chat-models'
import { ModelPicker } from '../ModelPicker'
import { chatProblem, historyProblem, modelProblem, sendProblem } from '../model'
import { createChatStore, type ChatClient, type ChatState } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const AT = '2026-12-19T10:00:00.000Z'

const LIST: AgentModels = {
  default: { connection: 'main', connectionName: 'Main', model: 'claude-main' },
  models: [
    { connection: 'fast', connectionName: 'Fast 快', model: 'deepseek-chat' },
    { connection: 'fast', connectionName: 'Fast 快', model: 'openai/gpt-5' },
    { connection: 'main', connectionName: 'Main', model: 'claude-main' },
  ],
}
const ready = (list: AgentModels = LIST): ModelsState => ({ status: 'ready', list })
const refusal = (status: number, code: string, details?: unknown) => Object.assign(new Error(code), { status, code, ...(details ? { details } : {}) })
const notAllowed = () => refusal(400, 'validation_failed', [{ path: 'body.model', message: 'specs.agent.chat.model.notAllowed' }])

describe("the picker's values", () => {
  test('a choice is <connection>/<model>, the first "/" parting them; the default is empty', () => {
    expect(modelValue(null)).toBe('')
    expect(modelValue({ connection: 'fast', model: 'openai/gpt-5' })).toBe('fast/openai/gpt-5')
    expect(choiceOfValue('fast/openai/gpt-5')).toEqual({ connection: 'fast', model: 'openai/gpt-5' })
    expect(choiceOfValue('main/模型😀')).toEqual({ connection: 'main', model: '模型😀' })
    for (const v of ['', 'fast', '/x', 'fast/']) expect(choiceOfValue(v)).toBeNull()
    expect(sameChoice(null, undefined)).toBe(true)
    expect(sameChoice({ connection: 'a', model: 'm' }, { connection: 'a', model: 'm' })).toBe(true)
    expect(sameChoice({ connection: 'a', model: 'm' }, { connection: 'b', model: 'm' })).toBe(false)
    expect(sameChoice({ connection: 'a', model: 'm' }, null)).toBe(false)
  })

  test('groups by connection in the list order; the default is always offered', () => {
    expect(modelGroups(LIST)).toEqual([
      { connection: 'fast', connectionName: 'Fast 快', models: ['deepseek-chat', 'openai/gpt-5'] },
      { connection: 'main', connectionName: 'Main', models: ['claude-main'] },
    ])
    expect(offersChoice(LIST, null)).toBe(true)
    expect(offersChoice(LIST, { connection: 'fast', model: 'openai/gpt-5' })).toBe(true)
    expect(offersChoice(LIST, { connection: 'main', model: 'deepseek-chat' })).toBe(false)
  })

  test('shown while there is something to choose; a choice the list no longer holds is unavailable once read', () => {
    expect(pickerShape(ready(), null)).toEqual({ show: true, unavailable: false })
    expect(pickerShape(ready({ default: LIST.default, models: [] }), null)).toEqual({ show: false, unavailable: false })
    expect(pickerShape(ready({ default: LIST.default, models: [] }), { connection: 'fast', model: 'x' })).toEqual({ show: true, unavailable: true })
    expect(pickerShape({ status: 'loading', list: null }, null)).toEqual({ show: false, unavailable: false })
    expect(pickerShape({ status: 'loading', list: null }, { connection: 'fast', model: 'x' })).toEqual({ show: true, unavailable: false })
    expect(pickerShape({ status: 'failed', list: null }, null)).toEqual({ show: true, unavailable: false })
    // a list kept from before a failed read: not marked unavailable on what may be old news
    expect(pickerShape({ status: 'failed', list: LIST }, { connection: 'gone', model: 'x' })).toEqual({ show: true, unavailable: false })
  })
})

describe('the list, read once', () => {
  function client(answers: Array<AgentModels | Error>) {
    const calls: unknown[] = []
    const c = {
      async call(route: string, input: unknown) {
        calls.push([route, input])
        const a = answers.shift()
        if (!a) throw new Error('no answer')
        if (a instanceof Error) throw a
        return a
      },
    } as unknown as ModelsClient
    return { c, calls }
  }

  test('read once; again after a minute or when forced; two loads at once share one read', async () => {
    let now = 1_000
    const { c, calls } = client([LIST, LIST, LIST])
    const s = createModelsSource(c, ORG, PROJECT, () => now)
    await Promise.all([s.load(), s.load()])
    expect(calls).toEqual([['specs.agentModels.list', { params: { orgId: ORG, projectId: PROJECT } }]])
    expect(s.snapshot()).toEqual({ status: 'ready', list: LIST })
    await s.load()
    expect(calls.length).toBe(1)
    now += MODELS_FRESH_MS
    await s.load()
    expect(calls.length).toBe(2)
    await s.load({ force: true })
    expect(calls.length).toBe(3)
  })

  test('a failed first read says so; a failed read again keeps the list shown', async () => {
    let now = 0
    const { c } = client([refusal(500, 'internal'), LIST, refusal(503, 'unavailable')])
    const s = createModelsSource(c, ORG, PROJECT, () => now)
    await s.load()
    expect(s.snapshot()).toEqual({ status: 'failed', list: null })
    await s.load()
    expect(s.snapshot()).toEqual({ status: 'ready', list: LIST })
    now += MODELS_FRESH_MS
    await s.load()
    expect(s.snapshot()).toEqual({ status: 'ready', list: LIST })
  })
})

describe('the picker as drawn', () => {
  const picker = (state: ModelsState, value: Parameters<typeof ModelPicker>[0]['value'], disabled = false) => render(createElement(ModelPicker, { state, value, disabled, onChange: () => {} }))

  test('Default names the default connection and model, then a group per connection; the choice is selected', () => {
    const html = picker(ready(), { connection: 'fast', model: 'openai/gpt-5' })
    expect(textOf(html)).toContain(en('specs.agent.chat.model.label'))
    expect(html).toContain(`<option value="">${en('specs.agent.chat.model.defaultNamed', { connection: 'Main', model: 'claude-main' })}</option>`)
    expect(html).toContain('<optgroup label="Fast 快"><option value="fast/deepseek-chat">deepseek-chat</option><option value="fast/openai/gpt-5" selected="">openai/gpt-5</option></optgroup>')
    expect(html).toContain('<optgroup label="Main"><option value="main/claude-main">claude-main</option></optgroup>')
    expect(html).not.toContain('data-chat-model-note')
  })

  test('its place is held while the first list is read, for nobody to press or to hear, and given back when there is nothing to choose', () => {
    for (const status of ['idle', 'loading'] as const) {
      const html = picker({ status, list: null }, null)
      expect(html).toContain('data-chat-model-wait')
      expect(html).toMatch(/aria-hidden="true"[^>]*class="invisible/)
      expect(html).toContain('disabled=""')
      expect(html).not.toContain('data-chat-model=""')
    }
    expect(picker(ready({ ...LIST, models: [] }), null)).toBe('')
    expect(picker({ status: 'loading', list: LIST }, null)).not.toContain('data-chat-model-wait')
  })

  test('the default without a model, or no default connection', () => {
    expect(picker(ready({ ...LIST, default: { connection: 'main', connectionName: 'Main', model: null } }), null)).toContain(`<option value="" selected="">${en('specs.agent.chat.model.defaultConnection', { connection: 'Main' })}</option>`)
    expect(picker(ready({ ...LIST, default: null }), null)).toContain(`<option value="" selected="">${en('specs.agent.chat.model.default')}</option>`)
  })

  test("a chat's model no longer allowed stays shown and marked, with its line; disabled while a change is on its way", () => {
    const html = picker(ready(), { connection: 'fast', model: 'deepseek-reasoner' }, true)
    expect(html).toContain(`<option value="fast/deepseek-reasoner" selected="">${en('specs.agent.chat.model.unavailableOption', { model: 'deepseek-reasoner' })}</option>`)
    expect(html).toContain('aria-invalid="true"')
    expect(html).toMatch(/<select[^>]*disabled=""[^>]*data-chat-model=""/)
    expect(textOf(html)).toContain(en('specs.agent.chat.model.unavailable'))
    expect(html).toMatch(/aria-describedby="[^"]+-note"/)
  })

  test('nothing to choose: no picker; the list could not be read: the line says so', () => {
    expect(picker(ready({ default: LIST.default, models: [] }), null)).toBe('')
    expect(textOf(picker({ status: 'failed', list: null }, null))).toContain(en('specs.agent.chat.model.failed'))
  })
})

describe('the chat store', () => {
  const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: CHAT, projectId: PROJECT, title: '', context: null, automation: null, messageCount: 0, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
  const message = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: CHAT, chatId: CHAT, role: 'agent', text: '', status: 'streaming', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null, ...over })

  function setup(answers: Record<string, (input: { body?: unknown }) => unknown>, opts: { modelsOn?: boolean } = {}) {
    const calls: Array<{ route: string; body?: unknown }> = []
    const client = {
      async call(route: string, input: { body?: unknown }) {
        calls.push({ route, body: input.body })
        const a = answers[route]
        if (!a) throw new Error(`no answer for ${route}`)
        const out = a(input)
        if (out instanceof Error) throw out
        return out
      },
      async events() {
        return new Response(new ReadableStream({ start: () => {} }))
      },
    } as unknown as ChatClient
    const store = createChatStore({ client, orgId: ORG, projectId: PROJECT, setTimer: () => 0, clearTimer: () => {}, visible: () => false, ...(opts.modelsOn !== undefined ? { modelsOn: () => opts.modelsOn! } : {}) })
    return { store, calls }
  }
  const sent = { question: message({ id: '01a2273d-97a2-7000-9e62-0000000000b1', role: 'person', status: 'done', text: 'Q' }), answer: message({ id: '01a2273d-97a2-7000-9e62-0000000000b2' }), messageId: '01a2273d-97a2-7000-9e62-0000000000b2' }
  const fast = { connection: 'fast', model: 'deepseek-chat' }

  test('chosen before the first question: the chat starts with it, and it stays for the next new chat', async () => {
    const { store, calls } = setup({
      'specs.agentChats.list': () => ({ items: [], nextCursor: null }),
      'specs.agentChats.create': (i) => ({ chat: chat({ model: (i.body as { model?: typeof fast }).model ?? null }) }),
      'specs.agentChats.send': () => sent,
    })
    expect(await store.chooseModel(fast)).toEqual({ ok: true, problem: null })
    expect(store.snapshot().model).toEqual(fast)
    expect(calls.filter((c) => c.route === 'specs.agentChats.update')).toEqual([])
    store.setDraft('Which model?')
    expect(await store.send()).toBe(true)
    expect(calls.find((c) => c.route === 'specs.agentChats.create')?.body).toEqual({ model: fast })
    expect(store.snapshot().current?.model).toEqual(fast)
    await store.open(null)
    expect(store.snapshot().model).toEqual(fast)
    store.stop()
  })

  test('the default (null) starts a chat without a model; with the kill switch off a chosen one is left out', async () => {
    for (const [modelsOn, choice] of [[true, null], [false, fast]] as const) {
      const { store, calls } = setup({ 'specs.agentChats.create': () => ({ chat: chat() }), 'specs.agentChats.send': () => sent }, { modelsOn })
      await store.chooseModel(choice)
      store.setDraft('Q')
      expect(await store.send()).toBe(true)
      expect(calls.find((c) => c.route === 'specs.agentChats.create')?.body).toEqual({})
      store.stop()
    }
  })

  test('for an open chat it is a change of the chat; a refused model comes back with its sentence, the chat unchanged', async () => {
    let answer: unknown = null
    const { store, calls } = setup({
      'specs.agentChats.list': () => ({ items: [chat()], nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat(), messages: [] }),
      'specs.agentChats.update': () => answer,
      'specs.agentChats.attachments': () => ({ items: [] }),
    })
    await store.load()
    await store.open(CHAT)
    answer = { chat: chat({ model: fast }) }
    expect(await store.chooseModel(fast)).toEqual({ ok: true, problem: null })
    expect(calls.filter((c) => c.route === 'specs.agentChats.update').map((c) => c.body)).toEqual([{ model: fast }])
    expect([store.snapshot().current?.model, store.snapshot().chats?.[0]?.model, store.snapshot().model]).toEqual([fast, fast, null])
    answer = notAllowed()
    expect(await store.chooseModel({ connection: 'fast', model: 'gone' })).toEqual({ ok: false, problem: { key: 'specs.agent.chat.model.notAllowed' } })
    expect(store.snapshot().current?.model).toEqual(fast)
    answer = refusal(403, 'feature_disabled', { flag: 'specs.agent_chat_models' })
    expect((await store.chooseModel(null)).problem).toEqual({ key: 'specs.agent.chat.model.off' })
    store.stop()
  })

  test('a model changed in another tab shows once the list is read again (the tab comes back into view)', async () => {
    let listed = [chat({ model: fast })]
    const { store } = setup({
      'specs.agentChats.list': () => ({ items: listed, nextCursor: null }),
      'specs.agentChats.get': () => ({ chat: chat({ model: fast }), messages: [] }),
      'specs.agentChats.attachments': () => ({ items: [] }),
    })
    await store.load()
    await store.open(CHAT)
    expect(store.snapshot().current?.model).toEqual(fast)
    listed = [chat({ model: null })]
    await store.load()
    expect(store.snapshot().current?.model).toBeNull()
    store.stop()
  })

  test('a new chat refused for its model: the question stays in the box with the sentence', async () => {
    const { store } = setup({ 'specs.agentChats.create': () => notAllowed() })
    await store.chooseModel(fast)
    store.setDraft('Keep me')
    expect(await store.send()).toBe(false)
    expect([store.snapshot().draft, store.snapshot().problem, store.snapshot().chatId]).toEqual(['Keep me', { key: 'specs.agent.chat.model.notAllowed', at: 'question' }, null])
    store.stop()
  })
})

describe('the sentences of a refused model', () => {
  test('a model at body.model, and the kill switch; a refused title is still the title', () => {
    expect(modelProblem(notAllowed())).toEqual({ key: 'specs.agent.chat.model.notAllowed' })
    expect(modelProblem(refusal(400, 'validation_failed', [{ path: 'body.title', message: 'x' }]))).toBeNull()
    expect(historyProblem(notAllowed())).toEqual({ key: 'specs.agent.chat.model.notAllowed' })
    expect(historyProblem(refusal(400, 'validation_failed', [{ path: 'body.title', message: 'x' }])).key).toBe('specs.agent.chat.history.errors.title')
    expect(sendProblem(notAllowed())).toEqual({ key: 'specs.agent.chat.model.notAllowed' })
    expect(chatProblem(refusal(403, 'feature_disabled', { flag: 'specs.agent_chat_models' }))).toEqual({ key: 'specs.agent.chat.model.off' })
    expect(chatProblem(refusal(403, 'feature_disabled', { flag: 'specs.agent_chat' })).key).toBe('specs.agent.chat.errors.featureDisabled')
  })
})

describe('an answer', () => {
  const view = (messages: AgentChatMessage[], over: Partial<AskAgentViewProps> = {}, state: Partial<ChatState> = {}) =>
    render(
      createElement(AskAgentView, {
        state: { chats: [], chatId: CHAT, messages, opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state },
        place: null,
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
  const done = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: CHAT, chatId: CHAT, role: 'agent', text: 'Two steps.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: 'deepseek-chat', createdAt: AT, finishedAt: AT, ...over })

  test('names its model once it ended, and says when the default answered instead', () => {
    const html = view([done({})])
    expect(textOf(html)).toContain(en('specs.agent.chat.model.answeredWith', { model: 'deepseek-chat' }))
    expect(html).not.toContain('data-answer-model-fallback')
    const fell = view([done({ model: 'claude-main', modelFallback: true })])
    expect(textOf(fell)).toContain(en('specs.agent.chat.model.fallback'))
    expect(textOf(fell)).toContain(en('specs.agent.chat.model.answeredWith', { model: 'claude-main' }))
    expect(view([done({ status: 'streaming', text: '', model: null, finishedAt: null })])).not.toContain('data-answer-model')
  })

  test('the picker sits in the question box while offered, and not without it', () => {
    const offer = { state: ready(), value: null, changing: false, load: () => {} }
    expect(view([], { models: offer, onChooseModel: () => {} })).toContain('data-chat-model=""')
    expect(view([], { models: null, onChooseModel: () => {} })).not.toContain('data-chat-model=""')
    expect(view([], { models: offer, onChooseModel: () => {} }, { busy: true })).toMatch(/<select[^>]*disabled=""[^>]*data-chat-model=""/)
    expect(view([], { models: { ...offer, changing: true }, onChooseModel: () => {} })).toMatch(/<select[^>]*disabled=""[^>]*data-chat-model=""/)
  })
})
