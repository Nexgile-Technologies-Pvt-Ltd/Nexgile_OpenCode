/** OBS-5: the page with as many Runtimes as an organisation can have, 1,000 areas, and 90 days of numbers. It has to answer within a second. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { STUDIO_ALL_RUNTIMES_LIMITS as L, STUDIO_RUNTIME_LIMITS } from '@nexgile/platform-client'
import { allWorld, type AllWorld } from './all-world.ts'

const RUNTIMES = STUDIO_RUNTIME_LIMITS.runtimes
const AREAS = 5
const DAYS = 90
/** What the acceptance asks for, on a machine that does nothing else. */
const MOST_MS = 1_000

let s: AllWorld
beforeAll(async () => {
  s = await allWorld('obs5many')
}, 120_000)
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

test(`${RUNTIMES} Runtimes with ${RUNTIMES * AREAS} areas and ${DAYS} days: the page answers within a second, with every line and the right sums`, async () => {
  const projects = []
  for (let i = 0; i < 20; i++) projects.push(await s.agents(`Project ${i}`, ['reader', 'payer', 'writer']))
  const releases: Array<Awaited<ReturnType<typeof s.sign>>> = []
  for (const project of projects) releases.push(await s.sign(project, '1.0.0', { daysAgo: 5 }), await s.sign(project, '1.1.0'))
  const { admin } = s.w.t
  const at = new Date(s.w.clock.now)
  const rows = Array.from({ length: RUNTIMES }, (_, i) => ({
    id: Bun.randomUUIDv7(), name: `Plant ${i}`,
    said: { takes: [], health: { ready: true, parts: [], troubles: [] }, releases: null, areas: Array.from({ length: AREAS }, (_, k) => ({ id: `area-${k}`, isTest: false, open: 1, active: [0, 1, 2].map((j) => releases[(i * 7 + k * 3 + j) % releases.length]!) })) },
  }))
  await admin`
    insert into studio_runtimes (id, org_id, name, said, public_key, paired_at, last_seen_at, version, link, keeps_back)
    select r.id, ${s.A}, r.name, r.said, md5(r.name) || '1234567890a', ${at}, ${at}, '1.0.0', 9, '{}' from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(id uuid, name text, said jsonb)`
  await admin`
    insert into studio_runtime_areas (org_id, runtime_id, area, waiting, waiting_since, budget_per, budget_from, budget_to, budget_used_usd, budget_most_usd, told_at)
    select ${s.A}, r.id, 'area-' || k, 1, ${at}, 'month', ${at}::date, ${at}::date, 1, 10, ${at} from studio_runtimes r, generate_series(0, ${AREAS - 1}) k where r.org_id = ${s.A}`
  await admin`
    insert into studio_runtime_numbers (org_id, runtime_id, day, area, package, started, done, failed, canceled, overdue, cost_usd, judged, score_sum, told_at)
    select ${s.A}, r.id, ${at}::date - d, 'area-' || k, p.name, 10, 9, 1, 0, 0, 0.25, 2, 8, ${at}
    from studio_runtimes r, generate_series(0, ${DAYS - 1}) d, generate_series(0, ${AREAS - 1}) k, unnest(array[${projects[0]!.package}, ${projects[1]!.package}]) as p(name) where r.org_id = ${s.A}`
  await admin`analyze studio_runtime_numbers`

  // the first look reads which agents are in the packages
  await s.page()
  const { owner, viewer } = s.c.members.A
  for (const [who, days] of [[owner, 7], [viewer, 7], [viewer, 30], [viewer, 90]] as const) {
    const took: number[] = []
    for (let i = 0; i < 5; i++) {
      const began = performance.now()
      const page = await s.page(who, days)
      took.push(performance.now() - began)
      expect(page.lines).toHaveLength(RUNTIMES * AREAS)
      expect(page.sums).toMatchObject({ runs: { value: RUNTIMES * AREAS * 2 * days * 10, without: 0 }, failed: { value: RUNTIMES * AREAS * 2 * days, without: 0 }, costUsd: { value: String(RUNTIMES * AREAS * 2 * days * 0.25) } })
      s.w.clock.now += 1_000
    }
    const middle = took.sort((a, b) => a - b)[2]!
    console.log(`${days} days, ${who === owner ? 'an Owner' : 'a Viewer'}: ${took.map((ms) => Math.round(ms)).join(', ')} ms`)
    expect([days, middle < MOST_MS]).toEqual([days, true])
  }
  const page = await s.page()
  expect(page.nobody).toHaveLength(60)
  // each package that stands somewhere with 1.0.0 is behind, with 20 places at most and the number of the rest
  expect(page.behind).toHaveLength(20)
  const places = page.behind.reduce((sum, one) => sum + one.places.length + one.morePlaces, 0)
  expect(places).toBe(rows.reduce((sum, { said }) => sum + said.areas.reduce((all, { active }) => all + active.filter(({ version }) => version === '1.0.0').length, 0), 0))
}, 240_000)

test('with more lines than one answer has, the page and the name of the file say how many there are', async () => {
  const csv = async () => (await s.call(s.c.members.A.owner, 'GET', '/all-runtimes/csv?days=1'))
  expect((await csv()).headers.get('content-disposition')).not.toContain('first')
  await s.w.t.admin`
    insert into studio_runtime_numbers (org_id, runtime_id, day, area, package, started, done, failed, canceled, overdue, cost_usd, judged, score_sum, told_at)
    select ${s.A}, r.id, ${new Date(s.w.clock.now)}::date, 'gone-' || k, 'x', 1, 1, 0, 0, 0, 0, 0, 0, ${new Date(s.w.clock.now)} from studio_runtimes r, generate_series(1, 30) k where r.org_id = ${s.A}`
  const page = await s.page(s.c.members.A.owner, 1)
  expect([page.lines.length, page.moreLines]).toEqual([L.lines, RUNTIMES * (AREAS + 30) - L.lines])
  const file = await csv()
  expect([file.status, file.text.split('\r\n').length]).toEqual([200, L.lines + 2])
  expect(file.headers.get('content-disposition')).toContain(`-first-${L.lines}-of-${RUNTIMES * (AREAS + 30)}.csv`)
}, 120_000)
