/**
 * SRC-1 (#890) against PostgreSQL: documents a script pushes with an API token, through the routes, with PLT-17's
 * objects service on the in-memory store and the ingest job run in the test.
 *
 * - The story: a personal token with `knowledge:write` makes a source and pushes 50 files with their ids and addresses;
 *   a second run sends nothing, writes nothing and records nothing.
 * - The original's id names the file: a renamed and moved original keeps its file, versions and links; changed bytes add
 *   one version, and search finds the new text; the same bytes change the source's fields only; an upload that never
 *   came is asked for again without a second version; two pushes of one new id at once make one file.
 * - Names: two originals of one name, and who gets the plain one; names of 255 characters. Folders by path: made once,
 *   in any case, past five levels, over 500 (nothing is kept of the refused push).
 * - The full run: withdrawn and back again, unknown ids, no file deleted, nothing recorded when nothing changed.
 * - By hand: a rename, a move and an upload under the file's name answer 409 `file_has_source`; filing, an image's
 *   description, delete and download work. Deleting a source keeps its files.
 * - Rights: each role and scope on every route a script uses; a personal token has its owner's rights, a service token
 *   its own role's (never its creator's); another organisation 404; preview, document and links take no token.
 * - Input: what is refused with 400 and on which field. Limits: 600 files an hour a source, 50 sources, a full project.
 * - The kill switch `specs.knowledge_sources` off: 403 on source changes and pushes; reads, uploads by hand and deletes work.
 * - Audit rows and activity events name the token and hold no name, id or address of an original.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { KnowledgeFileDetail, KnowledgeSearchResult, KnowledgeSeenResult, KnowledgeSourceList, KnowledgeSourceResult, KnowledgeUploadResult, type KnowledgeUploadedFile } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { insertToken, type ServiceRole } from '../../modules/api-tokens/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createAgentKnowledgeSearch } from '../agent-context.ts'
import { processExtractor } from '../extractor.ts'
import { createIngestHandler } from '../ingest.ts'
import { INGEST_JOB } from '../queue.ts'
import { createPgKnowledgeRetriever } from '../retrieve.ts'
import { SOURCE_FILES_PER_HOUR } from '../sources.ts'
import { knowledgeFileText } from '../text.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
/** A private project (Editor and Viewer have a role on it), and one the whole organisation sees. */
let projectA = ''
let openProject = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>
/** The Editor's token with `knowledge:read` and `knowledge:write`: the script of most tests. */
let script = ''

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const projectFiles = (projectId = projectA, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/knowledge`
const projectSources = (projectId = projectA, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/knowledge-sources`
const orgSources = (orgId = A) => `${org(orgId)}/knowledge-sources`
const source = (id: string, orgId = A) => `${org(orgId)}/knowledge-sources/${id}`
const file = (id: string, orgId = A) => `${org(orgId)}/knowledge/${id}`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
let n = 0
const unique = (stem: string) => `${stem}-${++n}-${Date.now().toString(36)}`

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
type Answer = Awaited<ReturnType<OrgsWorld['call']>>
/** A request of a script: a bearer token, no cookie. */
const by = (token: string, method: Method, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> => w.call(null, method, path, body, { authorization: `Bearer ${token}`, ...headers })

async function mint(who: Person, scopes: string[], opts: { service?: ServiceRole; orgId?: string } = {}): Promise<{ token: string; id: string }> {
  const at = new Date(w.clock.now)
  const { row, token } = await w.t.db.withOrg(opts.orgId ?? A, (tx) =>
    insertToken(tx, {
      kind: opts.service ? 'service' : 'personal',
      userId: opts.service ? null : who.userId,
      name: unique('src-1'),
      scopes,
      serviceRole: opts.service ?? null,
      createdBy: who.userId,
      createdAt: at,
      expiresAt: new Date(at.getTime() + 300 * 86_400_000),
    }),
  )
  return { token, id: row.id }
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ksrc')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`ksrc-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[projectA, openProject] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const a = await createProject(tx, sctx, owner, { name: 'Sources A', key: 'KSA', description: 'SRC-1', visibility: 'private' })
      await putMember(tx, sctx, owner, a.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, a.id, P.viewer.userId, 'viewer')
      const b = await createProject(tx, sctx, owner, { name: 'Sources open', key: 'KSO', description: 'SRC-1', visibility: 'organisation' })
      return [a.id, b.id]
    },
    { userId: P.owner.userId },
  )
  script = (await mint(P.editor, ['knowledge:read', 'knowledge:write'])).token
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Changes are 60 a minute and sent files 600 an hour: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

/** An original as a script sees it: its id, name, text and what it says about itself. */
interface Original {
  id: string
  name: string
  text: string
  url?: string | null
  version?: string | null
  modifiedAt?: string | null
  folderPath?: string[]
  contentType?: string
  description?: string
}

const pushed = (sourceId: string, o: Original) => ({
  name: o.name,
  contentType: o.contentType ?? 'text/markdown',
  sizeBytes: Buffer.byteLength(o.text),
  sha256: sha(o.text),
  ...(o.description === undefined ? {} : { description: o.description }),
  ...(o.folderPath === undefined ? {} : { folderPath: o.folderPath }),
  source: { sourceId, externalId: o.id, ...(o.url === undefined ? {} : { url: o.url }), ...(o.version === undefined ? {} : { version: o.version }), ...(o.modifiedAt === undefined ? {} : { modifiedAt: o.modifiedAt }) },
})

async function mkSource(name = unique('Handbook'), token = script, path = projectSources()): Promise<string> {
  const res = await by(token, 'POST', path, { name })
  expect([res.status, res.body.error ?? null]).toEqual([201, null])
  expect(KnowledgeSourceResult.safeParse(res.body).success).toBe(true)
  return res.body.source.id as string
}

const push = (sourceId: string, originals: Original[], extra: Record<string, unknown> = {}, token = script, path = projectFiles()) => by(token, 'POST', path, { files: originals.map((o) => pushed(sourceId, o)), ...extra })

/** One night of the script: push, send the bytes that are asked for, complete each version. The answered files and how many were sent. */
async function run(sourceId: string, originals: Original[], opts: { token?: string; path?: string } = {}): Promise<{ files: KnowledgeUploadedFile[]; sent: number }> {
  const files: KnowledgeUploadedFile[] = []
  let sent = 0
  for (let at = 0; at < originals.length; at += 20) {
    const batch = originals.slice(at, at + 20)
    const res = await push(sourceId, batch, {}, opts.token, opts.path)
    expect([res.status, res.body.error ?? null]).toEqual([201, null])
    const answer = KnowledgeUploadResult.parse(res.body)
    files.push(...answer.files)
    for (const u of answer.uploads) {
      const text = batch[answer.files.findIndex((f) => f.id === u.fileId)]!.text
      const put = await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(Buffer.byteLength(text)) }, body: text })
      expect(put.status).toBe(200)
      const done = await by(opts.token ?? script, 'POST', `${file(u.fileId)}/versions/${u.version}/complete`)
      expect([done.status, done.body.object?.state]).toEqual([200, 'verifying'])
      await w.deps.objects.verify(A, u.objectId)
      sent++
    }
  }
  return { files, sent }
}

const one = async (sourceId: string, o: Original) => (await run(sourceId, [o])).files[0]!

const ingest = createIngestHandler(() => ({
  objects: w.deps.objects,
  extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }),
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 },
  enabled: () => true,
  auditSink: w.deps.auditSink,
}))

/** Runs the queued ingest jobs of a file as PLT-02's worker would. */
async function convert(fileId: string): Promise<void> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at`) as Array<{ id: string; payload: Record<string, unknown> }>
  for (const j of jobs) {
    await ingest(j.payload, { orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })
    await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
  }
}

/** One pushed file, read by the ingest job: from then on its bytes can be downloaded (DSI-6). */
async function converted(sourceId: string, o: Original): Promise<KnowledgeUploadedFile> {
  const f = await one(sourceId, o)
  await convert(f.id)
  return f
}

const detail = async (fileId: string) => {
  const res = await by(script, 'GET', file(fileId))
  expect(res.status).toBe(200)
  return KnowledgeFileDetail.parse(res.body)
}

const seen = async (sourceId: string, externalIds: string[]) => {
  const res = await by(script, 'POST', `${source(sourceId)}/seen`, { externalIds })
  expect([res.status, res.body.error ?? null]).toEqual([200, null])
  return KnowledgeSeenResult.parse(res.body)
}

/** Everything a push may write, as one value: two equal ones say that nothing was written in between. */
async function everything(): Promise<string> {
  const rows = await w.t.admin`
    select (select md5(coalesce(string_agg(f::text, ',' order by f.id), '')) from knowledge_files f where org_id = ${A}) as files,
      (select md5(coalesce(string_agg(v::text, ',' order by v.file_id, v.version), '')) from knowledge_versions v where org_id = ${A}) as versions,
      (select md5(coalesce(string_agg(d::text, ',' order by d.id), '')) from knowledge_folders d where org_id = ${A}) as folders,
      (select md5(coalesce(string_agg(s::text, ',' order by s.id), '')) from knowledge_sources s where org_id = ${A}) as sources,
      (select count(*)::int from objects where org_id = ${A}) as objects,
      (select count(*)::int from audit_events where org_id = ${A}) as audit,
      (select count(*)::int from spec_activity where org_id = ${A}) as activity,
      (select count(*)::int from jobs where org_id = ${A}) as jobs`
  return JSON.stringify(rows[0])
}

const code = (r: Answer) => [r.status, r.body?.error?.code, (r.body?.error?.details as { reason?: string } | undefined)?.reason]
const paths = (r: Answer) => ((r.body?.error?.details ?? []) as Array<{ path: string }>).map((d) => d.path)

describe('the story', () => {
  test('a script pushes 50 files with their ids and addresses; the second run sends no byte and writes nothing', async () => {
    const id = await mkSource('Company handbook')
    const originals = Array.from({ length: 50 }, (_, i) => ({
      id: `doc/${i}`,
      name: `handbook-${i}.md`,
      text: `# Chapter ${i}\n\nText of chapter ${i}.`,
      url: `https://docs.example.test/handbook/${i}`,
      version: `v${i}`,
      modifiedAt: '2026-12-01T08:30:00.000Z',
      folderPath: ['Handbook', i % 2 ? 'Odd' : 'Even'],
    }))
    const first = await run(id, originals)
    expect([first.sent, first.files.length, first.files.filter((f) => f.unchanged).length]).toEqual([50, 50, 0])
    // what the page shows of each: the source, the address, the version and when it was changed there
    const page = await w.call(P.viewer, 'GET', `${projectFiles()}?limit=100&query=handbook-`)
    expect(page.body.items).toHaveLength(50)
    expect(page.body.items.find((f: { name: string }) => f.name === 'handbook-7.md').source).toEqual({
      id,
      name: 'Company handbook',
      kind: 'api',
      externalId: 'doc/7',
      url: 'https://docs.example.test/handbook/7',
      state: 'current',
      deletesAt: null,
      connectionName: null,
      connectionAt: null,
      disconnected: false,
      version: 'v7',
      modifiedAt: '2026-12-01T08:30:00.000Z',
      modifiedBy: null,
    })
    const folders = (await by(script, 'GET', `${org()}/spec-projects/${projectA}/knowledge-folders`)).body.folders as Array<{ name: string; fileCount: number }>
    expect(folders.filter((f) => ['Handbook', 'Odd', 'Even'].includes(f.name)).map((f) => [f.name, f.fileCount])).toEqual([['Handbook', 0], ['Even', 25], ['Odd', 25]])

    const before = await everything()
    const second = await run(id, originals)
    expect([second.sent, second.files.filter((f) => f.unchanged).length]).toEqual([0, 50])
    expect(second.files.map((f) => f.id)).toEqual(first.files.map((f) => f.id))
    expect(await everything()).toBe(before)
  })

  test('a renamed and moved original keeps its file, its versions and its links; the page follows it to its new folder', async () => {
    const id = await mkSource()
    const tag = unique('policy')
    const file1 = await one(id, { id: tag, name: `${tag}.md`, text: 'One.', folderPath: ['Drafts'], url: 'https://docs.example.test/a' })
    const linkId = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id, created_by) values (${linkId}, ${A}, ${file1.id}, 'document', ${Bun.randomUUIDv7()}, ${P.editor.userId})`
    const { files, sent } = await run(id, [{ id: tag, name: `${tag} final.md`, text: 'One.', folderPath: ['Policies', '2026'], url: 'https://docs.example.test/b' }])
    expect([files[0]!.id, files[0]!.name, files[0]!.currentVersion, files[0]!.unchanged, sent]).toEqual([file1.id, `${tag} final.md`, 1, true, 0])
    expect(files[0]!.source?.url).toBe('https://docs.example.test/b')
    expect(files[0]!.folderId).not.toBe(file1.folderId)
    expect((await w.t.admin`select id from knowledge_links where file_id = ${file1.id}`) as unknown[]).toHaveLength(1)
    // out of every folder with an empty path; a push without one leaves it where it is
    expect((await one(id, { id: tag, name: `${tag} final.md`, text: 'One.', folderPath: [] })).folderId).toBeNull()
    expect((await one(id, { id: tag, name: `${tag} final.md`, text: 'One.' })).folderId).toBeNull()
  })

  test('a changed original adds one version and search finds the new text, not the old', async () => {
    const id = await mkSource()
    const tag = unique('changed')
    const [oldWord, newWord] = [`ochre${n}quokka`, `cobalt${n}numbat`]
    const f = await one(id, { id: tag, name: `${tag}.md`, text: `# Rule\n\nThe ${oldWord} rule.`, version: '1', modifiedAt: '2026-01-01T00:00:00.000Z' })
    await convert(f.id)
    const next = await one(id, { id: tag, name: `${tag}.md`, text: `# Rule\n\nThe ${newWord} rule.`, version: '2', modifiedAt: '2026-02-01T00:00:00.000Z' })
    expect([next.id, next.currentVersion, next.unchanged]).toEqual([f.id, 2, false])
    await convert(f.id)
    const search = async (q: string) => KnowledgeSearchResult.parse((await by(script, 'GET', `${projectFiles()}/search?q=${q}`)).body).hits
    const hits = async (q: string) => (await search(q)).map((h) => h.fileId)
    expect(await hits(newWord)).toEqual([f.id])
    expect(await hits(oldWord)).toEqual([])
    const d = await detail(f.id)
    expect([d.versions.map((v) => v.version), d.file.source?.version, d.file.source?.modifiedAt]).toEqual([[2, 1], '2', '2026-02-01T00:00:00.000Z'])
  })
})

describe('what a search and an agent read of the original', () => {
  test("a hit, a file's text and an agent's passage say the source, the address and that the original is gone; no agent is given a file that was withdrawn (TRC-3)", async () => {
    const id = await mkSource('Travel rules')
    const tag = unique('origin')
    const word = `saffron${n}wombat`
    const url = 'https://docs.example.test/travel'
    const f = await one(id, { id: tag, name: `${tag}.md`, text: `# Travel\n\nThe ${word} rule.`, url })
    await convert(f.id)
    const hit = async () => KnowledgeSearchResult.parse((await w.call(P.viewer, 'GET', `${projectFiles()}/search?q=${word}`)).body).hits.find((h) => h.fileId === f.id)!
    const read = () => w.t.db.withOrg(A, (tx) => knowledgeFileText(tx, f.id))
    const agent = createAgentKnowledgeSearch({ retriever: createPgKnowledgeRetriever({ route: 'agent' }), enabled: () => true })
    const passage = () =>
      w.t.db.withOrg(A, async (tx) => (await agent(tx, { viewerId: P.editor.userId, projectId: projectA, specName: word, title: '', intro: '' })).snippets.find((s) => s.fileId === f.id)!)
    expect(await hit()).toMatchObject({ sourceName: 'Travel rules', sourceUrl: url, sourceState: 'current' })
    expect((await read())!.origin).toEqual({ name: 'Travel rules', url, withdrawn: false })
    expect((await passage()).origin).toEqual({ name: 'Travel rules', url, withdrawn: false })
    await seen(id, [])
    // a script says that it is not there any more, and not why
    const at = expect.any(String)
    expect(await hit()).toMatchObject({ sourceState: 'withdrawn', withdrawn: { at, reason: null } })
    expect((await read())!.origin).toEqual({ name: 'Travel rules', url, withdrawn: { at, reason: null } })
    expect(await passage()).toBeUndefined()
    // the source goes, the file stays, and is no less withdrawn; a person takes that back
    expect((await by(script, 'DELETE', source(id))).status).toBe(204)
    expect(Object.keys(await hit()).filter((k) => k.startsWith('source'))).toEqual([])
    expect((await hit()).withdrawn).toEqual({ at, reason: null })
    expect((await read())!.origin).toEqual({ name: null, url: null, withdrawn: { at, reason: null } })
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/knowledge/${f.id}/withdrawal`, { withdrawn: null })).body.file.withdrawn).toBeNull()
    expect(await hit()).not.toHaveProperty('withdrawn')
    expect((await read())!.origin).toBeNull()
    expect(await passage()).not.toHaveProperty('origin')
  })
})

describe("the original's id names the file", () => {
  test('the same bytes change only what the source says; absent keeps, null clears', async () => {
    const id = await mkSource()
    const tag = unique('fields')
    const base = { id: tag, name: `${tag}.md`, text: 'Same.' }
    const f = await one(id, { ...base, url: 'https://docs.example.test/1', version: 'a', modifiedAt: '2026-03-01T00:00:00.000Z' })
    const audit = async () => Number(((await w.t.admin`select count(*)::int as n from audit_events where target_id = ${f.id}`) as Array<{ n: number }>)[0]!.n)
    const rows = await audit()
    expect((await one(id, { ...base, version: 'b' })).source).toMatchObject({ url: 'https://docs.example.test/1', version: 'b', modifiedAt: '2026-03-01T00:00:00.000Z' })
    expect((await one(id, { ...base, url: null, version: null, modifiedAt: null })).source).toMatchObject({ url: null, version: null, modifiedAt: null, state: 'current' })
    expect(await audit()).toBe(rows)
    expect((await detail(f.id)).versions).toHaveLength(1)
  })

  test('an upload whose bytes never came is asked for again, as the same version; once they come it is unchanged', async () => {
    const id = await mkSource()
    const tag = unique('lost')
    const o = { id: tag, name: `${tag}.md`, text: 'Lost on the way.' }
    const first = KnowledgeUploadResult.parse((await push(id, [o])).body)
    const again = KnowledgeUploadResult.parse((await push(id, [o])).body)
    expect([again.files[0]!.id, again.files[0]!.currentVersion, again.files[0]!.unchanged]).toEqual([first.files[0]!.id, 1, false])
    expect([again.uploads[0]!.objectId, again.uploads[0]!.version]).toEqual([first.uploads[0]!.objectId, 1])
    expect((await run(id, [o])).sent).toBe(1)
    expect((await run(id, [o])).sent).toBe(0)
    // one whose version was swept away (an hour without its bytes) is sent as a new version of the same file
    const gone = KnowledgeUploadResult.parse((await push(id, [{ ...o, text: 'Never sent.' }])).body)
    expect([gone.files[0]!.id, gone.files[0]!.currentVersion]).toEqual([first.files[0]!.id, 2])
    await w.t.admin`delete from objects where id = ${gone.uploads[0]!.objectId}`
    const back = await run(id, [{ ...o, text: 'Never sent.' }])
    expect([back.files[0]!.id, back.files[0]!.currentVersion, back.sent]).toEqual([first.files[0]!.id, 3, 1])
  })

  test('two pushes of one new id at once make one file', async () => {
    const id = await mkSource()
    for (let i = 0; i < 3; i++) {
      const tag = unique('race')
      const answers = await Promise.all(Array.from({ length: 6 }, (_, k) => push(id, [{ id: tag, name: `${tag}-${k}.md`, text: k % 2 ? 'odd' : 'even' }])))
      expect(answers.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201])
      expect(new Set(answers.map((r) => r.body.files[0].id)).size).toBe(1)
      expect((await w.t.admin`select id from knowledge_files where org_id = ${A} and external_id = ${tag}`) as unknown[]).toHaveLength(1)
    }
  })

  test('ids are compared as they are written, and belong to their source', async () => {
    const [one1, two] = [await mkSource(), await mkSource()]
    const tag = unique('Id 🗂 ñ')
    const ids = [tag, tag.toLowerCase(), ` ${tag}`, 'x'.repeat(500 - 10) + String(n).padStart(10, '0')]
    const { files } = await run(one1, ids.map((id, i) => ({ id, name: `ids-${n}-${i}.md`, text: `${i}` })))
    expect(new Set(files.map((f) => f.id)).size).toBe(4)
    expect(files.map((f) => f.source?.externalId)).toEqual(ids)
    const other = await run(two, [{ id: tag, name: `ids-${n}-other.md`, text: 'other' }])
    expect(files.map((f) => f.id)).not.toContain(other.files[0]!.id)
  })

  test('a deleted file lets its id go: the next push makes a new file', async () => {
    const id = await mkSource()
    const tag = unique('again')
    const o = { id: tag, name: `${tag}.md`, text: 'Again.' }
    const f = await one(id, o)
    expect((await by(script, 'DELETE', `${source(id)}/files?externalId=${encodeURIComponent(tag)}`)).status).toBe(204)
    expect((await by(script, 'GET', file(f.id))).status).toBe(404)
    expect(code(await by(script, 'DELETE', `${source(id)}/files?externalId=${encodeURIComponent(tag)}`))[0]).toBe(404)
    const next = await one(id, o)
    expect(next.id).not.toBe(f.id)
    expect(next.name).toBe(`${tag}.md`)
  })
})

describe('names and folders', () => {
  test('two originals of one name: the second is numbered, keeps its number, and takes the plain name when it is free', async () => {
    const id = await mkSource()
    const tag = unique('readme')
    const [a, b, d] = ['a', 'b', 'd'].map((k) => ({ id: `${tag}/${k}`, name: `${tag}.md`, text: k })) as [Original, Original, Original]
    const names = async (list: Original[]) => (await run(id, list)).files.map((f) => f.name)
    expect(await names([a, b, d])).toEqual([`${tag}.md`, `${tag} (2).md`, `${tag} (3).md`])
    // a second run, in another order, swaps nothing
    const before = await everything()
    expect(await names([d, b, a])).toEqual([`${tag} (3).md`, `${tag} (2).md`, `${tag}.md`])
    expect(await everything()).toBe(before)
    expect(await names([{ ...a, name: `${tag}-old.md` }, b])).toEqual([`${tag}-old.md`, `${tag}.md`])
    // a file a person added has its name first
    const hand = unique('by-hand')
    expect((await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: `${hand}.md`, contentType: 'text/markdown', sizeBytes: 1, sha256: sha('h') }] })).status).toBe(201)
    expect(await names([{ id: hand, name: `${hand}.md`, text: 'pushed' }])).toEqual([`${hand} (2).md`])
  })

  test('a name of 255 characters is numbered within 255, also where a surrogate pair would be cut', async () => {
    const id = await mkSource()
    const long = `${'😀'.repeat(125)}${String(++n).slice(-1)}.html`
    expect(long.length).toBe(256)
    const name = long.slice(2)
    const { files } = await run(id, [{ id: `${n}a`, name, text: 'a', contentType: 'text/html' }, { id: `${n}b`, name, text: 'b', contentType: 'text/html' }])
    expect(files[0]!.name).toBe(name)
    expect(files[1]!.name).toMatch(/^(😀)+\S* \(2\)\.html$/u)
    expect(files[1]!.name.length).toBeLessThanOrEqual(255)
  })

  test('folders are found in any case and made once; parts past the fifth level become one folder', async () => {
    const id = await mkSource()
    const top = unique('Top')
    const deep = [top, 'B', 'C', 'D', 'E', 'F', 'G']
    const [f, g] = (await run(id, [{ id: `${top}1`, name: `${top}1.md`, text: '1', folderPath: deep }, { id: `${top}2`, name: `${top}2.md`, text: '2', folderPath: deep.map((p) => p.toUpperCase()) }])).files
    expect(f!.folderId).toBe(g!.folderId)
    const all = (await by(script, 'GET', `${org()}/spec-projects/${projectA}/knowledge-folders`)).body.folders as Array<{ id: string; name: string; parentId: string | null }>
    const path: string[] = []
    for (let at = all.find((x) => x.id === f!.folderId); at; at = all.find((x) => x.id === at!.parentId)) path.unshift(at.name)
    expect(path).toEqual([top, 'B', 'C', 'D', 'E - F - G'])
    expect(all.filter((x) => x.name.toLowerCase() === top.toLowerCase())).toHaveLength(1)
  })

  test('a push that would pass 500 folders is refused whole', async () => {
    const [full] = await w.t.db.withOrg(A, async (tx) => {
      const p = await createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: 'Many folders', key: `F${++n}`, description: 'SRC-1', visibility: 'private' })
      await putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.editor.userId, 'editor')
      return [p.id]
    }, { userId: P.owner.userId })
    await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name) select gen_random_uuid(), ${A}, ${full!}, 'f' || i from generate_series(1, 499) i`
    const id = await mkSource(undefined, script, projectSources(full))
    const res = await push(id, [{ id: '1', name: 'one.md', text: '1', folderPath: ['New', 'Under'] }], {}, script, projectFiles(full))
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'limit_reached', { limit: 'knowledge_folders', max: 500 }])
    expect((await by(script, 'GET', projectFiles(full))).body.items).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from knowledge_folders where project_id = ${full!}`) as Array<{ n: number }>)[0]!.n).toBe(499)
  })
})

describe('a full run', () => {
  test('files it does not name are withdrawn and stay; one that comes back is current; ids without a file are counted', async () => {
    const id = await mkSource()
    const tag = unique('full')
    const all = ['a', 'b', 'c'].map((k) => ({ id: `${tag}/${k}`, name: `${tag}-${k}.md`, text: `The ${k} text.` }))
    const files = (await run(id, all)).files
    const state = async (i: number) => (await detail(files[i]!.id)).file.source?.state
    const r1 = await seen(id, [all[0]!.id, `${tag}/never-pushed`])
    expect([r1.withdrawn, r1.returned, r1.unknown, r1.source.fileCount, r1.source.withdrawnCount]).toEqual([2, 0, 1, 3, 2])
    expect(r1.source.lastFullRunAt).toBe(new Date(w.clock.now).toISOString())
    expect([await state(0), await state(1), await state(2)]).toEqual(['current', 'withdrawn', 'withdrawn'])
    // a withdrawn file is read and downloaded as before (nobody downloads one that was not looked at for personal data yet, DSI-6)
    await convert(files[1]!.id)
    expect((await w.call(P.viewer, 'GET', `${file(files[1]!.id)}/versions/1/download`)).status).toBe(302)
    // back by the next full run, or by a push of it
    const r2 = await seen(id, [all[0]!.id, all[1]!.id])
    expect([r2.withdrawn, r2.returned, r2.unknown]).toEqual([0, 1, 0])
    expect((await one(id, all[2]!)).source?.state).toBe('current')
    // the same run again records nothing
    await seen(id, all.map((o) => o.id))
    const rows = async () => ((await w.t.admin`select data from spec_activity where object_id = ${id} and verb = 'specs.knowledge.source_checked' order by id`) as Array<{ data: unknown }>).map((r) => r.data)
    expect(await rows()).toEqual([
      { project_id: projectA, withdrawn: 2, returned: 0 },
      { project_id: projectA, withdrawn: 0, returned: 1 },
    ])
    // an empty run withdraws every file, and deletes none
    expect((await seen(id, [])).withdrawn).toBe(3)
    expect((await by(script, 'GET', `${projectFiles()}?query=${tag}`)).body.items).toHaveLength(3)
  })

  test('10,000 ids are taken, 10,001 are not; another source is not touched', async () => {
    const [id, other] = [await mkSource(), await mkSource()]
    const tag = unique('many')
    await one(id, { id: `${tag}-9999`, name: `${tag}.md`, text: 'x' })
    const theirs = await one(other, { id: tag, name: `${tag}-other.md`, text: 'y' })
    const ids = Array.from({ length: 10_000 }, (_, i) => `${tag}-${i}`)
    const r = await seen(id, ids)
    expect([r.withdrawn, r.unknown]).toEqual([0, 9_999])
    const over = await by(script, 'POST', `${source(id)}/seen`, { externalIds: [...ids, 'one more'] })
    expect([over.status, over.body.error.code]).toEqual([400, 'validation_failed'])
    expect((await detail(theirs.id)).file.source?.state).toBe('current')
  })
})

describe('by hand', () => {
  test('a rename, a move and an upload under its name answer 409; filing, describing, download and delete work', async () => {
    const id = await mkSource()
    const tag = unique('hand')
    const f = await one(id, { id: tag, name: `${tag}.png`, text: '\u0089PNG', contentType: 'image/png' })
    expect(code(await w.call(P.editor, 'PATCH', file(f.id), { name: 'mine.png' }))).toEqual([409, 'conflict', 'file_has_source'])
    expect(code(await w.call(P.owner, 'PATCH', file(f.id), { projectId: null }))).toEqual([409, 'conflict', 'file_has_source'])
    expect(code(await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: `${tag}.png`, contentType: 'image/png', sizeBytes: 3, sha256: sha('abc') }] }))).toEqual([409, 'conflict', 'file_has_source'])
    // its own name is no change
    expect((await w.call(P.editor, 'PATCH', file(f.id), { name: `${tag}.png` })).status).toBe(200)
    const folder = (await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectA}/knowledge-folders`, { name: tag })).body.folder.id
    const filed = await w.call(P.editor, 'PATCH', file(f.id), { folderId: folder, description: 'A diagram.' })
    expect([filed.status, filed.body.file.folderId, filed.body.file.description]).toEqual([200, folder, 'A diagram.'])
    expect((await detail(f.id)).file).toMatchObject({ name: `${tag}.png`, currentVersion: 1 })
    expect((await w.call(P.editor, 'DELETE', file(f.id))).status).toBe(204)
    // the freed name is a person's again
    expect((await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: `${tag}.png`, contentType: 'image/png', sizeBytes: 3, sha256: sha('abc') }] })).status).toBe(201)
  })

  test('a source is renamed (one name a place, in any case) and deleted; its files stay, as files without a source', async () => {
    const [name, other] = [unique('Wiki'), unique('Drive')]
    const id = await mkSource(name)
    await mkSource(other)
    expect(code(await by(script, 'POST', projectSources(), { name: name.toUpperCase() }))).toEqual([409, 'name_taken', undefined])
    expect(code(await by(script, 'PATCH', source(id), { name: other }))).toEqual([409, 'name_taken', undefined])
    expect((await by(script, 'PATCH', source(id), { name: `${name} 2` })).body.source.name).toBe(`${name} 2`)
    // by name, in the database's order (which passes over a hyphen, unlike JavaScript's)
    const ours = async () => KnowledgeSourceList.parse((await by(script, 'GET', projectSources())).body).sources.map((s) => s.name).filter((n) => [name, `${name} 2`, other].includes(n))
    expect(await ours()).toEqual([other, `${name} 2`])
    // the same name elsewhere is another source
    const admin = await mint(P.admin, ['knowledge:write'])
    await mkSource(name, admin.token, orgSources())
    const tag = unique('stays')
    const f = await one(id, { id: tag, name: `${tag}.md`, text: 'Stays.' })
    expect((await by(script, 'DELETE', source(id))).status).toBe(204)
    const after = (await detail(f.id)).file
    expect([after.source, after.name, after.currentVersion]).toEqual([null, `${tag}.md`, 1])
    expect((await w.call(P.editor, 'PATCH', file(f.id), { name: `${tag}-mine.md` })).status).toBe(200)
    expect((await by(script, 'DELETE', source(id))).status).toBe(404)
    expect(await ours()).toEqual([other])
  })

  test('a source a connection keeps is not changed by a script', async () => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values (${id}, ${A}, ${projectA}, 'sharepoint', ${unique('SharePoint')}, 'everyone')`
    const answers = [
      await push(id, [{ id: '1', name: 'one.md', text: '1' }]),
      await by(script, 'POST', `${source(id)}/seen`, { externalIds: [] }),
      await by(script, 'PATCH', source(id), { name: 'Mine' }),
      await by(script, 'DELETE', source(id)),
      await by(script, 'DELETE', `${source(id)}/files?externalId=1`),
    ]
    expect(answers.map(code)).toEqual(answers.map(() => [409, 'conflict', 'source_managed']))
    expect((await by(script, 'GET', projectSources())).body.sources.find((s: { id: string }) => s.id === id)).toMatchObject({ kind: 'sharepoint', fileCount: 0 })
  })
})

describe('rights', () => {
  /** Every call a script makes, on one file of one source: [name, needs write, the call]. */
  const calls = (id: string, fileId: string, externalId: string): Array<[string, 'read' | 'write' | 'either', (token: string) => Promise<Answer>]> => [
    ['list', 'either', (t) => by(t, 'GET', projectFiles())],
    ['get', 'either', (t) => by(t, 'GET', file(fileId))],
    ['folders', 'either', (t) => by(t, 'GET', `${org()}/spec-projects/${projectA}/knowledge-folders`)],
    ['sources', 'either', (t) => by(t, 'GET', projectSources())],
    ['search', 'read', (t) => by(t, 'GET', `${projectFiles()}/search?q=x`)],
    ['download', 'read', (t) => by(t, 'GET', `${file(fileId)}/versions/1/download`)],
    ['push', 'write', (t) => push(id, [{ id: externalId, name: `${externalId}.md`, text: 'R' }], {}, t)],
    ['complete', 'write', (t) => by(t, 'POST', `${file(fileId)}/versions/1/complete`)],
    ['note', 'write', (t) => by(t, 'POST', `${projectFiles()}/notes`, { name: `${unique('note')}.md`, markdown: 'x' })],
    ['update', 'write', (t) => by(t, 'PATCH', file(fileId), { folderId: null })],
    ['folder', 'write', (t) => by(t, 'POST', `${org()}/spec-projects/${projectA}/knowledge-folders`, { name: unique('folder') })],
    ['source', 'write', (t) => by(t, 'POST', projectSources(), { name: unique('source') })],
    ['seen', 'write', (t) => by(t, 'POST', `${source(id)}/seen`, { externalIds: [externalId] })],
    ['rename source', 'write', (t) => by(t, 'PATCH', source(id), { name: unique('renamed') })],
  ]

  test('a scope opens its routes only: 403 with requiredScopes; a token without one of them, too', async () => {
    const id = await mkSource()
    const tag = unique('scopes')
    const f = await converted(id, { id: tag, name: `${tag}.md`, text: 'R' })
    const read = (await mint(P.editor, ['knowledge:read'])).token
    const write = (await mint(P.editor, ['knowledge:write'])).token
    const none = (await mint(P.editor, ['org:read', 'specs:read', 'specs:write'])).token
    for (const [name, needs, call] of calls(id, f.id, tag)) {
      const got = { read: (await call(read)).status < 400, write: (await call(write)).status < 400 }
      expect([name, got]).toEqual([name, { read: needs !== 'write', write: needs !== 'read' }])
      const refused = await call(none)
      expect([name, refused.status, refused.body.error?.code]).toEqual([name, 403, 'forbidden'])
      expect((refused.body.error.details as { requiredScopes: string[] }).requiredScopes).toEqual(needs === 'either' ? ['knowledge:read', 'knowledge:write'] : [`knowledge:${needs}`])
    }
  })

  test("a personal token has its owner's rights on the project: Viewer reads, a member without it and another organisation get 404", async () => {
    const id = await mkSource()
    const tag = unique('roles')
    const f = await converted(id, { id: tag, name: `${tag}.md`, text: 'R' })
    const both = ['knowledge:read', 'knowledge:write']
    const tokens = { owner: await mint(P.owner, both), admin: await mint(P.admin, both), viewer: await mint(P.viewer, both), member: await mint(P.member, both), outsider: await mint(P.outsider, both, { orgId: B }) }
    for (const [name, needs, call] of calls(id, f.id, tag)) {
      const status = async (k: keyof typeof tokens) => (await call(tokens[k].token)).status
      expect([name, 'owner', (await status('owner')) < 400]).toEqual([name, 'owner', true])
      expect([name, 'admin', (await status('admin')) < 400]).toEqual([name, 'admin', true])
      const viewer = await status('viewer')
      expect([name, 'viewer', viewer < 400 ? 'ok' : viewer]).toEqual([name, 'viewer', needs === 'write' ? 403 : 'ok'])
      expect([name, 'member', await status('member')]).toEqual([name, 'member', 404])
      expect([name, 'outsider', await status('outsider')]).toEqual([name, 'outsider', 404])
    }
    // the organisation's own files: every member reads, Owners and Admins write
    const orgSource = await mkSource(undefined, tokens.admin.token, orgSources())
    const o = [{ id: tag, name: `${tag}-org.md`, text: 'O' }]
    expect((await push(orgSource, o, {}, tokens.owner.token, `${org()}/knowledge`)).status).toBe(201)
    expect((await push(orgSource, o, {}, script, `${org()}/knowledge`)).status).toBe(403)
    expect((await by(tokens.member.token, 'GET', orgSources())).body.sources.map((s: { id: string }) => s.id)).toContain(orgSource)
    // B's own token with B's organisation in the path does not reach A's source or file
    expect((await by(tokens.outsider.token, 'POST', `${source(id, B)}/seen`, { externalIds: [] })).status).toBe(404)
    expect((await by(tokens.outsider.token, 'GET', file(f.id, B))).status).toBe(404)
  })

  test("a service token has its own role, not its creator's: admin writes everywhere, editor and viewer read what the organisation sees", async () => {
    const id = await mkSource()
    const tag = unique('service')
    const f = await converted(id, { id: tag, name: `${tag}.md`, text: 'R' })
    const both = ['knowledge:read', 'knowledge:write']
    // the Owner made all three, and the Owner may do everything
    const tokens = { admin: await mint(P.owner, both, { service: 'admin' }), editor: await mint(P.owner, both, { service: 'editor' }), viewer: await mint(P.owner, both, { service: 'viewer' }) }
    for (const [name, , call] of calls(id, f.id, tag)) {
      const got = [(await call(tokens.admin.token)).status < 400, (await call(tokens.editor.token)).status, (await call(tokens.viewer.token)).status]
      expect([name, ...got]).toEqual([name, true, 404, 404])
    }
    // a project the whole organisation sees: read, not write; a search through it finds the organisation's own files too
    for (const role of ['editor', 'viewer'] as const) {
      expect((await by(tokens[role].token, 'GET', projectFiles(openProject))).status).toBe(200)
      expect((await by(tokens[role].token, 'GET', `${projectFiles(openProject)}/search?q=x`)).status).toBe(200)
      expect((await by(tokens[role].token, 'POST', projectSources(openProject), { name: unique('no') })).status).toBe(403)
      expect((await by(tokens[role].token, 'GET', orgSources())).status).toBe(200)
      expect((await by(tokens[role].token, 'POST', orgSources(), { name: unique('no') })).status).toBe(403)
    }
    // a move is checked where the file goes
    const open = await mkSource(undefined, tokens.admin.token, projectSources(openProject))
    expect((await push(open, [{ id: tag, name: `${tag}.md`, text: 'R' }], {}, tokens.admin.token, projectFiles(openProject))).status).toBe(201)
  })

  test('signed out 401; the preview, the document and the links of a file take no token', async () => {
    const id = await mkSource()
    const tag = unique('session')
    const f = await converted(id, { id: tag, name: `${tag}.md`, text: 'R' })
    expect((await w.call(null, 'POST', projectSources(), { name: 'x' })).status).toBe(401)
    expect((await w.call(null, 'GET', projectSources())).status).toBe(401)
    expect((await by(script, 'GET', `${file(f.id)}/versions/1/preview`)).status).toBe(401)
    expect((await by(script, 'POST', `${file(f.id)}/document`)).status).toBe(401)
    expect((await w.call(P.viewer, 'GET', `${file(f.id)}/versions/1/preview`)).status).toBe(200)
    // people use the source routes with their session, by the same roles
    expect((await w.call(P.editor, 'POST', projectSources(), { name: unique('by a person') })).status).toBe(201)
    expect((await w.call(P.viewer, 'POST', projectSources(), { name: unique('no') })).status).toBe(403)
    expect((await w.call(P.member, 'GET', projectSources())).status).toBe(404)
  })
})

describe('what is recorded', () => {
  test('audit rows and activity events name the token and its owner, and hold no name, id or address', async () => {
    const writer = await mint(P.editor, ['knowledge:write'])
    const secret = unique('confidential')
    const id = await mkSource(`${secret} source`, writer.token)
    const f = (await run(id, [{ id: `${secret} id`, name: `${secret}.md`, text: 'R', url: `https://${secret}.test/x`, version: `${secret} v`, folderPath: [`${secret} folder`] }], { token: writer.token })).files[0]!
    await by(writer.token, 'POST', `${source(id)}/seen`, { externalIds: [] })
    await by(writer.token, 'PATCH', source(id), { name: `${secret} renamed` })
    await by(writer.token, 'DELETE', `${source(id)}/files?externalId=${encodeURIComponent(`${secret} id`)}`)
    await by(writer.token, 'DELETE', source(id))
    const audit = (await w.t.admin`select action, actor_type as type, details from audit_events where org_id = ${A} and actor_id = ${writer.id} order by id`) as Array<{ action: string; type: string; details: unknown }>
    expect(audit.map((r) => [r.action, r.type])).toEqual([
      ['specs.knowledge.source_created', 'api_token'],
      ['specs.knowledge.folder_created', 'api_token'],
      ['specs.knowledge.file_added', 'api_token'],
      ['specs.knowledge.source_checked', 'api_token'],
      ['specs.knowledge.source_renamed', 'api_token'],
      ['specs.knowledge.file_deleted', 'api_token'],
      ['specs.knowledge.source_deleted', 'api_token'],
    ])
    const activity = (await w.t.admin`select verb, actor_user_id as actor, source, data from spec_activity where project_id = ${projectA} and object_id in (${id}, ${f.id}) order by id`) as Array<{ verb: string; actor: string; source: string; data: unknown }>
    expect(activity.map((r) => [r.verb, r.actor, r.source])).toEqual([
      ['specs.knowledge.source_created', P.editor.userId, 'api'],
      ['specs.knowledge.file_added', P.editor.userId, 'api'],
      ['specs.knowledge.source_checked', P.editor.userId, 'api'],
      ['specs.knowledge.source_renamed', P.editor.userId, 'api'],
      ['specs.knowledge.file_deleted', P.editor.userId, 'api'],
      ['specs.knowledge.source_deleted', P.editor.userId, 'api'],
    ])
    expect(JSON.stringify([audit, activity])).not.toContain(secret)
    // the history of the project alone keeps the name of a source that is deleted: nothing else could say which one it was
    const kept = (await w.t.admin`select verb, object_name as name from spec_activity where project_id = ${projectA} and object_id in (${id}, ${f.id}) and object_name is not null`) as Array<{ verb: string; name: string }>
    expect(kept.map((r) => ({ ...r }))).toEqual([{ verb: 'specs.knowledge.source_deleted', name: `${secret} renamed` }])
  })
})

describe('input and limits', () => {
  test('what is refused with 400, on its field; nothing is changed', async () => {
    const id = await mkSource()
    const ok = { id: unique('in'), name: 'in.md', text: 'x' }
    const refused = async (files: unknown[], extra: Record<string, unknown> = {}) => {
      const res = await by(script, 'POST', projectFiles(), { files, ...extra })
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
      return [...new Set(paths(res))]
    }
    const before = await everything()
    for (const url of ['http://docs.example.test/a', 'javascript:alert(1)', 'ftp://docs.example.test', '/a', 'docs.example.test', 'https://user:secret@docs.example.test/', `https://docs.example.test/${'a'.repeat(2048)}`]) {
      expect([url.slice(0, 40), await refused([pushed(id, { ...ok, url })])]).toEqual([url.slice(0, 40), ['body.files.0.source.url']])
    }
    for (const externalId of ['', 'a'.repeat(501), 'a\nb', '\ud800']) expect(await refused([pushed(id, { ...ok, id: externalId })])).toEqual(['body.files.0.source.externalId'])
    expect(await refused([pushed(id, { ...ok, modifiedAt: 'yesterday' })])).toEqual(['body.files.0.source.modifiedAt'])
    expect(await refused([pushed(id, { ...ok, version: 'v'.repeat(201) })])).toEqual(['body.files.0.source.version'])
    expect(await refused([pushed(id, ok), { ...pushed(id, ok), name: 'other.md' }])).toEqual(['body.files.1.source'])
    const { source: _source, ...bare } = pushed(id, ok)
    expect(await refused([pushed(id, ok), bare])).toEqual(['body.files.1.source'])
    // EAS-4: a file of nobody's source may have folders too, below the folder it is added to
    expect(await refused([{ ...bare, folderPath: ['A', ''] }])).toEqual(['body.files.0.folderPath.1'])
    expect(await refused([pushed(id, { ...ok, folderPath: ['A'] })], { folderId: Bun.randomUUIDv7() })).toEqual(['body.files.0.folderPath'])
    for (const part of ['', 'a/b', ' a', 'a'.repeat(101)]) expect(await refused([pushed(id, { ...ok, folderPath: ['A', part] })])).toEqual(['body.files.0.folderPath.1'])
    expect(await refused([pushed(id, { ...ok, description: 'Not an image.' })])).toEqual(['body.files.0.description'])
    for (const name of ['', '   ', 'a'.repeat(101), 'a\tb']) expect(code(await by(script, 'POST', projectSources(), { name }))).toEqual([400, 'validation_failed', undefined])
    // a source of another place, and one that is not there
    const admin = (await mint(P.admin, ['knowledge:write'])).token
    const elsewhere = await mkSource(undefined, admin, orgSources())
    for (const sourceId of [elsewhere, Bun.randomUUIDv7()]) expect((await push(sourceId, [ok])).status).toBe(404)
    expect(code(await push(id, [{ ...ok, contentType: 'application/zip' }]))).toEqual([415, 'unsupported_media_type', undefined])
    await by(admin, 'DELETE', source(elsewhere))
    const strip = (s: string) => JSON.stringify({ ...JSON.parse(s), audit: 0, sources: 0 })
    expect(strip(await everything())).toBe(strip(before))
  })

  test('600 files an hour a source: the 601st waits (429, Retry-After) and changes nothing; unchanged files and another source do not count', async () => {
    const id = await mkSource()
    const tag = unique('hour')
    const o = (i: number) => ({ id: `${tag}/${i}`, name: `${tag}-${i}.md`, text: String(i) })
    await one(id, o(0))
    await w.t.admin`update knowledge_sources set sent_count = ${SOURCE_FILES_PER_HOUR - 2} where id = ${id}`
    w.clock.now += 600_000
    // two more fit, three do not
    const over = await push(id, [o(0), o(1), o(2), o(3)])
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([429, 'rate_limited', { retryAfterSeconds: 3_000 }])
    expect(over.headers.get('retry-after')).toBe('3000')
    expect((await by(script, 'GET', `${projectFiles()}?query=${tag}`)).body.items).toHaveLength(1)
    expect((await push(id, [o(0), o(1), o(2)])).status).toBe(201)
    expect((await push(id, [o(3)])).status).toBe(429)
    expect((await run(id, [o(0)])).sent).toBe(0)
    expect((await push(await mkSource(), [o(3)])).status).toBe(201)
    w.clock.now += 3_000_000
    expect((await push(id, [o(3)])).status).toBe(201)
  })

  test('a token and a person in the app upload 240 times an hour and 120 a minute, a person and their token together', async () => {
    const quick = (await mint(P.admin, ['knowledge:write'])).token
    const status = async (call: () => Promise<Answer>, times: number) => {
      let last = 0
      for (let i = 0; i < times; i++) last = (await call()).status
      return last
    }
    // from the start of an hour, so that the whole test is in one
    w.clock.now = Math.ceil(w.clock.now / 3_600_000) * 3_600_000
    // refused bodies count too, and cost nothing
    const byToken = () => by(quick, 'POST', projectFiles(), { files: [] })
    const byPerson = () => w.call(P.owner, 'POST', projectFiles(), { files: [] })
    const limited = (await Promise.all([status(byToken, 120), status(byPerson, 120)])) as number[]
    expect(limited).toEqual([400, 400])
    expect([(await byToken()).status, (await byPerson()).status]).toEqual([429, 429])
    w.clock.now += 120_000
    expect(await Promise.all([status(byToken, 119), status(byPerson, 119)])).toEqual([400, 400])
    w.clock.now += 120_000
    expect([(await byToken()).status, (await byPerson()).status]).toEqual([429, 429])
    // a person's own uploads and those of their token are counted together
    const theirs = (await mint(P.owner, ['knowledge:write'])).token
    expect((await by(theirs, 'POST', projectFiles(), { files: [] })).status).toBe(429)
    w.clock.now += 3_600_000
    expect((await by(theirs, 'POST', projectFiles(), { files: [] })).status).toBe(400)
  })

  test('50 sources a place; a full project takes no new file, and a run that sends nothing passes there', async () => {
    const [full] = await w.t.db.withOrg(A, async (tx) => [(await createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: 'Full', key: `Q${++n}`, description: 'SRC-1', visibility: 'private' })).id], { userId: P.owner.userId })
    const owner = (await mint(P.owner, ['knowledge:write'])).token
    const id = await mkSource('First', owner, projectSources(full))
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) select gen_random_uuid(), ${A}, ${full!}, 'api', 's' || i from generate_series(1, 49) i`
    const over = await by(owner, 'POST', projectSources(full), { name: 'One more' })
    expect([over.status, over.body.error.details]).toEqual([422, { limit: 'knowledge_sources', max: 50 }])
    const o = { id: 'a', name: 'a.md', text: 'a' }
    await run(id, [o], { token: owner, path: projectFiles(full) })
    const small = w.app({ config: { knowledge: { ...w.deps.config.knowledge, projectMaxFiles: 1 } } })
    const pushSmall = (originals: Original[]) => small.call(null, 'POST', projectFiles(full), { files: originals.map((x) => pushed(id, x)) }, { authorization: `Bearer ${owner}` })
    const more = await pushSmall([o, { id: 'b', name: 'b.md', text: 'b' }])
    expect([more.status, more.body.error.details]).toEqual([422, { limit: 'knowledge_project_files', max: 1 }])
    const renamed = await pushSmall([{ ...o, name: 'renamed.md' }])
    expect([renamed.status, renamed.body.files[0].name, renamed.body.uploads]).toEqual([201, 'renamed.md', []])
    expect((await pushSmall([{ ...o, text: 'changed' }])).body.uploads).toHaveLength(1)
  })

  test('a create that is repeated with its Idempotency-Key makes one source', async () => {
    const name = unique('once')
    const key = { 'idempotency-key': unique('key') }
    const [a, b] = [await by(script, 'POST', projectSources(), { name }, key), await by(script, 'POST', projectSources(), { name }, key)]
    expect([a.status, b.status, b.body.source.id]).toEqual([201, 201, a.body.source.id])
  })
})

describe('the kill switches', () => {
  test('specs.knowledge_sources off: source changes and pushes answer 403; reads, uploads by hand and deletes work', async () => {
    const id = await mkSource()
    const tag = unique('off')
    const f = await one(id, { id: tag, name: `${tag}.md`, text: 'R' })
    /** The same service with one kill switch off. */
    const without = async (key: string) => {
      const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[key, { enabled: false }]])), logger: w.deps.logger })
      await flags.start()
      const app = w.app({ deps: { flags } })
      return { stop: () => flags.stop(), call: (method: Method, path: string, body?: unknown) => app.call(null, method, path, body, { authorization: `Bearer ${script}` }) }
    }
    const o = { id: tag, name: `${tag}.md`, text: 'R' }
    const noSources = await without('specs.knowledge_sources')
    try {
      const answers = [
        await noSources.call('POST', projectFiles(), { files: [pushed(id, { ...o, text: 'S' })] }),
        await noSources.call('POST', projectSources(), { name: 'x' }),
        await noSources.call('PATCH', source(id), { name: 'x' }),
        await noSources.call('POST', `${source(id)}/seen`, { externalIds: [] }),
      ]
      expect(answers.map((r) => [r.status, r.body.error?.code])).toEqual(answers.map(() => [403, 'feature_disabled']))
      expect((await noSources.call('GET', file(f.id))).body.file).toMatchObject({ currentVersion: 1, source: { id, state: 'current' } })
      expect((await noSources.call('GET', projectSources())).status).toBe(200)
      expect((await noSources.call('POST', projectFiles(), { files: [{ name: `${tag}-hand.md`, contentType: 'text/markdown', sizeBytes: 1, sha256: sha('h') }] })).status).toBe(201)
      const noFolders = await without('specs.knowledge_folders')
      try {
        expect((await noFolders.call('POST', projectFiles(), { files: [pushed(id, { ...o, folderPath: ['A'] })] })).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.knowledge_folders' } })
        expect((await noFolders.call('POST', projectFiles(), { files: [pushed(id, { ...o, folderPath: [] })] })).status).toBe(201)
      } finally {
        await noFolders.stop()
      }
      expect((await noSources.call('DELETE', `${source(id)}/files?externalId=${tag}`)).status).toBe(204)
      expect((await noSources.call('DELETE', source(id))).status).toBe(204)
    } finally {
      await noSources.stop()
    }
  })
})
