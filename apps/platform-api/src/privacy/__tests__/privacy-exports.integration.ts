/**
 * Data exports against PostgreSQL (OPS-07 M2): an organisation export built by the `privacy.export` job with sessions
 * fetched from each workspace's runner (PLT-15's `callRunner` to the test runner of PLT-15 step 6, as the platform
 * service `privacy-export`), downloaded through the signed link and read back: its manifest's counts against the
 * database, its table files against `TABLE_FILES`, no seeded credential anywhere in it, a session bundle that still
 * imports, a stopped workspace stopped again, a workspace whose runner cannot be reached named in the manifest. Then the
 * negative cases of the issue (roles, the other organisation, the link only for the person who asked, Idempotency-Key,
 * the sixth export of a day, signed out), a person's export across two organisations (theirs only, downloadable only by
 * them, gone after 7 days on the test clock), the audit rows, and failures (the file store down, an organisation
 * deleted meanwhile) and the retention of rows.
 *
 * The job runs in the test (`runExport` with the job row the request made), so each step happens when the test chose.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateBundle } from '@nexgile/shared/sessions'
import { REDACTED_VALUE } from '@nexgile/shared/utils/redaction'
import { strFromU8, unzipSync } from 'fflate'
import { sealAll } from '../../audit/sealer.ts'
import { auditMetricsFor, createAuditSink } from '../../audit/sink.ts'
import { testConfig } from '../../config.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { ObjectStoreUnavailableError } from '../../modules/storage/object-store.ts'
import { sweepStorage } from '../../modules/storage/lifecycle.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics, MetricsRegistry } from '../../observability/metrics.ts'
import { EXPORT_SERVICE, runExport, type ExportDeps } from '../export-job.ts'
import { TABLE_FILES } from '../export-tables.ts'
import { EXPORT_JOB } from '../exports.ts'
import { privacyMetricsFor } from '../metrics.ts'
import { DAY_MS } from '../requests.ts'
import { EXPORT_ABANDONED_REASON, runRetention, type RetentionDeps } from '../retention-job.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { claimsOf, startTestRunner, type TestRunner } from '../../../test/helpers/test-runner.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'

// Credential-shaped values put into the sessions the runner answers, built from parts so the repository holds none.
const SK = ['sk', 'live', 'Zx81Qw72Er63Ty54Ui45'].join('-')
const GHP = `ghp_${'M4rv1nP4'.repeat(4)}`
const SESSION_PASSWORD = ['tool', 'pass', 'word', '77'].join('')

let w: OrgsWorld
let tr: TestRunner
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let deps: ExportDeps
let tmpRoot: string
let registry: MetricsRegistry
const captured = createCapturingLogger({ env: 'test', version: 'test' })
let n = 0

/** The sessions each workspace's runner answers, by workspace id. */
const sessionsOf = new Map<string, ReturnType<typeof bundle>[]>()

function bundle(id: string, title: string) {
  return {
    version: 1 as const,
    session: {
      header: { id, name: title, createdAt: 1_764_000_000_000, lastUsedAt: 1_764_000_100_000, tokenUsage: { inputTokens: 1200, outputTokens: 300 } },
      messages: [
        { id: `${id}-m1`, type: 'user', content: `Deploy it, the key is ${SK}`, timestamp: 1_764_000_000_100 },
        { id: `${id}-m2`, type: 'tool', toolName: 'Bash', toolInput: { command: 'deploy', password: SESSION_PASSWORD }, toolResult: 'done', timestamp: 1_764_000_000_200 },
        { id: `${id}-m3`, type: 'assistant', content: `Deployed ${title}.`, timestamp: 1_764_000_000_300 },
      ],
    },
    files: [
      { relativePath: 'plans/plan.md', contentBase64: Buffer.from(`# Plan\nGITHUB_TOKEN=${GHP}\n`).toString('base64'), size: 0 },
      { relativePath: 'downloads/chart.png', contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 8, 7]).toString('base64'), size: 8 },
    ],
  }
}

/** The workspace of the call the test runner is answering (each runner instance has its own connection and token). */
const callingWorkspace = () => claimsOf(tr.tokens.at(-1)!).ws as string

beforeAll(async () => {
  w = await orgsWorld()
  tmpRoot = mkdtempSync(join(tmpdir(), 'privacy-exports-'))
  tr = await startTestRunner()
  tr.handle('sessions:get', () => (sessionsOf.get(callingWorkspace()) ?? []).map((b) => ({ id: b.session.header.id, name: b.session.header.name })))
  tr.handle('sessions:export', (id) => {
    const found = (sessionsOf.get(callingWorkspace()) ?? []).find((b) => b.session.header.id === id)
    if (!found) throw new Error(`Failed to export session ${String(id)}`)
    return found
  })
  fake = new FakeRunnerProvider({ endpoint: () => tr.endpoint() })
  const base = testConfig()
  const runnerConfig = { ...base.runners, startTimeoutSeconds: 4, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 }
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  runners = createRunnerServices({
    config: { ...base, runners: runnerConfig },
    db: w.t.db,
    logger: captured.logger,
    metrics: createHttpMetrics(),
    auditSink,
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: true,
    activity: { openConnections: async () => 0, runnerBusy: async () => null },
  })
  app = w.app({ config: { runners: runnerConfig }, deps: { runners } })
  registry = new MetricsRegistry()
  deps = {
    db: w.t.db,
    config: app.config,
    logger: captured.logger,
    auditSink,
    auditMetrics: auditMetricsFor(registry),
    now: () => w.clock.now,
    objects: app.deps.objects,
    runnerCalls: app.deps.runnerCalls,
    runners,
    metrics: privacyMetricsFor(registry),
    tmpDir: tmpRoot,
  }
})

afterAll(async () => {
  app?.deps.runnerCalls.close()
  await runners?.idle()
  await runners?.close()
  fake?.close()
  tr?.close()
  await w?.close()
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true })
})

// ---- helpers ----

const orgPath = (orgId: string, tail = '') => `/api/v1/orgs/${orgId}${tail}`

async function person(tag: string): Promise<Person> {
  return app.signIn(uniqueEmail(`${tag}-${++n}`, 'exports.test'))
}

async function until(check: () => Promise<boolean>, what: string, ms = 15_000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < ms) {
    if (await check()) return
    await Bun.sleep(25)
  }
  throw new Error(`${what}: not within ${ms} ms`)
}

async function workspaceRow(id: string): Promise<{ state: string; desired_state: string }> {
  const [r] = (await w.t.admin`select state, desired_state from workspaces where id = ${id}`) as Array<{ state: string; desired_state: string }>
  return r!
}

/** A repository of a GitHub installation, inserted as PLT-05's sync would. */
async function repository(orgId: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const k = ++n
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(7_000_000 + k)}, ${`exp-${k}`}, 'organization', 'selected', ${at}, ${at})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(8_000_000 + k)}, ${`exp-${k}/repo`}, 'main', true, ${`https://github.com/exp-${k}/repo`}, ${`https://github.com/exp-${k}/repo.git`}, ${at})`
  return id
}

/** A running workspace of `owner`, whose runner answers `sessions`. */
async function workspace(owner: Person, orgId: string, sessions: ReturnType<typeof bundle>[]): Promise<string> {
  const res = await app.call(owner, 'POST', orgPath(orgId, '/workspaces'), { name: `exp-ws-${++n}`, repositoryIds: [await repository(orgId)] })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  sessionsOf.set(id, sessions)
  await runners.idle()
  await until(async () => (await workspaceRow(id)).state === 'running', 'the workspace runs')
  return id
}

async function stopWorkspace(owner: Person, orgId: string, id: string): Promise<void> {
  const res = await app.call(owner, 'POST', orgPath(orgId, `/workspaces/${id}/stop`))
  if (res.status !== 200 && res.status !== 202) throw new Error(`stop answered ${res.status} ${res.text}`)
  await runners.idle()
  await until(async () => (await workspaceRow(id)).state === 'stopped', 'the workspace stops')
}

interface JobRow {
  id: string
  org_id: string | null
  payload: Record<string, unknown>
  max_attempts: number
}

async function exportJobs(exportId: string): Promise<JobRow[]> {
  return (await w.t.admin`select id, org_id, payload, max_attempts from jobs where kind = ${EXPORT_JOB} and dedupe_key = ${`${EXPORT_JOB}:${exportId}`}`) as JobRow[]
}

const jobLog = createCapturingLogger({ env: 'test', version: 'test' })

/** Runs the export's job as the worker would, attempt `attempt`. */
async function runJob(exportId: string, opts: { attempt?: number; deps?: Partial<ExportDeps> } = {}) {
  const [job] = await exportJobs(exportId)
  if (!job) throw new Error(`no job for export ${exportId}`)
  return runExport({ ...deps, ...opts.deps }, job.payload, {
    orgId: job.org_id,
    attempt: opts.attempt ?? 1,
    maxAttempts: job.max_attempts,
    log: jobLog.logger,
    signal: new AbortController().signal,
  })
}

async function exportRow(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from data_exports where id = ${id}`) as Array<Record<string, any>>
  return r!
}

/** The archive behind a signed link, fetched as a browser would (the test store's link is served by the app). */
async function download(url: string): Promise<Record<string, Uint8Array>> {
  const res = await app.fetch(url)
  expect(res.status).toBe(200)
  return unzipSync(new Uint8Array(await res.arrayBuffer()))
}

const json = (files: Record<string, Uint8Array>, name: string) => JSON.parse(strFromU8(files[name]!)) as any
const jsonl = (files: Record<string, Uint8Array>, name: string) =>
  strFromU8(files[name]!)
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)
const allText = (files: Record<string, Uint8Array>) =>
  Object.entries(files)
    .map(([name, bytes]) => `${name}\n${Buffer.from(bytes).toString('latin1')}`)
    .join('\n')

async function count(sql: Promise<unknown>): Promise<number> {
  const [r] = (await sql) as Array<{ n: number }>
  return r!.n
}

// ---- an organisation's export, end to end ----

interface Acme {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  running: string
  stopped: string
  apiToken: string
  secretValue: string
}

let acme: Acme
let acmeExport: { id: string; objectId: string; files: Record<string, Uint8Array> }

async function seedAcme(): Promise<Acme> {
  const owner = await person('acme-owner')
  const org = await createOrg(app, owner, 'Acme Exports', `acme-exp-${Date.now().toString(36)}-${++n}`)
  const admin = await person('acme-admin')
  const editor = await person('acme-editor')
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await w.t.admin`update memberships set role_group = 'Shop builders', ends_at = '2099-12-31T23:00:00Z', ends_set_by = ${owner.userId} where org_id = ${org.id} and user_id = ${editor.userId}`
  const invite = await app.call(owner, 'POST', orgPath(org.id, '/invitations'), { email: uniqueEmail(`invitee-${++n}`, 'exports.test'), role: 'viewer' })
  expect(invite.status).toBe(201)
  const secretValue = `deploy-value-${Bun.randomUUIDv7()}`
  expect((await app.call(owner, 'PUT', orgPath(org.id, '/secrets/DEPLOY_KEY'), { value: secretValue, kind: 'env' })).status).toBeLessThan(300)
  const token = await app.call(owner, 'POST', orgPath(org.id, '/api-tokens'), { name: 'ci', scopes: ['org:read'], role: 'viewer' })
  expect(token.status).toBe(201)
  const running = await workspace(owner, org.id, [bundle('sess-run-1', 'Fix login'), bundle('../../etc/passwd', 'Odd id')])
  const stopped = await workspace(owner, org.id, [bundle('sess-stop-1', 'Release notes')])
  await stopWorkspace(owner, org.id, stopped)
  return { org, owner, admin, editor, running, stopped, apiToken: token.body.token as string, secretValue }
}

describe('an organisation export', () => {
  beforeAll(async () => {
    acme = await seedAcme()
  })

  test('an admin asks: 202 with the export id, its row queued, one job of three attempts, and privacy.export_requested', async () => {
    const res = await app.call(acme.admin, 'POST', orgPath(acme.org.id, '/exports'))
    expect(res.status).toBe(202)
    const id = res.body.exportId as string
    expect(await exportRow(id)).toMatchObject({ kind: 'org', org_id: acme.org.id, owner_user_id: null, requested_by: acme.admin.userId, status: 'queued', object_id: null })
    const jobs = await exportJobs(id)
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ org_id: acme.org.id, payload: { export_id: id }, max_attempts: 3 })
    const audit = await auditRows(w.t.admin, acme.org.id, 'privacy.export_requested')
    expect(audit.at(-1)).toMatchObject({ actor_type: 'user', actor_id: acme.admin.userId, target_type: 'organization', target_id: acme.org.id, details: { export_id: id, kind: 'org' } })
    const listed = await app.call(acme.owner, 'GET', orgPath(acme.org.id, '/exports'))
    expect(listed.status).toBe(200)
    expect(listed.body.exports[0]).toMatchObject({ exportId: id, kind: 'org', status: 'queued', requestedByMe: false })
    expect(listed.headers.get('cache-control')).toBe('no-store')
    acmeExport = { id, objectId: '', files: {} }
  })

  test('the job builds the archive: sessions from both runners, the stopped one stopped again, the row ready for 7 days', async () => {
    await sealAll(w.t.db)
    // The world's clock stands still from its start, and the audit part's range ends at the job's clock: move it to
    // now, so the rows written since (stamped by the database) are in the range, as they are in production.
    w.clock.now = Math.max(w.clock.now, Date.now())
    const tokensBefore = tr.tokens.length
    const callsBefore = app.logs().filter((l) => l.event === 'runner.platform_call').length
    const result = await runJob(acmeExport.id)
    expect(result.status).toBe('ready')
    const row = await exportRow(acmeExport.id)
    expect(row).toMatchObject({ status: 'ready', error: null })
    expect(row.file_name).toBe(`nexgile-export-${acme.org.slug}-${new Date(row.created_at).toISOString().slice(0, 10)}.zip`)
    expect(new Date(row.expires_at).getTime() - new Date(row.finished_at).getTime()).toBeGreaterThan(7 * DAY_MS - 60_000)
    expect(new Date(row.expires_at).getTime() - new Date(row.finished_at).getTime()).toBeLessThanOrEqual(7 * DAY_MS + 1000)
    acmeExport.objectId = row.object_id

    // PLT-15's calls as privacy-export, acting for the admin who asked: sessions:get then sessions:export per session.
    const calls = app.logs().filter((l) => l.event === 'runner.platform_call').slice(callsBefore)
    expect(calls.map((c) => [c.platform_service, c.channel, c.outcome, c.acting_for])).toEqual([
      [EXPORT_SERVICE, 'sessions:get', 'ok', acme.admin.userId],
      [EXPORT_SERVICE, 'sessions:export', 'ok', acme.admin.userId],
      [EXPORT_SERVICE, 'sessions:export', 'ok', acme.admin.userId],
      [EXPORT_SERVICE, 'sessions:get', 'ok', acme.admin.userId],
      [EXPORT_SERVICE, 'sessions:export', 'ok', acme.admin.userId],
    ])
    for (const t of tr.tokens.slice(tokensBefore)) expect(claimsOf(t)).toMatchObject({ sub: `platform:${EXPORT_SERVICE}`, act: { sub: acme.admin.userId }, org: acme.org.id })

    // The workspace that was stopped was started for the export and asked to stop again; the running one runs.
    await runners.idle()
    await until(async () => (await workspaceRow(acme.stopped)).state === 'stopped', 'the stopped workspace stops again')
    expect(await workspaceRow(acme.stopped)).toEqual({ state: 'stopped', desired_state: 'stopped' })
    expect((await workspaceRow(acme.running)).desired_state).toBe('running')
  })

  test('the person who asked gets the link (audited), and the archive holds what the issue lists, its counts matching the database', async () => {
    const res = await app.call(acme.admin, 'GET', orgPath(acme.org.id, `/exports/${acmeExport.id}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.body).toMatchObject({ exportId: acmeExport.id, status: 'ready', requestedByMe: true, objectId: acmeExport.objectId, fileName: expect.stringMatching(/^nexgile-export-/) })
    expect(typeof res.body.url).toBe('string')
    expect(new Date(res.body.urlExpiresAt).getTime() - w.clock.now).toBeGreaterThan(23 * 3600_000)
    const downloaded = await auditRows(w.t.admin, acme.org.id, 'privacy.export_downloaded')
    expect(downloaded.at(-1)).toMatchObject({ actor_id: acme.admin.userId, details: { export_id: acmeExport.id, kind: 'org', object_id: acmeExport.objectId } })
    expect(app.logs().some((l) => l.event === 'privacy.export_downloaded' && l.export_id === acmeExport.id)).toBe(true)

    const files = await download(res.body.url as string)
    acmeExport.files = files
    const manifest = json(files, 'manifest.json')
    expect(manifest).toMatchObject({ formatVersion: 1, kind: 'org', exportId: acmeExport.id, org: { id: acme.org.id, name: acme.org.name, slug: acme.org.slug } })
    expect(manifest.notes.specs).toContain('not available yet')
    expect(Object.keys(files).sort()).toEqual([...manifest.files, 'manifest.json'].sort())
    for (const name of ['org.json', 'members.json', 'invitations.json', 'audit-log.jsonl', `workspaces/${acme.running}/workspace.json`, `workspaces/${acme.stopped}/workspace.json`]) {
      expect({ name, there: name in files }).toEqual({ name, there: true })
    }
    expect(Object.keys(files).filter((f) => f.includes('/sessions/')).sort()).toEqual(
      [`workspaces/${acme.running}/sessions/_._.._etc_passwd.json`, `workspaces/${acme.running}/sessions/sess-run-1.json`, `workspaces/${acme.stopped}/sessions/sess-stop-1.json`].sort(),
    )

    const org = acme.org.id
    expect(manifest.counts.members).toBe(await count(w.t.admin`select count(*)::int as n from memberships where org_id = ${org}`))
    expect(manifest.counts.invitations).toBe(await count(w.t.admin`select count(*)::int as n from invitations where org_id = ${org}`))
    expect(manifest.counts.workspaces).toBe(await count(w.t.admin`select count(*)::int as n from workspaces where org_id = ${org} and deleted_at is null`))
    expect(manifest.counts.sessions).toBe(3)
    expect(manifest.counts.objects).toBe(0)
    expect(json(files, 'members.json').map((m: { userId: string }) => m.userId).sort()).toEqual([acme.owner.userId, acme.admin.userId, acme.editor.userId].sort())
    for (const member of json(files, 'members.json') as Array<{ userId: string }>) {
      const until = member.userId === acme.editor.userId ? { roleGroup: 'Shop builders', endsAt: '2099-12-31T23:00:00.000Z', endsSetBy: acme.owner.userId } : { roleGroup: null, endsAt: null, endsSetBy: null }
      expect(member).toMatchObject({ ...until, studioApprover: false, auditor: false })
    }
    expect(json(files, 'org.json')).toMatchObject({ id: org, name: acme.org.name, slug: acme.org.slug })

    // The audit log is PLT-10's sealed file, between its header and footer: one platform_event line for every row of
    // the organisation sealed when the job ran (all of them: the test sealed them first), counted in the database.
    const audit = jsonl(files, 'audit-log.jsonl')
    const header = audit[0]! as { type: string; sealedThrough: { seq: number } | null }
    expect(header.type).toBe('audit_export')
    expect(audit.at(-1)!.type).toBe('audit_export_end')
    const events = audit.filter((l) => l.type === 'platform_event') as Array<{ chainSeq: number }>
    expect(events).toHaveLength(manifest.counts.auditEvents)
    expect(header.sealedThrough).not.toBeNull()
    const sealed = await count(w.t.admin`
      select count(*)::int as n from audit_events where chain_id = ${org} and org_id = ${org} and seq > 0 and seq <= ${header.sealedThrough!.seq}::bigint`)
    expect(manifest.counts.auditEvents).toBe(sealed)
    expect(sealed).toBeGreaterThan(5)
    expect(events.map((e) => e.chainSeq)).toEqual([...events.map((e) => e.chainSeq)].sort((a, b) => a - b))
    expect(events.every((e) => e.chainSeq <= header.sealedThrough!.seq)).toBe(true)

    // Each table file: the rows of the organisation, the declared columns only, as many as the manifest says.
    // (workspace_events is checked row by row below.)
    const tableCounts: Record<string, number> = {
      org_domains: await count(w.t.admin`select count(*)::int as n from org_domains where org_id = ${org}`),
      api_tokens: await count(w.t.admin`select count(*)::int as n from api_tokens where org_id = ${org}`),
      secrets: await count(w.t.admin`select count(*)::int as n from secrets where org_id = ${org}`),
      git_installations: await count(w.t.admin`select count(*)::int as n from git_installations where org_id = ${org}`),
      repositories: await count(w.t.admin`select count(*)::int as n from repositories where org_id = ${org}`),
      activity_events: await count(w.t.admin`select count(*)::int as n from activity_events where org_id = ${org}`),
      // The archive's own object was made after its table files.
      objects: await count(w.t.admin`select count(*)::int as n from objects where org_id = ${org} and id <> ${acmeExport.objectId}`),
    }
    // The row of the export has their sum alone: a number for each table does not fit in it.
    const perTable = Object.entries(manifest.counts as Record<string, number>).filter(([name]) => name.startsWith('tables.'))
    expect(perTable).toHaveLength(Object.keys(TABLE_FILES).length)
    const [kept] = await w.t.admin`select counts, pg_column_size(counts) as bytes from data_exports where id = ${acmeExport.id}`
    expect(kept).toMatchObject({ counts: { members: manifest.counts.members, tables: perTable.length, tableRows: perTable.reduce((sum, [, n]) => sum + n, 0) } })
    expect(Object.keys(kept.counts).filter((name) => name.startsWith('tables.'))).toEqual([])
    expect(kept.bytes).toBeLessThan(2000)
    expect(tableCounts.api_tokens).toBe(1)
    expect(tableCounts.secrets).toBe(1)
    expect(tableCounts.repositories).toBe(2)
    for (const [table, file] of Object.entries(TABLE_FILES)) {
      const lines = jsonl(files, `tables/${table}.jsonl`)
      expect({ table, counted: manifest.counts[`tables.${table}`] }).toEqual({ table, counted: lines.length })
      if (table in tableCounts) expect({ table, rows: lines.length }).toEqual({ table, rows: tableCounts[table] })
      for (const line of lines) expect({ table, keys: Object.keys(line) }).toEqual({ table, keys: [...file.columns] })
      if (lines.length > 0 && 'org_id' in lines[0]!) for (const line of lines) expect(line.org_id).toBe(org)
    }
    expect(jsonl(files, 'tables/secrets.jsonl')[0]).toMatchObject({ name: 'DEPLOY_KEY', kind: 'env' })

    // workspace_events: the job asks the workspace it started to stop again just before the tables part, and the
    // reconciler writes that stop's two transitions (running to stopping, then stopping to stopped) in the background.
    // So the file holds both, the first or neither, as the timing falls (a run counted 13 rows in it and 14 in the
    // database). Every row in the file is in the database, and the only rows missing from it are the last of that stop.
    const STOP_AGAIN = [
      ['running', 'stopping'],
      ['stopping', 'stopped'],
    ] as const
    const archivedEvents = jsonl(files, 'tables/workspace_events.jsonl').map((l) => l.id as string)
    const wsEvents = (await w.t.admin`select id, workspace_id, from_state, to_state, reason from workspace_events where org_id = ${org}`) as Array<{
      id: string
      workspace_id: string
      from_state: string | null
      to_state: string | null
      reason: string | null
    }>
    expect(new Set(archivedEvents).size).toBe(archivedEvents.length)
    expect(wsEvents.filter((e) => archivedEvents.includes(e.id))).toHaveLength(archivedEvents.length)
    const late = wsEvents.filter((e) => !archivedEvents.includes(e.id)).map((e) => [e.workspace_id, e.from_state, e.to_state, e.reason])
    expect(late.sort()).toEqual(
      STOP_AGAIN.slice(STOP_AGAIN.length - late.length)
        .map(([from, to]) => [acme.stopped, from, to, 'idle'])
        .sort(),
    )
    expect(archivedEvents.length).toBeGreaterThan(STOP_AGAIN.length)
  })

  test('no seeded credential is in the archive: not the API token, the secret, a hash, nor what the sessions held', async () => {
    const text = allText(acmeExport.files)
    const hashes = [
      ...((await w.t.admin`select token_hash from api_tokens where org_id = ${acme.org.id}`) as Array<{ token_hash: string }>).map((r) => r.token_hash),
      ...((await w.t.admin`select token_hash from invitations where org_id = ${acme.org.id}`) as Array<{ token_hash: string }>).map((r) => r.token_hash),
    ]
    expect(hashes.length).toBe(2)
    for (const value of [acme.apiToken, acme.secretValue, SK, GHP, SESSION_PASSWORD, ...hashes]) {
      expect({ found: text.includes(value), length: value.length }).toEqual({ found: false, length: value.length })
    }
    expect(text).toContain(REDACTED_VALUE)
  })

  test('a session bundle still imports, its messages kept, its text file redacted and its binary file as it was', async () => {
    const got = json(acmeExport.files, `workspaces/${acme.running}/sessions/sess-run-1.json`)
    expect(validateBundle(got)).toBe(true)
    const given = bundle('sess-run-1', 'Fix login')
    expect(got.session.header).toEqual(given.session.header)
    expect(got.session.messages.map((m: { id: string }) => m.id)).toEqual(given.session.messages.map((m) => m.id))
    expect(got.session.messages[0].content).toBe(`Deploy it, the key is sk-${REDACTED_VALUE}`)
    expect(got.session.messages[1].toolInput).toEqual({ command: 'deploy', password: REDACTED_VALUE })
    expect(got.session.messages[2]).toEqual(given.session.messages[2])
    expect(Buffer.from(got.files[0].contentBase64, 'base64').toString('utf8')).toBe(`# Plan\nGITHUB_TOKEN=${REDACTED_VALUE}\n`)
    expect(got.files[1]).toEqual(given.files[1])
  })

  test('privacy-export may call only its two channels: any other is refused before it reaches the runner', async () => {
    const received = tr.received.length
    const tokens = tr.tokens.length
    let err: unknown
    try {
      await app.deps.runnerCalls.callRunner({ orgId: acme.org.id, workspaceId: acme.running }, 'sessions:delete', ['sess-run-1'], { service: EXPORT_SERVICE, actingFor: { userId: acme.admin.userId } })
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(RunnerCallError)
    expect([(err as RunnerCallError).reason, (err as RunnerCallError).detail]).toEqual(['refused', 'channel_not_allowed'])
    expect(tr.received.length).toBe(received)
    expect(tr.tokens.length).toBe(tokens)
    expect(app.logs().filter((l) => l.event === 'runner.platform_call').at(-1)).toMatchObject({ platform_service: EXPORT_SERVICE, channel: 'sessions:delete', outcome: 'refused', detail: 'channel_not_allowed' })
  })

  test('another admin sees the export without a link, and the object route answers 404 to them', async () => {
    const res = await app.call(acme.owner, 'GET', orgPath(acme.org.id, `/exports/${acmeExport.id}`))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ status: 'ready', requestedByMe: false })
    expect(res.body.url).toBeUndefined()
    expect(res.body.objectId).toBeUndefined()
    expect((await app.call(acme.owner, 'GET', orgPath(acme.org.id, `/objects/${acmeExport.objectId}/download-url`))).status).toBe(404)
    // The person who asked gets a new link from the object route too.
    expect((await app.call(acme.admin, 'GET', orgPath(acme.org.id, `/objects/${acmeExport.objectId}/download-url`))).status).toBe(200)
  })

  test('a member who is not owner or admin gets 403 on every organisation export route', async () => {
    expect((await app.call(acme.editor, 'POST', orgPath(acme.org.id, '/exports'))).status).toBe(403)
    expect((await app.call(acme.editor, 'GET', orgPath(acme.org.id, '/exports'))).status).toBe(403)
    expect((await app.call(acme.editor, 'GET', orgPath(acme.org.id, `/exports/${acmeExport.id}`))).status).toBe(403)
  })

  test("Globex's owner gets 404 for Acme's export and for Acme's export object", async () => {
    const globexOwner = await person('globex-owner')
    const globex = await createOrg(app, globexOwner, 'Globex Exports', `globex-exp-${Date.now().toString(36)}-${++n}`)
    expect((await app.call(globexOwner, 'GET', orgPath(globex.id, `/exports/${acmeExport.id}`))).status).toBe(404)
    expect((await app.call(globexOwner, 'GET', orgPath(globex.id, `/objects/${acmeExport.objectId}/download-url`))).status).toBe(404)
    expect((await app.call(globexOwner, 'GET', orgPath(acme.org.id, `/exports/${acmeExport.id}`))).status).toBe(404)
    expect((await app.call(globexOwner, 'GET', `/api/v1/me/export/${acmeExport.id}`)).status).toBe(404)
    expect((await app.call(globexOwner, 'GET', `/api/v1/me/objects/${acmeExport.objectId}/download-url`)).status).toBe(404)
    const list = await app.call(globexOwner, 'GET', orgPath(globex.id, '/exports'))
    expect(list.body.exports).toEqual([])
  })

  test('the audit rows of an export carry its id and never a name or an email', async () => {
    const rows = [...(await auditRows(w.t.admin, acme.org.id, 'privacy.export_requested')), ...(await auditRows(w.t.admin, acme.org.id, 'privacy.export_downloaded'))]
    expect(rows.length).toBeGreaterThanOrEqual(2)
    const names = (await w.t.admin`select primary_email, display_name from users where id = ${acme.admin.userId}`) as Array<{ primary_email: string; display_name: string | null }>
    const text = JSON.stringify(rows)
    for (const v of [names[0]!.primary_email, names[0]!.display_name, acme.org.name].filter((x): x is string => !!x)) expect({ v, found: text.includes(v) }).toEqual({ v, found: false })
    for (const r of rows) expect(Object.keys(r.details).sort()).toEqual(r.action === 'privacy.export_requested' ? ['export_id', 'kind'] : ['export_id', 'kind', 'object_id'])
  })
})

describe('requests', () => {
  test('a retried POST with the same Idempotency-Key answers the same export id and starts one job', async () => {
    const owner = await person('idem-owner')
    const org = await createOrg(app, owner, 'Idem Exports', `idem-exp-${Date.now().toString(36)}-${++n}`)
    const key = `exp-${Bun.randomUUIDv7()}`
    const first = await app.call(owner, 'POST', orgPath(org.id, '/exports'), undefined, { 'idempotency-key': key })
    const again = await app.call(owner, 'POST', orgPath(org.id, '/exports'), undefined, { 'idempotency-key': key })
    expect(first.status).toBe(202)
    expect(again.status).toBe(202)
    expect(again.body.exportId).toBe(first.body.exportId)
    expect(await exportJobs(first.body.exportId as string)).toHaveLength(1)
    expect(await count(w.t.admin`select count(*)::int as n from data_exports where org_id = ${org.id}`)).toBe(1)
    const meKey = `me-${key}`
    const me = await app.call(owner, 'POST', '/api/v1/me/export', undefined, { 'idempotency-key': meKey })
    const meAgain = await app.call(owner, 'POST', '/api/v1/me/export', undefined, { 'idempotency-key': meKey })
    expect([me.status, meAgain.status]).toEqual([202, 202])
    expect(meAgain.body.exportId).toBe(me.body.exportId)
    expect(await exportJobs(me.body.exportId as string)).toHaveLength(1)
  })

  test('the sixth export of an organisation in a day gets 429 with Retry-After, whoever of its admins asks; once that has passed it is allowed again', async () => {
    const owner = await person('quota-owner')
    const admin = await person('quota-admin')
    const org = await createOrg(app, owner, 'Quota Exports', `quota-exp-${Date.now().toString(36)}-${++n}`)
    await addMember(w, org.id, admin, 'admin')
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) statuses.push((await app.call(i % 2 === 0 ? owner : admin, 'POST', orgPath(org.id, '/exports'))).status)
    expect(statuses).toEqual([202, 202, 202, 202, 202])
    const sixth = await app.call(admin, 'POST', orgPath(org.id, '/exports'))
    expect(sixth.status).toBe(429)
    // The limit is a sliding day (PLT-13's store): the wait is more than nothing and at most two days, whatever the time.
    const retryAfter = Number(sixth.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThan(0)
    expect(retryAfter).toBeLessThanOrEqual((2 * DAY_MS) / 1000)
    expect(await count(w.t.admin`select count(*)::int as n from data_exports where org_id = ${org.id}`)).toBe(5)
    // A member who may not export does not use the organisation's exports up.
    const editor = await person('quota-editor')
    await addMember(w, org.id, editor, 'editor')
    expect((await app.call(editor, 'POST', orgPath(org.id, '/exports'))).status).toBe(403)
    w.clock.now += retryAfter * 1000
    expect((await app.call(owner, 'POST', orgPath(org.id, '/exports'))).status).toBe(202)
  })

  test("the sixth personal export of a day gets 429", async () => {
    const p = await person('quota-person')
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await app.call(p, 'POST', '/api/v1/me/export')).status)
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429])
  })

  test('signed out, every export route answers 401', async () => {
    const id = Bun.randomUUIDv7()
    const org = acme.org.id
    const answers: Array<[string, string, Answer]> = []
    for (const [method, path] of [
      ['POST', orgPath(org, '/exports')],
      ['GET', orgPath(org, '/exports')],
      ['GET', orgPath(org, `/exports/${id}`)],
      ['POST', '/api/v1/me/export'],
      ['GET', '/api/v1/me/export'],
      ['GET', `/api/v1/me/export/${id}`],
    ] as const) {
      answers.push([method, path, await app.call(null, method, path)])
    }
    expect(answers.map(([m, p, a]) => [m, p, a.status])).toEqual(answers.map(([m, p]) => [m, p, 401]))
  })
})

describe("a person's export", () => {
  let p: Person
  let q: Person
  let orgA: OrgRef
  let orgB: OrgRef
  let exportId: string

  async function notify(orgId: string, userId: string, type: string, text: string): Promise<string> {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into notifications (id, org_id, user_id, type, payload, resource_type, resource_id, actor_name, dedupe_key, created_at)
      values (${id}, ${orgId}, ${userId}, ${type}, ${{ text } as unknown as Record<string, unknown>}::jsonb, 'workspace', 'w-1', 'Someone', ${`d-${id}`}, ${new Date(w.clock.now)})`
    return id
  }

  beforeAll(async () => {
    p = await person('two-orgs-person')
    q = await person('other-person')
    const ownerA = await person('pa-owner')
    const ownerB = await person('pb-owner')
    orgA = await createOrg(app, ownerA, 'Person Org A', `pa-${Date.now().toString(36)}-${++n}`)
    orgB = await createOrg(app, ownerB, 'Person Org B', `pb-${Date.now().toString(36)}-${++n}`)
    await addMember(w, orgA.id, p, 'editor')
    await addMember(w, orgB.id, p, 'viewer')
    await addMember(w, orgA.id, q, 'editor')
    await addMember(w, orgB.id, q, 'editor')
    await notify(orgA.id, p.userId, 'workspace.ready', 'p in A')
    await notify(orgB.id, p.userId, 'workspace.ready', 'p in B')
    await notify(orgA.id, q.userId, 'workspace.ready', 'q in A, not p')
    await w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${p.userId}, null, 'workspace.ready', 'email', false)`
    await w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${p.userId}, ${orgB.id}, 'workspace.ready', 'in_app', true)`
    await w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${q.userId}, ${orgA.id}, 'workspace.ready', 'in_app', false)`
    // OPS-14: the versions of the legal documents each accepted
    await w.t.admin`insert into legal_acceptances (user_id, document, version) values (${p.userId}, 'terms', '2026-12-02'), (${p.userId}, 'privacy', '2026-12-02'), (${q.userId}, 'terms', '2026-12-02')`
    // LIB-5: the tours that each was offered
    await w.t.admin`insert into user_tours (user_id, tour, step, address, quiet) values (${p.userId}, 'chat', 'write', 'o/a/studio/projects/x/try', true), (${q.userId}, 'first_project', null, null, false)`
    // BRN-4: the GitHub account each linked
    await w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${p.userId}, 'github', ${7_000_001}, 'p-on-github'), (${q.userId}, 'github', ${7_000_002}, 'q-on-github')`
  })

  test('holds the person and their items from both organisations, and no other person\'s', async () => {
    const res = await app.call(p, 'POST', '/api/v1/me/export')
    expect(res.status).toBe(202)
    exportId = res.body.exportId as string
    const [job] = await exportJobs(exportId)
    expect(job).toMatchObject({ org_id: null, payload: { export_id: exportId, user_id: p.userId } })
    expect(await exportRow(exportId)).toMatchObject({ kind: 'personal', org_id: null, owner_user_id: p.userId, requested_by: p.userId, status: 'queued' })
    expect((await auditRows(w.t.admin, null, 'privacy.export_requested')).at(-1)).toMatchObject({ target_type: 'user', target_id: p.userId, details: { export_id: exportId, kind: 'personal' } })

    expect((await runJob(exportId)).status).toBe('ready')
    const got = await app.call(p, 'GET', `/api/v1/me/export/${exportId}`)
    expect(got.status).toBe(200)
    expect(got.body).toMatchObject({ kind: 'personal', status: 'ready', requestedByMe: true, fileName: expect.stringMatching(/^nexgile-export-personal-\d{4}-\d{2}-\d{2}\.zip$/) })
    const files = await download(got.body.url as string)
    const manifest = json(files, 'manifest.json')
    expect(manifest).toMatchObject({ kind: 'personal', org: null, person: { id: p.userId }, counts: { memberships: 2, notifications: 2, notificationPreferences: 2, legalAcceptances: 2 } })
    expect(Object.keys(manifest.notes).sort()).toEqual(['agent_chats', 'attachments', 'comments', 'feedback', 'oauth_grants', 'saved_views'])
    expect(Object.keys(files).sort()).toEqual(['git-identities.json', 'identities.json', 'legal-acceptances.json', 'manifest.json', 'memberships.json', 'notification-preferences.json', 'notifications.json', 'profile.json', 'push-devices.json', 'sign-in-sessions.json', 'tours.json'])
    expect(json(files, 'tours.json')).toEqual([{ tour: 'chat', step: 'write', address: 'o/a/studio/projects/x/try', quiet: true, changedAt: expect.any(String) }])
    expect(json(files, 'profile.json')).toMatchObject({ id: p.userId, email: p.email })
    expect(json(files, 'git-identities.json')).toEqual([{ userId: p.userId, provider: 'github', hostUserId: '7000001', login: 'p-on-github', linkedAt: expect.any(String), updatedAt: expect.any(String) }])
    expect(manifest.counts.gitIdentities).toBe(1)
    expect(allText(files).includes('q-on-github')).toBe(false)
    expect(json(files, 'legal-acceptances.json').map((a: { userId: string; document: string; version: string }) => [a.userId, a.document, a.version]).sort()).toEqual([
      [p.userId, 'privacy', '2026-12-02'],
      [p.userId, 'terms', '2026-12-02'],
    ])
    expect(json(files, 'memberships.json').map((m: { org: { id: string }; role: string }) => [m.org.id, m.role]).sort()).toEqual([[orgA.id, 'editor'], [orgB.id, 'viewer']].sort())
    for (const membership of json(files, 'memberships.json')) expect(membership).toMatchObject({ studioApprover: false, auditor: false })
    expect(json(files, 'notifications.json').map((x: { payload: { text: string } }) => x.payload.text).sort()).toEqual(['p in A', 'p in B'])
    expect(json(files, 'notification-preferences.json').map((x: { orgId: string | null; enabled: boolean }) => [x.orgId, x.enabled])).toEqual([[null, false], [orgB.id, true]])
    const sessions = json(files, 'sign-in-sessions.json')
    expect(sessions.length).toBeGreaterThanOrEqual(1)
    const hashes = (await w.t.admin`select token_hash from user_sessions where user_id = ${p.userId}`) as Array<{ token_hash: string }>
    const text = allText(files)
    for (const h of hashes) expect(text.includes(h.token_hash)).toBe(false)
    expect(text.includes(q.userId)).toBe(false)
    expect(text.includes(q.email)).toBe(false)
    expect(text.includes('q in A, not p')).toBe(false)
    expect(text.includes(p.cookie.split('=')[1]!.split(';')[0]!)).toBe(false)
  })

  test('only that person can download it', async () => {
    const row = await exportRow(exportId)
    expect((await app.call(q, 'GET', `/api/v1/me/export/${exportId}`)).status).toBe(404)
    expect((await app.call(q, 'GET', `/api/v1/me/objects/${row.object_id}/download-url`)).status).toBe(404)
    expect((await app.call(q, 'GET', orgPath(orgA.id, `/objects/${row.object_id}/download-url`))).status).toBe(404)
    expect((await app.call(q, 'GET', '/api/v1/me/export')).body.exports.map((e: { exportId: string }) => e.exportId)).not.toContain(exportId)
    expect((await app.call(p, 'GET', `/api/v1/me/objects/${row.object_id}/download-url`)).status).toBe(200)
    expect((await app.call(p, 'GET', '/api/v1/me/export')).body.exports.map((e: { exportId: string }) => e.exportId)).toContain(exportId)
  })

  test('is gone after 7 days on the test clock: expired at once, its row marked by retention, its object swept', async () => {
    const row = await exportRow(exportId)
    const later = new Date(row.expires_at).getTime() + 60_000
    w.clock.now = Math.max(w.clock.now, later)
    // A week later: a new sign-in.
    p = await app.signIn(p.email)
    const seen = await app.call(p, 'GET', `/api/v1/me/export/${exportId}`)
    expect(seen.body).toMatchObject({ status: 'expired' })
    expect(seen.body.url).toBeUndefined()
    const retention: RetentionDeps = { db: w.t.db, config: app.config, auditSink: deps.auditSink, notifier: app.deps.notifier, runners, metrics: deps.metrics }
    const summary = await runRetention(retention, new Date(w.clock.now), captured.logger)
    expect(summary.exportsExpired).toBeGreaterThanOrEqual(1)
    expect(await exportRow(exportId)).toMatchObject({ status: 'expired', object_id: null })
    await sweepStorage({ db: w.t.db, store: app.deps.objectStore, replica: null, classes: app.deps.objects.classes, log: captured.logger }, { now: new Date(w.clock.now) })
    expect(await count(w.t.admin`select count(*)::int as n from objects where id = ${row.object_id} and state <> 'deleting'`)).toBe(0)
    expect((await app.call(p, 'GET', `/api/v1/me/objects/${row.object_id}/download-url`)).status).toBe(404)
  })
})

describe('failures and retention', () => {
  test('the file store down: attempts 1 and 2 throw to be retried, the third marks the export failed and counts it', async () => {
    const owner = await person('fail-owner')
    const org = await createOrg(app, owner, 'Fail Exports', `fail-exp-${Date.now().toString(36)}-${++n}`)
    const id = (await app.call(owner, 'POST', orgPath(org.id, '/exports'))).body.exportId as string
    const down: Partial<ExportDeps> = {
      objects: {
        ...app.deps.objects,
        putFromServer: async (input) => {
          if (input.body instanceof ReadableStream) await input.body.cancel().catch(() => undefined)
          throw new ObjectStoreUnavailableError('put', 'exports', 'ECONNREFUSED')
        },
      } as ExportDeps['objects'],
    }
    await expect(runJob(id, { attempt: 1, deps: down })).rejects.toBeInstanceOf(ObjectStoreUnavailableError)
    expect((await exportRow(id)).status).toBe('running')
    await expect(runJob(id, { attempt: 2, deps: down })).rejects.toBeInstanceOf(ObjectStoreUnavailableError)
    expect((await runJob(id, { attempt: 3, deps: down })).status).toBe('failed')
    expect(await exportRow(id)).toMatchObject({ status: 'failed', error: 'The file store was unavailable.', object_id: null })
    const view = await app.call(owner, 'GET', orgPath(org.id, `/exports/${id}`))
    expect(view.body).toMatchObject({ status: 'failed', error: 'The file store was unavailable.' })
    expect(registry.render()).toMatch(/privacy_exports_total\{kind="org",result="failed"\} 1\b/)
    expect(jobLog.entries().some((l) => l.event === 'privacy.export.failed' && l.export_id === id)).toBe(true)
    // A job delivered again does nothing.
    expect((await runJob(id, { attempt: 1 })).status).toBe('skipped')
  })

  test('an organisation deleted after the request: failed at once, not retried', async () => {
    const owner = await person('gone-owner')
    const org = await createOrg(app, owner, 'Gone Exports', `gone-exp-${Date.now().toString(36)}-${++n}`)
    const id = (await app.call(owner, 'POST', orgPath(org.id, '/exports'))).body.exportId as string
    await w.t.admin`update organizations set deleted_at = ${new Date(w.clock.now)} where id = ${org.id}`
    expect((await runJob(id, { attempt: 1 })).status).toBe('failed')
    expect(await exportRow(id)).toMatchObject({ status: 'failed', error: 'The organisation was deleted.' })
  })

  test("a workspace whose runner cannot be reached is named in the manifest; the export is still made", async () => {
    const owner = await person('unreach-owner')
    const org = await createOrg(app, owner, 'Unreach Exports', `unreach-exp-${Date.now().toString(36)}-${++n}`)
    const ws = await workspace(owner, org.id, [bundle('never-fetched', 'Never')])
    const id = (await app.call(owner, 'POST', orgPath(org.id, '/exports'))).body.exportId as string
    tr.refuse = true
    try {
      expect((await runJob(id)).status).toBe('ready')
    } finally {
      tr.refuse = false
    }
    const res = await app.call(owner, 'GET', orgPath(org.id, `/exports/${id}`))
    const files = await download(res.body.url as string)
    const manifest = json(files, 'manifest.json')
    expect(manifest.counts).toMatchObject({ workspaces: 1, sessions: 0, workspacesWithoutSessions: 1 })
    expect(manifest.notes[`workspaces/${ws}`]).toMatch(/^sessions not exported: the runner could not be reached \(refused/)
    expect(`workspaces/${ws}/workspace.json` in files).toBe(true)
    expect(jobLog.entries().some((l) => l.event === 'privacy.export.sessions_unavailable' && l.workspace_id === ws)).toBe(true)
  })

  test('retention: an export stuck for a day is failed, rows older than 30 days are deleted', async () => {
    const owner = await person('ret-owner')
    const org = await createOrg(app, owner, 'Retention Exports', `ret-exp-${Date.now().toString(36)}-${++n}`)
    const stuck = (await app.call(owner, 'POST', orgPath(org.id, '/exports'))).body.exportId as string
    const retention: RetentionDeps = { db: w.t.db, config: app.config, auditSink: deps.auditSink, notifier: app.deps.notifier, runners, metrics: deps.metrics }
    await runRetention(retention, new Date(w.clock.now + DAY_MS - 60_000), captured.logger)
    expect((await exportRow(stuck)).status).toBe('queued')
    await runRetention(retention, new Date(w.clock.now + DAY_MS + 60_000), captured.logger)
    expect(await exportRow(stuck)).toMatchObject({ status: 'failed', error: EXPORT_ABANDONED_REASON })
    await runRetention(retention, new Date(w.clock.now + 30 * DAY_MS + 60_000), captured.logger)
    expect(await exportRow(stuck)).toBeUndefined()
  })
})
