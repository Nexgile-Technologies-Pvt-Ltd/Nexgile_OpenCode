/**
 * RUN-01 step 1 ("Internal API"): the one events outbox, against the fake platform's `events` route
 * over real HTTP. Order across a restart, at most 100 per call, at most 1,000 waiting.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUNNER_MAX_BODY_BYTES, runnerEventRejection } from '@nexgile/platform-client/internal'
import { configureEventsOutbox, enqueueRunnerEvents, EVENTS_BATCH_MAX, EVENTS_BATCH_MAX_BYTES, flushRunnerEvents, halvedBudget, nextBatch, onOutboxDrop, onOutboxSent, OUTBOX_FILE, OUTBOX_MAX_ENTRIES, readOutbox, USAGE_EVENT_MAX_AGE_MS, writeOutboxAgain, type RunnerEventEntry } from '../events-outbox.ts'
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

/** The events route every test starts from: it records each batch and answers with `answer`. */
function plainRoute() {
  platform.route('POST', '/internal/v1/runner/events', async req => {
    const body = await req.json() as { events: RunnerEventEntry[] }
    const ids = body.events.map(e => e.id)
    batches.push({ ids, auth: req.headers.get('authorization') })
    return answer(ids)
  })
}

beforeAll(async () => {
  platform = await startFakePlatform()
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterAll(async () => { restoreLog(); await platform.stop() })
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'outbox-'))
  configureEventsOutbox(dir)
  batches = []
  lines = []
  answer = ids => Response.json({ accepted: ids.length, rejected: [] })
  // The size-limit tests put routes of their own in its place, and `--randomize` can run them first (DSK-13)
  plainRoute()
})

const api = (retries = 0) => createPlatformApi({ baseUrl: platform.url, retries, sleep: async () => {} })
const ev = (n: number, prefix = 'e'): RunnerEventEntry[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${String(i).padStart(4, '0')}`, type: 'session.status', at: new Date(0).toISOString(), status: 'idle' }))

describe('events outbox', () => {
  // /dev/full answers each write as a disk without room does, which only Linux has; the workspaces run there
  it.skipIf(process.platform !== 'linux')('on a full disk nobody is told, the entries are sent from memory, and with room again the file is whole', async () => {
    const file = join(dir, OUTBOX_FILE)
    const onDisk = () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => (JSON.parse(line) as RunnerEventEntry).id)
    const waiting = () => readOutbox().map(e => e.id)
    let isFull = false
    // half of the line is written before the disk says no
    configureEventsOutbox(dir, { append: ((to: string, text: string, how: object) => {
      if (!isFull) return appendFileSync(to, text, how)
      appendFileSync(to, text.slice(0, 20), how)
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
    }) as typeof appendFileSync })
    const noRoom = () => symlinkSync('/dev/full', `${file}.tmp`)
    enqueueRunnerEvents(ev(2, 'before'))
    isFull = true
    enqueueRunnerEvents(ev(1, 'first'))
    expect(waiting()).toEqual(['before-0000', 'before-0001', 'first-0000'])
    expect(onDisk()).toEqual(['before-0000', 'before-0001'])
    noRoom()
    enqueueRunnerEvents(ev(120, 'second'))
    expect(waiting()).toHaveLength(123)
    expect(onDisk()).toEqual(['before-0000', 'before-0001'])

    // what the platform has is not sent again with the second batch, though the file still holds it
    noRoom()
    expect(await flushRunnerEvents(api(), SESSION_TOKEN)).toEqual({ sent: 123, rejected: [], remaining: 0 })
    expect(batches.map(b => b.ids.length)).toEqual([100, 23])
    expect(new Set(batches.flatMap(b => b.ids)).size).toBe(123)

    enqueueRunnerEvents(ev(1, 'last'))
    expect(onDisk()).toEqual([])
    isFull = false
    writeOutboxAgain()
    expect(onDisk()).toEqual(['last-0000'])
    enqueueRunnerEvents(ev(1, 'after'))
    expect(onDisk()).toEqual(['last-0000', 'after-0000'])
    // said once for each time that the file could not be written, and once when it could
    expect(lines.filter(l => l.includes('"unwritten"'))).toHaveLength(2)
    expect(lines.filter(l => l.includes('"written_again"'))).toHaveLength(2)
  })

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
    // Windows has no POSIX file modes
    if (process.platform !== 'win32') expect(statSync(join(dir, OUTBOX_FILE)).mode & 0o777).toBe(0o600)
  })

  it('does nothing for an empty list or an empty outbox', async () => {
    enqueueRunnerEvents([])
    expect(readOutbox()).toEqual([])
    expect(await flushRunnerEvents(api(), SESSION_TOKEN)).toEqual({ sent: 0, rejected: [], remaining: 0 })
    expect(batches).toEqual([])
  })
})

/**
 * RUN-12 (reported on RUN-01 #391): one oversized event never stops the others. The platform stand-in applies PLT-15's
 * own body limit (413 over `RUNNER_MAX_BODY_BYTES`) and per-event judgement (`runnerEventRejection`).
 */
describe('events outbox: size limits (RUN-12)', () => {
  const usage = (name: string): RunnerEventEntry => ({
    id: uid(name), type: 'usage.ai_tokens', at: new Date().toISOString(), sessionId: 's1',
    data: { model: 'deepseek-chat', connectionKind: 'byok', inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.001 },
  })
  const big = (name: string, bytes: number): RunnerEventEntry => ({ id: uid(name), type: 'runner.warning', at: new Date().toISOString(), data: { code: 'x', pad: 'x'.repeat(bytes) } })
  const dropped: Array<[string, string]> = []
  const sent: string[][] = []
  let stopDrop: () => void = () => {}
  let stopSent: () => void = () => {}
  // PLT-15's envelope wants a UUID id: name each test event, map the name to one
  const ids = new Map<string, string>()
  const uid = (name: string) => {
    if (!ids.has(name)) ids.set(name, randomUUID())
    return ids.get(name)!
  }
  const named = (id: string) => [...ids].find(([, v]) => v === id)?.[0] ?? id

  beforeAll(() => {
    stopDrop = onOutboxDrop((entry, reason) => dropped.push([named(entry.id), reason]))
    stopSent = onOutboxSent(list => sent.push(list.map(named)))
  })
  beforeEach(() => {
    dropped.length = 0
    sent.length = 0
    answer = ids => Response.json({ accepted: ids.length, rejected: [] })
  })
  afterAll(() => { stopDrop(); stopSent() })

  function realRoute() {
    answer = () => Response.json({ accepted: 0, rejected: [] })
    platform.route('POST', '/internal/v1/runner/events', async req => {
      const text = await req.text()
      if (Buffer.byteLength(text) > RUNNER_MAX_BODY_BYTES) return Response.json({ error: 'payload_too_large' }, { status: 413 })
      const body = JSON.parse(text) as { events: RunnerEventEntry[] }
      batches.push({ ids: body.events.map(e => e.id), auth: req.headers.get('authorization') })
      const rejected = body.events.map(e => ({ id: e.id, reason: runnerEventRejection(e) })).filter(r => r.reason)
      return Response.json({ accepted: body.events.length - rejected.length, rejected })
    })
  }

  it('drops at enqueue an event whose data is over 8 KiB, and logs its id and type, never its data', async () => {
    realRoute()
    enqueueRunnerEvents([big('big-1', 1_200_000), usage('u-1')])
    expect(readOutbox().map(e => named(e.id))).toEqual(['u-1'])
    expect(dropped).toEqual([['big-1', 'too_large']])
    const line = lines.find(l => l.includes('"result":"too_large"'))!
    expect(line).toContain(`"id":"${uid('big-1')}"`)
    expect(line).toContain('"type":"runner.warning"')
    expect(line).not.toContain('xxxxxxxx')
    expect(await flushRunnerEvents(api(), SESSION_TOKEN)).toMatchObject({ sent: 1, remaining: 0 })
    expect(batches.flatMap(b => b.ids).map(named)).toEqual(['u-1'])
  })

  it('cuts a batch by bytes, so 100 events of 7 KiB and a usage event all arrive (each call under 1 MiB)', async () => {
    realRoute()
    const events = Array.from({ length: 150 }, (_, i) => big(`b-${i}`, 7 * 1024))
    enqueueRunnerEvents([...events, usage('u-2')])
    const result = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(result.error).toBeUndefined()
    expect(result.remaining).toBe(0)
    expect(batches.flatMap(b => b.ids).map(named)).toContain('u-2')
    expect(batches.length).toBeGreaterThan(1)
    for (const batch of batches) expect(batch.ids.length).toBeLessThanOrEqual(EVENTS_BATCH_MAX)
    const batchesOf = nextBatch([...events, usage('u-3')])
    expect(JSON.stringify({ events: batchesOf }).length).toBeLessThanOrEqual(EVENTS_BATCH_MAX_BYTES)
  })

  /** The events route behind something that refuses bodies over `limit` bytes with 413, as a proxy may (#391). */
  function behindLimit(limit: number, refused: number[]) {
    platform.route('POST', '/internal/v1/runner/events', async req => {
      const text = await req.text()
      const body = JSON.parse(text) as { events: RunnerEventEntry[] }
      if (Buffer.byteLength(text) > limit) {
        refused.push(body.events.length)
        return Response.json({ error: 'payload_too_large' }, { status: 413 })
      }
      batches.push({ ids: body.events.map(e => e.id), auth: req.headers.get('authorization') })
      return Response.json({ accepted: body.events.length, rejected: [] })
    })
  }

  it('a 413 on a batch of several events halves it: the event that still gets 413 alone is dropped, the next one arrives in the same flush', async () => {
    const posted: string[][] = []
    platform.route('POST', '/internal/v1/runner/events', async req => {
      const body = await req.json() as { events: RunnerEventEntry[] }
      posted.push(body.events.map(e => named(e.id)))
      return body.events.some(e => e.id === uid('stuck')) ? Response.json({ error: 'payload_too_large' }, { status: 413 }) : Response.json({ accepted: body.events.length, rejected: [] })
    })
    enqueueRunnerEvents([usage('stuck')])
    enqueueRunnerEvents([usage('after')])
    const result = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(result).toEqual({ sent: 1, rejected: [], remaining: 0 })
    expect(posted).toEqual([['stuck', 'after'], ['stuck'], ['after']])
    expect(dropped).toEqual([['stuck', 'too_large']])
    expect(sent).toEqual([['after']])
    expect(lines.some(l => l.includes('"result":"split"') && l.includes('"batch":2') && l.includes('"next":1'))).toBe(true)
  })

  it('behind a proxy that takes 512 KiB, 100 events of 7 KiB and a usage event all arrive in smaller batches, none dropped', async () => {
    const refused: number[] = []
    behindLimit(512 * 1024, refused)
    enqueueRunnerEvents([...Array.from({ length: 100 }, (_, i) => big(`p-${i}`, 7 * 1024)), usage('u-proxy')])
    const result = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(result).toEqual({ sent: 101, rejected: [], remaining: 0 })
    expect(dropped).toEqual([])
    // One refused call: the 100 are halved to 50, then the budget is full again for the 51 that are left
    expect(refused).toEqual([100])
    expect(batches.map(b => b.ids.length)).toEqual([50, 51])
    expect(batches.flatMap(b => b.ids).map(named)).toEqual([...Array.from({ length: 100 }, (_, i) => `p-${i}`), 'u-proxy'])
    // The next flush starts from the full budget again
    enqueueRunnerEvents([usage('u-next')])
    await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(batches.at(-1)!.ids.map(named)).toEqual(['u-next'])
  })

  it('a flush ends when every event is too large for what is in front of the route: each is dropped once alone', async () => {
    const refused: number[] = []
    behindLimit(2 * 1024, refused)
    enqueueRunnerEvents(Array.from({ length: 10 }, (_, i) => big(`t-${i}`, 3 * 1024)))
    const result = await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(result).toEqual({ sent: 0, rejected: [], remaining: 0 })
    expect(dropped.map(([id]) => id)).toEqual(Array.from({ length: 10 }, (_, i) => `t-${i}`))
    expect(dropped.every(([, reason]) => reason === 'too_large')).toBe(true)
    // 10, 5, 2, then each one alone: halving never sends a batch as large as the one refused before it
    expect(refused).toEqual([10, 5, 2, ...Array(10).fill(1)])
  })

  it('names the limit an event dropped at enqueue was over: its data, or the whole entry', () => {
    enqueueRunnerEvents([big('data-big', 9 * 1024), { id: uid('title-big'), type: 'runner.warning', at: new Date().toISOString(), title: 't'.repeat(1_100_000), data: { code: 'x' } }])
    expect(dropped).toEqual([['data-big', 'too_large'], ['title-big', 'too_large']])
    const [dataLine, entryLine] = lines.filter(l => l.includes('"result":"too_large"'))
    expect(dataLine).toContain('"limit":"data"')
    expect(dataLine).toContain(`"maxDataBytes":${8 * 1024}`)
    expect(entryLine).toContain('"limit":"entry"')
    expect(entryLine).toContain(`"maxEntryBytes":${EVENTS_BATCH_MAX_BYTES}`)
    expect(entryLine).not.toContain('dataBytes')
    expect(entryLine).not.toContain('tttttttt')
  })

  it('halvedBudget halves count and bytes and never goes below one entry', () => {
    const three = [usage('h-1'), usage('h-2'), usage('h-3')]
    const share = JSON.stringify(three[0]).length + 1
    expect(halvedBudget(three)).toEqual({ count: 1, bytes: Math.floor((share * 3) / 2) })
    expect(halvedBudget(three.slice(0, 1)).count).toBe(1)
    expect(nextBatch(three, { count: 1, bytes: 1 })).toHaveLength(1)
    expect(nextBatch(three, { count: 100, bytes: share * 2 })).toHaveLength(2)
  })

  it('reports rejected events to the listeners, and every answered batch to the sent listeners', async () => {
    realRoute()
    enqueueRunnerEvents([{ id: uid('bad-data'), type: 'usage.ai_tokens', at: new Date().toISOString(), data: { model: 'm' } }, usage('good')])
    await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(dropped).toEqual([['bad-data', 'rejected']])
    expect(sent).toEqual([['bad-data', 'good']])
  })

  it('when full, other events are dropped before usage events', () => {
    enqueueRunnerEvents([usage('keep-1'), ...ev(OUTBOX_MAX_ENTRIES - 1, 'o')])
    enqueueRunnerEvents([usage('keep-2'), usage('keep-3')])
    const kept = readOutbox().map(e => named(e.id))
    expect(kept.length).toBe(OUTBOX_MAX_ENTRIES)
    expect(kept).toContain('keep-1')
    expect(kept.at(-1)).toBe('keep-3')
    expect(dropped.map(([id]) => id)).toEqual(['o-0000', 'o-0001'])
  })

  it('usage events that waited 24 hours are dropped as expired; others wait on', async () => {
    const old = new Date(Date.now() - USAGE_EVENT_MAX_AGE_MS - 60_000).toISOString()
    enqueueRunnerEvents([{ ...usage('old-usage'), at: old }, { ...ev(1, 'old-other')[0]!, at: old }, usage('new-usage')])
    await flushRunnerEvents(api(), SESSION_TOKEN)
    expect(dropped.filter(([, reason]) => reason === 'expired')).toEqual([['old-usage', 'expired']])
    expect(batches.flatMap(b => b.ids).map(named)).toEqual(['old-other-0000', 'new-usage'])
  })
})
