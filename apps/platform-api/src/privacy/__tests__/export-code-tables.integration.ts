/**
 * QAL-4 (#2107): code, old systems, what experts said of rules, and what a change touches, in an organisation's export, against PostgreSQL.
 * Every table of `CODE_TABLE_FILES` has rows in which every column says something of its own, so a table or column that somebody adds
 * without a way into the zip, or a query that mixes two up, is red here:
 * - each row is there once, column by column as the database has it, in one page and in pages of one row;
 * - nothing of another organisation is, nor of somebody's private area, nor a column that is left out on purpose;
 * - no way around a lock: the words of a file that the person may not open, what the agent made of an answer before its person said yes,
 *   and which rules of a sample go to a second person.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { createProject } from '../../specs/store.ts'
import { CODE_TABLE_FILES } from '../export-code-tables.ts'
import type { ExportPartContext } from '../export-job.ts'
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
const TABLES = Object.keys(CODE_TABLE_FILES)
/** Not of this file: what some of its rows are below of. */
const ABOVE = ['spec_phase_approvals', 'specs', 'old_spec_files']
const id = () => Bun.randomUUIDv7()

const AT = '2026-12-01T10:20:30.123Z'

/** The word that stands in one column of one table, of one set of rows (`mark`), and nowhere else. */
const word = (mark: string, table: string, column: string) => `Zwickel ${mark} ${table} ${column}`

/** A value of its own for a column, by its type. */
function valueOf(mark: string, table: string, { name, type }: Column): unknown {
  const said = word(mark, table, name)
  if (type === 'uuid') return id()
  if (type === 'uuid[]') return [id()]
  if (type === 'text') return said
  if (type === 'text[]') return [said, `${said}, once more`]
  if (type === 'jsonb') return { said }
  if (type === 'boolean') return true
  if (type === 'date') return '2026-12-31'
  if (type.startsWith('timestamp')) return AT
  if (type.startsWith('numeric') || type === 'real') return 0.25
  if (['integer', 'bigint', 'smallint'].includes(type)) return 3
  if (type === 'bytea') return `\\x${'2a'.repeat(32)}`
  throw new Error(`${table}.${name}: no value for a ${type}`)
}

interface Whose {
  mark: string
  orgId: string
  projectId: string
  fileId: string
}

/** What a row needs to be found by its export: what it is below of, and the words of its state. */
function ownOf(at: Whose): Record<string, Row> {
  const [importId, tableId, apiId, logId, sampleId, approvalId, reportId, repositoryId, wishId, listId] = Array.from({ length: 10 }, id)
  const [specA, specB] = [id(), id()].sort()
  return {
    code_imports: { id: importId },
    code_import_versions: { import_id: importId },
    config_tables: { id: tableId },
    config_table_versions: { table_id: tableId },
    config_table_rows: { table_id: tableId },
    spec_apis: { id: apiId },
    spec_api_callers: { api_id: apiId },
    spec_api_logs: { id: logId, api_id: apiId },
    spec_api_log_callers: { log_id: logId },
    rule_samples: { id: sampleId },
    // of a file that the person reads; of another one only that there is an entry (below)
    rule_wishes: { id: wishId, file_id: at.fileId },
    rule_reason_pairs: { wish_id: wishId },
    rule_sample_rules: { sample_id: sampleId },
    // NXT-1: a list that was made from a meeting, and what is on it
    outside_action_lists: { id: listId, file_id: at.fileId },
    outside_actions: { list_id: listId },
    expert_statements: { state: 'confirmed' },
    old_spec_findings: { plan_file_id: at.fileId },
    old_spec_rules: { plan_file_id: at.fileId },
    vendor_upgrade_findings: { said_file: at.fileId, names: [{ name: word(at.mark, 'vendor_upgrade_findings', 'names'), goes: true, file: at.fileId, passage: 2 }] },
    spec_impact_reports: {
      id: reportId,
      starts: [{ name: word(at.mark, 'spec_impact_reports', 'starts'), gitRepositoryId: repositoryId, things: [{ name: 'PAYRUN' }] }],
      groups: {
        code: { total: 1, by: { [repositoryId!]: 1 }, entries: [{ key: 'c1', name: word(at.mark, 'spec_impact_reports', 'code'), projectId: null, gitRepositoryId: repositoryId }] },
        rules: { total: 1, by: { [at.projectId]: 1 }, entries: [{ key: 'r1', name: word(at.mark, 'spec_impact_reports', 'rules'), projectId: null, gitRepositoryId: null }] },
      },
    },
    spec_impact_repositories: { report_id: reportId },
    spec_impact_approvals: { approval_id: approvalId, report_id: reportId },
    spec_overlaps: { spec_a: specA, spec_b: specB },
    spec_phase_approvals: { id: approvalId },
    specs: { id: specA, also: specB },
    // the file in a comparison with old specs has the id of its knowledge file, which spares this test a second name for it
    old_spec_files: { id: at.fileId, file_id: at.fileId },
  }
}

/**
 * Rows of every table, two or more of each. Written past the foreign keys and without the checks of what a column may say (this database is the test's own):
 * this test is about what is read.
 */
async function fill(at: Whose): Promise<void> {
  const own = ownOf(at)
  await t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    const put = async (table: string, row: Row) => {
      const names = Object.keys(row).map((c) => `"${c}"`).join(', ')
      await tx.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(row)])
    }
    const { also, ...spec } = own.specs!
    const rowOf = (table: string, mine: Row = {}): Row =>
      Object.fromEntries(columnsOf.get(table)!.map((c) => [c.name, c.name in mine ? mine[c.name] : c.name === 'org_id' ? at.orgId : c.name === 'project_id' ? at.projectId : valueOf(at.mark, table, c)]))
    await put('spec_phase_approvals', rowOf('spec_phase_approvals', own.spec_phase_approvals))
    await put('specs', rowOf('specs', spec))
    await put('specs', { ...rowOf('specs', { id: also }), slug: `second-${at.mark}` })
    await put('old_spec_files', rowOf('old_spec_files', own.old_spec_files))
    for (const table of TABLES) {
      const first = rowOf(table, own[table])
      await put(table, first)
      const key = keyOf.get(table)!
      const last = columnsOf.get(table)!.find((c) => c.name === key.at(-1))!
      // a second row, which differs from the first one in the last column of the key; what is below of a row that is there once has one
      // and a project's history is read once, and compared once
      if (['spec_impact_approvals', 'past_work', 'rule_reason_checks'].includes(table)) continue
      const again = last.type === 'uuid' ? id() : last.type === 'text' ? `${String(first[last.name])} 2` : 40
      const { id: _, ...above } = own[table] ?? {}
      const differs: Row = {}
      for (const c of Object.keys(first)) {
        if (['number', 'nth', 'place', 'position'].includes(c)) differs[c] = 40
        if (['name', 'name_key', 'item_key', 'key'].includes(c)) differs[c] = `${String(first[c])} 2`
      }
      const ofTheSame = Object.fromEntries(key.map((c) => [c, first[c]]))
      await put(table, { ...rowOf(table, above), ...differs, ...(table === 'spec_overlaps' && { spec_a: first.spec_b, spec_b: first.spec_a }), ...ofTheSame, [last.name]: again })
    }
  })
}

/** What the export writes for `orgId`, asked for by `userId`. */
async function exported(orgId: string, userId: string) {
  const files: Record<string, string> = {}
  const ctx = {
    kind: 'org',
    orgId,
    userId,
    db: t.db,
    archive: { addStream: async (path: string, body: ReadableStream<Uint8Array>) => void (files[path] = await new Response(body).text()) },
    count: () => {},
    note: () => {},
    signal: new AbortController().signal,
  } as unknown as ExportPartContext
  await tablesPart(ctx)
  const rows = (table: string): Row[] => files[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)
  return { rows, text: TABLES.map((table) => files[`tables/${table}.jsonl`]).join('\n') }
}

type Groups = Record<string, { total: number; by: Record<string, number>; entries: Row[] }>
/** The groups of an impact report as the export writes them for somebody who may open all of it. */
const withNoneHidden = (groups: Groups) => Object.fromEntries(Object.entries(groups).map(([name, { total, by, entries }]) => [name, { total, hidden: 0, by, entries }]))

/** The rows of a table as the database has them, with the columns that the export writes and times as it writes them. */
async function stored(table: string, orgId: string, projects: readonly string[]): Promise<Row[]> {
  const rows = (await t.admin.unsafe(`select to_jsonb(t) as row from ${table} t where org_id = $1`, [orgId])) as Array<{ row: Row }>
  if (table === 'spec_impact_reports') for (const { row } of rows) row.groups = withNoneHidden(row.groups as Groups)
  const times = new Set(columnsOf.get(table)!.filter((c) => c.type.startsWith('timestamp')).map((c) => c.name))
  return rows
    .filter(({ row }) => !('project_id' in row) || projects.includes(row.project_id as string))
    .map(({ row }) => Object.fromEntries(CODE_TABLE_FILES[table]!.columns.map((c) => [c, times.has(c) && row[c] !== null ? new Date(row[c] as string).toISOString() : row[c]])))
}
const sorted = (rows: Row[]) => rows.map((r) => JSON.stringify(r)).sort()

let first: Whose
let second: Whose

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  const columns = (await t.admin`
    select c.relname as "table", a.attname as name, format_type(a.atttypid, a.atttypmod) as type, array_position(i.indkey::int[], a.attnum::int) as key
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped join pg_index i on i.indrelid = c.oid and i.indisprimary
    where c.relnamespace = 'public'::regnamespace and c.relname = any(${`{${[...TABLES, ...ABOVE].join(',')}}`}::text[]) and a.attgenerated = '' order by c.relname, a.attnum`) as Array<Column & { table: string; key: number | null }>
  for (const c of columns) columnsOf.set(c.table, [...(columnsOf.get(c.table) ?? []), { name: c.name, type: c.type }])
  for (const table of TABLES) keyOf.set(table, columns.filter((c) => c.table === table && c.key !== null && c.name !== 'org_id').sort((a, b) => a.key! - b.key!).map((c) => c.name))
  const checks = (await t.admin`
    select conrelid::regclass::text as "table", conname as name from pg_constraint
    where contype = 'c' and conrelid::regclass::text = any(${`{${[...TABLES, ...ABOVE].join(',')}}`}::text[])`) as Array<{ table: string; name: string }>
  for (const c of checks) await t.admin.unsafe(`alter table ${c.table} drop constraint "${c.name}"`)

  const files = [id(), id()]
  for (const [n, fileId] of files.entries()) {
    await t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status) values (${fileId}, ${f.orgA.id}, ${f.project.id}, ${`Handbook ${n}.pdf`}, 'file', 'ready')`
  }
  const other = await f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name: 'The second shop', key: 'SHOP2', description: '', visibility: 'private' }), f.people.owner.userId)
  first = { mark: 'one', orgId: f.orgA.id, projectId: f.project.id, fileId: files[0]! }
  second = { mark: 'two', orgId: f.orgA.id, projectId: other.id, fileId: files[1]! }
  await fill(first)
  await fill(second)
  await fill({ mark: 'foreign', orgId: f.orgB.id, projectId: id(), fileId: id() })
})

afterAll(async () => {
  await t?.drop()
})

describe('code, old systems and rules in the export of an organisation', () => {
  test('every column of every table is in the zip as the database has it, and nothing of another organisation', async () => {
    const out = await exported(f.orgA.id, f.people.owner.userId)
    const missing: string[] = []
    for (const table of TABLES) {
      const rows = await stored(table, f.orgA.id, [first.projectId, second.projectId])
      expect({ table, rows: rows.length >= 2 }).toEqual({ table, rows: true })
      expect({ table, rows: sorted(out.rows(table)) }).toEqual({ table, rows: sorted(rows) })
      for (const { name, type } of columnsOf.get(table)!) {
        const isWritten = CODE_TABLE_FILES[table]!.columns.includes(name)
        // a column that no row fills would prove nothing
        if (isWritten && !rows.some((r) => r[name] !== null && r[name] !== undefined)) missing.push(`${table}.${name}`)
        if (type === 'text' && rows.some((r) => r[name] === word('one', table, name))) expect(out.text).toContain(word('two', table, name))
        if (!isWritten) expect({ leftOut: `${table}.${name}`, isThere: out.text.includes(`"${word('one', table, name)}"`) }).toEqual({ leftOut: `${table}.${name}`, isThere: false })
      }
    }
    expect(missing).toEqual([])
    expect(out.text).not.toContain('Zwickel foreign')
  })

  test('read one row at a time, each table gives every row once, in the order of its key', async () => {
    for (const table of TABLES) {
      const seen: Row[] = []
      for (let after: Row | null = null; ; ) {
        const last: Row | null = after
        const page: Row[] = await t.db.withOrg(f.orgA.id, (tx) => CODE_TABLE_FILES[table]!.page(tx, last, 1), { userId: f.people.owner.userId })
        if (page.length === 0) break
        expect({ table, rows: page.length, isEndless: seen.length > 20 }).toEqual({ table, rows: 1, isEndless: false })
        after = page[0]!
        seen.push(after)
      }
      expect({ table, rows: sorted(JSON.parse(JSON.stringify(seen)) as Row[]) }).toEqual({ table, rows: sorted(await stored(table, f.orgA.id, [first.projectId, second.projectId])) })
    }
  })

  test('nothing of somebody\'s private area is there, table by table', async () => {
    await t.admin`update spec_projects set kind = 'private', private_of = ${first.projectId}, private_to = ${f.people.editor.userId} where id = ${second.projectId}`
    try {
      // of two specs that overlap, one is of the private area: once the first of the pair, once the second
      await t.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`
        const [[open], [shut]] = await Promise.all([first, second].map((of) => tx`select id from specs where project_id = ${of.projectId} order by id limit 1`))
        for (const [a, b] of [[open.id, shut.id], [shut.id, open.id]]) {
          await tx`insert into spec_overlaps select (jsonb_populate_record(o, jsonb_build_object('id', ${id()}::text, 'spec_a', ${a}::text, 'spec_b', ${b}::text, 'level', 'Zwickel two, one of a pair'))).* from spec_overlaps o where org_id = ${f.orgA.id} limit 1`
        }
      })
      const out = await exported(f.orgA.id, f.people.owner.userId)
      for (const table of TABLES) {
        // what an organisation allows is of no project (NXT-1), nor is the code index of a repository (WIS-1)
        const ofNoProject = ['outside_action_kinds', 'hosted_code_indexes', 'hosted_code_files'].includes(table) ? 2 : 0
        expect({ table, theirs: out.rows(table).filter((r) => JSON.stringify(r).includes('Zwickel two')).length }).toEqual({ table, theirs: ofNoProject })
        expect({ table, rows: out.rows(table).length > 0 }).toEqual({ table, rows: true })
      }
      expect(out.text).not.toContain(second.projectId)
    } finally {
      await t.admin`delete from spec_overlaps where level = 'Zwickel two, one of a pair'`
      await t.admin`update spec_projects set kind = 'project', private_of = null, private_to = null where id = ${second.projectId}`
    }
  })

  test('SRC-6: of an old spec and a vendor\'s notes that the person may not open the words are not there; what was decided is', async () => {
    await t.admin`update knowledge_files set access_state = 'unknown' where id = ${second.fileId}`
    try {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      const of = (table: string, projectId: string) => out.rows(table).filter((r) => r.project_id === projectId)
      for (const table of ['old_spec_findings', 'old_spec_rules']) {
        for (const r of of(table, second.projectId)) expect({ table, quote: r.quote, heading: r.heading_path, page: r.page, amount: r.amount }).toEqual({ table, quote: null, heading: null, page: null, amount: null })
        for (const r of of(table, first.projectId)) expect({ table, quote: r.quote, heading: (r.heading_path as string[])[0], page: r.page, amount: r.amount }).toEqual({ table, quote: word('one', table, 'quote'), heading: word('one', table, 'heading_path'), page: 3, amount: 0.25 })
      }
      expect(of('old_spec_findings', second.projectId).map((r) => [r.title, r.plan_file_id, r.document_quote])).toEqual([
        [null, second.fileId, word('two', 'old_spec_findings', 'document_quote')], [null, second.fileId, word('two', 'old_spec_findings', 'document_quote')],
      ])
      // SOU-5: an entry of it as a change request, and what it says of a rule
      for (const r of of('rule_wishes', second.projectId)) expect([r.key, r.name, r.title, r.body, r.section, r.url, r.named, r.files, r.file_id]).toEqual([null, null, null, null, null, null, null, null, second.fileId])
      expect(of('rule_wishes', first.projectId)[0]).toMatchObject({ body: word('one', 'rule_wishes', 'body'), request_number: 3 })
      for (const r of of('rule_reason_pairs', second.projectId)) expect([r.quote, r.words, r.files, r.fit]).toEqual([null, null, null, 3])
      expect(of('rule_reason_pairs', first.projectId)[0]).toMatchObject({ quote: word('one', 'rule_reason_pairs', 'quote') })
      // NXT-1: a list says what a meeting said, in its own words: without the meeting nothing of it is there
      for (const table of ['outside_action_lists', 'outside_actions']) expect({ table, theirs: of(table, second.projectId).length, own: of(table, first.projectId).length }).toEqual({ table, theirs: 0, own: 2 })
      expect(out.text).toContain(word('two', 'old_spec_decisions', 'reason'))
      expect(of('vendor_upgrade_findings', second.projectId).map((r) => [r.names, r.said_file, r.said_passage, r.reason])).toEqual(Array(2).fill([[], second.fileId, null, word('two', 'vendor_upgrade_findings', 'reason')]))
      expect(of('vendor_upgrade_findings', first.projectId)[0]).toMatchObject({ names: [{ name: word('one', 'vendor_upgrade_findings', 'names'), passage: 2 }], said_passage: 3 })
    } finally {
      await t.admin`update knowledge_files set access_state = 'open' where id = ${second.fileId}`
    }
  })

  test('IMP-1: of an impact report the entries of somebody\'s private area are counted, not named', async () => {
    const [report] = (await t.admin`select id, groups from spec_impact_reports where project_id = ${first.projectId} order by id limit 1`) as Array<{ id: string; groups: Groups }>
    const own = report!.groups.rules!.entries[0]!
    const theirs = { ...own, key: 'r2', name: 'A rule of their own', projectId: second.projectId }
    const groups = { ...report!.groups, rules: { total: 7, by: { [first.projectId]: 1, [second.projectId]: 6 }, entries: [own, theirs] } }
    await t.admin`update spec_impact_reports set groups = ${groups}::jsonb where id = ${report!.id}`
    const read = async () => {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      return { text: out.text, rules: (out.rows('spec_impact_reports').find((r) => r.id === report!.id)!.groups as Groups).rules }
    }
    expect((await read()).rules).toEqual({ total: 7, hidden: 0, by: { [first.projectId]: 1, [second.projectId]: 6 }, entries: [own, theirs] } as never)
    await t.admin`update spec_projects set kind = 'private', private_of = ${first.projectId}, private_to = ${f.people.editor.userId} where id = ${second.projectId}`
    try {
      const { rules, text } = await read()
      expect(rules).toEqual({ total: 7, hidden: 6, by: { [first.projectId]: 1 }, entries: [own] } as never)
      expect(text).not.toContain('A rule of their own')
    } finally {
      await t.admin`update spec_projects set kind = 'project', private_of = null, private_to = null where id = ${second.projectId}`
      await t.admin`update spec_impact_reports set groups = ${report!.groups}::jsonb where id = ${report!.id}`
    }
  })

  test('RPO-5: where people read only the repositories that they can open on their Git host, a report names nothing of the code', async () => {
    await t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${f.orgA.id}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      const reports = out.rows('spec_impact_reports')
      expect(reports.map((r) => (r.groups as Groups).code)).toEqual(reports.map(() => ({ total: 1, hidden: 1, by: {}, entries: [] })) as never)
      expect(reports.map((r) => (r.groups as Groups).rules!.entries.length)).toEqual(reports.map(() => 1))
      expect(out.text).not.toContain(word('one', 'spec_impact_reports', 'code'))
      // what the report started from is a name that somebody typed; what the code has under it is the code's
      expect(out.text).toContain(word('one', 'spec_impact_reports', 'starts'))
      expect(out.text).not.toContain('PAYRUN')
    } finally {
      await t.admin`delete from org_git_settings where org_id = ${f.orgA.id}`
    }
  })

  test('a report that is not done has neither starts nor groups', async () => {
    const [waiting] = (await t.admin`
      insert into spec_impact_reports (id, org_id, project_id, spec_id, status, names, asked_at) values (${id()}, ${f.orgA.id}, ${first.projectId}, (select id from specs where project_id = ${first.projectId} limit 1), 'waiting', '[{"name":"HRFEED"}]', now()) returning id`) as Array<{ id: string }>
    try {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      expect(out.rows('spec_impact_reports').find((r) => r.id === waiting!.id)).toMatchObject({ status: 'waiting', names: [{ name: 'HRFEED' }], starts: null, groups: null, counts: null, missing: null })
    } finally {
      await t.admin`delete from spec_impact_reports where id = ${waiting!.id}`
    }
  })

  test('RUL-5: what the agent made of an answer is there once its person said yes, not while it waits and not when they said no', async () => {
    for (const state of ['proposed', 'refused']) {
      await t.admin`update expert_statements set state = ${state} where project_id = ${second.projectId}`
      const out = await exported(f.orgA.id, f.people.owner.userId)
      expect({ state, projects: [...new Set(out.rows('expert_statements').map((r) => r.project_id))] }).toEqual({ state, projects: [first.projectId] })
      // the question and the answer in the person's own words are the project's
      expect(out.text).toContain(word('two', 'expert_questions', 'answer'))
    }
    await t.admin`update expert_statements set state = 'confirmed' where project_id = ${second.projectId}`
  })

  test('OLD-5: while a sample is graded, nothing says which of its rules go to a second person', async () => {
    await t.admin`update rule_samples set ended_at = null where project_id = ${second.projectId}`
    try {
      const out = await exported(f.orgA.id, f.people.owner.userId)
      const of = (table: string, column: string, projectId: string) => [...new Set(out.rows(table).filter((r) => r.project_id === projectId).map((r) => r[column]))]
      expect(of('rule_sample_rules', 'is_double', second.projectId)).toEqual([null])
      expect(of('rule_samples', 'seed', second.projectId)).toEqual([null])
      expect(of('rule_sample_rules', 'is_double', first.projectId)).toEqual([true])
      expect(of('rule_samples', 'seed', first.projectId)).toEqual([word('one', 'rule_samples', 'seed')])
    } finally {
      await t.admin`update rule_samples set ended_at = ${AT} where project_id = ${second.projectId}`
    }
  })
})
