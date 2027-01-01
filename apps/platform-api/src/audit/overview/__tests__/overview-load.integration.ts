/**
 * The overview over five million events in a year (SEE-6): under two seconds, also with filters, and right after a first start, when nothing is counted ahead.
 * Run with `SEE6_LOAD=1` (about eight minutes and 5 GB of disk); `SEE6_LOAD_EVENTS` takes another number.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../../test/helpers/platform-db.ts'
import { AUDIT_ACTIONS } from '../../catalogue.ts'
import type { AuditFilters } from '../../search.ts'
import { countAll } from '../counting.ts'
import { readLooks } from '../look.ts'
import { readOverview } from '../numbers.ts'
import { readSeal } from '../seal.ts'
import { DAY, madeOrg } from './log.ts'

const EVENTS = Number(process.env.SEE6_LOAD_EVENTS ?? 5_000_000)
const NOW = new Date()
const NONE = { actorType: null, actorId: null, targetType: null, targetId: null, outcome: null, actions: [], kind: null } satisfies Partial<AuditFilters>

describe.if(process.env.SEE6_LOAD === '1')('five million events (SEE6_LOAD=1)', () => {
  let t: PlatformTestDb
  let org = ''
  beforeAll(async () => {
    t = await platformTestDb()
    org = await madeOrg(t.db, t.admin, { timeZone: 'Europe/Berlin' })
    const started = performance.now()
    // three hundred people, forty tokens and Nexgile itself; a few of them and a few of the actions make most of the events, as everywhere
    const actions = Object.keys(AUDIT_ACTIONS).filter((_, n) => n % 9 === 0)
    await t.admin`create table made_up_actions as select n, action, (array['organization', 'user', 'spec_document', 'studio_project', 'studio_runtime', 'repository', 'workspace', 'secret', 'session', 'knowledge_file', 'work_item', null])[1 + n % 12] as target
      from jsonb_array_elements_text((${{ actions }}::jsonb)->'actions') with ordinality as a(action, n)`
    await t.admin`create table made_up_people as select n, gen_random_uuid()::text as id from generate_series(0, 339) n`
    await t.admin`create unique index on made_up_actions (n)`
    await t.admin`create unique index on made_up_people (n)`
    // sealed already, which the table lets no new row be: hashing five million rows would take longer than all the rest
    await t.admin`alter table audit_events disable trigger user`
    for (let from = 0; from < EVENTS; from += 500_000) {
      await t.admin`
        insert into audit_events (id, org_id, chain_id, seq, prev_hash, hash, sealed_at, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, ip, details)
        select gen_random_uuid(), ${org}, ${org}, g + 1, repeat('0', 64), repeat('0', 64), now(), ${new Date(NOW.getTime() - 365 * DAY)}::timestamptz + g * ${`${(365 * 86_400) / EVENTS} seconds`}::interval,
          case when p.n < 300 then 'user' when p.n < 339 then 'api_token' else 'system' end, case when p.n < 339 then p.id end, a.action, a.target, ${org},
          case when g % 53 = 0 then 'denied' when g % 211 = 0 then 'failure' else 'success' end, ('193.99.' || p.n % 200 || '.' || g % 50)::inet, '{}'::jsonb
        from generate_series(${from}::int, ${Math.min(from + 500_000, EVENTS) - 1}::int) g
        join made_up_people p on p.n = floor(power(abs(hashint4(g) % 100000) / 100000.0, 2.5) * 340)
        join made_up_actions a on a.n = 1 + floor(power(abs(hashint4(g + 77) % 100000) / 100000.0, 3) * ${actions.length})`
    }
    await t.admin`alter table audit_events enable trigger user`
    await t.admin`insert into audit_chain_heads (chain_id, seq, hash) values (${org}, ${EVENTS}, ${'0'.repeat(64)}) on conflict (chain_id) do update set seq = excluded.seq`
    await t.admin`vacuum analyze audit_events`
    console.log(`[load] ${EVENTS} events written in ${((performance.now() - started) / 1000).toFixed(0)} s`)
  }, 1_500_000)
  afterAll(async () => t?.drop())

  const year = { from: new Date(NOW.getTime() - 365 * DAY).toISOString(), to: NOW.toISOString() }
  const month = { from: new Date(NOW.getTime() - 30 * DAY).toISOString(), to: NOW.toISOString() }
  async function measured(what: string, work: () => Promise<{ sums?: { events: number } } | unknown>): Promise<number> {
    const times: number[] = []
    let events: number | undefined
    for (let n = 0; n < 5; n++) {
      const started = performance.now()
      const got = (await work()) as { sums?: { events: number } }
      times.push(performance.now() - started)
      events = got.sums?.events
    }
    const [middle, worst] = [times.toSorted((a, b) => a - b)[2]!, Math.max(...times)]
    console.log(`[load] ${what}: ${middle.toFixed(0)} ms, the first ${times[0]!.toFixed(0)} ms, the slowest ${worst.toFixed(0)} ms${events === undefined ? '' : `, ${events} events`}`)
    return worst
  }
  const overview = (filters: Partial<AuditFilters> & { from: string; to: string }, timeZone = 'Europe/Berlin') =>
    t.db.withOrg(org, (tx) => readOverview(tx, { filters: { ...NONE, ...filters }, timeZone, now: NOW, keptDays: 400 }))

  test('are counted ahead, and then the overview of a year is there in under two seconds', async () => {
    expect(await measured('a week, nothing counted ahead', () => overview({ from: new Date(NOW.getTime() - 7 * DAY).toISOString(), to: year.to }))).toBeLessThan(2000)
    const started = performance.now()
    await countAll(t.db, NOW, 1_200_000)
    const [sizes] = await t.admin`select (select count(*)::int from audit_day_counts) as days, (select count(*)::int from audit_day_actors) as actors, (select count(*)::int from audit_month_actors) as months, (select sum(events)::int from audit_day_counts) as events, pg_size_pretty(pg_total_relation_size('audit_day_counts') + pg_total_relation_size('audit_day_actors') + pg_total_relation_size('audit_month_actors')) as size`
    console.log(`[load] counted ahead in ${((performance.now() - started) / 1000).toFixed(0)} s: ${JSON.stringify(sizes)}`)
    await t.admin`vacuum analyze audit_day_counts, audit_day_actors, audit_month_actors, audit_person_quarters, audit_person_countries`
    const one = (await t.admin`select id from made_up_people where n = 3`)[0].id as string
    for (const [what, filters] of [
      ['a year', year], ['a month beside the month before', month], ['a year of changes', { ...year, kind: 'changed' }], ['a year of refusals', { ...year, outcome: 'denied' }],
      ['a year of one person', { ...year, actorId: one }], ['a year of one target', { ...year, targetType: 'studio_project' }], ['a year of one action', { ...year, actions: ['org.updated'] }],
    ] as Array<[string, Partial<AuditFilters> & { from: string; to: string }]>) expect([what, (await measured(what, () => overview(filters))) < 2000]).toEqual([what, true])
    expect((await overview(year)).sums.events).toBe(EVENTS)
    expect(await measured('a year, days of India', () => overview(year, 'Asia/Kolkata'))).toBeLessThan(2000)
    expect(await measured('worth a look, a month', () => t.db.withOrg(org, (tx) => readLooks(tx, { from: new Date(month.from), to: NOW }, NOW)))).toBeLessThan(2000)
    expect(await measured('worth a look, a year', () => t.db.withOrg(org, (tx) => readLooks(tx, { from: new Date(year.from), to: NOW }, NOW)))).toBeLessThan(2000)
    expect(await measured('the seal', () => t.db.withOrg(org, (tx) => readSeal(tx, NOW)))).toBeLessThan(500)
  }, 1_500_000)
})
