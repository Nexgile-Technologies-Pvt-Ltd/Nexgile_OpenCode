/** The page's own look at a conversation (CHT-6): it is read once, and each answer that is not over is followed by itself. */
import { afterEach, describe, expect, test } from 'bun:test'
import { TRY_TOLD } from '@nexgile/agent-spec/studio-link'
import type { StudioTry, StudioTryChat, StudioTryLook } from '@nexgile/platform-client'
import { IDS } from '../../../../shell/__tests__/fake-fetch'
import type { StudioClient } from '../../../home-store'
import { look, result, step } from '../../__tests__/made-up'
import { ChatStore, type TabChannel } from '../chat-store'
import { answerIn } from '../talk'
import { asked, CHAT, chatOf, id, talk } from './made-up'

const error = (status: number, code = 'internal') => Object.assign(new Error(code), { status, code })
const settled = async () => { for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }
const RUNS = { state: 'running', endedAt: null } as const
const lookOf = (one: StudioTry, text: string | null, more: object = {}): StudioTryLook =>
  look({ try: one, together: [one.id], ...(text !== null && { steps: [{ place: 1, step: step({ key: 'answer', kind: 'agent', ...(one.endedAt === null && RUNS), talk: talk(text) }) }] }), at: 4, ...more })
/** What stands in a conversation about one answer. */
const inChat = (one: StudioTry, text: string) => ({ try: one, look: lookOf(one, text, { result: result() }) })

const stops: (() => void)[] = []
afterEach(() => { for (const stop of stops.splice(0)) stop() })

/** Each question for a conversation or a try gets the next of its answers, and then the last one again. The clock stands until `go`. */
function setUp(answers: Record<string, ReadonlyArray<StudioTryChat | StudioTryLook | Error>>, channel?: (name: string) => TabChannel) {
  const calls: string[] = []
  const pauses: Array<() => void> = []
  const left = new Map(Object.entries(answers).map(([of, all]) => [of, [...all]]))
  const client = {
    async call(route: string, { params }: { params: { chatId?: string; tryId?: string } }) {
      const of = params.chatId ? 'chat' : params.tryId!
      calls.push(`${route.split('.').at(-1)} ${of === 'chat' ? of : Number(of.slice(-3))}`)
      const all = left.get(of)
      if (!all || all.length === 0) return Promise.withResolvers<never>().promise
      const next = all.length > 1 ? all.shift()! : all[0]!
      if (next instanceof Error) throw next
      return next
    },
  } as unknown as StudioClient
  const store = new ChatStore({
    client, params: { orgId: IDS.acme, projectId: IDS.beta }, ...(channel && { channel }), now: () => 5, isHidden: () => false,
    pause: (_, signal) => new Promise((resolve) => { pauses.push(resolve); signal.addEventListener('abort', () => resolve(), { once: true }) }),
  }, CHAT)
  let heard = 0
  store.subscribe(() => heard++)
  const start = () => { const stop = store.start(); stops.push(stop); return stop }
  const go = async () => { for (const end of pauses.splice(0)) end(); await settled() }
  const now = () => store.getSnapshot()
  /** What each model says in each turn. */
  const texts = () => now().chat!.turns.map(({ answers: all }) => all.map(({ try: { state }, seen }) => `${state}: ${seen ? answerIn(seen).text : '-'}`))
  return { store, calls, start, go, now, texts, heard: () => heard }
}

describe('a conversation that is over', () => {
  test('is read once, and nothing is asked a second time', async () => {
    const { start, calls, now, texts, go } = setUp({ chat: [chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }])] })
    expect(now()).toEqual({ chat: null, error: null })
    start()
    await settled()
    await go()
    expect(calls).toEqual(['chat chat'])
    expect(texts()).toEqual([['done: Good morning.']])
    expect(now().chat).toMatchObject({ id: CHAT, agent: 'refunds', models: [null], as: { roles: ['employee'] }, newestVersion: 3 })
  })
  test('that is read again keeps the same answers, so that nothing is drawn a second time', async () => {
    const chat = chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }])
    const { store, start, now } = setUp({ chat: [chat, chatOf([...chat.turns.map((one) => ({ ...one })), { turn: 2, text: 'And?', tries: [inChat(asked(2, 2), 'Yes.')] }])] })
    start()
    await settled()
    const before = now().chat!.turns[0]!.answers[0]
    store.read()
    await settled()
    expect(now().chat!.turns).toHaveLength(2)
    expect(now().chat!.turns[0]!.answers[0]).toBe(before!)
  })
  test('of which an answer is too long to come with it is asked for that one alone', async () => {
    const long = asked(1)
    const { start, calls, texts } = setUp({ chat: [chatOf([{ turn: 1, text: 'Hello', tries: [{ try: long, look: null }] }])], [long.id]: [lookOf(long, 'A long answer.', { result: result() })] })
    start()
    await settled()
    expect(calls).toEqual(['chat chat', 'look 1'])
    expect(texts()).toEqual([['done: A long answer.']])
  })
})

describe('an answer that is written', () => {
  const [main, small] = [asked(1, 1, RUNS), asked(2, 1, { ...RUNS, model: 'small' })]
  const chat = chatOf([{ turn: 1, text: 'Hello', tries: [{ try: main, look: lookOf(main, 'Good') }, { try: small, look: lookOf(small, null) }] }], { models: [null, 'small'] })
  test('is followed until it is over, each of two by itself, with what the model was told', async () => {
    const ends = asked(1)
    const told = { place: 0, step: step({ key: TRY_TOLD, kind: 'told', input: { value: { role: 'main', call: 1, instructions: 'Be kind.', messages: [], tools: [] } } }) }
    const { start, go, calls, texts, now } = setUp({
      chat: [chat], [main.id]: [lookOf(main, 'Good'), lookOf(ends, 'Good morning.', { steps: [told, { place: 1, step: step({ key: 'answer', kind: 'agent', talk: talk('Good morning.') }) }], result: result() })],
      [small.id]: [lookOf(small, null), lookOf(small, 'Hi')],
    })
    start()
    await settled()
    expect(texts()).toEqual([['running: Good', 'running: ']])
    await go()
    expect(texts()).toEqual([['done: Good morning.', 'running: Hi']])
    expect(now().chat!.turns[0]!.answers[0]!.seen!.steps.map(({ key }) => key)).toEqual([TRY_TOLD, 'answer'])
    const before = calls.length
    await go()
    // the one that is over is asked no more
    expect(calls.slice(before)).toEqual(['look 2'])
  })
  test('that somebody stops is followed until its price is there', async () => {
    const stopped = { ...main, state: 'stopped', endedAt: asked(1).endedAt } as const
    const paid = lookOf({ ...stopped, costUsd: '0.02' }, 'Good mor')
    const { start, go, calls, texts, now } = setUp({ chat: [chat], [main.id]: [lookOf(main, 'Good'), lookOf({ ...stopped, costUsd: '0' }, 'Good'), paid], [small.id]: [lookOf(small, null)] })
    start()
    await settled()
    await go()
    expect([texts()[0]![0], now().chat!.turns[0]!.answers[0]!.try.costUsd]).toEqual(['stopped: Good', '0'])
    await go()
    expect([texts()[0]![0], now().chat!.turns[0]!.answers[0]!.try.costUsd]).toEqual(['stopped: Good mor', '0.02'])
    for (let turn = 0; turn < 5; turn++) await go()
    expect(calls.filter((one) => one === 'look 1')).toHaveLength(6)
  })
  test('says that a newer version is there', async () => {
    const { start, now } = setUp({ chat: [chat], [main.id]: [lookOf(main, 'Good', { newestVersion: 9 })] })
    start()
    await settled()
    expect(now().chat!.newestVersion).toBe(9)
  })
  test('that is gone for good is not asked for again, and what is known of the others stays', async () => {
    const { start, go, calls, now, texts } = setUp({ chat: [chat], [main.id]: [error(404, 'not_found')], [small.id]: [lookOf(small, 'Hi')] })
    start()
    await settled()
    await go()
    await go()
    expect(calls.filter((one) => one === 'look 1')).toHaveLength(1)
    expect(texts()).toEqual([['running: -', 'running: Hi']])
    expect(now().chat).not.toBeNull()
  })
  test('is left alone when nobody looks any more, and followed again when somebody does', async () => {
    const { start, go, calls, texts } = setUp({ chat: [chat], [main.id]: [lookOf(main, 'Good'), lookOf(main, 'Good mor')], [small.id]: [lookOf(small, null)] })
    const [first, second] = [start(), start()]
    await settled()
    first()
    await go()
    expect(texts()[0]![0]).toBe('running: Good mor')
    second()
    const before = calls.length
    await go()
    expect(calls).toHaveLength(before)
    start()
    await settled()
    expect(calls.length).toBeGreaterThan(before)
  })
})

describe('a message of this page', () => {
  const first = asked(1, 1, { ...RUNS, state: 'waiting', takenAt: null })
  test('opens the conversation at once, before the service was asked for it', async () => {
    const { store, start, now } = setUp({})
    start()
    store.sent([first], { text: 'Hello', files: [{ name: 'note.txt', text: 'Broken' }], as: { roles: ['employee'] }, version: 4 })
    expect(now().chat).toMatchObject({ id: CHAT, agent: 'refunds', area: 'try-out', models: [null], as: { roles: ['employee'] }, newestVersion: 4, turns: [{ turn: 1, text: 'Hello', files: [{ name: 'note.txt' }], answers: [{ try: { id: first.id }, seen: null }] }] })
  })
  test('stands behind the ones before, and an answer of the service from before it was sent does not take it away', async () => {
    const answers = Promise.withResolvers<StudioTryChat>()
    const before = chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }])
    const { store, start, now, texts } = setUp({ chat: [before] })
    start()
    await settled()
    // it is on its way while the message is sent
    const client = (store as unknown as { deps: { client: { call: unknown } } }).deps.client
    const usual = client.call
    client.call = (...all: Parameters<StudioClient['call']>) => (all[0] === 'studio.tries.chat' ? answers.promise : (usual as StudioClient['call'])(...all))
    store.read()
    store.sent([asked(2, 2, RUNS)], { text: 'And now?', files: [], as: { roles: ['employee'] }, version: 3 })
    answers.resolve(before)
    await settled()
    expect(now().chat!.turns.map(({ text }) => text)).toEqual(['Hello', 'And now?'])
    expect(texts()).toEqual([['done: Good morning.'], ['running: -']])
  })
  test('is there once, also when the service told of it before the answer to it came', async () => {
    const { store, start, now } = setUp({ chat: [chatOf([{ turn: 1, text: 'Hello', tries: [{ try: first, look: null }] }])] })
    start()
    await settled()
    store.sent([first], { text: 'Hello', files: [], as: { roles: ['employee'] }, version: 3 })
    expect(now().chat!.turns.map(({ text }) => text)).toEqual(['Hello'])
  })
})

describe('two tabs with one conversation', () => {
  /** What one tab says, the others hear, as with a `BroadcastChannel`. */
  const tabs = () => {
    const open = new Set<TabChannel & { of: string }>()
    return { open, channel: (of: string): TabChannel => {
      const own: TabChannel & { of: string } = {
        of, onmessage: null, close: () => void open.delete(own),
        postMessage: (data: unknown) => { for (const one of open) if (one !== own && one.of === of) one.onmessage?.call(one as unknown as BroadcastChannel, { data } as MessageEvent) },
      }
      open.add(own)
      return own
    } }
  }
  test('a message that one of them sends is read by the other at once', async () => {
    const { open, channel } = tabs()
    const first = chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }])
    const second = chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }, { turn: 2, text: 'And now?', tries: [{ try: asked(2, 2, RUNS), look: null }] }])
    const [one, two] = [setUp({ chat: [first] }, channel), setUp({ chat: [first, second] }, channel)]
    const leave = one.start()
    two.start()
    await settled()
    one.store.sent([asked(2, 2, RUNS)], { text: 'And now?', files: [], as: { roles: ['employee'] }, version: 3 })
    await settled()
    expect(two.now().chat!.turns.map(({ text }) => text)).toEqual(['Hello', 'And now?'])
    // the one that sent it asks for the answer alone, and one that is closed hears nothing any more
    expect(one.calls).toEqual(['chat chat', 'look 2'])
    leave()
    expect(open.size).toBe(1)
  })
  test('one that is reading the conversation at that moment reads it once more', async () => {
    const { channel } = tabs()
    const first = chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }])
    // no answer comes to its first question
    const [one, two] = [setUp({ chat: [first] }, channel), setUp({}, channel)]
    one.start()
    two.start()
    await settled()
    one.store.sent([asked(2, 2, RUNS)], { text: 'And now?', files: [], as: { roles: ['employee'] }, version: 3 })
    expect(two.calls).toEqual(['chat chat', 'chat chat'])
  })
})

describe('without a connection', () => {
  test('the page says why, keeps what it knows, and reads on when it is there again', async () => {
    const chat = chatOf([{ turn: 1, text: 'Hello', tries: [inChat(asked(1), 'Good morning.')] }])
    const { store, start, now } = setUp({ chat: [error(503), chat, error(500), chat] })
    start()
    await settled()
    expect(now()).toMatchObject({ chat: null, error: { status: 503 } })
    store.now(id(1))
    await settled()
    expect(now()).toMatchObject({ chat: { id: CHAT }, error: null })
    store.read()
    await settled()
    expect(now()).toMatchObject({ chat: { id: CHAT }, error: { status: 500 } })
    store.read()
    await settled()
    expect(now().error).toBeNull()
  })
})
