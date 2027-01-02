/**
 * The numbers above the audit log (SEE-6): each is the number of rows of the list with the same filters, whatever part of the log is counted ahead, sealed only,
 * not even sealed, or half taken away by the retention.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { AUDIT_KINDS, type AuditKind, type AuditOverview } from '@nexgile/platform-client'
import { platformTestDb, type PlatformTestDb } from '../../../../test/helpers/platform-db.ts'
import { retainChain } from '../../jobs.ts'
import { kindOf } from '../../kinds.ts'
import { sealAll } from '../../sealer.ts'
import { type AuditFilters, listAuditEvents } from '../../search.ts'
import { countAll, countBatch } from '../counting.ts'
import { type Asked, readOverview } from '../numbers.ts'
import { DAY, dice, type Event, HOUR, madeOrg, person, write } from './log.ts'

const NOW = new Date('2027-01-15T09:40:00Z')
let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
}, 60_000)
afterAll(async () => t?.drop())

const NONE: AuditFilters = { from: '', to: null, actorType: null, actorId: null, targetType: null, targetId: null, outcome: null, actions: [], kind: null }
const ACTIONS = ['org.updated', 'member.role_changed', 'member.removed', 'secret.created', 'auth.sign_in.succeeded', 'api_token.created', 'studio.project.described', 'audit.exported', 'authz.denied', 'specs.document.read', 'old.thing_done']
const TARGETS = ['organization', 'user', 'secret', 'studio_project', 'studio_runtime', 'spec_document', 'workspace', 'repository', 'session', 'api_token', 'knowledge_file', null]
const ZONES = ['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland']

type Row = Event & { type: NonNullable<Event['type']>; actor: string | null; action: string; target: string | null; targetId: string | null; outcome: NonNullable<Event['outcome']> }

function randomLog(seed: number, count: number, { days, until = NOW }: { days: number; until?: Date }): Row[] {
  const d = dice(seed)
  const people = Array.from({ length: 7 }, () => Bun.randomUUIDv7())
  const tokens = Array.from({ length: 3 }, () => Bun.randomUUIDv7())
  const things = Array.from({ length: 9 }, () => Bun.randomUUIDv7())
  return Array.from({ length: count }, (): Row => {
    const type = d.one(['user', 'user', 'user', 'user', 'api_token', 'system', 'runner', 'anonymous'] as const)
    const target = d.one(TARGETS)
    return {
      at: new Date(until.getTime() - Math.floor(d.next() ** 2 * days * DAY)), type, action: d.one(ACTIONS), target, outcome: d.one(['success', 'success', 'success', 'success', 'denied', 'failure'] as const),
      actor: type === 'user' ? d.one(people) : type === 'api_token' ? d.one(tokens) : type === 'runner' ? d.one(['runner-1', people[0]!]) : null, targetId: target === null ? null : d.one(things),
    }
  }).sort((a, b) => a.at.getTime() - b.at.getTime() + (d.maybe(0.05) ? d.below(4) - 2 : 0) * HOUR)
}

/** What a workspace wrote in the name of somebody is theirs, whichever way the filter names them. */
const isOne = (type: string | null) => type === 'user' || type === 'runner'
const fits = (row: Row, f: AuditFilters): boolean =>
  (f.kind === null || kindOf(row.action) === f.kind) && (f.actorType === null || row.type === f.actorType || (f.actorId !== null && isOne(f.actorType) && isOne(row.type))) && (f.actorId === null || row.actor === f.actorId) &&
  (f.targetType === null || row.target === f.targetType) && (f.targetId === null || row.targetId === f.targetId) && (f.outcome === null || row.outcome === f.outcome) &&
  (f.actions.length === 0 || f.actions.some((one) => (one.endsWith('.*') ? row.action.startsWith(one.slice(0, -1)) : row.action === one)))
const within = (from: string | Date, to: string | Date) => ({ at }: { at: Date }) => at >= new Date(from) && at < new Date(to)

/** The same numbers, counted by hand from the rows that were written. */
function byHand(log: readonly Row[], f: AuditFilters, from: string, to: string) {
  const rows = log.filter((row) => fits(row, f)).filter(within(from, to))
  const distinct = (types: readonly string[]) => new Set(rows.filter(({ type, actor }) => types.includes(type) && actor).map(({ type, actor }) => `${type} ${actor}`)).size
  return {
    rows,
    sums: { events: rows.length, denied: rows.filter(({ outcome }) => outcome === 'denied').length, failed: rows.filter(({ outcome }) => outcome === 'failure').length, people: distinct(['user']), programs: distinct(['api_token', 'runner', 'webhook']) },
  }
}

function check(log: readonly Row[], f: AuditFilters, got: AuditOverview): void {
  const { rows, sums } = byHand(log, f, got.from, got.to)
  expect(got.sums).toEqual(sums)
  expect(got.times[0]!.from).toBe(got.from)
  expect(got.times.at(-1)!.to).toBe(got.to)
  got.times.forEach(({ from, to, events, notWell }, at) => {
    if (at > 0) expect(from).toBe(got.times[at - 1]!.to)
    const own = rows.filter(within(from, to))
    expect({ from, events, notWell }).toEqual({ from, events: own.length, notWell: own.filter(({ outcome }) => outcome !== 'success').length })
  })
  const kinds = new Map<AuditKind, number>()
  for (const { action } of rows) kinds.set(kindOf(action), (kinds.get(kindOf(action)) ?? 0) + 1)
  expect(Object.fromEntries(got.kinds.map(({ kind, events }) => [kind, events]))).toEqual(Object.fromEntries(kinds) as never)
  const targets = new Map<string | null, number>()
  for (const { target } of rows) targets.set(target, (targets.get(target) ?? 0) + 1)
  for (const { type, events } of got.targets) expect({ type, events }).toEqual({ type, events: targets.get(type)! })
  expect(got.targets.length + got.otherTargets.types).toBe(targets.size)
  expect(got.targets.reduce((sum, { events }) => sum + events, got.otherTargets.events)).toBe(rows.length)
  if (got.before) expect(got.before.sums).toEqual(byHand(log, f, got.before.from, got.before.to).sums)
}

const read = (orgId: string, asked: Partial<Omit<Asked, 'filters'>> & { filters: Partial<AuditFilters> & { from: string; to: string } }) =>
  t.db.withOrg(orgId, (tx) => readOverview(tx, { timeZone: 'UTC', now: NOW, keptDays: 400, ...asked, filters: { ...NONE, ...asked.filters } }))

function randomAsk(d: ReturnType<typeof dice>, log: readonly Row[]): { filters: AuditFilters & { to: string }; timeZone: string } {
  const one = d.one(log)
  const days = d.one([1, 7, 7, 30, 30, 90, 365])
  const to = d.maybe(0.5) ? new Date(NOW.getTime() - d.below(100) * HOUR) : new Date(NOW.getTime() - d.below(60 * DAY))
  return {
    timeZone: d.one(ZONES),
    filters: {
      ...NONE, from: new Date(to.getTime() - days * DAY).toISOString(), to: to.toISOString(),
      ...(d.maybe(0.35) && { kind: d.one(AUDIT_KINDS) }), ...(d.maybe(0.2) && { actorType: one.type }), ...(d.maybe(0.2) && { actorId: one.actor }), ...(d.maybe(0.2) && { targetType: one.target }),
      ...(d.maybe(0.15) && { targetId: one.targetId }), ...(d.maybe(0.25) && { outcome: one.outcome }), ...(d.maybe(0.25) && { actions: d.one([[one.action], ['member.*'], ['org.updated', 'secret.*'], ['nothing.*']]) }),
    },
  }
}

async function rowsOfTheList(orgId: string, f: AuditFilters): Promise<number> {
  return t.db.withOrg(orgId, async (tx) => (await listAuditEvents(tx, f, { limit: 5000, cursor: null }, undefined)).items.length)
}

describe('the numbers are those of the list', () => {
  test('100 random filters each, over a log that is counted, sealed and not sealed, and once the retention took from it', async () => {
    const org = await madeOrg(t.db, t.admin)
    const other = await madeOrg(t.db, t.admin)
    const log = randomLog(7, 4000, { days: 390 })
    const [first, second, third] = [log.slice(0, 3000), log.slice(3000, 3600), log.slice(3600)]
    // what another organisation did is in none of the numbers
    await write(t.db, t.admin, other, randomLog(8, 300, { days: 60 }))
    const d = dice(11)
    const askMany = async (known: readonly Row[], times: number) => {
      for (let n = 0; n < times; n++) {
        const asked = randomAsk(d, known)
        const got = await read(org, asked)
        check(known, asked.filters, got)
        expect(await rowsOfTheList(org, asked.filters)).toBe(got.sums.events)
      }
    }
    const ids = await write(t.db, t.admin, org, first)
    await askMany(first, 20) // nothing is counted ahead
    await countAll(t.db, NOW)
    const [counted] = await t.admin`select (select sum(events)::int from audit_day_counts where org_id = ${org}) as days, (select seq::int from audit_counted where org_id = ${org}) as seq`
    expect(counted.days).toBe(counted.seq)
    expect(counted.seq).toBeGreaterThan(2500)
    ids.push(...(await write(t.db, t.admin, org, second)), ...(await write(t.db, t.admin, org, third, { sealed: false })))
    await askMany(log, 100)
    await sealAll(t.db, { budgetMs: 60_000 })
    await askMany(log, 20)
    // the next day counts what is new
    await countAll(t.db, new Date(NOW.getTime() + DAY))
    const [after] = await t.admin`select (select sum(events)::int from audit_day_counts where org_id = ${org}) as days, (select seq::int from audit_counted where org_id = ${org}) as seq`
    expect(after).toEqual({ days: 4000, seq: 4000 })
    await askMany(log, 40)
    // the retention takes what is older than 120 days, in the middle of a day. Some older ones stay, which were written after a younger one
    const cutoff = new Date(NOW.getTime() - 120 * DAY)
    await retainChain(t.db, org, cutoff)
    const left = new Set((await t.admin`select id::text as id from audit_events where org_id = ${org}`).map(({ id }: { id: string }) => id))
    const kept = log.filter((_row, at) => left.has(ids[at]!))
    expect(kept.length).toBeLessThan(3500)
    await askMany(kept, 60)
    const all = { from: new Date(NOW.getTime() - 390 * DAY).toISOString(), to: NOW.toISOString() }
    check(kept, { ...NONE, ...all }, await read(org, { filters: all, timeZone: 'Asia/Kolkata' }))
  }, 110_000)

  test('what somebody did or was refused in a workspace is theirs: in the list, in the numbers, once among the people, counted ahead or not', async () => {
    const org = await madeOrg(t.db, t.admin)
    const [nora, max] = [await person(t.admin, 'Nora', org), await person(t.admin, 'Max', org)]
    const runner = Bun.randomUUIDv7()
    const at = (hours: number) => new Date(NOW.getTime() - 3 * DAY + hours * HOUR)
    await write(t.db, t.admin, org, [
      { at: at(1), actor: nora, action: 'auth.sign_in.succeeded' },
      { at: at(2), type: 'runner', actor: nora, action: 'workspace.work_refused', outcome: 'denied' },
      { at: at(3), type: 'runner', actor: nora.toUpperCase(), action: 'workspace.work_refused', outcome: 'denied' },
      { at: at(4), type: 'runner', actor: max, action: 'workspace.work_refused', outcome: 'denied' },
      { at: at(5), type: 'runner', actor: runner, action: 'workspace.work_refused', outcome: 'denied' },
      { at: at(6), type: 'runner', actor: 'runner-1', action: 'workspace.work_refused', outcome: 'denied' },
    ])
    const time = { from: new Date(NOW.getTime() - 7 * DAY).toISOString(), to: NOW.toISOString() }
    for (const when of ['not counted', 'counted'] as const) {
      if (when === 'counted') await countAll(t.db, NOW)
      const all = (await read(org, { filters: time })).sums
      expect([when, all.people, all.programs]).toEqual([when, 2, 2])
      for (const actorType of ['user', 'runner']) {
        const hers = { ...time, actorType, actorId: nora }
        expect([when, actorType, (await read(org, { filters: { ...hers, outcome: 'denied' } })).sums]).toEqual([when, actorType, { events: 1, denied: 1, failed: 0, people: 1, programs: 0 }])
        expect(await rowsOfTheList(org, { ...NONE, ...hers })).toBe(2)
      }
      // the kind alone stays what it says
      expect([when, await rowsOfTheList(org, { ...NONE, ...time, actorType: 'user' }), await rowsOfTheList(org, { ...NONE, ...time, actorType: 'runner' })]).toEqual([when, 1, 5])
    }
  })

  test('counting in small steps, twice at once, stopped anywhere, counts every event once', async () => {
    const org = await madeOrg(t.db, t.admin)
    const log = randomLog(21, 900, { days: 40 })
    await write(t.db, t.admin, org, log)
    while (await countBatch(t.db, org, NOW, 70)) await Promise.all([countBatch(t.db, org, NOW, 70), countBatch(t.db, org, NOW, 70)])
    const filters = { from: new Date(NOW.getTime() - 45 * DAY).toISOString(), to: NOW.toISOString() }
    check(log, { ...NONE, ...filters }, await read(org, { filters }))
    const today = new Date('2027-01-15T00:00:00Z')
    expect((await t.admin`select coalesce(max(day), '2000-01-01')::text as last from audit_day_counts where org_id = ${org}`)[0].last < '2027-01-15').toBe(true)
    // an event of today keeps all behind it waiting: they are read from the log until tomorrow
    const [place] = await t.admin`select seq::int as seq from audit_counted where org_id = ${org}`
    expect((await t.admin`select count(*)::int as n from audit_events where org_id = ${org} and seq <= ${place.seq} and occurred_at >= ${today}`)[0].n).toBe(0)
  }, 60_000)

  test('while events are written, counted and sealed, a number never goes down and never counts one twice', async () => {
    const org = await madeOrg(t.db, t.admin)
    const log = randomLog(33, 1200, { days: 30, until: new Date('2027-01-14T00:00:00Z') })
    const filters = { from: new Date(NOW.getTime() - 40 * DAY).toISOString(), to: NOW.toISOString() }
    let isOver = false
    const writing = (async () => {
      for (let at = 0; at < log.length; at += 60) {
        await write(t.db, t.admin, org, log.slice(at, at + 60))
        await countBatch(t.db, org, NOW, 50)
      }
      isOver = true
    })()
    let last = 0
    while (!isOver) {
      const { sums } = await read(org, { filters })
      expect(sums.events).toBeGreaterThanOrEqual(last)
      expect(sums.events % 60).toBe(0)
      last = sums.events
    }
    await writing
    expect((await read(org, { filters })).sums.events).toBe(1200)
  }, 60_000)
})

describe('the time before', () => {
  test('is as long, ends at the same hour, and is not there when the organisation is younger or its events are gone', async () => {
    const org = await madeOrg(t.db, t.admin, { made: new Date('2026-12-20T00:00:00Z') })
    await write(t.db, t.admin, org, [{ at: new Date('2027-01-05T08:00:00Z') }, { at: new Date('2027-01-08T12:00:00Z') }, { at: new Date('2027-01-08T08:00:00Z') }, { at: new Date('2027-01-14T08:00:00Z') }])
    const week = { from: '2027-01-09T00:00:00.000Z', to: '2027-01-16T00:00:00.000Z' }
    const got = await read(org, { filters: week })
    // at 9:40 of the last day: held against the seven days before until 9:40, so the event of 12:00 is in neither
    expect(got.before).toEqual({ from: '2027-01-02T00:00:00.000Z', to: '2027-01-08T09:40:00.000Z', sums: { events: 2, denied: 0, failed: 0, people: 0, programs: 0 } })
    expect((await read(org, { filters: { from: '2026-12-17T00:00:00.000Z', to: week.to } })).before).toBeNull()
    expect((await read(org, { filters: week, keptDays: 10 })).before).toBeNull()
  })

  test('nothing at all is an answer with every day at 0', async () => {
    const org = await madeOrg(t.db, t.admin)
    const got = await read(org, { filters: { from: '2027-01-09T00:00:00.000Z', to: '2027-01-16T00:00:00.000Z' } })
    expect(got).toMatchObject({ sums: { events: 0, people: 0 }, kinds: [], targets: [], otherTargets: { types: 0, events: 0 }, step: 'day' })
    expect(got.times).toHaveLength(7)
  })
})
