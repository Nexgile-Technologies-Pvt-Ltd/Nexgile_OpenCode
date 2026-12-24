/**
 * SAG-02's `knowledge_search` function (migration 0072) against PostgreSQL, with SPC-01's two organisations: it runs
 * as its owner so the GIN index serves `@@`, and applies the org_isolation condition itself.
 *
 * - Through the retriever, a project Editor of organisation A finds A's project file and A's organisation file, never
 *   B's file with the same words, and a file of another project of A only from that project.
 * - Called directly in B's transaction with A's project id, it finds nothing of A's; with no organisation set
 *   (`withUser`) it finds nothing at all.
 * - It is `security definer` with a fixed search_path, and only the request role may call it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../specs/store.ts'
import { replaceChunks } from '../ingest.ts'
import { createPgKnowledgeRetriever } from '../retrieve.ts'
import { knowledgeFileText } from '../text.ts'

let t: PlatformTestDb
let f: SpecsFixture
const ids = { aProject: '', aOrg: '', aOther: '', b: '' }
let otherProject = ''

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  const A = f.orgA.id
  const B = f.orgB.id
  const owner = f.people.owner.userId
  const sctx: SpecsContext = { audit: createAuditSink({ db: t.db, env: 'test' }), limits: DEFAULT_SPECS_LIMITS, now: Date.now }
  otherProject = await t.db.withOrg(A, async (tx) => (await createProject(tx, sctx, f.people.owner, { name: 'Other', key: 'OTH', description: '', visibility: 'private' })).id, { userId: owner })
  const file = async (orgId: string, projectId: string | null, name: string, text: string, by: string) => {
    const [row] = await t.admin`
      insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
      values (gen_random_uuid(), ${orgId}, ${projectId}, ${name}, 'note', 1, 'ready', ${by}) returning id`
    await t.admin`
      insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
      values (${orgId}, ${row.id}, 1, ${projectId}, 0, array['Notes'], 'Notes', ${text})`
    return row.id as string
  }
  ids.aProject = await file(A, f.project.id, 'a-project.md', 'The turquoise ledger holds the yearly archive.', owner)
  ids.aOrg = await file(A, null, 'a-org.md', 'Our turquoise ledger glossary entry.', owner)
  ids.aOther = await file(A, otherProject, 'a-other.md', 'Another turquoise ledger in another project.', owner)
  ids.b = await file(B, null, 'b-org.md', 'Organisation B keeps a turquoise ledger too.', f.people.outsider.userId)
})
afterAll(async () => {
  await t?.drop()
})

const call = (projectId: string) => (tx: { sql: (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown> }) =>
  tx.sql`select file_id from knowledge_search(websearch_to_tsquery('english', 'turquoise ledger'), true, ${projectId}::uuid, '{}'::uuid[], 2, 8)` as Promise<Array<{ file_id: string }>>

describe('knowledge_search (SAG-02)', () => {
  test("through the retriever: the project's and the organisation's files of A, never B's or another project's", async () => {
    const retriever = createPgKnowledgeRetriever()
    const editor = f.people.editor.userId
    const hits = await t.db.withOrg(f.orgA.id, (tx) => retriever.search(tx, { projectId: f.project.id, viewerId: editor, query: 'turquoise ledger' }), { userId: editor })
    expect(hits.map((h) => h.fileId).sort()).toEqual([ids.aProject, ids.aOrg].sort())
    const any = await t.db.withOrg(f.orgA.id, (tx) => retriever.search(tx, { projectId: f.project.id, viewerId: editor, query: 'turquoise nothing', match: 'any' }), { userId: editor })
    expect(any.map((h) => h.fileId).sort()).toEqual([ids.aProject, ids.aOrg].sort())
  })

  test("in B's transaction it finds nothing of A's; with no organisation set it finds nothing", async () => {
    expect((await t.db.withOrg(f.orgB.id, call(f.project.id))).map((r) => r.file_id)).toEqual([ids.b])
    expect((await t.db.withOrg(f.orgA.id, call(otherProject))).map((r) => r.file_id).sort()).toEqual([ids.aOther, ids.aOrg].sort())
    expect(await t.db.withUser(f.people.owner.userId, call(f.project.id))).toEqual([])
  })

  test('is security definer with a fixed search_path, callable by the request role only', async () => {
    const [fn] = await t.admin`
      select p.prosecdef, p.provolatile, p.proconfig,
        has_function_privilege('nexgile_app', p.oid, 'execute') as app,
        has_function_privilege('nexgile_system', p.oid, 'execute') as system,
        exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as public
      from pg_proc p where p.proname = 'knowledge_search'`
    expect(fn).toEqual({ prosecdef: true, provolatile: 's', proconfig: ['search_path=pg_catalog, public'], app: true, system: false, public: false })
  })

  test('words in angle brackets are found; the snippet and the file text keep the brackets, never the stored break', async () => {
    const owner = f.people.owner.userId
    const [row] = await t.admin`
      insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
      values (gen_random_uuid(), ${f.orgA.id}, ${f.project.id}, 'components.md', 'note', 1, 'ready', ${owner}) returning id`
    const fileId = row.id as string
    const text = 'The checkout uses <DatePicker> and returns List<Order>; see <b onmouseover="x">bold</b> and src/users/UserHandler.h.'
    await t.db.withOrg(f.orgA.id, (tx) => replaceChunks(tx, { fileId, version: 1, projectId: f.project.id, chunks: [{ ordinal: 0, headingPath: ['The <Form> part'], headingText: 'The <Form> part', text }] }), { userId: owner })
    const retriever = createPgKnowledgeRetriever()
    const editor = f.people.editor.userId
    const find = (query: string, match?: 'any') => t.db.withOrg(f.orgA.id, (tx) => retriever.search(tx, { projectId: f.project.id, viewerId: editor, query, ...(match ? { match } : {}) }), { userId: editor })
    for (const q of ['DatePicker', '<DatePicker>', 'Order', 'Form', 'UserHandler', 'UserHandler.h', 'src/users/UserHandler.h']) expect([q, (await find(q)).map((h) => h.fileId)]).toEqual([q, [fileId]])
    expect((await find('DatePicker nothing', 'any')).map((h) => h.fileId)).toEqual([fileId])
    const [hit] = await find('DatePicker')
    expect(hit!.snippet).toBe(text)
    const read = await t.db.withOrg(f.orgA.id, (tx) => knowledgeFileText(tx, fileId), { userId: owner })
    expect(read!.markdown).toContain(text)
    expect(read!.markdown).not.toContain('\u001F')
    const [stored] = await t.admin`select text from knowledge_chunks where file_id = ${fileId}`
    expect(stored.text).toContain('<\u001FDatePicker>')
  })

  test('a number of thousands is found however the question and the file write it', async () => {
    const owner = f.people.owner.userId
    const file = async (name: string, text: string) => {
      const [row] = await t.admin`
        insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
        values (gen_random_uuid(), ${f.orgA.id}, ${f.project.id}, ${name}, 'note', 1, 'ready', ${owner}) returning id`
      const fileId = row.id as string
      await t.db.withOrg(f.orgA.id, (tx) => replaceChunks(tx, { fileId, version: 1, projectId: f.project.id, chunks: [{ ordinal: 0, headingPath: [], headingText: '', text }] }), { userId: owner })
      return name
    }
    const same = [
      await file('plain.md', 'The gateway takes at most 1200 calls a second.'),
      await file('comma.md', 'The gateway takes at most 1,200 calls a second.'),
      await file('point.md', 'The gateway takes at most 1.200 calls a second.'),
      await file('space.md', 'The gateway takes at most 1 200 calls a second.'),
    ].sort()
    await file('other.md', 'The gateway takes at most 12000 calls, 1 of them in 200 seconds.')
    const retriever = createPgKnowledgeRetriever()
    const editor = f.people.editor.userId
    const find = async (query: string, match?: 'any') =>
      [...new Set((await t.db.withOrg(f.orgA.id, (tx) => retriever.search(tx, { projectId: f.project.id, viewerId: editor, query, limit: 20, ...(match ? { match } : {}) }), { userId: editor })).map((h) => h.name))].sort()
    for (const q of ['1200', '1,200', '1.200', "1'200", 'gateway 1,200 calls', '"at most 1200 calls"', '"at most 1,200 calls"', '"1 200 calls"']) expect([q, await find(q)]).toEqual([q, same])
    // any of the words: the parts of `1,200` alone may find more, never less
    for (const q of ['1200', '1,200', '1.200']) expect([q, (await find(q, 'any')).filter((name) => same.includes(name))]).toEqual([q, same])
    expect(await find('12,000')).toEqual(['other.md'])
  })
})
