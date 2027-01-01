/**
 * QAL-4 (#2107): the demands, questions, plans and settings of Specs in an organisation's export, against PostgreSQL. Every table of
 * `PLAN_TABLE_FILES` has rows in which every column says something of its own, so a table or column that somebody adds without a way
 * into the zip, or a query that mixes two up, is red here:
 * - each row is there once, column by column as the database has it, in one page and in pages of one row;
 * - nothing of another organisation is, nor a column that is left out on purpose;
 * - a list of demands for named people, with everything below it, is there for one of them and for nobody else; the words of a proof that
 *   rests on a file which the person may not open are not.
 * And what a person answered to questions is in their own export, also when they were asked from outside.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { questionAnswersPart } from '../../specs/question-sets/export.ts'
import { planWordsPart } from '../../specs/plan-words-export.ts'
import { createProject } from '../../specs/store.ts'
import type { ExportPartContext, ExportPartFn } from '../export-job.ts'
import { PLAN_TABLE_FILES } from '../export-plan-tables.ts'
import { tablesPart } from '../export-tables.ts'

setDefaultTimeout(60_000)

type Row = Record<string, unknown>
interface Column {
  name: string
  type: string
}

let t: PlatformTestDb
let f: SpecsFixture
const columnsOf = new Map<string, Column[]>()
const keyOf = new Map<string, string[]>()
const TABLES = Object.keys(PLAN_TABLE_FILES)
/** Tables whose rows are below a list of demands. */
const OF_A_LIST = ['demand_lists', 'demand_list_members', 'demand_list_projects', 'demand_sections', 'demands', 'demand_answers', 'demand_requirements', 'control_proofs']
/** Columns of these tables that no export has, with the reason in docs/privacy/data-inventory.md. */
const LEFT_OUT = ['publish_targets.credential_encrypted', 'spec_workflow_runs.ended_message_id']

const HASH = 'a1'.repeat(32)
const AT = '2026-12-01T10:20:30.123Z'
const LATER = '2026-12-09T08:07:06.005Z'

/** Whether an organisation has one row of the table and no more. */
const isOnePerOrg = (table: string) => keyOf.get(table)!.length === 0

/** The word that stands in one column of one table, of one set of rows (`mark`), and nowhere else. */
const word = (mark: string, table: string, column: string) => `Zwickel ${mark} ${table} ${column}`

/** A value of its own for a column, by its type. */
function valueOf(mark: string, table: string, { name, type }: Column): unknown {
  const said = word(mark, table, name)
  if (type === 'uuid') return Bun.randomUUIDv7()
  if (type === 'uuid[]') return [Bun.randomUUIDv7()]
  if (type === 'text') return said
  if (type === 'citext') return `${said.replaceAll(' ', '-')}@zwickel.test`.toLowerCase()
  if (type === 'text[]') return [said, `${said}, once more`]
  if (type === 'jsonb') return { said }
  if (type === 'boolean') return true
  if (type === 'date') return '2026-12-31'
  if (type === 'bytea') return `\\x${Buffer.from(said).toString('hex')}`
  if (type.startsWith('timestamp')) return AT
  if (type === 'smallint[]') return [1]
  if (type.startsWith('numeric')) return 12.5
  if (type === 'double precision') return 0.25
  if (['integer', 'bigint', 'smallint'].includes(type)) return 3
  throw new Error(`${table}.${name}: no value for a ${type}`)
}

/** What the rules of a table ask for, row by row; every other column gets a value of its own. */
const rowsOf = (mark: string, list: string, demand: string, fileId: string, reader: string): Record<string, Row[]> => {
  const say = (table: string, column: string) => word(mark, table, column)
  return {
    spec_project_area_members: [{ role: 'editor' }],
    spec_folders: [{ position: 'a1' }],
    spec_folder_items: [{ position: 'a1', spec_id: null }, { position: 'a2', document_id: null }],
    spec_templates: [{ markdown_sha256: HASH, template_type: 'requirements' }],
    spec_terms: [{ language: 'de', source: 'person', state: 'agreed' }],
    spec_past_versions: [{ state: 'taken_over', origin: 'file', names_left_out: false, proof_sha256: HASH, corrected: ['author', 'meaning'], proof_file_id: fileId }],
    spec_review_requests: [{ phase: 'design' }],
    spec_feature_links: [{ update_state: 'not_updated', update_reason: 'feature_disabled', update_job_id: null }, { update_state: 'started', update_reason: null }],
    spec_workflow_runs: [{ workflow: 'get_started', dismissed: [say('spec_workflow_runs', 'dismissed')] }],
    spec_migration_rehearsals: [{ checks: [{ said: say('spec_migration_rehearsals', 'checks') }], rejected: [{ said: say('spec_migration_rehearsals', 'rejected') }], records: 9_000_000_000 }],
    requirement_case_lists: [{ entries: [{ id: 'limits', on: true, name: say('requirement_case_lists', 'entries') }], deleted: [{ id: 'gone', name: say('requirement_case_lists', 'deleted') }] }],
    requirement_case_states: [{ case_id: 'limits', state: 'not_needed', source: 'person', criteria: [], gone_sha: HASH, text_sha: HASH, thread_id: null }, { case_id: 'taken_back', state: 'question', source: 'person', criteria: [], gone_sha: null, text_sha: null }],
    feature_joins: [{ state: 'taken_back' }, { state: 'joined', taken_back_at: null, taken_back_by: null, spec_id: null, design_id: null }],
    feature_map_places: [{ lives: [{ name: say('feature_map_places', 'lives') }], not_here: [{ name: say('feature_map_places', 'not_here') }] }],
    requirement_scope: [{ importance: 'must', effort_size: null, cut_from: 'should' }, { importance: 'could', effort_days: null, effort_size: 'M', cut_from: null }],
    scope_plans: [{ release_id: null }, { spec_id: null, until_date: null }],
    requirement_goals: [{ status: 'accepted', source: 'agent', outcome: 'change', outcome_sha: HASH, importance_before: 'must' }],
    question_sets: [{ state: 'closed' }],
    question_set_questions: [{ kind: 'number', options: [], same_key: HASH, unit: `Zwickel ${mark} crates` }, { kind: 'choice', unit: null, same_key: HASH, position: 4 }],
    question_set_people: [{ outside: true, user_id: null, reminders: 2 }, { outside: false, email: null, reminders: 0 }],
    question_asks: [{ state: 'answered', value_key: HASH }],
    question_outcomes: [{ kind: 'settled', same_key: HASH, answers_key: HASH }],
    requirement_source_files: [{ file_id: fileId, now_file_id: fileId, state: 'changed', passage_key: HASH, now_key: HASH }],
    requirement_source_frames: [{ state: 'changed', differences: [{ said: say('requirement_source_frames', 'differences') }] }],
    requirement_source_measurements: [{ state: 'changed' }],
    requirement_source_config_rows: [{ state: 'changed', key: [say('requirement_source_config_rows', 'key')] }],
    demand_lists: [{ id: list, kind: 'tender', is_limited: true, source_url: `https://zwickel.test/${mark}/demand_lists`, file_ids: [fileId] }],
    demand_list_members: [{ list_id: list, user_id: reader }],
    demand_list_projects: [{ list_id: list }],
    demand_sections: [{ list_id: list, read_by: 'person', text_hash: HASH, file_id: fileId }],
    demands: [{ id: demand, list_id: list, status: 'listed', kind: 'must', change: 'changed', pending: 'change', source: 'agent', text_key: HASH, file_id: fileId }],
    demand_answers: [{ demand_id: demand, state: 'met', note: 'demand_changed', reopened_from: 'partly_met' }],
    demand_requirements: [{ demand_id: demand, status: 'accepted', source: 'person' }],
    control_proofs: [{ demand_id: demand, kind: 'link', url: `https://zwickel.test/${mark}/control_proofs`, document_id: null }, { demand_id: demand, kind: 'document', url: null }],
    contract_scope_marks: [
      { mark: 'change_request', document_id: null, work_item_id: null },
      { mark: 'goodwill', change_request_id: null, spec_id: null, work_item_id: null },
      { mark: 'internal', change_request_id: null, spec_id: null, document_id: null },
    ],
    project_topic_checks: [{ systems: ['api', 'batch'] }],
    project_topics: [{ topic: 'accessibility', finding: 'partly', places: [{ documentId: list, quote: say('project_topics', 'places') }] }],
    quality_entries: [{ entry_id: `zwickel-${mark}` }],
    spec_project_variants: [{ dimensions: [{ said: say('spec_project_variants', 'dimensions') }] }],
    product_merge_sides: [{ side: 'a' }],
    product_merge_rows: [{ choice: 'side', side: 'b', difference_from: 'person', difference_rules: [say('product_merge_rows', 'difference_rules')] }],
    product_merge_features: [{ side: 'c', risk: 'high', since: 1999 }],
    project_requests: [{ state: 'refused', spec_id: null }, { state: 'done', number: 4, item_id: null, refusal_reason: null }],
    programme_releases: [{ state: 'frozen' }],
    programme_weeks: [{ written_by: 'person' }],
    person_deputies: [{ starts_on: '2026-12-01', ends_at: LATER, time_zone: 'Europe/Berlin' }],
    handover_things: [{ kind: 'work_item', state: 'left' }],
    publish_targets: [{ kind: 'sharepoint', problem: 'sign_in_refused', elsewhere: [say('publish_targets', 'elsewhere')] }],
    publish_projects: [{ specs: 'all' }],
    published_pages: [{ content_hash: HASH }],
    repository_templates: [{ usable_by: 'org_admins' }],
    org_git_settings: [{ commit_identity: 'bot_with_person', code_index_scope: 'picked', repositories_by: 'person' }],
    repository_creations: [{ state: 'opened' }],
    spec_work_item_shared_chats: [{ message_count: 1, messages: [{ role: 'user', text: say('spec_work_item_shared_chats', 'messages') }] }],
  }
}

/** Rows in every table, for the organisation and the project; what they belong to outside these tables need not be there. */
async function fill(at: { mark: string; orgId: string; projectId: string; reader: string; fileId: string }) {
  const rules = rowsOf(at.mark, Bun.randomUUIDv7(), Bun.randomUUIDv7(), at.fileId, at.reader)
  expect(Object.keys(rules).filter((name) => !TABLES.includes(name))).toEqual([])
  await t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    for (const table of TABLES) {
      if (isOnePerOrg(table) && at.mark === 'two') continue
      const columns = columnsOf.get(table)!
      const rows = (rules[table] ?? [{}]).map((own) => Object.fromEntries(columns.map((c) => [c.name, c.name in own ? own[c.name] : c.name === 'org_id' ? at.orgId : c.name === 'project_id' ? at.projectId : valueOf(at.mark, table, c)])))
      // a row that differs from the first one in the last column of the key alone, for keys of two columns and more
      const key = keyOf.get(table)!
      const last = columns.find((c) => c.name === key.at(-1))!
      if (key.length > 1 && last.type === 'uuid') rows.push({ ...rows[0], [last.name]: last.name === 'demand_id' ? rows[0]![last.name] : Bun.randomUUIDv7(), ...(last.name === 'demand_id' && { project_id: Bun.randomUUIDv7() }) })
      if (key.length > 1 && last.type === 'integer') rows.push({ ...rows[0], [last.name]: 40 })
      const names = columns.map((c) => `"${c.name}"`).join(', ')
      for (const row of rows) await tx.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(row)])
    }
  })
}

/** What the export writes for `orgId`, asked for by `userId`. */
async function exported(orgId: string, userId: string) {
  const files: Record<string, string> = {}
  const notes: string[] = []
  const ctx = {
    kind: 'org',
    orgId,
    userId,
    db: t.db,
    archive: { addStream: async (path: string, body: ReadableStream<Uint8Array>) => void (files[path] = await new Response(body).text()) },
    count: () => {},
    note: (_part: string, text: string) => void notes.push(text),
    signal: new AbortController().signal,
  } as unknown as ExportPartContext
  await tablesPart(ctx)
  const rows = (table: string): Row[] => files[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)
  return { rows, notes, text: TABLES.map((table) => files[`tables/${table}.jsonl`]).join('\n') }
}

/** The rows of a table as the database has them, with the columns that the export writes and times as it writes them. */
async function stored(table: string, orgId: string): Promise<Row[]> {
  const rows = (await t.admin.unsafe(`select to_jsonb(t) as row from ${table} t where org_id = $1`, [orgId])) as Array<{ row: Row }>
  const times = new Set(columnsOf.get(table)!.filter((c) => c.type.startsWith('timestamp')).map((c) => c.name))
  return rows.map(({ row }) => Object.fromEntries(PLAN_TABLE_FILES[table]!.columns.map((c) => [c, times.has(c) && row[c] !== null ? new Date(row[c] as string).toISOString() : row[c]])))
}
const sorted = (rows: Row[]) => rows.map((r) => JSON.stringify(r)).sort()

let openFile = ''

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  const columns = (await t.admin`
    select c.relname as "table", a.attname as name, format_type(a.atttypid, a.atttypmod) as type, array_position(i.indkey::int[], a.attnum::int) as key
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped join pg_index i on i.indrelid = c.oid and i.indisprimary
    where c.relnamespace = 'public'::regnamespace and c.relname = any(${`{${TABLES.join(',')}}`}::text[]) order by c.relname, a.attnum`) as Array<Column & { table: string; key: number | null }>
  for (const c of columns) columnsOf.set(c.table, [...(columnsOf.get(c.table) ?? []), { name: c.name, type: c.type }])
  for (const table of TABLES) keyOf.set(table, columns.filter((c) => c.table === table && c.key !== null && c.name !== 'org_id').sort((a, b) => a.key! - b.key!).map((c) => c.name))

  openFile = Bun.randomUUIDv7()
  await t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status) values (${openFile}, ${f.orgA.id}, ${f.project.id}, 'Tender.pdf', 'file', 'ready')`
  const second = await f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name: 'The second shop', key: 'SHOP2', description: '', visibility: 'private' }), f.people.owner.userId)
  const reader = f.people.owner.userId
  await fill({ mark: 'one', orgId: f.orgA.id, projectId: f.project.id, reader, fileId: openFile })
  await fill({ mark: 'two', orgId: f.orgA.id, projectId: second.id, reader, fileId: openFile })
  await fill({ mark: 'foreign', orgId: f.orgB.id, projectId: Bun.randomUUIDv7(), reader: f.people.outsider.userId, fileId: openFile })
})

afterAll(async () => {
  await t?.drop()
})

describe('demands, questions and plans in the export of an organisation', () => {
  test('every column of every table is in the zip as the database has it, and nothing of another organisation', async () => {
    const out = await exported(f.orgA.id, f.people.owner.userId)
    const missing: string[] = []
    for (const table of TABLES) {
      const rows = await stored(table, f.orgA.id)
      expect({ table, rows: rows.length >= (isOnePerOrg(table) ? 1 : 2) }).toEqual({ table, rows: true })
      expect({ table, rows: sorted(out.rows(table)) }).toEqual({ table, rows: sorted(rows) })
      for (const { name, type } of columnsOf.get(table)!) {
        const isWritten = PLAN_TABLE_FILES[table]!.columns.includes(name)
        expect({ column: `${table}.${name}`, isWritten }).toEqual({ column: `${table}.${name}`, isWritten: !LEFT_OUT.includes(`${table}.${name}`) })
        // a column that no row fills would prove nothing
        if (isWritten && !rows.some((r) => r[name] !== null && r[name] !== undefined)) missing.push(`${table}.${name}`)
        if (isWritten && type === 'text' && rows.some((r) => r[name] === word('one', table, name))) expect(out.text).toContain(word(isOnePerOrg(table) ? 'one' : 'two', table, name))
      }
    }
    expect(missing).toEqual([])
    expect(out.text).toContain(word('one', 'demands', 'body'))
    expect(out.text).toContain(word('two', 'question_asks', 'words'))
    expect(out.text).not.toContain('Zwickel foreign')
    expect(out.text.toLowerCase()).not.toContain('credential_encrypted')
  })

  test('read one row at a time, each table gives every row once, in the order of its key', async () => {
    for (const table of TABLES) {
      const seen: Row[] = []
      for (let after: Row | null = null; ; ) {
        const last: Row | null = after
        const page: Row[] = await t.db.withOrg(f.orgA.id, (tx) => PLAN_TABLE_FILES[table]!.page(tx, last, 1), { userId: f.people.owner.userId })
        if (page.length === 0) break
        expect({ table, rows: page.length, isEndless: seen.length > 20 }).toEqual({ table, rows: 1, isEndless: false })
        after = page[0]!
        seen.push(after)
      }
      expect({ table, rows: sorted(JSON.parse(JSON.stringify(seen)) as Row[]) }).toEqual({ table, rows: sorted(await stored(table, f.orgA.id)) })
    }
  })

  test('SCP-2: a list for named people, with everything below it, is there for one of them only', async () => {
    // the Admin of the organisation manages every project, and is on neither list
    const out = await exported(f.orgA.id, f.people.orgAdmin.userId)
    for (const table of OF_A_LIST) {
      expect({ table, rows: out.rows(table) }).toEqual({ table, rows: [] })
      expect({ table, words: out.text.includes(`${table} `) }).toEqual({ table, words: false })
    }
    expect(out.notes).toEqual([expect.stringMatching(/^lists of demands not included: 2, /)])
    // the file is kept to the same people, so are the words of what it proves
    expect(out.rows('requirement_source_files')).toEqual([])
    expect(out.rows('spec_past_versions').map((r) => [r.proof_file_id, r.quote, r.proof_file_name])).toEqual([[openFile, null, null], [openFile, null, null]])
    expect(out.rows('question_sets')).toHaveLength(2)

    // named on one of them, they get that one
    const [list] = (await t.admin`select id from demand_lists where name = ${word('one', 'demand_lists', 'name')}`) as Array<{ id: string }>
    await t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${f.orgA.id}, ${list!.id}, ${f.people.orgAdmin.userId})`
    const named = await exported(f.orgA.id, f.people.orgAdmin.userId)
    expect(named.rows('demand_lists').map((r) => r.id)).toEqual([list!.id])
    expect(named.text).toContain(word('one', 'demand_answers', 'answer'))
    expect(named.text).not.toContain(word('two', 'demand_answers', 'answer'))
    expect(named.notes).toEqual([expect.stringMatching(/^lists of demands not included: 1, /)])
    expect((await exported(f.orgA.id, f.people.owner.userId)).notes).toEqual([])
  })

  test('AGT-6: of a chat that was shared on a work item the words are there, not the steps of its answers', async () => {
    const said = word('one', 'spec_work_item_shared_chats', 'messages')
    const messages = [{ role: 'person', text: said }, { role: 'agent', text: 'By the 25th.', stepCount: 1, steps: [{ position: 0, kind: 'read', targetPath: 'payroll/salaries.sql' }] }]
    await t.admin`update spec_work_item_shared_chats set message_count = 2, messages = ${JSON.stringify(messages)}::text::jsonb where project_id = ${f.project.id}`
    const out = await exported(f.orgA.id, f.people.owner.userId)
    const copies = out.rows('spec_work_item_shared_chats').filter((r) => r.project_id === f.project.id)
    expect(copies.map((r) => r.messages)).toEqual(copies.map(() => [{ role: 'person', text: said }, { role: 'agent', text: 'By the 25th.', stepCount: 1 }]))
    expect(copies.length).toBeGreaterThan(0)
    expect(out.text).not.toContain('payroll/salaries.sql')
  })

  test('SRC-6: of a proof whose file may not be opened at its source the words and the name stay out, the entry does not', async () => {
    await t.admin`update knowledge_files set access_state = 'unknown' where id = ${openFile}`
    try {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      expect(out.rows('spec_past_versions').map((r) => [r.proof_file_id, r.quote, r.proof_file_name])).toEqual([[openFile, null, null], [openFile, null, null]])
      expect(out.rows('requirement_source_files')).toEqual([])
      expect(out.text).toContain(word('one', 'spec_past_versions', 'meaning'))
    } finally {
      await t.admin`update knowledge_files set access_state = 'open' where id = ${openFile}`
    }
  })
})

/** What a part of the personal export writes for `userId`, into its one file. */
async function ownWords(part: ExportPartFn, file: string, userId: string): Promise<Row[]> {
  const files: Record<string, Row[]> = {}
  const ctx = { kind: 'personal', orgId: null, userId, db: t.db, archive: { addRedactedJson: (path: string, rows: Row[]) => void (files[path] = rows) }, count: () => {} } as unknown as ExportPartContext
  await part(ctx)
  expect(Object.keys(files)).toEqual([file])
  return files[file]!
}

describe('what a person said while a project was planned, in their own export', () => {
  /** Of each table, who said it, and the columns of `plan-words.json` that hold words. */
  const SAID: Array<[table: string, by: string, list: string, words: string[]]> = [
    ['goal_changes', 'reason_by', 'goals', ['was', 'now', 'reason']],
    ['demand_answers', 'updated_by', 'demands', ['answer', 'reason']],
    ['control_proofs', 'created_by', 'proofs', ['title']],
    ['requirement_scope', 'decided_by', 'scope', ['anchor']],
    ['requirement_case_states', 'decided_by', 'cases', ['anchor', 'reason']],
    ['feature_map_places', 'said_by', 'places', ['lives', 'not_here']],
    ['product_merge_rows', 'decided_by', 'merges', ['name', 'reason']],
    ['product_merge_rows', 'difference_by', 'differences', ['difference']],
    ['project_requests', 'created_by', 'requests', ['title', 'need']],
    ['project_requests', 'answered_by', 'refusals', ['refusal_reason']],
    ['project_topics', 'excluded_by', 'topics', ['excluded_reason']],
    ['question_outcomes', 'created_by', 'answers', ['note']],
    ['shared_requirement_versions', 'published_by', 'sharedRequirements', ['title', 'note']],
  ]
  const wordsOf = (userId: string) => ownWords(planWordsPart, 'plan-words.json', userId)

  test('each word that they typed is there, and none of somebody else', async () => {
    const [mine, theirs] = [f.people.commenter.userId, f.people.viewer.userId]
    expect(await wordsOf(mine)).toEqual([])
    // the first project's rows are what one person said, the second's what another did; both may read both lists of demands
    for (const [table, by] of SAID) {
      await t.admin.unsafe(`update ${table} t set ${by} = case when t::text like '%Zwickel one %' then $1::uuid else $2::uuid end where org_id = $3`, [mine, theirs, f.orgA.id])
    }
    await t.admin`insert into demand_list_members (org_id, list_id, user_id) select org_id, id, u from demand_lists, unnest(${`{${mine},${theirs}}`}::uuid[]) u where org_id = ${f.orgA.id} on conflict do nothing`
    for (const [userId, mark, other] of [[mine, 'one', 'two'], [theirs, 'two', 'one']] as const) {
      const [org, ...more] = await wordsOf(userId)
      expect(more).toEqual([])
      expect(org!.orgId).toBe(f.orgA.id)
      const text = JSON.stringify(org)
      for (const [table, , list, words] of SAID) {
        expect({ list, rows: (org![list] as Row[]).length > 0 }).toEqual({ list, rows: true })
        for (const column of words) expect({ said: `${table}.${column}`, isThere: JSON.stringify(org![list]).includes(word(mark, table, column)) }).toEqual({ said: `${table}.${column}`, isThere: true })
      }
      expect(text).toContain(word(mark, 'demands', 'body'))
      expect(text).not.toContain(`Zwickel ${other} `)
      expect(text).not.toContain('Zwickel foreign')
    }
  })

  test('SCP-2: who is not on the list of the demands any more gets the rest', async () => {
    await t.admin`delete from demand_list_members where org_id = ${f.orgA.id} and user_id = ${f.people.commenter.userId}`
    const [org] = await wordsOf(f.people.commenter.userId)
    expect([org!.demands, org!.proofs]).toEqual([[], []])
    expect(org!.goals).not.toEqual([])
  })
})

describe('what a person answered to questions, in their own export', () => {
  const answersOf = (userId: string) => ownWords(questionAnswersPart, 'question-answers.json', userId)

  test('a member and somebody from outside have their own answers with the question to each, and nobody else\'s', async () => {
    const setId = Bun.randomUUIDv7()
    const [member, outside] = [f.people.commenter.userId, f.people.outsider.userId]
    const people = { [member]: Bun.randomUUIDv7(), [outside]: Bun.randomUUIDv7() }
    const [choice, text] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await t.admin`insert into question_sets (id, org_id, project_id, state, title, due_on, sent_at) values (${setId}, ${f.orgA.id}, ${f.project.id}, 'open', 'About deliveries', current_date, now())`
    await t.admin`
      insert into question_set_questions (id, org_id, set_id, position, kind, body, options, same_key) values
        (${choice}, ${f.orgA.id}, ${setId}, 1, 'choices', 'Who picks the parcels up?', array['Depot', 'Driver', 'Nobody'], ${HASH}),
        (${text}, ${f.orgA.id}, ${setId}, 2, 'text', 'What goes wrong most?', '{}', ${HASH})`
    await t.admin`insert into org_guests (id, org_id, user_id, email_domain) values (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${outside}, 'b.test')`
    for (const [userId, id] of Object.entries(people)) {
      await t.admin`insert into question_set_people (id, org_id, set_id, user_id, outside) values (${id}, ${f.orgA.id}, ${setId}, ${userId}, ${userId === outside})`
    }
    await t.admin`
      insert into question_asks (id, org_id, set_id, question_id, person_id, state, chosen, words, note, value_key, passed_to, answered_at) values
        (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${setId}, ${choice}, ${people[member]!}, 'answered', array[2, 0]::smallint[], null, 'Not on Sundays', ${HASH}, null, now()),
        (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${setId}, ${text}, ${people[member]!}, 'passed', '{}', null, null, null, 'Somebody of the night shift', now()),
        (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${setId}, ${choice}, ${people[outside]!}, 'waiting', '{}', null, null, null, null, null),
        (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${setId}, ${text}, ${people[outside]!}, 'answered', '{}', 'The label falls off in the rain', null, ${HASH}, null, now())`

    const about = { orgId: f.orgA.id, projectId: f.project.id, setId, title: 'About deliveries' }
    expect(await answersOf(member)).toEqual([
      expect.objectContaining({ ...about, question: 'Who picks the parcels up?', state: 'answered', chosen: ['Depot', 'Nobody'], note: 'Not on Sundays', passedTo: null, answeredAt: expect.any(String) }),
      expect.objectContaining({ ...about, question: 'What goes wrong most?', state: 'passed', chosen: [], words: null, passedTo: 'Somebody of the night shift' }),
    ])
    expect(await answersOf(outside)).toEqual([
      expect.objectContaining({ ...about, question: 'Who picks the parcels up?', state: 'waiting', chosen: [], answeredAt: null }),
      expect.objectContaining({ ...about, question: 'What goes wrong most?', state: 'answered', words: 'The label falls off in the rain' }),
    ])
    expect(await answersOf(f.people.viewer.userId)).toEqual([])

    await t.admin`update organizations set deleted_at = now() where id = ${f.orgA.id}`
    expect(await answersOf(outside)).toEqual([])
  })
})
