/**
 * LIV-2: the chat store and what an answer does while it is written: steps and the to-do list come with the stream, the steps
 * that are missing are read, nothing is doubled after a break, and a break that lasts is said.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat, AgentChatMessage, AgentChatStep } from '@nexgile/platform-client'
import { BREAK_SAID_AFTER_MS, createChatStore, STREAM_SILENCE_MS, type ChatClient } from '../store'
import { answer, ANSWER, at, step, todo } from './progress-fixtures'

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
function platform(message: AgentChatMessage = answer(), pages: Array<{ items: AgentChatStep[]; nextCursor: string | null } | Error> = []) {
  const streams: Stream[] = []
  const reads: string[] = []
  const server = { message, down: false }
  const timers = new Map<number, { fn: () => void; at: number }>()
  let clock = 0
  let handles = 0
  const network = new EventTarget()
  const client = {
    async call(route: string, input: { query?: { cursor?: string } }) {
      if (route === 'specs.agentChats.get') return { chat, messages: [server.message] }
      if (route === 'specs.agentChats.read') return { chat }
      if (route === 'specs.agentChats.cancel') return { message: server.message }
      if (route === 'specs.agentChats.steps') {
        reads.push(input.query?.cursor ?? 'first')
        const page = pages.shift()
        if (!page || page instanceof Error) throw page ?? new Error('no page')
        return page
      }
      throw new Error(`no answer for ${route}`)
    },
    async events(_route: string, _input: unknown, opts: { signal: AbortSignal; lastEventId?: string }) {
      if (server.down) throw new Error('offline')
      let out!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) })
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
  const steps = () => (store.snapshot().steps?.[ANSWER]?.items ?? []).map((s) => `${s.position} ${s.state}`)
  return { store, streams, reads, server, network, timers, pass, opened, steps, message: () => store.snapshot().messages[0]! }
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
