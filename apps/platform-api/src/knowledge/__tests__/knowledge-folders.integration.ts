/**
 * KB-2 (#733) against PostgreSQL: folders of a project's knowledge and of the organisation's own, through the routes.
 *
 * - The story: an Editor creates "Interviews" and moves three notes into it; the folder's list, its count, the
 *   project's activity rows (what the open pages follow: `specs.knowledge.folder_created` and three
 *   `specs.knowledge.file_filed`), and audit rows without a name.
 * - Search hits, `search_knowledge`, `read_knowledge_file` and `list_knowledge_folders` give the folder path.
 * - Deleting a folder that holds a file or a folder is refused (409 `folder_not_empty` with the counts); an empty one,
 *   or one whose only file was deleted, goes.
 * - The rules: a name per parent in any case, other scripts and emoji, at most 100 characters and no `/`; five levels;
 *   no cycle; a parent or a folder of another place is 404; a file moved to another project leaves its folder; uploads
 *   and notes go in a folder; a new version keeps its folder; `Idempotency-Key`; 500 folders a place.
 * - Roles: Owner, Admin and Editor change a project's folders; a Viewer reads them (403 on every change); a member
 *   without the project and another organisation get 404; signed out 401. The organisation's folders: every member
 *   reads, Owners and Admins change them.
 * - Two at once: two folders of one name, two deletes, and a file filed while its folder is deleted.
 * - The kill switch `specs.knowledge_folders` off: folder changes and filing answer 403; lists, paths and taking a file
 *   out of its folder keep working.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHash } from 'node:crypto'
import { KnowledgeFolderList, KnowledgeFolderResult } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createDocumentIndexHandler } from '../documents.ts'
import { DOCUMENT_INDEX_JOB, INGEST_JOB } from '../queue.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let projectA = ''
let projectB = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const projectFolders = (projectId = projectA, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/knowledge-folders`
const orgFolders = (orgId = A) => `${org(orgId)}/knowledge-folders`
const folder = (id: string, orgId = A) => `${org(orgId)}/knowledge-folders/${id}`
const projectFiles = (projectId = projectA) => `${org()}/spec-projects/${projectId}/knowledge`
const file = (id: string) => `${org()}/knowledge/${id}`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
let n = 0
const unique = (stem: string) => `${stem}-${++n}-${Date.now().toString(36)}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kfold')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`kfold-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[projectA, projectB] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const a = await createProject(tx, sctx, owner, { name: 'Folders A', key: 'KFA', description: 'KB-2', visibility: 'private' })
      await putMember(tx, sctx, owner, a.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, a.id, P.viewer.userId, 'viewer')
      const b = await createProject(tx, sctx, owner, { name: 'Folders B', key: 'KFB', description: 'KB-2', visibility: 'private' })
      await putMember(tx, sctx, owner, b.id, P.editor.userId, 'editor')
      return [a.id, b.id]
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// changes are 60 a minute for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

const indexNote = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))
const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

/** Indexes a note (KB-3: from its document) as PLT-02's worker would. */
async function index(fileId: string): Promise<void> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind in (${DOCUMENT_INDEX_JOB}, ${INGEST_JOB}) and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at`) as Array<{ id: string; payload: Record<string, unknown> }>
  for (const j of jobs) {
    await indexNote(j.payload, jobCtx())
    await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
  }
}

async function mkFolder(who: Person, name: string, parentId: string | null = null, path = projectFolders()): Promise<string> {
  const res = await w.call(who, 'POST', path, { name, ...(parentId ? { parentId } : {}) })
  expect([res.status, res.body.error ?? null]).toEqual([201, null])
  expect(KnowledgeFolderResult.safeParse(res.body).success).toBe(true)
  return res.body.folder.id as string
}

async function mkNote(who: Person, name: string, markdown = `# ${name}\n\nText.`, extra: Record<string, unknown> = {}, path = `${projectFiles()}/notes`): Promise<string> {
  const res = await w.call(who, 'POST', path, { name, markdown, ...extra })
  expect([res.status, res.body.error ?? null]).toEqual([201, null])
  return res.body.file.id as string
}

const fileTo = (who: Person, fileId: string, folderId: string | null, extra: Record<string, unknown> = {}) => w.call(who, 'PATCH', file(fileId), { folderId, ...extra })

async function folders(who: Person, path = projectFolders()): Promise<Array<{ id: string; name: string; parentId: string | null; fileCount: number; folderCount: number }>> {
  const res = await w.call(who, 'GET', path)
  expect(res.status).toBe(200)
  expect(KnowledgeFolderList.safeParse(res.body).success).toBe(true)
  return res.body.folders
}

const listed = async (who: Person, folderId: string, projectId = projectA): Promise<string[]> => {
  const res = await w.call(who, 'GET', `${projectFiles(projectId)}?limit=100&folderId=${folderId}`)
  expect(res.status).toBe(200)
  return (res.body.items as Array<{ name: string }>).map((f) => f.name).sort()
}

const folderOf = async (fileId: string) => ((await w.t.admin`select folder_id as f from knowledge_files where id = ${fileId}`) as Array<{ f: string | null }>)[0]?.f

async function mcp(who: Person): Promise<Client> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'kb-2-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  return client
}

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

describe('the story', () => {
  test('an Editor creates Interviews and moves three files into it; the project follows it in its activity; no name is recorded', async () => {
    const tag = unique('story')
    const interviews = await mkFolder(P.editor, `Interviews ${tag}`)
    const notes = [await mkNote(P.editor, `ann-${tag}.md`), await mkNote(P.editor, `bo-${tag}.md`), await mkNote(P.editor, `cy-${tag}.md`)]
    const stay = await mkNote(P.editor, `stays-${tag}.md`)
    for (const id of notes) {
      const res = await fileTo(P.editor, id, interviews)
      expect([res.status, res.body.file.folderId]).toEqual([200, interviews])
    }
    // filing again into the same folder changes nothing and records nothing
    expect((await fileTo(P.editor, notes[0]!, interviews)).status).toBe(200)

    expect(await listed(P.viewer, interviews)).toEqual([`ann-${tag}.md`, `bo-${tag}.md`, `cy-${tag}.md`])
    expect(await listed(P.viewer, 'none')).toContain(`stays-${tag}.md`)
    expect(await listed(P.viewer, 'none')).not.toContain(`ann-${tag}.md`)
    const mine = (await folders(P.viewer)).find((f) => f.id === interviews)
    expect(mine).toMatchObject({ name: `Interviews ${tag}`, parentId: null, fileCount: 3, folderCount: 0 })
    expect(await folderOf(stay)).toBeNull()

    // what the project's open pages follow (SPC-02's stream reads these rows): the folder and the three moves
    const rows = (await w.t.admin`
      select verb, object_type as "objectType", actor_user_id as actor, data from spec_activity
      where project_id = ${projectA} and (object_id = ${interviews} or object_id = any(${`{${notes.join(',')}}`}::text[])) and verb in ('specs.knowledge.folder_created', 'specs.knowledge.file_filed')
      order by id`) as Array<{ verb: string; objectType: string; actor: string; data: Record<string, unknown> }>
    expect(rows.map((r) => [r.verb, r.objectType, r.actor])).toEqual([
      ['specs.knowledge.folder_created', 'knowledge_folder', P.editor.userId],
      ['specs.knowledge.file_filed', 'knowledge_file', P.editor.userId],
      ['specs.knowledge.file_filed', 'knowledge_file', P.editor.userId],
      ['specs.knowledge.file_filed', 'knowledge_file', P.editor.userId],
    ])
    expect(rows[1]!.data).toEqual({ project_id: projectA, from_folder_id: null, to_folder_id: interviews })
    const audit = (await w.t.admin`select action, details from audit_events where org_id = ${A} and (target_id = ${interviews} or target_id = any(${`{${notes.join(',')}}`}::text[])) and action in ('specs.knowledge.folder_created', 'specs.knowledge.file_filed')`) as Array<{ action: string; details: unknown }>
    expect(audit.map((a) => a.action).sort()).toEqual(['specs.knowledge.file_filed', 'specs.knowledge.file_filed', 'specs.knowledge.file_filed', 'specs.knowledge.folder_created'])
    expect(JSON.stringify(audit)).not.toContain(tag)
  })

  test('search hits, search_knowledge, read_knowledge_file and list_knowledge_folders give the folder path', async () => {
    const tag = unique('path')
    const word = `vermilion${n}zebu`
    const top = await mkFolder(P.editor, `Interviews ${tag}`)
    const year = await mkFolder(P.editor, '2025 🎤', top)
    const id = await mkNote(P.editor, `pains-${tag}.md`, `# Pains\n\n## Exports\n\nThe ${word} export is slow.`, { folderId: year })
    await index(id)
    const res = await w.call(P.viewer, 'GET', `${projectFiles()}/search?q=${word}`)
    expect(res.status).toBe(200)
    expect(res.body.hits[0]).toMatchObject({ fileId: id, folderPath: [`Interviews ${tag}`, '2025 🎤'] })
    // an organisation file in no folder has an empty path
    const orgNote = await mkNote(P.admin, `org-${tag}.md`, `# Org\n\nThe ${word} glossary.`, {}, `${org()}/knowledge/notes`)
    await index(orgNote)
    const both = (await w.call(P.viewer, 'GET', `${projectFiles()}/search?q=${word}`)).body.hits as Array<{ fileId: string; folderPath: string[] }>
    expect(both.find((h) => h.fileId === orgNote)?.folderPath).toEqual([])

    const client = await mcp(P.viewer)
    try {
      const found = (await client.callTool({ name: 'search_knowledge', arguments: { project: 'KFA', query: word } })) as ToolResult
      expect(found.isError).toBeUndefined()
      expect(found.structuredContent.hits.find((h: { fileId: string }) => h.fileId === id).folderPath).toEqual([`Interviews ${tag}`, '2025 🎤'])
      expect(found.content[0]!.text).toContain(`**pains-${tag}.md** (in Interviews ${tag} / 2025 🎤)`)
      const read = (await client.callTool({ name: 'read_knowledge_file', arguments: { fileId: id } })) as ToolResult
      expect(read.isError).toBeUndefined()
      expect(read.structuredContent.folderPath).toEqual([`Interviews ${tag}`, '2025 🎤'])
      // SRC-16: how much it counts; KB-4: then a note of the editor says which document it is, then where it is
      expect(read.content[0]!.text).toStartWith(`[trust: working]\n\n_This note is the document ${read.structuredContent.documentId}: `)
      expect(read.content[0]!.text).toContain(`._\n\n_pains-${tag}.md is in the folder Interviews ${tag} / 2025 🎤._\n\n# Pains`)
      const list = (await client.callTool({ name: 'list_knowledge_folders', arguments: { project: 'KFA' } })) as ToolResult
      expect(list.isError).toBeUndefined()
      const listedFolder = list.structuredContent.folders.find((f: { id: string }) => f.id === year)
      expect(listedFolder).toEqual({ id: year, name: '2025 🎤', parentId: top, path: [`Interviews ${tag}`, '2025 🎤'], fileCount: 1, folderCount: 0 })
      expect(list.structuredContent.files).toContainEqual({ id, name: `pains-${tag}.md`, folderId: year })
      expect(list.content[0]!.text).toContain(`(folder ${year}; 1 file, 0 folders)`)
      // a project the person has no role in is not found
      const hidden = (await client.callTool({ name: 'list_knowledge_folders', arguments: { project: 'KFB' } })) as ToolResult
      expect([hidden.isError, hidden.structuredContent.code]).toEqual([true, 'not_found'])
    } finally {
      await client.close()
    }
    // another organisation's owner finds nothing of A
    const outsider = await mcp(P.outsider)
    try {
      const other = (await outsider.callTool({ name: 'read_knowledge_file', arguments: { fileId: id } })) as ToolResult
      expect([other.isError, other.structuredContent.code]).toEqual([true, 'not_found'])
    } finally {
      await outsider.close()
    }
  })
})

describe('deleting', () => {
  test('a folder that holds a file or a folder is refused with the counts; an empty one goes, once', async () => {
    const tag = unique('del')
    const full = await mkFolder(P.editor, `Full ${tag}`)
    const inner = await mkFolder(P.editor, 'Inner', full)
    const note = await mkNote(P.editor, `in-${tag}.md`, '# In', { folderId: full })
    const refused = await w.call(P.editor, 'DELETE', folder(full))
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'folder_not_empty', { files: 1, folders: 1 }])
    // out with the file: still a folder in it
    expect((await fileTo(P.editor, note, null)).status).toBe(200)
    expect((await w.call(P.editor, 'DELETE', folder(full))).body.error.details).toEqual({ files: 0, folders: 1 })
    expect((await w.call(P.editor, 'DELETE', folder(inner))).status).toBe(204)
    expect((await w.call(P.editor, 'DELETE', folder(full))).status).toBe(204)
    expect((await w.call(P.editor, 'DELETE', folder(full))).status).toBe(404)
    expect((await folders(P.viewer)).some((f) => f.id === full)).toBe(false)
    // a folder whose only file was deleted is empty
    const was = await mkFolder(P.editor, `Was ${tag}`)
    const gone = await mkNote(P.editor, `gone-${tag}.md`, '# Gone', { folderId: was })
    expect((await w.call(P.editor, 'DELETE', file(gone))).status).toBe(204)
    expect(await folderOf(gone)).toBeNull()
    expect((await w.call(P.editor, 'DELETE', folder(was))).status).toBe(204)
    const activity = (await w.t.admin`select verb from spec_activity where object_id = ${full} order by id`) as Array<{ verb: string }>
    expect(activity.map((a) => a.verb)).toEqual(['specs.knowledge.folder_created', 'specs.knowledge.folder_deleted'])
  })
})

describe('the rules', () => {
  test('names: one per parent in any case; other scripts and emoji; at most 100 characters and no slash', async () => {
    const tag = unique('names')
    const a = await mkFolder(P.editor, `Research ${tag}`)
    const taken = await w.call(P.editor, 'POST', projectFolders(), { name: `RESEARCH ${tag}` })
    expect([taken.status, taken.body.error.code, taken.body.error.details]).toEqual([409, 'name_taken', { field: 'name' }])
    // the same name under another parent, or in another project, is another folder
    await mkFolder(P.editor, `Research ${tag}`, a)
    await mkFolder(P.editor, `Research ${tag}`, null, projectFolders(projectB))
    await mkFolder(P.editor, `インタビュー ${tag} 🎤`)
    await mkFolder(P.editor, `${'x'.repeat(100 - tag.length)}${tag}`)
    for (const name of ['', '   ', 'a/b', 'a\\b', ' padded', 'x'.repeat(101), 'tab\there']) {
      const res = await w.call(P.editor, 'POST', projectFolders(), { name })
      expect({ name, status: res.status, code: res.body.error.code }).toEqual({ name, status: 400, code: 'validation_failed' })
    }
    for (const body of [{}, { name: 'ok', extra: 1 }, { name: 'ok', parentId: 'not-a-uuid' }]) expect((await w.call(P.editor, 'POST', projectFolders(), body)).status).toBe(400)
    // a rename to another folder's name is refused; a change of case of its own name is not
    const b = await mkFolder(P.editor, `Other ${tag}`)
    expect((await w.call(P.editor, 'PATCH', folder(b), { name: `research ${tag}` })).body.error.code).toBe('name_taken')
    const recased = await w.call(P.editor, 'PATCH', folder(b), { name: `OTHER ${tag}` })
    expect([recased.status, recased.body.folder.name]).toEqual([200, `OTHER ${tag}`])
    expect((await w.call(P.editor, 'PATCH', folder(b), {})).status).toBe(400)
  })

  test('five levels; a folder never goes into itself or one of its folders; a parent of another place is 404', async () => {
    const tag = unique('tree')
    const l1 = await mkFolder(P.editor, `L1 ${tag}`)
    const l2 = await mkFolder(P.editor, 'L2', l1)
    const l3 = await mkFolder(P.editor, 'L3', l2)
    const l4 = await mkFolder(P.editor, 'L4', l3)
    const l5 = await mkFolder(P.editor, 'L5', l4)
    const six = await w.call(P.editor, 'POST', projectFolders(), { name: 'L6', parentId: l5 })
    expect([six.status, six.body.error.code, six.body.error.details]).toEqual([409, 'tree_invalid', { reason: 'too_deep', max: 5 }])
    for (const parentId of [l1, l3, l5]) {
      const res = await w.call(P.editor, 'PATCH', folder(l1), { parentId })
      expect({ parentId, code: res.body.error.code, reason: res.body.error.details.reason }).toEqual({ parentId, code: 'tree_invalid', reason: 'cycle' })
    }
    // a folder two levels high under the fourth level would reach the sixth
    const pair = await mkFolder(P.editor, `Pair ${tag}`)
    await mkFolder(P.editor, 'Child', pair)
    expect((await w.call(P.editor, 'PATCH', folder(pair), { parentId: l4 })).body.error.details.reason).toBe('too_deep')
    const moved = await w.call(P.editor, 'PATCH', folder(pair), { parentId: l3 })
    expect([moved.status, moved.body.folder.parentId]).toEqual([200, l3])
    const back = await w.call(P.editor, 'PATCH', folder(pair), { parentId: null })
    expect([back.status, back.body.folder.parentId]).toEqual([200, null])
    const activity = (await w.t.admin`select verb, data from spec_activity where object_id = ${pair} and verb = 'specs.knowledge.folder_moved' order by id`) as Array<{ data: Record<string, unknown> }>
    expect(activity.map((a) => a.data)).toEqual([
      { project_id: projectA, from_parent_id: null, to_parent_id: l3 },
      { project_id: projectA, from_parent_id: l3, to_parent_id: null },
    ])
    // the parent must be a folder of the same place
    const elsewhere = await mkFolder(P.editor, `Elsewhere ${tag}`, null, projectFolders(projectB))
    expect((await w.call(P.editor, 'POST', projectFolders(), { name: 'x', parentId: elsewhere })).status).toBe(404)
    expect((await w.call(P.editor, 'PATCH', folder(pair), { parentId: elsewhere })).status).toBe(404)
    expect((await w.call(P.editor, 'POST', projectFolders(), { name: 'x', parentId: Bun.randomUUIDv7() })).status).toBe(404)
  })

  test('filing: a folder of another place is 404; a file moved to another project leaves its folder or goes in one there', async () => {
    const tag = unique('file')
    const here = await mkFolder(P.editor, `Here ${tag}`)
    const there = await mkFolder(P.editor, `There ${tag}`, null, projectFolders(projectB))
    const upload = await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: `up-${tag}.md`, contentType: 'text/markdown', sizeBytes: 5, sha256: sha('hello') }], folderId: here })
    expect([upload.status, upload.body.files[0].folderId]).toEqual([201, here])
    const id = upload.body.files[0].id as string
    // a new version keeps its file's folder, even when it names another
    const other = await mkFolder(P.editor, `Other ${tag}`)
    const again = await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: `up-${tag}.md`, contentType: 'text/markdown', sizeBytes: 5, sha256: sha('hello') }], folderId: other })
    expect([again.status, again.body.files[0].id, again.body.files[0].currentVersion, again.body.files[0].folderId]).toEqual([201, id, 2, here])
    expect((await fileTo(P.editor, id, there)).status).toBe(404)
    expect((await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: `x-${tag}.md`, contentType: 'text/markdown', sizeBytes: 5, sha256: sha('hello') }], folderId: there })).status).toBe(404)
    expect((await w.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: `x-${tag}.md`, markdown: '# x', folderId: there })).status).toBe(404)
    expect(await folderOf(id)).toBe(here)
    // to project B: out of its folder, or into one of B's
    const moved = await w.call(P.editor, 'PATCH', file(id), { projectId: projectB })
    expect([moved.status, moved.body.file.projectId, moved.body.file.folderId]).toEqual([200, projectB, null])
    const into = await w.call(P.editor, 'PATCH', file(id), { projectId: projectA, folderId: here })
    expect([into.status, into.body.file.projectId, into.body.file.folderId]).toEqual([200, projectA, here])
    const both = await w.call(P.editor, 'PATCH', file(id), { projectId: projectB, folderId: there })
    expect([both.status, both.body.file.folderId]).toEqual([200, there])
  })

  test('Idempotency-Key: the same create sent twice makes one folder', async () => {
    const name = unique('Once')
    const key = Bun.randomUUIDv7()
    const first = await w.call(P.editor, 'POST', projectFolders(), { name }, { 'Idempotency-Key': key })
    const second = await w.call(P.editor, 'POST', projectFolders(), { name }, { 'Idempotency-Key': key })
    expect([first.status, second.status, second.body.folder.id]).toEqual([201, 201, first.body.folder.id])
    expect((await folders(P.editor)).filter((f) => f.name === name)).toHaveLength(1)
  })

  test('500 folders a place: the next is 422 limit_reached', async () => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const place = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, owner, { name: 'Many folders', key: 'KFM', description: 'KB-2', visibility: 'private' }), { userId: P.owner.userId })
    await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name) select gen_random_uuid(), ${A}, ${place.id}, 'f' || g from generate_series(1, 499) g`
    await mkFolder(P.owner, 'The 500th', null, projectFolders(place.id))
    const over = await w.call(P.owner, 'POST', projectFolders(place.id), { name: 'One too many' })
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'knowledge_folders', max: 500 }])
    expect((await folders(P.owner, projectFolders(place.id))).length).toBe(500)
  })
})

describe('roles', () => {
  test("a project's folders: Owner, Admin and Editor change them; a Viewer reads; no role, another organisation and signed out see nothing", async () => {
    const tag = unique('roles')
    for (const who of [P.owner, P.admin, P.editor]) await mkFolder(who, `${who.email} ${tag}`.slice(0, 100))
    const f = await mkFolder(P.editor, `Target ${tag}`)
    const note = await mkNote(P.editor, `role-${tag}.md`)
    expect((await folders(P.viewer)).some((x) => x.id === f)).toBe(true)
    const viewer = [
      await w.call(P.viewer, 'POST', projectFolders(), { name: 'v' }),
      await w.call(P.viewer, 'PATCH', folder(f), { name: 'v' }),
      await w.call(P.viewer, 'DELETE', folder(f)),
      await fileTo(P.viewer, note, f),
    ]
    expect(viewer.map((r) => r.status)).toEqual([403, 403, 403, 403])
    for (const who of [P.member, P.outsider]) {
      const seen = [
        await w.call(who, 'GET', projectFolders()),
        await w.call(who, 'POST', projectFolders(), { name: 'x' }),
        await w.call(who, 'PATCH', folder(f), { name: 'x' }),
        await w.call(who, 'DELETE', folder(f)),
      ]
      expect({ who: who.email, statuses: seen.map((r) => r.status) }).toEqual({ who: who.email, statuses: [404, 404, 404, 404] })
    }
    // A's folder under B's organisation: 404 too
    expect((await w.call(P.outsider, 'PATCH', folder(f, B), { name: 'x' })).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', projectFolders(projectA, B))).status).toBe(404)
    // signed out
    expect((await w.call(null, 'GET', projectFolders())).status).toBe(401)
    expect((await w.call(null, 'POST', projectFolders(), { name: 'x' })).status).toBe(401)
    expect((await folders(P.editor)).find((x) => x.id === f)?.name).toBe(`Target ${tag}`)
  })

  test("the organisation's folders: every member reads them, Owners and Admins change them, an Editor may not", async () => {
    const tag = unique('orgf')
    const made = await mkFolder(P.admin, `Policies ${tag}`, null, orgFolders())
    const note = await mkNote(P.owner, `policy-${tag}.md`, '# Policy', { folderId: made }, `${org()}/knowledge/notes`)
    for (const who of [P.owner, P.admin, P.editor, P.viewer, P.member]) expect((await folders(who, orgFolders())).find((x) => x.id === made)).toMatchObject({ projectId: null, fileCount: 1 })
    expect((await w.call(P.editor, 'POST', orgFolders(), { name: 'e' })).status).toBe(403)
    expect((await w.call(P.editor, 'PATCH', folder(made), { name: 'e' })).status).toBe(403)
    expect((await w.call(P.editor, 'DELETE', folder(made))).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', orgFolders())).status).toBe(404)
    expect((await w.call(P.owner, 'PATCH', folder(made), { name: `Policies 2 ${tag}` })).status).toBe(200)
    // a project file cannot go in an organisation folder, nor an organisation file in a project's
    const projectNote = await mkNote(P.editor, `pn-${tag}.md`)
    expect((await fileTo(P.editor, projectNote, made)).status).toBe(404)
    const pf = await mkFolder(P.editor, `PF ${tag}`)
    expect((await fileTo(P.owner, note, pf)).status).toBe(404)
    // an organisation folder's changes are audited (ids only) and are no project's activity
    const audit = (await w.t.admin`select action, details from audit_events where target_id = ${made} and action like 'specs.knowledge.%' order by id`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(audit.map((a) => a.action)).toEqual(['specs.knowledge.folder_created', 'specs.knowledge.folder_renamed'])
    expect(audit[0]!.details).toEqual({ project_id: null, parent_id: null })
    expect(((await w.t.admin`select count(*)::int as n from spec_activity where object_id = ${made}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })
})

describe('two at once', () => {
  test('two folders of one name: one is made; two deletes: one goes; filing while the folder is deleted never leaves a file in a deleted folder', async () => {
    const name = unique('Twin')
    const made = await Promise.all([w.call(P.editor, 'POST', projectFolders(), { name }), w.call(P.owner, 'POST', projectFolders(), { name })])
    expect(made.map((r) => r.status).sort()).toEqual([201, 409])
    const id = made.find((r) => r.status === 201)!.body.folder.id as string
    const deletes = await Promise.all([w.call(P.editor, 'DELETE', folder(id)), w.call(P.owner, 'DELETE', folder(id))])
    expect(deletes.map((r) => r.status).sort()).toEqual([204, 404])

    for (let i = 0; i < 3; i++) {
      const f = await mkFolder(P.editor, unique('Race'))
      const note = await mkNote(P.editor, `${unique('race')}.md`)
      const [filed, deleted] = await Promise.all([fileTo(P.editor, note, f), w.call(P.owner, 'DELETE', folder(f))])
      const exists = ((await w.t.admin`select count(*)::int as n from knowledge_folders where id = ${f}`) as Array<{ n: number }>)[0]!.n === 1
      if (exists) expect([filed.status, deleted.status, deleted.body.error?.code, await folderOf(note)]).toEqual([200, 409, 'folder_not_empty', f])
      else expect([filed.status, deleted.status, await folderOf(note)]).toEqual([404, 204, null])
    }
  })
})

describe('the kill switch', () => {
  test('specs.knowledge_folders off: folder changes and filing answer 403; lists, paths and taking a file out keep working', async () => {
    const tag = unique('switch')
    const f = await mkFolder(P.editor, `Kept ${tag}`)
    const note = await mkNote(P.editor, `kept-${tag}.md`, '# Kept', { folderId: f })
    const loose = await mkNote(P.editor, `loose-${tag}.md`)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_folders', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    try {
      const off = w.app({ deps: { flags } })
      const refused = [
        await off.call(P.editor, 'POST', projectFolders(), { name: 'x' }),
        await off.call(P.admin, 'POST', orgFolders(), { name: 'x' }),
        await off.call(P.editor, 'PATCH', folder(f), { name: 'x' }),
        await off.call(P.editor, 'DELETE', folder(f)),
        await off.call(P.editor, 'PATCH', file(loose), { folderId: f }),
        await off.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: `blocked-${tag}.md`, markdown: '# x', folderId: f }),
        await off.call(P.editor, 'POST', projectFiles(), { files: [{ name: `blocked-${tag}.md`, contentType: 'text/markdown', sizeBytes: 5, sha256: sha('hello') }], folderId: f }),
      ]
      expect(refused.map((r) => [r.status, r.body.error?.code, r.body.error?.details?.flag])).toEqual(Array.from({ length: 7 }, () => [403, 'feature_disabled', 'specs.knowledge_folders']))
      const list = await off.call(P.viewer, 'GET', projectFolders())
      expect([list.status, list.body.folders.find((x: { id: string }) => x.id === f)?.fileCount]).toEqual([200, 1])
      expect((await off.call(P.viewer, 'GET', `${projectFiles()}?folderId=${f}`)).body.items.map((x: { id: string }) => x.id)).toEqual([note])
      const out = await off.call(P.editor, 'PATCH', file(note), { folderId: null })
      expect([out.status, out.body.file.folderId]).toEqual([200, null])
      // a note without a folder is still written
      expect((await off.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: `free-${tag}.md`, markdown: '# Free' })).status).toBe(201)
    } finally {
      await flags.stop()
    }
  })
})

// ── names from a Mac ─────────────────────────────────────────────────────────

describe('a name whose letters a Mac wrote apart ("U" and two dots)', () => {
  const upload = async (name: string, text: string) => {
    const res = await w.call(P.editor, 'POST', projectFiles(), { files: [{ name, contentType: 'text/markdown', sizeBytes: text.length, sha256: sha(text) }] })
    expect([res.status, res.body.error ?? null]).toEqual([201, null])
    return { id: res.body.files[0].id as string, name: res.body.files[0].name as string, version: res.body.uploads[0].version as number }
  }
  const found = async (query: string) => ((await w.call(P.viewer, 'GET', `${projectFiles()}?query=${encodeURIComponent(query)}`)).body.items as Array<{ id: string }>).map((f) => f.id)

  test('is the same name: it is found, gets its next version from another computer, and is taken for a second folder', async () => {
    const name = `Übersicht-${unique('mac')}.md`
    const apart = name.normalize('NFD')
    expect(apart).not.toBe(name)
    const first = await upload(apart, 'Von einem Mac.')
    expect(first).toMatchObject({ name, version: 1 })
    expect(await found(name.slice(0, -3))).toEqual([first.id])
    expect(await found(apart.slice(0, -3))).toEqual([first.id])
    expect(await upload(name, 'Von einem PC.')).toMatchObject({ id: first.id, version: 2 })

    const folderName = `Verträge ${unique('mac')}`
    await mkFolder(P.editor, folderName.normalize('NFD'))
    expect((await folders(P.viewer)).map((f) => f.name)).toContain(folderName)
    expect((await w.call(P.editor, 'POST', projectFolders(), { name: folderName })).body.error?.code).toBe('name_taken')
  })

  test('that is here from before is found and gets its next version, too', async () => {
    const name = `Größen-${unique('mac')}.md`
    const { id } = await upload(name, 'Alt.')
    await w.t.admin`update knowledge_files set name = ${name.normalize('NFD')} where id = ${id}`
    expect(await found(name.slice(0, -3))).toEqual([id])
    expect(await upload(name, 'Neu.')).toMatchObject({ id, version: 2 })
  })
})
