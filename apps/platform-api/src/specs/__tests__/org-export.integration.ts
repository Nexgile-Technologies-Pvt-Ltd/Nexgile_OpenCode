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
import { objectsPart } from '../../privacy/export-job.ts'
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
  const notes: string[] = []
  const add = (path: string, text: string) => {
    expect({ path, twice: path in files }).toEqual({ path, twice: false })
    files[path] = text
  }
  const ctx = {
    kind: 'org',
    orgId,
    userId,
    db: t.db,
    now: new Date(),
    deps: { objects: { classes: { knowledge: { retentionDays: null }, knowledge_recording: { retentionDays: null } }, read: async (_org: string, id: string) => new Response(`bytes of ${id}`).body } },
    note: (part: string, text: string) => void notes.push(text),
    archive: { addText: add, addStream: async (path: string, body: ReadableStream<Uint8Array>) => add(path, await new Response(body).text()) },
    count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
    signal: new AbortController().signal,
  } as unknown as ExportPartContext
  await specsOrgPart(ctx)
  await tablesPart(ctx)
  await objectsPart(ctx)
  const rows = (table: string): Row[] => files[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)
  return { files, counts, notes, rows, text: Object.values(files).join('\n') }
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

  test('QAL-4: what a project chose for itself, its folders of code, who made a phase and until when a quoted passage holds', async () => {
    const third = await f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name: 'Countries', key: 'LANDS', description: '', visibility: 'private' }), f.people.owner.userId)
    const chosen = {
      kind: 'project', former_keys: ['LAND', 'COUNTRY'], settings: { writingStandard: 'sentence' }, time_zone: 'Europe/Berlin', places_word: 'countries', scope_settings: { mustShare: 55 },
      standards_kinds: ['web'], release_policy: { openPoints: 'warn' }, figma_ready_only: true, drift_checks: 'off', drift_conclusion_on_difference: 'failure', drift_comment: false,
      drift_fork_prs: true, drift_second_after_days: 3, drift_admins_after_days: 7, drift_settings_updated_by: f.people.owner.userId, new_code_weekly: false, new_code_alert_files: 12, new_code_alert_days: 9,
    }
    const names = Object.keys(chosen).join(', ')
    await t.admin.unsafe(`update spec_projects p set (${names}) = (select ${names} from jsonb_populate_record(null::spec_projects, $1::text::jsonb)) where p.id = $2`, [JSON.stringify(chosen), third.id])
    const repository = { code_folders: [{ folder: 'vendor', use: 'left_out' }], code_areas: ['src/tax'], code_page: 'ibm273', agent_reads: 'kept_open' }
    const phaseId = Bun.randomUUIDv7()
    const [open, closed] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const QUOTED = { quote: 'Goods go back within 14 days.', quote_sha256: 'ab'.repeat(32) }
    const passage = { valid_from: '2026-01-01', valid_to: '2026-12-31', valid_set_at: '2026-12-01T10:00:00.000Z', valid_set_by: f.people.owner.userId, said_by: f.people.admin.userId, said_at: '2026-11-30T09:00:00.000Z', passage_removed_at: null }
    await t.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      await tx`
        insert into spec_project_repositories (id, org_id, project_id, git_repository_id, code_folders, code_areas, code_page, agent_reads)
        values (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${third.id}, ${Bun.randomUUIDv7()}, ${JSON.stringify(repository.code_folders)}::text::jsonb, ${JSON.stringify(repository.code_areas)}::text::jsonb, ${repository.code_page}, ${repository.agent_reads})`
      await tx`insert into spec_project_phases (id, org_id, project_id, name, position, created_by) values (${phaseId}, ${f.orgA.id}, ${third.id}, 'First countries', 9, ${f.people.admin.userId})`
      // a passage of a file that nobody can open says no more than that it is there
      for (const [id, fileId] of [[open, null], [closed, Bun.randomUUIDv7()]] as const) {
        await tx`
          insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, file_id, url, label, quote, quote_sha256, origin, source, activated_at, valid_from, valid_to, valid_set_at, valid_set_by, said_by, said_at)
          values (${id}, ${f.orgA.id}, ${third.id}, ${Bun.randomUUIDv7()}, 'R1', ${fileId ? 'knowledge' : 'web'}, ${fileId}, ${fileId ? null : 'https://zwickel.test/law'}, 'The law', ${QUOTED.quote}, ${QUOTED.quote_sha256}, 'named', 'person', now(),
            ${passage.valid_from}, ${passage.valid_to}, ${passage.valid_set_at}, ${passage.valid_set_by}, ${passage.said_by}, ${passage.said_at})`
        await tx`
          insert into open_point_sides (id, org_id, project_id, point_id, position, kind, file_id, label, quote, quote_sha256)
          values (${id}, ${f.orgA.id}, ${third.id}, ${Bun.randomUUIDv7()}, 1, ${fileId ? 'knowledge' : 'web'}, ${fileId}, 'The law', ${QUOTED.quote}, ${QUOTED.quote_sha256})`
      }
    })

    const out = await exported(f.orgA.id, f.people.owner.userId)
    expect(out.rows('spec_projects').find((p) => p.id === third.id)).toMatchObject(chosen)
    expect(out.rows('spec_project_repositories').find((r) => r.project_id === third.id)).toMatchObject(repository)
    expect(out.rows('spec_project_phases').find((p) => p.id === phaseId)).toMatchObject({ name: 'First countries', created_by: f.people.admin.userId })
    expect(out.rows('requirement_sources').find((s) => s.id === open)).toMatchObject({ label: 'The law', ...QUOTED, ...passage })
    expect(out.rows('requirement_sources').find((s) => s.id === closed)).toMatchObject({ label: null, quote: null, quote_sha256: null, ...passage, valid_from: null, valid_to: null })
    expect(out.rows('open_point_sides').find((s) => s.id === open)).toMatchObject({ label: 'The law', ...QUOTED })
    expect(out.rows('open_point_sides').find((s) => s.id === closed)).toMatchObject({ label: null, quote: null, quote_sha256: null })
  })

  test('QAL-4: a drawing that somebody kept is there; one that an agent made and nobody kept yet is not', async () => {
    const at = await f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name: 'Drawn', key: 'DRAWN', description: '', visibility: 'private' }), f.people.owner.userId)
    const [kept, tried] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    for (const [id, title, keptAt] of [[kept, 'The basket', new Date()], [tried, 'A first try', null]] as const) {
      await t.admin`insert into spec_drawings (id, org_id, project_id, kind, title, created_by, created_at, updated_at) values (${id}, ${f.orgA.id}, ${at.id}, 'clickable', ${title}, ${f.people.owner.userId}, now(), now())`
      await t.admin`insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, made_at, kept_at) values (${f.orgA.id}, ${id}, 1, ${`<p>${title}</p>`}, true, now(), ${keptAt})`
    }
    const out = await exported(f.orgA.id, f.people.owner.userId)
    expect(out.rows('spec_drawings').filter((d) => d.project_id === at.id)).toMatchObject([{ id: kept, title: 'The basket' }])
    expect(out.rows('spec_drawing_versions').filter((v) => v.drawing_id === kept || v.drawing_id === tried)).toMatchObject([{ drawing_id: kept, html: '<p>The basket</p>' }])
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

  test('SCP-2: a file that is kept to named people is in the export of none but them: its page, its versions, its bytes and what is quoted from it', async () => {
    const { owner, admin } = { owner: f.people.owner.userId, admin: f.people.orgAdmin.userId }
    const said = 'The penalty is two hundred thousand a day'
    const documentId = await addDocument('knowledge', 'contract', `# Contract\n\n${said}.\n`)
    const fileId = Bun.randomUUIDv7()
    await t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, document_id) values (${fileId}, ${f.orgA.id}, ${f.project.id}, 'Vogelsang contract.md', 'note', 'ready', ${documentId})`
    const objects: Record<string, string> = {}
    for (const [version, kind] of (['knowledge', 'knowledge_recording'] as const).entries()) {
      const id = Bun.randomUUIDv7()
      objects[kind] = id
      await t.admin`
        insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, state, ready_at)
        values (${id}, ${f.orgA.id}, ${kind}, 'objects', ${`${f.orgA.id}/${id}`}, ${`knowledge_file:${fileId}`}, 'Vogelsang contract.pdf', 'application/pdf', 9, 'ready', now())`
      if (kind === 'knowledge_recording') {
        await t.admin`insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes, agreed_by, seconds, finished_at, object_id) values (${f.orgA.id}, ${fileId}, 1, 'audio/mpeg', 9, ${admin}, 60, now(), ${id})`
      }
      if (kind === 'knowledge') {
        await t.admin`insert into knowledge_versions (org_id, file_id, version, object_id, sha256, size_bytes, content_type) values (${f.orgA.id}, ${fileId}, ${version + 1}, ${id}, ${sha('contract')}, 9, 'application/pdf')`
      }
    }
    const [requirements] = (await t.admin`select id from spec_documents where spec_id = ${f.spec.id} and kind = 'requirements'`) as Array<{ id: string }>
    const sourceId = Bun.randomUUIDv7()
    await t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, file_id, file_version, label, quote, quote_sha256, origin, source, activated_at)
      values (${sourceId}, ${f.orgA.id}, ${f.project.id}, ${requirements!.id}, 'requirement-1', 'knowledge', ${fileId}, 1, 'Vogelsang contract.md', ${said}, ${sha(said)}, 'named', 'person', now())`
    const listId = Bun.randomUUIDv7()
    await t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${listId}, ${f.orgA.id}, ${f.project.id}, 'Vogelsang', 'contract', true, array[${fileId}]::uuid[])`
    await t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${f.orgA.id}, ${listId}, ${admin})`
    // a release that was frozen: its record holds the controls of every list, with their words
    const releaseId = Bun.randomUUIDv7()
    const openList = Bun.randomUUIDv7()
    await t.admin`
      insert into spec_releases (id, org_id, project_id, name, kind, state, frozen_at, counts, specs_root, steering_root)
      values (${releaseId}, ${f.orgA.id}, ${f.project.id}, 'Spring', 'release', 'frozen', now(), '{}', '.nexgile/specs', '.nexgile/steering')`
    const lists = [{ id: openList, name: 'Everybody reads this', isLimited: false }, { id: listId, name: 'Vogelsang', isLimited: true }]
    const controls = [{ listId, id: Bun.randomUUIDv7(), text: `${said}, says the record` }, { listId: openList, id: Bun.randomUUIDv7(), text: 'A control that everybody may read' }]
    for (const [section, entries] of Object.entries({ controlLists: lists, controls, workItems: [{ id: Bun.randomUUIDv7(), key: 'NEX-1' }] })) {
      await t.admin`insert into spec_release_records (org_id, release_id, section, part, entries) values (${f.orgA.id}, ${releaseId}, ${section}, 0, (${{ v: entries }}::jsonb) -> 'v')`
    }

    // the project's own Owner is not on the list, the Admin is
    const [theirs, hers] = [await exported(f.orgA.id, owner), await exported(f.orgA.id, admin)]
    expect({ said: theirs.text.includes(said), named: /Vogelsang/.test(theirs.text), files: Object.keys(theirs.files).filter((p) => p.includes(objects.knowledge!) || p.includes(objects.knowledge_recording!)) }).toEqual({ said: false, named: false, files: [] })
    expect(theirs.rows('requirement_sources').find((s) => s.id === sourceId)).toMatchObject({ file_id: fileId, label: null, quote: null })
    expect(theirs.notes).toEqual(expect.arrayContaining([expect.stringMatching(/^knowledge files not included: 2 .*named people/)]))
    const recorded = (out: typeof theirs) => Object.fromEntries(out.rows('spec_release_records').map((r) => [r.section, (r.entries as Row[]).map((e) => e.name ?? e.text ?? e.key)]))
    expect(recorded(theirs)).toEqual({ controlLists: ['Everybody reads this'], controls: ['A control that everybody may read'], workItems: ['NEX-1'] })
    expect(recorded(hers)).toEqual({ controlLists: lists.map((l) => l.name), controls: controls.map((c) => c.text), workItems: ['NEX-1'] })
    expect(hers.rows('spec_documents').some((d) => d.id === documentId)).toBe(true)
    expect(hers.rows('requirement_sources').find((s) => s.id === sourceId)).toMatchObject({ label: 'Vogelsang contract.md', quote: said })
    expect(Object.keys(hers.files).filter((p) => p.endsWith('contract.pdf'))).toHaveLength(2)
  })
})
