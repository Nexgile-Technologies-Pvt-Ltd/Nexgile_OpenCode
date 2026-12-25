/** Two databases that share an object store, as after a restore on another machine (SHP-2). */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { listRecoveries, type ObjectStore, type Store } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { BOOK, TAX, WorkersWorld } from '../../workers/__tests__/world.ts'
import { Installation, readMark, SILENT_AFTER_MS } from '../index.ts'

let t: TestStore
let sql: SQL
let at: number
const clock = { now: () => new Date(at) }
const pass = (ms: number) => void (at += ms)
beforeEach(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
  at = Date.parse('2027-01-04T09:00:00Z')
})
afterEach(async () => {
  await sql.close()
  await t.drop()
})

const installation = (store: Store = t.store) => new Installation({ store, clock })
/** The table as it is now, to put it back later: what a restore does. */
async function backup(): Promise<() => Promise<void>> {
  const [row] = await sql`select to_jsonb(installation)::text as row from installation`
  return async () => {
    await sql`delete from recovery_questions`
    await sql`delete from recoveries`
    await sql`delete from installation`
    await sql`insert into installation select * from jsonb_populate_record(null::installation, ${row.row}::text::jsonb)`
  }
}
const recoveries = () => t.store.inArea('finance', (tx) => listRecoveries(tx))
const life = async () => (await sql`select life from installation`)[0].life as string

async function beats(one: Installation, times: number): Promise<void> {
  for (let n = 0; n < times; n++) {
    pass(10_000)
    expect(await one.beat()).toMatchObject({ began: null, waits: false })
  }
}

test('it counts, and nothing waits: also with several programs, and after a night without one', async () => {
  const [one, two] = [installation(), installation()]
  await beats(one, 3)
  await Promise.all(Array.from({ length: 20 }, (_, n) => (n % 2 ? one : two).beat()))
  pass(14 * 3_600_000)
  expect(await installation().beat()).toMatchObject({ began: null, waits: false, lastBeatAt: new Date(at - 14 * 3_600_000) })
  expect(await recoveries()).toEqual([])
  expect(await two.otherRuns()).toBe('no')
  expect(await readMark(t.store.objects)).toMatchObject({ life: await life(), beat: 24, known: [] })
})

test('a database from a backup is noticed at its first beat: the actions of every area wait, and everybody signs in again', async () => {
  const before = installation()
  await beats(before, 3)
  const [first, backedUpAt] = [await life(), new Date(at)]
  const restore = await backup()
  await beats(before, 2)
  await sql`insert into people (id, issuer, subject, name, created_at) values ('mia', 'i', 's', 'Mia', now())`
  await sql`insert into sign_ins (id, person_id, token_hash, started_at, checked_at, last_seen_at, ends_at) values ('s1', 'mia', 'h', now(), now(), now(), now() + interval '1 day')`
  await sql`update areas set closed_at = now() where id = 'sales'`
  await restore()

  const after = installation()
  expect(await after.beat()).toEqual({ began: { why: 'older', areas: ['finance', 'sales'], backTo: backedUpAt }, lastBeatAt: backedUpAt, waits: true })
  expect(await recoveries()).toMatchObject([{ why: 'older', backTo: backedUpAt, openedAt: null }])
  expect((await sql`select count(*)::int as n from sign_ins where ended_at is null`)[0].n).toBe(0)
  expect(await life()).not.toBe(first)
  // nor does a program that starts once more begin another life, and the mark is still that of the first one
  pass(10_000)
  expect(await installation().beat()).toMatchObject({ began: null, waits: true })
  expect(await recoveries()).toHaveLength(1)
  expect(await readMark(t.store.objects)).toMatchObject({ life: first, beat: 5 })
})

test('no worker gets an action any more that waited for one in the backup, and whoever asked hears that nobody knows', async () => {
  const w = await WorkersWorld.on(t)
  at = w.clock.now().getTime()
  const [x, key] = [w.exchange(), await w.key()]
  const before = installation()
  await before.beat()
  const [waiting, given, begun, read] = [await w.ask(x, BOOK), await w.ask(x, BOOK, { beginWithinMs: 1_000 }), await w.ask(x, BOOK), await w.ask(x, TAX)]
  const take = async (id: string) => {
    await sql`update worker_calls set asked_at = asked_at - interval '1 hour' where id = ${id}`
    return (await w.next(x, key, [BOOK]))!
  }
  const itsWorker = await take(begun)
  expect(await x.alive(key, itsWorker.ticket)).toBeNull()
  const late = await take(given)
  const restore = await backup()
  await beats(before, 2)
  await restore()
  await x.sleep('finance', waiting)

  expect(await installation().beat()).toMatchObject({ began: { why: 'older' } })
  // also when the time is over in which a worker had to begin: that says nothing about what was done since the backup
  w.forward(20_000)
  const after = w.exchange()
  await after.round()
  const nobodyKnows = { state: 'unknown', error: { code: 'restored', nothingHappened: false } }
  expect(await after.wait('finance', waiting, 0)).toMatchObject(nobodyKnows)
  expect(await after.wait('finance', given, 0)).toMatchObject(nobodyKnows)
  expect(await after.alive(key, late.ticket)).toBe('too_late')
  expect(await w.next(after, key, [BOOK])).toBeNull()
  expect(w.signals).toMatchObject([{ name: expect.stringContaining(waiting) }])
  // a worker that has begun may say how it ended, and what only reads is done
  expect(await after.result(key, itsWorker.ticket, { output: 'booked' })).toBeNull()
  expect(await after.wait('finance', begun, 0)).toMatchObject({ state: 'done', output: 'booked' })
  expect((await w.next(after, key, [TAX]))!.ticket).toContain(read.replaceAll('-', ''))
  await w.stop()
})

test('it leaves its own mark only when an area is opened, and not before it is known that the other one is silent', async () => {
  const before = installation()
  await beats(before, 2)
  const [first, restore] = [await life(), await backup()]
  await beats(before, 1)
  await restore()
  const after = installation()
  await after.beat()
  expect(await after.otherRuns()).toBe('unknown')
  expect(await after.takeOver()).toBe('unknown')
  pass(SILENT_AFTER_MS)
  // nobody has looked for so long: that says nothing
  expect(await after.otherRuns()).toBe('unknown')
  await after.beat()
  expect(await after.otherRuns()).toBe('no')
  expect(await after.takeOver()).toBe('no')
  expect(await readMark(t.store.objects)).toEqual({ life: await life(), known: [first], beat: 3 })
  await beats(after, 2)
  expect(await recoveries()).toHaveLength(1)
})

test('a restore on another machine while the old one still runs: the second one says so and cannot be opened', async () => {
  const second = await createTestStore()
  const secondSql = new SQL(second.ownerUrl, { max: 1 })
  try {
    // the same bucket for both
    const shared: Store = Object.assign(Object.create(second.store) as Store, { objects: t.store.objects })
    const old = installation()
    await beats(old, 3)
    const [row] = await sql`select to_jsonb(installation)::text as row from installation`
    await secondSql`insert into installation select * from jsonb_populate_record(null::installation, ${row.row}::text::jsonb)`
    await beats(old, 1)
    const copy = installation(shared)
    expect(await copy.beat()).toMatchObject({ began: { why: 'older' }, waits: true })
    for (let n = 0; n < 6; n++) {
      await beats(old, 1)
      await copy.beat()
      expect(await copy.otherRuns()).toBe('yes')
      expect(await copy.takeOver()).toBe('yes')
    }
    // the old one never noticed anything
    expect(await recoveries()).toEqual([])

    // now it is stopped, the second one takes its place, and then somebody starts the old one again
    for (let n = 0; n < 4; n++) {
      pass(10_000)
      await copy.beat()
    }
    expect(await copy.takeOver()).toBe('no')
    expect(await installation().beat()).toMatchObject({ began: { why: 'other', areas: ['finance', 'sales'] }, waits: true })
    pass(10_000)
    await beats(copy, 1)
    await old.beat()
    expect(await old.otherRuns()).toBe('yes')
    expect(await old.takeOver()).toBe('yes')
  } finally {
    await secondSql.close()
    await second.drop()
  }
})

test('a new database with a used object store, and an object store that was emptied', async () => {
  await t.store.objects.put('installation/mark.json', new TextEncoder().encode(JSON.stringify({ life: 'another', known: [], beat: 40 })))
  const one = installation()
  expect(await one.beat()).toMatchObject({ began: { why: 'other', backTo: null }, waits: true })
  for (let n = 0; n < 4; n++) {
    pass(10_000)
    await one.beat()
  }
  expect(await one.takeOver()).toBe('no')
  await sql`update recoveries set opened_at = now(), opened_by = 'otto', look_until = now()`
  await beats(one, 2)

  await t.store.objects.deleteUnder('installation/')
  const [before] = [new Date(at)]
  pass(10_000)
  expect(await one.beat()).toMatchObject({ began: { why: 'missing', backTo: before }, waits: true })
  // there is no other one that could still run
  expect(await one.takeOver()).toBe('no')
  await beats(one, 1)
})

test('said by hand, because the object store came back too', async () => {
  const one = installation()
  await beats(one, 2)
  const backTo = new Date('2027-01-04T08:00:00Z')
  expect(await one.restoredByHand(backTo)).toEqual({ why: 'by_hand', areas: ['finance', 'sales'], backTo })
  expect(await one.beat()).toMatchObject({ began: null, waits: true })
  for (let n = 0; n < 4; n++) {
    pass(10_000)
    await one.beat()
  }
  expect(await one.takeOver()).toBe('no')
  await beats(one, 1)
})

test('an object store that does not answer: the beat fails, nothing is decided, and the next one goes on', async () => {
  let isAway: 'get' | 'put' | null = null
  const away = async () => Promise.reject(new Error('away'))
  const { objects } = t.store
  const shaky: ObjectStore = { kind: objects.kind, get: (key) => (isAway === 'get' ? away() : objects.get(key)), put: (key, bytes) => (isAway === 'put' ? away() : objects.put(key, bytes)), deleteUnder: (prefix) => objects.deleteUnder(prefix), check: () => objects.check() }
  const one = installation(Object.assign(Object.create(t.store) as Store, { objects: shaky }))
  // the very first mark is not written: the next start is no restore
  isAway = 'put'
  await expect(one.beat()).rejects.toThrow('away')
  isAway = null
  await beats(one, 2)
  for (const what of ['get', 'put', 'put'] as const) {
    isAway = what
    await expect(one.beat()).rejects.toThrow('away')
  }
  isAway = null
  await beats(one, 1)
  expect(await recoveries()).toEqual([])
})
