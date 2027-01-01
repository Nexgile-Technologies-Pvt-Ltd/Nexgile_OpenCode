/**
 * BIG-1 on PostgreSQL: how long a project with 1,000 features and 1,000 designs takes (docs/specs/features.md, "Limits").
 *
 * - What its pages read, and the search: under a second each, for nineteen answers of twenty (`test/helpers/large-product-pages.ts`).
 * - The same pages right after an import wrote all of it, when PostgreSQL has no numbers of the rows yet: within two seconds each. A read whose
 *   plan is bad then takes twenty, and nothing says so to whoever only looks at a page that is a minute old.
 * - What goes on in the background: the export, a Word file of every requirement, and the comparison with its code. Under a
 *   minute each, with 12,000 rules that have lines of code behind them, and a Git host that takes 40 ms for each file: when files
 *   are read one after the other the comparison is over its time.
 * - A copy of all of it, for which the person waits, and the home page of the copy, which reads its 50,000 rules for the first time.
 *
 * A budget is some times what it takes here, so that a slower machine passes and a list that asks once for each of its
 * entries does not. That the number of statements does not grow: `project-room.integration.ts`. In a browser:
 * apps/web/e2e/specs/specs-large-project.e2e.ts. Run by `bun run test:platform large-product` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { LATE_STATISTICS, lateStatistics } from '@nexgile/db/src/testing.ts'
import { FeatureRecheck, LatestFeatureRecheck, PROJECT_COPY_PARTS, ROUTES, type SpecDocumentFile } from '@nexgile/platform-client'
import { unzipSync } from 'fflate'
import { setFullDepth } from '../../../test/helpers/full-depth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { LARGE_PRODUCT_PAGES, LARGE_PRODUCT_SEARCH_MS, LARGE_PRODUCT_SEARCHES, largeProductPath } from '../../../test/helpers/large-product-pages.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { TreeCache } from '../design-docs/tree-cache.ts'
import { MAKE_JOB } from '../doc-files/files.ts'
import { documentFilesEnv, registerDocumentFileJobs } from '../doc-files/routes.ts'
import { lookAtProject, type RecheckLookEnv } from '../feature-rechecks/look.ts'
import { InMemoryGitHostClient } from '../repo-sync/__tests__/memory-host.ts'
import { REQUIREMENTS_PER_FEATURE, seedLargeProduct, type LargeProduct } from '../seed-large-product.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(180_000)

const FEATURES = 1_000
let w: OrgsWorld
let collab: CollabService
let queue: JobQueue
let A = ''
let projectId = ''
let product: LargeProduct
const registry = new JobRegistry()
const P = {} as Record<'owner' | 'editor', Person>
const org = () => `/api/v1/orgs/${A}`
const of = (path = '') => `${org()}/spec-projects/${projectId}${path}`

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'large')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  queue = createJobQueue(w.t.db)
  registerDocumentFileJobs(registry, () => documentFilesEnv(w.deps))
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const by = { userId: P.owner.userId, source: 'person' as const }
  projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const { id } = await createProject(tx, sctx, by, { name: 'Shop', key: 'LARGE', description: 'BIG-1', visibility: 'private' })
      await putMember(tx, sctx, by, id, P.editor.userId, 'editor')
      return id
    },
    { userId: P.owner.userId },
  )
  product = await seedLargeProduct(w.t.db, { orgId: A, projectId, ownerId: P.owner.userId, otherId: P.editor.userId, features: FEATURES, designs: FEATURES, specs: 100, numbered: true })
  // as the database does by itself some time after so many new rows
  await w.t.admin`analyze`
}, 180_000)

afterAll(async () => {
  await collab?.close()
  await w?.close()
})

// a new hour for the limits
beforeEach(() => {
  w.clock.now += 3_601_000
})

const said: string[] = []
/** The time that 95 of 100 calls stay under. */
async function p95(times: number, call: (i: number) => Promise<unknown>): Promise<number> {
  const all: number[] = []
  for (let i = 0; i < times; i++) {
    const from = performance.now()
    await call(i)
    all.push(performance.now() - from)
  }
  return all.sort((a, b) => a - b)[Math.ceil(times * 0.95) - 1]!
}
/** Work in the background, and the seconds it may take. */
async function timed<T>(name: string, seconds: number, work: () => Promise<T>): Promise<T> {
  const from = performance.now()
  const out = await work()
  const ms = performance.now() - from
  said.push(`${name}: ${(ms / 1000).toFixed(1)} s`)
  expect({ name, inTime: ms < seconds * 1_000 }).toEqual({ name, inTime: true })
  return out
}

const get = (path: string) => w.call(P.editor, 'GET', path)
/** With `specs.full_depth` the pages of features are read by more of what a page asks for. */
const fullDepth = (on: boolean) => setFullDepth(w, on, A)

for (const on of [false, true]) test(`what its pages read, and the search, stay quick, with specs.full_depth ${on ? 'on' : 'off'}`, async () => {
  await fullDepth(on)
  const slow: string[] = []
  const measure = async (name: string, budget: number, call: (i: number) => string) => {
    const ms = await p95(20, async (i) => {
      w.clock.now += 1_000
      const res = await get(call(i))
      expect([name, res.status]).toEqual([name, 200])
    })
    said.push(`${name}: ${Math.round(ms)} ms`)
    if (ms > budget) slow.push(`${name}: ${Math.round(ms)} ms, more than ${budget}`)
  }
  for (const [page, routes] of Object.entries(LARGE_PRODUCT_PAGES)) {
    for (const [id, budget] of Object.entries(routes)) {
      const { path } = ROUTES[id as keyof typeof ROUTES]
      // another feature each time
      await measure(`${page}, ${id}`, budget, (i) => largeProductPath(path, A, projectId, product.featureIds[i * 37]!))
    }
  }
  await measure('search', LARGE_PRODUCT_SEARCH_MS, (i) => `${org()}/specs-search?${new URLSearchParams({ q: `project:LARGE ${LARGE_PRODUCT_SEARCHES[i % LARGE_PRODUCT_SEARCHES.length]}`, partly: 'true' })}`)
  expect(slow).toEqual([])
})

/** Of an answer while PostgreSQL knows nothing of the rows. */
const JUST_WRITTEN_MS = 2_000

for (const on of [false, true]) for (const known of LATE_STATISTICS) {
  test(`right after an import, when PostgreSQL knows ${known === 'none' ? 'nothing of the tables' : 'the tables as empty'}, no page waits, with specs.full_depth ${on ? 'on' : 'off'}`, async () => {
    await fullDepth(on)
    const tables = ['feature_rules', 'requirement_sources', 'requirement_source_code', 'spec_documents', 'spec_document_versions', 'spec_document_links', 'spec_document_mentions', 'spec_design_components', 'spec_feature_links', 'specs', 'spec_comment_threads', 'spec_comments', 'work_items']
    await lateStatistics(w.t.admin, known, tables)
    try {
      const slow: string[] = []
      for (const [page, routes] of Object.entries(LARGE_PRODUCT_PAGES)) {
        for (const [id, budget] of Object.entries(routes)) {
          w.clock.now += 1_000
          const from = performance.now()
          const res = await get(largeProductPath(ROUTES[id as keyof typeof ROUTES].path, A, projectId, product.featureIds[37]!))
          const ms = Math.round(performance.now() - from)
          if (res.status !== 200 || ms > Math.max(JUST_WRITTEN_MS, budget)) slow.push(`${page}, ${id}: ${res.status} after ${ms} ms`)
          // a number that takes too long is left out, and the page comes without it
          if (id === 'specs.projects.home' && JSON.stringify(res.body.stages).includes('failed')) slow.push(`${page}, ${id}: ${JSON.stringify(res.body.stages)}`)
        }
      }
      expect(slow).toEqual([])
    } finally {
      for (const table of tables) await w.t.admin`alter table ${w.t.admin(table)} reset (autovacuum_enabled)`
      await w.t.admin`analyze`
    }
  })
}

test('what a line of automations costs in a month is there at once, also where people write all day', async () => {
  await fullDepth(true)
  // three weeks of work: each document changed three times, and rows about other things, whose ids are none of a document
  await w.t.admin`
    insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, document_id, at)
    select ${A}, ${projectId}, ${P.editor.userId}, 'person', 'specs.document.changed', 'spec_document', d.id::text, d.id, ${new Date(w.clock.now)}::timestamptz - make_interval(days => n * 7)
    from spec_documents d cross join generate_series(1, 3) n where d.org_id = ${A} and d.project_id = ${projectId}`
  await w.t.admin`
    insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, at)
    select ${A}, ${projectId}, ${P.editor.userId}, 'person', 'specs.label.created', 'label', 'label ' || n, ${new Date(w.clock.now)}::timestamptz from generate_series(1, 500) n`
  await w.t.admin`update spec_projects set created_at = ${new Date(w.clock.now - 60 * 86_400_000)} where id = ${projectId}`
  // PostgreSQL has not counted any of it yet
  const tables = ['spec_activity', 'spec_documents']
  await lateStatistics(w.t.admin, 'of an empty table', tables)
  try {
    const { body } = await timed('the automations page after 6,900 edits', 2, () => get(of('/automations/overview')))
    const { cost } = body.lines.find((l: { month?: { cost: { basis: string; runs: number } } }) => l.month?.cost.basis === 'pace').month
    // three runs in 28 days for each feature and for the requirements and the design of the 100 changes; none for a document that the automation does not read
    expect(cost.runs).toBe(Math.round(((3 * (FEATURES + 2 * 100)) / 28) * 30))
  } finally {
    for (const table of tables) await w.t.admin`alter table ${w.t.admin(table)} reset (autovacuum_enabled)`
    await w.t.admin`analyze`
  }
})

/** Runs the waiting jobs of a kind, as the worker does. */
async function runJobs(kind: string): Promise<void> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status = 'queued'`
  for (const job of await queue.claim('large-test', [kind], 10, 600)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(kind)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'large-test')
  }
}

test('the export holds all of it, and is there in seconds', async () => {
  const bytes = await timed('export', 10, async () => {
    const res = await w.fetch(`${BASE}${of('/archive.zip')}`, { headers: authHeaders(P.editor, BASE) })
    expect(res.status).toBe(200)
    return new Uint8Array(await res.arrayBuffer())
  })
  const names = Object.keys(unzipSync(bytes))
  const [first] = (await w.t.admin`select name from spec_documents where id = ${product.featureIds[0]!}`) as Array<{ name: string }>
  expect(names.filter((n) => /feature-[^/]+\.md$/.test(n) || n.includes('/features/')).length).toBeGreaterThanOrEqual(FEATURES)
  expect(names.some((n) => n.includes(first!.name))).toBe(true)
  expect(names.length).toBeGreaterThanOrEqual(2 * FEATURES)
})

// a PDF of so much text comes in volumes (`doc-files/__tests__/files.integration.ts`) and takes about seven times as long
test('one Word file of every requirement is made in under a minute', async () => {
  const asked = await w.call(P.editor, 'POST', of('/document-files'), { format: 'docx', of: { module: 'requirements' } })
  expect([asked.status, asked.body?.error ?? null]).toEqual([202, null])
  await timed('Word file', 60, () => runJobs(MAKE_JOB))
  const file = (await get(`${org()}/document-files/${asked.body.id}`)).body as SpecDocumentFile
  expect(file).toMatchObject({ status: 'ready', failure: null, documents: FEATURES + 100, fileName: 'large-requirements.docx' })
})

/** What a feature's code says; a change of `limit` is one of the rules. */
const code = (name: string, limit: number) => Array.from({ length: REQUIREMENTS_PER_FEATURE }, (_, i) => `export function rule${i}_${name}(entries: number): boolean {\n  return entries > ${i === 0 ? limit : 10 * i}\n}\n`).join('\n')

test('a copy of all of it is there in seconds, with its tree, links, search and rules, and its home page opens', async () => {
  const made = await timed('a copy', 25, () => w.call(P.owner, 'POST', of('/copy'), { name: 'Shop two', key: 'LARGE2', visibility: 'private', parts: [...PROJECT_COPY_PARTS] }))
  expect([made.status, made.body?.error ?? null]).toEqual([201, null])
  const { project, copy } = ROUTES['specs.projects.copy'].response.parse(made.body)
  expect(copy).toMatchObject({ status: 'done', failedPart: null })
  const home = await timed('the home page of the copy', 10, () => w.call(P.owner, 'GET', `${org()}/spec-projects/${project.id}/home`))
  expect([home.status, home.body?.error ?? null]).toEqual([200, null])
  // what stands beside the texts is what the project it comes from has
  const of1 = async (id: string) =>
    Object.fromEntries(
      await Promise.all(
        (
          [
            ['features', `select count(*)::int as n from spec_documents where project_id = $1 and kind = 'feature' and deleted_at is null`],
            ['designs', `select count(*)::int as n from spec_documents where project_id = $1 and kind = 'system_design' and deleted_at is null`],
            ['documents with a version', `select count(distinct v.document_id)::int as n from spec_document_versions v join spec_documents d on d.org_id = v.org_id and d.id = v.document_id and d.spec_id is null where v.project_id = $1`],
            ['features under a feature', `select count(*)::int as n from spec_documents where project_id = $1 and parent_id is not null`],
            ['rules', `select count(*)::int as n from feature_rules where project_id = $1`],
            ['links between documents', `select count(*)::int as n from spec_document_links where project_id = $1 and target_document_id is not null`],
            ['mentions', `select count(*)::int as n from spec_document_mentions where project_id = $1`],
            ['components', `select count(*)::int as n from spec_design_components where project_id = $1`],
            ['parts of the search', `select count(*)::int as n from spec_search_chunks c join spec_documents d on d.org_id = c.org_id and d.id = c.document_id where c.project_id = $1 and d.kind in ('feature', 'system_design', 'product', 'steering')`],
          ] as const
        ).map(async ([name, q]) => [name, ((await w.t.admin.unsafe(q, [id])) as Array<{ n: number }>)[0]!.n]),
      ),
    )
  const [from, to] = [await of1(projectId), await of1(project.id)]
  expect(to).toEqual(from)
  expect(to).toMatchObject({ features: FEATURES, designs: FEATURES })
  const found = await w.call(P.owner, 'GET', `${org()}/specs-search?${new URLSearchParams({ q: 'project:LARGE2 BR-731' })}`)
  expect([found.status, found.body?.items?.length > 0]).toEqual([200, true])
})

test('the comparison with its code, 12,000 rules with lines behind them and 200 changed files, takes under a minute', async () => {
  const path = (i: number) => `src/part-${i % 40}/feature-${i}.ts`
  const files = Object.fromEntries(product.featureIds.map((_, i) => [path(i), code(`f${i}`, 100)]))
  const host = new InMemoryGitHostClient('main', files)
  host.fileReadDelayMs = 40
  const before = host.branches.get('main')!
  const [git, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const now = new Date(w.clock.now)
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${git}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'read', metadata: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A}, ${git}, 'github', '52000', 'octo-org/shop', 'main', true, 'https://github.test/octo-org/shop', 'https://github.test/octo-org/shop.git', ${now})`
  const connected = await w.call(P.owner, 'POST', of('/repositories'), { gitRepositoryId: repository })
  expect([connected.status, connected.body?.error ?? null]).toEqual([201, null])
  const at: string = connected.body.id
  // three lines for each requirement
  await w.t.admin`
    with f as (select id, ordinality - 1 as i from unnest(${`{${product.featureIds.join(',')}}`}::uuid[]) with ordinality as u(id, ordinality)),
    rules as (select r.document_id, r.ref, r.text, r.text_key, f.i, row_number() over (partition by r.document_id order by r.position) - 1 as n from feature_rules r join f on f.id = r.document_id where r.ref like 'REQ-F%' and r.gone_at is null),
    made as (
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      select gen_random_uuid(), ${A}, ${projectId}, document_id, ref, left(text, 1000), 'code', text_key, 'agent', ${now}, ${now} from rules returning id, document_id, anchor)
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
    select m.id, ${A}, ${projectId}, ${at}, 'octo-org/shop', 'src/part-' || (r.i % 40) || '/feature-' || r.i || '.ts', r.n * 4 + 1, r.n * 4 + 3, ${before},
      'export function rule' || r.n || '_f' || r.i || E'(entries: number): boolean {\n  return entries > ' || case when r.n = 0 then 100 else 10 * r.n end || E'\n}', 'checked', ${now}
    from made m join rules r on r.document_id = m.document_id and r.ref = m.anchor`
  const [{ n }] = (await w.t.admin`select count(*)::int as n from requirement_source_code where project_id = ${projectId}`) as [{ n: number }]
  expect(n).toBe(FEATURES * REQUIREMENTS_PER_FEATURE)
  // the database looks at so many new rows by itself within a minute; until then it takes them for none
  await w.t.admin`analyze`

  const env: RecheckLookEnv = {
    ...coverageEnv(w.deps), host: () => host, trees: new TreeCache(), githubConfigured: true, enabled: () => true,
    events: { audit: w.deps.auditSink }, evidence: { ...codeCheckEnv(w.deps), host: () => host }, rechecksEnabled: () => true, followsEvidence: () => true,
  }
  const look = async () => {
    w.clock.now += 3_601_000
    const started = await w.call(P.editor, 'POST', of('/feature-rechecks'))
    expect([started.status, started.body?.error ?? null]).toEqual([201, null])
    const { id } = FeatureRecheck.parse(started.body)
    await lookAtProject(env, A, id, { attempt: 1, maxAttempts: 1 })
    const { recheck } = LatestFeatureRecheck.parse((await get(of('/feature-rechecks'))).body)
    return recheck!
  }
  await timed('first comparison', 10, look)
  // one feature of five has another limit now
  host.push('main', Object.fromEntries(product.featureIds.flatMap((_, i) => (i % 5 === 0 ? [[path(i), code(`f${i}`, 200)]] : []))))
  const { items } = await timed('comparison', 25, look)
  expect(Object.fromEntries([...Map.groupBy(items, (i) => i.verdict)].map(([verdict, of]) => [verdict, of.length]))).toEqual({ changed: FEATURES / 5, unchanged: (FEATURES * 4) / 5 })
})

afterAll(() => console.log(said.join('\n')))
