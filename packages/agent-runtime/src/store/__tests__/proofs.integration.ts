/** What the record of an area held on each day, and how its people and keys stand (GRD-1), in a real database. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { AREA_FACT_IDS, type AreaFactId, PROOF_IDS, PROOFS, PROOFS_WITH_EXCEPTIONS } from '@nexgile/agent-spec/content-rules'
import {
  countOpenDays, countProofDays, countProofs, deleteOldProofDays, lastChanges, listAreaChanges, listExceptions, listProofDays, listUntoldProofDays, markProofDaysTold, noteFactsOfDay, noteSettingsFile, type ProofDay, readAreaFacts,
} from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let run: string
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  await addTestRelease(t.store, 'finance')
  run = await addTestRun(t.store, 'finance', { id: 'run-1' })
  await addTestRun(t.store, 'sales', { id: 'run-of-sales' })
})
afterAll(async () => {
  await owner?.end()
  await t?.drop()
})
beforeEach(async () => {
  for (const table of ['run_events', 'approvals', 'proof_days', 'troubles', 'record_lists', 'sign_ins', 'access_keys', 'secrets', 'area_roles', 'people']) await owner`delete from ${owner(table)}`
  await owner`delete from area_events`
  await owner`update areas set time_zone = 'UTC', settings_file = null`
})

const D = 'a'.repeat(64)
let events = 0
const event = async (type: string, at: string, details: object = {}, { area = 'finance' }: { area?: string } = {}) => {
  events++
  const of = area === 'finance' ? run : 'run-of-sales'
  const [{ n }] = await owner`select coalesce(max(number), 0) + 1 as n from run_events where area_id = ${area} and run_id = ${of}`
  await owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
    values (${area}, ${of}, ${n}, ${`k${events}`}, ${new Date(at)}, ${type}, 1, 'system', 'x', ${JSON.stringify(details)}::text::jsonb, ${n > 1 ? D : null}, ${D})`
  return Number(n)
}
const areaEvent = async (type: string, at: string, details: object = {}, by: { kind: string; id: string | null } = { kind: 'system', id: null }) => {
  const [{ n }] = await owner`select coalesce(max(number), 0) + 1 as n from area_events where area_id = 'finance'`
  await owner`insert into area_events (area_id, number, type, v, actor_kind, actor_id, at, details, previous_digest, digest)
    values ('finance', ${n}, ${type}, 1, ${by.kind}, ${by.id}, ${new Date(at)}, ${JSON.stringify(details)}::text::jsonb, ${n > 1 ? D : null}, ${D})`
  return Number(n)
}
const person = async (id: string, roles: string[], { seen = '2027-01-01T00:00:00Z', since = '2026-06-01T00:00:00Z', closed = null as string | null, name = `Person ${id}` } = {}) => {
  await owner`insert into people (id, issuer, subject, name, created_at, last_seen_at, deactivated_at) values (${id}, 'x', ${id}, ${name}, ${new Date(since)}, ${seen === '' ? null : new Date(seen)}, ${closed && new Date(closed)})`
  for (const role of roles) await owner`insert into area_roles (area_id, person_id, role, source, given_at) values ('finance', ${id}, ${role}, 'hand', ${new Date(since)})`
}
const signIn = (id: string, who: string, at: string) => owner`insert into sign_ins (id, person_id, token_hash, started_at, checked_at, last_seen_at, ends_at) values (${id}, ${who}, ${id}, ${new Date(at)}, ${new Date(at)}, ${new Date(at)}, ${new Date(Date.parse(at) + 3_600_000)})`
const approval = (key: string, state = 'given') => owner`
  insert into approvals (area_id, id, run_id, request_key, digest, request, role, state, created_at, ends_at, ended_at, next_at, used_by)
  values ('finance', ${`ask-${key}`}, ${run}, ${key}, ${key}, '{}', 'clerk', ${state}, ${new Date('2027-01-04T08:00:00Z')}, ${new Date('2027-02-04T08:00:00Z')}, ${state === 'open' ? null : new Date('2027-01-04T09:00:00Z')}, ${state === 'open' ? new Date('2027-01-05T09:00:00Z') : null}, ${state === 'used' ? key : null})`

const span = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) })
const THE_4TH = span('2027-01-04T00:00:00Z', '2027-01-05T00:00:00Z')
const inArea = <T>(work: Parameters<typeof t.store.inArea<T>>[1], area = 'finance'): Promise<T> => t.store.inArea(area, work)
const days = (): Promise<ProofDay[]> => t.store.asAdministrator((tx) => listUntoldProofDays(tx, 1000))

describe('how many events of each kind a time had', () => {
  test('an empty day has every kind, each with nothing, and only what can be wrong has a number of exceptions', async () => {
    const counts = await inArea((tx) => countProofs(tx, THE_4TH))
    expect(Object.keys(counts).sort()).toEqual([...PROOF_IDS].sort())
    for (const kind of PROOF_IDS) expect(counts[kind], kind).toEqual([0, PROOFS_WITH_EXCEPTIONS.some((one) => one === kind) ? 0 : null])
  })

  test('each type of event counts for its kinds, on its day alone, and those of another area do not', async () => {
    const types = [...new Set(Object.values(PROOFS).flat())]
    for (const type of types) {
      await event(type, '2027-01-04T00:00:00Z')
      await event(type, '2027-01-04T23:59:59.999Z')
      await event(type, '2027-01-03T23:59:59.999Z')
      await event(type, '2027-01-05T00:00:00Z')
      await event(type, '2027-01-04T12:00:00Z', {}, { area: 'sales' })
    }
    const counts = await inArea((tx) => countProofs(tx, THE_4TH))
    for (const kind of PROOF_IDS) expect(counts[kind]![0], kind).toBe(2 * PROOFS[kind].length)
    expect((await inArea((tx) => countProofs(tx, THE_4TH), 'sales')).runs![0]).toBe(PROOFS.runs.length)
  })

  test('texts: one that could not be looked at whole and went on is an exception, and one that was refused is none', async () => {
    const gap = { kind: 'outside_check_failed', count: 1, paths: [''] }
    const at = '2027-01-04T10:00:00Z'
    await event('content.checked', at, { verdict: 'pass', gaps: [] })
    const passed = await event('content.checked', at, { verdict: 'pass', gaps: [gap] })
    await event('content.checked', at, { verdict: 'refuse', gaps: [gap] })
    const asked = await event('content.checked', '2027-01-04T11:00:00Z', { verdict: 'ask', gaps: [{ ...gap, kind: 'picture' }] })
    await event('content.checked', at, { verdict: 'pass' })
    expect((await inArea((tx) => countProofs(tx, THE_4TH))).texts).toEqual([5, 2])
    expect((await inArea((tx) => listExceptions(tx, THE_4TH))).map(({ kind, runId, number, about }) => [kind, runId, number, (about as Array<{ kind: string }>)[0]!.kind])).toEqual([['texts', run, asked, 'picture'], ['texts', run, passed, 'outside_check_failed']])
  })

  test('approvals: an action that somebody was asked about, and that was done without their yes, is one; nothing else is', async () => {
    const at = (minute: number) => `2027-01-04T10:${String(minute).padStart(2, '0')}:00Z`
    // nobody was asked
    await event('action.done', at(0), { requestKey: 'free' })
    // asked, yes, done
    await approval('with-yes', 'used')
    await event('approval.said', at(1), { requestKey: 'with-yes' })
    await event('approval.decided', at(1), { requestKey: 'with-yes', result: 'given' })
    await event('action.done', at(2), { requestKey: 'with-yes' })
    expect((await inArea((tx) => countProofs(tx, THE_4TH))).approvals).toEqual([1, 0])
    // a no, no answer at all, a yes that came later, and a yes for another action
    await approval('with-no', 'refused')
    await event('approval.decided', at(3), { requestKey: 'with-no', result: 'refused' })
    await event('action.done', at(4), { requestKey: 'with-no' })
    await approval('open', 'open')
    await event('action.done', at(5), { requestKey: 'open' })
    await approval('late', 'used')
    await event('action.done', at(6), { requestKey: 'late' })
    await event('approval.decided', at(7), { requestKey: 'late', result: 'given' })
    expect((await inArea((tx) => countProofs(tx, THE_4TH))).approvals).toEqual([1, 3])
    expect((await inArea((tx) => listExceptions(tx, THE_4TH, { kind: 'approvals' }))).map(({ about }) => about)).toEqual(['late', 'open', 'with-no'])
  })

  test('faults, releases, settings, lists and sign-ins: what is an exception in each', async () => {
    const at = '2027-01-04T10:00:00Z'
    await event('action.unknown', at, { requestKey: 'r-1' })
    await areaEvent('release.activated', at, { release: 'fine' })
    await areaEvent('release.activated', at, { release: 'not', tests: ['no_report'] })
    await areaEvent('setting.changed', at, { name: 'content' })
    await areaEvent('settings_file.changed', at, { changed: ['session_hours'] })
    await owner`insert into record_lists (area_id, number, at, run_count, area_event_number, digest, key_id, signature) values ('finance', 1, ${new Date(at)}, 0, 0, ${D}, 'k', 'x')`
    await owner`insert into troubles (area_id, id, code, about, message, first_at, last_at) values ('finance', ${D}, 'record.wrong', ${JSON.stringify({ run, problem: 'changed', number: '3' })}::text::jsonb, 'x', ${new Date(at)}, ${new Date(at)})`
    await owner`insert into troubles (area_id, id, code, about, message, first_at, last_at) values ('finance', ${'b'.repeat(64)}, 'record.not_kept', '{}', 'x', ${new Date(at)}, ${new Date(at)})`
    await person('ada', ['administrator'])
    await person('max', ['operator'], { closed: '2027-01-04T09:00:00Z' })
    await person('of-nobody', [])
    await signIn('s-1', 'ada', at)
    await signIn('s-2', 'max', '2027-01-04T08:00:00Z')
    await signIn('s-3', 'max', at)
    await signIn('s-4', 'of-nobody', at)
    const counts = await inArea((tx) => countProofs(tx, THE_4TH))
    expect([counts.faults, counts.releases, counts.settings, counts.lists, counts.sign_ins]).toEqual([[1, 1], [2, 1], [2, 1], [1, 1], [3, 1]])
    const listed = await inArea((tx) => listExceptions(tx, THE_4TH))
    expect(listed.map(({ kind, about }) => [kind, about])).toEqual([['sign_ins', 'Person max'], ['settings', ['session_hours']], ['releases', { package: null, version: null, tests: ['no_report'] }], ['lists', 'changed'], ['faults', 'r-1']])
    expect(listed.find(({ kind }) => kind === 'lists')).toMatchObject({ runId: run, number: 3 })
  })

  test('the list goes on page by page, also where many happened at one moment', async () => {
    for (let n = 0; n < 7; n++) await event('action.unknown', '2027-01-04T10:00:00Z', { requestKey: `r-${n}` })
    for (let n = 0; n < 4; n++) await areaEvent('settings_file.changed', '2027-01-04T10:00:00Z', { changed: [`f-${n}`] })
    const seen: string[] = []
    let before: Awaited<ReturnType<typeof listExceptions>>[number] | undefined
    for (;;) {
      const page = await inArea((tx) => listExceptions(tx, THE_4TH, { limit: 3, ...(before && { before }) }))
      if (page.length === 0) break
      seen.push(...page.map(({ about }) => String(about)))
      before = page.at(-1)
    }
    expect([seen.length, new Set(seen).size]).toEqual([11, 11])
  })
})

describe('the days', () => {
  const noted = (now: string, facts: Partial<Record<AreaFactId, number | null>> = { administrators: 2 }) => inArea((tx) => noteFactsOfDay(tx, new Date(now), facts))
  const count = (now: string) => inArea((tx) => countOpenDays(tx, new Date(now)))

  test('nothing is counted before somebody has noted a first day', async () => {
    await event('run.started', '2027-01-04T10:00:00Z')
    expect(await count('2027-01-05T10:00:00Z')).toEqual({ days: 0, isMore: false })
    expect(await days()).toEqual([])
  })

  test('today and what is not over for good are counted again, a day that is over never', async () => {
    await noted('2027-01-04T08:00:00Z')
    await event('run.started', '2027-01-04T09:00:00Z')
    await count('2027-01-04T10:00:00Z')
    const [first] = await days()
    expect(first).toMatchObject({ area: 'finance', day: '2027-01-04', isWhole: false, facts: { administrators: [2, 2] } })
    expect(first!.counts!.runs).toEqual([1, null])
    // the same once more changes nothing, so nothing is told again
    await count('2027-01-04T11:00:00Z')
    expect((await days())[0]!.version).toBe(first!.version)
    await event('run.started', '2027-01-04T23:59:00Z')
    // five minutes after midnight somebody may still write down what happened before it
    await count('2027-01-05T00:05:00Z')
    expect((await days()).map(({ day, isWhole, counts }) => [day, isWhole, counts!.runs])).toEqual([['2027-01-04', false, [2, null]], ['2027-01-05', false, [0, null]]])
    await count('2027-01-05T01:00:00Z')
    expect((await days()).map(({ day, isWhole }) => [day, isWhole])).toEqual([['2027-01-04', true], ['2027-01-05', false]])
    await event('run.started', '2027-01-04T12:00:00Z')
    await count('2027-01-05T02:00:00Z')
    expect((await days())[0]!.counts!.runs).toEqual([2, null])
  })

  test('days on which no program worked are counted afterwards, and say that nobody looked at the settings', async () => {
    await noted('2027-01-04T08:00:00Z')
    await event('role.given', '2027-01-06T09:00:00Z')
    await noted('2027-01-08T08:00:00Z')
    await count('2027-01-08T08:00:00Z')
    expect((await days()).map(({ day, facts, isWhole }) => [day, facts !== null, isWhole])).toEqual([['2027-01-04', true, true], ['2027-01-05', false, true], ['2027-01-06', false, true], ['2027-01-07', false, true], ['2027-01-08', true, false]])
  })

  test('after a year away the days come in pieces, the oldest first', async () => {
    await noted('2026-01-04T08:00:00Z')
    let rounds = 1
    while ((await count('2027-01-04T08:00:00Z')).isMore) rounds++
    expect([(await days()).length, rounds]).toEqual([366, 10])
  })

  test('a day is that of the area, with 23 hours in spring and 25 in autumn', async () => {
    await owner`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
    await noted('2027-03-27T12:00:00Z')
    // the 28th of March begins at 23:00 UTC of the day before and ends at 22:00 UTC
    for (const at of ['2027-03-27T22:59:59Z', '2027-03-27T23:00:00Z', '2027-03-28T21:59:59Z', '2027-03-28T22:00:00Z']) await event('stop.set', at)
    await count('2027-03-29T12:00:00Z')
    expect((await days()).map(({ day, counts }) => [day, counts!.stops![0]])).toEqual([['2027-03-27', 1], ['2027-03-28', 2], ['2027-03-29', 1]])
    await owner`delete from proof_days`
    await noted('2027-10-31T12:00:00Z')
    for (const at of ['2027-10-30T21:59:59Z', '2027-10-30T22:00:00Z', '2027-10-31T22:59:59Z', '2027-10-31T23:00:00Z']) await event('stop.set', at)
    await count('2027-11-01T12:00:00Z')
    expect((await days()).map(({ day, counts }) => [day, counts!.stops![0]])).toEqual([['2027-10-31', 2], ['2027-11-01', 1]])
  })

  test('the counts of several days: those that are over as they were noted, the others from the record, each day once', async () => {
    await owner`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
    // the 1st of January begins at 23:00 UTC of the day before
    const each = ['2026-12-31T22:59:59Z', '2026-12-31T23:00:00Z', '2027-01-02T12:00:00Z', '2027-01-03T22:59:59Z', '2027-01-04T10:00:00Z', '2027-01-05T22:59:59.999Z', '2027-01-05T23:00:00Z']
    for (const at of each) await event('run.started', at)
    await event('action.unknown', '2027-01-04T10:00:00Z', { requestKey: 'r' })
    const sum = async (from: string, to: string) => (await inArea((tx) => countProofDays(tx, { from, to })))
    const before = [await sum('2027-01-01', '2027-01-05'), await sum('2027-01-04', '2027-01-04'), await sum('2026-12-31', '2027-01-06')]
    expect(before.map(({ runs, faults, approvals }) => [runs, faults, approvals])).toEqual([[[5, null], [1, 1], [0, 0]], [[1, null], [1, 1], [0, 0]], [[7, null], [1, 1], [0, 0]]])
    await noted('2027-01-03T08:00:00Z')
    await count('2027-01-05T12:00:00Z')
    expect((await inArea((tx) => listProofDays(tx, { from: '2027-01-01', to: '2027-01-05' }))).map(({ day, isWhole }) => [day, isWhole])).toEqual([['2027-01-03', true], ['2027-01-04', true], ['2027-01-05', false]])
    expect([await sum('2027-01-01', '2027-01-05'), await sum('2027-01-04', '2027-01-04'), await sum('2026-12-31', '2027-01-06')]).toEqual(before)
    // the time of the record is over, and its days keep their numbers
    await owner`delete from run_events`
    expect((await sum('2027-01-01', '2027-01-05')).runs).toEqual([2, null])
    expect((await inArea((tx) => countProofDays(tx, { from: '2027-01-01', to: '2027-01-05' }), 'sales')).runs).toEqual([0, null])
  })

  test('two programs that count at the same moment write the same numbers', async () => {
    await noted('2027-01-04T08:00:00Z')
    for (let n = 0; n < 20; n++) await event('run.started', '2027-01-04T09:00:00Z')
    await Promise.all(Array.from({ length: 8 }, () => count('2027-01-04T10:00:00Z')))
    expect((await days()).map(({ day, counts }) => [day, counts!.runs])).toEqual([['2027-01-04', [20, null]]])
  })

  test('are told until Studio has them: what changes meanwhile is told again', async () => {
    await noted('2027-01-04T08:00:00Z')
    const told = await days()
    await noted('2027-01-04T09:00:00Z', { administrators: 1 })
    await t.store.asAdministrator((tx) => markProofDaysTold(tx, told))
    const [again] = await days()
    expect(again!.facts).toEqual({ administrators: [1, 2] })
    await t.store.asAdministrator((tx) => markProofDaysTold(tx, [again!]))
    expect(await days()).toEqual([])
    // the least and the most of the day stand there already
    await noted('2027-01-04T10:00:00Z', { administrators: 2 })
    expect(await days()).toEqual([])
    expect(await t.store.asAdministrator((tx) => deleteOldProofDays(tx, '2027-01-04'))).toBe(0)
    expect(await t.store.asAdministrator((tx) => deleteOldProofDays(tx, '2027-01-05'))).toBe(1)
  })

  test('the least and the most: "without end" is more than each number, and a number that is asked for later begins then', async () => {
    const see = async (facts: Parameters<typeof noted>[1]) => {
      await noted('2027-01-04T08:00:00Z', facts)
      return (await days())[0]!.facts
    }
    expect(await see({ record_days: 365 })).toEqual({ record_days: [365, 365] })
    expect(await see({ record_days: null })).toEqual({ record_days: [365, null] })
    expect(await see({ record_days: 30, idle_minutes: null })).toEqual({ record_days: [30, null], idle_minutes: [null, null] })
    expect(await see({ idle_minutes: 15 })).toEqual({ record_days: [30, null], idle_minutes: [15, null] })
    expect(await see({ record_days: 0 })).toEqual({ record_days: [0, null], idle_minutes: [15, null] })
  })
})

describe('who changed what', () => {
  const listed = (types: string[], more: Partial<Parameters<typeof listAreaChanges>[2]> = {}, of = THE_4TH) => inArea((tx) => listAreaChanges(tx, of, { types, ...more }))

  test('the newest first, with the names of who did it and of whom it is about, in its time alone', async () => {
    await person('ada', ['administrator'], { name: 'Ada Okoro' })
    await person('max', [], { name: 'Max Bauer' })
    await owner`insert into access_keys (area_id, id, name, key_hash, key_start, role, created_by, created_at, ends_at) values ('finance', 'k-1', 'Nightly import', 'h', 'x', 'auditor', 'ada', ${new Date('2027-01-01')}, ${new Date('2027-04-01')})`
    const by = { kind: 'person', id: 'ada' }
    await areaEvent('role.given', '2027-01-03T23:59:59.999Z', { person: 'max', role: 'operator' }, by)
    await areaEvent('role.given', '2027-01-04T00:00:00Z', { person: 'max', role: 'operator', reason: 'New here' }, by)
    await areaEvent('key.revoked', '2027-01-04T10:00:00Z', { id: 'k-1' }, { kind: 'access_key', id: 'k-1' })
    await areaEvent('role.taken', '2027-01-04T11:00:00Z', { person: 'nobody-knows', role: 'operator' }, { kind: 'person', id: 'nobody-knows' })
    await areaEvent('person.away', '2027-01-04T10:30:00Z', { person: 'max' }, by)
    await areaEvent('stop.set', '2027-01-04T11:30:00Z')
    await areaEvent('role.taken', '2027-01-05T00:00:00Z', { person: 'max', role: 'operator' }, by)
    expect((await listed(['role.given', 'role.taken', 'key.revoked', 'person.away'])).map(({ type, actor, actorName, aboutName, details }) => [type, actor.kind, actorName, aboutName, details.reason ?? null])).toEqual([
      ['role.taken', 'person', null, null, null], ['person.away', 'person', 'Ada Okoro', 'Max Bauer', null], ['key.revoked', 'access_key', 'Nightly import', 'Nightly import', null], ['role.given', 'person', 'Ada Okoro', 'Max Bauer', 'New here'],
    ])
    expect(await inArea((tx) => listAreaChanges(tx, THE_4TH, { types: ['role.given'] }), 'sales')).toEqual([])
    expect(await listed([])).toEqual([])
  })

  test('page by page, also where many happened at one moment and in several kinds', async () => {
    for (let n = 0; n < 9; n++) await areaEvent(['setting.changed', 'key.created', 'role.given'][n % 3]!, `2027-01-04T10:0${Math.floor(n / 4)}:00Z`, { n })
    const seen: unknown[] = []
    let before: Awaited<ReturnType<typeof listed>>[number] | undefined
    for (;;) {
      const page = await listed(['setting.changed', 'key.created', 'role.given'], { limit: 2, ...(before && { before }) })
      if (page.length === 0) break
      seen.push(...page.map(({ details }) => details.n))
      before = page.at(-1)
    }
    expect(seen).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0])
  })
})

describe('how people and keys stand', () => {
  const NOW = new Date('2027-01-04T12:00:00Z')
  const facts = (now = NOW) => inArea((tx) => readAreaFacts(tx, { now, keyName: 'test', unusedDays: 90 }))
  const key = (id: string, { made = '2027-01-01', ends = '2027-04-01', used = null as string | null, revoked = null as string | null, area = 'finance', client = null as string | null } = {}) => owner`
    insert into access_keys (area_id, id, name, key_hash, key_start, role, created_by, created_at, ends_at, last_used_at, revoked_at, client_id)
    values (${area}, ${id}, ${id}, ${`${area} ${id}`}, 'x', ${client ? 'caller' : 'auditor'}, 'ada', ${new Date(made)}, ${new Date(ends)}, ${used && new Date(used)}, ${revoked && new Date(revoked)}, ${client})`

  test('an area with nobody and nothing', async () => {
    expect(await facts()).toEqual({ record_days: null, key_age_days: 0, secret_age_days: 0, access_key_days: 0, unused_keys: 0, unused_people: 0, people_away_days: 0, administrators: 0, mixed_duties: 0, requests_late: 0, clock_off_seconds: expect.any(Number) })
    // each of them is a number that a rule can ask for
    for (const fact of Object.keys(await facts())) expect(AREA_FACT_IDS).toContain(fact as AreaFactId)
  })

  test('people: administrators, those who check what they do themselves, and those who have not come for 90 days', async () => {
    await person('ada', ['administrator', 'operator'])
    await person('lea', ['administrator', 'auditor'])
    await person('max', ['auditor', 'approver'])
    await person('tim', ['builder', 'auditor'], { seen: '2026-10-06T11:59:59Z' })
    // exactly 90 days, somebody who never came and has the role since yesterday, and somebody who never came at all
    await person('ida', ['operator'], { seen: '2026-10-06T12:00:00Z' })
    await person('new', ['operator'], { seen: '', since: '2027-01-03T00:00:00Z' })
    await person('never', ['operator'], { seen: '' })
    await person('gone', ['administrator', 'auditor'], { closed: '2026-12-01T00:00:00Z', seen: '2026-01-01T00:00:00Z' })
    expect(await facts()).toMatchObject({ administrators: 2, mixed_duties: 2, unused_people: 2, people_away_days: 217 })
    expect(await inArea((tx) => readAreaFacts(tx, { now: NOW, keyName: 'test', unusedDays: 90 }), 'sales')).toMatchObject({ administrators: 0, mixed_duties: 0, unused_people: 0, people_away_days: 0 })
  })

  test('access keys: the longest life of those that still work, and those that nobody uses', async () => {
    await key('used', { used: '2027-01-03' })
    await key('long', { made: '2026-09-01', ends: '2027-09-01' })
    await key('over', { made: '2025-06-01', ends: '2026-06-01' })
    await key('revoked', { made: '2026-08-01', ends: '2027-08-02', revoked: '2026-09-01' })
    await key('token', { made: '2026-08-01', ends: '2027-08-02', client: 'https://client.example.com' })
    await key('of-sales', { made: '2026-08-01', ends: '2027-08-02', area: 'sales' })
    expect(await facts()).toMatchObject({ access_key_days: 365, unused_keys: 1 })
  })

  test('the age of what somebody typed in, and of the key that encrypts', async () => {
    const secret = (name: string, at: string, source = 'stored') => owner`insert into secrets (area_id, name, source, reference, ciphertext, key_id, changed_by, changed_at) values ('finance', ${name}, ${source}, ${source === 'stored' ? null : 'X'}, ${source === 'stored' ? 'x' : null}::text::bytea, ${source === 'stored' ? 'test' : null}, 'ada', ${new Date(at)})`
    await secret('desk', '2026-12-04T13:00:00Z')
    await secret('shop', '2026-06-04T12:00:00Z')
    // the vault of the company renews its own
    await secret('of-a-vault', '2020-01-01T00:00:00Z', 'vault')
    await owner`insert into encryption_keys (name, mark, known_since, in_use_since) values ('test', ${'0'.repeat(16)}, ${new Date('2025-01-01')}, ${new Date('2026-01-04T12:00:00Z')}), ('older', ${'1'.repeat(16)}, ${new Date('2020-01-01')}, ${new Date('2020-01-01')})`
    expect(await facts()).toMatchObject({ secret_age_days: 214, key_age_days: 365 })
    // and the token of a bot
    await owner`insert into channels (area_id, kind, state_at) values ('finance', 'slack', now()) on conflict do nothing`
    await owner`insert into channel_secrets (area_id, kind, name, ciphertext, key_id, changed_by, changed_at) values ('finance', 'slack', 'bot_token', 'x'::text::bytea, 'test', 'ada', ${new Date('2026-05-04T12:00:00Z')})`
    expect(await facts()).toMatchObject({ secret_age_days: 245 })
    await owner`delete from channel_secrets`
    await owner`delete from encryption_keys`
  })

  test('for how long the record stays: what the settings say now, also in the week in which the longer time of before holds', async () => {
    await areaEvent('records.days_set', '2027-01-01T00:00:00Z', { days: 400 })
    expect((await facts()).record_days).toBe(400)
    await areaEvent('records.days_set', '2027-01-04T00:00:00Z', { days: 30 })
    expect((await facts()).record_days).toBe(30)
    await areaEvent('records.days_set', '2027-01-04T01:00:00Z', { days: null })
    expect((await facts()).record_days).toBeNull()
  })

  test('the clock of a program that is five minutes slow', async () => {
    expect((await facts(new Date(Date.now() - 300_000))).clock_off_seconds).toBeGreaterThanOrEqual(300)
    expect((await facts(new Date())).clock_off_seconds).toBeLessThanOrEqual(2)
  })
})

describe('who changed something last', () => {
  test('the newest of the types, or of a setting on a page, with the name of the person', async () => {
    await person('ada', ['administrator'], { name: 'Ada Example' })
    await areaEvent('settings_file.changed', '2027-01-01T00:00:00Z')
    const page = await areaEvent('setting.changed', '2027-01-02T00:00:00Z', { name: 'alerts.failed' }, { kind: 'person', id: 'ada' })
    await areaEvent('setting.changed', '2027-01-03T00:00:00Z', { name: 'alertsOfOthers' }, { kind: 'person', id: 'ada' })
    const role = await areaEvent('role.taken', '2027-01-03T00:00:00Z', { person: 'max' }, { kind: 'person', id: 'nobody-knows' })
    const groups = { alerts: { types: ['settings_file.changed'], settings: ['alerts', 'parts.alerts'] }, roles: { types: ['role.given', 'role.taken'] }, file: { types: ['settings_file.changed'] }, keys: { types: ['key.created'] }, budgets: { types: [], settings: ['budgets'] } }
    const changes = await inArea((tx) => lastChanges(tx, groups))
    expect(Object.fromEntries([...changes].map(([key, { number, name, actor, type }]) => [key, [number, type, name, actor.kind]]))).toEqual({
      alerts: [page, 'setting.changed', 'Ada Example', 'person'], roles: [role, 'role.taken', null, 'person'], file: [1, 'settings_file.changed', null, 'system'],
    })
    expect(await inArea((tx) => lastChanges(tx, {}))).toEqual(new Map())
  })

  test('the settings file: the first one is no change, the same one neither, and of two programs that begin with a new one, one says it', async () => {
    const note = (digest: string, session_hours: number) => inArea((tx) => noteSettingsFile(tx, { digest, numbers: { session_hours, record_days: null } }))
    expect(await note('one', 12)).toBeNull()
    expect(await note('one', 12)).toBeNull()
    const both = await Promise.all([note('two', 24), note('two', 24), note('two', 24)])
    expect(both.filter((before) => before !== null)).toEqual([{ digest: 'one', numbers: { session_hours: 12, record_days: null } }])
    expect((await note('one', 12))?.numbers.session_hours).toBe(24)
  })
})
