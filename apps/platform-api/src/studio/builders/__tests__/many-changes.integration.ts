/**
 * SEE-4 on PostgreSQL through platform-api: how long the report of who builds takes in a large organisation: 1,000 people changed 1,000 projects 300,000 times in a
 * year, which has 620,000 files, 30,000 tries of this month and the numbers of those before. Run by `bun run test:platform studio/builders`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioBuildersReport } from '@nexgile/platform-client'
import { allWorld, type AllWorld } from '../../all-runtimes/__tests__/all-world.ts'

setDefaultTimeout(240_000)
const [PROJECTS, VERSIONS, PEOPLE] = [1_000, 300, 1_000]

let s: AllWorld
beforeAll(async () => {
  s = await allWorld('many-changes')
}, 180_000)
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

test('a report over twelve months of a large organisation is there in under ten seconds, also by person and project', async () => {
  const { admin } = s.w.t
  const runtime = await s.connect('Berlin', [{ id: 'tests', isTest: true }])
  await admin`insert into users (id, primary_email, display_name) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'person-' || n || '@acme.test', 'Person ' || n from generate_series(1, ${PEOPLE}::int) n`
  await admin`insert into memberships (org_id, user_id, role) select ${s.A}, ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'editor' from generate_series(1, ${PEOPLE}::int) n`
  await admin`
    insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_at, updated_at)
    select ('10000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid, ${s.A}, 'Project ' || p, '', ${VERSIONS}, 20, 0, 0, now(), now() from generate_series(1, ${PROJECTS}::int) p`
  // the last one is 329 days old: on the first of a month the last twelve months are no more than 334 days
  await admin`
    insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, message, file_count, size_bytes, changed_count)
    select ${s.A}, ('10000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid, v, 'person', ('00000000-0000-4000-8000-' || lpad((1 + (p * 7 + v / 10) % ${PEOPLE})::text, 12, '0'))::uuid,
      to_timestamp(${s.w.clock.now / 1_000}) - ((${VERSIONS}::int - v) * 1.1 + 0.1) * interval '1 day', '', 20, 0, 2
    from generate_series(1, ${PROJECTS}::int) p cross join generate_series(1, ${VERSIONS}::int) v`
  // twenty files in the first version, and two that change in each later one
  await admin`
    insert into studio_files (org_id, project_id, path, from_version, to_version, content, sha256, size_bytes)
    select ${s.A}, ('10000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid, (array['agents/', 'workflows/', 'documents/', 'ontology/rules/', 'tests/'])[1 + f % 5] || 'file-' || f || case when f % 5 = 2 then '.md' else '.yaml' end,
      case when k = 0 then 1 else (f / 2 + 1) + (k - 1) * 10 + 1 end, nullif(least((f / 2 + 1) + k * 10 + 1, ${VERSIONS}::int + 1), ${VERSIONS}::int + 1), repeat('A line of a file. ', 60), ${'a'.repeat(64)}, 1000
    from generate_series(1, ${PROJECTS}::int) p cross join generate_series(0, 19) f cross join generate_series(0, 30) k where k = 0 or (f / 2 + 1) + (k - 1) * 10 + 1 <= ${VERSIONS}::int`
  await admin`
    insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at)
    select gen_random_uuid(), ${s.A}, ${runtime.id}, 'try', 1, 'tests', ('10000000-0000-4000-8000-' || lpad((1 + n % ${PROJECTS})::text, 12, '0'))::uuid, 1, 'x', ('00000000-0000-4000-8000-' || lpad((1 + n % ${PEOPLE})::text, 12, '0'))::uuid,
      to_timestamp(${s.w.clock.now / 1_000}) - (n % 29) * interval '1 day', now() from generate_series(1, 30000) n`
  await admin`insert into studio_tries (id, org_id, project_id, group_id, start_kind, start_id, cost_usd, changes, stored_bytes) select id, org_id, project_id, id, 'agent', 'one', 0.01, 0, 0 from studio_runtime_orders`
  await admin`
    insert into studio_try_days (org_id, project_id, person_id, day, kind, number, cost_usd)
    select ${s.A}, ('10000000-0000-4000-8000-' || lpad((1 + n % ${PROJECTS})::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad((1 + n % ${PEOPLE})::text, 12, '0'))::uuid, (now() - (31 + n % 330) * interval '1 day')::date, 'try', 3, 0.03 from generate_series(1, 100000) n`
  await admin`analyze`
  const { files } = (await admin<Array<{ files: number }>>`select count(*)::int as files from studio_files where org_id = ${s.A}`)[0]!
  expect(files).toBeGreaterThan(600_000)
  const ms: Record<string, number> = {}
  for (const query of ['time=30_days', 'time=12_months', 'time=12_months&by=project', 'time=12_months&by=person&then=project', 'time=12_months&by=month&then=person']) {
    await s.ok(s.c.members.A.owner, 'GET', `/builders?${query}`)
    const from = performance.now()
    const found = StudioBuildersReport.parse(await s.ok(s.c.members.A.owner, 'GET', `/builders?${query}`))
    ms[query] = Math.round(performance.now() - from)
    if (query === 'time=12_months') expect([found.lines.length, found.total.changes, found.total.projects]).toEqual([1_000, PROJECTS * VERSIONS, PROJECTS])
  }
  console.log(`who builds, ${files} files: ${JSON.stringify(ms)} ms`)
  expect(Math.max(...Object.values(ms))).toBeLessThan(10_000)
})
