/**
 * LIV-2: the chat store and what an answer does while it is written: steps and the to-do list come with the stream, the steps
 * that are missing are read, nothing is doubled after a break, and a break that lasts is said. LIV-4: the same for its helpers,
 * what each told and the stop of one.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat, AgentChatHelper, AgentChatMessage, AgentChatStep } from '@nexgile/platform-client'
import { UNSEEN_MS } from '../../../../notifications/out-of-sight'
import { StreamWay } from '../../../../notifications/stream-way'
import { BREAK_SAID_AFTER_MS, chatStoreFor, createChatStore, isAgentAnswering, isDraftedInChat, isProposalWaiting, pageOfAgent, resetChatStores, STREAM_SILENCE_MS, subscribeToChatStores, type ChatClient } from '../store'
import { answer, ANSWER, at, helper, step, todo } from './progress-fixtures'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const chat = { id: CHAT, projectId: PROJECT, title: 'Merge', context: null, automation: null, messageCount: 2, streaming: true, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: at(0), updatedAt: at(0) } as unknown as AgentChat

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

interface Stream {
  lastEventId: string | undefined
  aborted: boolean
  send(event: string, data: Record<string, unknown>): void
  alive(): void
  end(): void
}

/** A platform whose answer, steps and streams the test gives; time goes on with `pass`. */
function platform(message: AgentChatMessage = answer(), pages: Array<{ items: AgentChatStep[]; nextCursor: string | null } | Error> = [], seen = true) {
  const streams: Stream[] = []
  const reads: string[] = []
  /** What the platform was asked of a helper, and its answers in their order: a value, a failure, or one that is given later. */
  const asked: string[] = []
  const server: { message: AgentChatMessage; down: boolean; /** Something on the way keeps every stream to itself. */ isHeld: boolean; /** It answers this in place of a stream. */ no: Error | null; helper: unknown[] } = { message, down: false, isHeld: false, no: null, helper: [] }
  const timers = new Map<number, { fn: () => void; at: number }>()
  let clock = 0
  let handles = 0
  const network = new EventTarget()
  const sight = { seen, looks: new Set<() => void>() }
  const client = {
    async call(route: string, input: { params?: { helperId?: string }; query?: { cursor?: string } }) {
      if (route === 'specs.agentChats.get') return { chat, messages: [server.message] }
      if (route === 'specs.agentChats.read') return { chat }
      if (route === 'specs.agentChats.cancel') return { message: server.message }
      if (route === 'specs.agentChats.steps') {
        reads.push(input.query?.cursor ?? 'first')
        const page = pages.shift()
        if (!page || page instanceof Error) throw page ?? new Error('no page')
        return page
      }
      if (route === 'specs.agentChats.helper' || route === 'specs.agentChats.stopHelper') {
        asked.push(`${route.slice('specs.agentChats.'.length)} ${input.params?.helperId}`)
        const given = await server.helper.shift()
        if (given === undefined || given instanceof Error) throw given ?? new Error('no answer')
        return given
      }
      throw new Error(`no answer for ${route}`)
    },
    async events(_route: string, _input: unknown, opts: { signal: AbortSignal; lastEventId?: string }) {
      if (server.down) throw new Error('offline')
      if (server.no) throw server.no
      let out!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) })
      // as the platform greets each stream
      if (!server.isHeld) out.enqueue(new TextEncoder().encode('retry: 3000\n: connected\n\n'))
      const write = (text: string) => out.enqueue(new TextEncoder().encode(text))
      const stream: Stream = {
        lastEventId: opts.lastEventId,
        aborted: false,
        send: (event, data) => write(`id: ${ANSWER}:${String(data.seq ?? '')}\nevent: ${event}\ndata: ${JSON.stringify(event === 'done' ? data : { messageId: ANSWER, ...data })}\n\n`),
        alive: () => write(': heartbeat\n\n'),
        end: () => out.close(),
      }
      opts.signal.addEventListener('abort', () => (stream.aborted = true))
      streams.push(stream)
      return new Response(body)
    },
  } as unknown as ChatClient
  const store = createChatStore({
    client, orgId: ORG, projectId: PROJECT, network,
    way: new StreamWay(),
    visible: () => sight.seen,
    onSight: (then) => {
      sight.looks.add(then)
      return () => void sight.looks.delete(then)
    },
    setTimer: (fn, ms) => {
      timers.set(++handles, { fn, at: clock + ms })
      return handles
    },
    clearTimer: (h) => void timers.delete(h as number),
  })
  const pass = async (ms: number) => {
    const until = clock + ms
    for (;;) {
      const next = [...timers].filter(([, x]) => x.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      clock = next[1].at
      timers.delete(next[0])
      next[1].fn()
      await settle()
    }
    clock = until
  }
  const opened = async () => {
    await store.open(CHAT)
    await settle()
  }
  /** Somebody goes to another tab, or comes back to this one. */
  const look = (seen: boolean) => {
    sight.seen = seen
    for (const then of sight.looks) then()
  }
  const steps = () => (store.snapshot().steps?.[ANSWER]?.items ?? []).map((s) => `${s.position} ${s.state}`)
  return { client, store, streams, reads, asked, server, network, sight, look, timers, pass, opened, steps, message: () => store.snapshot().messages[0]! }
}

describe('what an answer does comes with its stream', () => {
  test('a step when it starts and when it ends, and the list as it is now', async () => {
    const p = platform()
    await p.opened()
    const s = p.streams[0]!
    s.send('step', { seq: 1, step: step(1, { state: 'running' }) })
    s.send('todo', { seq: 2, todo: todo(['doing', 'open']) })
    await settle()
    expect([p.steps(), p.message().stepCount, p.message().todo?.lines.map((l) => l.state)]).toEqual([['1 running'], 1, ['doing', 'open']])
    s.send('step', { seq: 3, step: step(1) })
    s.send('todo', { seq: 4, todo: todo(['done', 'doing']) })
    s.send('step', { seq: 5, step: step(2, { state: 'running' }) })
    await settle()
    expect([p.steps(), p.message().stepCount, p.message().todo?.lines.map((l) => l.state)]).toEqual([['1 done', '2 running'], 2, ['done', 'doing']])
  })

  test('steps between two pieces of text leave the text alone, and text after them is taken', async () => {
    const p = platform()
    await p.opened()
    const s = p.streams[0]!
    s.send('delta', { seq: 1, offset: 0, text: 'I look. ' })
    s.send('step', { seq: 2, step: step(1, { state: 'running' }) })
    s.send('step', { seq: 3, step: step(1) })
    s.send('delta', { seq: 4, offset: 8, text: 'It is there.' })
    await settle()
    expect([p.message().text, p.steps()]).toEqual(['I look. It is there.', ['1 done']])
  })

  test('the text is written anew from an earlier place: the steps stay', async () => {
    const p = platform(answer({ text: 'First try', seq: 3 }))
    await p.opened()
    p.streams[0]!.send('step', { seq: 4, step: step(1) })
    p.streams[0]!.send('delta', { seq: 5, offset: 0, text: 'Second' })
    await settle()
    expect([p.message().text, p.steps()]).toEqual(['Second', ['1 done']])
  })

  test('something that is no step or list, and an event that is not known, change nothing', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 1, step: { position: 'first' } })
    p.streams[0]!.send('todo', { seq: 2, todo: { lines: 'none' } })
    p.streams[0]!.send('something_later', { seq: 3 })
    await settle()
    expect([p.steps(), p.message().todo]).toEqual([[], undefined])
  })

  test('a step of an answer that this page does not have: the chat is read again', async () => {
    const p = platform()
    await p.opened()
    p.server.message = answer({ id: '01a2273d-97a2-7000-9e62-0000000000c9' })
    p.streams[0]!.send('step', { messageId: '01a2273d-97a2-7000-9e62-0000000000c9', seq: 1, step: step(1) })
    await settle()
    expect(p.message().id).toEndWith('c9')
  })

  test('the answer ends: the steps stand, and one that still went on is read again', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 1, step: step(1) })
    p.streams[0]!.send('step', { seq: 2, step: step(2, { state: 'running' }) })
    p.streams[0]!.send('done', { message: answer({ status: 'canceled', finishedAt: at(9), stepCount: 2, seq: 4 }) })
    await settle()
    expect([p.message().status, p.steps()]).toEqual(['canceled', ['1 done']])
  })

  test('Cancel gives the answer as it ended: the same', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 1, step: step(1, { state: 'running' }) })
    await settle()
    p.server.message = answer({ status: 'canceled', finishedAt: at(9), stepCount: 1, seq: 3 })
    await p.store.cancel()
    expect([p.message().status, p.steps()]).toEqual(['canceled', []])
  })
})

describe('steps that this page did not follow are read', () => {
  test('page after page, together with what the stream brings meanwhile', async () => {
    const p = platform(answer({ stepCount: 3, seq: 6 }), [{ items: [step(1), step(2)], nextCursor: '2' }, { items: [step(3, { state: 'running' })], nextCursor: null }])
    await p.opened()
    const read = p.store.readSteps(ANSWER)
    p.streams[0]!.send('step', { seq: 7, step: step(3) })
    await read
    await settle()
    expect([p.reads, p.steps()]).toEqual([['first', '2'], ['1 done', '2 done', '3 done']])
    expect(p.store.snapshot().steps?.[ANSWER]).toMatchObject({ reading: false, failed: false })
  })

  test('two askers at once read them once', async () => {
    const p = platform(answer({ stepCount: 1 }), [{ items: [step(1)], nextCursor: null }])
    await p.opened()
    await Promise.all([p.store.readSteps(ANSWER), p.store.readSteps(ANSWER)])
    expect(p.reads).toEqual(['first'])
  })

  test('refused: it says so and can be tried again; the chat itself shows no problem', async () => {
    const p = platform(answer({ stepCount: 1 }), [new Error('offline'), { items: [step(1)], nextCursor: null }])
    await p.opened()
    await p.store.readSteps(ANSWER)
    expect(p.store.snapshot().steps?.[ANSWER]).toMatchObject({ reading: false, failed: true })
    expect(p.store.snapshot().problem).toBeNull()
    await p.store.readSteps(ANSWER)
    expect(p.store.snapshot().steps?.[ANSWER]).toMatchObject({ reading: false, failed: false })
    expect(p.steps()).toEqual(['1 done'])
  })

  test('another chat, or a new one, starts without the steps of this one', async () => {
    const p = platform(answer({ stepCount: 1 }), [{ items: [step(1)], nextCursor: null }])
    await p.opened()
    await p.store.readSteps(ANSWER)
    await p.store.open(null)
    expect(p.store.snapshot().steps).toEqual({})
  })
})

describe('the connection breaks', () => {
  const again = (p: ReturnType<typeof platform>) => p.store.snapshot().connectingAgain

  test('for a moment: nobody is told, and the stream goes on after the last event', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 1, step: step(1) })
    await settle()
    p.streams[0]!.end()
    await settle()
    expect(again(p)).toBe(false)
    await p.pass(1_000)
    expect([p.streams.length, p.streams[1]!.lastEventId, again(p)]).toEqual([2, `${ANSWER}:1`, false])
    await p.pass(BREAK_SAID_AFTER_MS * 2)
    expect(again(p)).toBe(false)
  })

  test('for twenty seconds: "Connecting again", then everything that happened meanwhile, once', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 1, step: step(1, { state: 'running' }) })
    await settle()
    p.server.down = true
    p.streams[0]!.end()
    await settle()
    await p.pass(BREAK_SAID_AFTER_MS + 100)
    expect(again(p)).toBe(true)
    await p.pass(18_000)
    expect(again(p)).toBe(true)
    p.server.down = false
    await p.pass(15_000)
    const s = p.streams.at(-1)!
    expect([s.lastEventId, again(p)]).toEqual([`${ANSWER}:1`, false])
    s.send('step', { seq: 2, step: step(1) })
    s.send('step', { seq: 3, step: step(2) })
    s.send('todo', { seq: 4, todo: todo(['done']) })
    await settle()
    expect([p.steps(), p.message().todo?.lines.length]).toEqual([['1 done', '2 done'], 1])
  })

  test('the browser goes offline: said at once; online again: opened at once, also a stream that never ended', async () => {
    const p = platform()
    await p.opened()
    p.network.dispatchEvent(new Event('offline'))
    expect(again(p)).toBe(true)
    p.network.dispatchEvent(new Event('online'))
    await settle()
    expect([p.streams.length, p.streams[0]!.aborted, again(p)]).toEqual([2, true, false])
  })

  test('the browser says that it is offline and the stream goes on all the same: nobody is told for longer than that', async () => {
    const p = platform()
    await p.opened()
    p.network.dispatchEvent(new Event('offline'))
    p.streams[0]!.send('step', { seq: 1, step: step(1) })
    await settle()
    expect([again(p), p.steps(), p.streams.length]).toEqual([false, ['1 done'], 1])
  })

  test('a stream that brings nothing for a minute is opened again; a sign of life keeps it', async () => {
    const p = platform()
    await p.opened()
    for (let i = 0; i < 6; i++) {
      await p.pass(STREAM_SILENCE_MS - 1_000)
      p.streams[0]!.alive()
      await settle()
    }
    expect(p.streams.length).toBe(1)
    await p.pass(STREAM_SILENCE_MS)
    expect([p.streams.length, p.streams[0]!.aborted, again(p)]).toEqual([2, true, false])
  })

  test('something on the way holds streams back: the page asks instead, the words come all the same and the end is the end', async () => {
    const p = platform()
    p.server.isHeld = true
    await p.opened()
    p.server.message = answer({ text: 'I look.', seq: 3, todo: todo(['doing']) })
    await p.pass(5_000)
    expect([p.message().text, p.message().todo?.lines.length, p.streams.length, p.streams[0]!.aborted]).toEqual(['I look.', 1, 1, true])
    p.server.message = answer({ text: 'I look. It is there.', seq: 4 })
    await p.pass(1_000)
    expect([p.message().text, again(p)]).toEqual(['I look. It is there.', false])
    p.server.message = answer({ status: 'done', text: 'I look. It is there!', seq: 5, finishedAt: at(9) })
    await p.pass(1_000)
    expect([p.message().text, p.message().status, p.store.snapshot().current?.streaming, p.timers.size, p.streams.length]).toEqual(['I look. It is there!', 'done', false, 0, 1])
  })

  test('dead streams have taken every place of the person: the page asks instead, and nobody is told of a break (#2563)', async () => {
    const no = (details: unknown) => Object.assign(new Error('no'), { status: 429, code: 'rate_limited', details })
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 1, step: step(1) })
    await settle()
    p.server.no = no({ limit: 'agent_chat_streams', max: 5 })
    p.streams[0]!.end()
    await settle()
    p.server.message = answer({ text: 'I look.', seq: 3 })
    await p.pass(3_000)
    expect([p.message().text, again(p)]).toEqual(['I look.', false])
    p.server.message = answer({ status: 'done', text: 'I look. It is there!', seq: 5, finishedAt: at(9) })
    await p.pass(BREAK_SAID_AFTER_MS)
    expect([p.message().text, p.message().status, again(p), p.timers.size, p.streams.length]).toEqual(['I look. It is there!', 'done', false, 0, 1])

    // somebody who asks too often hears the same number: to ask each second would make it worse
    const q = platform()
    await q.opened()
    q.server.no = no({ retryAfterSeconds: 20 })
    q.streams[0]!.end()
    await settle()
    q.server.message = answer({ text: 'I look.', seq: 3 })
    await q.pass(BREAK_SAID_AFTER_MS + 2_000)
    expect([q.message().text, again(q)]).toEqual(['', true])
  })

  test('a tab that nobody sees gives its stream back, and goes on where it was when somebody looks', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('step', { seq: 7, step: step(1) })
    await settle()
    // only past it, on the way to another tab
    p.look(false)
    await p.pass(UNSEEN_MS - 1)
    p.look(true)
    await p.pass(UNSEEN_MS * 2)
    expect([p.streams.length, p.streams[0]!.aborted]).toEqual([1, false])

    p.look(false)
    await p.pass(UNSEEN_MS)
    expect([p.streams[0]!.aborted, again(p)]).toEqual([true, false])
    // nothing opens it in the background: no silence, no network that comes back, no chat that is read again
    p.network.dispatchEvent(new Event('offline'))
    p.network.dispatchEvent(new Event('online'))
    await p.pass(STREAM_SILENCE_MS * 2)
    await p.opened()
    expect(p.streams.length).toBe(1)

    p.look(true)
    await settle()
    await p.pass(BREAK_SAID_AFTER_MS)
    expect([p.streams.length, p.streams[1]!.aborted, again(p)]).toEqual([2, false, false])
    p.streams[1]!.send('step', { seq: 8, step: step(2) })
    await settle()
    expect(p.steps()).toEqual(['1 done', '2 done'])
  })

  test('it goes on after the last event that it has; a tab that was opened behind another one opens its stream when somebody looks', async () => {
    const p = platform(undefined, undefined, false)
    await p.opened()
    expect(p.streams.length).toBe(0)
    p.look(true)
    await settle()
    p.streams[0]!.send('step', { seq: 7, step: step(1) })
    await settle()
    p.look(false)
    await p.pass(UNSEEN_MS)
    p.look(true)
    await settle()
    expect(p.streams.map((s) => s.lastEventId)).toEqual([`${ANSWER}:0`, `${ANSWER}:7`])
    p.store.stop()
    expect([p.sight.looks.size, p.timers.size]).toEqual([0, 0])
  })

  test('the answer ended, or the chat was closed: nothing is said and nothing waits', async () => {
    const p = platform()
    await p.opened()
    p.network.dispatchEvent(new Event('offline'))
    p.streams[0]!.send('done', { message: answer({ status: 'done', finishedAt: at(5) }) })
    await settle()
    expect([again(p), p.timers.size]).toEqual([false, 0])
    p.network.dispatchEvent(new Event('offline'))
    expect(again(p)).toBe(false)
    const q = platform()
    await q.opened()
    q.network.dispatchEvent(new Event('offline'))
    q.store.stop()
    q.network.dispatchEvent(new Event('online'))
    await settle()
    expect([q.streams.length, q.timers.size]).toEqual([1, 0])
  })
})

describe('LIV-4: the helpers of an answer', () => {
  const states = (p: ReturnType<typeof platform>) => (p.message().helpers ?? []).map((h) => `${h.id} ${h.state}`)
  const note = (p: ReturnType<typeof platform>, id = 'h1') => p.store.snapshot().helperNotes?.[`${ANSWER}/${id}`]
  const told = (over: Partial<AgentChatHelper> = {}) => ({ ...helper(1, over), result: 'The prices differ.', citations: [] })

  test('each comes with the stream as it is now, beside the text and the steps', async () => {
    const p = platform()
    await p.opened()
    const s = p.streams[0]!
    s.send('helper', { seq: 1, helper: helper(1, { state: 'running' }) })
    s.send('helper', { seq: 2, helper: helper(2, { state: 'waiting' }) })
    s.send('step', { seq: 3, step: step(1, { helper: 'h1' }) })
    s.send('delta', { seq: 4, offset: 0, text: 'I look.' })
    s.send('helper', { seq: 5, helper: helper(1) })
    s.send('helper', { seq: 6, helper: helper(2, { state: 'running' }) })
    await settle()
    expect([states(p), p.steps(), p.message().text]).toEqual([['h1 done', 'h2 running'], ['1 done'], 'I look.'])
  })

  test('one that is no helper changes nothing; one of an answer that this page does not have: the chat is read again', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('helper', { seq: 1, helper: { state: 'done' } })
    p.streams[0]!.send('helper', { seq: 2, helper: null })
    await settle()
    expect(p.message().helpers).toBeUndefined()
    p.server.message = answer({ id: '01a2273d-97a2-7000-9e62-0000000000c9', helpers: [helper(1, { state: 'running' })] })
    p.streams[0]!.send('helper', { messageId: '01a2273d-97a2-7000-9e62-0000000000c9', seq: 1, helper: helper(1, { state: 'running' }) })
    await settle()
    expect(states(p)).toEqual(['h1 running'])
  })

  test('a break of the connection: the stream goes on after the last helper, and nothing is doubled', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('helper', { seq: 7, helper: helper(1, { state: 'running' }) })
    await settle()
    p.streams[0]!.end()
    await settle()
    await p.pass(1_000)
    expect(p.streams[1]!.lastEventId).toBe(`${ANSWER}:7`)
    p.streams[1]!.send('helper', { seq: 8, helper: helper(1) })
    await settle()
    expect(states(p)).toEqual(['h1 done'])
  })

  test('what it told is read once, also when two ask at the same time', async () => {
    const p = platform(answer({ helpers: [helper(1)] }))
    await p.opened()
    p.server.helper = [told()]
    const both = Promise.all([p.store.readHelper(ANSWER, 'h1'), p.store.readHelper(ANSWER, 'h1')])
    expect(note(p)).toEqual({ result: { status: 'reading' } })
    await both
    await p.store.readHelper(ANSWER, 'h1')
    expect([p.asked, note(p)]).toEqual([['helper h1'], { result: { status: 'ready', told: { result: 'The prices differ.', citations: [] } } }])
  })

  test('refused: only its card says so, and it can be tried again', async () => {
    const p = platform(answer({ helpers: [helper(1)] }))
    await p.opened()
    p.server.helper = [new Error('offline'), told()]
    await p.store.readHelper(ANSWER, 'h1')
    expect([note(p), p.store.snapshot().problem]).toEqual([{ result: { status: 'failed' } }, null])
    await p.store.readHelper(ANSWER, 'h1')
    expect(note(p)?.result?.status).toBe('ready')
  })

  test('stopped: pressed twice it is asked once; the stream says when it has ended', async () => {
    const p = platform(answer({ helpers: [helper(1, { state: 'running' }), helper(2, { state: 'running' })] }))
    await p.opened()
    let give!: (value: unknown) => void
    p.server.helper = [new Promise((done) => (give = done))]
    const first = p.store.stopHelper(ANSWER, 'h1')
    await p.store.stopHelper(ANSWER, 'h1')
    expect([p.asked, note(p)?.stop, note(p, 'h2')]).toEqual([['stopHelper h1'], 'asked', undefined])
    give({ stopped: true, helper: helper(1, { state: 'running' }) })
    await first
    expect(states(p)).toEqual(['h1 running', 'h2 running'])
    p.streams[0]!.send('helper', { seq: 3, helper: helper(1, { state: 'stopped', reason: 'person' }) })
    await settle()
    expect(states(p)).toEqual(['h1 stopped', 'h2 running'])
  })

  test('one that had ended already is shown as it ended', async () => {
    const p = platform(answer({ helpers: [helper(1, { state: 'running' })] }))
    await p.opened()
    p.server.helper = [{ stopped: false, helper: helper(1) }]
    await p.store.stopHelper(ANSWER, 'h1')
    expect(states(p)).toEqual(['h1 done'])
  })

  test('the runner does not know it, and it still works: not "Stopping…" for good', async () => {
    const p = platform(answer({ helpers: [helper(1, { state: 'running' })] }))
    await p.opened()
    p.server.helper = [{ stopped: false, helper: helper(1, { state: 'running' }) }]
    await p.store.stopHelper(ANSWER, 'h1')
    expect([states(p), note(p)?.stop]).toEqual([['h1 running'], 'failed'])
  })

  test('the stop does not come through: said at that helper, and it can be pressed again', async () => {
    const p = platform(answer({ helpers: [helper(1, { state: 'running' })] }))
    await p.opened()
    p.server.helper = [new Error('offline'), { stopped: true, helper: helper(1, { state: 'running' }) }]
    await p.store.stopHelper(ANSWER, 'h1')
    expect([note(p)?.stop, p.store.snapshot().problem]).toEqual(['failed', null])
    await p.store.stopHelper(ANSWER, 'h1')
    expect([note(p)?.stop, p.asked.length]).toEqual(['asked', 2])
  })

  test('the chat was changed while it was read, or closed: nothing of it lands in the next one', async () => {
    const p = platform(answer({ helpers: [helper(1)] }))
    await p.opened()
    let give!: (value: unknown) => void
    p.server.helper = [new Promise((done) => (give = done))]
    const read = p.store.readHelper(ANSWER, 'h1')
    await p.store.open(null)
    give(told())
    await read
    expect(p.store.snapshot().helperNotes).toEqual({})
    // no chat is open: nothing is asked
    await p.store.readHelper(ANSWER, 'h1')
    await p.store.stopHelper(ANSWER, 'h1')
    expect(p.asked).toHaveLength(1)
  })

  test('the answer ends: its helpers stand as it says', async () => {
    const p = platform()
    await p.opened()
    p.streams[0]!.send('helper', { seq: 1, helper: helper(1, { state: 'running' }) })
    p.streams[0]!.send('done', { message: answer({ status: 'canceled', finishedAt: at(9), helpers: [helper(1, { state: 'stopped', reason: 'answer' })] }) })
    await settle()
    expect(states(p)).toEqual(['h1 stopped'])
  })
})

describe('LIV-4: whether the agent works, for the edge of a folded panel', () => {
  test('from the first word of an answer to its end, told as it changes; no store is made to know it', async () => {
    const p = platform(answer({ status: 'done', finishedAt: at(2) }))
    const [org, project] = ['org-edge', 'project-edge']
    let told = 0
    const quit = subscribeToChatStores(() => void told++)
    expect([isAgentAnswering(org, project), told]).toEqual([false, 0])
    const store = chatStoreFor(p.client, { orgId: org, projectId: project })
    expect([isAgentAnswering(org, project), told > 0]).toEqual([false, true])
    p.server.message = answer()
    await store.open(CHAT)
    await settle()
    expect(isAgentAnswering(org, project)).toBe(true)
    expect(isAgentAnswering(org, 'another')).toBe(false)
    p.streams.at(-1)!.send('done', { message: answer({ status: 'done', finishedAt: at(5) }) })
    await settle()
    const before = told
    expect([isAgentAnswering(org, project), before > 1]).toEqual([false, true])
    quit()
    resetChatStores()
    expect([isAgentAnswering(org, project), told]).toEqual([false, before])
  })
})

describe('QAL-1: whether what the agent proposed waits for the person', () => {
  test('once the answer is finished, until it is made; not for an earlier answer, another project, or drafts that the person may not make', async () => {
    const [org, project] = ['org-waits', 'project-waits']
    const [open, made] = [{ id: 'p1', kind: 'document', applied: null }, { id: 'p2', kind: 'document', applied: { created: { type: 'doc', id: 'd1' } } }]
    const finished = { status: 'done', finishedAt: at(5) }
    const person = { ...answer(finished as never), id: 'q2', role: 'person', proposals: [] } as unknown as AgentChatMessage
    const states = async (messages: AgentChatMessage[], testsWrite?: boolean) => {
      const p = platform()
      const client = { ...p.client, call: async (route: string, input: never) => (route === 'specs.agentChats.get' ? { chat, messages } : route === 'specs.testCases.list' ? { items: [], allowed: testsWrite ? ['tests.write'] : [], nextCursor: null } : p.client.call(route as never, input)) }
      const store = chatStoreFor(client as never, { orgId: org, projectId: project })
      const quit = store.subscribe(() => undefined)
      await store.open(CHAT)
      await settle()
      const now = [isProposalWaiting(org, project), isProposalWaiting(org, 'another')]
      quit()
      resetChatStores()
      return now
    }
    expect(isProposalWaiting(org, project)).toBe(false)
    expect(await states([answer({ ...finished, proposals: [open] } as never)])).toEqual([true, false])
    expect(await states([answer({ ...finished, proposals: [made, open] } as never)])).toEqual([true, false])
    expect(await states([answer({ ...finished, proposals: [made] } as never)])).toEqual([false, false])
    expect(await states([answer({ ...finished, proposals: [] } as never)])).toEqual([false, false])
    // still being written: "the agent works" is the reason then
    expect(await states([answer({ proposals: [open] } as never)])).toEqual([false, false])
    expect(await states([answer({ ...finished, proposals: [open] } as never), person])).toEqual([false, false])
    expect(await states([answer({ ...finished, proposals: [{ ...open, kind: 'test_cases' }] } as never)])).toEqual([false, false])
  })
})

describe('HLP-2: whether the first draft of a page comes from the chat that made it', () => {
  test('while the agent writes it or asks something for it, and only for that page', async () => {
    const [org, project, page] = ['org-draft', 'project-draft', '00000000-0000-4000-8000-00000000d0c1']
    const made = { id: 'p1', kind: 'document', applied: { created: { type: 'spec', id: page } } }
    const asked = { questions: [{ id: 'q1', kind: 'text', prompt: 'How long?' }] }
    const states = async (message: AgentChatMessage) => {
      const p = platform(message)
      const store = chatStoreFor(p.client, { orgId: org, projectId: project })
      await store.open(CHAT)
      await settle()
      const now = [isDraftedInChat(org, project, page), isDraftedInChat(org, project, 'another'), isDraftedInChat(org, 'another', page)]
      resetChatStores()
      return now
    }
    expect(isDraftedInChat(org, project, page)).toBe(false)
    expect(await states(answer({ proposals: [made] } as never))).toEqual([true, false, false])
    expect(await states(answer({ proposals: [made], status: 'done', finishedAt: at(5), ...asked } as never))).toEqual([true, false, false])
    // the draft is there, or broke off: the page offers its own way again
    for (const status of ['done', 'failed'] as const) expect(await states(answer({ proposals: [made], status, finishedAt: at(5) } as never))).toEqual([false, false, false])
    expect(await states(answer({ proposals: [{ ...made, applied: null }] } as never))).toEqual([false, false, false])
  })

  test('so does an answer to a question that was asked on the page, but not to one asked about something else since', async () => {
    const [org, project, page] = ['org-ask', 'project-ask', '00000000-0000-4000-8000-00000000d0c2']
    const about = (documentId: string | null) => ({ ...answer({ status: 'done', finishedAt: at(1) }), id: `q-${documentId}`, role: 'person', context: documentId && { kind: 'document', documentId } }) as AgentChatMessage
    const state = async (...messages: AgentChatMessage[]) => {
      const p = platform()
      const client = { ...p.client, call: async (route: string, input: never) => (route === 'specs.agentChats.get' ? { chat, messages } : p.client.call(route as never, input)) }
      const store = chatStoreFor(client as never, { orgId: org, projectId: project })
      await store.open(CHAT)
      await settle()
      const now = isDraftedInChat(org, project, page)
      resetChatStores()
      return now
    }
    expect(await state(about(page), answer())).toBe(true)
    expect(await state(about(page), answer({ status: 'done', finishedAt: at(5) }))).toBe(false)
    expect(await state(about(page), about('another'), answer())).toBe(false)
    expect(await state(about(page), about(null), answer())).toBe(false)
  })
})

describe('TIM-1: a request to write that goes on', () => {
  const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
  const page = (written: number) => ({ title: 'Failed payment retry', documentId: DOC, proposalId: null, unit: 'requirements' as const, written, planned: 14, left: [] })
  const work = (written: number, over = {}) => ({ part: 1, startedAt: at(0), until: at(3600), costUsd: 0.2, maxCostUsd: 10, pages: [page(written)], ...over })

  test('what it is at and what it proposed so far come with the text; an event without them changes neither', async () => {
    const p = platform()
    await p.opened()
    const s = p.streams[0]!
    const card = { id: 'p1', kind: 'document', summary: 'New', documentType: 'spec', title: 'New', markdown: '# New', applied: null }
    s.send('delta', { seq: 1, offset: 0, text: 'I write.', work: work(9), proposals: [card] })
    await settle()
    expect(p.message().work?.pages[0]?.written).toBe(9)
    expect(p.message().proposals.map((x) => x.id)).toEqual(['p1'])
    s.send('delta', { seq: 2, offset: 8, text: ' More.' })
    await settle()
    expect(p.message().text).toBe('I write. More.')
    expect(p.message().work?.pages[0]?.written).toBe(9)
    expect(p.message().proposals).toHaveLength(1)
    // a value of another shape is no work
    s.send('delta', { seq: 3, offset: 14, text: '', work: 'soon', proposals: {} })
    await settle()
    expect(p.message().work?.part).toBe(1)
    expect(p.message().proposals).toHaveLength(1)
  })

  test('the page that it writes in is known to the document that is open, until the answer ends', async () => {
    const p = platform(answer({ work: work(3) }))
    const store = chatStoreFor(p.client, { orgId: ORG, projectId: PROJECT })
    try {
      await store.open(CHAT)
      await settle()
      const now = pageOfAgent(ORG, PROJECT, DOC)
      expect(now?.written).toBe(3)
      // the same object while nothing of it changed: who watches it is not drawn again
      expect(pageOfAgent(ORG, PROJECT, DOC)).toBe(now)
      expect(pageOfAgent(ORG, PROJECT, PROJECT)).toBeNull()
      const s = p.streams.at(-1)!
      s.send('delta', { seq: 1, offset: 0, text: '', work: work(4) })
      await settle()
      expect(pageOfAgent(ORG, PROJECT, DOC)?.written).toBe(4)
      s.send('done', { message: answer({ status: 'done', finishedAt: at(60), work: work(14, { endedWhy: 'done' }) }) })
      await settle()
      expect(pageOfAgent(ORG, PROJECT, DOC)).toBeNull()
    } finally {
      resetChatStores()
    }
  })
})
