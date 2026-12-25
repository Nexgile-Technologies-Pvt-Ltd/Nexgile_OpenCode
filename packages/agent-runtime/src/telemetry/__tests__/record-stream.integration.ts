/** The stream of the record to a customer's own system (CNS-5): what comes, that nothing is lost, and what waits meanwhile. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Clock, RunScope } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/area-record.ts'
import { deletePersonalData, exportRecords } from '../../record/index.ts'
import { finished, type RecordWorld, recordWorld, step } from '../../record/__tests__/db.ts'
import { countUnsent, putReceivers, type ReceiverName } from '../../store/index.ts'
import { Follower, type FollowerOptions, NotSent, recordStream, type RecordStreamOptions, type Target } from '../index.ts'
import { startReceiver, testCertificates, type TestReceiver } from '../testing/index.ts'

let w: RecordWorld
let receiver: TestReceiver
let run: RunScope
const folder = mkdtempSync(join(tmpdir(), 'nexgile-stream-'))
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(async () => {
  await w?.drop()
  rmSync(folder, { recursive: true, force: true })
})

const receivers = (names: ReceiverName[]) => w.t.store.asAdministrator((tx) => putReceivers(tx, names, w.clock.now()))
const unsent = async () => (await w.t.store.asAdministrator(countUnsent))[0]
beforeEach(async () => {
  receiver = startReceiver()
  await receivers([])
  await receivers(['record'])
  run = await w.newRun()
})
afterEach(() => receiver.stop())

const target = (more: Partial<Target> = {}): Target => ({ url: receiver.url, headers: { authorization: 'Bearer made-up' }, tls: {}, ...more })
const said: Array<Record<string, unknown>> = []
function follower(stream: Partial<RecordStreamOptions> = {}, more: Partial<FollowerOptions> = {}): Follower {
  said.length = 0
  return new Follower({
    store: w.t.store,
    clock: w.clock as unknown as Clock,
    program: 'program-1',
    receiver: recordStream({ store: w.t.store, to: { kind: 'https', target: target() }, keys: null, ...stream }),
    onAway: ({ code, since }) => said.push({ away: code, since, at: w.clock.now() }),
    onBack: ({ awayMs }) => said.push({ back: awayMs }),
    onGivenUp: ({ events }) => said.push({ givenUp: events }),
    onError: (err) => said.push({ error: String(err) }),
    ...more,
  })
}
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'sent',
    (err: unknown) => (err instanceof NotSent ? err.code : String(err)),
  )
const numbers = (lines = receiver.lines()) => lines.filter((line) => line.runId === run.runId).map((line) => line.number as number)
const add = async (names: string[], scope = run) => {
  for (const name of names) await w.record.append(step(scope, name))
}
const areaEvent = (area = 'finance') => w.t.store.inArea(area, (tx) => addAreaEvent(tx, w.clock, { type: 'stop.set', v: 1, actor: { kind: 'person', id: 'p' }, details: { reason: 'x' } }))

describe('what comes', () => {
  test('every event of runs and areas, in the lines of the export, and each one once', async () => {
    await add(['a', 'b'])
    await w.record.append(finished(run, 'a', { customer: 'Ada Example' }))
    await areaEvent()
    const other = await w.newRun('sales')
    await add(['c'], other)
    const f = follower()
    expect(await f.sendAll()).toBe(true)

    const exported: Array<Record<string, any>> = []
    for (const areaId of ['finance', 'sales']) await exportRecords({ store: w.t.store }, { areaId }, (line) => void exported.push(JSON.parse(line)))
    const mine = exported.filter((line) => line.runId === run.runId || line.runId === other.runId || line.kind === 'area-event').filter((line) => line.kind !== 'run')
    const byDigest = (a: Record<string, any>, b: Record<string, any>) => (a.digest < b.digest ? -1 : 1)
    expect(receiver.lines().sort(byDigest)).toEqual(mine.filter((line) => line.kind === 'run-event' || line.number === mine.findLast(({ kind }) => kind === 'area-event')!.number).sort(byDigest))
    expect(numbers()).toEqual([1, 2, 3])
    expect(receiver.got[0]!.headers).toMatchObject({ authorization: 'Bearer made-up', 'content-type': 'application/x-ndjson', 'content-encoding': 'gzip' })

    const before = receiver.got.length
    expect(await f.sendAll()).toBe(true)
    expect(receiver.got.length).toBe(before)
    expect((await unsent())!.events).toBe(0)
  })

  test('no personal data, unless the settings want it; of a forgotten case never', async () => {
    await w.record.append(finished(run, 'a', { customer: 'Ada Example' }))
    await follower().sendAll()
    expect(JSON.stringify(receiver.lines())).not.toContain('Example')
    expect(receiver.lines()[0]).toMatchObject({ personalData: 'left out', event: { output: null } })

    await w.record.append(finished(run, 'b', { customer: 'Ada Example' }))
    await follower({ keys: w.keys }).sendAll()
    expect(receiver.lines()[1]!.event.output).toEqual({ customer: 'Ada Example' })
    expect(receiver.lines()[1]).not.toHaveProperty('personalData')

    await w.record.append(finished(run, 'c', { customer: 'Ada Example' }))
    await w.sql`update runs set state = 'done', ended_at = now() where id = ${run.runId}`
    await deletePersonalData({ store: w.t.store, clock: w.clock, keys: w.keys }, 'finance', run.caseId, { actor: { kind: 'system' }, reason: 'x' })
    await follower({ keys: w.keys }).sendAll()
    expect(receiver.lines().find((line) => line.key === 'step.finished:c')).toMatchObject({ personalData: 'deleted', event: { output: null } })
  })

  test('nothing of a transaction that was taken back', async () => {
    await w.t.store
      .inArea('finance', async (tx) => {
        await w.record.add(tx, await w.record.prepare(step(run, 'a')))
        throw new Error('the work around it failed')
      })
      .catch(() => {})
    await add(['b'])
    await follower().sendAll()
    expect(receiver.lines().map((line) => line.key)).toEqual(['step.started:b'])
  })

  test('for an event whose large value is lost, a line that says so, and those after it', async () => {
    const large = await w.record.append(finished(run, 'a', 'long '.repeat(30_000)))
    const [{ private: hidden }] = await w.sql`select private from run_events where run_id = ${run.runId}`
    expect(hidden).toBeTruthy()
    rmSync(join(w.t.folder), { recursive: true, force: true })
    await add(['b'])
    await follower({ keys: w.keys }).sendAll()
    expect(receiver.lines()[0]).toMatchObject({ kind: 'run-event', runId: run.runId, number: 1, digest: large.digest, event: { type: 'step.finished', v: 1 }, problem: 'value_lost' })
    expect(numbers()).toEqual([1, 2])
  })

  test('a record that was deleted before it was sent is passed over', async () => {
    await add(['a', 'b'])
    await w.sql`delete from run_events where run_id = ${run.runId} and number = 1`
    await follower().sendAll()
    expect(numbers()).toEqual([2])
    expect((await unsent())!.events).toBe(0)
  })
})

describe('how much at once', () => {
  test('at most a megabyte, but an event that is larger goes alone', async () => {
    for (const [name, size] of [['a', 700_000], ['b', 700_000], ['c', 1_500_000], ['d', 10]] as const) await w.record.append(finished(run, name, 'x'.repeat(size)))
    await follower({ keys: w.keys }).sendAll()
    expect(receiver.got.map(({ body }) => body.trim().split('\n').length)).toEqual([1, 1, 1, 1])
    expect(numbers()).toEqual([1, 2, 3, 4])
  })

  test('a receiver that takes less gets less, and of an event that is too large still that it happened', async () => {
    await add(['a', 'b', 'c'])
    await w.record.append(finished(run, 'd', 'x'.repeat(5000)))
    await add(['e'])
    const sizes: number[] = []
    const send = async (url: string, init: BunFetchRequestInit) => {
      const { length } = Bun.gunzipSync(init.body as Uint8Array<ArrayBuffer>)
      sizes.push(length)
      return length > 2000 ? new Response(null, { status: 413 }) : fetch(url, init)
    }
    await follower({ keys: w.keys, send }).sendAll()
    expect(numbers()).toEqual([1, 2, 3, 4, 5])
    expect(receiver.lines()[3]).toMatchObject({ number: 4, event: { type: 'step.finished', v: 1 }, problem: 'too_large' })
    expect(sizes.length).toBeGreaterThan(3)
  })
})

describe('a receiver that does not take it', () => {
  test('off for more than an hour: everything waits, is said once an hour, and comes later in its order', async () => {
    const { port } = new URL(receiver.url)
    await receiver.stop()
    const waits: number[] = []
    const since = w.clock.at
    let added = 0
    const over = Promise.withResolvers<void>()
    // Time goes only when the follower waits, and at each time something happens in the run
    const clock: Clock = {
      now: () => w.clock.now(),
      async waitUntil(time, signal) {
        signal?.throwIfAborted()
        waits.push(time.getTime() - w.clock.at)
        w.clock.at = time.getTime()
        if (w.clock.at - since < 1.2 * 3_600_000) await add([`n${++added}`])
        else if (receiver.url.includes(`:${port}/`) && receiver.got.length === 0 && !isOn) {
          isOn = true
          receiver = startReceiver(undefined, Number(port))
        } else if (receiver.got.length > 0) over.resolve()
        await Bun.sleep(0)
      },
    }
    let isOn = false
    await add(['first'])
    const f = follower({}, { clock })
    f.start()
    await over.promise
    await f.stop()
    expect(waits.slice(0, 8)).toEqual([1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000])
    expect(added).toBeGreaterThan(70)
    expect(numbers()).toEqual(Array.from({ length: added + 1 }, (_, i) => i + 1))
    expect(said.map((one) => Object.keys(one)[0])).toEqual(['away', 'away', 'back'])
    expect(said[0]).toEqual({ away: 'connection', since: new Date(since), at: new Date(since) })
    expect(said[2]!.back).toBeGreaterThan(1.2 * 3_600_000)
  }, 30_000)

  test('says no, does not answer, or loses its answer: it comes again, at the worst twice', async () => {
    await add(['a', 'b'])
    receiver.does.answer = 503
    const f = follower()
    expect(await codeOf(f.sendAll())).toBe('http_503')
    receiver.does.answer = 302
    expect(await codeOf(f.sendAll())).toBe('http_302')
    expect((await unsent())!).toMatchObject({ receiver: 'record', events: 2, oldestAt: w.clock.now() })
    receiver.does.answer = 'lost'
    expect(await codeOf(f.sendAll())).toBe('connection')
    expect(numbers()).toEqual([1, 2])
    const first = receiver.lines()
    receiver = startReceiver(undefined, Number(new URL(receiver.url).port))
    expect(await codeOf(f.sendAll())).toBe('sent')
    expect(receiver.lines()).toEqual(first)
  })

  test('a certificate that nobody signed, and one of ours that is missing: it waits, and goes on when that is right', async () => {
    const { ca, server, client } = await testCertificates()
    const own = startReceiver(server)
    const strict = startReceiver({ ...server, ca, requestCert: true, rejectUnauthorized: true })
    const to = (url: string, tls: Target['tls']) => follower({ to: { kind: 'https', target: target({ url, tls }) } })
    try {
      await add(['a'])
      expect(await codeOf(to(own.url, {}).sendAll())).toBe('certificate')
      expect(said).toMatchObject([{ away: 'certificate' }])
      expect(await codeOf(to(own.url.replace('localhost', '127.0.0.1'), { ca }).sendAll())).toBe('certificate')
      expect(await codeOf(to(strict.url, { ca }).sendAll())).toBe('handshake')
      expect([own.got.length, strict.got.length]).toEqual([0, 0])
      expect(await codeOf(to(own.url, { ca }).sendAll())).toBe('sent')
      await add(['b'])
      expect(await codeOf(to(strict.url, { ca, ...client }).sendAll())).toBe('sent')
      expect([own, strict].map((one) => numbers(one.lines()))).toEqual([[1], [2]])
    } finally {
      await Promise.all([own.stop(), strict.stop()])
    }
  })
})

describe('several programs', () => {
  test('one of them sends; another goes on at once after its end, or a minute after it was lost', async () => {
    await add(['a'])
    const [one, two] = [follower({}, { program: 'one' }), follower({}, { program: 'two' })]
    expect(await one.sendAll()).toBe(true)
    await add(['b'])
    expect(await two.sendAll()).toBe(false)
    await one.stop()
    expect(await two.sendAll()).toBe(true)
    expect(numbers()).toEqual([1, 2])

    // `two` is lost without a word
    const three = follower({}, { program: 'three' })
    w.clock.at += 59_000
    expect(await three.sendAll()).toBe(false)
    w.clock.at += 1000
    expect(await three.sendAll()).toBe(true)
    // and when it was only asleep, it finds that another one does its work
    expect(await two.sendAll()).toBe(false)
  })
})

describe('which receivers there are', () => {
  test('without one nothing is noted, and a new one gets what comes from then on', async () => {
    await receivers([])
    await add(['a'])
    await areaEvent()
    expect(await w.sql`select 1 from unsent_events`).toHaveLength(0)
    await receivers(['record'])
    await add(['b'])
    await follower().sendAll()
    expect(numbers()).toEqual([2])
    expect(receiver.lines()).toHaveLength(1)
  })

  test('one that stays goes on after a restart; what waited for one that is taken out is deleted', async () => {
    await add(['a'])
    const before = await receivers(['record'])
    expect((await unsent())!.events).toBe(1)
    expect(await receivers(['record'])).toEqual(before)
    expect(before.get('record')!.salt).toHaveLength(32)
    await receivers([])
    expect(await w.sql`select 1 from unsent_events`).toHaveLength(0)
    // an older program that still has it in its settings does nothing
    expect(await follower().sendAll()).toBe(false)
  })
})

describe('a file', () => {
  const path = join(folder, 'record.jsonl')
  const lines = (file = path) => readFileSync(file, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as Record<string, any>)
  const toFile = (file = path) => follower({ to: { kind: 'file', path: file } })
  test('gets the same lines, also after another program took it away', async () => {
    await add(['a', 'b'])
    const f = toFile()
    await f.sendAll()
    renameSync(path, `${path}.1`)
    await add(['c'])
    await f.sendAll()
    expect([numbers(lines(`${path}.1`)), numbers(lines())]).toEqual([[1, 2], [3]])
  })

  test('a line that a crash cut in half is ended, and comes again whole', async () => {
    await add(['a'])
    writeFileSync(path, '{"kind":"run-ev')
    await toFile().sendAll()
    expect(readFileSync(path, 'utf8')).toMatch(/^\{"kind":"run-ev\n\{.*\}\n$/)
    appendFileSync(path, '')
    await add(['b'])
    await toFile().sendAll()
    expect(readFileSync(path, 'utf8').split('\n')).toHaveLength(4)
  })

  test('that cannot be written is said, and nothing is lost', async () => {
    await add(['a'])
    const f = toFile(join(folder, 'not-there', 'record.jsonl'))
    expect(await codeOf(f.sendAll())).toBe('file_enoent')
    expect((await unsent())!.events).toBe(1)
  })
})
