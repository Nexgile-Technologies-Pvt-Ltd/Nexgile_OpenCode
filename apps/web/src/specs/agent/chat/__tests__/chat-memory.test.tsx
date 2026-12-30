/**
 * LIV-6: how much of a chat its agent still knows, and going on in a new one: the words of the ring, the place of the line, the
 * offer, the full chat, the summary in each of its states and its text to correct; and the store that reads, goes on and corrects.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AGENT_CHAT_LIMITS, type AgentChat, type AgentChatCitation, type AgentChatMemory, type AgentChatMessage } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, liveWords, type AskAgentViewProps } from '../AskAgentPanel'
import { correctedSummary, isChatFull, isNearlyFull, memoryDetails, memoryWords, offerWords, shownSummary, summaryToCorrect } from '../chat-memory'
import type { ChatMemoryPart } from '../ChatMemory'
import { chatProblem, questionToAskAgain } from '../model'
import { createChatStore, memoryKey, MEMORY_RETRY_MS, steerable, type ChatClient, type ChatState } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const OLD = '01a2273d-97a2-7000-9e62-0000000000a1'
const NEW = '01a2273d-97a2-7000-9e62-0000000000a2'
const AT = '2026-12-28T10:00:00.000Z'
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const DOC = id(700)

const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: OLD, projectId: PROJECT, title: 'Basket', context: null, automation: null, messageCount: 4, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
const said = (n: number, role: 'person' | 'agent', text: string, over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: id(n), chatId: OLD, role, text, status: 'done', errorCode: null, seq: 1, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: AT, ...over,
})
const talk = (count: number): AgentChatMessage[] => Array.from({ length: count }, (_, i) => said(i + 1, i % 2 === 0 ? 'person' : 'agent', `${i % 2 === 0 ? 'Question' : 'Answer'} ${i + 1}`))
const memory = (over: Partial<AgentChatMemory> = {}): AgentChatMemory => ({ usedPercent: 40, knownPercent: 100, firstKnownMessageId: null, offer: false, continuedFrom: null, continuedIn: null, ...over })
const doc = (marker: string, title: string, over: Partial<Extract<AgentChatCitation, { kind: 'doc' }>> = {}): AgentChatCitation =>
  ({ marker, kind: 'doc', documentId: DOC, title, specName: null, specSlug: null, documentKind: 'requirements', documentName: null, blockId: null, heading: null, ...over }) as unknown as AgentChatCitation
const summaryOf = (over: Partial<AgentChatMessage> = {}, n = 500): AgentChatMessage[] => [
  said(n, 'person', 'Summary of the chat "Basket"', { chatId: NEW, summary: true }),
  said(n + 1, 'agent', '## What was decided\n\n- Guests can pay.', { chatId: NEW, summary: true, costUsd: 0.002, ...over }),
]
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const none: ChatMemoryPart = { memory: memory(), goingOnFrom: null, onGoOn: () => {}, onNotNow: () => {}, draft: null, onDraft: () => {}, onCorrect: async () => null }
const view = (state: Partial<ChatState>, part: Partial<ChatMemoryPart> | null = {}, over: Partial<AskAgentViewProps> = {}) => {
  const shown = { chats: [chat()], chatId: OLD, messages: talk(4), opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], ...state }
  return render(
    createElement(AskAgentView, {
      state: shown,
      place: { orgSlug: 'acme', projectKey: 'SHOP' },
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
      onChatAction: () => {},
      ...(part === null ? {} : { memory: { ...none, ...part } }),
      ...over,
    }),
  )
}
const has = (markup: string, attribute: string) => markup.includes(attribute)

describe('what the ring says', () => {
  test('all of it, or how much; the number is the one of the platform, and 100% known only when it is so', () => {
    expect(memoryWords({ knownPercent: 100 }, t, 'en')).toBe('The agent knows all of this chat.')
    expect(memoryWords({ knownPercent: 60 }, t, 'en')).toBe('The agent still knows 60% of this chat.')
    expect(memoryWords({ knownPercent: 99 }, t, 'en')).toBe('The agent still knows 99% of this chat.')
    expect(memoryWords({ knownPercent: 60 }, t, 'fr')).toMatch(/60\s%/)
  })
  test('under it: what is used, or that the beginning is not read; near the end of a chat how many messages it has', () => {
    expect(memoryDetails({ usedPercent: 72, knownPercent: 100 }, 20, t, 'en')).toEqual(['72% of what it can keep in mind is used.'])
    expect(memoryDetails({ usedPercent: 100, knownPercent: 60 }, 20, t, 'en')).toEqual(['It no longer reads what is above the line in the chat.'])
    expect(memoryDetails({ usedPercent: 10, knownPercent: 100 }, 159, t, 'en')).toHaveLength(1)
    expect(memoryDetails({ usedPercent: 10, knownPercent: 100 }, 160, t, 'en')).toEqual(['10% of what it can keep in mind is used.', 'This chat has 160 of the 200 messages it can hold.'])
  })
  test('orange from 80% on, of the memory or of the messages', () => {
    expect(isNearlyFull({ usedPercent: 79 }, 10)).toBe(false)
    expect(isNearlyFull({ usedPercent: 80 }, 10)).toBe(true)
    expect(isNearlyFull({ usedPercent: 5 }, 159)).toBe(false)
    expect(isNearlyFull({ usedPercent: 5 }, 160)).toBe(true)
  })
  test('it stands beside the menu with words and its number; its panel offers to go on', () => {
    const markup = view({}, { memory: memory({ usedPercent: 72 }) })
    const ring = /<button[^>]*data-chat-memory="72"[^>]*>/.exec(markup)?.[0] ?? ''
    expect(ring).toContain('aria-label="The agent knows all of this chat. 72%"')
    expect(ring).toContain('aria-haspopup="dialog"')
    expect(ring).not.toContain('data-memory-full')
    expect(textOf(markup)).toContain('72% of what it can keep in mind is used.')
    expect(textOf(markup)).toContain('Go on in a new chat')
    expect(markup.indexOf('data-chat-memory="72"')).toBeLessThan(markup.lastIndexOf('data-chat-menu-button'))
    // the button opens the panel by its id
    const panel = /<div[^>]*data-chat-memory-panel=""[^>]*>/.exec(markup)?.[0] ?? ''
    expect(/ id="([^"]+)"/.exec(panel)?.[1]).toBe(/popovertarget="([^"]+)"/.exec(ring)?.[1])
  })
  test('nearly full it says so; while it is read its place is kept; what could not be read is not guessed', () => {
    expect(view({}, { memory: memory({ usedPercent: 80 }) })).toContain('data-memory-full')
    expect(has(view({}, { memory: undefined }), 'data-memory-reading')).toBe(true)
    expect(has(view({}, { memory: undefined }), 'data-chat-memory=')).toBe(false)
    const unread = view({}, { memory: null })
    expect(has(unread, 'data-memory-reading') || has(unread, 'data-chat-memory=')).toBe(false)
  })
  test('none in a new chat, in one that is being opened, and without what is known of it', () => {
    expect(has(view({ chatId: null, messages: [] }), 'data-chat-memory=')).toBe(false)
    expect(has(view({ messages: [] }), 'data-chat-memory=')).toBe(false)
    expect(has(view({ opening: true, messages: [] }), 'data-chat-memory=')).toBe(false)
    expect(has(view({}, null), 'data-chat-memory')).toBe(false)
  })
})

describe('the line above which the agent reads nothing', () => {
  const lineBefore = (markup: string) => {
    const after = markup.split('data-chat-memory-line=""')
    return after.length === 2 ? [textOf(after[0]!), textOf(after[1]!)] : null
  }
  test('exactly before the first message that it gets', () => {
    const parts = lineBefore(view({}, { memory: memory({ usedPercent: 100, knownPercent: 55, firstKnownMessageId: id(3) }) }))!
    expect(parts[0]).toContain('Answer 2')
    expect(parts[0]).not.toContain('Question 3')
    expect(parts[1]).toContain('The agent no longer reads what is above this line.')
    expect(parts[1]!.indexOf('above this line')).toBeLessThan(parts[1]!.indexOf('Question 3'))
  })
  test('before a message that was sent into the answer, when that is the first one', () => {
    const messages = [...talk(2), said(3, 'person', 'Question 3'), said(4, 'agent', 'Answer 4'), said(5, 'person', 'And guests', { steeredInto: id(4) })]
    const parts = lineBefore(view({ messages }, { memory: memory({ knownPercent: 40, firstKnownMessageId: id(5) }) }))!
    expect(parts[0]).toContain('Question 3')
    expect(parts[1]!.indexOf('And guests')).toBeLessThan(parts[1]!.indexOf('Answer 4'))
  })
  test('none while the agent gets everything, and none for a message that is not there', () => {
    expect(lineBefore(view({}, { memory: memory() }))).toBeNull()
    expect(lineBefore(view({}, { memory: memory({ firstKnownMessageId: id(99) }) }))).toBeNull()
  })
})

describe('the offer to go on', () => {
  test('says why: soon, already, or for the number of messages', () => {
    expect(offerWords({ usedPercent: 85, knownPercent: 100 }, 20, t, 'en')).toBe('Soon the agent no longer reads how it began.')
    expect(offerWords({ usedPercent: 100, knownPercent: 60 }, 20, t, 'en')).toBe('The agent no longer reads how it began.')
    expect(offerWords({ usedPercent: 10, knownPercent: 100 }, 164, t, 'en')).toBe('This chat has 164 of the 200 messages it can hold.')
  })
  test('while the platform offers it and no answer is being written; it has Not now', () => {
    const markup = view({}, { memory: memory({ usedPercent: 85, offer: true }) })
    expect(has(markup, 'data-chat-offer')).toBe(true)
    expect(has(markup, 'data-chat-not-now')).toBe(true)
    expect(has(view({}, { memory: memory({ usedPercent: 85, offer: false }) }), 'data-chat-offer')).toBe(false)
    expect(has(view({ messages: [...talk(3), said(4, 'agent', '', { status: 'streaming' })] }, { memory: memory({ usedPercent: 85, offer: true }) }), 'data-chat-offer')).toBe(false)
  })
  test('while the new chat is made its buttons are locked and say so', () => {
    const markup = view({ busy: true }, { memory: memory({ offer: true, usedPercent: 85 }), goingOnFrom: OLD })
    const buttons = [...markup.matchAll(/<button[^>]*data-chat-go-on=""[^>]*>[^<]*/g)].map((m) => m[0])
    expect(buttons).toHaveLength(2)
    for (const button of buttons) expect(button).toMatch(/disabled="".*Starting the new chat…$/)
  })
  test('a chat that takes no question any more has it in place of the question box; one with room for one more has the box', () => {
    expect(isChatFull(talk(198))).toBe(false)
    expect(isChatFull(talk(199))).toBe(true)
    expect(AGENT_CHAT_LIMITS.messagesPerChat).toBe(200)
    const full = view({ messages: talk(200) }, { memory: memory({ offer: true, usedPercent: 85 }) })
    expect(has(full, 'data-chat-full')).toBe(true)
    expect(textOf(full)).toContain('This chat is full: it has the 200 messages that a chat can hold.')
    expect(has(full, 'data-chat-form')).toBe(false)
    expect(has(full, 'data-chat-offer')).toBe(false)
    expect(has(view({ messages: talk(198) }), 'data-chat-form')).toBe(true)
    // without what is known of the chat the box stays, whose refusal says it
    expect(has(view({ messages: talk(200) }, null), 'data-chat-form')).toBe(true)
  })
  test('a chat from which the person went on links to the next one', () => {
    const markup = view({}, { memory: memory({ continuedIn: { id: NEW, title: 'Basket (2)' } }) })
    expect(markup).toContain(`data-chat-link="${NEW}"`)
    expect(textOf(markup.split('data-chat-went-on=""')[1]!)).toMatch(/You went on from here in\s+Basket \(2\)/)
    expect(textOf(view({}, { memory: memory({ continuedIn: { id: NEW, title: '' } }) }))).toContain(en('specs.agent.chat.untitled'))
  })
})

describe('the summary with which a chat begins', () => {
  const started = memory({ continuedFrom: { id: OLD, title: 'Basket' } })
  const shown = (messages: AgentChatMessage[], part: Partial<ChatMemoryPart> | null = { memory: started }, state: Partial<ChatState> = {}) => view({ chats: [chat({ id: NEW, title: 'Basket (2)' })], chatId: NEW, messages, ...state }, part)

  test('the last one that was asked for counts, and it is open until the first question', () => {
    const again = [...summaryOf({ status: 'failed', errorCode: 'turn_failed', text: '' }), ...summaryOf({}, 510)]
    expect(shownSummary(again)).toMatchObject({ state: 'written', isOpen: true, answer: { id: id(511) } })
    expect(shownSummary([...summaryOf(), said(1, 'person', 'And now?')])).toMatchObject({ state: 'written', isOpen: false })
    expect(shownSummary(summaryOf({ status: 'streaming' }))?.state).toBe('writing')
    expect(shownSummary(summaryOf({ status: 'canceled' }))?.state).toBe('stopped')
    expect(shownSummary(talk(4))).toBeNull()
  })
  test('it stands first, once, with the way back, and its question is not a question of the person', () => {
    const markup = shown([...summaryOf(), said(1, 'person', 'And guests?'), said(2, 'agent', 'They pay as well.')])
    expect(markup.match(/data-chat-summary=/g)).toHaveLength(1)
    expect(textOf(markup)).not.toContain('Summary of the chat "Basket"')
    expect(markup.match(/data-chat-message="person"/g)).toHaveLength(1)
    expect(markup.indexOf('data-chat-summary=')).toBeLessThan(markup.indexOf('data-chat-message="person"'))
    expect(textOf(markup.split('data-chat-summary=')[1]!)).toMatch(/Summary of the chat before this one\s+This chat goes on from\s+Basket/)
    expect(markup).toContain(`data-chat-link="${OLD}"`)
  })
  test('written: Edit until the first question, and not after it', () => {
    expect(has(shown(summaryOf()), 'data-summary-edit')).toBe(true)
    expect(has(shown([...summaryOf(), said(1, 'person', 'And guests?')]), 'data-summary-edit')).toBe(false)
    expect(has(shown(summaryOf()), 'data-summary-corrected')).toBe(false)
    expect(textOf(shown(summaryOf({ editedAt: AT })))).toContain('You corrected it.')
  })
  test('being written: its words so far, no Edit; a question waits for it, and nothing can be added to it', () => {
    const markup = shown(summaryOf({ status: 'streaming', text: '## What we want\n\nA basket [doc:01a2' }), undefined, { draft: 'And guests?' })
    expect(markup).toContain('data-chat-summary="writing"')
    expect(textOf(markup)).toContain('A basket')
    expect(textOf(markup)).not.toContain('[doc:')
    expect(has(markup, 'data-summary-edit')).toBe(false)
    expect(textOf(markup.split('data-chat-streaming=""')[1]!)).toContain('The agent writes the summary…')
    expect(has(markup, 'data-chat-queue=""')).toBe(true)
    expect(has(markup, 'data-chat-steer')).toBe(false)
    expect(textOf(markup)).toContain('The agent writes the summary. Queue asks this as soon as it is there.')
  })
  test('while it is corrected the form has what the person wrote, also nothing, and a question waits until it is kept or left', () => {
    const editing = (draft: string, messages = summaryOf()) => shown(messages, { memory: memory(), draft }, { draft: 'And guests?' })
    const send = (markup: string) => /<button[^>]*data-chat-send=""[^>]*>/.exec(markup)?.[0] ?? ''
    expect(has(shown(summaryOf()), 'data-summary-form')).toBe(false)
    const markup = editing('Guests cannot pay.')
    expect(/<textarea[^>]*data-summary-text=""[^>]*>([^<]*)</.exec(markup)?.[1]).toBe('Guests cannot pay.')
    expect(send(markup)).toMatch(/ disabled=""/)
    expect(has(markup, 'data-chat-correcting')).toBe(true)
    const nothing = editing('')
    expect(has(nothing, 'data-summary-form')).toBe(true)
    expect(textOf(nothing)).toContain('Write what the agent should know, or cancel.')
    expect(/<button[^>]*data-summary-save=""[^>]*>/.exec(nothing)?.[0]).toMatch(/ disabled=""/)
    // asked meanwhile, in another tab: there is nothing to correct any more, and the next question can go
    const asked = editing('Guests cannot pay.', [...summaryOf(), said(1, 'person', 'And guests?'), said(2, 'agent', 'Yes.')])
    expect(has(asked, 'data-summary-form') || has(asked, 'data-chat-correcting')).toBe(false)
    expect(send(asked)).not.toMatch(/ disabled=""/)
    // what was typed here stands there to copy, and nothing does where nothing was changed
    expect(textOf(asked.split('data-summary-unused=""')[1]!)).toMatch(/Your changes to the summary were not saved.*Guests cannot pay\./s)
    const same = '## What was decided\n\n- Guests can pay.'
    for (const draft of [same, `${same}\n`, ' ']) expect(has(editing(draft, [...summaryOf(), said(1, 'person', 'And guests?')]), 'data-summary-unused')).toBe(false)
    expect(has(markup, 'data-summary-unused')).toBe(false)
  })
  test('failed or stopped: the chat starts empty and says why; Try again until the first question', () => {
    const failed = shown(summaryOf({ status: 'failed', errorCode: 'turn_failed', text: 'half a summ' }))
    expect(textOf(failed)).toContain(`The summary could not be written, so this chat starts empty. ${en('specs.agent.errors.turnFailed')}`)
    expect(textOf(failed)).not.toContain('half a summ')
    expect(has(failed, 'data-summary-again')).toBe(true)
    const stopped = shown(summaryOf({ status: 'canceled', text: 'half a summ' }))
    expect(textOf(stopped)).toContain('The summary was stopped, so this chat starts empty.')
    expect(textOf(stopped)).not.toContain('half a summ')
    expect(has(stopped, 'data-summary-again')).toBe(true)
    expect(has(shown([...summaryOf({ status: 'failed', errorCode: 'turn_failed' }), said(1, 'person', 'And guests?')]), 'data-summary-again')).toBe(false)
    // the old chat is gone: nothing to write it from
    const gone = shown(summaryOf({ status: 'failed', errorCode: 'turn_failed' }), { memory: memory() })
    expect(has(gone, 'data-summary-again')).toBe(false)
    expect(textOf(gone)).toContain('This chat goes on from one that was deleted.')
  })
  test('without what is known of the chat it is an answer like any other, and its question is not asked again', () => {
    const before = shown(summaryOf({ status: 'failed', errorCode: 'turn_failed' }), null)
    expect(has(before, 'data-chat-summary=')).toBe(false)
    expect(textOf(before)).toContain('Summary of the chat "Basket"')
    expect(questionToAskAgain(summaryOf({ status: 'failed', errorCode: 'turn_failed' }), id(501))).toBeNull()
  })
  test('a screen reader hears that it is written, is there, failed or was stopped', () => {
    expect(liveWords(summaryOf({ status: 'streaming', text: 'A basket. And' }), t)).toBe('The agent writes the summary…')
    expect(liveWords(summaryOf(), t)).toBe('The summary is written. You can correct it before your first question.')
    expect(liveWords(summaryOf({ status: 'failed', errorCode: 'turn_failed' }), t)).toBe('The summary could not be written, so this chat starts empty.')
    expect(liveWords(summaryOf({ status: 'canceled' }), t)).toBe('The summary was stopped, so this chat starts empty.')
    expect(liveWords([...summaryOf(), said(1, 'person', 'And guests?'), said(2, 'agent', 'Yes.')], t)).toBe('The agent answered.')
  })
})

describe('the text to correct', () => {
  test('names stand for the links, and what was left as it is becomes the link again', () => {
    const [a, b] = [`[doc:${DOC}]`, `[doc:${DOC}#guests]`]
    const text = `Paying is in ${a}, guests are in ${b}. See ${a}.`
    const edit = summaryToCorrect(text, [doc(a, 'Checkout'), doc(b, 'Checkout', { blockId: 'guests', heading: 'Guests' })])
    expect(edit.text).toBe('Paying is in [Checkout], guests are in [Checkout › Guests]. See [Checkout].')
    expect(correctedSummary(edit.text, edit.links)).toBe(text)
    expect(correctedSummary(edit.text.replace('Paying', 'To pay'), edit.links)).toBe(text.replace('Paying', 'To pay'))
    expect(correctedSummary('Only guests, [Checkout › Guests].', edit.links)).toBe(`Only guests, ${b}.`)
    // a name that was changed is text
    expect(correctedSummary('See [Check out].', edit.links)).toBe('See [Check out].')
  })
  test('two documents of one name, and a name that the text has in brackets already, stay apart', () => {
    const [a, b] = [`[doc:${DOC}]`, `[doc:${id(701)}]`]
    const text = `First ${a}, then ${b}, and [Basket] as somebody wrote it.`
    const edit = summaryToCorrect(text, [doc(a, 'Basket'), doc(b, 'Basket')])
    expect(edit.text).toBe('First [Basket 2], then [Basket 3], and [Basket] as somebody wrote it.')
    expect(correctedSummary(edit.text, edit.links)).toBe(text)
  })
  test('a title that looks like a link, or has brackets, comes back whole', () => {
    const [a, b] = [`[doc:${DOC}]`, `[doc:${id(701)}]`]
    const text = `${a} and ${b}`
    const edit = summaryToCorrect(text, [doc(a, `Old [draft] ${b}`), doc(b, 'New')])
    expect(correctedSummary(edit.text, edit.links)).toBe(text)
  })
  test('a citation that is not in the text is not offered as a link', () => {
    expect(summaryToCorrect('Nothing here.', [doc(`[doc:${DOC}]`, 'Checkout')])).toEqual({ text: 'Nothing here.', links: [] })
  })
})

// ---- the store ----

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}
const refusal = (code: string, status: number) => Object.assign(new Error(code), { code, status, details: {} })

function setup(answers: Record<string, (input: { params: Record<string, string>; body?: unknown }) => unknown>) {
  const calls: { route: string; params: Record<string, string>; body?: unknown }[] = []
  const timers: { fn: () => void; ms: number; isOff: boolean }[] = []
  const client = {
    async call(route: string, input: { params: Record<string, string>; body?: unknown }) {
      calls.push({ route: route.replace('specs.agentChats.', ''), params: input.params, ...(input.body === undefined ? {} : { body: input.body }) })
      const out = await answers[route.replace('specs.agentChats.', '')]?.(input)
      if (out === undefined) throw new Error(`no answer for ${route}`)
      if (out instanceof Error) throw out
      return out
    },
    events: async () => new Response(new ReadableStream()),
  } as unknown as ChatClient
  const store = createChatStore({ client, orgId: ORG, projectId: PROJECT, network: null, setTimer: (fn, ms) => timers.push({ fn, ms, isOff: false }) - 1, clearTimer: (h) => void (timers[h as number]!.isOff = true) })
  const count = (route: string) => calls.filter((c) => c.route === route).length
  return { store, calls, count, timers }
}
const chats = {
  get: (input: { params: Record<string, string> }) =>
    input.params.chatId === NEW ? { chat: chat({ id: NEW, title: 'Basket (2)' }), messages: summaryOf({ status: 'streaming', text: '' }) } : { chat: chat(), messages: talk(4) },
}

describe('the store', () => {
  test('reads the memory once for each state of the chat, and again after another question', async () => {
    const s = setup({ ...chats, memory: () => memory({ usedPercent: 12 }) })
    await s.store.open(OLD)
    expect(s.store.snapshot().memory).toBeUndefined()
    await Promise.all([s.store.readMemory(), s.store.readMemory()])
    await s.store.readMemory()
    expect(s.count('memory')).toBe(1)
    expect(s.store.snapshot().memory?.usedPercent).toBe(12)
    const state = s.store.snapshot()
    const key = memoryKey(state)
    expect(key).not.toBeNull()
    for (const next of [
      { ...state, messages: [...state.messages, said(5, 'person', 'More?')] },
      { ...state, messages: state.messages.with(-1, said(4, 'agent', 'Answer 4', { status: 'streaming' })) },
      { ...state, messages: state.messages.with(-1, said(4, 'agent', 'Answer 4', { status: 'failed' })) },
      { ...state, current: chat({ model: { connection: 'claude', model: 'claude-opus-5-6' } }) },
      { ...state, messages: [...summaryOf({ editedAt: AT }), ...state.messages] },
    ])
      expect(memoryKey(next)).not.toBe(key)
    // a question that waits is not told to the agent yet
    expect(memoryKey({ ...state, messages: [...state.messages, said(5, 'person', 'Later', { status: 'queued' })] })).toBe(key)
    expect(memoryKey({ ...state, opening: true })).toBeNull()
    expect(memoryKey({ ...state, chatId: null })).toBeNull()
  })
  test('another chat has its own: what came too late for the one before is not shown', async () => {
    let answer!: (value: unknown) => void
    const s = setup({ ...chats, memory: (input) => (input.params.chatId === OLD ? new Promise((r) => (answer = r)) : memory({ usedPercent: 3 })) })
    await s.store.open(OLD)
    const first = s.store.readMemory()
    await s.store.open(NEW)
    expect(s.store.snapshot().memory).toBeUndefined()
    await s.store.readMemory()
    answer(memory({ usedPercent: 90 }))
    await first
    expect(s.store.snapshot().memory?.usedPercent).toBe(3)
    // back to the one before: read again
    await s.store.open(OLD)
    void s.store.readMemory()
    await settle()
    expect(s.count('memory')).toBe(3)
  })
  test('when it cannot be read there is no sentence and no number; it is tried again, and not where it is refused', async () => {
    let down = true
    const s = setup({ ...chats, memory: () => (down ? refusal('internal', 500) : memory({ usedPercent: 12 })) })
    await s.store.open(OLD)
    await s.store.readMemory()
    expect(s.store.snapshot()).toMatchObject({ memory: null, problem: null })
    const [again] = s.timers.filter((timer) => timer.ms === MEMORY_RETRY_MS)
    again!.fn()
    await settle()
    expect(s.timers.at(-1)!.ms).toBe(MEMORY_RETRY_MS * 2)
    down = false
    s.timers.at(-1)!.fn()
    await settle()
    expect(s.store.snapshot().memory?.usedPercent).toBe(12)
    const refused = setup({ ...chats, memory: () => refusal('not_found', 404) })
    await refused.store.open(OLD)
    await refused.store.readMemory()
    expect(refused.timers).toHaveLength(0)
    refused.store.stop()
  })
  test('goes on: one press makes one chat, a second one while it is made does nothing, and the new chat opens', async () => {
    let made!: (value: unknown) => void
    const s = setup({ ...chats, goOn: () => new Promise((r) => (made = r)) })
    await s.store.open(OLD)
    const first = s.store.goOn(OLD)
    expect(s.store.snapshot()).toMatchObject({ busy: true, goingOnFrom: OLD })
    expect(await s.store.goOn(OLD)).toBe(false)
    made({ chat: chat({ id: NEW, title: 'Basket (2)', streaming: true }) })
    expect(await first).toBe(true)
    expect(s.count('goOn')).toBe(1)
    expect(s.store.snapshot()).toMatchObject({ busy: false, goingOnFrom: null, chatId: NEW, current: { id: NEW } })
    expect(s.store.snapshot().chats?.[0]?.id).toBe(NEW)
    s.store.stop()
  })
  test('a person who opened another chat meanwhile stays there', async () => {
    let made!: (value: unknown) => void
    const s = setup({ ...chats, goOn: () => new Promise((r) => (made = r)) })
    await s.store.open(OLD)
    const first = s.store.goOn(OLD)
    await s.store.open(null)
    made({ chat: chat({ id: NEW }) })
    await first
    expect(s.store.snapshot().chatId).toBeNull()
    expect(s.store.snapshot().chats?.map((c) => c.id)).toContain(NEW)
    s.store.stop()
  })
  test('a refusal is said where the person pressed, and the chat stays as it is', async () => {
    const s = setup({ ...chats, goOn: () => refusal('chat_empty', 409) })
    await s.store.open(OLD)
    expect(await s.store.goOn(OLD, 'question')).toBe(false)
    expect(s.store.snapshot()).toMatchObject({ chatId: OLD, busy: false, goingOnFrom: null, problem: { key: 'specs.agent.chat.errors.chatEmpty', at: 'question' } })
    await s.store.goOn(OLD)
    expect(s.store.snapshot().problem?.at).toBeUndefined()
    expect(chatProblem(refusal('summary_closed', 409)).key).toBe('specs.agent.chat.errors.summaryClosed')
    s.store.stop()
  })
  test('Not now is kept, and the offer goes at once', async () => {
    const s = setup({ ...chats, memory: () => memory({ usedPercent: 85, offer: true }), update: () => ({ chat: chat() }) })
    await s.store.open(OLD)
    await s.store.readMemory()
    const declined = s.store.declineGoOn()
    expect(s.store.snapshot().memory).toMatchObject({ offer: false, usedPercent: 85 })
    await declined
    await s.store.declineGoOn()
    expect(s.calls.filter((c) => c.route === 'update')).toEqual([{ route: 'update', params: { orgId: ORG, chatId: OLD }, body: { goOnDeclined: true } }])
    s.store.stop()
  })
  test('a corrected summary is the one that was stored; a refusal is given back; one that was closed meanwhile shows the chat as it is', async () => {
    const messages = summaryOf()
    let refuse: Error | null = null
    let asked: AgentChatMessage[] = []
    const s = setup({
      get: () => ({ chat: chat({ id: NEW }), messages: [...messages, ...asked] }),
      correctSummary: (input) => refuse ?? { message: { ...messages[1]!, text: `${(input.body as { text: string }).text} (stored)`, editedAt: AT } },
    })
    await s.store.open(NEW)
    expect(await s.store.correctSummary('Guests cannot pay.')).toEqual({ ok: true, problem: null })
    expect(s.store.snapshot().messages.at(-1)).toMatchObject({ text: 'Guests cannot pay. (stored)', editedAt: AT })
    refuse = refusal('internal', 500)
    expect(await s.store.correctSummary('Guests cannot pay.')).toMatchObject({ ok: false, problem: { key: expect.any(String) } })
    expect(s.store.snapshot().problem).toBeNull()
    refuse = refusal('summary_closed', 409)
    asked = [said(1, 'person', 'And guests?', { chatId: NEW })]
    expect(await s.store.correctSummary('Guests cannot pay.')).toEqual({ ok: false, problem: null })
    expect(s.store.snapshot()).toMatchObject({ busy: false, problem: { key: 'specs.agent.chat.errors.summaryClosed' } })
    expect(s.store.snapshot().messages).toHaveLength(3)
    s.store.stop()
  })
  test('the first question is asked in another tab while the summary is corrected here: it says so, and the words stay to copy until they are put away', async () => {
    let asked: AgentChatMessage[] = []
    const s = setup({ get: () => ({ chat: chat({ id: NEW }), messages: [...summaryOf(), ...asked] }) })
    const [drafts, problem] = [() => s.store.snapshot().summaryDrafts ?? {}, () => s.store.snapshot().problem?.key ?? null]
    await s.store.open(NEW)
    s.store.setSummaryDraft('Guests cannot pay.')
    await s.store.open(NEW)
    expect([drafts(), problem()]).toEqual([{ [NEW]: 'Guests cannot pay.' }, null])
    asked = [said(1, 'person', 'And guests?', { chatId: NEW })]
    await s.store.open(NEW)
    expect([drafts(), problem()]).toEqual([{ [NEW]: 'Guests cannot pay.' }, 'specs.agent.chat.errors.summaryClosed'])
    s.store.setSummaryDraft(null)
    await s.store.open(NEW)
    expect([drafts(), problem()]).toEqual([{}, null])
    // Edit was open and nothing was changed: nothing to say
    s.store.setSummaryDraft('## What was decided\n\n- Guests can pay.')
    await s.store.open(NEW)
    expect([drafts(), problem()]).toEqual([{}, null])
    s.store.stop()
  })
  test('what stands in the form is kept while another chat is open, belongs to its chat, and goes when it is kept or left', async () => {
    let answer: Error | (() => Promise<unknown>) | null = null
    const kept = { message: { ...summaryOf()[1]!, text: 'Guests cannot pay.', editedAt: AT } }
    const s = setup({ ...chats, correctSummary: () => (typeof answer === 'function' ? answer() : (answer ?? kept)) })
    const drafts = () => s.store.snapshot().summaryDrafts ?? {}
    s.store.setSummaryDraft('nowhere')
    expect(drafts()).toEqual({})
    await s.store.open(NEW)
    s.store.setSummaryDraft('Guests')
    s.store.setSummaryDraft('')
    expect(drafts()).toEqual({ [NEW]: '' })
    s.store.setSummaryDraft('Guests cannot pay.')
    await s.store.open(OLD)
    await s.store.open(NEW)
    expect(drafts()).toEqual({ [NEW]: 'Guests cannot pay.' })
    // refused on the way: nothing of it is lost
    answer = refusal('internal', 500)
    await s.store.correctSummary('Guests cannot pay.')
    expect(drafts()).toEqual({ [NEW]: 'Guests cannot pay.' })
    s.store.setSummaryDraft(null)
    expect(drafts()).toEqual({})
    // kept while the person went to another chat: only this chat's goes
    let store!: (value: unknown) => void
    answer = () => new Promise((resolve) => (store = resolve))
    s.store.setSummaryDraft('Guests cannot pay.')
    const saving = s.store.correctSummary('Guests cannot pay.')
    await s.store.open(OLD)
    s.store.setSummaryDraft('of the other one')
    store(kept)
    await saving
    expect(drafts()).toEqual({ [OLD]: 'of the other one' })
    // closed by a question in another tab: the words stay to copy
    await s.store.open(NEW)
    s.store.setSummaryDraft('too late')
    answer = refusal('summary_closed', 409)
    await s.store.correctSummary('too late')
    expect(drafts()).toEqual({ [OLD]: 'of the other one', [NEW]: 'too late' })
    s.store.stop()
  })
  test('nothing goes into a summary that is being written: a question waits for it', async () => {
    const s = setup({ ...chats, send: (input) => ({ messageId: id(501), question: said(1, 'person', (input.body as { text: string }).text, { status: 'queued', delivery: 'queue', queuedAt: AT }), answer: summaryOf({ status: 'streaming' })[1], delivered: 'queued' }) })
    await s.store.open(NEW)
    s.store.setDraft('And guests?')
    expect(steerable(s.store.snapshot())).toBe(true)
    expect(await s.store.send({}, 'steer')).toBe(false)
    expect(s.count('send')).toBe(0)
    expect(await s.store.send({}, 'queue')).toBe(true)
    expect(s.calls.at(-1)?.body).toMatchObject({ delivery: 'queue' })
    s.store.stop()
  })
})
