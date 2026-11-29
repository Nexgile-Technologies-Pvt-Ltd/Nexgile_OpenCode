/**
 * RUN-01 step 1 ("Internal API"): the one events outbox, against the fake platform's `events` route
 * over real HTTP. Order across a restart, at most 100 per call, at most 1,000 waiting.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { appendFileSync, mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureEventsOutbox, enqueueRunnerEvents, EVENTS_BATCH_MAX, flushRunnerEvents, OUTBOX_FILE, OUTBOX_MAX_ENTRIES, readOutbox, type RunnerEventEntry } from '../events-outbox.ts'
import { setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'

const SESSION_TOKEN = 'nrs_test-session-token-value-0123456789'
let platform: FakePlatform
let lines: string[] = []
let restoreLog: () => void
let dir: string
/** Every batch the fake received, and the Authorization header each one carried. */
let batches: Array<{ ids: string[]; auth: string | null }> = []
let answer: (ids: string[]) => Response = ids => Response.json({ accepted: ids.length, rejected: [] })

beforeAll(async () => {
  platform = await startFakePlatform()
  platform.route('POST', '/internal/v1/runner/events', async req => {
    const body = await req.json() as { events: RunnerEventEntry[] }
    const ids = body.events.map(e => e.id)
    batches.push({ ids, auth: req.headers.get('authorization') })
    return answer(ids)
  })
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterAll(async () => { restoreLog(); await platform.stop() })
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'outbox-'))
  configureEventsOutbox(dir)
  batches = []
  lines = []
  answer = ids => Response.json({ accepted: ids.length, rejected: [] })
})

const api = (retries = 0) => createPlatformApi({ baseUrl: platform.url, retries, sleep: async () => {} })
const ev = (n: number, prefix = 'e'): RunnerEventEntry[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${String(i).padStart(4, '0')}`, type: 'session.status', at: new Date(0).toISOString(), status: 'idle' }))

describe('events outbox', () => {
  it('posts the entries in order, at most 100 per call, with the session token, then is empty', async () => {
    enqueueRunnerEvents(ev(120))
    enqueueRunnerEvents(ev(130, 'f'))
    const result = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(result).toEqual({ sent: 250, rejected: [], remaining: 0 })
    expect(batches.map(b => b.ids.length)).toEqual([100, 100, 50])
    expect(batches.flatMap(b => b.ids)).toEqual([...ev(120), ...ev(130, 'f')].map(e => e.id))
    expect(batches.every(b => b.auth === `Bearer ${SESSION_TOKEN}`)).toBe(true)
    expect(Math.max(...batches.map(b => b.ids.length))).toBeLessThanOrEqual(EVENTS_BATCH_MAX)
    expect(readOutbox()).toEqual([])
    expect(lines.join('\n')).not.toContain(SESSION_TOKEN)
  })

  it('keeps the entries in order across a restart (a new process reads the same file)', async () => {
    enqueueRunnerEvents(ev(3))
    configureEventsOutbox(dir) // what a restarted runner does
    enqueueRunnerEvents(ev(2, 'after'))
    expect(readOutbox().map(e => e.id)).toEqual(['e-0000', 'e-0001', 'e-0002', 'after-0000', 'after-0001'])
    await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(batches[0]!.ids).toEqual(['e-0000', 'e-0001', 'e-0002', 'after-0000', 'after-0001'])
  })

  it('keeps at most 1,000 entries, dropping the oldest and counting them in the log', () => {
    enqueueRunnerEvents(ev(OUTBOX_MAX_ENTRIES))
    expect(lines.filter(l => l.includes('runner.events_outbox'))).toHaveLength(0)
    enqueueRunnerEvents(ev(5, 'new'))
    const kept = readOutbox()
    expect(kept).toHaveLength(OUTBOX_MAX_ENTRIES)
    expect(kept[0]!.id).toBe('e-0005')
    expect(kept.at(-1)!.id).toBe('new-0004')
    const full = lines.find(l => l.includes('runner.events_outbox'))!
    expect(full).toContain('"result":"full"')
    expect(full).toContain('"dropped":5')
  })

  it('leaves the entries for the next flush when a call fails', async () => {
    enqueueRunnerEvents(ev(150))
    let calls = 0
    answer = ids => (++calls === 2 ? new Response('down', { status: 503 }) : Response.json({ accepted: ids.length, rejected: [] }))
    const first = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(first.sent).toBe(100)
    expect(first.remaining).toBe(50)
    expect(first.error).toContain('503')
    expect(readOutbox()[0]!.id).toBe('e-0100')
    const second = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(second).toEqual({ sent: 50, rejected: [], remaining: 0 })
  })

  it('reports and removes the entries the platform rejects', async () => {
    enqueueRunnerEvents(ev(3))
    answer = () => Response.json({ accepted: 2, rejected: [{ id: 'e-0001', reason: 'unknown_type' }] })
    const result = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(result).toEqual({ sent: 2, rejected: [{ id: 'e-0001', reason: 'unknown_type' }], remaining: 0 })
    expect(lines.some(l => l.includes('"result":"rejected"') && l.includes('e-0001'))).toBe(true)
  })

  it('keeps events added while a call is in flight, after the waiting ones', async () => {
    enqueueRunnerEvents(ev(2))
    answer = ids => {
      if (ids[0] === 'e-0000') enqueueRunnerEvents(ev(1, 'late'))
      return Response.json({ accepted: ids.length, rejected: [] })
    }
    await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(batches.map(b => b.ids)).toEqual([['e-0000', 'e-0001'], ['late-0000']])
  })

  it('skips a torn last line after a crash and writes the file with mode 0600', () => {
    enqueueRunnerEvents(ev(2))
    appendFileSync(join(dir, OUTBOX_FILE), '{"id":"torn","ty')
    expect(readOutbox().map(e => e.id)).toEqual(['e-0000', 'e-0001'])
    expect(statSync(join(dir, OUTBOX_FILE)).mode & 0o777).toBe(0o600)
  })

  it('does nothing for an empty list or an empty outbox', async () => {
    enqueueRunnerEvents([])
    expect(readOutbox()).toEqual([])
    expect(await flushRunnerEvents(api(), SESSION_TOKEN)).toEqual({ sent: 0, rejected: [], remaining: 0 })
    expect(batches).toEqual([])
  })
})
