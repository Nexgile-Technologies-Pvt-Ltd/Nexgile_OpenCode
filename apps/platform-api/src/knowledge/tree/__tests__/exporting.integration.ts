/**
 * KNW-2 (#1941): Knowledge in an export keeps its tree, as folders with an `index.md`: in the zip of a project, in the pull request to a
 * connected repository (a Git host in memory), and what an import makes of it; and in the archives of an organisation and of a person.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPO_SYNC_LIMITS, type KnowledgeTreePage } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { safeSegment } from '../../../privacy/index.ts'
import { approvalsEnv } from '../../../specs/approvals.ts'
import { png } from '../../../specs/__tests__/attachment-fixtures.ts'
import { addImportedImage } from '../../../specs/attachments.ts'
import { registerSpecsOrgExportPart } from '../../../specs/org-export.ts'
import { archiveOf } from '../../../specs/private-areas/__tests__/archive.ts'
import type { Who } from '../../../specs/private-areas/__tests__/world.ts'
import { InMemoryGitHostClient } from '../../../specs/repo-sync/__tests__/memory-host.ts'
import { runExport, startExport, type ExportEnv } from '../../../specs/repo-sync/export.ts'
import { gitBlobSha } from '../../../specs/repo-sync/git-host.ts'
import { previewImport, type ImportEnv } from '../../../specs/repo-sync/import.ts'
import { connectRepository, DEFAULT_SPECS_LIMITS } from '../../../specs/store.ts'
import { registerPrivateAreaExportPart } from '../../private/export.ts'
import { pagesForExport } from '../export-pages.ts'
import { treeWorld, type Ref, type TreeWorld } from './world.ts'

setDefaultTimeout(60_000)

const ROOT = '.nexgile/knowledge/'
const PICTURE = png(120, 40)

let t: TreeWorld
let shop = ''
let host: InMemoryGitHostClient
let repositoryId = ''
const log = createCapturingLogger({ env: 'test', version: 'test' })

beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents'] })
  shop = t.project.id
  host = new InMemoryGitHostClient('main', { 'README.md': '# Shop\n' })
  repositoryId = await connected()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const at = (page: KnowledgeTreePage) => ({ fileId: page.file.id })
const sql = <T>(strings: TemplateStringsArray, ...values: unknown[]) => t.w.t.admin(strings, ...values) as unknown as Promise<T[]>
const textOf = async (documentId: string | null) => (await sql<{ markdown: string }>`select markdown from spec_documents where id = ${documentId}`)[0]!.markdown
const address = (fileId: string) => `/o/acme/specs/SHOP/knowledge/${fileId}`

/** A repository of GitHub that the project is connected to, with the rows that its app writes. */
async function connected(): Promise<string> {
  const [installation, repository, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(t.w.clock.now)]
  await sql`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${t.A}, 'github', '820001', 'acme-docs', 'organization', 'selected', ${{ contents: 'write', pull_requests: 'write' }}::jsonb, ${t.P.owner.userId}, ${now}, ${now})`
  await sql`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repository}, ${t.A}, ${installation}, 'github', '920001', 'acme-docs/shop', 'main', true, 'https://github.test/acme-docs/shop', 'https://github.test/acme-docs/shop.git', ${now}, ${now})`
  const connection = await t.w.t.db.withOrg(t.A, (tx) => connectRepository(tx, specs(), by('owner'), shop, { gitRepositoryId: repository }), { userId: t.P.owner.userId })
  return connection.id
}
const specs = () => ({ audit: t.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => t.w.clock.now })
const by = (who: Who) => ({ userId: t.P[who].userId, source: 'person' as const })

const env = (): ExportEnv => ({
  db: t.w.t.db,
  events: { audit: t.w.deps.auditSink },
  maxDocumentBytes: 524_288,
  host: () => host,
  objects: t.w.deps.objects,
  publicUrl: 'https://app.nexgile.test',
  now: () => t.w.clock.now,
  logger: log.logger,
  sleep: async () => {},
})

interface ExportRow {
  status: string
  branch: string | null
  error: string | null
  errorDetails: { paths?: string[] } | null
  files: Array<{ path: string; blobSha: string; documentId: string | null }>
}

/** Asks for the export and runs its job. Each in an hour of its own: a project has ten an hour. */
async function exported(body: Record<string, unknown> = {}, who: Who = 'pia'): Promise<ExportRow> {
  t.w.clock.now += 3_601_000
  const { exportId } = await startExport(env(), { orgId: t.A, projectId: shop, actor: by(who), body: { repositoryId, includeKnowledge: true, ...body } })
  await runExport(env(), t.A, exportId)
  return (await sql<ExportRow>`select status, branch, error, error_details as "errorDetails", files from spec_exports where id = ${exportId}`)[0]!
}

/** The files of the project's zip as somebody gets it, by their paths. */
async function zip(who: Who = 'pia', query = '?knowledge=true', projectId = shop): Promise<Record<string, Uint8Array>> {
  const res = await t.w.fetch(`http://localhost:8080${t.of(projectId, `/archive.zip${query}`)}`, { headers: { cookie: t.P[who].cookie } })
  if (res.status !== 200) throw new Error(`${res.status} ${await res.text()}`)
  return unzipSync(new Uint8Array(await res.arrayBuffer()))
}
/** The pages of Knowledge in it, below their folder. */
const inZip = async (who: Who = 'pia'): Promise<Record<string, string>> =>
  Object.fromEntries(Object.entries(await zip(who)).flatMap(([path, bytes]) => (path.startsWith(ROOT) && path.endsWith('.md') ? [[path.slice(ROOT.length), strFromU8(bytes)]] : [])))

async function drawnIn(page: KnowledgeTreePage, name: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  await t.w.deps.objects.putFromServer({ orgId: t.A, class: 'spec_attachment', fileName: name, contentType: 'image/png', body: PICTURE, createdBy: t.P.pia.userId, ownerRef: `spec_attachment:${id}` }, (tx, object) =>
    addImportedImage(tx, t.w.deps.auditSink, { id, projectId: shop, documentId: page.documentId!, name, contentType: 'image/png', sizeBytes: PICTURE.byteLength, sha256: object.sha256!, objectId: object.id, width: 120, height: 40 }, { userId: t.P.pia.userId, source: 'person' }))
  return id
}

/** Only these people may open the page from now on. */
async function onlyFor(fileId: string, ...people: Who[]): Promise<void> {
  const list = crypto.randomUUID()
  await sql`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, ${`Contract ${list}`}, 'contract', true, ${`{${fileId}}`}::uuid[])`
  for (const who of people) await sql`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P[who].userId})`
}

let n = 0
/** A tree of its own, so that no test depends on what another one left: a page with others on three levels, a folder and a picture. */
async function research() {
  const name = `Research ${++n}`
  const page = (title: string, under: Ref, markdown?: string) => t.page(title, under, markdown === undefined ? {} : { markdown })
  const home = await page(name, null)
  const interviews = { folderId: await t.folder('Interviews', (await folderUnder(home, `${name} Index`))) }
  const ann = await page(`${name} Ann`, interviews, `See [the start](${address(home.file.id)}?version=1).`)
  const answers = await page(`${name} Answers`, at(ann), `[Ann](https://app.nexgile.test${address(ann.file.id)}) said **yes**.`)
  const picture = await drawnIn(home, 'Our map.png')
  await t.write(home.documentId!, `# ${name}\n\n[Ann](${address(ann.file.id)})\n\n![Map](${t.org(`/attachments/${picture}`)})\n`, t.P.pia)
  return { name, home, interviews, ann, answers, picture }
}
/** The folder of the page, which it gets with the first one below it. */
async function folderUnder(page: KnowledgeTreePage, first: string): Promise<string> {
  await t.page(first, at(page))
  return (await t.folderOf(page.file.id))!
}

describe('the tree in the zip of a project', () => {
  test('folders are folders, a page with others below it is an index.md, links and pictures lead to where they are', async () => {
    const r = await research()
    const files = await zip()
    const own = Object.keys(files).filter((path) => path.startsWith(`${ROOT}${r.name}/`)).map((path) => path.slice(ROOT.length + r.name.length + 1))
    const picture = `assets/${r.picture}-Our-map.png`
    expect(own.toSorted()).toEqual([`Interviews/${r.name} Ann/${r.name} Answers.md`, `Interviews/${r.name} Ann/index.md`, `${r.name} Index.md`, picture, 'index.md'].toSorted())
    const read = (path: string) => strFromU8(files[`${ROOT}${r.name}/${path}`]!)
    const encoded = encodeURIComponent(`${r.name} Ann`)
    expect(read('index.md')).toBe(`# ${r.name}\n\n[Ann](Interviews/${encoded}/index.md)\n\n![Map](${picture})\n`)
    expect(read(`Interviews/${r.name} Ann/index.md`)).toBe('See [the start](../../index.md).')
    expect(read(`Interviews/${r.name} Ann/${r.name} Answers.md`)).toBe('[Ann](index.md) said **yes**.')
    expect(Buffer.from(files[`${ROOT}${r.name}/${picture}`]!).equals(Buffer.from(PICTURE))).toBe(true)
    // what is stored stays as it is
    expect(await textOf(r.ann.documentId)).toContain(address(r.home.file.id))
  })

  test('only when somebody asks for it, and the rest of the zip is the same', async () => {
    await research()
    const [without, off, withIt] = [await zip('pia', ''), await zip('pia', '?knowledge=false'), await zip()]
    const names = (files: Record<string, Uint8Array>) => Object.keys(files).filter((path) => !path.startsWith(ROOT)).toSorted()
    for (const files of [without, off]) expect(Object.keys(files).toSorted()).toEqual(names(withIt))
    expect(Object.keys(withIt).length).toBeGreaterThan(names(withIt).length)
    expect((await t.call('pia', 'GET', t.of(shop, '/archive.zip?knowledge=yes'))).status).toBe(400)
  })

  test('after a move, a new name and a deletion it is the tree of now', async () => {
    const r = await research()
    const other = await t.page(`${r.name} Other`)
    expect((await t.move(at(r.ann), at(other))).status).toBe(200)
    expect((await t.call('pia', 'PATCH', t.org(`/knowledge/${r.answers.file.id}`), { name: `${r.name} Replies` })).status).toBe(200)
    expect((await t.remove(at(r.home))).status).toBe(201)
    const own = Object.keys(await inZip()).filter((path) => path.startsWith(r.name))
    expect(own.toSorted()).toEqual([`${r.name} Other/index.md`, `${r.name} Other/${r.name} Ann/index.md`, `${r.name} Other/${r.name} Ann/${r.name} Replies.md`].toSorted())
    // the page that Ann named is gone, so the address stays as it was written
    expect((await inZip())[`${r.name} Other/${r.name} Ann/index.md`]).toContain(address(r.home.file.id))
  })
})

describe('what does not go', () => {
  test('a page for some people only and all below it, whoever asks; its picture and its name neither', async () => {
    const r = await research()
    const secret = await t.page(`${r.name} Umbra`, r.interviews, { markdown: 'Umbra words.' })
    await t.page(`${r.name} Below`, { folderId: await t.folder('Umbra notes', await folderUnder(secret, `${r.name} First`)) })
    const picture = await drawnIn(secret, 'umbra.png')
    // an open page shows a picture that belongs to the closed one
    await t.write(r.answers.documentId!, `![Taken](${t.org(`/attachments/${picture}`)})`, t.P.pia)
    await onlyFor(secret.file.id, 'pia')
    // the picture of the closed page keeps its address, which only opens for who may open the page
    for (const who of ['pia', 'eddie', 'owner'] as const) {
      const files = await zip(who)
      const all = Object.entries(files).filter(([path]) => path.startsWith(`${ROOT}${r.name}/`))
      expect([who, all.map(([path]) => path).join('\n')]).toEqual([who, expect.not.stringMatching(/Umbra|umbra|First|Below/)])
      expect(all.filter(([path]) => path.endsWith('.md')).map(([, bytes]) => strFromU8(bytes)).join('\n')).not.toContain('Umbra words')
      expect(all).toHaveLength(5)
      expect(strFromU8(files[`${ROOT}${r.name}/Interviews/${r.name} Ann/${r.name} Answers.md`]!)).toContain(`/attachments/${picture}`)
    }
  })

  test('what a label keeps from a model, what does not count any more, and what waits for a decision; what is below goes in a folder that does not name it', async () => {
    const r = await research()
    const label = async (rule: 'allow' | 'search_only') => {
      const name = `${r.name} ${rule}`
      const made = await t.call('admin', 'POST', t.org('/knowledge-labels'), { name, origin: 'own', rule })
      expect([made.status, made.text.slice(0, 200)]).toEqual([201, made.text.slice(0, 200)])
      return (await sql<{ id: string }>`select id from knowledge_labels where org_id = ${t.A} and name = ${name}`)[0]!.id
    }
    const put = async (who: Who, page: KnowledgeTreePage, path: string, body: object) => {
      const res = await t.call(who, 'PUT', t.org(`/knowledge/${page.file.id}/${path}`), body)
      expect([path, res.status, res.text.slice(0, 200)]).toEqual([path, 200, res.text.slice(0, 200)])
    }
    const [open, old, held] = [await t.page(`${r.name} Open`, at(r.home)), await t.page(`${r.name} Old`, at(r.home)), await t.page(`${r.name} Held`, at(r.home))]
    await put('pia', open, 'label', { labelId: await label('allow') })
    await put('pia', r.ann, 'label', { labelId: await label('search_only') })
    await put('pia', old, 'withdrawal', { withdrawn: { reason: 'no_longer_applies', note: 'Since May.' } })
    await sql`update spec_documents set markdown = 'Ask Ada: ada.brandtner@web-post.net' where id = ${held.documentId}`
    // nobody decided yet, or it was refused, though its words of now would pass: the policy is another one by now
    const [waits, listed, refused] = [await t.page(`${r.name} Waits`, at(r.home)), await t.page(`${r.name} Listed`, at(r.home)), await t.page(`${r.name} Refused`, at(r.home))]
    await sql`update knowledge_versions set personal_data = 'held' where file_id = ${waits.file.id}`
    await sql`update knowledge_versions set personal_data = 'listed' where file_id = ${listed.file.id}`
    await sql`update knowledge_files set status = 'refused' where id = ${refused.file.id}`
    const own = Object.keys(await inZip()).filter((path) => path.startsWith(r.name)).map((path) => path.slice(r.name.length + 1))
    expect(own.toSorted()).toEqual(['index.md', `Interviews/Page/${r.name} Answers.md`, `${r.name} Index.md`, `${r.name} Open.md`].toSorted())
    // the page that stayed behind is still linked by its address
    expect((await inZip())[`${r.name}/index.md`]).toContain(address(r.ann.file.id))
  })

  test('a page whose personal data somebody chose to keep goes with it; the number of those that stay is of now', async () => {
    const r = await research()
    const leftOut = async () => (await t.w.t.db.withOrg(t.A, (tx) => pagesForExport(tx, shop), { userId: t.P.pia.userId })).leftOut
    const before = await leftOut()
    const kept = await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: `${r.name} Team`, markdown: 'Ask Ada: ada.brandtner@web-post.net', under: at(r.home), keepPersonalData: 'Our own team.' })
    expect(kept.status).toBe(201)
    expect((await inZip())[`${r.name}/${r.name} Team.md`]).toBe('Ask Ada: ada.brandtner@web-post.net')
    expect(await leftOut()).toBe(before)
    await onlyFor(r.answers.file.id, 'pia')
    expect(await leftOut()).toBe(before + 1)
    // what was deleted is not one that stays behind
    expect((await t.remove(at(r.home))).status).toBe(201)
    expect(await leftOut()).toBe(before)
  })

  test('more pages, or more text, than one export takes: it says so, and the project goes without them', async () => {
    const one = await t.page('The one')
    // its rows, as often as an export takes files: with the page itself that is one too many
    await sql`
      with many as materialized (select gen_random_uuid() as file, gen_random_uuid() as document, 'Many ' || g as name from generate_series(1, ${REPO_SYNC_LIMITS.filesPerTransfer}) g),
        documents as (insert into spec_documents select (jsonb_populate_record(d, jsonb_build_object('id', m.document, 'title', m.name, 'name', m.document))).* from many m, spec_documents d where d.id = ${one.documentId}),
        files as (insert into knowledge_files select (jsonb_populate_record(f, jsonb_build_object('id', m.file, 'document_id', m.document, 'name', m.name))).* from many m, knowledge_files f where f.id = ${one.file.id})
      insert into knowledge_versions select (jsonb_populate_record(v, jsonb_build_object('file_id', m.file, 'object_id', null, 'original_ref', m.name))).* from many m, knowledge_versions v where v.file_id = ${one.file.id}`
    // PostgreSQL counts tables by itself about once a minute. Until then it takes them for as small as they were, and a question reads 5,000 rows for each of 5,000
    await sql`analyze knowledge_files, knowledge_versions, spec_documents`
    const asked = async () => {
      const res = await t.call('pia', 'GET', t.of(shop, '/archive.zip?knowledge=true'))
      expect(res.text).toContain('leave out Knowledge')
      return [res.status, res.body.error?.code, res.body.error?.details]
    }
    expect(await asked()).toEqual([422, 'limit_reached', { limit: 'files_per_export', max: REPO_SYNC_LIMITS.filesPerTransfer }])
    // fewer of them, with as much text as a document takes
    await sql`update knowledge_files set status = 'deleted' where name like 'Many %' and name not like 'Many 1__'`
    await sql`update spec_documents set markdown = repeat('x', 524288) where title like 'Many 1__'`
    expect(await asked()).toEqual([422, 'limit_reached', { limit: 'export_knowledge_bytes', max: 50 * 1024 * 1024 }])
    await sql`update knowledge_files set status = 'deleted' where name in ('Many 100', 'Many 101')`
    expect((await zip())[`${ROOT}Many 102.md`]!.byteLength).toBe(524_288)
    expect((await t.call('pia', 'GET', t.of(shop, '/archive.zip'))).status).toBe(200)
    await sql`update knowledge_files set status = 'deleted' where name like 'Many %'`
  })

  test('uploaded files, the pages of a private area and of the organisation', async () => {
    const r = await research()
    await t.upload(t.P.pia, shop, `${r.name} upload.md`, 'Uploaded words.', (await t.folderOf(r.home.file.id))!)
    const area = await t.areaOf(t.P.pia)
    await t.page(`${r.name} Mine`, null, { placeId: area })
    await t.page(`${r.name} Handbook`, null, { who: 'admin', placeId: 'org' })
    expect(Object.keys(await inZip()).join('\n')).not.toMatch(/upload|Mine|Handbook/)
    // a private area is no project that could be downloaded, not even for its owner
    for (const who of ['pia', 'owner', 'eddie'] as const) expect([who, (await t.call(who, 'GET', t.of(area, '/archive.zip?knowledge=true'))).status]).toEqual([who, 404])
  })

  test('nobody without the right, and nothing for another organisation', async () => {
    for (const who of ['nora', 'outsider'] as const) expect([who, (await t.call(who, 'GET', t.of(shop, '/archive.zip?knowledge=true'))).status]).toEqual([who, 404])
    const body = { repositoryId, includeKnowledge: true }
    expect((await t.call('look', 'POST', t.of(shop, '/exports'), body)).status).toBe(403)
    for (const who of ['nora', 'outsider'] as const) expect([who, (await t.call(who, 'POST', t.of(shop, '/exports'), body)).status]).toEqual([who, 404])
  })

  test('a text with a password stops it, and says where', async () => {
    const r = await research()
    await sql`update spec_documents set markdown = ${'First line\n\napi_key = "sk-live-9f8e7d6c5b4a39281706f5e4d3c2b1a0"\n'} where id = ${r.answers.documentId}` // gitleaks:allow: a test value, not a secret (OPS-05)
    const res = await t.call('pia', 'GET', t.of(shop, '/archive.zip?knowledge=true'))
    expect([res.status, res.body]).toMatchObject([422, { error: { code: 'secret_in_export', details: { path: `${ROOT}${r.name}/Interviews/${r.name} Ann/${r.name} Answers.md`, line: 3 } } }])
    expect(res.text).not.toContain('9f8e7d6c')
    // the project without its Knowledge can still be downloaded
    expect((await t.call('pia', 'GET', t.of(shop, '/archive.zip'))).status).toBe(200)
    await sql`update spec_documents set markdown = 'Nothing.' where id = ${r.answers.documentId}`
  })

  test('a page that rests on something closed: the person is asked first', async () => {
    const r = await research()
    const closed = await t.page(`${r.name} Source`)
    await onlyFor(closed.file.id, 'pia')
    await sql`insert into document_restricted_sources (id, org_id, document_id, file_id, closed, added_at) values (${Bun.randomUUIDv7()}, ${t.A}, ${r.ann.documentId}, ${closed.file.id}, true, now())`
    const asked = await t.call('pia', 'GET', t.of(shop, '/archive.zip?knowledge=true'))
    expect([asked.status, asked.body]).toMatchObject([409, { error: { code: 'confirmation_required', details: { reason: 'restricted_sources', way: 'download', sources: { files: 1 } } } }])
    const mark = (asked.body as { error: { details: { sources: { mark: string } } } }).error.details.sources.mark
    expect(Object.keys(await zip('pia', `?knowledge=true&acceptRestricted=${mark}`)).length).toBeGreaterThan(4)
    expect((await t.call('pia', 'GET', t.of(shop, '/archive.zip'))).status).toBe(200)
    expect((await t.call('pia', 'POST', t.of(shop, '/exports'), { repositoryId, includeKnowledge: true })).body).toMatchObject({ error: { code: 'confirmation_required', details: { way: 'pull_request' } } })
    await sql`delete from document_restricted_sources where file_id = ${closed.file.id}`
  })
})

describe('the pull request to a repository', () => {
  test('holds the same files as the zip, a second one only what changed, and an import passes them over', async () => {
    const r = await research()
    await onlyFor((await t.page(`${r.name} Umbra`)).file.id, 'pia')
    // the picture of the page above, twice, in a page beside it: one file for all
    const shows = `![Map](${t.org(`/attachments/${r.picture}`)})`
    await t.page(`${r.name} Maps`, at(r.home), { markdown: `${shows}\n\n${shows}` })
    const first = await exported()
    expect([first.status, first.error]).toEqual(['opened', null])
    const pages = first.files.filter((f) => f.path.startsWith(ROOT))
    expect(pages.filter((f) => f.path.startsWith(`${ROOT}${r.name}/assets/`))).toHaveLength(1)
    const files = await zip()
    expect(pages.map((f) => f.path).toSorted()).toEqual(Object.keys(files).filter((path) => path.startsWith(ROOT)).toSorted())
    for (const { path, blobSha, documentId } of pages) expect([path, blobSha, documentId]).toEqual([path, gitBlobSha(files[path]!), null])
    expect(host.fileAt(first.branch!, `${ROOT}${r.name}/index.md`)).toBe(strFromU8(files[`${ROOT}${r.name}/index.md`]!))
    const [pull] = host.pulls
    expect(pull!.body).toContain(`${ROOT}${r.name}/index.md`)
    expect(pull!.body).toMatch(/(?:\d+ pages of Knowledge are|One page of Knowledge is) not in this export/)
    expect(pull!.body).not.toMatch(/Umbra/)

    // merged, then changed here: the export of before is no change of somebody else
    host.branches.set('main', host.branches.get(first.branch!)!)
    pull!.state = 'closed'
    await sql`update spec_exports set status = 'merged' where project_id = ${shop}`
    await t.write(r.answers.documentId!, 'Now it is no.', t.P.pia)
    const second = await exported()
    expect([second.status, second.error]).toEqual(['opened', null])
    expect(host.fileAt(second.branch!, `${ROOT}${r.name}/Interviews/${r.name} Ann/${r.name} Answers.md`)).toBe('Now it is no.')

    // an import reads specs and documents: Knowledge there is neither a change nor a mistake
    const importEnv: ImportEnv = { db: t.w.t.db, specs: specs(), approvals: approvalsEnv(t.w.deps), host: () => host, maxDocumentBytes: 524_288, now: () => t.w.clock.now, logger: log.logger, objects: t.w.deps.objects }
    const read = await previewImport(importEnv, { orgId: t.A, projectId: shop, actor: by('owner'), body: { repositoryId, ref: 'main' } as never })
    expect(read.files.filter((f) => f.path.startsWith(ROOT) || f.status === 'refused')).toEqual([])
  })

  test('never writes over a page that somebody changed in the repository, unless the person says so', async () => {
    const r = await research()
    const path = `${ROOT}${r.name}/index.md`
    host = new InMemoryGitHostClient('main', { [path]: '# Written there\n' })
    await sql`update spec_exports set status = 'closed' where project_id = ${shop}`
    await expect(exported()).rejects.toMatchObject({ code: 'repository_changed', details: { paths: [path] } })
    const over = await exported({ overwriteRepositoryChanges: true })
    expect(over.status).toBe('opened')
    expect(host.fileAt(over.branch!, path)).toContain(`# ${r.name}`)
  })

  test('without the word for it nothing of Knowledge goes; Knowledge alone is something to export', async () => {
    host = new InMemoryGitHostClient('main', { 'README.md': '# Shop\n' })
    await sql`update spec_exports set status = 'closed' where project_id = ${shop}`
    await expect(exported({ includeKnowledge: false })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_to_export' } })
    const { files } = await exported()
    expect(files.length).toBeGreaterThan(0)
    expect(files.every((f) => f.path.startsWith(ROOT))).toBe(true)
    expect((await sql<{ include_knowledge: boolean }>`select include_knowledge from spec_exports where project_id = ${shop} order by created_at desc limit 1`)[0]).toMatchObject({ include_knowledge: true })
  })
})

describe('the archives of an organisation and of a person', () => {
  let tmp = ''
  beforeAll(() => {
    registerSpecsOrgExportPart()
    registerPrivateAreaExportPart()
    tmp = mkdtempSync(join(tmpdir(), 'knw2-exports-'))
  })
  afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })
  /** What stands below this folder of an archive. */
  const below = (files: Record<string, string>, folder: string) => Object.fromEntries(Object.entries(files).flatMap(([path, text]) => (path.startsWith(folder) ? [[path.slice(folder.length), text]] : [])))
  /** A path as an archive has it, where every system can unpack it: `Our page` is `Our_page`. */
  const safe = (path: string) => path.split('/').map((part) => part && safeSegment(part)).join('/')
  const ofOrg = (who: Who) => archiveOf(t, who, t.org('/exports'), tmp)
  const IN_PROJECT = 'specs/SHOP/repository/nexgile/knowledge/'

  test("an organisation's has the pages of each project and its own as folders, each link to where the page is, and no password", async () => {
    const r = await research()
    const rules = await t.page(`${r.name} Rules`, null, { who: 'admin', placeId: 'org' })
    const returns = await t.page(`${r.name} Returns`, at(rules), { who: 'admin', placeId: 'org', markdown: `[Rules](/o/acme/specs/knowledge/file/${rules.file.id}) and [Ann](${address(r.ann.file.id)})` })
    await sql`update spec_documents set markdown = ${`${await textOf(r.answers.documentId)}\n\napi_key = "sk-live-9f8e7d6c5b4a39281706f5e4d3c2b1a0"\n`} where id = ${r.answers.documentId}` // gitleaks:allow: a test value, not a secret (OPS-05)
    const files = await ofOrg('owner')
    const own = below(files, safe(`${IN_PROJECT}${r.name}/`))
    expect(Object.keys(own).toSorted()).toEqual([`Interviews/${r.name} Ann/${r.name} Answers.md`, `Interviews/${r.name} Ann/index.md`, `${r.name} Index.md`, 'index.md'].map(safe).toSorted())
    expect(own['index.md']).toContain(`[Ann](${safe(`Interviews/${r.name} Ann/index.md`)})`)
    expect(own[safe(`Interviews/${r.name} Ann/index.md`)]).toBe('See [the start](../../index.md).')
    expect(own[safe(`Interviews/${r.name} Ann/${r.name} Answers.md`)]).toStartWith('[Ann](index.md) said **yes**.')
    expect(own[safe(`Interviews/${r.name} Ann/${r.name} Answers.md`)]).not.toContain('9f8e7d6c')
    const ofAll = below(files, safe(`specs/organisation/knowledge/${r.name} Rules/`))
    expect(Object.keys(ofAll).toSorted()).toEqual(['index.md', safe(`${r.name} Returns.md`)].toSorted())
    // a page of a project is another place, so its address stays
    expect(ofAll[safe(`${r.name} Returns.md`)]).toBe(`[Rules](index.md) and [Ann](${address(r.ann.file.id)})`)
    const { counts } = JSON.parse(files['manifest.json']!) as { counts: Record<string, number> }
    expect(counts.knowledgePages).toBe(Object.keys(files).filter((path) => path.includes('/knowledge/') && path.startsWith('specs/')).length)
    expect(returns.file.id).toBeString()
    await sql`update spec_documents set markdown = 'Nothing.' where id = ${r.answers.documentId}`
  })

  test("a page for some people only is in an organisation's for them alone, and so is what is below it; what was deleted together is in none", async () => {
    const r = await research()
    const secret = await t.page(`${r.name} Umbra`, r.interviews, { markdown: 'Umbra words.' })
    await t.page(`${r.name} Below`, at(secret), { markdown: 'Words below.' })
    await onlyFor(secret.file.id, 'pia', 'admin')
    const gone = await t.page(`${r.name} Gone`)
    await t.page(`${r.name} Gone too`, at(gone))
    expect((await t.remove(at(gone))).status).toBe(201)
    const [forOwner, forAdmin] = [await ofOrg('owner'), await ofOrg('admin')]
    const everything = JSON.stringify(below(forOwner, 'specs/'))
    for (const word of ['Umbra', 'Words below', safe(`${r.name} Below`), safe(`${r.name} Gone`), `About ${r.name} Gone`]) expect([word, everything.includes(word)]).toEqual([word, false])
    expect(below(forAdmin, safe(`${IN_PROJECT}${r.name}/Interviews/${r.name} Umbra/`))).toEqual({ 'index.md': 'Umbra words.', [safe(`${r.name} Below.md`)]: 'Words below.' })
    expect(JSON.stringify(below(forAdmin, 'specs/'))).not.toContain(safe(`${r.name} Gone`))
    // the open pages are in both, at the same places
    expect(Object.keys(below(forOwner, safe(`${IN_PROJECT}${r.name}/`))).toSorted()).toEqual(Object.keys(below(forAdmin, safe(`${IN_PROJECT}${r.name}/`))).filter((path) => !path.includes('Umbra')).toSorted())
  })

  test("a person's own has their private pages as they stand in their tree", async () => {
    const area = await t.areaOf(t.P.eddie)
    const mine = (name: string, under: Ref, markdown: string) => t.page(name, under, { who: 'eddie', placeId: area, markdown })
    const plans = await mine('Plans', null, 'All plans.')
    const year = await mine('2027', at(plans), `Part of [plans](/o/acme/specs/SHOP/knowledge/${plans.file.id}).`)
    const folder = await t.folder('Notes: a?', (await t.folderOf(plans.file.id))!, area, 'eddie')
    await mine('May', { folderId: folder }, `After [the year](/o/acme/specs/SHOP/knowledge/${year.file.id}).`)
    const files = await archiveOf(t, 'eddie', '/api/v1/me/export', tmp)
    const [org] = await sql<{ slug: string }>`select slug from organizations where id = ${t.A}`
    const root = `private-area/${org!.slug}/SHOP/`
    expect(below(files, root)).toEqual({ 'Plans/index.md': 'All plans.', 'Plans/2027.md': 'Part of [plans](index.md).', 'Plans/Notes-_a-/May.md': 'After [the year](../2027.md).' })
    const list = JSON.parse(files['private-area.json']!) as Array<{ name: string; folder: string[]; file: string }>
    expect(list.map((f) => [f.name, f.folder, f.file])).toEqual([['Plans', ['Plans'], `${root}Plans/index.md`], ['2027', ['Plans'], `${root}Plans/2027.md`], ['May', ['Plans', 'Notes: a?'], `${root}Plans/Notes-_a-/May.md`]])
    // what the others have in the project is not theirs
    expect(JSON.stringify(files)).not.toContain('Research 1')
  })
})
