/**
 * The cost of `authorize()` and of the members list on PostgreSQL (PLT-04 "Non-functional"), on a database with
 * 1,000 organisations and about 20,000 memberships: one organisation of 10,000 members and 999 of 10 each.
 *
 * - `decide()` (the one indexed membership read every organisation route adds) timed over 1,000 calls, members
 *   and outsiders mixed, each inside its organisation's transaction: p95 at most 2 ms;
 * - `GET /api/v1/orgs/:orgId/members?limit=100` through the whole app, paging the 10,000-member organisation
 *   (100 requests): p95 under 100 ms.
 * Both p95 values are printed. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { decide, dbAuthorizer } from '../src/authz/authorize.ts'
import type { Principal } from '../src/http/context.ts'
import { orgsWorld, uniqueEmail, type OrgsWorld } from './helpers/two-orgs.ts'

let w: OrgsWorld
let bigOrg: string
let orgs: string[] = []
let users: string[] = []

const p95 = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] as number
}
const ms = (x: number) => `${x.toFixed(2)} ms`

beforeAll(async () => {
  w = await orgsWorld()
  const run = Date.now().toString(36)
  await w.t.admin`
    insert into users (id, primary_email, email_verified, display_name)
    select gen_random_uuid(), 'perf-' || g || '-' || ${run} || '@perf.test', true, 'Perf ' || g from generate_series(1, 10000) g`
  users = ((await w.t.admin`select id from users where primary_email like ${`perf-%-${run}@perf.test`} order by primary_email`) as Array<{ id: string }>).map((r) => r.id)
  await w.t.admin`
    insert into organizations (id, slug, name, created_by)
    select gen_random_uuid(), 'perf-' || g || '-' || ${run}, 'Perf org ' || g, ${users[0] as string} from generate_series(1, 1000) g`
  orgs = ((await w.t.admin`select id from organizations where slug like ${`perf-%-${run}`} order by name`) as Array<{ id: string }>).map((r) => r.id)
  await w.t.admin`insert into org_slugs (slug, org_id) select slug, id from organizations where slug like ${`perf-%-${run}`}`
  bigOrg = orgs[0] as string
  // the big organisation: every person; the others: ten people each, the first its owner
  await w.t.admin`
    insert into memberships (org_id, user_id, role, created_at)
    select ${bigOrg}, id, case when row_number() over (order by id) = 1 then 'owner' else 'viewer' end, now() - (row_number() over (order by id) % 97) * interval '1 second'
    from users where primary_email like ${`perf-%-${run}@perf.test`}`
  await w.t.admin`
    with o as (select id, row_number() over (order by id) as n from organizations where slug like ${`perf-%-${run}`} and id <> ${bigOrg}),
         u as (select id, row_number() over (order by id) as n from users where primary_email like ${`perf-%-${run}@perf.test`})
    insert into memberships (org_id, user_id, role)
    select o.id, u.id, case when k = 0 then 'owner' else 'editor' end
    from o cross join generate_series(0, 9) k join u on u.n = ((o.n * 10 + k) % 10000) + 1`
  await w.t.admin`analyze memberships`
  await w.t.admin`analyze organizations`
}, 120_000)
afterAll(async () => {
  await w?.close()
})

describe('authorize() and the members list at scale', () => {
  test('the data: 1,000 organisations, 10,000 people in one of them, about 20,000 memberships', async () => {
    const [counts] = (await w.t.admin`
      select (select count(*)::int from organizations) as orgs, (select count(*)::int from memberships) as memberships,
             (select count(*)::int from memberships where org_id = ${bigOrg}) as big`) as Array<{ orgs: number; memberships: number; big: number }>
    expect(counts?.orgs).toBeGreaterThanOrEqual(1000)
    expect(counts?.memberships).toBeGreaterThanOrEqual(19_990)
    expect(counts?.big).toBe(10_000)
  })

  test('decide() p95 is at most 2 ms over 1,000 calls (members and outsiders)', async () => {
    const times: number[] = []
    const outcomes = { allowed: 0, denied: 0 }
    let seed = 42
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    // warm the pool and the plan
    for (let i = 0; i < 50; i++) {
      await w.t.db.withOrg(orgs[i] as string, (tx) => decide(tx, { kind: 'user', userId: users[i] as string, sessionId: 's' }, 'org.read', { orgId: orgs[i] as string }))
    }
    // half the calls by a member (a random membership), half by a random person (nearly always an outsider)
    const pairs = (await w.t.admin`select org_id, user_id from memberships order by random() limit 500`) as Array<{ org_id: string; user_id: string }>
    for (let i = 0; i < 1000; i++) {
      const pair = i % 2 === 0 ? pairs[rand(pairs.length)] : undefined
      const orgId = pair?.org_id ?? (orgs[rand(orgs.length)] as string)
      const principal: Principal = { kind: 'user', userId: pair?.user_id ?? (users[rand(users.length)] as string), sessionId: 's' }
      await w.t.db.withOrg(
        orgId,
        async (tx) => {
          const started = performance.now()
          const d = await decide(tx, principal, 'member.list', { orgId })
          times.push(performance.now() - started)
          outcomes[d.allow ? 'allowed' : 'denied']++
        },
        { userId: (principal as { userId: string }).userId },
      )
    }
    const value = p95(times)
    console.info(`authorize() p95 ${ms(value)} over ${times.length} calls (median ${ms(times.sort((a, b) => a - b)[500] as number)}; ${outcomes.allowed} allowed, ${outcomes.denied} denied)`)
    expect(times).toHaveLength(1000)
    expect(outcomes.allowed).toBeGreaterThanOrEqual(500)
    expect(outcomes.denied).toBeGreaterThan(0)
    expect(value).toBeLessThanOrEqual(2)
  }, 120_000)

  test('the whole authorizer (its transaction included) for comparison', async () => {
    const authorizer = dbAuthorizer(w.t.db)
    const times: number[] = []
    for (let i = 0; i < 300; i++) {
      const orgId = orgs[i % orgs.length] as string
      const started = performance.now()
      await authorizer.inOrg({ kind: 'user', userId: users[i] as string, sessionId: 's' }, 'org.read', { orgId }, async () => 1)
      times.push(performance.now() - started)
    }
    console.info(`dbAuthorizer.inOrg (a transaction and the decision) p95 ${ms(p95(times))} over ${times.length} calls`)
  }, 60_000)

  test('GET …/members?limit=100 p95 is under 100 ms in an organisation of 10,000 members (100 pages)', async () => {
    const owner = await w.signIn(uniqueEmail('perf-owner', 'perf.test'))
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${bigOrg}, ${owner.userId}, 'owner')`
    const times: number[] = []
    const seen = new Set<string>()
    let cursor: string | null = null
    let pages = 0
    // one warm-up request
    await w.call(owner, 'GET', `/api/v1/orgs/${bigOrg}/members?limit=100`)
    do {
      const path: string = `/api/v1/orgs/${bigOrg}/members?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const started = performance.now()
      const res = await w.call(owner, 'GET', path)
      times.push(performance.now() - started)
      expect(res.status).toBe(200)
      for (const m of res.body.items as Array<{ userId: string }>) seen.add(m.userId)
      cursor = res.body.nextCursor ?? null
      pages++
    } while (cursor && pages < 200)
    const value = p95(times)
    console.info(`members?limit=100 p95 ${ms(value)} over ${times.length} pages (${seen.size} distinct members)`)
    expect(seen.size).toBe(10_001)
    expect(pages).toBe(101)
    expect(value).toBeLessThan(100)
  }, 120_000)
})
