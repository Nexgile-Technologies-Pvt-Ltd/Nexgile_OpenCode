/**
 * The specs of an organisation in its export (SPC-13, #1132) against PostgreSQL: every live document of a project is a
 * file where a repository has it, more specs than one page reads, an archived project's too; each specs table is in
 * `tables/` with the rows of the organisation only; a credential in a text is masked; and a knowledge document that the
 * person who asked may not open is left out, with what is quoted from it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { SPEC_TABLE_FILES } from '../../privacy/export-spec-tables.ts'
import { tablesPart } from '../../privacy/export-tables.ts'
import { SPECS_EXPORT_PAGE, specsOrgPart } from '../org-export.ts'
import { createProject, createSpec } from '../store.ts'
import { createWorkItemsFixture, type WorkItemsFixture } from '../work-items/__tests__/fixtures.ts'
import { createSpecsFixture, type SpecsFixture } from './fixtures.ts'

setDefaultTimeout(60_000)

type Row = Record<string, unknown>

let t: PlatformTestDb
let f: SpecsFixture
let items: WorkItemsFixture
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

/** Built from parts, so the repository holds none. */
const TOKEN = `ghp_${'M4rv1nP4'.repeat(4)}`
const CLOSED = 'Salaries are paid on the 25th'

/** What both parts write for `orgId`, asked for by `userId`. */
async function exported(orgId: string, userId: string) {
  const files: Record<string, string> = {}
  const counts: Record<string, number> = {}
  const add = (path: string, text: string) => {
    expect({ path, twice: path in files }).toEqual({ path, twice: false })
    files[path] = text
  }
  const ctx = {
    kind: 'org',
    orgId,
    userId,
    db: t.db,
    archive: { addText: add, addStream: async (path: string, body: ReadableStream<Uint8Array>) => add(path, await new Response(body).text()) },
    count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
    signal: new AbortController().signal,
  } as unknown as ExportPartContext
  await specsOrgPart(ctx)
  await tablesPart(ctx)
  const rows = (table: string): Row[] => files[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)
  return { files, counts, rows, text: Object.values(files).join('\n') }
}

async function addDocument(kind: string, name: string, markdown: string, more: { specId?: string; exportPath?: string } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  await t.admin`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, export_path)
    values (${id}, ${f.orgA.id}, ${f.project.id}, ${more.specId ?? null}, ${kind}, ${name}, ${name}, ${markdown}, ${sha(markdown)}, ${markdown.length}, ${more.exportPath ?? null})`
  return id
}

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  items = await createWorkItemsFixture(t.db, f)
})

afterAll(async () => {
  await t?.drop()
})

describe('the specs of an organisation in its export', () => {
  test('each live document is the file a repository gets; the tables hold the rows of this organisation only', async () => {
    const [requirements] = (await t.admin`select id, markdown from spec_documents where spec_id = ${f.spec.id} and kind = 'requirements'`) as Array<{ id: string; markdown: string }>
    await addDocument('steering', 'tech', `# Tech\n\nThe deploy key is ${TOKEN}.\n`)
    await addDocument('system_design', 'overview', '# Overview\n', { exportPath: 'docs/../docs/Architecture overview.md' })
    await addDocument('feature', 'sign-in', '# Sign in\n')
    await addDocument('contract', 'login.yaml', 'openapi: 3.1.0\n', { specId: f.spec.id })
    const threadId = Bun.randomUUIDv7()
    await t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by) values (${threadId}, ${f.orgA.id}, ${f.project.id}, ${requirements!.id}, '{"type":"document"}'::jsonb, ${f.people.owner.userId})`
    await t.admin`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body) values (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${threadId}, ${f.people.owner.userId}, 'person', 'Which email?')`
    const theirs = await f.inB((tx) => createProject(tx, f.ctx, f.people.outsider, { name: 'Of somebody else', key: 'ELSE', description: '', visibility: 'private' }))

    const out = await exported(f.orgA.id, f.people.owner.userId)
    const at = `specs/${f.project.key}/repository`
    const spec = `${at}/nexgile/specs/${f.spec.slug}`
    expect(out.files[`${spec}/requirements.md`]).toBe(requirements!.markdown)
    expect(out.files[`${spec}/tasks.md`]).toContain('Create the User model')
    expect(out.files[`${spec}/api/login.yaml`]).toBe('openapi: 3.1.0\n')
    expect(JSON.parse(out.files[`${spec}/workflow.json`]!)).toBeObject()
    expect(out.files[`${at}/nexgile/features/sign-in.md`]).toBe('# Sign in\n')
    // a path somebody typed never leaves the folder
    expect(Object.keys(out.files).find((p) => p.endsWith('Architecture_overview.md'))).toBe(`${at}/docs/_../docs/Architecture_overview.md`)
    expect(out.files[`${at}/nexgile/steering/tech.md`]).toContain('The deploy key is ')
    expect(out.text).not.toContain(TOKEN)

    expect(out.rows('spec_projects').map((p) => p.key)).toEqual([f.project.key])
    expect(out.text).not.toContain(theirs.id)
    expect(out.rows('work_items').map((i) => i.title)).toContain(items.byTask['2.1'].title)
    expect(out.rows('spec_comments').map((c) => c.body)).toEqual(['Which email?'])
    const live = (await t.admin`select count(*)::int as n from spec_documents where org_id = ${f.orgA.id}`) as Array<{ n: number }>
    expect(out.rows('spec_documents')).toHaveLength(live[0]!.n)
    for (const [table, file] of Object.entries(SPEC_TABLE_FILES)) {
      expect({ table, counted: out.counts[`tables.${table}`] }).toEqual({ table, counted: out.rows(table).length })
      for (const row of out.rows(table)) {
        expect({ table, keys: Object.keys(row) }).toEqual({ table, keys: [...file.columns] })
        if ('org_id' in row) expect(row.org_id).toBe(f.orgA.id)
      }
    }
  })

  test('more specs and documents than one page reads, and an archived project, are all there', async () => {
    const many = SPECS_EXPORT_PAGE + 3
    const second = await f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name: 'The old shop', key: 'OLDER', description: '', visibility: 'private' }), f.people.owner.userId)
    const slugs: string[] = []
    for (let i = 0; i < many; i++) {
      const { spec } = await f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, second.id, { name: `Report ${String(i).padStart(2, '0')}`, type: 'feature', description: '' }), f.people.owner.userId)
      slugs.push(spec.slug)
    }
    const gone = slugs.pop()!
    await t.admin`update specs set deleted_at = now() where project_id = ${second.id} and slug = ${gone}`
    await t.admin`update spec_projects set archived_at = now() where id = ${second.id}`
    for (let i = 0; i < many; i++) await addDocument('feature', `part-${i}`, `# Part ${i}\n`)

    const out = await exported(f.orgA.id, f.people.owner.userId)
    const found = Object.keys(out.files).flatMap((p) => /^specs\/OLDER\/repository\/nexgile\/specs\/([^/]+)\/requirements\.md$/.exec(p)?.[1] ?? [])
    expect(found.sort()).toEqual(slugs.sort())
    expect(Object.keys(out.files).filter((p) => p.includes('/features/part-'))).toHaveLength(many)
    // the deleted one is in the tables, until it is purged
    expect(out.rows('specs').find((s) => s.slug === gone)).toMatchObject({ deleted_at: expect.any(String) })
    // a page of documents is shorter than the table: none is left out, none is there twice
    const ids = out.rows('spec_documents').map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
    const all = (await t.admin`select count(*)::int as n from spec_documents where org_id = ${f.orgA.id}`) as Array<{ n: number }>
    expect(ids).toHaveLength(all[0]!.n)
  })

  test('SRC-6: a knowledge document the person may not open is left out, with its versions and the words quoted from it', async () => {
    const documentId = await addDocument('knowledge', 'payroll', `# Payroll\n\n${CLOSED}.\n`)
    const fileId = Bun.randomUUIDv7()
    await t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, document_id) values (${fileId}, ${f.orgA.id}, ${f.project.id}, 'Payroll.md', 'note', 'ready', ${documentId})`
    await t.admin`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, revision, size_bytes)
      values (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${documentId}, ${f.project.id}, 'auto', ${`${CLOSED}, or the day before`}, ${sha(`${CLOSED}, or the day before`)}, 1, 60)`
    const [requirements] = (await t.admin`select id from spec_documents where spec_id = ${f.spec.id} and kind = 'requirements'`) as Array<{ id: string }>
    const sourceId = Bun.randomUUIDv7()
    await t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, file_id, file_version, label, quote, quote_sha256, origin, source, activated_at)
      values (${sourceId}, ${f.orgA.id}, ${f.project.id}, ${requirements!.id}, 'requirement-1', 'knowledge', ${fileId}, 1, 'Payroll.md', ${CLOSED}, ${sha(CLOSED)}, 'named', 'person', now())`

    const open = await exported(f.orgA.id, f.people.owner.userId)
    expect(open.rows('spec_documents').some((d) => d.id === documentId)).toBe(true)
    expect(open.rows('spec_document_versions').some((v) => v.document_id === documentId)).toBe(true)
    expect(open.rows('requirement_sources').find((s) => s.id === sourceId)).toMatchObject({ label: 'Payroll.md', quote: CLOSED })

    await t.admin`update knowledge_files set access_state = 'unknown' where id = ${fileId}`
    const closed = await exported(f.orgA.id, f.people.owner.userId)
    expect(closed.text).not.toContain(CLOSED)
    expect(closed.rows('spec_documents').some((d) => d.id === documentId)).toBe(false)
    expect(closed.rows('requirement_sources').find((s) => s.id === sourceId)).toMatchObject({ file_id: fileId, label: null, quote: null })
  })
})
