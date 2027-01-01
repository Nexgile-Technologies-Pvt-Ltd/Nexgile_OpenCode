/**
 * NXT-2: a question to several models in the store of a chat. It goes with the models and without what several models cannot do (a skill, a plan
 * first, a page that is written); never while an answer is being written; pressed twice it is sent once; and how far they are comes with the stream.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat, AgentChatMessage } from '@nexgile/platform-client'
import { createChatStore, type ChatClient } from '../../chat/store'
import { line } from './fixtures'

const id = (n: string) => `01a2273d-97a2-7000-9e62-0000000000${n}`
const [CHAT, Q, A, AT] = [id('a1'), id('b1'), id('b2'), '2026-12-30T10:00:00.000Z']
const chat: AgentChat = { id: CHAT, projectId: id('02'), title: 'Limits', context: null, automation: null, messageCount: 0, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT }
const message = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: A, chatId: CHAT, role: 'agent', text: '', status: 'streaming', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null, ...over })
const MODELS = [{ connection: 'house', model: 'one' }, { connection: 'other', model: 'two' }]
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

function setup(messages: AgentChatMessage[] = []) {
  const calls: Array<{ route: string; input: { body?: Record<string, unknown> } }> = []
  let write: (event: string, data: unknown, eventId: string) => void = () => {}
  const question = message({ id: Q, role: 'person', text: 'Where shall the limits be kept?', status: 'done' })
  const waiting = message({ several: line({ state: 'waiting', answered: 0, judged: 0, step: 'answering', endedAt: null }) })
  const store = createChatStore({
    client: {
      async call(route: string, input: never) {
        calls.push({ route, input })
        if (route === 'specs.agentChats.get') return { chat, messages }
        if (route === 'specs.agentChats.send') return { messageId: A, question, answer: waiting, delivered: 'started' }
        return undefined
      },
      async events(_route: string, _input: unknown, o: { signal: AbortSignal }) {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            write = (event, data, eventId) => c.enqueue(new TextEncoder().encode(`id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
            o.signal.addEventListener('abort', () => c.close(), { once: true })
          },
        })
        return new Response(body)
      },
    } as unknown as ChatClient,
    orgId: id('01'), projectId: id('02'), newKey: () => 'key',
  })
  return { store, sent: () => calls.filter((c) => c.route === 'specs.agentChats.send').map((c) => c.input.body), write: (...a: Parameters<typeof write>) => write(...a) }
}

describe('a question to several models', () => {
  test('goes with the models, without the skill that stands in the box, and once however often it is pressed', async () => {
    const { store, sent } = setup()
    await store.open(CHAT)
    store.setDraft('Where shall the limits be kept?')
    store.chooseSkill({ id: id('c1'), name: 'review', title: 'Review', description: '' } as never)
    const pressed = await Promise.all([store.send({ context: null, several: { models: MODELS } }), store.send({ context: null, several: { models: MODELS } })])
    expect(pressed).toEqual([true, false])
    expect(sent()).toEqual([{ text: 'Where shall the limits be kept?', context: null, several: { models: MODELS } }])
    expect(store.snapshot().draft).toBe('')
    store.stop()
  })

  test('is not sent while an answer is being written, also not to wait behind it', async () => {
    const { store, sent } = setup([message({ id: Q, role: 'person', text: 'First', status: 'done' }), message({})])
    await store.open(CHAT)
    store.setDraft('Where shall the limits be kept?')
    expect(await store.send({ context: null, several: { models: MODELS } })).toBe(false)
    expect(await store.send({ context: null, several: { models: MODELS } }, 'queue')).toBe(false)
    expect(sent()).toEqual([])
    expect(store.snapshot().draft).toBe('Where shall the limits be kept?')
    store.stop()
  })

  test('says how far they are with each event of the stream, and an event without it changes nothing', async () => {
    const { store, write } = setup()
    await store.open(CHAT)
    store.setDraft('Where shall the limits be kept?')
    await store.send({ context: null, several: { models: MODELS } })
    await settle()
    const now = () => store.snapshot().messages.find((m) => m.id === A)!
    expect(now().several).toMatchObject({ state: 'waiting', answered: 0 })
    write('delta', { messageId: A, seq: 1, offset: 0, text: '', several: line({ state: 'working', step: 'answering', answered: 2, judged: 0, endedAt: null }) }, `${A}:1`)
    await settle()
    expect(now().several).toMatchObject({ state: 'working', answered: 2 })
    write('delta', { messageId: A, seq: 2, offset: 0, text: '' }, `${A}:2`)
    await settle()
    expect(now().several).toMatchObject({ state: 'working', answered: 2 })
    write('done', { message: message({ seq: 3, status: 'done', text: 'Keep the limits in a table.', several: line() }) }, `${A}:3`)
    await settle()
    expect(now()).toMatchObject({ status: 'done', text: 'Keep the limits in a table.', several: { state: 'done', judged: 3 } })
    store.stop()
  })
})
