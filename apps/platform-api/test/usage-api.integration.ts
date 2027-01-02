/**
 * The usage routes and plans against PostgreSQL (PLT-11 steps 10 and 11): the role matrix (owners and admins read
 * usage, every member reads the plan, others 404, signed out 401), the summary (counters summed, gauges the latest
 * day, percent of the limit, previous period, a new organisation's zeros with the default limits), `usage.daily`
 * (groups, ranges, validation, only the organisation's own keys, deleted workspaces kept), the CSV export (header,
 * spreadsheet-safe cells, paging past 5000 rows, one audit row, 10 an hour per organisation), the per-person rate
 * limits, `scripts/plans.ts` (upsert, assign, overrides, audit rows, file validation, nothing written on a problem)
 * and the summary's latency with 2 million events. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PlanView, UsageDaily, UsageSummary } from '@nexgile/platform-client'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { monthlyPeriod, previousPeriod, isoDay } from '../src/modules/usage/limits.ts'
import type { Dimensions, Meter } from '../src/modules/usage/meters.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

const PKG = join(import.meta.dir, '..')
const BASE = 'http://localhost:8080'
const DAY = 86_400_000
let w: OrgsWorld

beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

interface Org {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
}
let k = 0
async function org(): Promise<Org> {
  const tag = `u${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = await Promise.all(['owner', 'admin', 'editor', 'viewer'].map((r) => w.signIn(uniqueEmail(`${r}-${tag}`))))
  const o = await createOrg(w, owner!, `Usage ${tag}`, tag)
  await addMember(w, o.id, admin!, 'admin')
  await addMember(w, o.id, editor!, 'editor')
  await addMember(w, o.id, viewer!, 'viewer')
  return { org: o, owner: owner!, admin: admin!, editor: editor!, viewer: viewer! }
}

const get = (who: Person | null, path: string) => w.call(who, 'GET', path)
const summaryOf = (o: Org, who: Person = o.owner, query = '') => get(who, `/api/v1/orgs/${o.org.id}/usage/summary${query}`)
const dailyOf = (o: Org, query: string, who: Person = o.owner) => get(who, `/api/v1/orgs/${o.org.id}/usage/daily?${query}`)

let n = 0
/** One event through `usage.record`, at noon UTC of `day`. */
async function rec(o: Org, meter: Meter, quantity: number, day: string, dims: Dimensions & { workspaceId?: string; userId?: string } = {}): Promise<void> {
  const { workspaceId, userId, ...dimensions } = dims
  const r = await w.t.db.withOrg(o.org.id, (tx) =>
    w.deps.usage.recorder.record(tx, { meter, quantity, occurredAt: new Date(`${day}T12:00:00.000Z`), source: 'test', idempotencyKey: `api-${++n}-${Date.now()}`, dimensions, workspaceId: workspaceId ?? null, userId: userId ?? null }),
  )
  expect(r).toEqual({ recorded: true })
}
const period = () => monthlyPeriod(new Date(w.clock.now), 1)
const plusDays = (day: string, d: number) => isoDay(new Date(Date.parse(day) + d * DAY))

/** RFC 4180 rows (quoted cells with "" and line breaks). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell])
  return rows
}

describe('roles and isolation', () => {
  test('owner and admin 200 on all four; editor and viewer 403 on the usage routes, 200 on plan.get; signed out 401; another organisation 404; a removed member 404', async () => {
    const a = await org()
    const b = await org()
    const today = isoDay(new Date(w.clock.now))
    const routes = [`usage/summary`, `usage/daily?meter=members&from=${today}&to=${today}`, `usage/export?from=${today}&to=${today}`]
    for (const who of [a.owner, a.admin]) {
      for (const r of routes) expect([r, (await get(who, `/api/v1/orgs/${a.org.id}/${r}`)).status]).toEqual([r, 200])
      expect((await get(who, `/api/v1/orgs/${a.org.id}/plan`)).status).toBe(200)
    }
    for (const who of [a.editor, a.viewer]) {
      for (const r of routes) expect([r, (await get(who, `/api/v1/orgs/${a.org.id}/${r}`)).status]).toEqual([r, 403])
      expect(PlanView.parse((await get(who, `/api/v1/orgs/${a.org.id}/plan`)).body).plan.id).toBe('default')
    }
    for (const r of [...routes, 'plan']) {
      expect((await get(null, `/api/v1/orgs/${a.org.id}/${r}`)).status).toBe(401)
      expect((await get(b.owner, `/api/v1/orgs/${a.org.id}/${r}`)).status).toBe(404)
    }
    expect((await w.call(a.owner, 'DELETE', `/api/v1/orgs/${a.org.id}/members/${a.admin.userId}`)).status).toBe(204)
    expect((await summaryOf(a, a.admin)).status).toBe(404)
  })

  test('a soft-deleted organisation answers 404; a deleted workspace keeps its usage under groupBy=workspace', async () => {
    const o = await org()
    const today = isoDay(new Date(w.clock.now))
    const ws = Bun.randomUUIDv7()
    await rec(o, 'runner.seconds', 60, today, { workspaceId: ws, resourceClass: 'small' })
    await w.t.db.withOrg(o.org.id, (tx) =>
      insertWorkspace(tx, { id: ws, name: 'gone', ownerUserId: o.owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(w.clock.now) }),
    )
    await w.t.admin`update workspaces set deleted_at = now(), desired_state = 'stopped', state = 'stopped' where id = ${ws}`
    const r = UsageDaily.parse((await dailyOf(o, `meter=runner.seconds&from=${today}&to=${today}&groupBy=workspace`)).body)
    expect(r.series).toEqual([{ key: ws, points: [{ day: today, quantity: 60 }] }])
    await w.t.admin`update organizations set deleted_at = now() where id = ${o.org.id}`
    expect((await summaryOf(o)).status).toBe(404)
    expect((await get(o.owner, `/api/v1/orgs/${o.org.id}/plan`)).status).toBe(404)
  })
})

describe('usage.summary', () => {
  test('a new organisation: every meter 0 but members, the default plan and its limits, percent 0 where a limit applies', async () => {
    const o = await org()
    const s = UsageSummary.parse((await summaryOf(o)).body)
    expect(s.plan).toEqual({ id: 'default', name: 'Default' })
    expect(s.period).toEqual({ start: isoDay(period().start), end: isoDay(new Date(period().end.getTime() - DAY)) })
    // nothing recorded yet; the members gauge shows the 4 members now
    expect(s.meters.map((m) => [m.meter, m.used])).toEqual(s.meters.map((m) => [m.meter, m.meter === 'members' ? 4 : 0]))
    const byMeter = Object.fromEntries(s.meters.map((m) => [m.meter, m]))
    expect(byMeter['members']).toMatchObject({ limitKey: 'members.max', limit: 50 })
    expect(byMeter['storage.bytes']).toMatchObject({ limitKey: 'storage.bytes.max', limit: 10_737_418_240, percent: 0 })
    expect(byMeter['runner.seconds']).toMatchObject({ limitKey: 'runner.seconds.monthly', limit: null, percent: null })
    const plan = PlanView.parse((await get(o.owner, `/api/v1/orgs/${o.org.id}/plan`)).body)
    expect(plan.limits).toMatchObject({ 'members.max': 50, 'workspaces.max': 20, 'runners.running.max': 3, 'runner.seconds.monthly': null, 'runner.resource_classes': null, 'quota.grace_percent': 10 })
    expect(plan.periodEnd).toBe(period().end.toISOString())
  })

  test('counters are the recorded sum (percent with the open part); gauges now in the current period, the latest recorded day before (slots summed)', async () => {
    const o = await org()
    const start = isoDay(period().start)
    await rec(o, 'runner.seconds', 200, start, { resourceClass: 'small' })
    await rec(o, 'runner.seconds', 50, plusDays(start, 1), { resourceClass: 'medium' })
    // recorded gauges of this period: the current period shows the gauge now, not these rows
    await rec(o, 'storage.bytes', 999, start, { class: 'knowledge' })
    await rec(o, 'members', 1, start)
    const before = isoDay(previousPeriod(period()).start)
    await rec(o, 'runner.seconds', 7, before, { resourceClass: 'small' })
    await rec(o, 'storage.bytes', 100, before, { class: 'knowledge' })
    await rec(o, 'storage.bytes', 30, plusDays(before, 1), { class: 'knowledge' })
    await rec(o, 'storage.bytes', 20, plusDays(before, 1), { class: 'attachments' })
    await w.t.admin`insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${o.org.id}, 'default', '{"runner.seconds.monthly": 1000}', 'test')
      on conflict (org_id) do update set overrides = excluded.overrides`
    const s = UsageSummary.parse((await summaryOf(o)).body)
    const m = Object.fromEntries(s.meters.map((x) => [x.meter, x]))
    expect(m['runner.seconds']).toMatchObject({ used: 250, limit: 1000, percent: 25 })
    // members now: the 4 members (no open invitation), 8% of 50; no counted object stored: 0 bytes
    expect(m['members']).toMatchObject({ used: 4, limit: 50, percent: 8 })
    expect(m['storage.bytes']).toMatchObject({ used: 0, percent: 0 })
    const p = UsageSummary.parse((await summaryOf(o, o.owner, '?period=previous')).body)
    expect(p.period.start).toBe(before)
    const pm = Object.fromEntries(p.meters.map((x) => [x.meter, x]))
    expect(pm['runner.seconds']).toMatchObject({ used: 7, percent: null })
    // the latest recorded day of that period, its classes and slots summed (30 + 20), not 150
    expect(pm['storage.bytes']).toMatchObject({ used: 50, percent: null })
    expect(pm['members']!.used).toBe(0)
    expect((await summaryOf(o, o.owner, '?period=foo')).status).toBe(400)
    expect((await summaryOf(o, o.owner, '?period=current&x=1')).status).toBe(400)
  })

  test('QAL: the AI cost names the models that were used and have no price, in its period only; one with a cost, or that nobody used, is not named', async () => {
    const o = await org()
    const today = new Date(w.clock.now).toISOString().slice(0, 10)
    const costOf = async (query = '') => (await summaryOf(o, o.owner, query)).body.meters.find((m: { meter: string }) => m.meter === 'ai.cost_estimate_microusd')
    expect(Object.keys(await costOf())).not.toContain('withoutPrice')
    await rec(o, 'ai.tokens.input', 100, today, { model: 'priced', connectionKind: 'byok' })
    await rec(o, 'ai.cost_estimate_microusd', 40, today, { model: 'priced', connectionKind: 'byok' })
    expect(Object.keys(await costOf())).not.toContain('withoutPrice')
    await rec(o, 'ai.tokens.input', 100, today, { model: 'own=large', connectionKind: 'byok' })
    await rec(o, 'ai.tokens.output', 5, today, { model: 'a-small', connectionKind: 'byok' })
    expect(await costOf()).toMatchObject({ used: 40, withoutPrice: ['a-small', 'own=large'] })
    expect(Object.keys(await costOf('?period=previous'))).not.toContain('withoutPrice')
  })

  test('p95 under 200 ms with 2 million events (the summary reads usage_daily only)', async () => {
    const o = await org()
    const start = period().start
    const t0 = performance.now()
    await w.t.admin`
      insert into usage_events (id, org_id, meter, quantity, occurred_at, dimensions, rollup_keys, source, idempotency_key)
      select gen_random_uuid(), ${o.org.id}, 'runner.seconds', 1, ${start}::timestamptz + (g % 28) * interval '1 day' + interval '1 hour', '{}', '{""}', 'seed', 'seed-' || g
      from generate_series(1, 2000000) g`
    await w.t.admin`
      insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity)
      select ${o.org.id}, (${start}::timestamptz + d * interval '1 day')::date, m, case when k = 0 then '' else 'workspaceId=' || md5(k::text) end, s, 10
      from generate_series(0, 27) d, unnest(${`{${['runner.seconds', 'ai.tokens.input', 'ai.tokens.output', 'ai.cost_estimate_microusd', 'storage.bytes', 'members'].join(',')}}`}::text[]) m,
        generate_series(0, 20) k, generate_series(0, 3) s`
    await w.t.admin`analyze usage_events`
    await w.t.admin`analyze usage_daily`
    const seeded = Math.round(performance.now() - t0)
    const times: number[] = []
    for (let i = 0; i < 100; i += 1) {
      const t = performance.now()
      const r = await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/usage/summary`, undefined, { 'x-test-ip': `198.51.100.${i % 50}` })
      times.push(performance.now() - t)
      if (r.status === 429) {
        // 60 a minute per person: the next minute
        w.clock.now += 61_000
        i -= 1
        times.pop()
        continue
      }
      expect(r.status).toBe(200)
    }
    times.sort((x, y) => x - y)
    const p50 = times[49]!
    const p95 = times[94]!
    console.log(`usage.summary with 2,000,000 events (seeded in ${seeded} ms): p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
    expect(p95).toBeLessThan(200)
  }, 300_000)
})

describe('usage.daily', () => {
  test('total and grouped series; only the organisation\'s own keys; 400 days allowed, 401 refused', async () => {
    const a = await org()
    const b = await org()
    const today = isoDay(new Date(w.clock.now))
    const [wa1, wa2, wb] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await rec(a, 'runner.seconds', 10, today, { workspaceId: wa1, resourceClass: 'small' })
    await rec(a, 'runner.seconds', 5, today, { workspaceId: wa2, resourceClass: 'large' })
    await rec(a, 'runner.seconds', 1, plusDays(today, -1), { workspaceId: wa1, resourceClass: 'small' })
    await rec(b, 'runner.seconds', 99, today, { workspaceId: wb, resourceClass: 'small' })
    const total = UsageDaily.parse((await dailyOf(a, `meter=runner.seconds&from=${plusDays(today, -1)}&to=${today}`)).body)
    expect(total.series).toEqual([{ key: 'total', points: [{ day: plusDays(today, -1), quantity: 1 }, { day: today, quantity: 15 }] }])
    const byWs = UsageDaily.parse((await dailyOf(a, `meter=runner.seconds&from=${plusDays(today, -1)}&to=${today}&groupBy=workspace`)).body)
    expect(byWs.series.map((s) => s.key).sort()).toEqual([wa1, wa2].sort())
    expect(JSON.stringify(byWs)).not.toContain(wb)
    const byClass = UsageDaily.parse((await dailyOf(a, `meter=runner.seconds&from=${today}&to=${today}&groupBy=resourceClass`)).body)
    expect(byClass.series).toEqual([{ key: 'large', points: [{ day: today, quantity: 5 }] }, { key: 'small', points: [{ day: today, quantity: 10 }] }])
    // B asking with A's workspace id in the query changes nothing: there is no such filter, and B sees its own
    const bAnswer = UsageDaily.parse((await dailyOf(b, `meter=runner.seconds&from=${today}&to=${today}&groupBy=workspace`, b.owner)).body)
    expect(bAnswer.series).toEqual([{ key: wb, points: [{ day: today, quantity: 99 }] }])
    // a long model name of emoji: 200 code points kept (400 UTF-16 units), answered as it is stored
    await rec(a, 'ai.tokens.input', 4, today, { model: '🚀'.repeat(250), connectionKind: 'byok' })
    const byModel = UsageDaily.parse((await dailyOf(a, `meter=ai.tokens.input&from=${today}&to=${today}&groupBy=model`)).body)
    expect(byModel.series).toEqual([{ key: '🚀'.repeat(200), points: [{ day: today, quantity: 4 }] }])
    expect((await dailyOf(a, `meter=runner.seconds&from=${plusDays(today, -399)}&to=${today}`)).status).toBe(200)
    const tooLong = await dailyOf(a, `meter=runner.seconds&from=${plusDays(today, -400)}&to=${today}`)
    expect([tooLong.status, tooLong.body.error?.code]).toEqual([400, 'validation_failed'])
  })

  test('query validation: injection, unknown groupBy, bad and reversed dates, datetimes, missing bounds → 400 validation_failed', async () => {
    const o = await org()
    const d = isoDay(new Date(w.clock.now))
    for (const q of [
      `meter=${encodeURIComponent("runner.seconds' or 1=1--")}&from=${d}&to=${d}`,
      `meter=runner.seconds&from=${d}&to=${d}&groupBy=__proto__`,
      `meter=runner.seconds&from=${d}&to=${d}&groupBy=${encodeURIComponent("workspace' --")}`,
      `meter=runner.seconds&from=2026-13-01&to=2026-13-02`,
      `meter=runner.seconds&from=2026-02-30&to=2026-03-01`,
      `meter=runner.seconds&from=${d}T00:00:00Z&to=${d}T23:59:59Z`,
      `meter=runner.seconds&from=${d}&to=${plusDays(d, -1)}`,
      `meter=runner.seconds&from=${d}`,
      `meter=runner.seconds`,
      `from=${d}&to=${d}`,
      `meter=runner.seconds&from=${encodeURIComponent(`${d}'; drop table usage_daily;--`)}&to=${d}`,
    ]) {
      const r = await dailyOf(o, q)
      expect([q, r.status, r.body.error?.code]).toEqual([q, 400, 'validation_failed'])
    }
    expect((await w.t.admin`select to_regclass('usage_daily') is not null as ok`)[0].ok).toBe(true)
  })
})

describe('usage.export', () => {
  test('CSV: header, quoting and spreadsheet-safe cells, text/csv, no-store, one usage.exported row; pages past 5000 rows', async () => {
    const o = await org()
    const today = isoDay(new Date(w.clock.now))
    const models = ['=HYPERLINK("x")', 'a,b', 'say "hi"', 'line\nbreak', 'עברית ‏rtl', '🚀 rocket', 'm'.repeat(200), '+1', '-1', '@sum']
    for (const model of models) await rec(o, 'ai.tokens.input', 3, today, { model, connectionKind: 'platform' })
    const res = await w.fetch(`${BASE}/api/v1/orgs/${o.org.id}/usage/export?from=${today}&to=${today}`, { headers: { cookie: o.owner.cookie } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="usage-${o.org.slug}-${today}-${today}.csv"`)
    const rows = parseCsv(await res.text())
    expect(rows[0]).toEqual(['day', 'meter', 'dimension', 'quantity'])
    const dims = rows.slice(1).map((r) => r[2])
    // a line break in a value is one space in its key (meters.ts dimensionValue)
    for (const model of models) expect(dims).toContain(`model=${model.replace('\n', ' ')}`)
    // every dimension cell starts with its name (`model=`), so none starts with = + - @; csvCell would prefix one with '
    for (const r of rows.slice(1)) {
      expect(r).toHaveLength(4)
      expect(r[0]).toBe(today)
      expect(/^[=+\-@]/.test(r[2]!)).toBe(false)
    }
    expect((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${o.org.id} and action = 'usage.exported'`)[0].n).toBe(1)

    // for the spreadsheet of a person
    await rec(o, 'ai.tokens.output', 15, today, { model: 'zoë', connectionKind: 'platform' })
    const file = async (separator: string) => (await w.fetch(`${BASE}/api/v1/orgs/${o.org.id}/usage/export?from=${today}&to=${today}&separator=${separator}`, { headers: { cookie: o.owner.cookie } })).arrayBuffer()
    const german = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file('semicolon'))
    expect(german).toStartWith('\uFEFFday;meter;dimension;quantity\r\n')
    expect(german).toContain(`\r\n${today};ai.tokens.output;model=zoë;15\r\n`)
    expect(new TextDecoder().decode(await file('semicolon_point'))).toContain(`${today};ai.tokens.output;model=zoë;15`)
    expect(new TextDecoder().decode(await file('comma'))).toContain(`${today},ai.tokens.output,model=zoë,15`)

    // 6000 dimension keys on one day: two pages, every row once, in order
    await w.t.admin`
      insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity)
      select ${o.org.id}, ${today}::date, 'runner.seconds', 'workspaceId=' || lpad(g::text, 5, '0'), s, 1 from generate_series(1, 6000) g, generate_series(0, 1) s`
    const big = parseCsv(await (await w.fetch(`${BASE}/api/v1/orgs/${o.org.id}/usage/export?from=${today}&to=${today}`, { headers: { cookie: o.owner.cookie } })).text())
    const seconds = big.filter((r) => r[1] === 'runner.seconds' && r[2]!.startsWith('workspaceId='))
    expect(seconds).toHaveLength(6000)
    expect(new Set(seconds.map((r) => r[2])).size).toBe(6000)
    expect(seconds.every((r) => r[3] === '2')).toBe(true)
  })

  test('ten exports an hour per organisation, shared by its people: the 11th answers 429 with Retry-After', async () => {
    const o = await org()
    const d = isoDay(new Date(w.clock.now))
    for (let i = 0; i < 10; i += 1) {
      const res = await w.fetch(`${BASE}/api/v1/orgs/${o.org.id}/usage/export?from=${d}&to=${d}`, { headers: { cookie: (i % 2 ? o.admin : o.owner).cookie } })
      expect(res.status).toBe(200)
      await res.text()
    }
    const r = await get(o.admin, `/api/v1/orgs/${o.org.id}/usage/export?from=${d}&to=${d}`)
    expect([r.status, r.body.error?.code]).toEqual([429, 'rate_limited'])
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${o.org.id} and action = 'usage.exported'`)[0].n).toBe(10)
  })
})

describe('rate limits', () => {
  test('61st summary and plan call of a person in a minute, 31st daily call: 429 with Retry-After', async () => {
    const o = await org()
    const d = isoDay(new Date(w.clock.now))
    w.clock.now = Math.floor(w.clock.now / 60_000) * 60_000 + 1000
    for (let i = 0; i < 60; i += 1) expect((await summaryOf(o)).status).toBe(200)
    const s = await summaryOf(o)
    expect([s.status, Number(s.headers.get('retry-after')) > 0]).toEqual([429, true])
    // another person has their own minute
    expect((await summaryOf(o, o.admin)).status).toBe(200)
    for (let i = 0; i < 30; i += 1) expect((await dailyOf(o, `meter=members&from=${d}&to=${d}`, o.admin)).status).toBe(200)
    expect((await dailyOf(o, `meter=members&from=${d}&to=${d}`, o.admin)).status).toBe(429)
    w.clock.now += 3 * 60_000
  })
})

describe('scripts/plans.ts', () => {
  // a throwaway key for this test's processes only (the script loads the whole configuration and uses no key)
  const MASTER_KEY = randomBytes(32).toString('base64')
  const plans = async (args: string[]) => {
    const proc = Bun.spawn(['bun', 'scripts/plans.ts', ...args], { cwd: PKG, env: { ...process.env, DATABASE_URL: w.t.url, NEXGILE_ENV: 'test', PLATFORM_MASTER_KEY: MASTER_KEY }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }
  const snapshot = async () => JSON.stringify(await w.t.admin`select id, name, limits, features, archived_at from plans order by id`)
  const dir = mkdtempSync(join(tmpdir(), 'plans-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('upsert the dev plans, assign team-test with workspaces.max=5: GET plan shows 5, one plan.assigned row; the same again writes nothing; other overrides: plan.overrides_changed', async () => {
    const o = await org()
    const up = await plans(['upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
    expect([up.code, up.err]).toEqual([0, ''])
    const assign = ['assign', '--org', o.org.slug, '--plan', 'team-test', '--override', 'workspaces.max=5', '--operator', 'manual']
    expect((await plans(assign)).code).toBe(0)
    const view = PlanView.parse((await get(o.viewer, `/api/v1/orgs/${o.org.id}/plan`)).body)
    expect(view.plan).toEqual({ id: 'team-test', name: 'Team (test values)' })
    expect(view.limits).toMatchObject({ 'workspaces.max': 5, 'members.max': 10, 'runner.resource_classes': ['small', 'medium'], 'runner.seconds.monthly': 360000 })
    const rows = async () => (await w.t.admin`select action, actor_type, details from audit_events where org_id = ${o.org.id} and action like 'plan.%' order by occurred_at, id`) as Array<{ action: string; actor_type: string; details: Record<string, unknown> }>
    expect((await rows()).map((r) => [r.action, r.actor_type])).toEqual([['plan.assigned', 'system']])
    expect(JSON.stringify((await rows())[0]!.details)).toContain('manual')
    expect((await plans(assign)).code).toBe(0)
    expect(await rows()).toHaveLength(1)
    expect((await plans(['assign', '--org', o.org.id, '--plan', 'team-test', '--override', 'workspaces.max=null', '--operator', 'manual'])).code).toBe(0)
    expect((await rows()).map((r) => r.action)).toEqual(['plan.assigned', 'plan.overrides_changed'])
    expect(PlanView.parse((await get(o.owner, `/api/v1/orgs/${o.org.id}/plan`)).body).limits['workspaces.max']).toBeNull()
    // the app role cannot change or remove them
    const appUpdate = await w.t.db.withOrg(o.org.id, (tx) => tx.sql`update audit_events set details = '{}' where org_id = ${o.org.id}`).then(() => 'changed', (e: Error) => e.message)
    expect(appUpdate).toContain('permission denied')
    const list = await plans(['list'])
    expect(list.code).toBe(0)
    expect(list.out).toContain('team-test')
  }, 60_000)

  test('an unknown limit key in a file: exit 1 naming it, nothing written; bad overrides and organisations: refused, nothing written', async () => {
    const o = await org()
    const before = await snapshot()
    const file = join(dir, 'unknown.json')
    writeFileSync(file, JSON.stringify([{ id: 'x-plan', name: 'X', limits: { 'workspaces.max': 2, 'nope.max': 1 }, features: {} }]))
    const r = await plans(['upsert', '--file', file])
    expect(r.code).toBe(1)
    expect(r.err).toContain('nope.max')
    expect(await snapshot()).toBe(before)
    const unknownOverride = await plans(['assign', '--org', o.org.slug, '--plan', 'default', '--override', 'nope.max=5', '--operator', 'manual'])
    expect(unknownOverride.code).toBe(2)
    expect(unknownOverride.err).toContain('nope.max')
    const injected = await plans(['assign', '--org', "x'; drop table plans;--", '--plan', 'default', '--operator', 'manual'])
    expect(injected.code).toBe(2)
    expect((await plans(['assign', '--org', 'no-such-org', '--plan', 'default', '--operator', 'manual'])).code).toBe(1)
    expect((await plans(['assign', '--org', o.org.slug, '--plan', 'no-such-plan', '--operator', 'manual'])).code).toBe(1)
    expect(await snapshot()).toBe(before)
    expect((await w.t.admin`select count(*)::int as n from org_plans where org_id = ${o.org.id}`)[0].n).toBe(0)
  }, 60_000)

  test.each([
    ['invalid JSON', '[{"id": '],
    ['an id with capitals', [{ id: 'Team_Test', name: 'T', limits: {}, features: {} }]],
    ['a 41-character id', [{ id: 'a'.repeat(41), name: 'T', limits: {}, features: {} }]],
    ['a path as id', [{ id: '../x', name: 'T', limits: {}, features: {} }]],
    ['a duplicate id', [{ id: 'dup', name: 'A', limits: {}, features: {} }, { id: 'dup', name: 'B', limits: {}, features: {} }]],
    ['a number as a string', [{ id: 'str', name: 'T', limits: { 'workspaces.max': '5' }, features: {} }]],
    ['an unknown resource class', [{ id: 'cls', name: 'T', limits: { 'runner.resource_classes': ['xlarge'] }, features: {} }]],
    ['a feature that is not a boolean', [{ id: 'feat', name: 'T', limits: {}, features: { sso: 'yes' } }]],
    ['a valid plan before a bad one', [{ id: 'good-one', name: 'G', limits: {}, features: {} }, { id: 'bad', name: 'B', limits: { 'members.max': -1 }, features: {} }]],
  ])('plans file with %s: exit 1, nothing written', async (_name, content) => {
    const before = await snapshot()
    const file = join(dir, `${Bun.randomUUIDv7()}.json`)
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
    const r = await plans(['upsert', '--file', file])
    expect(r.code).toBe(1)
    expect(r.err).toContain('nothing was written')
    expect(await snapshot()).toBe(before)
  })

  test('upsert never deletes a plan missing from the file, and updates by id', async () => {
    const file = join(dir, 'one.json')
    writeFileSync(file, JSON.stringify([{ id: 'solo', name: 'Solo', limits: { 'workspaces.max': 1 }, features: { sso: false } }]))
    expect((await plans(['upsert', '--file', file])).code).toBe(0)
    writeFileSync(file, JSON.stringify([{ id: 'solo', name: 'Solo 2', limits: { 'workspaces.max': 2 }, features: {} }]))
    expect((await plans(['upsert', '--file', file])).code).toBe(0)
    const ids = ((await w.t.admin`select id from plans order by id`) as Array<{ id: string }>).map((r) => r.id)
    expect(ids).toContain('default')
    expect(ids).toContain('solo')
    expect((await w.t.admin`select name, limits->>'workspaces.max' as m from plans where id = 'solo'`) as unknown).toEqual([{ name: 'Solo 2', m: '2' }])
    // the default plan seeded by the migration is still there with its values
    expect(((await w.t.admin`select limits from plans where id = 'default'`)[0].limits as Record<string, unknown>)['members.max']).toBe(50)
  })
})
