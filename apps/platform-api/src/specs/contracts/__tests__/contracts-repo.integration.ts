/**
 * DSI-1 on PostgreSQL: a spec's API contracts go to a connected repository with the spec and come back.
 *
 * - An export writes each contract to `api/<file name>` byte for byte (a byte order mark, carriage returns, no newline at
 *   the end, a link that looks like a document's image); the import of the merged commit finds nothing changed, also
 *   for a contract over a Markdown document's 512 KB, and the downloaded zip holds the same bytes.
 * - An import makes the contracts of a new spec (and takes them along when `workflow.json` approves its Design phase),
 *   adds one to a spec that exists, brings the repository's changes, merges changes on both sides, and asks for a side
 *   where they conflict.
 * - Refused with a reason: a name or place the layout does not allow, over 2 MB, not UTF-8, a name that differs only in
 *   the case of its letters, the eleventh, any change while the Design phase is approved, any while they are switched off.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecContract, type SpecImport } from '@nexgile/platform-client'
import { unzipSync } from 'fflate'
import { approvalsEnv } from '../../approvals.ts'
import { runExport, startExport, type ExportEnv } from '../../repo-sync/export.ts'
import { gitBlobSha } from '../../repo-sync/git-host.ts'
import { applyImport, previewImport, type ImportEnv } from '../../repo-sync/import.ts'
import { registerDocumentExportedCheck } from '../../repo-sync/store.ts'
import { followPullRequest } from '../../repo-sync/webhook.ts'
import { InMemoryGitHostClient } from '../../repo-sync/__tests__/memory-host.ts'
import { connectRepository, createProject } from '../../store.ts'
import { closeSpecsContracts } from '../runner.ts'
import { contractsWorld, ordersApi, type ContractsWorld } from './world.ts'

setDefaultTimeout(60_000)

let x: ContractsWorld
let host: InMemoryGitHostClient
let removeCheck: () => void

beforeAll(async () => {
  x = await contractsWorld('crp')
  removeCheck = registerDocumentExportedCheck()
}, 120_000)
afterAll(async () => {
  removeCheck?.()
  closeSpecsContracts()
  await x?.close()
}, 60_000)
beforeEach(() => {
  host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
  // the hourly limits of exports and imports start again
  x.w.clock.now += 3_700_000
})

const ROOT = '.nexgile/specs'
const code = (res: { status: number; body: any }) => `${res.status} ${res.body?.error?.code ?? ''}`.trim()
const ok = <T>(res: { status: number; body: T }, status = 200): T => {
  expect({ status: res.status, error: res.status === status ? null : res.body }).toEqual({ status, error: null })
  return res.body
}

interface Repo {
  projectId: string
  /** `spec_project_repositories.id`. */
  repositoryId: string
  gitRepositoryId: string
}

/** A project of its own with a connected repository of the in-memory host. */
let made = 0
async function aProject(): Promise<Repo> {
  const i = ++made
  const now = new Date(x.w.clock.now)
  const installation = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  await x.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${x.A}, 'github', ${String(7000 + i)}, ${`crp-${i}`}, 'organization', 'selected', ${{ contents: 'write' }}::jsonb, ${x.owner.userId}, ${now}, ${now})`
  await x.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${gitRepositoryId}, ${x.A}, ${installation}, 'github', ${String(8000 + i)}, ${`crp-${i}/specs`}, 'main', true, 'https://github.test/x', 'https://github.test/x.git', ${now})`
  return x.w.t.db.withOrg(
    x.A,
    async (tx) => {
      const project = await createProject(tx, x.sctx, x.ownerActor, { name: `Repo ${i}`, key: `RP${i}`, description: 'DSI-1', visibility: 'private' })
      return { projectId: project.id, repositoryId: (await connectRepository(tx, x.sctx, x.ownerActor, project.id, { gitRepositoryId })).id, gitRepositoryId }
    },
    { userId: x.owner.userId },
  )
}
const specIn = async (projectId: string, name: string) => ok(await x.call(x.owner, 'POST', `/spec-projects/${projectId}/specs`, { name, type: 'feature' }), 201) as { id: string; slug: string }
const add = async (specId: string, name: string, text: string) => SpecContract.parse(ok(await x.call(x.owner, 'POST', `/specs/${specId}/contracts`, { name, text }), 201))
const replace = async (id: string, text: string) => {
  const { revision } = ok(await x.call(x.owner, 'GET', `/documents/${id}`)) as { revision: number }
  return ok(await x.call(x.owner, 'PUT', `/contracts/${id}/text`, { text, revision })).revision as number
}
const contractsOf = async (specId: string) => (ok(await x.call(x.owner, 'GET', `/specs/${specId}/contracts`)).items as SpecContract[]).map((c) => c.name)
const textOf = async (id: string) => ((await x.w.t.admin`select markdown from spec_documents where id = ${id}`)[0] as { markdown: string }).markdown
const contractNamed = async (specId: string, name: string) => ((await x.w.t.admin`select id, lock, markdown from spec_documents where spec_id = ${specId} and kind = 'contract' and name = ${name} and deleted_at is null`)[0] ?? null) as { id: string; lock: string; markdown: string } | null

const actor = () => x.ownerActor
const exportEnv = (): ExportEnv => ({ db: x.w.t.db, events: { audit: x.w.deps.auditSink }, maxDocumentBytes: 524_288, host: () => host, publicUrl: 'https://app.nexgile.test', now: () => x.w.clock.now, logger: x.w.deps.logger, sleep: async () => {} })
const importEnv = (over: Partial<ImportEnv> = {}): ImportEnv => ({
  db: x.w.t.db,
  specs: x.sctx,
  approvals: { ...approvalsEnv(x.w.deps), now: () => x.w.clock.now },
  host: () => host,
  maxDocumentBytes: 524_288,
  now: () => x.w.clock.now,
  logger: x.w.deps.logger,
  ...over,
})
const preview = (r: Repo, over: Partial<ImportEnv> = {}) => previewImport(importEnv(over), { orgId: x.A, projectId: r.projectId, actor: actor(), body: { repositoryId: r.repositoryId } })
const apply = (id: string, resolutions?: Record<string, unknown>, over: Partial<ImportEnv> = {}) => applyImport(importEnv(over), { orgId: x.A, importId: id, actor: actor(), ...(resolutions ? { resolutions: resolutions as never } : {}) })
const statuses = (plan: SpecImport) => Object.fromEntries(plan.files.map((f) => [f.path.slice(ROOT.length + 1), f.reason ? `${f.status}:${f.reason}` : f.status]))
const codeOf = async (p: Promise<unknown>) => p.then(() => 'done', (e: { code: string; details?: unknown }) => e.code)

/** Exports the project and merges its pull request, as GitHub's `closed` event reports it. */
async function exportAndMerge(r: Repo): Promise<string> {
  const { exportId } = await startExport(exportEnv(), { orgId: x.A, projectId: r.projectId, actor: actor(), body: { repositoryId: r.repositoryId } })
  await runExport(exportEnv(), x.A, exportId)
  const [row] = (await x.w.t.admin`select pr_number as pr, branch, error from spec_exports where id = ${exportId}`) as Array<{ pr: number; branch: string; error: string | null }>
  expect(row!.error).toBeNull()
  const sha = host.merge(row!.pr)
  const followed = await followPullRequest(
    { db: x.w.t.db, logger: x.w.deps.logger },
    { provider: 'github', orgId: x.A, repositoryId: r.gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number: row!.pr, pull_request: { number: row!.pr, merged: true, merge_commit_sha: sha, head: { ref: row!.branch } } } } as never,
  )
  expect(followed).toBe(1)
  return sha
}

/** What a text tool would like to change: a byte order mark, carriage returns, trailing spaces, no newline at the end. */
const awkward = `\uFEFF${ordersApi().replaceAll('\n', '\r\n')}# Größe ✓  \r\n# ![x](assets/0197a000-0000-7000-8000-000000000001-x.png) ![y](/api/v1/orgs/o/attachments/0197a000-0000-7000-8000-000000000001)`
/** Over the 512 KB a Markdown document has. */
const large = `${ordersApi()}${Array.from({ length: 9000 }, (_, i) => `    Extra${i}: { type: object, description: "A schema that no route uses yet, number ${i}" }\n`).join('')}`

describe('export and import', () => {
  test('gives each contract back byte for byte, and finds nothing changed', async () => {
    const r = await aProject()
    const spec = await specIn(r.projectId, 'Orders')
    const files = { 'awkward.yaml': awkward, 'large.yaml': large, 'orders.json': '{"openapi":"3.1.0","info":{"title":"T","version":"1"},"paths":{}}' }
    const ids: Record<string, string> = {}
    for (const [name, text] of Object.entries(files)) ids[name] = (await add(spec.id, name, text)).id
    const sha = await exportAndMerge(r)
    for (const [name, text] of Object.entries(files)) {
      const path = `${ROOT}/${spec.slug}/api/${name}`
      expect(host.fileAt('main', path) === text).toBe(true)
      const [state] = (await x.w.t.admin`select path, base_blob_sha as blob, base_commit_sha as commit, base_markdown = ${text} as same from spec_sync_states where document_id = ${ids[name]!}`) as Array<Record<string, unknown>>
      expect(state).toEqual({ path, blob: gitBlobSha(new TextEncoder().encode(text)), commit: sha, same: true })
    }
    const plan = await preview(r)
    expect(plan.files.filter((f) => f.kind === 'contract').map((f) => [f.path.split('/').at(-1), f.status])).toEqual([['awkward.yaml', 'unchanged'], ['large.yaml', 'unchanged'], ['orders.json', 'unchanged']])
    await apply(plan.id)
    for (const [name, text] of Object.entries(files)) expect((await textOf(ids[name]!)) === text).toBe(true)
    // exported once, its name is its file name in the repository
    expect(code(await x.call(x.owner, 'PATCH', `/contracts/${ids['orders.json']}`, { name: 'other.json' }))).toBe('409 name_locked')

    // another project reads the same files from the repository
    const second = await aProject()
    const there = await preview(second)
    expect(there.files.filter((f) => f.kind === 'contract').every((f) => f.status === 'new')).toBe(true)
    await apply(there.id)
    const [copy] = (await x.w.t.admin`select id from specs where project_id = ${second.projectId} and slug = ${spec.slug}`) as Array<{ id: string }>
    for (const [name, text] of Object.entries(files)) expect((await contractNamed(copy!.id, name))!.markdown === text).toBe(true)
    // and its export has nothing to write, because the repository has the same bytes already
    const { exportId } = await startExport(exportEnv(), { orgId: x.A, projectId: second.projectId, actor: actor(), body: { repositoryId: second.repositoryId } })
    await runExport(exportEnv(), x.A, exportId)
    const [again] = await x.w.t.admin`select status, error, error_details ->> 'reason' as reason from spec_exports where id = ${exportId}`
    expect(again).toEqual({ status: 'failed', error: 'conflict', reason: 'already_in_repository' })
    for (const [name, text] of Object.entries(files)) expect(host.fileAt('main', `${ROOT}/${spec.slug}/api/${name}`) === text).toBe(true)
  })

  test('the zip of a spec holds them, and a credential in one stops the download and the export with its line', async () => {
    const r = await aProject()
    const spec = await specIn(r.projectId, 'Zipped')
    const { id } = await add(spec.id, 'orders.yaml', awkward)
    const zip = async () => fetchZip(`/specs/${spec.id}/archive.zip`)
    const entries = unzipSync((await zip()).bytes)
    expect(Buffer.from(entries[`${ROOT}/${spec.slug}/api/orders.yaml`]!).equals(Buffer.from(awkward))).toBe(true)
    await replace(id, `${ordersApi()}# key: ghp_${'a1B2'.repeat(9)}\n`)
    const refused = await zip()
    expect({ status: refused.status, body: JSON.parse(new TextDecoder().decode(refused.bytes)).error }).toEqual({
      status: 422,
      body: expect.objectContaining({ code: 'secret_in_export', details: expect.objectContaining({ path: `${ROOT}/${spec.slug}/api/orders.yaml`, line: ordersApi().split('\n').length }) }),
    })
    expect(await codeOf(startExport(exportEnv(), { orgId: x.A, projectId: r.projectId, actor: actor(), body: { repositoryId: r.repositoryId } }))).toBe('secret_in_export')
  })
})

/** A download's bytes, as the browser gets them. */
async function fetchZip(path: string): Promise<{ status: number; bytes: Uint8Array }> {
  const res = await x.w.fetch(`http://localhost:8080/api/v1/orgs/${x.A}${path}`, { headers: { cookie: x.owner.cookie } })
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) }
}

const WORKFLOW = (approvals: string[]) =>
  `${JSON.stringify({ version: 1, flow: 'design-first', approvals: Object.fromEntries(approvals.map((p) => [p, { approvedAt: '2026-11-30T10:00:00.000Z' }])), createdAt: '2026-11-30T09:00:00.000Z', updatedAt: '2026-11-30T10:00:00.000Z' }, null, 2)}\n`

describe('an import', () => {
  test('makes the contracts of a new spec, approved with its Design phase; refuses each file it cannot take, with the reason', async () => {
    const r = await aProject()
    const at = (file: string) => `${ROOT}/shop/${file}`
    host.push('main', {
      [at('design.md')]: '# Design Document\n\n## Overview\n\nA shop.\n',
      [at('workflow.json')]: WORKFLOW(['design']),
      [at('api/orders.yaml')]: ordersApi(),
      [at('api/ORDERS.yaml')]: ordersApi(),
      [at('api/readme.txt')]: 'no',
      [at('api/bad name.yaml')]: 'a: 1\n',
      [at('api/deep/orders.yaml')]: 'a: 1\n',
      [at('api/huge.yaml')]: '#'.repeat(2 * 1024 * 1024 + 1),
      [at('api/latin1.yaml')]: new Uint8Array([0x61, 0x3a, 0x20, 0xe4, 0x0a]),
      ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [at(`api/x${i}.yaml`), `openapi: 3.1.0\n# ${i}\n`])),
    })
    const plan = await preview(r)
    expect(statuses(plan)).toEqual({
      'shop/design.md': 'new',
      'shop/workflow.json': 'new',
      'shop/api/ORDERS.yaml': 'new',
      'shop/api/orders.yaml': 'refused:name_taken',
      'shop/api/readme.txt': 'refused:invalid_name',
      'shop/api/bad name.yaml': 'refused:invalid_name',
      'shop/api/deep/orders.yaml': 'refused:unknown_file',
      'shop/api/huge.yaml': 'refused:too_large',
      'shop/api/latin1.yaml': 'refused:invalid_text',
      ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`shop/api/x${i}.yaml`, 'new'])),
      'shop/api/x9.yaml': 'refused:contract_limit_reached',
    })
    expect(plan.files.filter((f) => f.path.includes('/api/') && !f.path.includes('deep')).every((f) => f.kind === 'contract' && f.spec === 'shop')).toBe(true)
    expect((await apply(plan.id)).status).toBe('applied')
    const [spec] = (await x.w.t.admin`select id from specs where project_id = ${r.projectId}`) as Array<{ id: string }>
    expect(await contractsOf(spec!.id)).toHaveLength(10)
    const orders = (await contractNamed(spec!.id, 'ORDERS.yaml'))!
    expect(orders).toEqual(expect.objectContaining({ lock: 'approved', markdown: ordersApi() }))
    // the approved text is what the next change is compared with
    const compared = ok(await x.call(x.owner, 'GET', `/contracts/${orders.id}/compare?base=approved`))
    expect([compared.base.kind, compared.breaking]).toEqual(['approved', 0])
    const kinds = ok(await x.call(x.owner, 'GET', `/documents/${orders.id}/versions`)).items.map((v: { kind: string }) => v.kind)
    expect(kinds).toEqual(expect.arrayContaining(['approval', 'import']))
    // again: the same files, and nothing to do for those that are here
    const again = statuses(await preview(r))
    expect([again['shop/api/ORDERS.yaml'], again['shop/api/x0.yaml'], again['shop/api/x9.yaml']]).toEqual(['unchanged', 'unchanged', 'refused:document_locked'])
  })

  test('a folder with only a contract is a new spec, and a folder of the wrong type takes none', async () => {
    const r = await aProject()
    await specIn(r.projectId, 'Typed')
    host.push('main', { [`${ROOT}/only-api/api/orders.yaml`]: ordersApi(), [`${ROOT}/typed/bugfix.md`]: '# Bug\n', [`${ROOT}/typed/api/orders.yaml`]: ordersApi() })
    const plan = await preview(r)
    expect(statuses(plan)).toEqual({ 'only-api/api/orders.yaml': 'new', 'typed/bugfix.md': 'refused:type_changed', 'typed/api/orders.yaml': 'refused:type_changed' })
    await apply(plan.id)
    const [spec] = (await x.w.t.admin`select id from specs where project_id = ${r.projectId} and slug = 'only-api'`) as Array<{ id: string }>
    expect(await contractsOf(spec!.id)).toEqual(['orders.yaml'])
  })

  test('adds a contract to a spec that is here, brings changes, merges both sides, and asks where they conflict', async () => {
    const r = await aProject()
    const spec = await specIn(r.projectId, 'Orders')
    const { id } = await add(spec.id, 'orders.yaml', ordersApi())
    await exportAndMerge(r)
    const path = `${ROOT}/${spec.slug}/api/orders.yaml`

    // only the repository changed it, and has one more
    const theirs = ordersApi().replace('version: 1.0.0', 'version: 1.1.0')
    host.push('main', { [path]: theirs, [`${ROOT}/${spec.slug}/api/events.yaml`]: 'asyncapi: 3.0.0\ninfo: { title: Events, version: "1" }\n' })
    const first = await preview(r)
    expect(statuses(first)).toEqual(expect.objectContaining({ [`${spec.slug}/api/orders.yaml`]: 'fast_forward', [`${spec.slug}/api/events.yaml`]: 'new' }))
    expect((await apply(first.id)).applied).toEqual(expect.arrayContaining([path, `${ROOT}/${spec.slug}/api/events.yaml`]))
    expect(await textOf(id)).toBe(theirs)
    expect(await contractsOf(spec.id)).toEqual(['events.yaml', 'orders.yaml'])

    // both sides changed other lines
    await replace(id, theirs.replace('price: { type: number }', 'price: { type: integer }'))
    host.push('main', { [path]: theirs.replace('description: One order', 'description: The order') })
    const second = await preview(r)
    expect(statuses(second)[`${spec.slug}/api/orders.yaml`]).toBe('merged')
    await apply(second.id)
    const merged = theirs.replace('price: { type: number }', 'price: { type: integer }').replace('description: One order', 'description: The order')
    expect(await textOf(id)).toBe(merged)

    // both changed the same line: a side is chosen, and the rest is kept
    await replace(id, merged.replace('version: 1.1.0', 'version: 2.0.0'))
    host.push('main', { [path]: theirs.replace('description: One order', 'description: The order').replace('version: 1.1.0', 'version: 1.2.0') })
    const third = await preview(r)
    expect(statuses(third)[`${spec.slug}/api/orders.yaml`]).toBe('conflict')
    expect(await codeOf(apply(third.id))).toBe('unresolved_conflicts')
    await apply(third.id, { [path]: { take: 'theirs' } })
    expect(await textOf(id)).toBe(merged.replace('version: 1.1.0', 'version: 1.2.0'))
  })

  test('while the Design phase is approved nothing of a contract changes; switched off, no change comes in', async () => {
    const r = await aProject()
    const spec = await specIn(r.projectId, 'Locked')
    await x.w.t.admin`update specs set workflow = jsonb_set(workflow, '{flow}', '"design-first"') where id = ${spec.id}`
    await add(spec.id, 'orders.yaml', ordersApi())
    await exportAndMerge(r)
    const design = ok(await x.call(x.owner, 'GET', `/specs/${spec.id}/approvals`)).phases.find((p: { phase: string }) => p.phase === 'design')
    ok(await x.call(x.owner, 'POST', `/specs/${spec.id}/phases/design/approve`, { revision: design.revision, contracts: design.contracts.map((c: { documentId: string; revision: number }) => ({ documentId: c.documentId, revision: c.revision })) }))
    host.push('main', { [`${ROOT}/${spec.slug}/api/orders.yaml`]: ordersApi().replace('Orders', 'Changed'), [`${ROOT}/${spec.slug}/api/new.yaml`]: ordersApi() })
    const of = (plan: SpecImport) => plan.files.filter((f) => f.kind === 'contract').map((f) => [f.path.split('/').at(-1), f.status, f.reason])
    expect(of(await preview(r))).toEqual([['new.yaml', 'refused', 'document_locked'], ['orders.yaml', 'refused', 'document_locked']])

    ok(await x.call(x.owner, 'POST', `/specs/${spec.id}/phases/design/reopen`, { reason: 'Changes' }))
    expect(of(await preview(r, { contractsOpen: false }))).toEqual([['new.yaml', 'refused', 'feature_off'], ['orders.yaml', 'refused', 'feature_off']])
    // previewed while on, applied while off: refused before anything changes
    const plan = await preview(r)
    expect(of(plan)).toEqual([['new.yaml', 'new', null], ['orders.yaml', 'fast_forward', null]])
    expect(await codeOf(apply(plan.id, undefined, { contractsOpen: false }))).toBe('feature_disabled')
    expect(await contractsOf(spec.id)).toEqual(['orders.yaml'])
    expect((await apply(plan.id)).status).toBe('applied')
    expect(await contractsOf(spec.id)).toEqual(['new.yaml', 'orders.yaml'])
  })

  test('the route reads the switch', async () => {
    const { specId, slug } = await x.aSpec('Switched')
    await x.commit({ [`${ROOT}/${slug}/api/orders.yaml`]: ordersApi() })
    const reasons = async () => (ok(await x.call(x.owner, 'POST', `/spec-projects/${x.projectId}/imports`, { repositoryId: x.repositoryId }), 201) as SpecImport).files.filter((f) => f.kind === 'contract').map((f) => f.reason ?? f.status)
    await x.flag('specs.contracts', false)
    try {
      expect(await reasons()).toEqual(['feature_off'])
    } finally {
      await x.flag('specs.contracts', true)
    }
    expect(await reasons()).toEqual(['new'])
    expect(await contractsOf(specId)).toEqual([])
  })
})
