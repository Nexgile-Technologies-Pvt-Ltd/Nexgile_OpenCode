#!/usr/bin/env bun
/**
 * The specs list routes under load (SPC-01, non-functional): fills a database made by PLT-02's `createTestDatabase()`
 * with one organisation of 500 projects and 500 specs in each (three documents, one version each and one activity
 * row per spec, as `createSpec` writes them), then calls each list route through the real route stack (in process:
 * session, authorization, rate limits, validation) and prints the p50, p95 and largest time of each, with the machine
 * it ran on. Exits 1 when a p95 is above the budget (150 ms).
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/scripts/seed-specs-load.ts
 *   … --projects=500 --specs=500 --requests=200 --budget-ms=150
 *
 * With `--features` it measures the pages of a large project instead (BIG-1): one project of each size, up to 1,000 features with as
 * many designs (`src/specs/seed-large-product.ts`), and what each page and the search read of it. The budget is 1,000 ms then.
 *
 *   … --features=200,500,1000 --requests=40
 *
 * The rows are written with set-based SQL (the service functions would take an hour for 250,000 specs); their shape
 * is the service's: the starter documents' text and hash, the workflow `createSpec` stores, an owner per project.
 * Every other project is visible to the organisation; the organisation editor is a member of one private project in
 * ten, so their project list runs the visibility filter. The database is dropped at the end.
 */
import { cpus, totalmem } from 'node:os'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { SPEC_DOC_KINDS_BY_TYPE } from '@nexgile/spec-model/types'
import { ROUTES } from '@nexgile/platform-client'
import { SEED_FEATURES_MAX, seedLargeProduct } from '../src/specs/seed-large-product.ts'
import { createProject, DEFAULT_SPECS_LIMITS, newWorkflow } from '../src/specs/store.ts'
import { LARGE_PRODUCT_PAGES, LARGE_PRODUCT_SEARCHES, largeProductPath } from '../test/helpers/large-product-pages.ts'
import { orgsWorld, twoOrgs, type Answer, type Person } from '../test/helpers/two-orgs.ts'

const arg = (name: string, fallback: number): number => {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1`)
  return n
}

/** The sizes of `--features`; empty: the lists of specs are measured. */
const SIZES = (process.argv.find((a) => a.startsWith('--features='))?.split('=')[1]?.split(',') ?? []).map(Number)
if (SIZES.some((n) => !Number.isInteger(n) || n < 1 || n > SEED_FEATURES_MAX)) throw new Error(`--features needs numbers from 1 to ${SEED_FEATURES_MAX}, such as 200,500,1000`)
const PROJECTS = arg('projects', 500)
const SPECS = arg('specs', 500)
const REQUESTS = arg('requests', SIZES.length > 0 ? 40 : 200)
const BUDGET_MS = arg('budget-ms', SIZES.length > 0 ? 1_000 : 150)
const WARMUP = SIZES.length > 0 ? 3 : 20

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number
const ms = (n: number) => `${n.toFixed(1)} ms`

if (!process.env.TEST_DATABASE_URL) {
  console.error('seed-specs-load: set TEST_DATABASE_URL to the local PostgreSQL (docs/cloud/local-stack.md)')
  process.exit(2)
}

const w = await orgsWorld({ config: { specs: { maxProjectsPerOrg: PROJECTS + 1, maxMembersPerProject: 500, maxSpecsPerProject: SPECS + 1, maxDocumentsPerProject: SPECS * 3 + 3, maxDocumentBytes: 524_288, maxTitleChars: 200 } } })

async function printMachine(): Promise<void> {
  const [{ version }] = (await w.t.admin`select version()`) as [{ version: string }]
  const cpu = cpus()
  console.log('')
  console.log(`Machine: ${cpu[0]?.model ?? 'unknown CPU'} × ${cpu.length}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, ${process.platform} ${process.arch}, Bun ${Bun.version}`)
  console.log(`Database: ${version.split(' on ')[0]}`)
}

/** The lists of an organisation with many projects and specs; answers whether one is over the budget. */
async function lists(): Promise<boolean> {
  const ctx = await twoOrgs(w)
  const orgId = ctx.orgA.id
  const owner = ctx.members.A.owner
  const editor = ctx.members.A.editor
  const kinds = SPEC_DOC_KINDS_BY_TYPE.feature
  const docs = kinds.map((kind) => {
    const markdown = buildStarterDocument(kind, 'Load spec', undefined, 'feature')
    return { kind, title: kind[0]?.toUpperCase() + kind.slice(1), markdown, sha: sha256Hex(markdown), size: Buffer.byteLength(markdown, 'utf8') }
  })
  const workflow = newWorkflow('feature', {}, w.clock.now)

  // ---- fill ----
  const filled = performance.now()
  const sql = w.t.admin
  for (let p = 0; p < PROJECTS; p++) {
    const projectId = Bun.randomUUIDv7()
    const at = new Date(w.clock.now - (PROJECTS - p) * 60_000)
    const visibility = p % 2 === 0 ? 'organisation' : 'private'
    await sql.begin(async (tx) => {
      await tx`
        insert into spec_projects (id, org_id, key, name, visibility, created_by, created_at, updated_at)
        values (${projectId}, ${orgId}, ${`L${p.toString(36).toUpperCase().padStart(4, '0')}`}, ${`Load project ${p + 1}`}, ${visibility}, ${owner.userId}, ${at}, ${at})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at) values (${orgId}, ${projectId}, ${owner.userId}, 'owner', ${owner.userId}, ${at}, ${at})`
      if (visibility === 'private' && p % 10 === 1) {
        await tx`insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at) values (${orgId}, ${projectId}, ${editor.userId}, 'editor', ${owner.userId}, ${at}, ${at})`
      }
      await tx`
        insert into specs (id, org_id, project_id, slug, title, type, workflow, created_by, created_at, updated_at)
        select gen_random_uuid(), ${orgId}, ${projectId}, 'load-spec-' || n, 'Load spec ' || n, 'feature', ${workflow}::jsonb, ${owner.userId},
               ${at}::timestamptz + n * interval '1 second', ${at}::timestamptz + n * interval '1 second'
        from generate_series(1, ${SPECS}) as n`
      for (const d of docs) {
        await tx`
          insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes, created_at, updated_at)
          select gen_random_uuid(), ${orgId}, ${projectId}, s.id, ${d.kind}, ${d.title}, ${d.markdown}, ${d.sha}, ${d.size}, s.created_at, s.created_at
          from specs s where s.project_id = ${projectId}`
      }
      await tx`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
        select gen_random_uuid(), ${orgId}, d.id, ${projectId}, 'auto', d.markdown, d.markdown_sha256, ${owner.userId}, d.created_at
        from spec_documents d where d.project_id = ${projectId}`
      await tx`
        insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, spec_id, data, at)
        select ${orgId}, ${projectId}, ${owner.userId}, 'person', 'specs.spec.created', 'spec', s.id::text, s.id,
               jsonb_build_object('project_id', ${projectId}::text, 'type', 'feature', 'flow', 'requirements-first', 'documents', 3), s.created_at
        from specs s where s.project_id = ${projectId}`
    })
    if ((p + 1) % 50 === 0) console.log(`[seed-specs-load] ${p + 1} of ${PROJECTS} projects filled`)
  }
  await sql`analyze`
  const fillSeconds = (performance.now() - filled) / 1000
  const [{ projects, specs, documents }] = (await sql`
    select (select count(*)::int from spec_projects) as projects, (select count(*)::int from specs) as specs, (select count(*)::int from spec_documents) as documents`) as [{ projects: number; specs: number; documents: number }]
  const [project] = (await sql`select id from spec_projects where org_id = ${orgId} order by created_at desc limit 1`) as Array<{ id: string }>
  const projectId = project?.id as string

  // ---- measure ----
  const base = `/api/v1/orgs/${orgId}`
  const page2 = (await w.call(owner, 'GET', `${base}/spec-projects/${projectId}/specs?limit=25`)).body.nextCursor as string | null
  const cases: Array<{ route: string; who: Person; label: string; path: string } | false> = [
    { route: 'specs.projects.list', who: owner, label: 'owner, limit 25', path: `${base}/spec-projects?limit=25` },
    { route: 'specs.projects.list', who: owner, label: 'owner, limit 100', path: `${base}/spec-projects?limit=100` },
    { route: 'specs.projects.list', who: editor, label: 'org editor (visibility filter), limit 25', path: `${base}/spec-projects?limit=25` },
    { route: 'specs.specs.list', who: owner, label: `${SPECS} specs, limit 25`, path: `${base}/spec-projects/${projectId}/specs?limit=25` },
    { route: 'specs.specs.list', who: owner, label: `${SPECS} specs, limit 100`, path: `${base}/spec-projects/${projectId}/specs?limit=100` },
    // a second page exists only with more than 25 specs
    !!page2 && { route: 'specs.specs.list', who: owner, label: 'page 2, limit 25', path: `${base}/spec-projects/${projectId}/specs?limit=25&cursor=${encodeURIComponent(page2)}` },
    { route: 'specs.members.list', who: owner, label: 'limit 25', path: `${base}/spec-projects/${projectId}/members?limit=25` },
    { route: 'specs.repositories.list', who: owner, label: 'limit 25', path: `${base}/spec-projects/${projectId}/repositories?limit=25` },
    { route: 'specs.activity.list', who: owner, label: `${SPECS} rows, limit 50`, path: `${base}/spec-projects/${projectId}/activity?limit=50` },
  ]
  const rows: Array<{ route: string; label: string; p50: number; p95: number; max: number; ok: boolean }> = []
  for (const c of cases) {
    if (!c) continue
    // a minute later for each case, so the per-person read limit (600 a minute) never answers 429
    w.clock.now += 61_000
    const times: number[] = []
    for (let i = 0; i < WARMUP + REQUESTS; i++) {
      const t0 = performance.now()
      const res: Answer = await w.call(c.who, 'GET', c.path)
      const took = performance.now() - t0
      if (res.status !== 200) throw new Error(`${c.route} (${c.label}) answered ${res.status}: ${res.text.slice(0, 200)}`)
      if (i >= WARMUP) times.push(took)
    }
    times.sort((a, b) => a - b)
    const p95 = percentile(times, 95)
    rows.push({ route: c.route, label: c.label, p50: percentile(times, 50), p95, max: times[times.length - 1] as number, ok: p95 <= BUDGET_MS })
  }

  // ---- report ----
  await printMachine()
  console.log(`Data: ${projects} projects, ${specs} specs, ${documents} documents (filled in ${fillSeconds.toFixed(0)} s); ${REQUESTS} requests per row after ${WARMUP} warm-up requests`)
  console.log('')
  console.log(`| Route | Case | p50 | p95 | Max | p95 ≤ ${BUDGET_MS} ms |`)
  console.log('|---|---|---|---|---|---|')
  for (const r of rows) console.log(`| \`${r.route}\` | ${r.label} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.max)} | ${r.ok ? 'yes' : '**no**'} |`)
  return rows.some((r) => !r.ok)
}

/** The pages of a project of each size. */
async function largeProjects(): Promise<boolean> {
  const { orgA, members } = await twoOrgs(w)
  const { owner, editor } = members.A
  const measured = new Map<string, Array<{ p50: number; p95: number }>>()
  const filled: string[] = []
  for (const features of SIZES) {
    const by = { userId: owner.userId, source: 'person' as const }
    const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
    const key = `L${features}`
    const project = await w.t.db.withOrg(orgA.id, (tx) => createProject(tx, sctx, by, { name: `Shop of ${features}`, key, description: '', visibility: 'organisation' }), { userId: owner.userId })
    const made = await seedLargeProduct(w.t.db, { orgId: orgA.id, projectId: project.id, ownerId: owner.userId, otherId: editor.userId, features, designs: features, specs: Math.ceil(features / 10) })
    filled.push(`${features} features in ${made.seconds.toFixed(0)} s`)
    await w.t.admin`analyze`
    const measure = async (name: string, path: (i: number) => string) => {
      const times: number[] = []
      for (let i = 0; i < WARMUP + REQUESTS; i++) {
        // slow enough for the limits of reads and of searches
        w.clock.now += 3_000
        const t0 = performance.now()
        const res: Answer = await w.call(owner, 'GET', path(i))
        const took = performance.now() - t0
        if (res.status !== 200) throw new Error(`${name} answered ${res.status}: ${res.text.slice(0, 200)}`)
        if (i >= WARMUP) times.push(took)
      }
      times.sort((a, b) => a - b)
      measured.set(name, [...(measured.get(name) ?? []), { p50: percentile(times, 50), p95: percentile(times, 95) }])
    }
    for (const id of Object.values(LARGE_PRODUCT_PAGES).flatMap((routes) => Object.keys(routes) as Array<keyof typeof ROUTES>)) {
      await measure(id, (i) => largeProductPath(ROUTES[id].path, orgA.id, project.id, made.featureIds[(i * 37) % features]!))
    }
    await measure('specs.search.query', (i) => `/api/v1/orgs/${orgA.id}/specs-search?${new URLSearchParams({ q: `project:${key} ${LARGE_PRODUCT_SEARCHES[i % LARGE_PRODUCT_SEARCHES.length]}`, partly: 'true' })}`)
  }
  await printMachine()
  console.log(`Data: ${filled.join(', ')}, with as many designs; ${REQUESTS} requests per number after ${WARMUP} warm-up requests. Median / 95 of 100, in ms`)
  console.log('')
  console.log(`| Route | ${SIZES.map((n) => `${n} features`).join(' | ')} |`)
  console.log(`|---|${SIZES.map(() => '---').join('|')}|`)
  for (const [id, sizes] of measured) console.log(`| \`${id}\` | ${sizes.map(({ p50, p95 }) => `${p50.toFixed(0)} / ${p95 > BUDGET_MS ? `**${p95.toFixed(0)}**` : p95.toFixed(0)}`).join(' | ')} |`)
  return [...measured.values()].flat().some(({ p95 }) => p95 > BUDGET_MS)
}

let failed = false
try {
  failed = await (SIZES.length > 0 ? largeProjects() : lists())
} finally {
  await w.close()
}
process.exit(failed ? 1 : 0)
