/**
 * DOC-7 on PostgreSQL: the folders of the specification through an export to a repository (the in-memory Git host), a download and an
 * import.
 *
 * - An export of a project with folders writes `contents.md` and `contents.json`; one of single specs and one without folders do not.
 * - The files are the project's: moving a spec writes them again; a `contents.md` of the team's own stops the export.
 * - Another project gets the folders, their lines and their order; the same import again changes nothing.
 * - An import adds: what has a place here keeps it, a folder with the same name is used, and nothing is deleted.
 * - A file that is no such file is refused by name; while the switch is off the file is left alone.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { arrangeContents } from '@nexgile/spec-model/spec-contents'
import { unzipSync } from 'fflate'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { approvalsEnv } from '../../approvals.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { readFolders, readItems } from '../../folders/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { buildArchive } from '../archive.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { applyImport, previewImport, type ImportEnv } from '../import.ts'
import { followPullRequest } from '../webhook.ts'
import { InMemoryGitHostClient } from './memory-host.ts'

setDefaultTimeout(60_000)

const INDEX = '.nexgile/specs/contents.md'
const JSON_FILE = '.nexgile/specs/contents.json'

let w: OrgsWorld
let collab: CollabService
let host: InMemoryGitHostClient
let A = ''
let sctx: SpecsContext
let foldersOpen = true
const P = {} as Record<'owner' | 'editor' | 'viewer', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })

const exportEnv = (): ExportEnv => ({
  db: w.t.db, events: { audit: w.deps.auditSink }, maxDocumentBytes: 524_288, host: () => host, publicUrl: 'https://app.nexgile.test', now: () => w.clock.now, logger: log.logger, sleep: async () => {},
})
const importEnv = (): ImportEnv => ({
  db: w.t.db, specs: sctx, approvals: { ...approvalsEnv(w.deps), now: () => w.clock.now }, host: () => host, maxDocumentBytes: 524_288, now: () => w.clock.now, logger: log.logger, foldersOpen,
})

interface Made {
  projectId: string
  repositoryId: string
  gitRepositoryId: string
}
let n = 0
async function newProject(): Promise<Made> {
  const i = ++n
  const now = new Date(w.clock.now)
  const installationId = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', ${String(860_000 + i)}, ${`fold-${i}`}, 'organization', 'selected', ${{ contents: 'write', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${String(960_000 + i)}, ${`fold-${i}/specs`}, 'main', true, ${`https://github.test/fold-${i}/specs`}, ${`https://github.test/fold-${i}/specs.git`}, ${now}, ${now})`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, as(P.owner), { name: `Folders ${i}`, key: `FO${i}`, description: '', visibility: 'private' })
      await putMember(tx, sctx, as(P.owner), project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, as(P.owner), project.id, P.viewer.userId, 'viewer')
      return { projectId: project.id, gitRepositoryId, repositoryId: (await connectRepository(tx, sctx, as(P.owner), project.id, { gitRepositoryId })).id }
    },
    { userId: P.owner.userId },
  )
}
const newSpec = async (m: Made, name: string) => (await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, as(P.owner), m.projectId, { name, type: 'feature', flow: 'requirements-first' }), { userId: P.owner.userId })).spec
const newDoc = (m: Made, name: string, title: string) => w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, as(P.owner), m.projectId, { kind: 'product', name, title }), { userId: P.owner.userId })

/** Shop (Cart, Money (Payments)), Foundations (Our vision); "Alone" is in no folder. */
async function withFolders() {
  const m = await newProject()
  const [cart, pay, alone] = [await newSpec(m, 'Cart'), await newSpec(m, 'Payments'), await newSpec(m, 'Alone')]
  const vision = await newDoc(m, 'vision', 'Our vision')
  await arrange(m, [
    { name: 'Shop', description: 'What a buyer sees.', parent: null, entries: [{ kind: 'spec', id: cart.id }], specs: [] },
    { name: 'Money', parent: 0, entries: [{ kind: 'spec', id: pay.id }], specs: [] },
    { name: 'Foundations', parent: null, entries: [{ kind: 'document', id: vision.id }], specs: [] },
  ])
  return { m, cart, pay, alone, vision }
}
async function arrange(m: Made, folders: Array<Record<string, unknown>>) {
  const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/contents/arrange`, { to: null, folders })
  expect([res.status, res.body?.error]).toEqual([200, undefined])
}
/** The index of a project: "1.2 Title", with the line of a folder. */
const contentsOf = (m: Made): Promise<string[]> =>
  w.t.db.withOrg(
    A,
    async (tx) => arrangeContents(await readFolders(tx, m.projectId), (await readItems(tx, m.projectId)).filter((i) => i.live)).map((r) => `${r.number} ${r.folder ? r.folder.name + (r.folder.description ? `: ${r.folder.description}` : '') : r.item!.title}`.trim()),
    { userId: P.owner.userId },
  )
/** After an import: a document that comes from a repository is called by its heading. */
const IMPORTED = ['1 Shop: What a buyer sees.', '1.1 Cart', '1.2 Money', '1.2.1 Payments', '2 Foundations', '2.1 Our vision', 'Alone']

const start = (m: Made, body: Record<string, unknown> = {}) => startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: as(P.editor), body: { repositoryId: m.repositoryId, includeProjectDocuments: true, ...body } as never })
/** Exports, merges the pull request and delivers GitHub's `closed` event. */
async function exported(m: Made, body: Record<string, unknown> = {}): Promise<void> {
  const { exportId } = await start(m, body)
  await runExport(exportEnv(), A, exportId)
  const [row] = (await w.t.admin`select branch, pr_number as "prNumber", status, error from spec_exports where id = ${exportId}`) as Array<{ branch: string; prNumber: number; status: string; error: string | null }>
  expect([row!.status, row!.error]).toEqual(['opened', null])
  const mergeSha = host.merge(row!.prNumber)
  await followPullRequest(
    { db: w.t.db, logger: log.logger },
    { provider: 'github', orgId: A, repositoryId: m.gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number: row!.prNumber, pull_request: { number: row!.prNumber, merged: true, merge_commit_sha: mergeSha, head: { ref: row!.branch } } } } as never,
  )
}
const preview = (m: Made, body: Record<string, unknown> = {}) => previewImport(importEnv(), { orgId: A, projectId: m.projectId, actor: as(P.owner), body: { repositoryId: m.repositoryId, ...body } as never })
const apply = (importId: string) => applyImport(importEnv(), { orgId: A, importId, actor: as(P.owner) })
const rowOf = (files: ReadonlyArray<{ path: string; status: string; reason: string | null; places?: number | undefined }>) => {
  const f = files.find((x) => x.path === JSON_FILE)
  return f ? [f.status, f.reason, f.places ?? null] : null
}
const activity = async (m: Made) => ((await w.t.admin`select data from spec_activity where project_id = ${m.projectId} and verb = 'specs.contents.changed' order by id`) as Array<{ data: unknown }>).map((r) => r.data)

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'fof')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  // the names of folders are the person's words: not in a log
  expect(log.lines.join('\n')).not.toContain('What a buyer sees')
  await w?.close()
}, 60_000)

beforeEach(() => {
  host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
  foldersOpen = true
  w.clock.now += 3_700_000
})

describe('an export and a download', () => {
  test('write the index with links and the folders beside the spec folders, and again after a move', async () => {
    const { m, cart } = await withFolders()
    await exported(m)
    const index = host.fileAt('main', INDEX)!
    expect(index.split('\n').slice(4)).toEqual([
      '- **1 Shop**: What a buyer sees.',
      '  - [1.1 Cart](cart/requirements.md) ([design](cart/design.md), [tasks](cart/tasks.md))',
      '  - **1.2 Money**',
      '    - [1.2.1 Payments](payments/requirements.md) ([design](payments/design.md), [tasks](payments/tasks.md))',
      '- **2 Foundations**',
      '  - [2.1 Our vision](../steering/vision.md)',
      '',
      '## Not in a folder',
      '',
      '- [Alone](alone/requirements.md) ([design](alone/design.md), [tasks](alone/tasks.md))',
      '',
    ])
    // every link leads to a file of the repository
    const paths = host.pathsAt('main')
    for (const [, link] of index.matchAll(/\]\(([^)]+)\)/g)) expect(paths).toContain(new URL(link!, `file:///${INDEX}`).pathname.slice(1))
    expect(JSON.parse(host.fileAt('main', JSON_FILE)!).contains[0]).toEqual({ folder: 'Shop', about: 'What a buyer sees.', contains: [{ spec: 'cart' }, { folder: 'Money', contains: [{ spec: 'payments' }] }] })

    // a move is written with the next export, and the spec's own folder stays where it was
    w.clock.now += 3_700_000
    const res = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/contents/move`, { entries: [{ kind: 'spec', id: cart.id }], to: null })
    expect(res.status).toBe(200)
    await exported(m)
    expect(host.fileAt('main', INDEX)).toContain('- **1 Shop**: What a buyer sees.\n  - **1.1 Money**\n')
    expect(host.pathsAt('main')).toContain('.nexgile/specs/cart/requirements.md')
  })

  test('one of chosen specs, and one of a project without folders, write neither file', async () => {
    const { m, cart } = await withFolders()
    await exported(m, { specIds: [cart.id], includeProjectDocuments: false })
    expect(host.pathsAt('main').filter((p) => p.includes('contents.'))).toEqual([])
    host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
    const plain = await newProject()
    await newSpec(plain, 'Cart')
    await exported(plain)
    expect(host.pathsAt('main').filter((p) => p.includes('contents.'))).toEqual([])
  })

  test("a contents.md of the team's own stops the export until they say to write over it", async () => {
    const { m } = await withFolders()
    host.push('main', { [INDEX]: '# Our own list\n' })
    await expect(start(m)).rejects.toMatchObject({ code: 'repository_changed', details: { paths: [INDEX] } })
    await exported(m, { overwriteRepositoryChanges: true })
    expect(host.fileAt('main', INDEX)).toContain('1.1 Cart')
  })

  test('the download of the project holds both files, that of one spec neither', async () => {
    const { m, cart } = await withFolders()
    const env = { db: w.t.db, events: { audit: w.deps.auditSink } }
    const names = async (of: { projectId: string } | { specId: string }) => Object.keys(unzipSync((await buildArchive(env, A, as(P.viewer), of)).bytes)).filter((p) => /\/contents\.(md|json)$/.test(p)).sort()
    expect(await names({ projectId: m.projectId })).toEqual([JSON_FILE, INDEX])
    expect(await names({ specId: cart.id })).toEqual([])
  })
})

describe('an import', () => {
  test('gives another project the folders with their lines, order, specs and documents; the same again changes nothing', async () => {
    const { m } = await withFolders()
    await exported(m)
    const other = await newProject()
    const plan = await preview(other)
    expect(rowOf(plan.files)).toEqual(['fast_forward', null, 6]) // 3 folders, 2 specs and a document
    const done = await apply(plan.id)
    expect(done.status).toBe('applied')
    expect(await contentsOf(other)).toEqual(IMPORTED)
    expect(await activity(other)).toEqual([expect.objectContaining({ change: 'arranged', folders: 3, specs: 2, documents: 1 })])

    w.clock.now += 3_700_000
    const again = await preview(other)
    expect(rowOf(again.files)).toEqual(['unchanged', null, 0])
    // and into the project that wrote it
    expect(rowOf((await preview(m)).files)).toEqual(['unchanged', null, 0])
  })

  test('adds only: what has a place here keeps it, a folder with the same name is used, and none is deleted', async () => {
    const { m } = await withFolders()
    await exported(m)
    const other = await newProject()
    const cart = await newSpec(other, 'Cart')
    await newSpec(other, 'Payments')
    await arrange(other, [
      { name: 'Ours', parent: null, entries: [{ kind: 'spec', id: cart.id }], specs: [] },
      { name: 'SHOP', parent: null, entries: [], specs: [] },
    ])
    const plan = await preview(other)
    // Money and Foundations are made; Payments and Our vision are placed
    expect(rowOf(plan.files)).toEqual(['fast_forward', null, 4])
    await apply(plan.id)
    const now = await contentsOf(other)
    expect(now.slice(0, 2)).toEqual(['1 Ours', '1.1 Cart'])
    expect(now.slice(2).map((l) => l.replace(/:.*/, ''))).toEqual(['2 SHOP', '2.1 Money', '2.1.1 Payments', '3 Foundations', '3.1 Our vision', 'Alone'])
  })

  test('a contents.json that is none is refused by name, and the rest is imported', async () => {
    const { m } = await withFolders()
    await exported(m)
    host.push('main', { [JSON_FILE]: '{"contains": "nothing"}' })
    const other = await newProject()
    const plan = await preview(other)
    expect(rowOf(plan.files)).toEqual(['refused', 'invalid_contents', null])
    await apply(plan.id)
    expect(await contentsOf(other)).toEqual(['Our vision', 'Alone', 'Cart', 'Payments'])
  })

  test('while the switch is off the file is left alone', async () => {
    const { m } = await withFolders()
    await exported(m)
    foldersOpen = false
    const other = await newProject()
    const plan = await preview(other)
    expect(rowOf(plan.files)).toBeNull()
    await apply(plan.id)
    expect(await activity(other)).toEqual([])
  })
})
