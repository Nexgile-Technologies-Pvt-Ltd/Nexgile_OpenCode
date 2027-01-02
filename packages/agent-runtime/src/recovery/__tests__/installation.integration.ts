/** Two databases that share an object store, as after a restore on another machine (SHP-2). */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { addChannelMessage, addChannelOffer, addOutside, addQuestion, getChannelOffer, keepChannelEvent, listOutside, listRecoveries, noteOutsideCode, type ObjectStore, openOutside, seeChannelPerson, setChannels, type Store, takeChannelEvent, takeChannelMessage } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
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
async function backup({ withRecoveries = false } = {}): Promise<() => Promise<void>> {
  const [row] = await sql`select to_jsonb(installation)::text as row from installation`
  const kept = withRecoveries ? ((await sql`select to_jsonb(r)::text as row from recoveries r`) as Array<{ row: string }>) : []
  return async () => {
    await sql`delete from recovery_questions`
    await sql`delete from recoveries`
    for (const { row } of kept) await sql`insert into recoveries select * from jsonb_populate_record(null::recoveries, ${row}::text::jsonb)`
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
  expect(await after.beat()).toEqual({ began: { why: 'older', areas: ['finance', 'sales'], backTo: backedUpAt }, lastBeatAt: backedUpAt, waits: true, life: expect.any(String), mark: null })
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

test('nothing that waited in a chat program is sent, because it may have been answered since the backup, and a link of that time leads nowhere', async () => {
  const before = installation()
  await beats(before, 2)
  const [now, soon, sealed] = [new Date(at), new Date(at + 60_000), { ciphertext: new Uint8Array([1]), keyId: 'k' }]
  await t.store.inArea('sales', async (tx) => {
    await setChannels(tx, ['chat'], now)
    await seeChannelPerson(tx, { id: 'mia', kind: 'chat', outsideId: 'T1/mia', name: 'Mia', privatePlace: 'dm', at: now })
    await keepChannelEvent(tx, { id: 'question', kind: 'chat', key: 'e1', place: 'dm', sealed, at: now })
    await addChannelMessage(tx, { id: 'answer', kind: 'chat', place: 'dm', key: 'a1', channelPersonId: 'mia', needsRole: true, sealed, at: now })
    await addChannelOffer(tx, { id: 'offer', channelPersonId: 'mia', tokenHash: 'hash', at: now, endsAt: soon })
  })
  const restore = await backup()
  await beats(before, 2)
  await restore()
  expect(await installation().beat()).toMatchObject({ began: { why: 'older' } })
  expect(await t.store.inArea('sales', async (tx) => [await takeChannelEvent(tx, soon, soon), await takeChannelMessage(tx, soon, soon), await getChannelOffer(tx, { tokenHash: 'hash' }, now)])).toEqual([null, null, null])
  expect(await sql`select (select result from channel_events) as asked, (select result from channel_messages) as answered, (select count(*)::int from channel_events where content is not null) as kept`).toEqual([{ asked: 'restored', answered: 'restored', kept: 0 }] as never)
  // the same event, sent a second time by the chat program, is still known
  expect(await t.store.inArea('sales', (tx) => keepChannelEvent(tx, { id: 'again', kind: 'chat', key: 'e1', place: 'dm', sealed, at: now }))).toBe(false)
})

test('whoever was asked in a chat program is asked again, because an answer since the backup is lost and the old card may say that it is done', async () => {
  const before = installation()
  await beats(before, 2)
  const now = new Date(at)
  await t.store.inArea('sales', async (tx) => {
    await setChannels(tx, ['chat'], now)
    await seeChannelPerson(tx, { id: 'mia', kind: 'chat', outsideId: 'T1/mia', name: 'Mia', privatePlace: 'dm', at: now })
  })
  // shown and open, shown and answered before the backup, and one that no program has shown yet
  await sql`insert into people (id, issuer, subject, name, created_at) values ('mia', 'i', 'mia', 'Mia', ${now}) on conflict do nothing`
  for (const [id, round, state] of [['open', 2, 'open'], ['over', 1, 'closed'], ['new', 0, 'open']] as const) {
    await sql`insert into channel_cards (area_id, id, kind, channel_person_id, person_id, about, about_id, state, result, ended_at, wanted, round, tries, asked_at)
      values ('sales', ${id}, 'chat', 'mia', 'mia', 'approval', ${id}, ${state}, ${state === 'closed' ? 'answered' : null}, ${state === 'closed' ? now : null}, ${Math.max(round, 1)}, ${round}, 3, ${now})`
  }
  const restore = await backup()
  await beats(before, 2)
  await restore()
  expect(await installation().beat()).toMatchObject({ began: { why: 'older' } })
  const cards = () => sql`select id, wanted, round, tries, look_at = '-infinity' as due from channel_cards where area_id = 'sales' order by id`
  const asked = [{ id: 'new', wanted: 1, round: 0, tries: 3, due: null }, { id: 'open', wanted: 3, round: 2, tries: 0, due: true }, { id: 'over', wanted: 1, round: 1, tries: 3, due: null }]
  expect([...(await cards())]).toEqual(asked)
  // once for each restore, and not with each beat
  await installation().beat()
  expect([...(await cards())]).toEqual(asked)
})

test('what somebody outside had open is closed, and an old code is none: a link that was taken back since the backup would be good again', async () => {
  const before = installation()
  await beats(before, 2)
  await addTestRelease(t.store, 'finance')
  const runId = await addTestRun(t.store, 'finance')
  const now = new Date(at)
  await t.store.inArea('finance', async (tx) => {
    await addQuestion(tx, { id: 'question', runId, requestKey: 'ask', title: 't', request: { inline: {} }, role: 'operator', toPeople: null, standIn: null, about: null, askedAt: now, deadlineAt: now, endsAt: now, remindAt: now, remindStandInAt: null, lastStep: null, standInAskedAt: null })
    for (const [place, id] of ['jonas', 'eva'].entries()) {
      await addOutside(tx, { id, about: 'question', aboutId: 'question', place, at: now, endsAt: now, is: { link: { ciphertext: new Uint8Array([1]), keyId: 'k' }, remindAt: now } })
      await noteOutsideCode(tx, id, { hash: 'code', at: now, codes: 1, since: now })
    }
    await openOutside(tx, 'eva', { hash: 'session', until: now, at: now })
  })
  const restore = await backup()
  await beats(before, 2)
  await restore()
  expect(await installation().beat()).toMatchObject({ began: { why: 'older' } })
  expect(await t.store.inArea('finance', (tx) => listOutside(tx, 'question', 'question'))).toMatchObject(['jonas', 'eva'].map((id) => ({ id, state: 'asked', codeHash: null, sessionHash: null, sessionUntil: null })))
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
  expect(await readMark(t.store.objects)).toEqual({ life: await life(), known: [first], beat: 4 })
  await beats(after, 2)
  expect(await recoveries()).toHaveLength(1)
})

/** The other one counts as silent after that. */
async function waits(one: Installation, times: number): Promise<void> {
  for (let n = 0; n < times; n++) {
    pass(10_000)
    expect(await one.beat()).toMatchObject({ began: null, waits: true })
  }
}

test('it comes back once more to a moment in which no area was open: noticed each time, and once each time', async () => {
  const one = installation()
  await beats(one, 2)
  const [backedUpAt, first] = [new Date(at), await backup()]
  await beats(one, 1)
  await first()
  expect(await one.beat()).toMatchObject({ began: { why: 'older', backTo: backedUpAt } })
  await waits(one, 1)
  const second = await backup({ withRecoveries: true })
  await waits(one, 1)
  // the same backup three times: also after somebody else went on from it, and in a program that starts then
  for (let n = 0; n < 3; n++) {
    await second()
    pass(60_000)
    const { began } = await installation().beat()
    // nobody has compared the time since the first backup
    expect(began).toMatchObject({ why: 'older', areas: ['finance', 'sales'] })
    expect(await recoveries()).toMatchObject([{ why: 'older', beganAt: new Date(at), backTo: backedUpAt, openedAt: null }, { openedAt: new Date(at), openedBy: 'server:restored-again' }])
    await waits(one, 5)
  }
  expect(await one.takeOver()).toBe('no')
  await beats(one, 3)
  // and once more, now that an area was opened
  await second()
  expect(await one.beat()).toMatchObject({ began: { why: 'older' }, waits: true })
  await waits(one, 5)
  expect(await one.takeOver()).toBe('no')
  await beats(one, 2)
  expect(await recoveries()).toHaveLength(2)
})

test('it comes back to the moment right before the first area was opened, and to one in which some were open', async () => {
  const one = installation()
  await beats(one, 2)
  const first = await backup()
  await beats(one, 1)
  await first()
  await one.beat()
  await waits(one, 5)
  const closed = await backup({ withRecoveries: true })
  expect(await one.takeOver()).toBe('no')
  await beats(one, 1)
  const open = await backup({ withRecoveries: true })
  await beats(one, 1)
  await closed()
  expect(await one.beat()).toMatchObject({ began: { why: 'older' }, waits: true })
  await waits(one, 5)
  await open()
  expect(await one.beat()).toMatchObject({ began: { why: 'older' }, waits: true })
})

test('two copies of one backup that both wait: each counts for itself, and the one that is opened first stops the other', async () => {
  const second = await createTestStore()
  const secondSql = new SQL(second.ownerUrl, { max: 1 })
  try {
    const shared: Store = Object.assign(Object.create(second.store) as Store, { objects: t.store.objects })
    const old = installation()
    await beats(old, 2)
    const restore = await backup()
    await beats(old, 1)
    await restore()
    await old.beat()
    await waits(old, 1)
    const [row] = await sql`select to_jsonb(installation)::text as row from installation`
    await secondSql`insert into installation select * from jsonb_populate_record(null::installation, ${row.row}::text::jsonb)`
    await waits(old, 1)
    const copy = installation(shared)
    expect(await copy.beat()).toMatchObject({ began: { why: 'older' }, waits: true })
    for (let n = 0; n < 5; n++) {
      await waits(old, 1)
      expect(await copy.beat()).toMatchObject({ began: null, waits: true })
    }
    expect(await copy.takeOver()).toBe('no')
    await copy.beat()
    // the other one has done things since, so the first one begins anew
    expect(await old.beat()).toMatchObject({ began: { why: 'other' }, waits: true })
    for (let n = 0; n < 4; n++) {
      pass(10_000)
      expect(await copy.beat()).toMatchObject({ began: null, waits: false })
      expect(await old.beat()).toMatchObject({ began: null, waits: true })
    }
    expect(await old.takeOver()).toBe('yes')
  } finally {
    await secondSql.close()
    await second.drop()
  }
})

test('many programs notice another restore at the same time: one of them begins', async () => {
  const one = installation()
  await beats(one, 1)
  const first = await backup()
  await beats(one, 1)
  await first()
  await one.beat()
  await waits(one, 1)
  const second = await backup({ withRecoveries: true })
  await waits(one, 1)
  await second()
  const all = await Promise.all(Array.from({ length: 12 }, () => installation().beat()))
  expect(all.filter(({ began }) => began !== null)).toHaveLength(1)
  expect(all.every((beat) => beat.waits)).toBe(true)
  expect(await recoveries()).toHaveLength(2)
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

test('a new database with a used object store', async () => {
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

  // the marks of others are no proof that a store is ours
  await t.store.objects.deleteUnder('installation/')
  await expect(one.beat()).rejects.toThrow('is not the one that belongs to this database')
})

/** Everything of the installation, as the database holds it. */
const everything = async () => (await sql`select (select to_jsonb(i)::text from installation i) as installation, (select count(*)::int from recoveries) as recoveries`)[0]

test('an object store that was emptied, or another one: nothing begins and nothing is written, and with the right one it goes on', async () => {
  const one = installation()
  await one.assertOurs()
  // before the first beat there is nothing to miss
  expect(await readMark(t.store.objects)).toBeNull()
  // one beat is enough to miss it, however soon the program ends
  expect(await one.beat()).toMatchObject({ began: null, mark: 'installation/mark.json' })
  const mark = (await t.store.objects.get('installation/mark.json'))!
  const before = await everything()
  await t.store.objects.deleteUnder('installation/')
  for (const again of [one, installation()]) {
    pass(10_000)
    await expect(again.assertOurs()).rejects.toThrow('is not the one that belongs to this database')
    await expect(again.beat()).rejects.toThrow('is not the one that belongs to this database')
  }
  expect(await everything()).toEqual(before)
  expect(await readMark(t.store.objects)).toBeNull()

  await t.store.objects.put('installation/mark.json', mark)
  await one.assertOurs()
  await beats(one, 2)
  expect(await recoveries()).toEqual([])
})

test('an object store that is lost for good: somebody says so, and from then on the new one is missed too', async () => {
  const one = installation()
  await beats(one, 2)
  await t.store.objects.deleteUnder('installation/')
  expect(await one.restoredByHand(null)).toMatchObject({ why: 'by_hand', areas: ['finance', 'sales'] })
  await one.assertOurs()
  const { mark } = await one.beat()
  expect(mark).toBe(`installation/waiting/${await life()}.json`)
  expect(await one.beat()).toMatchObject({ began: null, waits: true, mark })
  await one.assertOurs()

  // while the areas wait, its own mark shows that it is the same store
  const own = (await t.store.objects.get(mark!))!
  await t.store.objects.deleteUnder('installation/')
  await expect(one.assertOurs()).rejects.toThrow('is not the one')
  await expect(one.beat()).rejects.toThrow('is not the one')
  await t.store.objects.put(mark!, own)
  for (let n = 0; n < 4; n++) {
    pass(10_000)
    await one.beat()
  }
  expect(await one.takeOver()).toBe('no')
  await one.assertOurs()
  expect(await one.beat()).toMatchObject({ began: null, waits: false, mark: 'installation/mark.json' })
  await t.store.objects.deleteUnder('installation/')
  await expect(one.beat()).rejects.toThrow('is not the one')
})

test('several programs begin at the same moment on an empty database: none of them misses a mark that another one is about to write', async () => {
  for (let round = 0; round < 15; round++) {
    await sql`delete from installation`
    await t.store.objects.deleteUnder('installation/')
    const all = await Promise.all(Array.from({ length: 6 }, async () => (await installation().assertOurs(), installation().beat())))
    expect(all.every(({ began }) => began === null)).toBe(true)
  }
  expect(await recoveries()).toEqual([])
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
  const shaky: ObjectStore = { kind: objects.kind, get: (key) => (isAway === 'get' ? away() : objects.get(key)), put: (key, bytes) => (isAway === 'put' ? away() : objects.put(key, bytes)), delete: (key) => objects.delete(key), deleteUnder: (prefix) => objects.deleteUnder(prefix), check: () => objects.check() }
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
  // what has begun is told also when nothing can be written in that moment
  const restore = await backup()
  await beats(one, 1)
  await restore()
  isAway = 'put'
  expect(await one.beat()).toMatchObject({ began: { why: 'older' }, waits: true })
  await expect(one.beat()).rejects.toThrow('away')
  isAway = null
  expect(await one.beat()).toMatchObject({ began: null, waits: true })
  expect(await recoveries()).toHaveLength(1)
  // nor is the first mark missed that could not be written when an area was opened
  const waiting = `installation/waiting/${await life()}.json`
  const own = (await objects.get(waiting))!
  await objects.deleteUnder('installation/')
  await objects.put(waiting, own)
  for (let n = 0; n < 4; n++) {
    pass(10_000)
    await one.beat()
  }
  isAway = 'put'
  await expect(one.takeOver()).rejects.toThrow('away')
  isAway = null
  await one.assertOurs()
  await beats(one, 2)
  expect(await readMark(objects)).toMatchObject({ life: await life() })
})
