/**
 * QAL-4 (#2107) on PostgreSQL: what an organisation's export says of old systems, of what replaces them and of features in the code
 * (export-replacement-tables.ts). Every table has a row in which each free text is a word of its own, `<table>.<column>Open`, and the
 * archive that an Owner gets is opened and searched for each of them. The same rows are written a second time in somebody's private
 * area: nothing of these may be in the archive. Columns that a query must not read hold {@link NEVER}.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archiveOf } from '../../specs/private-areas/__tests__/archive.ts'
import { privateWorld, type PrivateWorld } from '../../specs/private-areas/__tests__/world.ts'
import { registerReplacementWordsExportPart } from '../../specs/parity/own-words-export.ts'
import { REPLACEMENT_TABLE_FILES } from '../export-replacement-tables.ts'

setDefaultTimeout(60_000)

const AT = '2026-12-01T10:00:00.000Z'
const DAY = '2026-12-02'
/** What is in no export, as a word and as a digest. */
const NEVER = 'Vexillology'
const NEVER_KEY = 'decafbad'.repeat(8)
const SHA = 'c0ffee12'.repeat(5)

let p: PrivateWorld
let tmp: string

beforeAll(async () => {
  p = await privateWorld()
  tmp = mkdtempSync(join(tmpdir(), 'export-replacement-'))
}, 120_000)
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true })
  await p?.close()
}, 60_000)

type Fields = Record<string, unknown>

/** Writes rows as they are, without the rows of other tables that they name: these are not what is tested here. */
async function put(rows: Array<[table: string, row: Fields]>): Promise<void> {
  await p.w.t.admin.begin(async (sql) => {
    await sql.unsafe('set local session_replication_role = replica')
    for (const [table, row] of rows) {
      const names = Object.keys(row).map((c) => `"${c}"`).join(', ')
      await sql.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(row)])
    }
  })
}

interface About {
  projectId: string
  /** Two documents of the project: a comparison is about features that are there. */
  documentIds: [string, string]
}

/** One row of every table. `w('name')` is the word of that column of that table. */
function rowsAbout(about: About, tail: string): Array<[string, Fields]> {
  const org_id = p.A
  const by = p.P.lead.userId
  const project_id = about.projectId
  const [document_id, other_id] = about.documentIds
  const id = () => randomUUID()
  const [plan, item, rule, group, day, closing, date, cutover, run, recovery, area, retirement, recheck, fork, comparison, row] = Array.from({ length: 16 }, id) as string[]
  const of = (table: string, fields: (w: (column: string) => string) => Fields): [string, Fields] => [table, { org_id, ...fields((column) => `${table}.${column}${tail}`) }]
  return [
    of('parity_plans', (w) => ({ id: plan, project_id, name: w('name'), new_feature_title: w('new_feature_title'), old_project_id: id(), old_project_name: w('old_project_name'), old_feature_title: w('old_feature_title'), synced: NEVER, synced_at: AT, quiet_goal: 30, created_by: by })),
    of('parity_items', (w) => ({ id: item, project_id, plan_id: plan, level: 'rule', parent_id: id(), position: 0, depth: 2, old_name: w('old_name'), old_ref: w('old_ref'), old_text: w('old_text'), old_digest: NEVER, state: 'changed', decision: 'changed', reason: w('reason'), decided_by: by, decided_at: AT, judged: { said: w('judged') }, look_again: ['old_wording'], look_again_at: AT })),
    of('parity_targets', (w) => ({ id: id(), project_id, plan_id: plan, item_id: item, name: w('name'), ref: w('ref'), text: w('text'), digest: NEVER, created_by: by })),
    of('parity_events', (w) => ({ id: id(), project_id, plan_id: plan, item_id: item, batch_id: id(), kind: 'decided', actor_user_id: by, data: { reason: w('data') } })),
    of('parity_proposals', (w) => ({ id: id(), project_id, plan_id: plan, item_id: item, state: 'rejected', features: [{ name: w('features') }], rules: [{ name: w('rules') }], note: w('note'), created_by: by, answered_by: by, answered_at: AT })),
    of('parity_steps', (w) => ({ id: id(), project_id, plan_id: plan, position: 0, name: w('name'), planned_on: DAY, entry: w('entry'), exit: w('exit'), way_back: w('way_back'), features: { name: w('features') }, records: { name: w('records') }, places: [id()], places_answer: 'set', created_by: by })),
    of('parity_records', (w) => ({ id: id(), project_id, plan_id: plan, position: 0, name: w('name'), features: [document_id], created_by: by })),
    of('parity_runs', () => ({ id: day, project_id, plan_id: plan, day: DAY, cases: 9, equal_cases: 8, row_count: 1, expected: 1, known: 0, fresh: 0, digest: NEVER_KEY, imported_by: by, imported_at: AT, replaced: 0 })),
    of('parity_run_rows', (w) => ({ run_id: day, n: 1, case_key: w('case_key'), field: w('field'), old_value: w('old_value'), new_value: w('new_value'), group_name: w('group_name'), rule_id: rule })),
    of('parity_run_rules', (w) => ({ id: rule, project_id, plan_id: plan, field: w('field'), condition: { is: w('condition') }, groups: [w('groups')], reason: w('reason'), until: DAY, created_by: by, deleted_at: AT })),
    of('parity_run_groups', (w) => ({ id: group, project_id, plan_id: plan, field: w('field'), pattern: { is: w('pattern') }, key: NEVER_KEY, state: 'new_wrong', note: w('note'), decided_by: by, decided_at: AT, suggestion: { said: w('suggestion') }, first_day: DAY, last_day: DAY })),
    of('parity_run_sums', (w) => ({ run_id: day, target_id: rule, target: 'rule', row_count: 1, cases: 1, facts: { said: w('facts') } })),
    of('parity_closings', (w) => ({ id: closing, project_id, plan_id: plan, switched_off_on: DAY, closed_at: AT, closed_by: by, open_reason: w('open_reason'), proposal: { said: w('proposal') }, created_by: by })),
    of('parity_closing_points', (w) => ({ id: id(), project_id, closing_id: closing, kind: 'account', made_by: 'person', name: w('name'), note: w('note'), unknown: w('unknown'), details: { said: w('details') }, sources: [w('sources')], owner_id: by, proof_kind: 'text', proof: w('proof'), proof_by: by, proof_at: AT, created_by: by })),
    of('parity_closing_dates', (w) => ({ id: date, project_id, closing_id: closing, kind: 'delete', made_by: 'person', name: w('name'), due_on: DAY, every_years: 1, role: 'owner', told_on: DAY, done_on: DAY, created_by: by })),
    of('parity_closing_checks', (w) => ({ id: id(), project_id, date_id: date, due_on: DAY, worked: true, note: w('note'), done_by: by, done_at: AT })),
    of('cutover_plans', (w) => ({ id: cutover, project_id, name: w('name'), time_zone: 'Europe/Berlin', starts_at: '2026-12-02T22:00', ends_at: '2026-12-03T06:00', contacts: w('contacts'), proposal: { said: w('proposal') }, created_by: by })),
    of('cutover_steps', (w) => ({ id: id(), project_id, plan_id: cutover, position: 0, kind: 'work', name: w('name'), owner_name: w('owner_name'), deputy_name: w('deputy_name'), starts_at: '2026-12-02T22:00', minutes: 5, waits_for: [id()], check_text: w('check_text'), undo_text: w('undo_text'), conditions: [w('conditions')], created_by: by })),
    of('cutover_runs', (w) => ({ id: run, project_id, plan_id: cutover, kind: 'real', plan: { name: w('plan') }, started_by: by, started_at: AT, ended_at: AT, outcome: 'done', late_minutes: 3 })),
    of('cutover_entries', (w) => ({ run_id: run, n: 1, at: AT, by_user: by, kind: 'problem', body: w('body'), open_steps: [id()] })),
    of('recovery_runs', (w) => ({ id: recovery, project_id, state: 'paused', pause: 'failures', error: NEVER, files_per_area: 40, with_covered: false, with_tests: true, repository_ids: [id()], repositories: [{ name: w('repositories') }], budget_usd: 12.5, spent_usd: 3.25, failures: 4, budget_told_usd: 9, tree: { read: [{ name: w('tree') }] }, model_word: 'strong', way: 'tree', read_at: AT, created_by: by, started_by: by })),
    of('recovery_features', (w) => ({ id: id(), project_id, run_id: recovery, position: 1, code: 'ORD', name: w('name'), sentence: w('sentence'), places: [w('places')], sources: [w('sources')], differences: [w('differences')], files: 3, state: 'left_out', reason: w('reason') })),
    of('recovery_tree_changes', (w) => ({ id: id(), project_id, run_id: recovery, tree_version: 2, changed_by: 'agent', user_id: by, ask: w('ask'), state: 'made', answer: w('answer'), before: { rows: [NEVER], added: [] }, ended_at: AT })),
    of('recovery_report_lines', (w) => ({ id: id(), project_id, same_key: NEVER_KEY, files: [], score: 60, costs: ['money'], reason: w('reason'), weighed_by: 'agent', choice: 'other', decision: w('decision'), why: w('why'), decided_by: by, decided_at: AT })),
    of('recovery_areas', (w) => ({ id: area, project_id, run_id: recovery, position: 1, repository_id: id(), repository_name: w('repository_name'), name: w('name'), paths: [w('paths')], files: 3, state: 'left_out', reason: w('reason'), last_error: NEVER, cost_usd: 0.5, page: 'part', page_key: NEVER, page_name: 'ordering-part', suggested: 2, branch: { features: [w('branch')], neighbours: [], others: [] } })),
    of('recovery_documents', (w) => ({ id: id(), run_id: recovery, area_id: area, kind: 'feature', name: w('name'), title: w('title'), title_key: NEVER, parent: w('parent'), message_id: id(), proposal_id: NEVER, rules_from: w('rules_from') })),
    of('recovery_promises', (w) => ({ id: id(), run_id: recovery, area_id: area, message_id: id(), says: w('says'), tracker_id: id(), ticket_key: w('ticket_key'), comment: 2, label: w('label'), heading_path: [w('heading_path')], quote: w('quote'), quote_key: NEVER_KEY, found_at: AT, created_at: AT })),
    of('recovery_orders', (w) => ({ id: id(), run_id: recovery, message_id: id(), tracker_id: id(), ticket_key: w('ticket_key'), comment: 2, label: w('label'), quote: w('quote'), quote_key: NEVER_KEY, created_at: AT })),
    of('feature_rules', (w) => ({ id: id(), project_id, document_id, ref: w('ref'), text: w('text'), section: 'behaviour', heading: w('heading'), position: 0, gone_at: AT, retired_at: AT, retired_reason: w('retired_reason'), text_key: NEVER_KEY, confirmed_at: AT, confirmed_by: by, confirmed_text: w('confirmed_text'), confirmed_key: NEVER_KEY, read_text: w('read_text') })),
    of('feature_code_commits', () => ({ project_id, document_id, repository_id: id(), commit_sha: SHA, found_at: AT })),
    of('feature_place_states', () => ({ project_id, document_id, place_id: id(), state: 'live', since: DAY })),
    of('feature_place_changes', (w) => ({ id: id(), project_id, at: AT, by_user: by, step_id: id(), step_name: w('step_name'), cells: { name: w('cells') }, cell_count: 1 })),
    of('feature_retirements', (w) => ({ id: retirement, project_id, document_id, state: 'brought_back', reason: w('reason'), retire_on: DAY, touched: w('touched'), told: w('told'), parts: { said: w('parts') }, asked_by: by, asked_at: AT, decided_by: by, decided_at: AT, decision_note: w('decision_note'), retired_at: AT, back_by: by, back_at: AT, back_reason: w('back_reason'), updated_at: AT })),
    of('feature_retirement_work', (w) => ({ id: id(), project_id, retirement_id: retirement, work_item_id: id(), decision: 'goes_on', note: w('note'), decided_by: by, decided_at: AT })),
    of('feature_rechecks', () => ({ id: recheck, project_id, state: 'failed', error: NEVER, files: 3, ended_at: AT, created_by: by })),
    of('feature_recheck_items', (w) => ({ id: id(), project_id, recheck_id: recheck, document_id, position: 1, verdict: 'changed', reason: w('reason'), commits: [w('commits')], pairs: [w('pairs')], state: 'failed', error: NEVER, findings: [w('findings')], rights: { said: w('rights') }, unsaid: { said: w('unsaid') }, cost_usd: 0.25 })),
    of('fork_comparisons', () => ({ id: fork, project_id, repository_id: id(), state: 'failed', error: NEVER, error_side: 'fork', base_commit: SHA, fork_commit: SHA, history: 'common', ancestor: SHA, looked_at: AT, created_by: by })),
    of('fork_comparison_items', (w) => ({ id: id(), project_id, comparison_id: fork, position: 1, area: w('area'), verdict: 'unknown', reason: w('reason'), pairs: [w('pairs')], places: [w('places')], digest: NEVER_KEY, state: 'failed', error: NEVER, findings: [w('findings')], cost_usd: 0.25 })),
    of('feature_pair_refusals', () => ({ feature_a: [document_id, other_id].sort()[0], feature_b: [document_id, other_id].sort()[1], refused_by: by })),
    ...comparisonOf([document_id, other_id], tail, comparison!, row!),
  ]
}

function comparisonOf(documents: string[], tail: string, comparison = randomUUID() as string, row = randomUUID() as string): Array<[string, Fields]> {
  const [org_id, by] = [p.A, p.P.lead.userId]
  return [
    ['feature_comparisons', { id: comparison, org_id, created_by: by, compared_by: by, compared_at: AT }],
    ...documents.map((document_id): [string, Fields] => ['feature_comparison_features', { org_id, comparison_id: comparison, document_id, added_by: by }]),
    ['feature_comparison_rows', { id: row, org_id, comparison_id: comparison, position: 1, about: `feature_comparison_rows.about${tail}`, result: 'different', note: `feature_comparison_rows.note${tail}` }],
    ['feature_comparison_cells', { org_id, comparison_id: comparison, row_id: row, rule_id: randomUUID(), text_key: NEVER_KEY }],
  ]
}

async function twoDocuments(name: string, projectId: string): Promise<About> {
  const ids: string[] = []
  for (const n of [1, 2]) {
    const page = await p.note(p.P.lead, projectId, `${name}-${n}.md`, `# ${name} ${n}\n\nA line.\n`)
    ids.push(((await p.w.t.admin`select document_id as "documentId" from knowledge_files where id = ${page.id}`) as [{ documentId: string }])[0].documentId)
  }
  return { projectId, documentIds: ids as [string, string] }
}

const linesOf = (archive: Record<string, string>, table: string): Fields[] =>
  archive[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Fields)

/** The words that a set of rows holds, each with its table. */
const wordsIn = (rows: Array<[string, Fields]>) => rows.flatMap(([table, row]) => [...JSON.stringify(row).matchAll(/[a-z_]+\.[a-z_]+(?:Open|Area|Both)/g)].map(([word]) => ({ table, word })))
/** Every id that the rows gave themselves or point at, but for the organisation and the person. */
const idsIn = (rows: Array<[string, Fields]>) => [...new Set(rows.flatMap(([, row]) => [...JSON.stringify(row).matchAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g)].map(([id]) => id)))].filter((id) => id !== p.A && id !== p.P.lead.userId)

describe('old systems, what replaces them and features in the code, in the export of an organisation', () => {
  let archive: Record<string, string>
  let [open, area, later] = [] as unknown as [About, About, About]
  let [openRows, areaRows, bothRows] = [] as unknown as Array<Array<[string, Fields]>>
  const everything = () => Object.values(archive).join('\n')

  beforeAll(async () => {
    open = await twoDocuments('Open', p.project.id)
    area = await twoDocuments('Area', await p.areaOf(p.P.lead))
    later = await twoDocuments('Later', p.project.id)
    openRows = rowsAbout(open, 'Open')
    areaRows = rowsAbout(area, 'Area')
    // one feature that everybody may read, and one of the private area: who may not read both gets nothing of the two
    const both = [open.documentIds[0], area.documentIds[0]].sort()
    bothRows = [...comparisonOf(both, 'Both'), ['feature_pair_refusals', { org_id: p.A, feature_a: both[0], feature_b: both[1], refused_by: p.P.lead.userId }]]
    // the ids of a pair are in their order: here the feature of the private area is the first of the two
    const [first, second] = [area.documentIds[0], later.documentIds[0]].sort()
    bothRows.push(['feature_pair_refusals', { org_id: p.A, feature_a: first, feature_b: second, refused_by: p.P.lead.userId }])
    await put([...openRows, ...areaRows, ...bothRows])
    archive = await archiveOf(p, 'owner', p.org('/exports'), tmp)
  }, 120_000)

  test('every table has its file with its columns, and each word that somebody typed is in it', () => {
    expect(openRows.map(([table]) => table).filter((table, i, all) => all.indexOf(table) === i).sort()).toEqual(Object.keys(REPLACEMENT_TABLE_FILES).sort())
    for (const [table, file] of Object.entries(REPLACEMENT_TABLE_FILES)) {
      const lines = linesOf(archive, table)
      expect({ table, rows: lines.length }).toEqual({ table, rows: table === 'feature_comparison_features' ? 2 : 1 })
      for (const line of lines) expect({ table, keys: Object.keys(line) }).toEqual({ table, keys: [...file.columns] })
    }
    const words = wordsIn(openRows)
    expect(words.length).toBeGreaterThan(80)
    expect(words.filter(({ table, word }) => !archive[`tables/${table}.jsonl`]!.includes(word))).toEqual([])
  })

  test('numbers, days and lists come as they are, and who did it is named', () => {
    const by = p.P.lead.userId
    expect(linesOf(archive, 'parity_items')[0]).toMatchObject({ depth: 2, late: false, look_again: ['old_wording'], decided_by: by, decided_at: AT })
    expect(linesOf(archive, 'parity_steps')[0]).toMatchObject({ planned_on: DAY, done_on: null, places: [expect.stringMatching(/^[0-9a-f-]{36}$/)] })
    expect(linesOf(archive, 'parity_records')[0]).toMatchObject({ features: [open.documentIds[0]] })
    expect(linesOf(archive, 'parity_runs')[0]).toMatchObject({ day: DAY, cases: 9, equal_cases: 8, imported_by: by })
    expect(linesOf(archive, 'parity_run_rules')[0]).toMatchObject({ until: DAY, groups: ['parity_run_rules.groupsOpen'], deleted_at: AT })
    expect(linesOf(archive, 'parity_run_groups')[0]).toMatchObject({ first_day: DAY, last_day: DAY, state: 'new_wrong' })
    expect(linesOf(archive, 'parity_closings')[0]).toMatchObject({ switched_off_on: DAY, closed_by: by })
    expect(linesOf(archive, 'parity_closing_dates')[0]).toMatchObject({ due_on: DAY, told_on: DAY, done_on: DAY, every_years: 1 })
    expect(linesOf(archive, 'parity_closing_checks')[0]).toMatchObject({ due_on: DAY, worked: true, done_by: by })
    expect(linesOf(archive, 'cutover_steps')[0]).toMatchObject({ starts_at: '2026-12-02T22:00', waits_for: [expect.any(String)], conditions: ['cutover_steps.conditionsOpen'] })
    expect(linesOf(archive, 'cutover_entries')[0]).toMatchObject({ n: 1, by_user: by, open_steps: [expect.any(String)] })
    expect(linesOf(archive, 'recovery_runs')[0]).toMatchObject({ state: 'paused', repository_ids: [expect.any(String)], budget_usd: '12.50', spent_usd: '3.250000' })
    expect(linesOf(archive, 'feature_place_states')[0]).toMatchObject({ state: 'live', since: DAY })
    expect(linesOf(archive, 'feature_retirements')[0]).toMatchObject({ retire_on: DAY, asked_by: by, decided_by: by, back_by: by })
    expect(linesOf(archive, 'fork_comparisons')[0]).toMatchObject({ base_commit: SHA, history: 'common' })
  })

  test('nothing of a private area, nor of a comparison with one of its features', () => {
    const all = everything()
    const known = new Set([...idsIn(openRows), ...later.documentIds])
    const ofArea = [...idsIn(areaRows), ...idsIn(bothRows).filter((id) => !known.has(id))]
    expect(ofArea.length).toBeGreaterThan(40)
    expect({
      words: [...wordsIn(areaRows), ...wordsIn(bothRows)].filter(({ word }) => all.includes(word)),
      ids: Object.entries(archive).flatMap(([file, text]) => ofArea.filter((id) => text.includes(id)).map((id) => ({ file, id }))),
    }).toEqual({ words: [], ids: [] })
  })

  test('no digest, and nothing of how a job of the service ran', () => {
    const all = everything()
    expect([NEVER, NEVER_KEY].filter((word) => all.includes(word))).toEqual([])
  })

  test('a person who asks for their own data finds what they said themselves, and nobody else does', async () => {
    registerReplacementWordsExportPart()
    const own = await archiveOf(p, 'lead', '/api/v1/me/export', tmp)
    const text = own['replacement-words.json']!
    const [org, ...more] = JSON.parse(text) as Array<Record<string, Fields[]>>
    expect(more).toEqual([])
    const said = (table: string, column: string) => [`${table}.${column}Area`, `${table}.${column}Open`]
    const list = (key: string, field: string) => org![key]!.map((entry) => entry[field]).sort()
    expect(org).toMatchObject({ orgId: p.A })
    expect({
      decisions: list('decisions', 'reason'),
      names: list('decisions', 'name'),
      refs: list('decisions', 'ref'),
      expected: list('expectedDifferences', 'reason'),
      expectedIn: list('expectedDifferences', 'field'),
      kinds: list('kindsOfDifferences', 'note'),
      closed: list('closedSystems', 'openReason'),
      proofs: list('proofs', 'proof'),
      points: list('proofs', 'name'),
      checks: list('checks', 'note'),
      log: list('switchOverLog', 'body'),
      asked: list('retirementsAsked', 'reason'),
      touched: list('retirementsAsked', 'touched'),
      told: list('retirementsAsked', 'told'),
      answered: list('retirementsAnswered', 'note'),
      back: list('broughtBack', 'reason'),
      work: list('openWork', 'note'),
      rules: list('confirmedRules', 'text'),
      ruleRefs: list('confirmedRules', 'ref'),
    }).toEqual({
      decisions: said('parity_items', 'reason'),
      names: said('parity_items', 'old_name'),
      refs: said('parity_items', 'old_ref'),
      expected: said('parity_run_rules', 'reason'),
      expectedIn: said('parity_run_rules', 'field'),
      kinds: said('parity_run_groups', 'note'),
      closed: said('parity_closings', 'open_reason'),
      proofs: said('parity_closing_points', 'proof'),
      points: said('parity_closing_points', 'name'),
      checks: said('parity_closing_checks', 'note'),
      log: said('cutover_entries', 'body'),
      asked: said('feature_retirements', 'reason'),
      touched: said('feature_retirements', 'touched'),
      told: said('feature_retirements', 'told'),
      answered: said('feature_retirements', 'decision_note'),
      back: said('feature_retirements', 'back_reason'),
      work: said('feature_retirement_work', 'note'),
      rules: said('feature_rules', 'confirmed_text'),
      ruleRefs: said('feature_rules', 'ref'),
    })
    expect(org!.closedSystems![0]).toMatchObject({ switchedOffOn: DAY, closedAt: AT })
    expect(org!.checks![0]).toMatchObject({ dueOn: DAY, worked: true, doneAt: AT })
    expect(JSON.parse((await archiveOf(p, 'owner', '/api/v1/me/export', tmp))['replacement-words.json']!)).toEqual([])
    expect(JSON.parse((await archiveOf(p, 'eddie', '/api/v1/me/export', tmp))['replacement-words.json']!)).toEqual([])
  })

  test('what a person said about a project that is closed to them by now is not in their own data either', async () => {
    // the same words, by somebody whose decision stands in an area that is not theirs
    await p.w.t.admin`update parity_items set decided_by = ${p.P.eddie.userId} where org_id = ${p.A}`
    const own = (await archiveOf(p, 'eddie', '/api/v1/me/export', tmp))['replacement-words.json']!
    await p.w.t.admin`update parity_items set decided_by = ${p.P.lead.userId} where org_id = ${p.A}`
    expect((JSON.parse(own) as Array<{ decisions: Fields[] }>)[0]!.decisions.map((d) => d.reason)).toEqual(['parity_items.reasonOpen'])
  })

  test('page after page: no row is lost and none comes twice, whatever a table is ordered by', async () => {
    // a project has one run under way
    const ended = { state: 'stopped', pause: null, ended_at: AT }
    // and one row for each line of its reports
    const others: Record<string, Fields> = { recovery_runs: ended, recovery_report_lines: { same_key: 'facade00'.repeat(8) } }
    await put(rowsAbout(await twoDocuments('More', p.project.id), 'More').map(([table, row]) => [table, { ...row, ...others[table] }]))
    // several lines of one day, of one switch-over and of one comparison: their keys have two parts
    for (const [table, key] of [['parity_run_rows', 'n'], ['cutover_entries', 'n']] as const) {
      for (const n of [2, 10, 11]) await put(linesOf(archive, table).map((line): [string, Fields] => [table, { ...line, [key]: n }]))
    }
    for (const table of ['parity_run_sums', 'feature_code_commits', 'feature_place_states', 'feature_comparison_cells'] as const) {
      const other = { parity_run_sums: 'target_id', feature_code_commits: 'repository_id', feature_place_states: 'place_id', feature_comparison_cells: 'rule_id' }[table]
      for (let n = 0; n < 3; n++) await put(linesOf(archive, table).map((line): [string, Fields] => [table, { ...line, [other]: randomUUID(), ...(table === 'feature_comparison_cells' ? { text_key: NEVER_KEY } : {}) }]))
    }
    for (const [table, file] of Object.entries(REPLACEMENT_TABLE_FILES)) {
      const read = async (limit: number) => {
        const rows: Fields[] = []
        for (let after: Fields | null = null; ; ) {
          const page: Fields[] = await p.w.t.db.withOrg(p.A, (tx) => file.page(tx, after, limit), { name: 'test.export_page', files: { userId: p.P.owner.userId } })
          rows.push(...page)
          if (page.length < limit) return rows.map((r) => JSON.stringify(r))
          after = page[page.length - 1]!
        }
      }
      const whole = await read(1000)
      expect({ table, several: whole.length > 1 }).toEqual({ table, several: true })
      expect({ table, rows: await read(1) }).toEqual({ table, rows: whole })
    }
  })
})
