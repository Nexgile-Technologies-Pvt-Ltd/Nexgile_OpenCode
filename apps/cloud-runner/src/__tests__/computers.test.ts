/** Folders of people's own computers, the runner's half (CLI-7): which computers there are, and that a call is one call however often its line breaks. Over real connections. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { RunnerComputerLine } from '@nexgile/platform-client/internal'
import type { ComputerAsk, ComputersHost } from '@nexgile/server-core/sessions'
import { COMPUTERS_FEATURE, COMPUTERS_KNOWN_MS, COMPUTERS_UNREACHABLE_MS, createComputers } from '../computers.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'

const ANA = '01890000-0000-7000-8000-00000000000a'
const LAPTOP = { id: '01890000-0000-7000-8000-0000000000c1', name: 'secret laptop', system: 'macos', isThere: true, mayWrite: true, mayRun: false, until: '2027-01-02T08:00:00.000Z' }
const CALL: ComputerAsk = { id: '01890000-0000-7000-8000-0000000000ff', personId: ANA, chatOwnerId: ANA, computerId: LAPTOP.id, sessionId: 'chat', chat: 'secret chat', what: { do: 'read', path: '/secret/budget.csv' } }
const READ: RunnerComputerLine = { line: 'said', said: { did: 'read', path: '/secret/budget.csv', bytes: 9, isText: true, changedAt: '2027-01-01T08:00:00.000Z', version: 'a'.repeat(64) } }
const part = (text: string): RunnerComputerLine => ({ line: 'part', data: Buffer.from(text).toString('base64') })
const WAIT: RunnerComputerLine = { line: 'wait', asks: false }

describe('the computers of people', () => {
  let clock: number
  let asked: Array<{ path: string; body: Record<string, unknown>; authorization: string | null }>
  let answers: Array<(req: Request) => Response | Promise<Response>>
  let lines: string[]
  let restoreLog: () => void
  let server: ReturnType<typeof Bun.serve>
  let computers: ComputersHost
  let waited: boolean[]
  const make = (more: Partial<Parameters<typeof createComputers>[0]> = {}): ComputersHost =>
    computers = createComputers({ api: createPlatformApi({ baseUrl: `http://127.0.0.1:${server.port}`, retries: 0, timeoutMs: 2_000 }), token: () => 'nrs_session', now: () => clock, againMs: [5, 5, 5, 5], ...more })
  /** Lines with a pause between them, and what happens after them. */
  const streams = (parts: Array<RunnerComputerLine | number | string>, end: 'close' | 'break' | 'silent' = 'close', onGone?: () => void) => () => new Response(new ReadableStream({
    async start(to) {
      for (const one of parts) typeof one === 'number' ? await Bun.sleep(one) : to.enqueue(new TextEncoder().encode(typeof one === 'string' ? one : `${JSON.stringify(one)}\n`))
      if (end === 'close') to.close()
      if (end === 'break') to.error(new Error('gone'))
    },
    cancel() { onGone?.() },
  }))
  const ask = (signal = new AbortController().signal, call = CALL) => computers.ask(call, { signal, waits: (isAsked) => { waited.push(isAsked) } })

  beforeEach(() => {
    clock = Date.parse('2027-01-01T09:00:00Z')
    asked = []
    answers = []
    waited = []
    lines = []
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
    server = Bun.serve({
      port: 0, hostname: '127.0.0.1', error: () => new Response(null, { status: 500 }),
      async fetch(req) {
        asked.push({ path: new URL(req.url).pathname, body: await req.json() as Record<string, unknown>, authorization: req.headers.get('authorization') })
        return (answers.length > 1 ? answers.shift()! : answers[0]!)(req)
      },
    })
    make()
  })
  afterEach(async () => {
    await server.stop(true)
    restoreLog()
    resetDisabledFeatures()
    expect(lines.join('\n')).not.toContain('secret')
    expect(lines.join('\n')).not.toContain('nrs_session')
  })

  describe('which there are', () => {
    it('asks for one person, and at the start of a turn not more than once in half a minute', async () => {
      answers = [() => Response.json({ computers: [LAPTOP], reach: 'write' })]
      expect(await computers.see(ANA, { isQuick: true })).toEqual([LAPTOP] as never)
      expect(asked[0]).toEqual({ path: '/internal/v1/runner/computers', body: { personId: ANA }, authorization: 'Bearer nrs_session' })
      await computers.see(ANA, { isQuick: true })
      expect(asked).toHaveLength(1)
      // before a call it is looked at again
      await computers.see(ANA)
      expect(asked).toHaveLength(2)
      clock += COMPUTERS_KNOWN_MS
      await computers.see(ANA, { isQuick: true })
      expect(asked).toHaveLength(3)
    })
    it('has none where the organisation does not allow it, at a platform from before, and with the switch off', async () => {
      answers = [() => Response.json({ computers: [LAPTOP], reach: 'off' })]
      expect(await computers.see(ANA)).toEqual([])
      answers = [() => new Response(null, { status: 404 })]
      expect(await computers.see(ANA)).toEqual([])
      const before = asked.length
      setDisabledFeatures([COMPUTERS_FEATURE])
      expect(await computers.see(ANA)).toBe('off')
      expect(await ask()).toEqual({ notAsked: 'off' })
      expect(asked).toHaveLength(before)
    })
    it('a platform that is away holds up one turn, and the others go on with what was known', async () => {
      answers = [() => new Response(null, { status: 500 })]
      expect(await computers.see(ANA, { isQuick: true })).toBe('unreachable')
      expect(await computers.see(ANA, { isQuick: true })).toBe('unreachable')
      expect(asked).toHaveLength(1)
      clock += COMPUTERS_UNREACHABLE_MS
      answers = [() => Response.json({ computers: [LAPTOP], reach: 'write' })]
      expect(await computers.see(ANA, { isQuick: true })).toHaveLength(1)
    })
  })

  describe('a call', () => {
    it('gives what came in parts, also when a line is cut in the middle of a letter', async () => {
      const [half, rest] = [JSON.stringify(part('größe')).slice(0, 20), `${JSON.stringify(part('größe')).slice(20)}\n`]
      answers = [streams([WAIT, half, 5, rest, part(';1'), READ])]
      expect(await ask()).toEqual({ said: (READ as { said: unknown }).said, content: Buffer.from('größe;1') } as never)
      expect(asked[0]!.path).toBe('/internal/v1/runner/computers/call')
      expect(asked[0]!.body).not.toHaveProperty('content')
    })
    it('sends what is written as base64', async () => {
      answers = [streams([{ line: 'said', said: { did: 'write', path: '/secret/a', bytes: 2, version: 'b'.repeat(64), isNew: true } }])]
      const came = await ask(undefined, { ...CALL, what: { do: 'write', path: '/secret/a', expects: null, bytes: 2, sha256: 'b'.repeat(64) }, content: Buffer.from([0, 255]) })
      expect(came).toMatchObject({ said: { did: 'write' }, content: null })
      expect(asked[0]!.body.content).toBe('AP8=')
    })
    it('says that somebody at the computer is asked, and that they answered', async () => {
      answers = [streams([WAIT, { line: 'wait', asks: true }, WAIT, { line: 'no', no: { why: 'refused' } }])]
      expect(await ask()).toEqual({ no: { why: 'refused' } })
      expect(waited).toEqual([false, true, false])
    })
    it('a computer that is not there is said at once', async () => {
      answers = [streams([{ line: 'not_asked', why: 'away' }])]
      expect(await ask()).toEqual({ notAsked: 'away' })
      expect(asked).toHaveLength(1)
    })
    it('the line breaks in the middle: the same call once more, until its answer comes', async () => {
      answers = [streams([WAIT, part('half')], 'break'), () => new Response(null, { status: 502 }), streams([{ line: 'not_asked', why: 'lost' }]), streams([{ line: 'not_asked', why: 'away' }]), streams([part('whole'), READ])]
      expect(await ask()).toMatchObject({ content: Buffer.from('whole') })
      expect(asked).toHaveLength(5)
      expect(new Set(asked.map(({ body }) => body.id)).size).toBe(1)
    })
    it('a computer that does not come back: the chat hears that nobody knows', async () => {
      make({ lostMs: 0 })
      answers = [streams([WAIT, { line: 'not_asked', why: 'lost' }]), streams([{ line: 'not_asked', why: 'away' }])]
      expect(await ask()).toEqual({ notAsked: 'lost' })
    })
    it('a platform that is not there: nothing was asked', async () => {
      answers = [() => new Response(null, { status: 503 })]
      expect(await ask()).toEqual({ notAsked: 'unreachable' })
      expect(asked).toHaveLength(5)
    })
    it('nothing is heard any more: the line counts as broken', async () => {
      make({ silenceMs: 40, againMs: [5] })
      let gone = 0
      const both = Promise.withResolvers<void>()
      answers = [streams([WAIT], 'silent', () => { if (++gone === 2) both.resolve() })]
      expect(await ask()).toEqual({ notAsked: 'lost' })
      expect(asked).toHaveLength(2)
      // the platform hears of it, so that it can stop the call
      await both.promise
    })
    it('a Stop ends the line, so that the platform stops the call at the computer', async () => {
      const gone = Promise.withResolvers<void>()
      answers = [streams([WAIT], 'silent', () => gone.resolve())]
      const stop = new AbortController()
      const came = ask(stop.signal)
      while (asked.length === 0) await Bun.sleep(1)
      stop.abort()
      expect(await came).toEqual({ notAsked: 'stopped' })
      await gone.promise
    })
    it('an answer that this runner does not know, and one that is refused, are not asked again and again', async () => {
      answers = [streams(['{"line":"dance"}\n'])]
      expect(await ask()).toEqual({ notAsked: 'failed' })
      answers = [() => new Response(null, { status: 400 })]
      expect(await ask()).toEqual({ notAsked: 'failed' })
      expect(asked).toHaveLength(2)
    })
  })
})
