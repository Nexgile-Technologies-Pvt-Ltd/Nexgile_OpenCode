/** The export of the record as lines of JSON (RTM-8). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { FolderObjects } from '../../store/index.ts'
import { addAreaEvent } from '../area-record.ts'
import { deletePersonalData } from '../deletion.ts'
import { exportRecords } from '../export.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner } from '../signing.ts'
import { verifyArea } from '../verify.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

let w: RecordWorld
let first: RunScope
let second: RunScope
beforeAll(async () => {
  w = await recordWorld()
  first = await w.newRun()
  await w.record.append(step(first, 'read'))
  await w.record.append(finished(first, 'read', { customer: 'Ada Example', letter: 'long '.repeat(30_000) }))
  second = await w.newRun()
  await w.record.append(finished(second, 'read', { customer: 'Bo Example' }))
  await w.sql`update runs set state = 'done', ended_at = now() where id = ${second.runId}`
  await w.t.store.inArea('finance', (tx) => addAreaEvent(tx, w.clock, { type: 'stop.set', v: 1, actor: { kind: 'person', id: 'p' }, details: { reason: 'x' } }))
  await new RecordLists({ store: w.t.store, clock: w.clock, signer: createRecordSigner(new Uint8Array(32).fill(3)) }).sign('finance')
})
afterAll(() => w?.drop())

type Line = Record<string, any>
async function exported(options: { keys?: boolean; runId?: string; areaId?: string } = {}): Promise<{ lines: Line[]; count: object }> {
  const lines: Line[] = []
  const { keys = true, areaId = 'finance', ...scope } = options
  const count = await exportRecords({ store: w.t.store, ...(keys ? { keys: w.keys } : {}) }, { areaId, ...scope }, (line) => {
    expect(line.endsWith('\n') && line.indexOf('\n') === line.length - 1).toBe(true)
    lines.push(JSON.parse(line) as Line)
  })
  return { lines, count }
}

describe('the export', () => {
  test('has the lists, the events of the area, and every run with its events in their order', async () => {
    const { lines, count } = await exported()
    expect(count).toEqual({ runs: 2, events: 3, areaEvents: 1, lists: 1 })
    expect(lines.map((line) => line.kind)).toEqual(['list', 'area-event', 'run', 'run-event', 'run-event', 'run', 'run-event'])
    expect(lines[0]).toMatchObject({ list: { area: 'finance', number: 1 }, signature: expect.any(String) })
    expect(lines[1]).toMatchObject({ areaId: 'finance', number: 1, type: 'stop.set', details: { reason: 'x' }, digest: expect.any(String) })
    const [kept] = await w.record.read({ ...first, after: 1, limit: 1 })
    expect(lines[2]).toEqual({ kind: 'run', areaId: 'finance', runId: first.runId, caseId: first.caseId, events: 2, digest: kept!.digest, recordDeletedBy: null })
    expect(lines[4]).toEqual({ kind: 'run-event', key: 'step.finished:read', ...kept })
    expect(lines[4]!.event.output.customer).toBe('Ada Example')
  })

  test('without the keys it has no personal data, and says so', async () => {
    const { lines, count } = await exported({ keys: false })
    expect(count).toEqual({ runs: 2, events: 3, areaEvents: 1, lists: 1 })
    expect(JSON.stringify(lines)).not.toContain('Example')
    expect(lines.filter((line) => line.kind === 'run-event').map((line) => line.personalData ?? null)).toEqual([null, 'left out', 'left out'])
  })

  test('of one run has nothing of the others, and nothing of another area', async () => {
    const { lines, count } = await exported({ runId: first.runId })
    expect(count).toEqual({ runs: 1, events: 2, areaEvents: 0, lists: 0 })
    expect(JSON.stringify(lines)).not.toContain(second.runId)
    expect((await exported({ runId: first.runId, areaId: 'sales' })).count).toEqual({ runs: 0, events: 0, areaEvents: 0, lists: 0 })
  })

  test('of some days has the runs that began then with all their events, and the lists that prove them', async () => {
    const world = await recordWorld()
    try {
      const day = (text: string) => new Date(`2026-11-${text}Z`)
      const lists = new RecordLists({ store: world.t.store, clock: world.clock, signer: createRecordSigner(new Uint8Array(32).fill(3)) })
      const runs: Record<string, string> = {}
      const newRun = async (name: string, at: string) => {
        world.clock.at = day(at).getTime()
        const run = await world.newRun()
        await world.sql`update runs set created_at = ${day(at)} where id = ${run.runId}`
        await world.record.append(step(run, 'read'))
        runs[run.runId] = name
        return run
      }
      const happens = (reason: string) => world.t.store.inArea('finance', (tx) => addAreaEvent(tx, world.clock, { type: 'stop.set', v: 1, actor: { kind: 'person', id: 'p' }, details: { reason } }))
      await newRun('before', '09T23:59:59.999')
      await happens('before')
      await lists.sign('finance') // 1
      const waits = await newRun('first moment', '10T00:00:00')
      await happens('then')
      await lists.sign('finance') // 2
      await newRun('last moment', '11T23:59:59.999')
      world.clock.at = day('12T00:00:00').getTime()
      await newRun('after', '12T00:00:00')
      await happens('after')
      await lists.sign('finance') // 3: signed later, and it has the run of the last moment
      world.clock.at = day('13T00:00:00').getTime()
      await newRun('much later', '13T00:00:00')
      await lists.sign('finance') // 4: nothing of these days
      world.clock.at = day('14T00:00:00').getTime()
      await world.record.append(finished(waits, 'read', { customer: 'Ada Example' }))
      await lists.sign('finance') // 5: what became of a run of these days

      const lines: Line[] = []
      const time = { from: day('10T00:00:00'), to: day('12T00:00:00') }
      const count = await exportRecords({ store: world.t.store, keys: world.keys }, { areaId: 'finance', time }, (line) => void lines.push(JSON.parse(line) as Line))
      expect(count).toEqual({ runs: 2, events: 3, areaEvents: 1, lists: 3 })
      expect(lines.filter(({ kind }) => kind === 'list').map(({ list }) => list.number)).toEqual([2, 3, 5])
      expect(lines.filter(({ kind }) => kind === 'area-event').map(({ details }) => details.reason)).toEqual(['then'])
      expect(lines.filter(({ kind }) => kind === 'run').map(({ runId }) => runs[runId]).sort()).toEqual(['first moment', 'last moment'])
      // the last of these lists that names a run has the digest of its last event
      for (const { runId, events, digest } of lines.filter(({ kind }) => kind === 'run')) {
        const signed = lines.flatMap(({ kind, list }) => (kind === 'list' ? (list.runs as Line[]).filter((one) => JSON.stringify(one).includes(runId)) : []))
        expect(JSON.stringify(signed.at(-1))).toContain(digest)
        expect(JSON.stringify(signed.at(-1))).toContain(String(events))
      }
      const none = await exportRecords({ store: world.t.store }, { areaId: 'finance', time: { from: day('01T00:00:00'), to: day('02T00:00:00') } }, () => {})
      expect(none).toEqual({ runs: 0, events: 0, areaEvents: 0, lists: 0 })
    } finally {
      await world.drop()
    }
  })

  test('says of a forgotten case that its data was deleted', async () => {
    await deletePersonalData({ store: w.t.store, clock: w.clock, keys: w.keys }, 'finance', second.caseId, { actor: { kind: 'system' }, reason: 'x' })
    const { lines } = await exported({ runId: second.runId })
    expect(lines[1]).toMatchObject({ personalData: 'deleted', event: { type: 'step.finished', output: null } })
  })

  test('asks what is left out when the last event is known: what comes later is for the next one', async () => {
    const run = await w.newRun()
    await w.record.append(finished(run, 'read', { customer: 'Cy Example' }))
    await w.record.append(finished(run, 'look', { customer: 'Di Example' }))
    const asked: string[] = []
    const lines: Line[] = []
    const leftOut = async (runId: string) => {
      asked.push(runId, `after ${lines.length} lines`)
      await w.record.append(finished(run, 'later', { customer: 'Ed Example' }))
      return (event: RunEvent, number: number) => event.type === 'step.finished' && event.step === 'read' && number === 1
    }
    await exportRecords({ store: w.t.store, keys: w.keys, leftOut }, { areaId: 'finance', runId: run.runId }, (line) => void lines.push(JSON.parse(line) as Line))
    expect(asked).toEqual([run.runId, 'after 1 lines'])
    expect(lines.map(({ kind, events, personalData, event }) => [kind, events ?? personalData ?? event.output.customer])).toEqual([['run', 2], ['run-event', 'left out'], ['run-event', 'Di Example']])
  })

  test('waits for a slow reader, and ends with the error of one that stops', async () => {
    let open = 0
    let most = 0
    await exportRecords({ store: w.t.store }, { areaId: 'finance' }, async () => {
      most = Math.max(most, ++open)
      await Bun.sleep(5)
      open--
    })
    expect(most).toBe(1)
    let written = 0
    const full = exportRecords({ store: w.t.store }, { areaId: 'finance' }, async () => {
      if (++written === 3) throw new Error('No space left on device')
    })
    expect(full).rejects.toThrow('No space left')
    await full.catch(() => {})
    expect(written).toBe(3)
  })
})

test('100,000 events need no more memory than 10,000, and their chain is checked', async () => {
  const scope = await w.newRun('sales')
  // the chain as the program makes it, made by the database because that is faster: the digest of each event is over its text
  const { runEventDigest, jsonDigest } = await import('../digest.ts')
  const events = 100_000
  const at = w.clock.now()
  const details = { type: 'step.started', v: 1, step: 'read', kind: 'agent' }
  const detailsDigest = jsonDigest(details)
  let previousDigest: string | null = null
  for (let from = 1; from <= events; from += 10_000) {
    const rows: Array<{ number: number; previous: string | null; digest: string }> = []
    for (let number = from; number < from + 10_000; number++) {
      const digest = runEventDigest({ ...scope, number, previousDigest, key: `e${number}`, at, actor: { kind: 'system' }, type: 'step.started', v: 1, detailsDigest, privateDigest: null } as Parameters<typeof runEventDigest>[0])
      rows.push({ number, previous: previousDigest, digest })
      previousDigest = digest
    }
    await w.sql`
      insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
      select 'sales', ${scope.runId}, x.number, 'e' || x.number, ${at}, 'step.started', 1, 'system', ${scope.releaseDigest}, ${JSON.stringify(details)}::text::jsonb, x.previous, x.digest
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x (number int, previous text, digest text)`
  }
  await w.sql`update runs set event_count = ${events}, event_digest = ${previousDigest} where id = ${scope.runId}`

  Bun.gc(true)
  const before = process.memoryUsage().heapUsed
  const used: number[] = []
  let written = 0
  let bytes = 0
  const count = await exportRecords({ store: w.t.store, keys: w.keys }, { areaId: 'sales' }, (line) => {
    bytes += line.length
    if (++written % 10_000 === 0) {
      Bun.gc(true)
      used.push(process.memoryUsage().heapUsed)
    }
  })
  expect(count).toEqual({ runs: 1, events, areaEvents: 0, lists: 0 })
  expect(bytes).toBeGreaterThan(40_000_000)
  expect(used).toHaveLength(10)
  // all events at once are more than 30 MB: neither the first line may wait for them, nor the last one keep them
  expect(Math.max(...used) - before).toBeLessThan(10_000_000)
  expect(used.at(-1)! - used[0]!).toBeLessThan(5_000_000)
  expect(await verifyArea({ store: w.t.store, copies: new FolderObjects(w.t.folder) }, 'sales')).toMatchObject({ events, problems: [] })
}, 120_000)
