/**
 * RPO-17 on PostgreSQL: folders of code that people upload as an archive, through the API, the job that makes a repository
 * of them, and the real `git` as a runner's.
 *
 * - A zip in parts becomes a repository of the project; the second one is its next commit, with the name and the day that
 *   the person gave it, and both can be compared. Links, coverage and the file search work with it, and an imported database
 *   is compared with it.
 * - A part that is missing, too short or damaged is asked for again; the end of an upload can be asked for twice.
 * - An archive that writes outside of its folder, leads out of it or grows beyond measure is refused with the file it is
 *   about, and nothing of it stays.
 * - Secrets are masked where a file is shown, and no name of the code is in a log line or an audit entry.
 * - `git clone`, `git fetch` and the tags of the uploads; a push is told why it cannot be.
 * - A person's own workspace: who may take the code there, and that it leaves with their right to edit it.
 * - A job that stops goes on without what it left; deleting takes every stored file; the sweep; roles, limits, the switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODE_IMPORT_LIMITS, CODE_UPLOAD_LIMITS, CodeComparison, CodeImportChanges, CodeImportDetail, CodeImportFile, CodeImportList, CodeImportVersion, CodeImportVersionDetail, CodeUpload, CodeUploadPart, ProjectHome, WorkspaceUploadList } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { importExport, runnersGit as git, sendCode, uploadCode, workspaceWith, type UploadedCode } from '../../../../test/helpers/code-imports.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { testConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { ApiError } from '../../../http/errors.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { workspaceRecord } from '../../../modules/runners/control.ts'
import { createRunnerDeliveries } from '../../../modules/runners/deliveries.ts'
import { egressAllowList, runnerEnvContext } from '../../../modules/runners/env.ts'
import { createRunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import type { WorkspaceRow } from '../../../modules/runners/store.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createHttpMetrics } from '../../../observability/metrics.ts'
import { gzipped, tarOf, zipOf, type ZipFile } from '../../../testing/archives.ts'
import { exportText } from '../../../testing/db-export.ts'
import { checkDocumentLinks, sharedTrees } from '../../design-docs/link-check.ts'
import { LINK_RECHECK_JOB } from '../../design-docs/push-rechecks.ts'
import { coverageEnv, linkCheckEnv } from '../../design-docs/routes.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { connectedRepositories } from '../../agent-jobs/project-repositories.ts'
import { materializeInTx } from '../../collab/materialize.ts'
import type { LookInput } from '../../new-code/look.ts'
import { NEW_CODE_JOB, runNewCodeLook } from '../../new-code/pushes.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { readArchive } from '../archives/read.ts'
import { COMPARE_JOB } from '../comparison.ts'
import { PUSH_REFUSED } from '../git-http.ts'
import { READ_ARCHIVE_JOB } from '../object-class.ts'
import { codeImportsEnv, comparisonEnv, registerCodeImportJobs } from '../routes.ts'
import { sweepImports } from '../service.ts'
import { signImportToken } from '../token.ts'
import { completeUpload, readArchiveVersion } from '../uploads.ts'
import { registerImportHosts } from '../workspaces.ts'

setDefaultTimeout(60_000)

/** Built here, so that no scanner of the repository takes it for a real one. */
const SECRET = `hunter2${'Zq8Rt2Lm'.repeat(2)}`

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const registry = new JobRegistry()
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
let http: ReturnType<typeof Bun.serve>
const scratch: string[] = []

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rpo17')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`rpo17-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.code_uploads', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags, objectStore: w.deps.objectStore } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  registerCodeImportJobs(registry, () => codeImportsEnv(w.deps), () => comparisonEnv(w.deps))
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
  expect(lines).toContain('specs.code_upload.ready')
  const audit = JSON.stringify(await w.t.admin`select action, details from audit_events where action like 'specs.code_upload%'`)
  expect(audit).toContain('specs.code_upload.version_added')
  // neither the value nor a file of the code, nor what people call it
  for (const text of [lines, audit]) expect(text).not.toMatch(new RegExp(`${SECRET}|Limits\\.java|passwd|spring delivery`, 'i'))
  // the segments of an archive are not each an entry of their own
  expect(await w.t.admin`select 1 from audit_events where action like 'object.%' and details ->> 'class' = 'code_import_pack'`).toHaveLength(0)
  http?.stop(true)
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  await w?.close()
}, 60_000)

beforeEach(() => {
  sharedTrees.clear()
  w.clock.now += 61_000
})

let n = 0
async function aProject(): Promise<{ projectId: string; key: string }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const key = `UP${++n}`
      const project = await createProject(tx, sctx, owner, { name: `Shop ${n}`, key, description: 'RPO-17', visibility: 'private' })
      for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, role)
      return { projectId: project.id, key }
    },
    { userId: P.owner.userId },
  )
}

const jobCtx = (over: Partial<JobContext> = {}): JobContext => ({ orgId: A, attempt: 1, maxAttempts: 3, log: log.logger, now: () => new Date(w.clock.now), signal: new AbortController().signal, ...over }) as JobContext

/** Runs the queued jobs of a kind for a version or an import. */
async function runJobs(kind: string, id: string): Promise<number> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${kind} and status = 'queued' and (payload->>'versionId' = ${id} or payload->>'importId' = ${id}) order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>
  for (const job of jobs) {
    await registry.get(kind)!.handler(job.payload, jobCtx())
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return jobs.length
}

const uploaded = (projectId: string, files: readonly ZipFile[] | Uint8Array, more: Partial<UploadedCode> = {}) =>
  uploadCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes: files instanceof Uint8Array ? files : zipOf(files), ...more })
const detail = async (importId: string, who: Person = P.viewer) => CodeImportDetail.parse((await w.call(who, 'GET', `${org()}/code-imports/${importId}`)).body)
const count = async (query: Promise<unknown>) => Number(((await query) as Array<{ n: number }>)[0]!.n)
/** The objects that are stored for an import: its archives and its files. */
const stored = (importId: string) => count(w.t.admin`select count(*)::int as n from objects where owner_ref = ${`code_import:${importId}`} and state not in ('deleting', 'deleted')`)
const shown = async (importId: string, query: string, who: Person = P.viewer) => w.call(who, 'GET', `${org()}/code-imports/${importId}/file?${query}`)
const repositoryOf = async (importId: string) => ((await w.t.admin`select repository_id as id from code_imports where id = ${importId}`) as Array<{ id: string }>)[0]!.id
const tokenFor = async (workspaceId: string) => (await signImportToken(w.deps.keys, w.deps.config.publicUrl, { orgId: A, workspaceId }, w.clock.now)).token
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-upload-'))
  scratch.push(dir)
  return dir
}

const put = (who: Person | null, path: string, bytes: Uint8Array, sha256 = createHash('sha256').update(bytes).digest('hex'), app: WorldApp = w) =>
  app.fetch(`${BASE}${path}?sha256=${sha256}`, { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer>, headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength), ...(who ? authHeaders(who, new URL(BASE).origin) : { origin: new URL(BASE).origin }) } })

const LIMITS = 'class Limits {\n  static final int MANAGER = 5000;\n}\n'
const SHOP: ZipFile[] = [
  { name: 'shop/src/Limits.java', content: LIMITS },
  { name: 'shop/src/Orders.java', content: 'class Orders {}\n' },
  { name: 'shop/config/app.properties', content: `server=db1\npassword=${SECRET}\n` },
  { name: 'shop/logo.png', content: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 0xff, 0) },
  { name: 'shop/build.sh', content: '#!/bin/sh\necho built\n', mode: 0o100755 },
]
const without = (name: string) => SHOP.filter((f) => f.name !== name)

// ── an upload ───────────────────────────────────────────────────────────────

describe('an archive becomes a repository of the project', () => {
  test('the whole way: parts, the end, the job; the second one is the next commit with its own name and day', async () => {
    const { projectId } = await aProject()
    // more than one part, and nothing in it can be packed smaller
    const large = randomBytes(9 * 1024 * 1024)
    const send = async (bytes: Uint8Array, path: string, body: Record<string, unknown>) => {
      const made = await w.call(P.owner, 'POST', path, { fileName: 'shop.zip', sizeBytes: bytes.byteLength, ...body })
      expect([made.status, made.headers.get('cache-control')]).toEqual([201, 'no-store'])
      const { import: item, version, parts, partBytes } = CodeUpload.parse(made.body)
      expect([parts, partBytes]).toEqual([Math.ceil(bytes.byteLength / partBytes), CODE_UPLOAD_LIMITS.partBytes])
      const at = `${org()}/code-imports/${item.id}/versions/${version.number}`
      for (let part = parts; part >= 1; part--) {
        const answer = await put(P.owner, `${at}/parts/${part}`, bytes.slice((part - 1) * partBytes, part * partBytes))
        expect(answer.status).toBe(200)
        expect(CodeUploadPart.parse(await answer.json()).part).toBe(part)
      }
      const done = CodeImportVersion.parse((await w.call(P.owner, 'POST', `${at}/complete`)).body)
      expect(done.state).toBe('processing')
      return { importId: item.id, versionId: version.id, at }
    }
    const first = await send(zipOf([...SHOP, { name: 'shop/data/large.bin', content: large }]), `${org()}/spec-projects/${projectId}/code-uploads`, { name: 'Shop & Söhne 😀', named: 'Spring delivery', dated: '2026-03-01' })
    // asked again, the end answers how far it is; while it is read there is no second one
    expect(CodeImportVersion.parse((await w.call(P.owner, 'POST', `${first.at}/complete`)).body)).toMatchObject({ state: 'processing' })
    expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${first.importId}/uploads`, { named: 'x', dated: '2026-04-01', fileName: 'x.zip', sizeBytes: 3 })).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'import_running' } } })
    expect(await runJobs(READ_ARCHIVE_JOB, first.versionId)).toBe(1)

    const one = await detail(first.importId)
    expect(one).toMatchObject({
      kind: 'archive',
      name: 'Shop & Söhne 😀',
      fullName: 'upload/Shop-Sohne',
      current: { number: 1, state: 'ready', failure: null, named: 'Spring delivery', dated: '2026-03-01', fileName: 'shop.zip', ready: null, code: { tag: 'upload-1', format: 'zip', files: 6, links: 0, folder: 'shop', leftOut: 0, changes: { added: 6, changed: 0, removed: 0 } } },
    })
    expect(one.repositoryId).not.toBeNull()
    expect(CodeImportVersion.parse((await w.call(P.owner, 'POST', `${first.at}/complete`)).body)).toMatchObject({ state: 'ready' })
    // the archive is gone; what is left are the files
    expect(await count(w.t.admin`select count(*)::int as n from objects where class = 'code_upload' and owner_ref = ${`code_import:${first.importId}`} and state <> 'deleting'`)).toBe(0)
    expect(await stored(first.importId)).toBe(1)

    // the second delivery: another limit, a file more, one gone, the same large one
    const next = zipOf([...without('shop/src/Orders.java').map((f) => (f.name === 'shop/src/Limits.java' ? { ...f, content: LIMITS.replace('5000', '7500') } : f)), { name: 'shop/src/Refunds.java', content: 'class Refunds {}\n' }, { name: 'shop/data/large.bin', content: large }])
    const second = await send(next, `${org()}/code-imports/${first.importId}/uploads`, { named: 'Summer delivery', dated: '2026-06-01' })
    await runJobs(READ_ARCHIVE_JOB, second.versionId)
    const two = await detail(first.importId)
    expect(two.versions.map((v) => [v.number, v.state, v.named, v.code?.tag])).toEqual([[2, 'ready', 'Summer delivery', 'upload-2'], [1, 'ready', 'Spring delivery', 'upload-1']])
    expect(two.repositoryId).toBe(one.repositoryId)
    // what was the same is kept once
    const [kept] = (await w.t.admin`select sum(size_bytes)::int as n from code_import_segments where import_id = ${first.importId} and version = 2`) as Array<{ n: number }>
    expect(kept!.n).toBeLessThan(2_000)

    // the two against each other, both ways
    const changes = async (query: string, who: Person | null = P.viewer) => w.call(who, 'GET', `${org()}/code-imports/${first.importId}/changes?${query}`)
    const forward = CodeImportChanges.parse((await changes('from=1&to=2')).body)
    expect(forward.files).toEqual({ added: { total: 1, items: ['src/Refunds.java'] }, changed: { total: 1, items: ['src/Limits.java'] }, removed: { total: 1, items: ['src/Orders.java'] } })
    expect(CodeImportVersionDetail.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${first.importId}/versions/2`)).body).changedFiles).toEqual(forward.files)
    expect(CodeImportChanges.parse((await changes('from=2&to=1')).body).files.added.items).toEqual(['src/Orders.java'])
    expect(CodeImportChanges.parse((await changes('from=2&to=2')).body).files).toMatchObject({ added: { total: 0 }, changed: { total: 0 }, removed: { total: 0 } })
    for (const [query, status] of [['from=1&to=3', 404], ['from=1', 400], ['from=0&to=1', 400], ['from=a&to=1', 400]] as const) expect({ query, status: (await changes(query)).status }).toEqual({ query, status })

    // a file as it is now and as it was
    const now = CodeImportFile.parse((await shown(first.importId, 'path=src/Limits.java')).body)
    expect([now.version, now.text, now.binary, now.truncated]).toEqual([2, LIMITS.replace('5000', '7500'), false, false])
    const then = CodeImportFile.parse((await shown(first.importId, `path=src/Limits.java&commit=${one.current!.code!.commitSha.slice(0, 12)}`)).body)
    expect([then.version, then.text]).toEqual([1, LIMITS])
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/activity`)).body.items.filter((a: { verb: string }) => a.verb === 'specs.code_upload.version_added')).toHaveLength(2)
  })

  test('what a file is shown as: secrets masked, old letters read, no text of what is none, the start of a very long one', async () => {
    const { projectId } = await aProject()
    const line = (i: number) => `insert into t values (${i}, ${(i * 7919) % 104729});\n`
    const long = Array.from({ length: 200_000 }, (_, i) => line(i)).join('')
    expect(long.length).toBeGreaterThan(CODE_IMPORT_LIMITS.shownBytes + 1_000_000)
    // of letters that do not repeat, or it would be refused for how much it grows
    const letters = (length: number) => randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length)
    // the secret begins before the last line that is shown ends
    const at = CODE_IMPORT_LIMITS.shownBytes - 20
    const { importId } = await uploaded(projectId, [
      ...SHOP,
      { name: 'shop/long.sql', content: long },
      { name: 'shop/edge.txt', content: `${letters(at - 1)}\npassword=${SECRET}\n${letters(200_000)}\n` },
      { name: 'shop/old.txt', content: Uint8Array.of(0x47, 0x72, 0xf6, 0xdf, 0x65, 0x0a) },
      { name: 'shop/noise.bin', content: randomBytes(5 * 1024 * 1024) },
      { name: 'shop/empty.txt', content: '' },
      { name: 'shop/größe 😀.txt', content: 'x\n' },
    ])
    const file = async (path: string) => {
      const answer = await shown(importId, `path=${encodeURIComponent(path)}`)
      expect({ path, status: answer.status, error: answer.body.error }).toEqual({ path, status: 200, error: undefined })
      return CodeImportFile.parse(answer.body)
    }
    const settings = await file('config/app.properties')
    expect(settings.text).toStartWith('server=db1\npassword=')
    expect(settings.text).toContain('[REDACTED]')
    expect(settings.text).not.toContain(SECRET)
    expect(await file('logo.png')).toMatchObject({ binary: true, text: '', sizeBytes: 10 })
    expect(await file('noise.bin')).toMatchObject({ binary: true, text: '', truncated: true })
    expect((await file('old.txt')).text).toBe('Größe\n')
    expect(await file('empty.txt')).toMatchObject({ text: '', binary: false, truncated: false, sizeBytes: 0 })
    expect((await file('größe 😀.txt')).text).toBe('x\n')
    const start = await file('long.sql')
    expect([start.truncated, start.sizeBytes, start.text.endsWith(');\n'), long.startsWith(start.text)]).toEqual([true, long.length, true, true])
    expect(start.text.length).toBeGreaterThan(CODE_IMPORT_LIMITS.shownBytes - 100)
    expect((await file('edge.txt')).text).not.toContain(SECRET.slice(0, 5))
    for (const q of ['path=../../etc/passwd', 'path=src', 'path=src/None.java', 'path=/src/Limits.java', `path=build.sh&commit=${'0'.repeat(40)}`]) expect({ q, status: (await shown(importId, q)).status }).toEqual({ q, status: 404 })
  })

  test('a tar and a tar.gz as well; what cannot be kept is listed with its reason', async () => {
    const { projectId } = await aProject()
    const files = [{ name: 'shop/a.txt', content: 'a\n' }, { name: 'shop/latest', type: '2', link: 'a.txt' }, { name: 'shop/pipe', type: '6' }, { name: 'shop/.svn/entries', content: '12\n' }]
    const plain = await uploaded(projectId, tarOf(files), { fileName: 'a.tar' })
    expect((await detail(plain.importId)).current!.code).toMatchObject({ format: 'tar', files: 1, links: 1, leftOut: 2, folder: 'shop' })
    const version = CodeImportVersionDetail.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${plain.importId}/versions/1`)).body)
    expect(version.leftOutFiles).toEqual({ total: 2, items: expect.arrayContaining([{ path: 'shop/pipe', reason: 'special' }, { path: 'shop/.svn', reason: 'system' }]) })
    const packed = await uploaded(projectId, gzipped(tarOf(files)), { fileName: 'a.tgz', importId: plain.importId })
    // the same files: a commit of its own with nothing changed
    expect((await detail(packed.importId)).current).toMatchObject({ number: 2, code: { format: 'tar.gz', changes: { added: 0, changed: 0, removed: 0 } } })
  })
})

// ── parts ───────────────────────────────────────────────────────────────────

describe('the parts of an upload', () => {
  test('one that is damaged, too short, too long or not one of them is refused, and one that is missing is asked for', async () => {
    const { projectId } = await aProject()
    const bytes = zipOf([...SHOP, { name: 'shop/large.bin', content: randomBytes(9 * 1024 * 1024) }])
    const made = CodeUpload.parse((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/code-uploads`, { name: 'Parts', named: 'one', dated: '2026-03-01', fileName: 'p.zip', sizeBytes: bytes.byteLength })).body)
    const at = `${org()}/code-imports/${made.import.id}/versions/1`
    const [one, two] = [bytes.slice(0, made.partBytes), bytes.slice(made.partBytes)]
    const error = async (answer: Response | Promise<Response>) => ((await (await answer).json()) as { error: { code: string; details?: { reason?: string } } }).error
    expect(await error(put(P.owner, `${at}/parts/2`, two.slice(1)))).toMatchObject({ code: 'bad_request', details: { reason: 'part_size', expectedBytes: two.byteLength } })
    expect(await error(put(P.owner, `${at}/parts/1`, two))).toMatchObject({ code: 'bad_request', details: { reason: 'part_size' } })
    expect(await error(put(P.owner, `${at}/parts/3`, two))).toMatchObject({ code: 'bad_request', details: { reason: 'part_number', parts: 2 } })
    expect((await put(P.owner, `${at}/parts/1`, new Uint8Array(made.partBytes + 1))).status).toBe(413)
    expect(await error(put(P.owner, `${at}/parts/2`, two, '0'.repeat(64)))).toMatchObject({ code: 'checksum_mismatch' })
    for (const bad of ['parts/0', 'parts/x']) expect((await put(P.owner, `${at}/${bad}`, two)).status).toBe(400)
    expect((await put(P.owner, `${at}/parts/2`, two, 'ABC')).status).toBe(400)
    // the damaged one is sent again; the first is still missing
    expect((await put(P.owner, `${at}/parts/2`, two)).status).toBe(200)
    expect((await w.call(P.owner, 'POST', `${at}/complete`)).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'parts_missing', parts: 2 } } })
    expect((await detail(made.import.id)).latest).toMatchObject({ state: 'uploading' })
    expect((await put(P.owner, `${at}/parts/1`, one)).status).toBe(200)
    // two ends at once are one
    const ends = await Promise.all([w.call(P.owner, 'POST', `${at}/complete`), w.call(P.owner, 'POST', `${at}/complete`)])
    expect(ends.map((e) => e.status)).toContain(200)
    for (const e of ends) expect(e.status === 200 ? e.body.state : e.body.error.code).toBe(e.status === 200 ? 'processing' : 'conflict')
    expect(await count(w.t.admin`select count(*)::int as n from jobs where kind = ${READ_ARCHIVE_JOB} and payload->>'versionId' = ${made.version.id}`)).toBe(1)
    expect(await error(put(P.owner, `${at}/parts/1`, one))).toMatchObject({ code: 'conflict', details: { reason: 'not_uploading' } })
    await runJobs(READ_ARCHIVE_JOB, made.version.id)
    expect((await detail(made.import.id)).current).toMatchObject({ state: 'ready' })
  })

  test('a new upload or deleting stops one that is on its way', async () => {
    const { projectId } = await aProject()
    const { importId } = await uploaded(projectId, SHOP)
    const bytes = zipOf(SHOP)
    const start = async () => CodeUpload.parse((await w.call(P.admin, 'POST', `${org()}/code-imports/${importId}/uploads`, { named: 'next', dated: '2026-05-01', fileName: 'n.zip', sizeBytes: bytes.byteLength })).body)
    const first = await start()
    const second = await start()
    expect([first.version.number, second.version.number]).toEqual([2, 2])
    expect((await detail(importId)).versions).toHaveLength(2)
    expect((await put(P.admin, `${org()}/code-imports/${importId}/versions/2/parts/1`, bytes)).status).toBe(200)
    expect((await w.call(P.admin, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(204)
    expect((await put(P.admin, `${org()}/code-imports/${importId}/versions/2/parts/1`, bytes)).status).toBe(404)
    expect((await w.call(P.admin, 'POST', `${org()}/code-imports/${importId}/versions/2/complete`)).status).toBe(404)
    const uploads = (await w.t.admin`select upload_id from code_import_versions where import_id = ${importId}`) as unknown[]
    expect(uploads).toHaveLength(0)
  })
})

// ── what is refused ─────────────────────────────────────────────────────────

describe('an archive that cannot be used', () => {
  const zeros = new Uint8Array(20 * 1024 * 1024)
  test.each([
    ['a file outside of the folder', zipOf([...SHOP, { name: '../../etc/passwd', content: 'x' }]), 'path_outside', '../../etc/passwd'],
    ['a full path', zipOf([{ name: '/etc/passwd', content: 'x' }]), 'path_outside', '/etc/passwd'],
    ['a link out of the folder', zipOf([...SHOP, { name: 'shop/out', content: '../../../etc/passwd', mode: 0o120777 }]), 'link_outside', 'shop/out'],
    ['a file that grows a thousand times', zipOf([...SHOP, { name: 'shop/zeros.bin', content: zeros }]), 'too_compressed', 'shop/zeros.bin'],
    ['a password', zipOf([{ name: 'a.txt', content: 'x', flags: 1 }]), 'encrypted', 'a.txt'],
    ['no archive', new TextEncoder().encode('hello, this is a letter'), 'not_an_archive', null],
    ['a cut end', gzipped(tarOf([{ name: 'a.txt', content: randomBytes(5_000) }])).slice(0, 3_000), 'cut_off', null],
    ['nothing in it', zipOf([{ name: 'shop/', content: '' }]), 'no_files', null],
  ] as const)('%s', async (_, bytes, failure, path) => {
    const { projectId } = await aProject()
    const { importId } = await uploaded(projectId, bytes)
    const answer = await detail(importId)
    expect(answer).toMatchObject({ repositoryId: null, fullName: null, current: null, latest: { state: 'failed', failure, failedPath: path, code: null, ready: null } })
    expect(await stored(importId)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from code_import_objects where import_id = ${importId}`)).toBe(0)
    // the next one takes its place
    const good = await uploaded(projectId, SHOP)
    const list = CodeImportList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-imports`)).body)
    expect(list.items.map((i) => i.id)).toEqual([good.importId])
  })

  test('a second one leaves the first as it is, and gives its number to the next', async () => {
    const { projectId } = await aProject()
    const { importId } = await uploaded(projectId, SHOP)
    // more than one segment is stored before the file that is refused comes
    const segments = Array.from({ length: 5 }, (_, i): ZipFile => ({ name: `shop/${i}.bin`, content: randomBytes(9 * 1024 * 1024), method: 0 }))
    await uploaded(projectId, [...segments, { name: 'shop/zeros.bin', content: zeros }], { importId })
    expect(await detail(importId)).toMatchObject({ current: { number: 1 }, latest: { number: 2, state: 'failed', failure: 'too_compressed' } })
    expect(await stored(importId)).toBe(1)
    await uploaded(projectId, without('shop/logo.png'), { importId, named: 'again' })
    expect(await detail(importId)).toMatchObject({ current: { number: 2, named: 'again', code: { changes: { removed: 1 } } }, latest: null })
  })
})

// ── the job ─────────────────────────────────────────────────────────────────

describe('the job', () => {
  const waiting = async (files: readonly ZipFile[], importId?: string) => {
    const { projectId } = importId ? { projectId: '' } : await aProject()
    const sent = await sendCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes: zipOf(files), ...(importId ? { importId } : {}) })
    await completeUpload(codeImportsEnv(w.deps), A, sent.importId, sent.number)
    return sent
  }

  test('one that stopped in the middle begins again without what it left; the last one fails and leaves nothing', async () => {
    const { importId, versionId } = await waiting(SHOP)
    const env = codeImportsEnv(w.deps)
    const stops = { ...env, readArchive: async (input: Parameters<typeof readArchive>[0]) => (await readArchive(input), Promise.reject(new Error('the storage did not answer'))) }
    await expect(readArchiveVersion(stops, A, versionId, jobCtx())).rejects.toThrow('did not answer')
    await Bun.sleep(300)
    expect(await stored(importId)).toBe(2)
    await readArchiveVersion(env, A, versionId, jobCtx({ attempt: 2 }))
    expect((await detail(importId)).current).toMatchObject({ state: 'ready' })
    expect(await stored(importId)).toBe(1)
    // run once more, as a job may be: nothing happens
    await readArchiveVersion(env, A, versionId, jobCtx({ attempt: 3 }))

    const last = await waiting([{ name: 'b.txt', content: 'b' }], importId)
    await readArchiveVersion(stops, A, last.versionId, jobCtx({ attempt: 3 }))
    expect((await detail(importId)).latest).toMatchObject({ number: 2, state: 'failed', failure: 'failed' })
    expect(await stored(importId)).toBe(1)
  })

  test('says that there is no room; the organisation pays for the files, not for the archive', async () => {
    const { importId, versionId } = await waiting(SHOP)
    const env = codeImportsEnv(w.deps)
    const full = { ...env, objects: { ...env.objects, putFromServer: () => Promise.reject(new ApiError('quota_exceeded', 'full')) } }
    await readArchiveVersion(full, A, versionId, jobCtx())
    expect((await detail(importId)).latest).toMatchObject({ state: 'failed', failure: 'no_space' })
    const used = async () => Number(((await w.t.admin`select coalesce(sum(size_bytes), 0)::float8 as n from objects where org_id = ${A} and class = 'code_import_pack' and state = 'ready'`) as Array<{ n: number }>)[0]!.n)
    const usage = async () => (await w.call(P.owner, 'GET', `${org()}/storage/usage`)).body as { bytes: number }
    const [before, files] = [await usage(), await used()]
    const next = await waiting(SHOP, importId)
    await readArchiveVersion(env, A, next.versionId, jobCtx())
    expect((await usage()).bytes - before.bytes).toBe((await used()) - files)
  })

  test('its import is deleted while it reads: it stops, and nothing comes back', async () => {
    const { importId, versionId } = await waiting(SHOP)
    const env = codeImportsEnv(w.deps)
    const reading = (when: 'before' | 'after') => async (input: Parameters<typeof readArchive>[0]) => {
      const remove = async () => expect((await w.call(P.owner, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(204)
      if (when === 'before') await remove()
      const result = await readArchive(input)
      if (when === 'after') await remove()
      return result
    }
    await readArchiveVersion({ ...env, readArchive: reading('before') }, A, versionId, jobCtx())
    expect(await stored(importId)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from code_import_segments where import_id = ${importId}`)).toBe(0)
    const again = await waiting(SHOP)
    const removed = async (input: Parameters<typeof readArchive>[0]) => {
      const result = await readArchive(input)
      expect((await w.call(P.owner, 'DELETE', `${org()}/code-imports/${again.importId}`)).status).toBe(204)
      return result
    }
    await readArchiveVersion({ ...env, readArchive: removed }, A, again.versionId, jobCtx())
    expect(await stored(again.importId)).toBe(0)
  })

  test('the import is deleted while something of it is being stored: neither waits for the other', async () => {
    const { projectId } = await aProject()
    const env = codeImportsEnv(w.deps)
    const { importId, versionId, number } = await sendCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes: zipOf(SHOP) })
    const besideDeleting = async <T>(store: () => Promise<T>): Promise<T> => {
      let storing: Promise<T> | undefined
      await w.t.admin.begin(async (deletes) => {
        // whoever deletes it has the import with its versions, and then gives its room back to the organisation
        await deletes`select 1 from code_imports where id = ${importId} for update`
        await deletes`select 1 from code_import_versions where import_id = ${importId} for update`
        storing = store()
        expect(await answeredOrWaiting(w, storing)).toBe('waiting')
        await deletes`set local lock_timeout = '2s'`
        await deletes`select 1 from storage_usage where org_id = ${A} for update`
      })
      return storing!
    }
    expect(await besideDeleting(() => completeUpload(env, A, importId, number))).toMatchObject({ state: 'processing' })
    await besideDeleting(() => readArchiveVersion(env, A, versionId, jobCtx()))
    expect((await detail(importId)).current).toMatchObject({ state: 'ready' })
  })

  test('the switch turned off while an archive waits: it fails', async () => {
    const { importId, versionId } = await waiting(SHOP)
    await readArchiveVersion({ ...codeImportsEnv(w.deps), uploadsEnabled: () => false }, A, versionId, jobCtx())
    expect((await detail(importId)).latest).toMatchObject({ state: 'failed', failure: 'failed' })
    expect(await stored(importId)).toBe(0)
  })

  test('the sweep: uploads that never came to an end, and files whose import went with its project', async () => {
    const { projectId } = await aProject()
    const lost = await sendCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes: zipOf(SHOP), name: 'lost' })
    const kept = await uploaded(projectId, SHOP, { name: 'kept' })
    const goneProject = await aProject()
    const orphan = await uploaded(goneProject.projectId, SHOP, { name: 'orphan' })
    await w.t.admin`delete from code_imports where id = ${orphan.importId}`
    expect(await stored(orphan.importId)).toBe(1)
    const env = codeImportsEnv(w.deps)
    await sweepImports(env, w.clock.now, log.logger)
    expect(await stored(orphan.importId)).toBe(0)
    expect((await detail(lost.importId)).latest).toMatchObject({ state: 'uploading' })
    await sweepImports(env, w.clock.now + 25 * 3_600_000, log.logger)
    expect((await w.call(P.owner, 'GET', `${org()}/code-imports/${lost.importId}`)).status).toBe(404)
    expect((await detail(kept.importId)).current).toMatchObject({ state: 'ready' })
    expect(await stored(kept.importId)).toBe(1)
  })
})

// ── as any other repository ─────────────────────────────────────────────────

describe('uploaded code in the project', () => {
  test('links into it are checked, count for coverage and open in the web app; the next upload checks them again', async () => {
    const { projectId, key } = await aProject()
    const { importId } = await uploaded(projectId, SHOP, { name: 'linked' })
    const name = (await detail(importId)).fullName!
    const made = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', scope: 'service', name: 'orders', title: 'orders' })
    const markdown = `# Orders\n\nThe limit is in #[[file:${name}//src/Limits.java#L2]], not in #[[file:${name}//src/None.java]].\n`
    await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: made.body.id, markdown, actorUserId: P.owner.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.owner.userId })
    await w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, made.body.id))
    await checkDocumentLinks(linkCheckEnv(w.deps), A, made.body.id)
    const links = async () => ((await w.call(P.viewer, 'GET', `${org()}/documents/${made.body.id}/links`)).body as { items: Array<{ targetPath: string; status: string; url?: string }> }).items
    expect((await links()).map((l) => [l.targetPath, l.status])).toEqual([['src/Limits.java', 'ok'], ['src/None.java', 'missing']])
    const coverage = (await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-coverage`)).body as { repositories: Array<{ fullName: string; files: number | null; covered: number | null; error: string | null }> }
    expect(coverage.repositories).toMatchObject([{ fullName: name, error: null, covered: 1 }])
    const connection = (await detail(importId)).repositoryId!
    const paths = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/repositories/${connection}/paths?q=limits`)
    expect(JSON.stringify(paths.body)).toContain('src/Limits.java')
    const page = `${BASE}/o/${c.orgA.slug}/specs/${key}/upload/${importId}`
    const [address] = await w.t.db.withOrg(A, async (tx) => {
      const { repositoryUrlSql } = await import('../address.ts')
      return tx.sql<{ url: string }>`select ${repositoryUrlSql(tx)} as url from repositories r where r.org_id = ${A} and r.full_name = ${name}`
    })
    expect(address!.url).toBe(page)
    await uploaded(projectId, [{ name: 'src/None.java', content: 'class None {}\n' }], { importId })
    expect(await count(w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_RECHECK_JOB} and payload->>'projectId' = ${projectId} and status = 'queued'`)).toBeGreaterThanOrEqual(1)
  })

  test('it is the project\'s code: before a database, in its first steps, in the list of new code, and an upload is what a release names', async () => {
    const { projectId } = await aProject()
    const path = (rest: string) => `${org()}/spec-projects/${projectId}/${rest}`
    const hasCode = async () => ProjectHome.parse((await w.call(P.admin, 'GET', path('home'))).body).checklist.find((s) => s.step === 'repository')!.done
    await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, name: 'first' })
    expect(await hasCode()).toBe(false)
    const { importId } = await uploaded(projectId, SHOP, { name: 'second' })
    expect(await hasCode()).toBe(true)
    const name = (await detail(importId)).fullName!
    expect((await w.t.db.withOrg(A, (tx) => connectedRepositories(tx, projectId))).map((r) => r.fullName)[0]).toBe(name)

    // a link without a repository is one into the code, though the database was connected first
    const made = await w.call(P.owner, 'POST', path('documents'), { kind: 'steering', name: 'limits', title: 'Limits' })
    const markdown = '# Limits\n\nSee #[[file:src/Limits.java]].\n'
    await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: made.body.id, markdown, actorUserId: P.owner.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.owner.userId })
    await w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, made.body.id))
    await checkDocumentLinks(linkCheckEnv(w.deps), A, made.body.id)
    expect((await w.call(P.viewer, 'GET', `${org()}/documents/${made.body.id}/links`)).body.items).toMatchObject([{ targetPath: 'src/Limits.java', status: 'ok' }])

    await uploaded(projectId, [...SHOP, { name: 'shop/billing/Invoice.java', content: 'class Invoice {}\n' }], { importId, named: 'Summer delivery', dated: '2026-06-01' })
    const [look] = (await w.t.admin`select payload from jobs where kind = ${NEW_CODE_JOB} and payload->>'projectId' = ${projectId} and payload->>'before' is not null`) as Array<{ payload: LookInput }>
    await runNewCodeLook({ enabled: () => true, env: () => coverageEnv(w.deps) }, { ...look!.payload, orgId: A })
    const fresh = (await w.call(P.viewer, 'GET', path('new-code'))).body
    expect(fresh).toMatchObject({ state: 'ready', folders: [{ repository: name, folder: 'billing' }] })

    const connection = (await detail(importId)).repositoryId!
    const release = await w.call(P.admin, 'POST', path('releases'), { name: 'As delivered', kind: 'baseline', repositories: [{ repositoryId: connection, refType: 'tag', ref: 'upload-1' }], freeze: true })
    expect([release.status, release.body.error]).toEqual([201, undefined])
    const files = async (query = '') => ((await w.call(P.viewer, 'GET', path(`code-coverage${query}`))).body.repositories as Array<{ fullName: string; files: number | null }>).find((r) => r.fullName === name)?.files
    const now = await files()
    expect(await files(`?release=${release.body.release.id}`)).toBe(now! - 1)
    const database = (await w.t.admin`select c.id from spec_project_repositories c join repositories r on r.id = c.git_repository_id where c.project_id = ${projectId} and r.full_name like 'database/%'`) as Array<{ id: string }>
    expect((await w.call(P.admin, 'POST', path('releases'), { name: 'No', kind: 'baseline', repositories: [{ repositoryId: database[0]!.id, refType: 'branch', ref: 'main' }] })).status).toBe(400)
  })

  test('an imported database is compared with the SQL in it, and an upload compares again; the code itself is not compared', async () => {
    const { projectId } = await aProject()
    const procedure = (limit: number) => `create procedure sales.close_day()\nlanguage sql\nas $$ update orders set state = 'waiting' where amount > ${limit} $$;`
    const code = await uploaded(projectId, [{ name: 'db/close_day.sql', content: `${procedure(1000)}\n` }, { name: 'README', content: 'Shop\n' }], { name: 'compared' })
    const database = await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, text: exportText('postgresql', [{ kind: 'procedure', schema: 'sales', name: 'close_day', text: procedure(5000) }], { name: 'compared' }) })
    const compared = async () => {
      await runJobs(COMPARE_JOB, database.importId)
      return CodeComparison.parse((await w.call(P.viewer, 'GET', `${org()}/code-imports/${database.importId}/comparison`)).body).result!
    }
    const before = await compared()
    expect([before.same, before.different.items.map((d) => d.other.path)]).toEqual([0, ['db/close_day.sql']])
    expect(before.different.items[0]!.other.url).toContain(`/upload/${code.importId}?file=db%2Fclose_day.sql`)
    w.clock.now += 120_000
    await uploaded(projectId, [{ name: 'db/close_day.sql', content: `${procedure(5000)}\n` }], { importId: code.importId })
    expect(await compared()).toMatchObject({ same: 1, different: { total: 0 } })
    expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${code.importId}/comparison`)).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'other_kind' } } })
    // neither takes the other's file
    expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${code.importId}/versions`, { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'c'.repeat(64) })).body).toMatchObject({ error: { details: { reason: 'other_kind' } } })
    expect((await w.call(P.owner, 'POST', `${org()}/code-imports/${database.importId}/uploads`, { named: 'x', dated: '2026-03-01', fileName: 'x.zip', sizeBytes: 5 })).body).toMatchObject({ error: { details: { reason: 'other_kind' } } })
  })
})

// ── a runner's Git ──────────────────────────────────────────────────────────

describe("a runner's Git", () => {
  test('clones and fetches the uploads with their names, days and tags, and is told why it cannot push', async () => {
    const { projectId } = await aProject()
    const large = randomBytes(18 * 1024 * 1024)
    const files: ZipFile[] = [...SHOP, { name: 'shop/latest', content: 'src/Limits.java', mode: 0o120777 }, { name: 'shop/a.bin', content: large }, { name: 'shop/b.bin', content: randomBytes(1_000_000) }]
    const { importId } = await uploaded(projectId, files, { name: 'cloned', named: 'Spring delivery', dated: '2026-03-01' })
    const token = await tokenFor(await workspaceWith(w, [await repositoryOf(importId)], A, P.owner.userId))
    const remote = `http://127.0.0.1:${http.port}/api/v1/git/${(await detail(importId)).fullName}.git`
    const dir = folder()
    expect(await git(['clone', '--filter=blob:none', '--quiet', '--', remote, 'copy'], { cwd: dir, token })).toMatchObject({ code: 0, err: '' })
    const copy = join(dir, 'copy')
    const sha = (await detail(importId)).current!.code!.commitSha
    expect((await git(['rev-parse', 'HEAD', 'upload-1'], { cwd: copy })).out.split('\n')).toEqual([sha, sha])
    expect((await git(['log', '-1', '--format=%s|%ad', '--date=short'], { cwd: copy })).out).toBe('Spring delivery|2026-03-01')
    expect(readFileSync(join(copy, 'a.bin')).equals(large)).toBe(true)
    expect(readFileSync(join(copy, 'latest'), 'utf8')).toBe(LIMITS)
    expect((await git(['ls-files', '-s', 'build.sh', 'latest'], { cwd: copy })).out).toMatch(/^100755 .*build\.sh\n120000 .*latest$/)
    expect((await git(['fsck', '--strict'], { cwd: copy })).code).toBe(0)

    await uploaded(projectId, files.filter((f) => f.name !== 'shop/b.bin').map((f) => (f.name === 'shop/src/Limits.java' ? { ...f, content: LIMITS.replace('5000', '7500') } : f)), { importId, named: 'Summer delivery', dated: '2026-06-01' })
    expect(await git(['fetch', '--prune', '--quiet', 'origin'], { cwd: copy, token })).toMatchObject({ code: 0, err: '' })
    expect((await git(['diff', '--name-status', 'upload-1', 'upload-2'], { cwd: copy })).out).toBe('D\tb.bin\nM\tsrc/Limits.java')
    expect((await git(['log', '--format=%s', 'origin/main'], { cwd: copy })).out).toBe('Summer delivery\nSpring delivery')
    expect((await git(['fsck', '--strict'], { cwd: copy })).code).toBe(0)
    // one release, by its tag alone
    expect(await git(['fetch', '--quiet', 'origin', 'refs/tags/upload-1'], { cwd: copy, token })).toMatchObject({ code: 0, err: '' })

    for (const target of ['HEAD:main', 'HEAD:refs/heads/work', 'upload-1:refs/tags/mine']) {
      const push = await git(['push', 'origin', target], { cwd: copy, token })
      expect(push.code).not.toBe(0)
      expect(push.err).toContain(PUSH_REFUSED.archive)
    }
    // the folder of the other kind opens nothing
    expect((await w.fetch(`${BASE}/api/v1/git/database/cloned.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`x:${token}`).toString('base64')}` } })).status).toBe(404)
    expect((await off.fetch(`${BASE}/api/v1/git/upload/cloned.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`x:${token}`).toString('base64')}` } })).status).toBe(403)
  })

  test('what the platform tells a runner: a copy it may read only, and a token for it; none while the switch is off', async () => {
    const { projectId } = await aProject()
    const code = await uploaded(projectId, SHOP, { name: 'told' })
    const database = await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, name: 'told' })
    const names = [(await detail(code.importId)).fullName!, (await detail(database.importId)).fullName!]
    const workspace = await workspaceWith(w, [await repositoryOf(code.importId), await repositoryOf(database.importId)], A, P.owner.userId, projectId)
    const record = await w.t.db.withOrg(A, (tx) => workspaceRecord(tx, workspace, null, w.deps.config, new Date(w.clock.now)))
    expect(record!.info.repositories).toMatchObject(names.map((fullName) => ({ provider: 'generic', fullName, readOnlyCopy: true })))
    const runner = { kind: 'runner', orgId: A, workspaceId: workspace, homeWorkspaceId: workspace, runnerInstanceId: Bun.randomUUIDv7() } as never
    const asked = (on: { database: boolean; archive: boolean }) =>
      createRunnerDeliveries({ config: w.deps.config, db: w.t.db, auditSink: w.deps.auditSink, git: () => null, keys: w.deps.keys, importsEnabled: (_, kind) => on[kind], providerOf: () => null, now: () => w.clock.now }).gitCredentials(runner, {} as never, { requestId: 'r', clientIp: '127.0.0.1', userAgent: null, log: log.logger })
    expect((await asked({ database: true, archive: true })).credentials).toMatchObject([{ provider: 'generic', repositories: [names[1], names[0]] }])
    expect(await asked({ database: true, archive: false })).toMatchObject({ credentials: [{ repositories: [names[1]] }], unavailable: [{ repositories: [names[0]], message: 'Uploaded code is turned off for now.' }] })
    expect(await asked({ database: false, archive: true })).toMatchObject({ credentials: [{ repositories: [names[0]] }], unavailable: [{ repositories: [names[1]], message: 'Imported databases are turned off for now.' }] })
  })
})

// ── a person's own workspace ────────────────────────────────────────────────

describe("a person's own workspace", () => {
  const list = async (who: Person | null, app: WorldApp = w) => app.call(who, 'GET', `${org()}/code-uploads`)
  const namesFor = async (who: Person) => WorkspaceUploadList.parse((await list(who)).body).items.map((u) => u.name)

  test('whoever may edit in the project may take its code; nobody else is told of it', async () => {
    const { projectId, key } = await aProject()
    const { importId } = await uploaded(projectId, SHOP, { name: 'mine', named: 'Spring delivery' })
    await uploaded(projectId, SHOP, { importId, named: 'Summer delivery', dated: '2026-06-01' })
    await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, name: 'not_mine' })
    // its first version is not read yet
    await sendCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes: zipOf(SHOP), name: 'on its way' })
    const all = WorkspaceUploadList.parse((await list(P.editor)).body).items.filter((u) => u.projectId === projectId)
    expect(all).toEqual([{ repositoryId: await repositoryOf(importId), importId, name: 'mine', fullName: (await detail(importId)).fullName!, projectId, projectKey: key, projectName: `Shop ${n}`, version: 2, versionName: 'Summer delivery' }])
    for (const who of [P.owner, P.admin, P.editor]) expect(await namesFor(who)).toContain('mine')
    // an editor of the organisation who has no part in the project, and one who may only comment in it
    expect(await namesFor(P.stranger)).toEqual([])
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, P.stranger.userId, 'commenter'), { userId: P.owner.userId })
    expect(await namesFor(P.stranger)).toEqual([])
    expect([(await list(P.viewer)).status, (await list(P.outsider)).status, (await list(null)).status]).toEqual([403, 404, 401])
    expect((await list(P.owner, off)).body).toEqual({ items: [] })
    await w.t.admin`update spec_projects set archived_at = now() where id = ${projectId}`
    expect(await namesFor(P.owner)).not.toContain('mine')
  })

  test('a workspace is made with it, and not with a database, with code of another project or while it is turned off', async () => {
    const fake = new FakeRunnerProvider()
    const base = testConfig()
    const config = { ...base, runners: { ...base.runners, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
    const runners = createRunnerServices({ config, db: w.t.db, logger: log.logger, metrics: createHttpMetrics(), auditSink: w.deps.auditSink, keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false })
    try {
      const app = w.app({ config: { runners: config.runners }, deps: { runners } })
      const { projectId } = await aProject()
      const code = await repositoryOf((await uploaded(projectId, SHOP, { name: 'workspace' })).importId)
      const database = await repositoryOf((await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, name: 'workspace' })).importId)
      const make = (who: Person, repositoryIds: string[], on: WorldApp = app) => on.call(who, 'POST', `${org()}/workspaces`, { name: 'Shop', repositoryIds })
      const made = await make(P.editor, [code.toUpperCase()])
      expect([made.status, made.body.workspace.repositories]).toMatchObject([201, [{ id: code, removed: false }]])
      for (const [who, ids] of [[P.editor, [database]], [P.editor, [code, database]], [P.stranger, [code]]] as const) expect((await make(who, [...ids])).body).toMatchObject({ error: { code: 'not_found' } })
      const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.code_uploads', { enabled: false }]])), logger: w.deps.logger })
      await flags.start()
      expect((await make(P.editor, [code], w.app({ config: { runners: config.runners }, deps: { runners, flags } }))).status).toBe(404)
    } finally {
      fake.close()
    }
  })

  test('its runner may reach this service to fetch the code, and one without any may not', async () => {
    const { projectId } = await aProject()
    const { importId } = await uploaded(projectId, SHOP, { name: 'reached' })
    const remove = registerImportHosts(w.t.db, { ...w.deps.config, specsAgent: { ...w.deps.config.specsAgent, mcpUrl: 'http://127.0.0.1:4100/mcp' } })
    try {
      const allowed = async (repositoryIds: string[]) => {
        const id = await workspaceWith(w, repositoryIds, A, P.editor.userId)
        const context = await w.t.db.withOrg(A, (tx) => runnerEnvContext(tx, { id, orgId: A, kind: 'interactive' } as WorkspaceRow, Bun.randomUUIDv7(), w.deps.logger))
        return egressAllowList(context).includes('127.0.0.1:4100')
      }
      expect([await allowed([await repositoryOf(importId)]), await allowed([])]).toEqual([true, false])
    } finally {
      remove()
    }
  })

  test('its copy goes when the owner may no longer edit in the project, and a database is never in one', async () => {
    const { projectId } = await aProject()
    const code = await uploaded(projectId, SHOP, { name: 'left' })
    const database = await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId, name: 'left' })
    const name = (await detail(code.importId)).fullName!
    const workspace = await workspaceWith(w, [await repositoryOf(code.importId), await repositoryOf(database.importId)], A, P.editor.userId)
    const authorization = `Basic ${Buffer.from(`x:${await tokenFor(workspace)}`).toString('base64')}`
    const refs = async () => (await w.fetch(`${BASE}/api/v1/git/${name}.git/info/refs?service=git-upload-pack`, { headers: { authorization } })).status
    const given = async () => (await w.t.db.withOrg(A, (tx) => workspaceRecord(tx, workspace, null, w.deps.config, new Date(w.clock.now))))!.info.repositories.map((r) => r.fullName)
    const runner = { kind: 'runner', orgId: A, workspaceId: workspace, homeWorkspaceId: workspace, runnerInstanceId: Bun.randomUUIDv7() } as never
    const tokens = async () =>
      (await createRunnerDeliveries({ config: w.deps.config, db: w.t.db, auditSink: w.deps.auditSink, git: () => null, keys: w.deps.keys, providerOf: () => null, now: () => w.clock.now }).gitCredentials(runner, {} as never, { requestId: 'r', clientIp: '127.0.0.1', userAgent: null, log: log.logger })).credentials.flatMap((g) => g.repositories)
    expect([await given(), await tokens(), await refs()]).toEqual([[name], [name], 200])
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, P.editor.userId, 'viewer'), { userId: P.owner.userId })
    expect([await given(), await tokens(), await refs()]).toEqual([[], [], 404])
  })
})

// ── deleting, rights, limits ────────────────────────────────────────────────

describe('deleting', () => {
  test('takes every version, every stored file and the repository; the name is free again', async () => {
    const { projectId } = await aProject()
    const { importId } = await uploaded(projectId, SHOP, { name: 'gone' })
    await uploaded(projectId, [{ name: 'new.txt', content: 'new' }], { importId })
    const repositoryId = await repositoryOf(importId)
    expect(await stored(importId)).toBe(2)
    expect((await w.call(P.editor, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(403)
    expect((await w.call(P.admin, 'DELETE', `${org()}/code-imports/${importId}`)).status).toBe(204)
    expect(await stored(importId)).toBe(0)
    for (const table of ['code_import_versions', 'code_import_objects', 'code_import_segments']) expect({ table, n: await count(w.t.admin.unsafe(`select count(*)::int as n from ${table} where import_id = '${importId}'`)) }).toEqual({ table, n: 0 })
    expect(await count(w.t.admin`select count(*)::int as n from repositories where id = ${repositoryId}`)).toBe(0)
    // the bytes themselves go with the storage's own job
    const [object] = (await w.t.admin`select id, key from objects where owner_ref = ${`code_import:${importId}`} and class = 'code_import_pack' limit 1`) as Array<{ id: string; key: string }>
    await w.deps.objects.purge(A, object!.id)
    expect(await w.deps.objectStore.get('objects', object!.key)).toBeNull()
    const verbs = ((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/activity`)).body.items as Array<{ verb: string }>).map((a) => a.verb)
    expect(verbs).toContain('specs.code_upload.deleted')
    expect((await detail((await uploaded(projectId, SHOP, { name: 'gone' })).importId)).fullName).toBe('upload/gone')
  })
})

describe('rights, limits and the kill switch', () => {
  const body = { name: 'Rights', named: 'one', dated: '2026-03-01', fileName: 'a.zip', sizeBytes: 5 }
  const next = { named: 'two', dated: '2026-04-01', fileName: 'a.zip', sizeBytes: 5 }

  test('owners and admins of the project upload and delete; every role reads; nobody else learns that it is there', async () => {
    const { projectId } = await aProject()
    const { importId } = await uploaded(projectId, SHOP)
    const reads = [`${org()}/code-imports/${importId}`, `${org()}/code-imports/${importId}/versions/1`, `${org()}/code-imports/${importId}/file?path=build.sh`, `${org()}/code-imports/${importId}/changes?from=1&to=1`]
    const statuses = async (who: Person | null, app: WorldApp = w) => Promise.all(reads.map(async (path) => (await app.call(who, 'GET', path)).status))
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect(await statuses(who)).toEqual([200, 200, 200, 200])
    for (const who of [P.stranger, P.outsider]) expect(await statuses(who)).toEqual([404, 404, 404, 404])
    expect(await statuses(null)).toEqual([401, 401, 401, 401])
    const [create, add, part, complete] = [`${org()}/spec-projects/${projectId}/code-uploads`, `${org()}/code-imports/${importId}/uploads`, `${org()}/code-imports/${importId}/versions/2/parts/1`, `${org()}/code-imports/${importId}/versions/2/complete`]
    expect((await w.call(P.admin, 'POST', add, next)).status).toBe(201)
    for (const [who, status] of [[P.editor, 403], [P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      expect((await w.call(who, 'POST', create, body)).status).toBe(status)
      expect((await w.call(who, 'POST', add, next)).status).toBe(status)
      expect((await put(who, part, new Uint8Array(5))).status).toBe(status)
      expect((await w.call(who, 'POST', complete)).status).toBe(status)
    }
    expect((await put(P.owner, part, new Uint8Array(5))).status).toBe(200)

    // off: nothing new comes; what is there is read, compared and deleted
    expect(await statuses(P.viewer, off)).toEqual([200, 200, 200, 200])
    for (const [path, sent] of [[create, body], [add, next], [complete, undefined]] as const) expect((await off.call(P.owner, 'POST', path, sent)).body).toMatchObject({ error: { code: 'feature_disabled' } })
    expect((await put(P.owner, part, new Uint8Array(5), undefined, off)).status).toBe(403)
    expect((await off.call(P.owner, 'DELETE', reads[0]!)).status).toBe(204)
  })

  test('what an upload may be', async () => {
    const { projectId } = await aProject()
    const path = `${org()}/spec-projects/${projectId}/code-uploads`
    const long = 'é'.repeat(CODE_UPLOAD_LIMITS.nameChars)
    for (const bad of [{ sizeBytes: 0 }, { sizeBytes: CODE_UPLOAD_LIMITS.fileBytes + 1 }, { sizeBytes: 1.5 }, { name: '' }, { name: '   ' }, { name: `${long}x` }, { name: 'two\nlines' }, { named: '' }, { named: 'a\u0000b' }, { dated: '01.03.2026' }, { dated: '2026-02-30' }, { dated: '1969-12-31' }, { dated: '2100-01-01' }, { dated: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) }, { fileName: '../a.zip' }, { fileName: '' }, { more: 1 }]) {
      const answer = await w.call(P.owner, 'POST', path, { ...body, ...bad })
      expect({ bad: JSON.stringify(bad).slice(0, 60), status: answer.status }).toEqual({ bad: JSON.stringify(bad).slice(0, 60), status: 400 })
    }
    const made = CodeUpload.parse((await w.call(P.owner, 'POST', path, { ...body, name: long, named: `  ${long}  `, fileName: 'Größe 😀 <b>.zip' })).body)
    expect([made.import.name, made.version.named, made.version.fileName]).toEqual([long, long, 'Größe 😀 <b>.zip'])
  })

  test('a refused archive stays with its reason when other code is uploaded, and gives its place to the next try of the same name', async () => {
    const { projectId } = await aProject()
    const send = (name: string, bytes: Uint8Array) => uploadCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes, name })
    const listed = async () =>
      CodeImportList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-imports`)).body)
        .items.map((i) => [i.name, (i.latest ?? i.current)?.state, i.latest?.failure ?? null])
        .sort()
    await send('Billing', new TextEncoder().encode('no archive'))
    const refused = (await listed())[0]!
    expect(refused.slice(0, 2)).toEqual(['Billing', 'failed'])
    await send('Shop', zipOf(SHOP))
    expect(await listed()).toEqual([refused, ['Shop', 'ready', null]])
    await send('billing', zipOf(SHOP))
    expect(await listed()).toEqual([['Shop', 'ready', null], ['billing', 'ready', null]])
  })

  test('ten of a project, and no eleventh, an upload on its way counted; databases have their own ten', async () => {
    const { projectId } = await aProject()
    for (let i = 0; i < CODE_IMPORT_LIMITS.perProject; i++) await sendCode(w.deps, { orgId: A, projectId, userId: P.owner.userId, bytes: zipOf(SHOP), name: `many-${i}` })
    const answer = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/code-uploads`, body)
    expect(answer.status).toBe(422)
    expect(answer.body).toMatchObject({ error: { code: 'limit_reached', details: { limit: 'code_imports_per_project', max: 10 } } })
    await importExport(w.deps, { orgId: A, projectId, userId: P.owner.userId })
    const list = CodeImportList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-imports`)).body)
    expect(list.items.map((i) => i.kind).sort()).toEqual([...Array.from({ length: 10 }, () => 'archive' as const), 'database' as const])
  })
})
