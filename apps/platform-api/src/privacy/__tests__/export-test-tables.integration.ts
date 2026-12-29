/**
 * QAL-4 (#2107): the tests, bugs, test data and agent runs of an organisation in its export, against PostgreSQL. Every table gets rows with
 * words of their own, and each word is looked for in the file of its table; a page of one row and a page of all give the same rows; what is
 * of another organisation, restricted, a key or in a file that the person may not open is not there.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createProject } from '../../specs/store.ts'
import { createWorkItemsFixture } from '../../specs/work-items/__tests__/fixtures.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { testsPersonalPart } from '../../testing/privacy.ts'
import { objectsPart, type ExportPartContext } from '../export-job.ts'
import { tablesPart } from '../export-tables.ts'
import { TEST_TABLE_FILES } from '../export-test-tables.ts'

setDefaultTimeout(120_000)

type Row = Record<string, unknown>

let t: PlatformTestDb
let f: SpecsFixture

const id = () => Bun.randomUUIDv7()
const COMMIT = 'a'.repeat(40)
const HASH = 'b'.repeat(64)
const AT = '2026-12-29T10:00:00.000Z'
/** Built from parts, so the repository holds none. */
const TOKEN = `ghp_${'M4rv1nP4'.repeat(4)}`
/** A word that is nowhere else: the table and the column, and whose organisation. */
const word = (whose: string, where: string) => `${whose} ${where} Quittenbrot`

/** One row for each table, every text a person or an agent wrote with a word of its own. */
function rowsOf(whose: string, o: { orgId: string; projectId: string; userId: string; repositoryId: string; workspaceId: string }): Record<string, Row> {
  const w = (where: string) => word(whose, where)
  const { projectId: project_id, userId } = o
  const [caseId, runId, executionId, bugId, setId, itemId, specId, aiSet, standardId, ruleId, cloudRun, filmId] = Array.from({ length: 12 }, id)
  const steps = (where: string) => [{ action: w(`${where}.action`), expected: w(`${where}.expected`) }]
  return {
    test_cases: { id: caseId, project_id, number: 1, title: w('case.title'), description: w('case.description'), preconditions: w('case.preconditions'), steps: steps('case.steps'), status: 'active', source: 'person', created_by: userId, variant_mark: { kind: 'only', codes: ['AT'] } },
    test_case_labels: { case_id: caseId, label_id: id() },
    test_case_work_items: { case_id: caseId, work_item_id: itemId },
    test_case_criteria: { case_id: caseId, spec_id: specId, criterion_id: '1.1', criterion_key: 'key-1' },
    test_case_item_lines: { case_id: caseId, work_item_id: itemId, line_key: 'line-1', words_key: 'words-1' },
    test_case_rules: { id: id(), project_id, case_id: caseId, rule_id: id(), status: 'accepted', reason: w('case_rule.reason'), source: 'agent', created_by: userId, decided_by: userId, decided_at: AT },
    test_case_origins: { case_id: caseId, project_id, tool: 'testrail', tool_name: 'TestRail', external_key: w('origin.key'), folder: w('origin.folder'), refs: 'REQ-1', imported: { title: HASH }, import_id: id(), imported_by: userId, first_imported_at: AT, imported_at: AT },
    test_case_import_tools: { project_id, tool: 'testrail', tool_name: 'TestRail', mapping: { title: w('import.heading') }, imported_by: userId, imported_at: AT },
    test_case_events: { id: id(), project_id, case_id: caseId, actor_user_id: userId, source: 'person', field: 'title', old: w('case_event.old'), new: w('case_event.new'), at: AT },
    test_runs: { id: runId, project_id, name: w('run.name'), environment: w('run.environment'), status: 'in_progress', started_at: AT, owner_id: userId, created_by: userId, system: 'other', system_name: w('run.system'), variant: ['AT'] },
    test_executions: { id: executionId, project_id, run_id: runId, case_id: caseId, case_number: 1, case_version: 1, case_title: w('execution.title'), case_preconditions: w('execution.preconditions'), case_steps: steps('execution.steps'), tester_id: userId, result: 'fail', comment: w('execution.comment'), started_at: AT, finished_at: AT, recorded_by: userId, recorded_source: 'person' },
    test_execution_events: { id: id(), project_id, run_id: runId, execution_id: executionId, actor_user_id: userId, source: 'person', field: 'result', old: 'untested', new: w('execution_event.new'), at: AT },
    test_agent_runs: { id: id(), project_id, run_id: runId, status: 'finished', environment_url: 'https://shop.example.test/', notes: w('agent_run.notes'), execution_ids: [executionId], max_cost_usd: 5, started_by: userId, finished_at: AT },
    test_bugs: { id: bugId, project_id, number: 1, title: w('bug.title'), description: w('bug.description'), status: 'declined', declined_reason: w('bug.declined'), assignee_id: userId, reporter_id: userId, run_id: runId, execution_id: executionId, case_id: caseId, source: 'person', created_by: userId },
    test_bug_work_items: { project_id, bug_id: bugId, work_item_id: itemId, work_item_number: 1, origin: 'linked', linked_by: userId },
    test_bug_cases: { project_id, bug_id: bugId, case_id: caseId, origin: 'created', linked_by: userId },
    test_bug_events: { id: id(), project_id, bug_id: bugId, actor_user_id: userId, source: 'person', field: 'title', old: w('bug_event.old'), new: w('bug_event.new'), at: AT },
    test_comments: { id: id(), project_id, target_type: 'test_case', target_id: caseId, author_user_id: userId, source: 'person', body: w('test_comment.body'), mentions: [userId] },
    test_data_sets: { id: setId, project_id, name: w('data.name'), way: 'made_up', state: 'ready', used_by: 'project', plan: { note: w('data.plan') }, seed: 'seed-1', created_by: userId, kept_by: userId, kept_at: AT },
    test_data_tables: { set_id: setId, position: 0, project_id, name: w('data_table.name'), columns: [w('data_table.column')], row_count: 3, size_bytes: 0, marks: [], cases: [{ row: 0, text: w('data_table.case') }] },
    test_case_data: { case_id: caseId, set_id: setId, table_position: 0, row_number: 2, project_id, position: 0, added_by: userId },
    ai_test_sets: { id: aiSet, project_id, name: w('ai_set.name'), version: 1 },
    ai_test_set_versions: { set_id: aiSet, version: 1, cases: 1, hidden: 0, imported_by: userId },
    ai_test_set_cases: { set_id: aiSet, version: 1, position: 1, group_name: w('ai_case.group'), input: w('ai_case.input'), expected: w('ai_case.expected'), rules: w('ai_case.rules') },
    ai_test_results: { id: id(), set_id: aiSet, version: 1, model: w('ai_result.model'), ran_on: '2026-12-28', cases: 1, correct: 1, groups: [{ name: w('ai_result.group'), cases: 1, correct: 1 }], outcomes: 'r', created_by: userId },
    ai_target_cases: { set_id: aiSet, case_id: caseId, spec_id: specId, criterion_id: '1.1', kind: 'right' },
    work_item_ticks: { work_item_id: itemId, criterion: '', words_key: 'words-1', ticked_by: userId },
    work_item_context_links: { id: id(), project_id, item_id: itemId, kind: 'theme', theme_id: id(), created_by: userId },
    work_item_requirement_words: { work_item_id: itemId, spec_id: specId, criterion_id: '1.1', words: w('agreed.words'), is_begun: true, told: HASH },
    work_item_label_starts: { id: id(), project_id, automation_id: id(), item_id: itemId, activity_id: 4711, label: w('start.label'), asked_by: userId, state: 'refused', reason: 'no_acceptance', details: { missing: [w('start.missing')] }, asked_at: AT },
    work_item_status_proposals: { id: id(), job_id: id(), work_item_id: itemId, item_version: 1, proposed_status: 'done', verdict: 'done', evidence: w('proposal.evidence'), base_commit: COMMIT, state: 'accepted', decided_by: userId, decided_at: AT },
    // a task of an automation: it has a title and a prompt, and no work item
    work_item_runs: { id: cloudRun, project_id, workspace_id: o.workspaceId, repository_id: o.repositoryId, requested_by: userId, source: 'person', budget_usd: 5.5, mode: 'code', open_pull_request: true, status: 'failed', status_sync: 'on', sync_key: w('SECRET.sync_key'), error_code: 'lost', error_message: w('cloud_run.error'), finished_at: AT, task_title: w('cloud_run.title'), task_prompt: w('SECRET.task_prompt'), story_title: w('cloud_run.story') },
    work_item_run_items: { run_id: cloudRun, item_id: itemId, position: 1 },
    work_item_run_steps: { run_id: cloudRun, round: 1, step: 'build', state: 'done', seconds: 12, summary: w('step.summary'), numbers: { files: 2 }, cost_usd: 0.25, left_over: { findings: [w('step.left_over')] }, told_key: 'told-1' },
    work_item_run_tries: { run_id: cloudRun, round: 1, time: 1, state: 'tried', kind: 'web', why: w('try.why'), lines: [{ text: w('try.line') }], extras: [{ text: w('try.extra') }], phone: false, refused: [], tried_at: AT, told_key: 'told-2' },
    work_item_run_films: { id: filmId, run_id: cloudRun, round: 1, time: 1, tried_at: AT, width: 1280, height: 720, steps: [{ text: w('film.step') }], picture_token: `${whose}-SECRET-picture-token-${filmId}` },
    work_item_run_film_pictures: { film_id: filmId, place: 0, line: 1 },
    design_standard_settings: { enabled: true, enabled_at: AT, daily_cost_usd: 2, kinds: [w('standards.kind')], updated_by: userId },
    design_standards: { id: standardId, file_id: id(), owner_id: userId, status: 'ready', file_version: 1, problems: [], created_by: userId },
    design_standard_rules: { id: ruleId, standard_id: standardId, number: '1.1', position: 0, text: w('standard_rule.text'), level: 'must', level_set: true, kinds: [w('standard_rule.kind')], owner_id: userId, revision: 1, changed_at: AT },
    design_standard_exceptions: { id: id(), project_id, rule_id: ruleId, reason: w('exception.reason'), until: '2027-01-31', state: 'approved', requested_by: userId, requested_at: AT, decided_by: userId, decided_at: AT, note: w('exception.note') },
    release_fixes: { id: id(), project_id, repository_id: id(), branch: w('fix.branch').replaceAll(' ', '-'), commit_sha: COMMIT, change_key: HASH, places: [{ path: w('fix.path') }], answer: 'missing', main_commit: COMMIT, found_at: AT, outcome: 'not_needed', closed_at: AT, closed_by: userId, close_reason: w('fix.reason') },
    urgent_fixes: { id: id(), project_id, body: w('urgent.body'), origin: 'person', recorded_by: userId, recorded_at: AT, owner_user_id: userId, due_on: '2027-01-05', draft: { rules: [w('urgent.draft')] }, state: 'done', closed_at: AT, closed_by: userId, no_test_reason: w('urgent.no_test'), close_note: w('urgent.note') },
    uncovered_code: { id: id(), project_id, repository_id: id(), folder: w('uncovered.folder'), files: [w('uncovered.file')], more_files: 0, first_commit: COMMIT, first_seen_at: AT, last_added_at: AT, left_out_at: AT, left_out_by: userId, left_out_reason: w('uncovered.reason') },
    spec_security_contacts: { project_id, user_id: userId, added_by: userId },
  }
}

/** The columns of a table's key without `org_id`, in its order. */
const keysOf = async (table: string): Promise<Array<{ name: string; type: string }>> =>
  (await t.admin`
    select a.attname as name, format_type(a.atttypid, a.atttypmod) as type
    from pg_constraint k cross join lateral unnest(k.conkey) with ordinality as c(num, i) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = c.num
    where k.contype = 'p' and k.conrelid = ${table}::regclass and a.attname <> 'org_id' order by c.i`) as Array<{ name: string; type: string }>

const other = (value: unknown, type: string, n: number) => (type === 'uuid' ? id() : type === 'text' ? `${String(value)}${n}` : Number(value) + n)
const STEPS = ['build', 'tests', 'try']

/** The row again under other keys: two that differ in the last column of the key only, and one that differs in the first. */
async function severalOf(table: string, row: Row): Promise<Row[]> {
  const keys = await keysOf(table)
  if (keys.length === 0) return [row]
  const [first, last] = [keys[0]!, keys.at(-1)!]
  const again = (key: { name: string; type: string }, n: number): Row => ({
    ...row,
    // what may be there only once in a project
    ...('number' in row && typeof row.number === 'number' && { number: row.number + n }),
    ...(table === 'design_standard_rules' && { number: `1.${n + 1}` }),
    ...('external_key' in row && { external_key: `${String(row.external_key)} ${n}` }),
    ...(table.endsWith('_sets') && { name: `${String(row.name)} ${n}` }),
    ...(table === 'uncovered_code' && { folder: `${String(row.folder)} ${n}` }),
    ...('file_id' in row && { file_id: id() }),
    ...('job_id' in row && { job_id: id() }),
    ...('theme_id' in row && { theme_id: id() }),
    ...('picture_token' in row && { picture_token: `${String(row.picture_token)}-${n}`, run_id: id() }),
    ...('activity_id' in row && { activity_id: 4711 + n }),
    ...('rule_id' in row && { rule_id: id() }),
    ...('repository_id' in row && { repository_id: id() }),
    ...('criterion_id' in row && 'kind' in row && { criterion_id: `1.${n + 1}` }),
    ...('run_id' in row && 'case_steps' in row && { run_id: id() }),
    [key.name]: key.name === 'step' ? STEPS[n] : other(row[key.name], key.type, n),
  })
  return [row, again(last, 1), again(last, 2), again(first, 3)]
}

/** Written past the foreign keys: this test is about what is read, and many of these rows would need an agent, a repository or a file store. */
async function put(table: string, orgId: string, row: Row): Promise<void> {
  const times = (await t.admin`
    select column_name as name from information_schema.columns
    where table_schema = 'public' and table_name = ${table} and is_nullable = 'NO' and column_default is null and data_type = 'timestamp with time zone'`) as Array<{ name: string }>
  const all: Row = { ...Object.fromEntries(times.map((c) => [c.name, AT])), ...row, org_id: orgId }
  const names = Object.keys(all).map((c) => `"${c}"`).join(', ')
  await t.admin.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(all)])
  })
}

/** The files of `orgId`, asked for by `userId`. */
async function exported(orgId: string, userId: string) {
  const files: Record<string, string> = {}
  const counts: Record<string, number> = {}
  const ctx = {
    kind: 'org',
    orgId,
    userId,
    db: t.db,
    archive: { addStream: async (path: string, body: ReadableStream<Uint8Array>) => void (files[path] = await new Response(body).text()) },
    count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
    note: () => {},
    signal: new AbortController().signal,
  } as unknown as ExportPartContext
  await tablesPart(ctx)
  const rows = (table: string): Row[] => files[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)
  return { files, counts, rows, text: Object.values(files).join('\n') }
}

/** Every word of a row, also those inside of a list or an object. */
const wordsIn = (value: unknown): string[] =>
  typeof value === 'string' ? (value.includes('Quittenbrot') ? [value] : []) : value && typeof value === 'object' ? Object.values(value).flatMap(wordsIn) : []

let mine: Record<string, Row[]>
let theirs: Record<string, Row>

async function knowledgeFile(orgId: string, fileId: unknown, access: 'open' | 'unknown') {
  await t.admin`insert into knowledge_files (id, org_id, name, kind, status) values (${fileId as string}, ${orgId}, ${`Standard ${String(fileId)}.md`}, 'note', 'ready')`
  if (access !== 'open') await t.admin`update knowledge_files set access_state = ${access} where id = ${fileId as string}`
}

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  const inB = await f.inB((tx) => createProject(tx, f.ctx, f.people.outsider, { name: 'Of somebody else', key: 'ELSE', description: '', visibility: 'private' }))
  mine = {}
  for (const [table, row] of Object.entries(rowsOf('mine', { orgId: f.orgA.id, projectId: f.project.id, userId: f.people.owner.userId, repositoryId: id(), workspaceId: id() }))) {
    mine[table] = await severalOf(table, row)
    for (const r of mine[table]) await put(table, f.orgA.id, r)
  }
  for (const s of mine.design_standards!) await knowledgeFile(f.orgA.id, s.file_id, 'open')
  theirs = rowsOf('theirs', { orgId: f.orgB.id, projectId: inB.id, userId: f.people.outsider.userId, repositoryId: id(), workspaceId: id() })
  for (const [table, row] of Object.entries(theirs)) await put(table, f.orgB.id, row)
})

afterAll(async () => {
  await t?.drop()
})

describe('tests, bugs, test data and agent runs in the export of an organisation', () => {
  test('every table of the file has rows here, so that none is left out of the tests below', () => {
    expect(Object.keys(mine).sort()).toEqual(Object.keys(TEST_TABLE_FILES).sort())
  })

  test('every word is in the file of its table, but for what the service keeps for itself; nothing is of the other organisation', async () => {
    const out = await exported(f.orgA.id, f.people.owner.userId)
    let looked = 0
    for (const [table, rows] of Object.entries(mine)) {
      const text = out.files[`tables/${table}.jsonl`]!
      // the rules of a second standard have no file: see below
      const shown = table === 'design_standard_rules' ? rows.filter((r) => mine.design_standards!.some((s) => s.id === r.standard_id)) : rows
      expect({ table, rows: out.rows(table).length, counted: out.counts[`tables.${table}`] }).toEqual({ table, rows: shown.length, counted: shown.length })
      for (const row of out.rows(table)) {
        expect({ table, keys: Object.keys(row), org: row.org_id }).toEqual({ table, keys: [...TEST_TABLE_FILES[table]!.columns], org: f.orgA.id })
      }
      for (const found of wordsIn(rows)) {
        looked++
        expect({ found, isThere: text.includes(found) }).toEqual({ found, isThere: !found.includes('SECRET') })
      }
    }
    expect(looked).toBeGreaterThan(150)
    expect(Object.entries(out.files).filter(([, text]) => /theirs [^"]*Quittenbrot/.test(text)).map(([path]) => path)).toEqual([])
    expect(out.text).not.toContain('SECRET')
    for (const row of Object.values(theirs)) if (row.id) expect(out.text).not.toContain(row.id as string)
  })

  test('numbers, days and lists are written as such', async () => {
    const out = await exported(f.orgA.id, f.people.owner.userId)
    expect(out.rows('work_item_runs')[0]).toMatchObject({ budget_usd: 5.5, forced_waits: [], waits_for: [] })
    expect(out.rows('work_item_label_starts')[0]).toMatchObject({ activity_id: 4711 })
    expect(out.rows('ai_test_results')[0]).toMatchObject({ ran_on: '2026-12-28', groups: [{ cases: 1 }] })
    expect(out.rows('urgent_fixes')[0]).toMatchObject({ due_on: '2027-01-05', recorded_at: AT })
    expect(out.rows('design_standard_exceptions')[0]).toMatchObject({ until: '2027-01-31' })
    expect(out.rows('test_runs')[0]).toMatchObject({ variant: ['AT'] })
    expect(out.rows('test_cases')[0]).toMatchObject({ steps: [{ action: word('mine', 'case.steps.action') }], variant_mark: { kind: 'only' } })
  })

  test('row by row gives the same rows as all at once: no page leaves one out or has one twice', async () => {
    for (const [table, file] of Object.entries(TEST_TABLE_FILES)) {
      const read = (after: Row | null, limit: number) => t.db.withOrg(f.orgA.id, (tx) => file.page(tx, after, limit), { name: 'test.page', files: { userId: f.people.owner.userId } })
      const all = await read(null, 100)
      const single: Row[] = []
      for (let after: Row | null = null; single.length <= all.length; ) {
        const [row]: Row[] = await read(after, 1)
        if (!row) break
        single.push(row)
        after = row
      }
      expect({ table, rows: single }).toEqual({ table, rows: all })
      expect({ table, several: all.length >= (table === 'design_standard_settings' ? 1 : 3) }).toEqual({ table, several: true })
    }
  })

  test('a standards file that the person may not open is left out with its rules; the reasons of its exceptions stay', async () => {
    const [standard] = mine.design_standards as [Row]
    await t.admin`update knowledge_files set access_state = 'unknown' where id = ${standard.file_id as string}`
    try {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      expect(out.rows('design_standards').map((s) => s.id)).not.toContain(standard.id)
      expect(out.text).not.toContain(word('mine', 'standard_rule.text'))
      expect(out.text).toContain(word('mine', 'exception.reason'))
    } finally {
      await t.admin`update knowledge_files set access_state = 'open' where id = ${standard.file_id as string}`
    }
  })

  test('the heading of a page that a work item links is there for who may open the page, and only the link for others', async () => {
    const [documentId, fileId, linkId] = [id(), id(), id()]
    await t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      values (${documentId}, ${f.orgA.id}, ${f.project.id}, 'knowledge', 'payroll', 'Payroll', '# Payday', ${HASH}, 8)`
    await t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, document_id) values (${fileId}, ${f.orgA.id}, ${f.project.id}, 'Payroll.md', 'note', 'ready', ${documentId})`
    await put('work_item_context_links', f.orgA.id, { id: linkId, project_id: f.project.id, item_id: id(), kind: 'document', document_id: documentId, heading: 'payday', heading_text: 'Payday' })
    const link = async () => (await exported(f.orgA.id, f.people.owner.userId)).rows('work_item_context_links').find((l) => l.id === linkId)
    expect(await link()).toMatchObject({ document_id: documentId, heading: 'payday', heading_text: 'Payday' })
    await t.admin`update knowledge_files set access_state = 'unknown' where id = ${fileId}`
    expect(await link()).toMatchObject({ document_id: documentId, heading: null, heading_text: null })
  })

  test('a restricted finding is in no file, not even that there is one; a token in a comment is masked', async () => {
    const finding = id()
    await put('restricted_findings', f.orgA.id, { id: finding, project_id: f.project.id, title: 'Quince SQL injection', description: 'Quince', kind: 'injection', severity: 'high', state: 'open', evidence: [{ path: 'src/quince.ts' }], last_reported_at: AT })
    await put('restricted_finding_people', f.orgA.id, { finding_id: finding, user_id: f.people.owner.userId, via: 'contact' })
    await put('test_comments', f.orgA.id, { id: id(), project_id: f.project.id, target_type: 'test_bug', target_id: id(), author_user_id: f.people.owner.userId, source: 'person', body: `Try it with ${TOKEN}` })
    const out = await exported(f.orgA.id, f.people.owner.userId)
    expect(out.text).not.toContain('Quince')
    expect(out.text).not.toContain(finding)
    expect(out.text).toContain('Try it with ')
    expect(out.text).not.toContain(TOKEN)
  })
})

describe('the rows of test data in the files of an export', () => {
  test('made up and made harmless are there; real data is not, and the manifest says how many tables', async () => {
    const ids: Record<string, string> = {}
    for (const way of ['harmless', 'real']) {
      const [setId, objectId] = [id(), id()]
      ids[way] = objectId
      await put('objects', f.orgA.id, { id: objectId, class: 'test_data', bucket: 'objects', key: `test/${objectId}`, file_name: `${way}.csv`, content_type: 'text/csv', size_bytes: 10, state: 'ready' })
      await put('test_data_sets', f.orgA.id, { id: setId, project_id: f.project.id, name: way, way, state: 'ready', used_by: 'editors', created_by: f.people.owner.userId, ...(way === 'real' && { reason: 'The month end needs the real mix', keep_until: '2027-01-31' }) })
      await put('test_data_tables', f.orgA.id, { set_id: setId, position: 0, project_id: f.project.id, name: way, columns: ['a'], row_count: 1, size_bytes: 10, marks: [0, 10], object_id: objectId })
    }
    const files: string[] = []
    const notes: string[] = []
    const counts: Record<string, number> = {}
    await objectsPart({
      kind: 'org',
      orgId: f.orgA.id,
      userId: f.people.owner.userId,
      db: t.db,
      archive: { addStream: async (path: string) => void files.push(path) },
      count: (name: string, n: number) => void (counts[name] = n),
      note: (_name: string, text: string) => void notes.push(text),
      signal: new AbortController().signal,
      deps: { objects: { classes: { test_data: { retentionDays: null } }, read: async () => new Response('a\n1\n').body } },
    } as unknown as ExportPartContext)
    expect(files).toEqual([`objects/test_data/${ids.harmless}-harmless.csv`])
    expect(counts).toEqual({ objects: 1 })
    expect(notes).toEqual(['tables of real test data not included: 1, which are promised to be deleted on the last day of their set'])
  })
})

describe('what a person wrote while they tested, in their own export', () => {
  async function own(userId: string) {
    const files: Record<string, Row[]> = {}
    const counts: Record<string, number> = {}
    await testsPersonalPart({
      kind: 'personal',
      orgId: null,
      userId,
      db: t.db,
      archive: { addJson: (path: string, value: unknown) => void (files[path] = value as Row[]) },
      count: (name: string, n: number) => void (counts[name] = n),
      signal: new AbortController().signal,
    } as unknown as ExportPartContext)
    return { files, counts, text: JSON.stringify(files) }
  }

  test('has their comments, results, bugs and reasons, each word of them', async () => {
    const { files, counts, text } = await own(f.people.owner.userId)
    expect(Object.keys(files)).toEqual(['test-comments.json', 'test-results.json', 'test-bugs.json', 'work-reasons.json'])
    for (const where of [
      'test_comment.body', 'execution.title', 'execution.comment', 'bug.title', 'bug.description', 'agent_run.notes', 'urgent.body', 'urgent.note', 'urgent.no_test',
      'exception.reason', 'exception.note', 'uncovered.reason', 'fix.reason',
    ]) expect({ where, isThere: text.includes(word('mine', where)) }).toEqual({ where, isThere: true })
    expect(text).toContain('The month end needs the real mix')
    expect(new Set(files['work-reasons.json']!.map((r) => r.what))).toEqual(
      new Set(['test_agent_notes', 'urgent_fix', 'urgent_fix_closed', 'standard_exception', 'standard_exception_decided', 'code_left_out', 'release_fix_not_needed', 'real_test_data']),
    )
    expect(counts).toEqual({ test_comments: files['test-comments.json']!.length, test_results: files['test-results.json']!.length, test_bugs: files['test-bugs.json']!.length, work_reasons: files['work-reasons.json']!.length })
    // the case itself is the project's
    expect(text).not.toContain(word('mine', 'case.description'))
    expect(text).not.toContain('theirs')
  })

  test('a line that they ticked is there with its item', async () => {
    const itemId = (await createWorkItemsFixture(t.db, f)).byTask['2.1'].id
    await put('work_item_ticks', f.orgA.id, { work_item_id: itemId, criterion: '1.2', words_key: 'words', ticked_by: f.people.editor.userId })
    expect((await own(f.people.editor.userId)).files['work-reasons.json']).toEqual([{ orgId: f.orgA.id, projectId: f.project.id, what: 'work_item_line_ticked', id: itemId, at: expect.any(String), words: '1.2' }])
  })

  test('somebody else gets nothing of it, and a person of the other organisation only their own', async () => {
    expect((await own(f.people.viewer.userId)).counts).toEqual({ test_comments: 0, test_results: 0, test_bugs: 0, work_reasons: 0 })
    const { text } = await own(f.people.outsider.userId)
    expect(text).toContain(word('theirs', 'bug.title'))
    expect(text).not.toContain('mine ')
  })

  test('more results than one page: all of them, each once', async () => {
    const userId = f.people.editor.userId
    await t.admin.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`
        insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_preconditions, case_steps, result, comment, started_at, finished_at, recorded_by, recorded_source)
        select gen_random_uuid(), ${f.orgA.id}, ${f.project.id}, gen_random_uuid(), gen_random_uuid(), n, 1, 'Case ' || n, '', '[{"action":"a","expected":"b"}]'::jsonb, 'pass', '', now(), now(), ${userId}, 'person'
        from generate_series(1, 2001) n`
    })
    const results = (await own(userId)).files['test-results.json']!
    expect(results).toHaveLength(2001)
    expect(new Set(results.map((r) => r.id)).size).toBe(2001)
  })
})
