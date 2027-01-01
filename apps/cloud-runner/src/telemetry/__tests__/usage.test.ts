/**
 * RUN-12 step 9: the usage events, their ids, the marks file and its crash points, the turn metrics, and PLT-15's
 * schemas for every event (contract).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUNNER_EVENT_TYPES, RunnerEvent, runnerEventRejection } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { MetricsRegistry } from '../metrics.ts'
import { MARKS_FILE, sideSessionId, TEST_KILL_POINTS, USAGE_EVENT_NAMESPACE, UsageMeter, uuidV5, type TurnUsageInput, type UsageMeterOptions } from '../usage.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(options: Partial<UsageMeterOptions> = {}) {
  const configDir = mkdtempSync(join(tmpdir(), 'usage-test-'))
  dirs.push(configDir)
  const queued: RunnerEventEntry[] = []
  const logs: Array<[string, Record<string, unknown>, string | undefined]> = []
  let now = Date.parse('2026-11-30T10:00:00.000Z')
  const registry = new MetricsRegistry()
  const make = (more: Partial<UsageMeterOptions> = {}) => new UsageMeter({
    configDir,
    enqueue: events => { queued.push(...events) },
    now: () => now,
    log: (event, fields, level) => { logs.push([event, fields, level]) },
    registry,
    backendOf: () => 'pi',
    ...options,
    ...more,
  })
  const meter = make()
  meter.start()
  return { configDir, queued, logs, meter, make, registry, advance: (ms: number) => { now += ms } }
}

const turn = (sessionId: string, billed: { input: number; output?: number; cacheRead?: number; cacheWrite?: number }, outputTokens: number, costUsd: number, model = 'deepseek-chat'): TurnUsageInput => ({
  sessionId,
  model,
  usage: { inputTokens: 999_999, outputTokens: 1, billedTokens: { input: billed.input, output: billed.output ?? outputTokens, cacheRead: billed.cacheRead ?? 0, cacheWrite: billed.cacheWrite ?? 0 } },
  outputTokens,
  costUsd,
  totals: { outputTokens, costUsd },
})

describe('uuidV5', () => {
  it('matches RFC 4122\'s version 5 (the DNS namespace example)', () => {
    expect(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2')
    expect(uuidV5('x', USAGE_EVENT_NAMESPACE)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('usage.ai_tokens', () => {
  it('one event per turn with its billed input and cache tokens and the session\'s output and cost growth, valid for PLT-15', () => {
    const { meter, queued } = setup()
    meter.noteSender('s1', '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e')
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onTurnUsage(turn('s1', { input: 1200, cacheRead: 300, cacheWrite: 50 }, 80, 0.0021))()
    const [event] = queued
    expect(event).toMatchObject({ type: 'usage.ai_tokens', sessionId: 's1', userId: '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e', data: { model: 'deepseek-chat', connectionKind: 'byok', inputTokens: 1200, outputTokens: 80, cacheReadTokens: 300, cacheCreationTokens: 50, costUsd: 0.0021 } })
    expect(RunnerEvent.parse(event)).toBeTruthy()
    expect(RUNNER_EVENT_TYPES['usage.ai_tokens'].parse(event!.data)).toBeTruthy()
    expect(runnerEventRejection(event)).toBeNull()
  })

  it('a request beside the turns (a title, call_llm) is an event of its own model, and no turn changes', () => {
    const { meter, queued, make } = setup()
    meter.noteSender('s1', '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e')
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    const title = { sessionId: 's1', model: 'small-model', connectionKind: 'platform' as const, tokens: { input: 210, output: 900, cacheRead: 64, cacheWrite: 0 }, costUsd: 0.004 }
    meter.onSideUsage(title)
    // the same amounts again are another request: another id
    meter.onSideUsage(title)
    meter.onSideUsage({ ...title, sessionId: undefined, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })
    expect(queued).toHaveLength(2)
    expect(queued[0]).toMatchObject({ type: 'usage.ai_tokens', sessionId: 's1', userId: '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e', data: { model: 'small-model', connectionKind: 'platform', inputTokens: 210, outputTokens: 900, cacheReadTokens: 64, cacheCreationTokens: 0, costUsd: 0.004 } })
    expect(runnerEventRejection(queued[0]!)).toBeNull()
    expect(queued[1]!.id).not.toBe(queued[0]!.id)
    // after a restart the sums go on, so no id comes twice
    const again = make()
    again.start()
    again.onSideUsage(title)
    expect(new Set(queued.map(e => e.id)).size).toBe(3)
    meter.onTurnUsage(turn('s1', { input: 1000 }, 50, 0.001))()
    expect(queued[3]!.data).toMatchObject({ model: 'deepseek-chat', inputTokens: 1000, outputTokens: 50, costUsd: 0.001 })
  })

  it('the session of a temporary agent is found by its id', () => {
    const sessions = ['261225-early-pond', '261224-calm-lake']
    expect(['title-261224-calm-lake', '261225-early-pond', 'auto-mode-261225-early-pond-m3x', 'hook-profile-m3x', undefined].map(id => sideSessionId(id, sessions))).toEqual(['261224-calm-lake', '261225-early-pond', '261225-early-pond', undefined, undefined])
  })

  it('without billedTokens uses the agent\'s own counts; rounds fractions; clamps negatives and logs them', () => {
    const { meter, queued, logs } = setup()
    meter.onTurnUsage({ sessionId: 's1', model: 'm', usage: { inputTokens: 10.6, outputTokens: 3, cacheReadTokens: 2.4, cacheCreationTokens: 0 }, outputTokens: 3.5, costUsd: 0.5, totals: { outputTokens: 3.5, costUsd: 0.5 } })()
    expect(queued[0]!.data).toMatchObject({ inputTokens: 11, outputTokens: 4, cacheReadTokens: 2, cacheCreationTokens: 0, costUsd: 0.5 })
    meter.onTurnUsage({ sessionId: 's1', model: 'm', usage: { inputTokens: 5, outputTokens: 0 }, outputTokens: -7, costUsd: -1, totals: { outputTokens: 0, costUsd: 0 } })()
    expect(queued[1]!.data).toMatchObject({ inputTokens: 5, outputTokens: 0, costUsd: 0 })
    expect(logs.find(([e, f]) => e === 'usage.event' && f.result === 'clamped')![1].fields).toEqual(['output', 'costUsd'])
    for (const e of queued) expect(runnerEventRejection(e)).toBeNull()
  })

  it('a turn with no tokens sends nothing; its cost goes with the next turn that has tokens', () => {
    const { meter, queued } = setup()
    meter.onTurnUsage(turn('s1', { input: 0 }, 0, 0.01))()
    expect(queued.filter(e => e.type === 'usage.ai_tokens')).toHaveLength(0)
    meter.onTurnUsage(turn('s1', { input: 10 }, 2, 0.02))()
    expect((queued[0]!.data as { costUsd: number }).costUsd).toBeCloseTo(0.03, 12)
    meter.onTurnUsage(turn('s1', { input: 10 }, 2, 0.02))()
    expect((queued[1]!.data as { costUsd: number }).costUsd).toBeCloseTo(0.02, 12)
  })

  it('ids: the same sums give the same id, other sessions and later turns another; two sessions interleaved keep their own sums', () => {
    const { meter, queued, configDir } = setup()
    meter.onTurnUsage(turn('a', { input: 100 }, 10, 0.1))()
    meter.onTurnUsage(turn('b', { input: 100 }, 10, 0.1))()
    meter.onTurnUsage(turn('a', { input: 50 }, 5, 0.05))()
    const ids = queued.map(e => e.id)
    expect(new Set(ids).size).toBe(3)
    expect(meter.mark('a')).toMatchObject({ input: 150, output: 15, cacheRead: 0, cacheCreation: 0 })
    expect(meter.mark('b')).toMatchObject({ input: 100, output: 10 })
    const epoch = JSON.parse(readFileSync(join(configDir, MARKS_FILE), 'utf8')).epoch as string
    expect(ids[0]).toBe(uuidV5(`${epoch}:a:100:10:0:0`, USAGE_EVENT_NAMESPACE))
    expect(ids[2]).toBe(uuidV5(`${epoch}:a:150:15:0:0`, USAGE_EVENT_NAMESPACE))
  })

  it('ACC-5: a turn on Nexgile\'s own model is platform usage, every other turn byok; an unknown session is byok', () => {
    const kinds = new Map<string, 'byok' | 'platform'>([['hosted', 'platform'], ['shared', 'byok']])
    const { make, queued } = setup()
    const meter = make({ connectionKindOf: sessionId => kinds.get(sessionId) ?? 'byok' })
    meter.start()
    meter.onTurnUsage(turn('hosted', { input: 100 }, 10, 0.1, 'claude-opus-5-5'))()
    meter.onTurnUsage(turn('shared', { input: 100 }, 10, 0.1))()
    meter.onTurnUsage(turn('gone', { input: 100 }, 10, 0.1))()
    const byKind = queued.filter(e => e.type === 'usage.ai_tokens').map(e => [e.sessionId, (e.data as { connectionKind: string; model: string }).connectionKind, (e.data as { model: string }).model])
    expect(byKind).toEqual([
      ['hosted', 'platform', 'claude-opus-5-5'],
      ['shared', 'byok', 'deepseek-chat'],
      ['gone', 'byok', 'deepseek-chat'],
    ])
    for (const e of queued) expect(runnerEventRejection(e)).toBeNull()
  })

  it('a platform caller\'s or an automation\'s turn has no userId; a refused message puts the previous sender back', () => {
    const { meter, queued } = setup()
    meter.noteSender('s1', null)
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onTurnUsage(turn('s1', { input: 1 }, 1, 0))()
    expect(queued[0]!.userId).toBeUndefined()
    meter.onSessionEvent({ type: 'complete', sessionId: 's1' })
    meter.noteSender('s2', 'editor-sub')
    const restore = meter.noteSender('s2', 'viewer-sub')
    restore()
    meter.onSessionEvent({ type: 'user_message', sessionId: 's2', status: 'accepted' })
    meter.onTurnUsage(turn('s2', { input: 1 }, 1, 0))()
    expect(queued.find(e => e.sessionId === 's2' && e.type === 'usage.ai_tokens')!.userId).toBe('editor-sub')
  })
})

describe('a message that did not come over sessions:sendMessage', () => {
  it('is its author\'s turn: a message written in a thread of a project', () => {
    const { meter, queued } = setup()
    meter.onSessionEvent({ type: 'user_message', sessionId: 'thread', status: 'accepted', message: { author: { id: 'erin-sub' } } })
    meter.onTurnUsage(turn('thread', { input: 10 }, 2, 0.01))()
    meter.onSessionEvent({ type: 'complete', sessionId: 'thread' })
    expect(queued.map(e => [e.type, e.userId])).toEqual([['usage.ai_tokens', 'erin-sub'], ['session.turn_finished', 'erin-sub']])
  })

  it('is its author\'s turn also after somebody else wrote in the chat', () => {
    const { meter, queued } = setup()
    meter.noteSender('thread', 'eva-sub')
    meter.onSessionEvent({ type: 'user_message', sessionId: 'thread', status: 'accepted', message: { author: { id: 'erin-sub' } } })
    meter.onTurnUsage(turn('thread', { input: 10 }, 2, 0.01))()
    expect(queued[0]!.userId).toBe('erin-sub')
  })

  it('has nobody\'s name when a coordinator or an automation wrote it', () => {
    const { meter, queued } = setup()
    meter.onSessionEvent({ type: 'user_message', sessionId: 'thread', status: 'accepted', message: {} })
    meter.onTurnUsage(turn('thread', { input: 10 }, 2, 0.01))()
    expect(queued[0]!.userId).toBeUndefined()
  })
})

describe('the marks file', () => {
  // /dev/full answers each write as a disk without room does, which only Linux has; the workspaces run there
  it.skipIf(process.platform !== 'linux')('a full disk ends no turn in the middle: the turn is reported, and its marks go to the file when there is room', () => {
    const { configDir, meter, make, queued, logs } = setup()
    const noRoom = () => symlinkSync('/dev/full', join(configDir, `${MARKS_FILE}.tmp`))
    const reported = () => queued.map(e => e.type)
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onTurnUsage(turn('s1', { input: 100 }, 10, 0.001))()
    queued.length = 0
    // the first write of each step finds no room, the second one does
    noRoom()
    meter.onTurnUsage(turn('s1', { input: 200 }, 30, 0.003))()
    expect(reported()).toEqual(['usage.ai_tokens'])
    noRoom()
    meter.onSessionEvent({ type: 'complete', sessionId: 's1' })
    expect(reported()).toEqual(['usage.ai_tokens', 'session.turn_finished'])
    expect(logs.filter(([, fields]) => fields.result === 'unwritten').length).toBeGreaterThan(0)

    // a disk that is full to the end: still no error, and with room again the next runner knows all of it
    const write = make({ enqueue: () => { noRoom() } })
    write.start()
    noRoom()
    write.onSideUsage({ sessionId: 's1', model: 'small', connectionKind: 'byok', tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.0001 })
    const stale = make()
    stale.start()
    expect(stale.mark('side:')).toBeUndefined()
    write.writeAgain()
    const next = make()
    next.start()
    expect(next.mark('side:')).toEqual(write.mark('side:'))
    expect(next.mark('s1')).toMatchObject({ turns: 1, input: 300, output: 40 })
    expect(existsSync(join(configDir, `${MARKS_FILE}.tmp`))).toBe(false)
  })

  it('is written atomically with mode 0600 and holds no pending event once the event is queued', () => {
    const { meter, configDir } = setup()
    meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
    const file = join(configDir, MARKS_FILE)
    // Windows has no POSIX file modes
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    const marks = JSON.parse(readFileSync(file, 'utf8'))
    expect(marks).toMatchObject({ version: 1, pending: [], sessions: { s1: { input: 5, output: 1 } } })
    expect(existsSync(`${file}.tmp`)).toBe(false)
  })

  it('a crash after the marks were written: the next start queues the pending event again, with its id', () => {
    const ctx = setup({ enqueue: () => { throw new Error('killed before the outbox') } })
    expect(() => ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()).toThrow('killed')
    const pending = JSON.parse(readFileSync(join(ctx.configDir, MARKS_FILE), 'utf8')).pending as RunnerEventEntry[]
    expect(pending).toHaveLength(1)
    const queued: RunnerEventEntry[] = []
    const next = ctx.make({ enqueue: e => { queued.push(...e) } })
    expect(next.start()).toEqual({ resent: 1 })
    expect(queued.map(e => e.id)).toEqual([pending[0]!.id])
    expect(JSON.parse(readFileSync(join(ctx.configDir, MARKS_FILE), 'utf8')).pending).toEqual([])
    // The next turn continues the sums, so its id is new
    next.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
    expect(queued[1]!.id).not.toBe(queued[0]!.id)
  })

  it('a pending event the outbox already holds (a crash after the queue, before the clear) is not queued again', () => {
    const ctx = setup()
    ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
    const file = join(ctx.configDir, MARKS_FILE)
    const marks = JSON.parse(readFileSync(file, 'utf8'))
    marks.pending = [ctx.queued[0]]
    writeFileSync(file, JSON.stringify(marks))
    const queued: RunnerEventEntry[] = []
    const next = ctx.make({ enqueue: e => { queued.push(...e) }, outboxIds: () => new Set([ctx.queued[0]!.id]) })
    expect(next.start()).toEqual({ resent: 0 })
    expect(queued).toEqual([])
  })

  it('a torn file is kept aside, and the new file\'s epoch makes new ids for the same sums', () => {
    const ctx = setup()
    ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
    const first = ctx.queued[0]!.id
    const file = join(ctx.configDir, MARKS_FILE)
    writeFileSync(file, readFileSync(file, 'utf8').slice(0, 20))
    const queued: RunnerEventEntry[] = []
    const next = ctx.make({ enqueue: e => { queued.push(...e) } })
    next.start()
    expect(existsSync(`${file}.corrupt`)).toBe(true)
    expect(ctx.logs.some(([e, f, level]) => e === 'usage.marks' && f.result === 'unreadable' && level === 'error')).toBe(true)
    next.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
    expect(queued[0]!.id).not.toBe(first)
  })

  describe('a stop between the end of a turn and its count (#1518)', () => {
    const stopped = () => {
      const ctx = setup({ connectionKindOf: () => 'platform' })
      const file = join(ctx.configDir, MARKS_FILE)
      ctx.meter.noteSender('s1', '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e')
      ctx.meter.onTurnUsage(turn('s1', { input: 7 }, 2, 0.5))()
      const reported = { ...turn('s1', { input: 5 }, 3, 0.25), totals: { outputTokens: 5, costUsd: 0.75 } }
      ctx.meter.onTurnUsage({ ...reported, usage: { ...reported.usage, words: 'what the engine said' } as never })
      ctx.advance(60_000)
      return { ...ctx, file, next: ctx.make({ connectionKindOf: () => 'byok' }) }
    }

    it('it is counted once at the next start when the session was saved with it, with the person, the time and the kind of then', () => {
      const { queued, file, next, make } = stopped()
      expect(queued).toHaveLength(1)
      expect(readFileSync(file, 'utf8')).not.toContain('what the engine said')
      expect(next.start()).toEqual({ resent: 0 })
      expect(queued).toHaveLength(1)
      expect(next.settle(() => ({ outputTokens: 5, costUsd: 0.75 }))).toEqual({ counted: 1, leftOut: 0 })
      expect(queued).toHaveLength(2)
      expect(queued[1]).toMatchObject({ type: 'usage.ai_tokens', at: '2026-11-30T10:00:00.000Z', userId: '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e', data: { connectionKind: 'platform', inputTokens: 5, outputTokens: 3, costUsd: 0.25 } })
      expect(queued[1]!.id).not.toBe(queued[0]!.id)
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ open: [], pending: [], sessions: { s1: { input: 12, output: 5, costUsd: 0.75 } } })
      expect(next.settle(() => undefined)).toEqual({ counted: 0, leftOut: 0 })
      const third = make()
      third.start()
      expect(third.settle(() => undefined)).toEqual({ counted: 0, leftOut: 0 })
      expect(queued).toHaveLength(2)
    })

    it('it is left out when the session was saved without it, by its words or by its cost, and the next turn is counted as it is', () => {
      for (const saved of [{ outputTokens: 2, costUsd: 0.5 }, { outputTokens: 5, costUsd: 0.5 }]) {
        const { queued, file, next } = stopped()
        next.start()
        expect(next.settle(() => saved)).toEqual({ counted: 0, leftOut: 1 })
        expect(queued).toHaveLength(1)
        expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ open: [], pending: [], sessions: { s1: { input: 7, output: 2 } } })
        next.onTurnUsage(turn('s1', { input: 9 }, 4, 0.1))()
        expect(queued[1]).toMatchObject({ data: { inputTokens: 9, outputTokens: 4, costUsd: 0.1 } })
      }
    })

    it('it is counted when its session is gone, and a turn that ends before the sessions are read waits for nobody', () => {
      const { queued, file, next } = stopped()
      next.start()
      const count = next.onTurnUsage(turn('s2', { input: 1 }, 1, 0))
      expect(next.settle(() => undefined)).toEqual({ counted: 1, leftOut: 0 })
      expect(JSON.parse(readFileSync(file, 'utf8')).open).toHaveLength(1)
      count()
      expect(queued.map(e => e.sessionId)).toEqual(['s1', 's1', 's2'])
      expect(JSON.parse(readFileSync(file, 'utf8')).open).toEqual([])
    })

    it('a marks file from before, and entries that say nothing, stop nothing', () => {
      const { file, next, queued } = stopped()
      const { open, ...before } = JSON.parse(readFileSync(file, 'utf8'))
      for (const marks of [before, { ...before, open: 'x' }, { ...before, open: [null, { id: 'a' }, { id: 'b', turn: {} }, { ...open[0], turn: { ...open[0].turn, totals: undefined } }] }]) {
        writeFileSync(file, JSON.stringify(marks))
        next.start()
        expect(next.settle(() => undefined)).toEqual({ counted: 0, leftOut: 0 })
      }
      expect(queued).toHaveLength(1)
    })
  })

  it('test kill points: after the marks, after the queue, after the send', () => {
    for (const point of ['marks_written', 'queued'] as const) {
      const kills: string[] = []
      const enqueued: string[] = []
      const ctx = setup({ killAt: point, kill: () => { kills.push(point); throw new Error('SIGKILL') }, enqueue: e => { enqueued.push(...e.map(x => x.id)) } })
      expect(() => ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()).toThrow('SIGKILL')
      expect(kills).toEqual([point])
      expect(enqueued.length).toBe(point === 'marks_written' ? 0 : 1)
      expect(JSON.parse(readFileSync(join(ctx.configDir, MARKS_FILE), 'utf8')).pending).toHaveLength(1)
    }
    for (const point of ['noted', 'session_saved'] as const) {
      const ctx = setup({ killAt: point, kill: () => { throw new Error('SIGKILL') } })
      let count = () => {}
      const note = () => { count = ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0)) }
      if (point === 'noted') expect(note).toThrow('SIGKILL')
      else {
        note()
        expect(count).toThrow('SIGKILL')
      }
      expect(JSON.parse(readFileSync(join(ctx.configDir, MARKS_FILE), 'utf8'))).toMatchObject({ sessions: {}, pending: [], open: [{ turn: { sessionId: 's1' } }] })
    }
    const kills: string[] = []
    const ctx = setup({ killAt: 'sent', kill: () => { kills.push('sent') } })
    ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
    ctx.meter.sentIds(['other'])
    expect(kills).toEqual([])
    ctx.meter.sentIds([ctx.queued[0]!.id])
    expect(kills).toEqual(['sent'])
  })

  it('test kill points are those of a turn: a chat title that is billed meanwhile stops nothing', () => {
    for (const point of TEST_KILL_POINTS) {
      const kills: string[] = []
      const ctx = setup({ killAt: point, kill: () => { kills.push(point) } })
      ctx.meter.onSideUsage({ sessionId: 's1', model: 'small', connectionKind: 'byok', tokens: { input: 17, output: 3, cacheRead: 0, cacheWrite: 0 }, costUsd: 0 })
      ctx.meter.sentIds(ctx.queued.map(e => e.id))
      expect(ctx.queued).toHaveLength(1)
      expect(kills).toEqual([])
      ctx.meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0))()
      ctx.meter.sentIds(ctx.queued.map(e => e.id))
      expect(kills).toEqual([point])
    }
  })
})

describe('turns', () => {
  it('says what the chat of a person is called, and nothing of a turn that nobody started or a chat without a name', () => {
    const { meter, queued } = setup({ titleOf: id => ({ s1: ' Compare\nthe contracts ', s2: undefined, s3: 'Every night' })[id] })
    for (const id of ['s1', 's2', 's3']) {
      if (id !== 's3') meter.noteSender(id, 'erin-sub')
      meter.onSessionEvent({ type: 'user_message', sessionId: id, status: 'processing' })
      meter.onSessionEvent({ type: 'complete', sessionId: id })
    }
    expect(queued.map(({ sessionId, title }) => [sessionId, title])).toEqual([['s1', 'Compare the contracts'], ['s2', undefined], ['s3', undefined]])
    for (const event of queued) expect(runnerEventRejection(event)).toBeNull()
  })

  it('says which thread and which project each cost and each turn belongs to; what is no name of a project, or cannot be read, is left out', () => {
    const places: Record<string, { threadId?: string; projectSlug?: string }> = { s1: { threadId: 'thr-1', projectSlug: 'shop' }, s2: { projectSlug: 'Not a slug' } }
    const { meter, queued } = setup({ placeOf: (id) => {
      if (id === 's4') throw new Error('gone')
      return places[id]
    } })
    for (const id of ['s1', 's2', 's3', 's4']) {
      meter.onSessionEvent({ type: 'user_message', sessionId: id, status: 'processing' })
      meter.onTurnUsage(turn(id, { input: 5 }, 1, 0.5))()
      meter.onSideUsage({ sessionId: id, model: 'small', connectionKind: 'byok', tokens: { input: 17, output: 3, cacheRead: 0, cacheWrite: 0 }, costUsd: 0 })
      meter.onSessionEvent({ type: 'complete', sessionId: id })
    }
    meter.onSideUsage({ model: 'small', connectionKind: 'byok', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0 })
    for (const id of ['s1', 's2', 's3', 's4']) {
      const of = queued.filter(e => e.sessionId === id)
      expect([id, of.map(e => e.type)]).toEqual([id, ['usage.ai_tokens', 'usage.ai_tokens', 'session.turn_finished']])
      for (const event of of) expect([id, event.threadId, event.projectSlug]).toEqual([id, id === 's1' ? 'thr-1' : undefined, id === 's1' ? 'shop' : undefined])
    }
    expect(queued).toHaveLength(13)
    for (const event of queued) expect(runnerEventRejection(event)).toBeNull()
  })

  it('session.turn_finished with tool calls (top level only), duration and model; turn metrics by backend and outcome', () => {
    const { meter, queued, registry, advance } = setup()
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    expect(registry.value('runner_sessions_processing')).toBe(1)
    meter.onSessionEvent({ type: 'tool_start', sessionId: 's1' })
    meter.onSessionEvent({ type: 'tool_start', sessionId: 's1', parentToolUseId: 'sub' } as never)
    meter.onSessionEvent({ type: 'tool_start', sessionId: 's1' })
    meter.onTurnUsage(turn('s1', { input: 5 }, 1, 0, 'deepseek-chat'))()
    advance(2_500)
    meter.onSessionEvent({ type: 'complete', sessionId: 's1' })
    const finished = queued.find(e => e.type === 'session.turn_finished')!
    expect(finished).toMatchObject({ sessionId: 's1', data: { model: 'deepseek-chat', toolCalls: 2, durationMs: 2500 } })
    expect(RUNNER_EVENT_TYPES['session.turn_finished'].parse(finished.data)).toBeTruthy()
    expect(runnerEventRejection(finished)).toBeNull()
    expect(registry.value('runner_turns_total', { backend: 'pi', outcome: 'ok' })).toBe(1)
    expect(registry.value('runner_turn_seconds', { backend: 'pi' })).toBe(1)
    expect(registry.value('runner_sessions_processing')).toBe(0)
  })

  it('an error during the turn makes its outcome error; interrupted is its own outcome; ids count the turns', () => {
    const { meter, queued, registry } = setup()
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onSessionEvent({ type: 'typed_error', sessionId: 's1' })
    meter.onSessionEvent({ type: 'complete', sessionId: 's1' })
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onSessionEvent({ type: 'interrupted', sessionId: 's1' })
    expect(registry.value('runner_turns_total', { backend: 'pi', outcome: 'error' })).toBe(1)
    expect(registry.value('runner_turns_total', { backend: 'pi', outcome: 'interrupted' })).toBe(1)
    const ids = queued.filter(e => e.type === 'session.turn_finished').map(e => e.id)
    expect(new Set(ids).size).toBe(2)
    expect(meter.mark('s1')!.turns).toBe(2)
  })

  it('a queued message does not start a second turn; a complete without a start still counts, without a duration', () => {
    const { meter, queued } = setup()
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'queued' })
    meter.onSessionEvent({ type: 'user_message', sessionId: 's1', status: 'processing' })
    meter.onSessionEvent({ type: 'complete', sessionId: 's1' })
    meter.onSessionEvent({ type: 'complete', sessionId: 's2' })
    const finished = queued.filter(e => e.type === 'session.turn_finished')
    expect(finished).toHaveLength(2)
    expect(finished[1]!.data).toEqual({})
  })
})
