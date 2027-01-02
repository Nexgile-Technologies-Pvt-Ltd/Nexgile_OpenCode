/**
 * DBR-1.2 on PostgreSQL, with OPS-01's fake GitHub for the project's other repository: exports of a database through the
 * API, the job that makes a repository of them, the comparison, and the real `git` as a runner's.
 *
 * - An upload becomes a read-only repository of the project; a second one is its next commit, with what changed. A value
 *   that looks like a secret is in no row, no log line and no audit entry, and its place is listed.
 * - A routine that differs from the project's repository and one that is only in the database are listed; spaces, comments
 *   and capitals count for nothing. A push compares again.
 * - Links into an import are checked and count for coverage, as with any repository.
 * - A scripted run of an agent: its runner's clone holds the trigger, a search finds the rule there, and the feature it
 *   proposes over MCP has the exported file and its lines as evidence.
 * - `git clone` and `git fetch` with the token of a workspace; no other workspace, organisation or name; a push is told
 *   why it cannot be.
 * - An import is in no list of the organisation's repositories, no work runs in it and no specs are exported to it.
 * - Deleting it leaves no row, no object and no repository. Roles, limits, failures and the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CODE_IMPORT_LIMITS, CodeComparison, CodeImportDetail, CodeImportFile, CodeImportList, CodeImportUpload, CodeImportVersionDetail } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { importExport, ONE_PROCEDURE, runnersGit as git, workspaceWith } from '../../../../test/helpers/code-imports.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { readAllRules } from '../../../../test/helpers/skills-read.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import { InMemoryGitEventBus } from '../../../modules/git/event-bus.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { createRunnerDeliveries } from '../../../modules/runners/deliveries.ts'
import { workspaceRecord } from '../../../modules/runners/control.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { exportText, type ExportedObject } from '../../../testing/db-export.ts'
import { resolveCitations } from '../../agent-chat/citations.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { materializeInTx } from '../../collab/materialize.ts'
import { checkDocumentLinks, sharedTrees } from '../../design-docs/link-check.ts'
import { linkCheckEnv } from '../../design-docs/routes.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { COMPARE_JOB, compareImport } from '../comparison.ts'
import { PUSH_REFUSED } from '../git-http.ts'
import { READ_JOB } from '../object-class.ts'
import { codeImportsEnv, comparisonEnv, registerCodeImportJobs, registerComparisonPushes } from '../routes.ts'
import { readVersion, sweepImports } from '../service.ts'
import { signImportToken } from '../token.ts'
import { codeCheckEnv } from '../../rule-evidence/env.ts'
import { EVIDENCE_PUSH_JOB, registerEvidencePushJobs } from '../../rule-evidence/pushes.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
/** Built here, so that no scanner of the repository takes it for a real one. */
const SECRET = `sk-ant-${'api03'}-${'Zq8Rt2Lm'.repeat(6)}`

let gh: FakeGitHub
let collab: CollabService | undefined
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
let alpha = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const registry = new JobRegistry()
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

// ── the database and what the repository has of it ──────────────────────────

const REFRESH = `create procedure sales.refresh_totals()
language plpgsql
as $$
begin
  update totals set amount = 0;
end $$;`
const CLOSE_DAY = `create procedure sales.close_day()
language plpgsql
as $$
begin
  -- orders above the limit wait for a manager
  update orders set state = 'waiting' where amount > 5000;
end $$;`
const NO_WEEKEND = `create trigger no_weekend before insert on sales.orders
for each row execute function sales.refuse_weekend();`
const SHOP: ExportedObject[] = [
  { kind: 'table', schema: 'sales', name: 'orders', text: 'create table sales.orders (id bigint, amount numeric, state text);' },
  { kind: 'procedure', schema: 'sales', name: 'refresh_totals', text: REFRESH },
  { kind: 'procedure', schema: 'sales', name: 'close_day', text: CLOSE_DAY },
  { kind: 'trigger', schema: 'sales', name: 'no_weekend', on: 'orders', text: NO_WEEKEND },
  { kind: 'procedure', schema: 'sales', name: 'send_orders', text: `create procedure sales.send_orders()\nlanguage sql\nas $$ select send('${SECRET}') $$;` },
  { kind: 'procedure', schema: 'sales', name: 'sealed', text: '', unreadable: 'encrypted' },
]
/** Another formatting of the same procedure, and an older limit in the other one. */
const IN_REPOSITORY = {
  'db/refresh.sql': `CREATE OR REPLACE PROCEDURE sales.refresh_totals()\nLANGUAGE plpgsql\nAS $$\nBEGIN\n    UPDATE totals\n    SET amount = 0;\nEND $$;\n`,
  'db/day.sql': `-- the end of a day\n${CLOSE_DAY.replace('5000', '1000')}\n`,
}

async function pushFiles(files: Record<string, string>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${ALPHA}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', { base_tree: head.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message: 'procedures', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

// ── the world ───────────────────────────────────────────────────────────────

/** The API over a real port, for the real `git`. */
let http: ReturnType<typeof Bun.serve>
const scratch: string[] = []

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === ALPHA ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'dbi')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`dbi-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.code_imports', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  // evidence is placed in a document's live text
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  await ensureInternalAgentClient(w.t.db)
  registerEvidencePushJobs(registry, { env: () => codeCheckEnv(w.deps), enabled: () => true })
  registerCodeImportJobs(registry, () => codeImportsEnv(w.deps), () => comparisonEnv(w.deps))
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  alpha = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${alpha}, ${A}, ${installation}, 'github', '50001', ${ALPHA}, 'main', true, ${`${gh.webUrl}/${ALPHA}`}, ${`${gh.webUrl}/${ALPHA}.git`}, ${now})`
  await pushFiles(IN_REPOSITORY)
  http = Bun.serve({
    port: 0,
    fetch: (req) => {
      const url = new URL(req.url)
      return w.fetch(`${BASE}${url.pathname}${url.search}`, { method: req.method, headers: req.headers, body: req.body, duplex: 'half' } as RequestInit)
    },
  })
}, 120_000)

afterAll(async () => {
  const lines = [...log.lines, ...w.lines].join('\n')
  expect(lines).not.toContain(SECRET)
  // no name of an object of the database is in a log line
  expect(lines).not.toMatch(/close_day|no_weekend/)
  const audit = JSON.stringify(await w.t.admin`select action, details from audit_events where action like 'specs.code_import%'`)
  expect(audit).toContain('specs.code_import.version_added')
  expect(audit).not.toContain(SECRET)
  expect(audit).not.toMatch(/close_day|no_weekend/)
  http?.stop(true)
  await collab?.close()
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 61_000
})

let n = 0
async function aProject(repositories: string[] = []): Promise<{ projectId: string; key: string }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const key = `DB${++n}`
      const project = await createProject(tx, sctx, owner, { name: `Shop ${n}`, key, description: 'DBR-1.2', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      for (const gitRepositoryId of repositories) await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })
      return { projectId: project.id, key }
    },
    { userId: P.owner.userId },
  )
}

const jobCtx = (over: Partial<JobContext> = {}): JobContext => ({ orgId: A, attempt: 1, maxAttempts: 3, log: log.logger, now: () => new Date(w.clock.now), signal: new AbortController().signal, ...over }) as JobContext

/** Runs the queued jobs of these kinds of an import, oldest first. */
async function runJobs(kinds: string[], ids: string[]): Promise<number> {
  const jobs = (await w.t.admin`
    select id, kind, payload from jobs where kind = any(${`{${kinds.join(',')}}`}::text[]) and status = 'queued'
      and (payload->>'versionId' = any(${`{${ids.join(',')}}`}::text[]) or payload->>'importId' = any(${`{${ids.join(',')}}`}::text[]) or payload->>'projectId' = any(${`{${ids.join(',')}}`}::text[])) order by created_at, id`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
  for (const job of jobs) {
    await registry.get(job.kind)!.handler(job.payload, jobCtx())
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return jobs.length
}

const compared = async (importId: string) => {
  await runJobs([COMPARE_JOB], [importId])
  const answer = await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)
  expect(answer.status).toBe(200)
  return CodeComparison.parse(answer.body)
}
const imported = (projectId: string, objects: ExportedObject[] = SHOP, more: { importId?: string; name?: string } = {}) =>
  importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, text: exportText('postgresql', objects, { name: more.name ?? 'shop' }), ...(more.importId ? { importId: more.importId } : {}) })
const detail = async (importId: string, who: Person = P.viewer) => CodeImportDetail.parse((await w.call(who, 'GET', `${org()}/code-imports/${importId}`)).body)
const count = async (query: Promise<unknown>) => Number(((await query) as Array<{ n: number }>)[0]!.n)

// ── an upload ───────────────────────────────────────────────────────────────

describe('an export becomes a repository of the project', () => {
  test('the whole way of an upload: signed URL, completion, the job; a second one is the next commit', async () => {
    const { projectId } = await aProject([alpha])
    const send = async (text: string, path: string) => {
      const bytes = new TextEncoder().encode(text)
      const made = await w.call(P.owner, 'POST', path, { fileName: 'shop-2026.txt', contentType: 'text/plain', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') })
      expect([made.status, made.text.slice(0, 200)]).toEqual([201, expect.any(String)])
      expect(made.headers.get('cache-control')).toBe('no-store')
      const { import: item, version, upload } = CodeImportUpload.parse(made.body)
      const [row] = (await w.t.admin`select key from objects where id = ${upload.objectId}`) as Array<{ key: string }>
      await w.deps.objectStore.put('objects', row!.key, bytes, { contentType: 'text/plain', sizeBytes: bytes.byteLength })
      expect((await detail(item.id)).latest).toMatchObject({ state: 'uploading', number: version.number })
      expect((await w.call(P.owner, 'POST', `${org()}/objects/${upload.objectId}/complete`)).status).toBeLessThan(300)
      // all of it is there: while storage looks at it, nobody is told that the upload is not finished, or can send it again
      expect((await detail(item.id)).latest).toMatchObject({ state: 'processing', number: version.number })
      expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${item.id}/versions`, { fileName: 'x.txt', contentType: 'text/plain', sizeBytes: 3, sha256: 'a'.repeat(64) })).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'import_running' } } })
      await w.deps.objects.verify(A, upload.objectId)
      return { importId: item.id, versionId: version.id, objectId: upload.objectId, number: version.number }
    }
    const first = await send(exportText('postgresql', SHOP), `${org()}/spec-projects/${projectId}/code-imports`)
    expect((await detail(first.importId)).latest).toMatchObject({ state: 'processing', number: 1 })
    // while it is read there is no second one
    expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${first.importId}/versions`, { fileName: 'x.txt', contentType: 'text/plain', sizeBytes: 3, sha256: 'a'.repeat(64) })).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'import_running' } } })
    expect(await runJobs([READ_JOB], [first.versionId])).toBe(1)

    const one = await detail(first.importId)
    expect(one).toMatchObject({ kind: 'database', name: 'shop', fullName: 'database/shop', current: { number: 1, state: 'ready', failure: null, fileName: 'shop-2026.txt', ready: { database: 'postgresql', name: 'shop', objects: 6, unreadable: 1, masked: 1, changes: { added: 6, changed: 0, removed: 0 } } } })
    expect(one.repositoryId).not.toBeNull()
    // the uploaded file held the value that is hidden: it is gone
    expect(await count(w.t.admin`select count(*)::int as n from objects where id = ${first.objectId} and state not in ('deleting', 'deleted')`)).toBe(0)

    const v1 = CodeImportVersionDetail.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${first.importId}/versions/1`)).body)
    expect(v1.maskedPlaces).toEqual({ total: 1, items: [{ path: 'sales/procedures/send_orders.sql', line: 3 }] })
    expect(v1.unreadableObjects.items).toEqual([{ path: 'sales/procedures/sealed.sql', kind: 'procedure', name: 'sealed', reason: 'encrypted' }])
    expect(v1.kinds).toContainEqual({ kind: 'procedure', objects: 4 })

    // the second export: another limit, a new view, the trigger gone
    const next = [...SHOP.filter((o) => o.kind !== 'trigger').map((o) => (o.name === 'close_day' ? { ...o, text: o.text.replace('5000', '7500') } : o)), { kind: 'view', schema: 'sales', name: 'open_orders', text: 'create view sales.open_orders as select * from sales.orders;' }]
    const second = await send(exportText('postgresql', next), `${org()}/code-imports/${first.importId}/versions`)
    expect(second.importId).toBe(first.importId)
    await runJobs([READ_JOB], [second.versionId])
    const two = await detail(first.importId)
    expect(two.versions.map((v) => [v.number, v.state])).toEqual([[2, 'ready'], [1, 'ready']])
    expect(two.repositoryId).toBe(one.repositoryId)
    const v2 = CodeImportVersionDetail.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${first.importId}/versions/2`)).body)
    expect(v2.changedFiles).toEqual({ added: { total: 1, items: ['sales/views/open_orders.sql'] }, changed: { total: 1, items: ['sales/procedures/close_day.sql'] }, removed: { total: 1, items: ['sales/triggers/no_weekend.sql'] } })

    // a file as it is now, and as it was
    const file = async (query: string, who: Person = P.viewer) => w.call(who, 'GET', `${org()}/code-imports/${first.importId}/file?${query}`)
    const now = CodeImportFile.parse((await file('path=sales/procedures/close_day.sql')).body)
    expect([now.version, now.text.includes('7500'), now.truncated]).toEqual([2, true, false])
    const then = CodeImportFile.parse((await file(`path=sales/procedures/close_day.sql&commit=${v1.ready!.commitSha.slice(0, 12)}`)).body)
    expect([then.version, then.text.includes('5000')]).toEqual([1, true])
    for (const q of ['path=../../etc/passwd', 'path=sales', 'path=sales/procedures/none.sql', `path=README.md&commit=${'0'.repeat(40)}`]) expect((await file(q)).status).toBe(404)

    // the value is in no row
    for (const table of ['code_imports', 'code_import_versions', 'code_import_comparisons', 'code_import_files', 'jobs', 'repositories']) {
      expect({ table, n: await count(w.t.admin.unsafe(`select count(*)::int as n from ${table} t where t::text like '%${SECRET.slice(0, 20)}%'`)) }).toEqual({ table, n: 0 })
    }
    expect((await file('path=sales/procedures/send_orders.sql')).text).toContain('[REDACTED]')
    // and the activity of the project says who did it
    const activity = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/activity`)
    expect((activity.body.items as Array<{ verb: string }>).filter((a) => a.verb === 'specs.code_import.version_added')).toHaveLength(2)
  })

  test('a file that is no export says why, leaves nothing, and makes room for the next try', async () => {
    const { projectId } = await aProject()
    const bad = await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, text: 'create table a (id int);\n', fileName: 'dump.sql' })
    const answer = await detail(bad.importId)
    expect(answer).toMatchObject({ name: 'dump', repositoryId: null, fullName: null, current: null, latest: { state: 'failed', failure: 'not_an_export', ready: null } })
    expect(await count(w.t.admin`select count(*)::int as n from objects where owner_ref = ${`code_import:${bad.importId}`} and state not in ('deleting', 'deleted')`)).toBe(0)
    expect((await w.call(P.viewer, 'GET', `${org()}/code-imports/${bad.importId}/comparison`)).body).toEqual({ state: 'none', result: null })
    expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${bad.importId}/comparison`)).body).toMatchObject({ error: { code: 'conflict' } })
    // the next upload takes its place
    const good = await imported(projectId)
    const list = CodeImportList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-imports`)).body)
    expect(list.items.map((i) => i.id)).toEqual([good.importId])
    // a cut-off second version leaves the first as it is
    const cut = await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, importId: good.importId, text: exportText('postgresql', SHOP).slice(0, -30) })
    expect(cut.importId).toBe(good.importId)
    expect(await detail(good.importId)).toMatchObject({ current: { number: 1, state: 'ready' }, latest: { number: 2, state: 'failed' } })
    // another kind of database is another import
    await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, importId: good.importId, text: exportText('oracle', SHOP) })
    expect((await detail(good.importId)).latest).toMatchObject({ number: 2, failure: 'other_database' })
  })

  test('names: two databases of one name are two repositories, and odd letters make a safe one', async () => {
    const { projectId } = await aProject()
    const names: Array<string | null> = []
    for (const name of ['Ledger', 'ledger', '../../etc', 'Größe 1!']) names.push((await detail((await imported(projectId, ONE_PROCEDURE, { name })).importId)).fullName)
    expect(names).toEqual(['database/Ledger', 'database/ledger-2', 'database/etc', 'database/Gro-e-1'])
  })
})

// ── the comparison ──────────────────────────────────────────────────────────

describe('the database against the repository', () => {
  test('one that differs, one that is only in the database, one that cannot be read; formatting counts for nothing; a push compares again', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const first = await compared(importId)
    expect(first.state).toBe('ready')
    const r = first.result!
    expect(r.repositories).toMatchObject([{ fullName: ALPHA, routines: 2, note: null }])
    expect([r.same, r.different.total, r.onlyInDatabase.total, r.unreadable.total]).toEqual([1, 1, 2, 1])
    expect(r.different.items[0]).toMatchObject({ kind: 'procedure', schema: 'sales', name: 'close_day', path: 'sales/procedures/close_day.sql', other: { path: 'db/day.sql', line: 2 } })
    const { url, line, endLine } = r.different.items[0]!.other
    expect(url).toBe(`${gh.webUrl}/${ALPHA}/blob/${r.repositories[0]!.commitSha}/db/day.sql#L${line}-L${endLine}`)
    expect(r.onlyInDatabase.items.map((x) => [x.kind, x.name, x.detail])).toEqual([['trigger', 'no_weekend', 'orders'], ['procedure', 'send_orders', null]])
    expect(r.unreadable.items.map((x) => x.name)).toEqual(['sealed'])

    // the scripts are brought up to date: the push asks for a comparison a minute later, once for many pushes
    const sha = await pushFiles({ 'db/day.sql': CLOSE_DAY, 'db/send.sql': SHOP[4]!.text })
    const bus = new InMemoryGitEventBus()
    const stop = registerComparisonPushes(bus, comparisonEnv(w.deps))
    const push = (ref: string) => bus.publish({ provider: 'github', orgId: A, repositoryId: alpha, event: 'push', action: null, deliveryId: crypto.randomUUID(), payload: { ref, after: sha } } as never)
    await push('refs/heads/other')
    expect(await count(w.t.admin`select count(*)::int as n from jobs where kind = ${COMPARE_JOB} and status = 'queued' and payload->>'importId' = ${importId}`)).toBe(0)
    await push('refs/heads/main')
    await push('refs/heads/main')
    expect(await count(w.t.admin`select count(*)::int as n from jobs where kind = ${COMPARE_JOB} and status = 'queued' and payload->>'importId' = ${importId}`)).toBe(1)
    // the old lists stay until the new ones are there
    expect(CodeComparison.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)).body)).toMatchObject({ state: 'waiting', result: { different: { total: 1 } } })
    sharedTrees.clear()
    const second = (await compared(importId)).result!
    // the secret is hidden on both sides alike
    expect([second.same, second.different.total, second.onlyInDatabase.items.map((x) => x.name)]).toEqual([3, 0, ['no_weekend']])
    // #2506: a push that is told while the comparison of its minute is at work, or right after it, is compared after it
    await pushFiles(IN_REPOSITORY)
    await push('refs/heads/main')
    stop()
    sharedTrees.clear()
    // (db/send.sql is still there)
    expect(await compared(importId)).toMatchObject({ state: 'ready', result: { same: 2, different: { total: 1 } } })
  })

  test('a project whose system was switched off: a push asks for no comparison, and the next one does once it is open again', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId)
    await compared(importId)
    const answer = async () => CodeComparison.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)).body)
    const bus = new InMemoryGitEventBus()
    const stop = registerComparisonPushes(bus, comparisonEnv(w.deps))
    const push = () => bus.publish({ provider: 'github', orgId: A, repositoryId: alpha, event: 'push', action: null, deliveryId: crypto.randomUUID(), payload: { ref: 'refs/heads/main', after: 'c'.repeat(40) } } as never)
    const open = await switchOff(w.t.admin, A, projectId)
    await push()
    expect((await answer()).state).toBe('ready')
    await open()
    await push()
    stop()
    expect((await answer()).state).toBe('waiting')
    await compared(importId)
  })

  // Found in #1121: three exports in a minute, and the first comparison wrote its lists over the place of the newest one
  test('an export that comes while one is compared: only the newest version is told of', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const answer = async () => CodeComparison.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)).body)
    const env = comparisonEnv(w.deps)
    /** A comparison that waits at its Git host until `goOn`. */
    const slowly = () => {
      let asked = () => {}
      let goOn = () => {}
      const isReading = new Promise<void>((resolve) => (asked = resolve))
      const gate = new Promise<void>((resolve) => (goOn = resolve))
      const host: typeof env.host = (orgId, repo) =>
        new Proxy(env.host(orgId, repo), {
          get: (from, key) => {
            const value = Reflect.get(from, key) as unknown
            return typeof value !== 'function' ? value : async (...args: unknown[]) => {
              asked()
              await gate
              return (value as (...a: unknown[]) => unknown).apply(from, args)
            }
          },
        })
      return { isReading, goOn: () => goOn(), done: compareImport({ ...env, host }, A, importId, jobCtx()) }
    }
    const older = slowly()
    await older.isReading
    w.clock.now += 1_000
    await imported(projectId, SHOP.filter((o) => o.name !== 'send_orders'), { importId })
    const newer = slowly()
    await newer.isReading
    older.goOn()
    await older.done
    // it found that a newer one was asked for, and left the place to it
    expect(await answer()).toEqual({ state: 'running', result: null })
    newer.goOn()
    await newer.done
    expect(await answer()).toMatchObject({ state: 'ready', result: { version: 2, onlyInDatabase: { total: 1 } } })
  })

  test('without another repository everything is only in the database; a host that does not answer is tried again and then named', async () => {
    const { projectId } = await aProject()
    const { importId } = await imported(projectId)
    const alone = (await compared(importId)).result!
    expect([alone.repositories, alone.onlyInDatabase.total]).toEqual([[], 4])

    const connected = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: alpha })
    expect(connected.status).toBe(201)
    expect(await count(w.t.admin`select count(*)::int as n from jobs where kind = ${COMPARE_JOB} and status = 'queued' and payload->>'importId' = ${importId}`)).toBe(1)
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 502, body: { message: 'Bad Gateway' } })
    const env = comparisonEnv(w.deps)
    const failed = await compareImport(env, A, importId, jobCtx({ attempt: 1, maxAttempts: 2 })).then(() => null, (e: unknown) => e)
    expect(failed instanceof Error || failed instanceof RetryJobAt).toBe(true)
    expect(((await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)).body as CodeComparison).state).toBe('waiting')
    await compareImport(env, A, importId, jobCtx({ attempt: 2, maxAttempts: 2 }))
    expect(CodeComparison.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)).body)).toMatchObject({ state: 'failed', result: { version: 1 } })
    gh.clearFaults()
    // a person asks again
    expect((await w.call(P.viewer, 'POST', `${org()}/code-imports/${importId}/comparison`)).status).toBe(202)
    // (db/send.sql of the test before is still there)
    expect((await compared(importId)).result).toMatchObject({ same: 2, different: { total: 1 } })
    // the repository leaves the project: compared again without it (asks of one minute are one job, which runs after it)
    w.clock.now += 61_000
    await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${projectId}/repositories/${connected.body.id}`)
    expect((await compared(importId)).result!.repositories).toEqual([])
  })
})

describe('a repository whose Git host does not answer', () => {
  test('does not hold the others back: after some tries it is named, and compared again when it is back', async () => {
    // a second repository of the same App; the fake host knows only the first, so this one answers what the fault says
    const [silent, now] = [Bun.randomUUIDv7(), new Date()]
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      select ${silent}, org_id, installation_id, provider, '50002', 'octo-org/silent', 'main', true, ${`${gh.webUrl}/octo-org/silent`}, ${`${gh.webUrl}/octo-org/silent.git`}, ${now} from repositories where id = ${alpha}`
    gh.fault({ path: /\/repos\/octo-org\/silent\//, status: 503, body: { message: 'Service Unavailable' } })
    const { projectId } = await aProject([silent, alpha])
    const { importId } = await imported(projectId)
    const comparison = async () => CodeComparison.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${importId}/comparison`)).body)
    const env = comparisonEnv(w.deps)
    for (const attempt of [1, 4]) {
      expect(await compareImport(env, A, importId, jobCtx({ attempt, maxAttempts: 12 })).then(() => null, (e: unknown) => e)).toBeInstanceOf(Error)
      expect(await comparison()).toMatchObject({ state: 'waiting', result: null })
    }
    await compareImport(env, A, importId, jobCtx({ attempt: 5, maxAttempts: 12 }))
    const without = await comparison()
    expect(without).toMatchObject({ state: 'ready', result: { different: { total: 1 } } })
    expect(without.result!.repositories.map((r) => [r.fullName, r.note, r.commitSha === null])).toEqual([['octo-org/silent', 'not_read', true], [ALPHA, null, false]])

    // no host answers any more: what was found before stays, and the page says that the last comparison did not work
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 503, body: { message: 'Service Unavailable' } })
    sharedTrees.clear()
    expect((await w.call(P.viewer, 'POST', `${org()}/code-imports/${importId}/comparison`)).status).toBe(202)
    await compareImport(env, A, importId, jobCtx({ attempt: 5, maxAttempts: 12 }))
    expect(await comparison()).toEqual({ ...without, state: 'failed' })
  })
})

/** A document with this text, its links stored as after an edit. */
async function aDesign(projectId: string, name: string, markdown: string, kind: Record<string, string> = { kind: 'system_design', scope: 'service' }): Promise<string> {
  const made = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { ...kind, name, title: name })
  expect(made.status).toBe(201)
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: made.body.id, markdown, actorUserId: P.owner.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.owner.userId })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, made.body.id))
  return made.body.id
}

// ── links, coverage, evidence ───────────────────────────────────────────────

describe('links into the database', () => {
  test('are checked with their lines, count for coverage, and the search of files finds them; an answer links to the web app', async () => {
    const { projectId, key } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const name = (await detail(importId)).fullName!
    const markdown = `# Orders\n\nThe limit is in #[[file:${name}//sales/procedures/close_day.sql#L6]], and #[[file:${name}//sales/procedures/close_day.sql#L400]], #[[file:${name}//sales/none.sql]] and #[[folder:${name}//sales/triggers]].\n`
    const documentId = await aDesign(projectId, 'orders', markdown)
    await checkDocumentLinks(linkCheckEnv(w.deps), A, documentId)
    const links = (await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/links`)).body as { items: Array<{ targetPath: string; lineFrom: number | null; status: string }> }
    expect(links.items.map((l) => [l.targetPath, l.lineFrom, l.status])).toEqual([
      ['sales/procedures/close_day.sql', 6, 'ok'],
      ['sales/procedures/close_day.sql', 400, 'missing'],
      ['sales/none.sql', null, 'missing'],
      ['sales/triggers', null, 'ok'],
    ] as never)

    const repositories = (await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/repositories`)).body.items as Array<{ id: string; fullName: string; provider?: string }>
    const mine = repositories.find((r) => r.provider === 'import')!
    expect(mine.fullName).toBe(name)
    const paths = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/repositories/${mine.id}/paths?q=weekend`)
    expect([paths.status, JSON.stringify(paths.body)]).toEqual([200, expect.stringContaining('sales/triggers/no_weekend.sql')])

    const coverage = (await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-coverage`)).body as { repositories: Array<{ fullName: string; files: number | null; covered: number | null; error: string | null }> }
    // the import comes after the repository of the Git host, and its six files are code
    expect(coverage.repositories.map((r) => [r.fullName, r.error])).toEqual([[ALPHA, null], [name, null]])
    expect(coverage.repositories[1]).toMatchObject({ files: 6, covered: 2 })

    const commit = (await detail(importId)).current!.ready!.commitSha
    const cited = await w.t.db.withOrg(A, (tx) =>
      resolveCitations(tx, { userId: P.viewer.userId, projectId }, [{ kind: 'code', marker: '[code:x]', repository: name, path: 'sales/triggers/no_weekend.sql', line: 2 }] as never, { commits: new Map([[name, commit]]) }),
    )
    expect(cited.citations).toMatchObject([{ kind: 'code', url: `${BASE}/o/${c.orgA.slug}/specs/${key}/database/${importId}?file=sales%2Ftriggers%2Fno_weekend.sql&commit=${commit}#L2` }])
  })

  test('a rule that is only in a trigger has its lines as evidence; words that are not there are refused', async () => {
    const { projectId, key } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const name = (await detail(importId)).fullName!
    const commit = (await detail(importId)).current!.ready!.commitSha
    const documentId = await aDesign(projectId, `rules-${n}`, '# Orders\n\n## Behaviour and rules\n\n- REQ-ORD-001: No order is taken at the weekend.\n', { kind: 'feature' })
    const source = (over: Record<string, unknown>) =>
      w.call(P.owner, 'POST', `${org()}/documents/${documentId}/sources`, {
        anchor: 'REQ-ORD-001',
        target: { kind: 'code', repository: name, path: 'sales/triggers/no_weekend.sql', lineFrom: 1, lineTo: 2, quote: 'for each row execute function sales.refuse_weekend()', routine: 'no_weekend', part: 'the check', ...over },
      })
    const made = await source({})
    expect([made.status, made.body]).toMatchObject([
      201,
      { kind: 'code', code: { repository: name, commit, state: 'checked', text: NO_WEEKEND, url: `${BASE}/o/${c.orgA.slug}/specs/${key}/database/${importId}?file=sales%2Ftriggers%2Fno_weekend.sql&commit=${commit}#L1-L2` } },
    ])
    expect((await source({ lineFrom: 1, lineTo: 1 })).body.error).toMatchObject({ code: 'source_refused', details: { problem: 'lines_wrong' } })
    expect((await source({ quote: 'no order above 5000 euros is taken' })).body.error.details).toMatchObject({ problem: 'quote_not_found' })
    expect((await source({ path: 'sales/triggers/none.sql' })).body.error.details).toMatchObject({ problem: 'file_not_found' })
    expect((await source({ commit: '0'.repeat(40) })).body.error.details).toMatchObject({ problem: 'commit_not_found' })
    // no repository named: the words say that the import is meant; words that stand nowhere are answered for the first one
    expect((await source({ repository: undefined })).body.error.details).toMatchObject({ problem: 'already_there' })
    expect((await source({ repository: undefined, quote: 'no order above 5000 euros is taken' })).body.error.details).toMatchObject({ problem: 'file_not_found' })
  })

  test('a newer export is followed by the evidence as a push is: moved lines, other lines, none, and the old ones again', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const name = (await detail(importId)).fullName!
    const documentId = await aDesign(projectId, `followed-${n}`, '# Orders\n\n## Behaviour and rules\n\n- REQ-ORD-001: No order is taken at the weekend.\n', { kind: 'feature' })
    const made = await w.call(P.owner, 'POST', `${org()}/documents/${documentId}/sources`, { anchor: 'REQ-ORD-001', target: { kind: 'code', repository: name, path: 'sales/triggers/no_weekend.sql', lineFrom: 1, lineTo: 2, quote: NO_WEEKEND } })
    expect(made.status).toBe(201)
    const next = async (trigger: string | null) => {
      const objects = SHOP.flatMap((o) => (o.name !== 'no_weekend' ? [o] : trigger === null ? [] : [{ ...o, text: trigger }]))
      await imported(projectId, objects, { importId })
      expect(await runJobs([EVIDENCE_PUSH_JOB], [projectId])).toBe(1)
      return (await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/sources`)).body.items[0].code
    }
    const commit = async () => (await detail(importId)).current!.ready!.commitSha
    // the first version had a job too, with nothing to follow
    await runJobs([EVIDENCE_PUSH_JOB], [projectId])

    const note = '-- asked for by the shops'
    const moved = await next(`${note}\n${NO_WEEKEND}`)
    expect(moved).toMatchObject({ state: 'checked', lineFrom: 2, lineTo: 3, text: NO_WEEKEND, commit: await commit(), now: null })
    const other = NO_WEEKEND.replace('insert on', 'insert or update on')
    const changed = await next(`${note}\n${other}`)
    expect(changed).toMatchObject({ state: 'changed', text: NO_WEEKEND, commitGone: false, now: { path: 'sales/triggers/no_weekend.sql', lineFrom: 2, lineTo: 3, text: other, commit: await commit() } })
    expect(changed.now.url).toContain(`/database/${importId}?file=sales%2Ftriggers%2Fno_weekend.sql&commit=${await commit()}#L2-L3`)
    expect(await next(null)).toMatchObject({ state: 'gone', text: NO_WEEKEND, commitGone: false, now: null })
    expect(await next(NO_WEEKEND)).toMatchObject({ state: 'checked', lineFrom: 1, lineTo: 2, commit: await commit(), now: null })
  })
})

// ── a large database ────────────────────────────────────────────────────────

describe('20,000 objects', () => {
  test('are read, compared and cloned in a fraction of the half hour that export and import may take; a second version keeps only what is new', async () => {
    const { projectId } = await aProject([alpha])
    const body = (i: number, limit: number) =>
      `create procedure app.p_${i}(in_id bigint)\nlanguage plpgsql\nas $$\nbegin\n${Array.from({ length: 40 }, (_, l) => `  update t_${i % 700} set c${l} = c${l} + ${i * l} where id = in_id and state <> 'closed ${l}';`).join('\n')}\n  if (select sum(amount) from t_${i % 700}) > ${limit} then raise exception 'above the limit'; end if;\nend $$;`
    const objects = (limit: (i: number) => number): ExportedObject[] => [
      ...Array.from({ length: 8_000 }, (_, i): ExportedObject => ({ kind: 'table', schema: `s${i % 20}`, name: `t_${i}`, text: `create table s${i % 20}.t_${i} (\n${Array.from({ length: 25 }, (__, l) => `  c${l} numeric(18, 2) default ${l} not null`).join(',\n')}\n);` })),
      ...Array.from({ length: 12_000 }, (_, i): ExportedObject => ({ kind: 'procedure', schema: 'app', name: `p_${i}`, text: body(i, limit(i)) })),
    ]
    const timed = async <T>(what: () => Promise<T>): Promise<[T, number]> => {
      const at = performance.now()
      return [await what(), Math.round(performance.now() - at)]
    }
    const text = exportText('postgresql', objects(() => 5000), { name: 'large' })
    const [{ importId }, first] = await timed(() => importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, text }))
    expect((await detail(importId)).current!.ready).toMatchObject({ objects: 20_000, unreadable: 0, masked: 0 })
    const [comparison, comparing] = await timed(() => compared(importId))
    expect(comparison.result).toMatchObject({ same: 0, different: { total: 0 }, onlyInDatabase: { total: 12_000 } })
    expect(comparison.result!.onlyInDatabase.items).toHaveLength(CODE_IMPORT_LIMITS.listed)

    const rows = () => count(w.t.admin`select count(*)::int as n from code_import_objects where import_id = ${importId}`)
    const before = await rows()
    const [, second] = await timed(() => importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, importId, text: exportText('postgresql', objects((i) => (i % 100 === 0 ? 6000 : 5000)), { name: 'large' }) }))
    expect((await detail(importId)).current!.ready!.changes).toEqual({ added: 0, changed: 120, removed: 0 })
    // 120 files, the folders above them, what the import says of itself, and the commit
    expect((await rows()) - before).toBeLessThan(140)

    const dir = folder()
    const token = await tokenFor(await aWorkspace([await repositoryOf(importId)]))
    const name = (await detail(importId)).fullName!
    const [clone, cloning] = await timed(() => git(['clone', '--quiet', '--', `http://127.0.0.1:${http.port}/api/v1/git/${name}.git`, 'copy'], { cwd: dir, token }))
    expect([clone.code, clone.err]).toEqual([0, ''])
    expect((await git(['ls-files', '*.sql'], { cwd: join(dir, 'copy') })).out.split('\n')).toHaveLength(20_000)
    console.log(`[code-imports] 20,000 objects (${Math.round(text.length / 1e6)} MB): read in ${first} ms, compared in ${comparing} ms, second version in ${second} ms, cloned in ${cloning} ms`)
    expect(first + comparing).toBeLessThan(5 * 60_000)
  }, 600_000)
})

// ── a runner's Git ──────────────────────────────────────────────────────────

/** The one of a project's agents: no other has a database (`workspaces.ts`). */
const aWorkspace = (repositoryIds: string[], orgId = A, owner = P.owner) => workspaceWith(w, repositoryIds, orgId, owner.userId, Bun.randomUUIDv7())
const repositoryOf = async (importId: string) => ((await w.t.admin`select repository_id as id from code_imports where id = ${importId}`) as Array<{ id: string }>)[0]!.id

const tokenFor = async (workspaceId: string, orgId = A, now = w.clock.now) => (await signImportToken(w.deps.keys, w.deps.config.publicUrl, { orgId, workspaceId }, now)).token
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-import-'))
  scratch.push(dir)
  return dir
}

describe("a runner's Git", () => {
  test('clones and fetches with the real git, also in the newer protocol, and is told why it cannot push', async () => {
    const { projectId } = await aProject()
    const { importId } = await imported(projectId)
    const token = await tokenFor(await aWorkspace([await repositoryOf(importId)]))
    const url = `http://127.0.0.1:${http.port}/api/v1/git/database/shop.git`
    const names = (await detail(importId)).fullName!
    const remote = url.replace('database/shop', names)
    const dir = folder()
    const clone = await git(['clone', '--filter=blob:none', '--quiet', '--', remote, 'copy'], { cwd: dir, token })
    expect([clone.code, clone.err]).toEqual([0, ''])
    const copy = join(dir, 'copy')
    const head = await git(['rev-parse', 'HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/HEAD'], { cwd: copy })
    const sha = (await detail(importId)).current!.ready!.commitSha
    expect(head.out.split('\n')).toEqual([sha, sha, sha])
    expect(readFileSync(join(copy, 'sales/triggers/no_weekend.sql'), 'utf8')).toBe(`${NO_WEEKEND}\n`)
    expect((await git(['fsck', '--strict'], { cwd: copy })).code).toBe(0)

    // nothing new
    expect((await git(['fetch', '--prune', '--quiet', 'origin'], { cwd: copy, token })).code).toBe(0)
    // the next version comes as the few objects that are new
    await imported(projectId, SHOP.map((o) => (o.name === 'close_day' ? { ...o, text: o.text.replace('5000', '6000') } : o)), { importId })
    expect(await git(['fetch', '--prune', '--quiet', 'origin'], { cwd: copy, token })).toMatchObject({ code: 0, err: '' })
    expect((await git(['diff', '--stat', 'HEAD', 'origin/main'], { cwd: copy })).out).toMatch(/close_day\.sql.*\n.*1 file changed|2 files changed/s)
    expect((await git(['log', '--format=%s', 'origin/main'], { cwd: copy })).out.split('\n')).toHaveLength(2)
    expect((await git(['fsck', '--strict'], { cwd: copy })).code).toBe(0)

    // work of the runner's own beside it: git offers commits the server does not know
    await git(['-c', 'user.name=x', '-c', 'user.email=x@x.test', 'commit', '--allow-empty', '-m', 'own'], { cwd: copy })
    await imported(projectId, ONE_PROCEDURE, { importId })
    expect(await git(['fetch', '--quiet', 'origin'], { cwd: copy, token })).toMatchObject({ code: 0, err: '' })
    expect((await git(['log', '--format=%s', 'origin/main'], { cwd: copy })).out.split('\n')).toHaveLength(3)

    const push = await git(['push', 'origin', 'HEAD:main'], { cwd: copy, token })
    expect(push.code).not.toBe(0)
    expect(push.err).toContain(PUSH_REFUSED.database)

    // protocol 2 asks first whether the server knows it
    const v2 = await git(['-c', 'protocol.version=2', 'clone', '--quiet', '--', remote, 'copy2'], { cwd: dir, token })
    expect([v2.code, v2.err]).toEqual([0, ''])
  })

  test('an agent searches the clone, finds the rule that is only in the trigger, and gives its file and lines as evidence', async () => {
    const { projectId, key } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const name = (await detail(importId)).fullName!
    // ── its runner: the clone, and the search that the agent's Grep makes ──
    const dir = folder()
    const token = await tokenFor(await aWorkspace([await repositoryOf(importId)]))
    expect((await git(['clone', '--quiet', '--', `http://127.0.0.1:${http.port}/api/v1/git/${name}.git`, 'copy'], { cwd: dir, token })).code).toBe(0)
    const copy = join(dir, 'copy')
    const hits = (await git(['grep', '-n', '-i', 'weekend', '--', '*.sql'], { cwd: copy })).out.split('\n')
    expect(hits).toEqual(['sales/triggers/no_weekend.sql:1:create trigger no_weekend before insert on sales.orders', 'sales/triggers/no_weekend.sql:2:for each row execute function sales.refuse_weekend();'])
    const [path, first] = hits[0]!.split(':') as [string, string]
    const quote = hits.map((hit) => hit.split(':').slice(2).join(':')).join('\n')
    const commit = (await git(['rev-parse', 'HEAD'], { cwd: copy })).out

    // ── what it proposes, over the server its tools talk to ──
    const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${P.editor.userId})`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
    await readAllRules(w.t.db, A, projectId, { chatId, messageId })
    const issued = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
    const agent = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await agent.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
    const propose = (over: Record<string, unknown>) =>
      agent.callTool({
        name: 'propose_document',
        arguments: {
          type: 'feature',
          title: 'Orders',
          summary: 'From the database',
          markdown: '## Requirements\n\n- REQ-ORD-001: No order is taken at the weekend.\n',
          evidence: [{ rule: 'REQ-ORD-001', repository: name, path, lineFrom: Number(first), lineTo: Number(first) + 1, quote, routine: 'no_weekend', ...over }],
        },
      }) as Promise<{ isError?: boolean; structuredContent?: { code?: string; message?: string }; content: Array<{ text?: string }> }>
    const refused = await propose({ quote: 'no order above 5000 euros is taken' })
    expect([refused.isError, refused.structuredContent?.code]).toEqual([true, 'source_refused'])
    // the repository not named: its words are found in the import, not in the first one
    const done = await propose({ repository: undefined })
    await agent.close()
    expect([done.isError ?? false, done.content[0]?.text]).toEqual([false, expect.stringContaining('evidence')])
    const [answer] = (await w.t.admin`select proposals from spec_agent_chat_messages where id = ${messageId}`) as Array<{ proposals: Array<{ id: string; evidenceCount: number }> }>
    expect(answer!.proposals).toMatchObject([{ evidenceCount: 1, sources: [{ anchor: 'REQ-ORD-001', code: { repository: name, path: 'sales/triggers/no_weekend.sql', lineFrom: 1, lineTo: 2, commit, state: 'checked' } }] }])

    // ── the person takes it: the rule stands with the lines of the trigger ──
    await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${messageId}`
    const applied = await w.call(P.editor, 'POST', `${org()}/agent-chats/${chatId}/messages/${messageId}/apply`, { proposalId: answer!.proposals[0]!.id })
    expect([applied.status, applied.body?.error ?? null]).toEqual([200, null])
    // a page that is new is taken with its text; one that was there gets suggestions
    const { created, suggestionIds = [] } = applied.body.proposal.applied as { created: { id: string }; suggestionIds?: string[] }
    for (const id of suggestionIds) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${id}/accept`, {})).status).toBe(200)
    const kept = await w.call(P.viewer, 'GET', `${org()}/documents/${created.id}/sources?state=active`)
    expect(kept.body.items).toMatchObject([
      { anchor: 'REQ-ORD-001', kind: 'code', source: 'agent', code: { repository: name, state: 'checked', text: NO_WEEKEND, routine: 'no_weekend', url: `${BASE}/o/${c.orgA.slug}/specs/${key}/database/${importId}?file=sales%2Ftriggers%2Fno_weekend.sql&commit=${commit}#L1-L2` } },
    ])
  })

  test('opens nothing without the token of a workspace that has the import', async () => {
    const { projectId } = await aProject()
    const { importId } = await imported(projectId)
    const name = (await detail(importId)).fullName!
    const workspace = await aWorkspace([await repositoryOf(importId)])
    const other = await aWorkspace([])
    const foreign = await aWorkspace([], c.orgB.id, P.outsider)
    const refs = (token: string | null, repository = name, app: WorldApp = w) =>
      app.fetch(`${BASE}/api/v1/git/${repository}.git/info/refs?service=git-upload-pack`, { headers: token === null ? {} : { authorization: `Basic ${Buffer.from(`u:${token}`).toString('base64')}` } })
    const good = await tokenFor(workspace)
    const ok = await refs(good)
    expect([ok.status, ok.headers.get('content-type'), ok.headers.get('cache-control')]).toEqual([200, 'application/x-git-upload-pack-advertisement', 'no-store'])

    const none = await refs(null)
    expect([none.status, none.headers.get('www-authenticate')]).toEqual([401, 'Basic realm="Nexgile imports", charset="UTF-8"'])
    // a person's session, another kind of token, an old one, one with a letter changed
    expect((await w.fetch(`${BASE}/api/v1/git/${name}.git/info/refs?service=git-upload-pack`, { headers: { cookie: P.owner.cookie } })).status).toBe(401)
    expect((await refs('ngp_abc')).status).toBe(401)
    expect((await refs(await tokenFor(workspace, A, w.clock.now - 3_601_000))).status).toBe(401)
    expect((await refs(`${good.slice(0, -3)}${good.endsWith('AAA') ? 'BBB' : 'AAA'}`)).status).toBe(401)
    const forged = await w.deps.keys.signWithPlatformKey({ iss: w.deps.config.publicUrl, aud: 'nexgile-imports', org: A, ws: workspace, iat: Math.floor(w.clock.now / 1000), exp: Math.floor(w.clock.now / 1000) + 60 }, { typ: 'other+jwt', maxLifetimeSeconds: 60 } as never)
    expect((await refs(forged)).status).toBe(401)
    // a workspace without it, of another organisation, a name that is not there
    expect((await refs(await tokenFor(other))).status).toBe(404)
    expect((await refs(await tokenFor(foreign, c.orgB.id))).status).toBe(404)
    expect((await refs(await tokenFor(workspace, c.orgB.id))).status).toBe(404)
    expect((await refs(good, 'database/none')).status).toBe(404)
    expect((await refs(good, name, off)).status).toBe(403)

    // what is no request of Git
    const ask = (body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) =>
      w.fetch(`${BASE}/api/v1/git/${name}.git/git-upload-pack`, { method: 'POST', body, headers: { 'content-type': 'application/x-git-upload-pack-request', authorization: `Basic ${Buffer.from(`u:${good}`).toString('base64')}`, ...headers } })
    for (const bad of ['', 'hello', '0000', '0032want ', 'ffff']) expect({ bad, status: (await ask(bad)).status }).toEqual({ bad, status: 400 })
    expect((await ask('x', { 'content-encoding': 'gzip' })).status).toBe(400)
    // a gzip of 100 MiB of zeros
    expect((await ask(Bun.gzipSync(new Uint8Array(100 * 1024 * 1024)), { 'content-encoding': 'gzip' })).status).toBe(400)
    const unknown = await ask(`0032want ${'1'.repeat(40)}\n00000009done\n`)
    expect(await unknown.text()).toContain('ERR this repository has no such commit')

    // the workspace is deleted, or loses the import: the same token opens nothing any more
    await w.t.admin`delete from workspace_repositories where workspace_id = ${workspace}`
    expect((await refs(good)).status).toBe(404)
  })

  test('what the platform tells a runner: a copy it may read only, and a token for it; none while the switch is off', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const repositoryId = await repositoryOf(importId)
    const workspace = await aWorkspace([repositoryId])
    const name = (await detail(importId)).fullName!
    const base = `${w.deps.config.specsAgent.mcpUrl.replace(/\/mcp$/, '')}/api/v1/git`
    const record = await w.t.db.withOrg(A, (tx) => workspaceRecord(tx, workspace, null, w.deps.config, new Date(w.clock.now)))
    expect(record!.info.repositories).toEqual([{ id: repositoryId, provider: 'generic', fullName: name, cloneUrl: `${base}/${name}.git`, defaultBranch: 'main', mountPath: `/data/workspace/${name}`, readOnlyCopy: true }])
    const deliveries = (enabled: boolean) => createRunnerDeliveries({ config: w.deps.config, db: w.t.db, auditSink: w.deps.auditSink, git: () => null, keys: w.deps.keys, importsEnabled: () => enabled, providerOf: () => null, now: () => w.clock.now })
    const runner = { kind: 'runner', orgId: A, workspaceId: workspace, homeWorkspaceId: workspace, runnerInstanceId: Bun.randomUUIDv7() } as never
    const meta = { requestId: 'r', clientIp: '127.0.0.1', userAgent: null, log: log.logger }
    const { credentials, unavailable } = await deliveries(true).gitCredentials(runner, {} as never, meta)
    expect(unavailable).toBeUndefined()
    expect(credentials).toMatchObject([{ provider: 'generic', host: new URL(base).host, repositories: [name], baseUrl: base }])
    const given = credentials[0]!
    const res = await w.fetch(`${BASE}/api/v1/git/${name}.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`${given.username}:${given.token}`).toString('base64')}` } })
    expect(res.status).toBe(200)
    expect(await deliveries(false).gitCredentials(runner, {} as never, meta)).toMatchObject({ credentials: [], unavailable: [{ repositories: [name], message: 'Imported databases are turned off for now.' }] })
  })
})

// ── what an import is not ───────────────────────────────────────────────────

describe('an import is no repository of a Git host', () => {
  test('it is in no list of the organisation, no one takes it to another project, and nothing is written to it', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId)
    const repositoryId = await repositoryOf(importId)
    const all = await w.call(P.owner, 'GET', `${org()}/repositories?limit=100`)
    expect([all.status, (all.body.items as Array<{ id: string }>).some((r) => r.id === repositoryId)]).toEqual([200, false])
    const installations = await w.call(P.owner, 'GET', `${org()}/git/installations`)
    expect((installations.body.items as Array<{ provider: string }>).map((i) => i.provider)).toEqual(['github'])
    const [own] = (await w.t.admin`select id from git_installations where org_id = ${A} and provider = 'import'`) as Array<{ id: string }>
    expect((await w.call(P.owner, 'POST', `${org()}/git/installations/${own!.id}/detach`, { confirm: 'imports' })).status).toBe(404)
    expect((await w.call(P.owner, 'GET', `${org()}/repositories/${repositoryId}/branches`)).status).toBe(404)

    const another = await aProject()
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${another.projectId}/repositories`, { gitRepositoryId: repositoryId })).status).toBe(404)
    const connection = (await detail(importId)).repositoryId!
    const left = await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${projectId}/repositories/${connection}`)
    expect([left.status, left.body]).toMatchObject([409, { error: { details: { reason: 'imported' } } }])
    // no spec belongs to it
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Pay later', type: 'feature', repositoryId: connection })).status).toBe(404)
    const status = await w.t.admin`select 1 from spec_exports where repository_id = ${connection}`
    expect(status).toHaveLength(0)
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/exports`, { repositoryId: connection, specIds: [] })).status).toBeGreaterThanOrEqual(400)
  })
})

// ── deleting ────────────────────────────────────────────────────────────────

describe('deleting an import', () => {
  test('takes files, versions, the comparison, the repository and its place in workspaces; links say that it is not connected; the name is free', async () => {
    const { projectId } = await aProject([alpha])
    const { importId } = await imported(projectId, SHOP, { name: 'gone' })
    await compared(importId)
    const repositoryId = await repositoryOf(importId)
    const workspace = await aWorkspace([repositoryId])
    const token = await tokenFor(workspace)
    const documentId = await aDesign(projectId, 'gone', '# Gone\n\nSee #[[file:database/gone//sales/tables/orders.sql]].\n')
    expect(await count(w.t.admin`select count(*)::int as n from code_import_objects where import_id = ${importId}`)).toBeGreaterThan(8)
    expect(await count(w.t.admin`select count(*)::int as n from code_import_files where import_id = ${importId}`)).toBeGreaterThan(0)

    expect((await w.call(P.editor, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(403)
    expect((await w.call(P.admin, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(204)
    for (const table of ['code_import_versions', 'code_import_objects', 'code_import_comparisons', 'code_import_files']) expect({ table, n: await count(w.t.admin.unsafe(`select count(*)::int as n from ${table} where import_id = '${importId}'`)) }).toEqual({ table, n: 0 })
    expect(await count(w.t.admin`select count(*)::int as n from repositories where id = ${repositoryId}`)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from workspace_repositories where workspace_id = ${workspace}`)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from spec_project_repositories where project_id = ${projectId}`)).toBe(1)
    expect((await w.call(P.owner, 'GET', `${org()}/code-imports/${importId}`)).status).toBe(404)
    expect((await w.fetch(`${BASE}/api/v1/git/database/gone.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`u:${token}`).toString('base64')}` } })).status).toBe(404)
    const links = (await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/links`)).body as { items: Array<{ status: string; repository: unknown }> }
    expect(links.items).toMatchObject([{ status: 'unchecked' }])
    // a job that was on its way finds nothing to do
    await compareImport(comparisonEnv(w.deps), A, importId, jobCtx())
    expect((await detail((await imported(projectId, SHOP, { name: 'gone' })).importId)).fullName).toBe('database/gone')
  })

  test('while somebody compares it, connects a repository or makes a document: nobody gets an error of ours', async () => {
    const { projectId } = await aProject()
    const { importId } = await imported(projectId)
    /** Does `during` while another transaction holds what `holding` did. */
    const meanwhile = async <T>(holding: string, during: () => Promise<T>): Promise<T> => {
      const [begun, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
      const held = w.t.admin.begin(async (tx: { unsafe(text: string): Promise<unknown> }) => {
        await tx.unsafe(holding)
        begun.resolve()
        await goOn.promise
      })
      await Promise.race([begun.promise, held])
      return during().finally(async () => {
        goOn.resolve()
        await held
      })
    }
    // whoever makes a document holds the project, and has read which repositories it has: the import goes after it
    const { deleted, first } = await meanwhile(`select 1 from spec_projects where id = '${projectId}' for no key update`, async () => {
      const deleted = w.call(P.owner, 'DELETE', `${org()}/code-imports/${importId}`)
      return { deleted, first: await Promise.race([deleted.then(() => 'the import'), Bun.sleep(400).then(() => 'the document')]) }
    })
    expect([first, (await deleted).status]).toEqual(['the document', 204])

    // the import is gone for the others only when its transaction ends; they do not wait for it
    const { importId: second } = await imported(projectId)
    await compared(second)
    const [asked, connected] = await meanwhile(`delete from code_imports where id = '${second}'`, () =>
      Promise.all([w.call(P.viewer, 'POST', `${org()}/code-imports/${second}/comparison`), w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: alpha })]))
    expect([asked.status, connected.status]).toEqual([404, 201])
  })

  test('while its file is read: the job stops, and nothing comes back', async () => {
    const { projectId } = await aProject()
    const env = codeImportsEnv(w.deps)
    const { importId } = await imported(projectId)
    const text = new TextEncoder().encode(exportText('postgresql', ONE_PROCEDURE))
    const made = CodeImportUpload.parse((await w.call(P.owner, 'POST', `${org()}/code-imports/${importId}/versions`, { fileName: 'b.txt', contentType: 'text/plain', sizeBytes: text.byteLength, sha256: createHash('sha256').update(text).digest('hex') })).body)
    const [row] = (await w.t.admin`select key from objects where id = ${made.upload.objectId}`) as Array<{ key: string }>
    await w.deps.objectStore.put('objects', row!.key, text, { contentType: 'text/plain', sizeBytes: text.byteLength })
    await w.t.db.withOrg(A, (tx) => w.deps.objects.complete(tx, made.upload.objectId, P.owner.userId), { userId: P.owner.userId })
    await w.deps.objects.verify(A, made.upload.objectId)
    const { readUpload } = await import('../reading.ts')
    await readVersion(
      {
        ...env,
        read: async (input) => {
          expect((await w.call(P.owner, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(204)
          return readUpload(input)
        },
      },
      A,
      made.version.id,
      jobCtx(),
    )
    expect(await count(w.t.admin`select count(*)::int as n from code_imports where id = ${importId}`)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from code_import_objects where import_id = ${importId}`)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from spec_project_repositories where project_id = ${projectId}`)).toBe(0)
  })

  test('the sweep: an upload that never came, an import with nothing in it, and a repository whose project went', async () => {
    const { projectId } = await aProject()
    const lost = CodeImportUpload.parse((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/code-imports`, { fileName: 'never.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'b'.repeat(64) })).body)
    const kept = await imported(projectId, SHOP, { name: 'kept' })
    const second = CodeImportUpload.parse((await w.call(P.owner, 'POST', `${org()}/code-imports/${kept.importId}/versions`, { fileName: 'never.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'b'.repeat(64) })).body)
    const goneProject = await aProject()
    const orphan = await imported(goneProject.projectId, SHOP, { name: 'orphan' })
    const orphanRepository = await repositoryOf(orphan.importId)
    await w.t.admin`delete from code_imports where id = ${orphan.importId}`
    const env = codeImportsEnv(w.deps)
    await sweepImports(env, w.clock.now, log.logger)
    expect((await w.call(P.owner, 'GET', `${org()}/code-imports/${lost.import.id}`)).status).toBe(200)
    expect(await count(w.t.admin`select count(*)::int as n from repositories where id = ${orphanRepository}`)).toBe(0)
    await sweepImports(env, w.clock.now + 25 * 3_600_000, log.logger)
    expect((await w.call(P.owner, 'GET', `${org()}/code-imports/${lost.import.id}`)).status).toBe(404)
    expect((await detail(kept.importId)).versions.map((v) => [v.id === second.version.id, v.state, v.failure])).toEqual([[true, 'failed', 'upload_stopped'], [false, 'ready', null]])
  })
})

// ── who may do what ─────────────────────────────────────────────────────────

describe('rights, limits and the kill switch', () => {
  test('owners and admins of the project import and delete; every role reads; nobody else learns that it is there', async () => {
    const { projectId } = await aProject()
    const { importId } = await imported(projectId)
    const body = { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'c'.repeat(64) }
    const reads = [`${org()}/spec-projects/${projectId}/code-imports`, `${org()}/code-imports/${importId}`, `${org()}/code-imports/${importId}/versions/1`, `${org()}/code-imports/${importId}/file?path=README.md`, `${org()}/code-imports/${importId}/comparison`]
    const statuses = async (who: Person | null, app: WorldApp = w) => Promise.all(reads.map(async (path) => (await app.call(who, 'GET', path)).status))
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect(await statuses(who)).toEqual([200, 200, 200, 200, 200])
    for (const who of [P.stranger, P.outsider]) expect(await statuses(who)).toEqual([404, 404, 404, 404, 404])
    expect(await statuses(null)).toEqual([401, 401, 401, 401, 401])
    for (const [who, status] of [[P.editor, 403], [P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      expect((await w.call(who, 'POST', reads[0]!, body)).status).toBe(status)
      expect((await w.call(who, 'POST', `${reads[1]!}/versions`, body)).status).toBe(status)
      expect((await w.call(who, 'DELETE', reads[1]!)).status).toBe(status)
    }
    expect((await w.call(P.admin, 'POST', reads[0]!, body)).status).toBe(201)

    // off: nothing new, no comparison; what is there is read and deleted
    expect(await statuses(P.viewer, off)).toEqual([200, 200, 200, 200, 200])
    for (const path of [reads[0]!, `${reads[1]!}/versions`]) expect((await off.call(P.owner, 'POST', path, body)).body).toMatchObject({ error: { code: 'feature_disabled' } })
    expect((await off.call(P.viewer, 'POST', reads[4]!)).body).toMatchObject({ error: { code: 'feature_disabled' } })
    expect((await off.call(P.owner, 'DELETE', reads[1]!)).status).toBe(204)
  })

  test('an upload that waits when the switch is turned off fails, and its file is deleted', async () => {
    const { projectId } = await aProject()
    const env = codeImportsEnv(w.deps)
    const bytes = new TextEncoder().encode(exportText('postgresql', SHOP))
    const made = CodeImportUpload.parse((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/code-imports`, { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') })).body)
    await w.t.admin`update code_import_versions set state = 'processing' where id = ${made.version.id}`
    await readVersion({ ...env, enabled: () => false }, A, made.version.id, jobCtx())
    expect((await detail(made.import.id)).latest).toMatchObject({ state: 'failed', failure: 'failed' })
  })

  test('what an upload may be', async () => {
    const { projectId } = await aProject()
    const path = `${org()}/spec-projects/${projectId}/code-imports`
    const body = { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'c'.repeat(64) }
    for (const bad of [{ sizeBytes: 0 }, { sizeBytes: CODE_IMPORT_LIMITS.fileBytes + 1 }, { contentType: 'text/html' }, { fileName: '' }, { fileName: '../a.txt' }, { fileName: 'a\u0000.txt' }, { fileName: 'x'.repeat(256) }, { sha256: 'C'.repeat(64) }, { sha256: 'c' }, { more: 1 }]) {
      const answer = await w.call(P.owner, 'POST', path, { ...body, ...bad })
      expect({ bad: JSON.stringify(bad).slice(0, 60), status: answer.status }).toEqual({ bad: JSON.stringify(bad).slice(0, 60), status: 400 })
    }
    // the file is not the one that was announced
    const made = CodeImportUpload.parse((await w.call(P.owner, 'POST', path, { ...body, fileName: 'Größe 😀 <b>.txt' })).body)
    const [row] = (await w.t.admin`select key from objects where id = ${made.upload.objectId}`) as Array<{ key: string }>
    await w.deps.objectStore.put('objects', row!.key, new TextEncoder().encode('other'), { contentType: 'text/plain', sizeBytes: 5 })
    await w.t.db.withOrg(A, (tx) => w.deps.objects.complete(tx, made.upload.objectId, P.owner.userId), { userId: P.owner.userId })
    await w.deps.objects.verify(A, made.upload.objectId)
    expect((await detail(made.import.id)).latest).toMatchObject({ fileName: 'Größe 😀 <b>.txt', state: 'failed', failure: 'upload_rejected' })
  })

  test('ten databases of a project, and no eleventh', async () => {
    const { projectId } = await aProject()
    for (let i = 0; i < CODE_IMPORT_LIMITS.perProject; i++) await imported(projectId, ONE_PROCEDURE, { name: `many-${n}-${i}` })
    const answer = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/code-imports`, { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'c'.repeat(64) })
    expect([answer.status, answer.body]).toMatchObject([422, { error: { code: 'limit_reached', details: { limit: 'code_imports_per_project', max: 10 } } }])
  })
})
