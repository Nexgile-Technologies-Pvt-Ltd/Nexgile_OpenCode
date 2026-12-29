/**
 * QAL-4 (#2107) on PostgreSQL: `code-words.json` of a person's own export (specs/code-words-export.ts). Three people say the same things: the
 * Lead in the project, Eddie in the Lead's private area (where he may not be), and the Lead again in words that an agent wrote for them. Each
 * text is a word of its own, so the archive of a person shows whose words it has.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXPORTED_COLUMNS } from '../../privacy/export-tables.ts'
import { registerCodeWordsExportPart } from '../code-words-export.ts'
import { archiveOf } from '../private-areas/__tests__/archive.ts'
import { privateWorld, type PrivateWorld } from '../private-areas/__tests__/world.ts'

setDefaultTimeout(60_000)

type Row = Record<string, unknown>
type Words = Record<string, Row[]>

const AT = '2026-12-01T10:20:30.123Z'
const DAY = '2026-12-02'
const KEY = 'a1'.repeat(32)
/** The parts of the file. */
const PARTS = ['impact', 'ruleChanges', 'overlaps', 'callers', 'versionPlans', 'risks', 'upgrades', 'words', 'answers', 'ruleChecks', 'grades', 'handbooks', 'programNotes', 'programs', 'personalDataKept']

let p: PrivateWorld
let tmp: string
let area: string
let mine: Array<[string, Row]>

/** Written without the rows of other tables that they name; every check of what a column may say holds. */
async function put(rows: ReadonlyArray<[table: string, row: Row]>): Promise<void> {
  await p.w.t.admin.begin(async (sql) => {
    await sql.unsafe('set local session_replication_role = replica')
    for (const [table, fields] of rows) {
      const row = { org_id: p.A, ...fields }
      const names = Object.keys(row).map((c) => `"${c}"`).join(', ')
      await sql.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(row)])
    }
  })
}

/** What `by` said in a project, about everything that the file has. */
function saidBy(by: string, project_id: string, tail: string): Array<[string, Row]> {
  const [api, sample, sampleRule, interview, table, specA, specB, program] = Array.from({ length: 8 }, () => randomUUID())
  const own = (row: Row): Row => ({ id: randomUUID(), project_id, ...row })
  const spec = (id: string): [string, Row] => ['specs', own({ id, slug: `s-${id.slice(0, 13)}`, title: 'A spec', type: 'feature', workflow: {}, created_at: AT, updated_at: AT })]
  const [spec_a, spec_b] = [specA!, specB!].sort()
  return [
    spec(specA!), spec(specB!),
    ['spec_impact_marks', own({ spec_id: specA, entry_key: 'b2'.repeat(16), print: 'x', mark: 'not_affected', reason: `Only a report ${tail}`, marked_by: by, marked_at: AT })],
    ['spec_rule_changes', own({ spec_id: specA, criterion_id: '1.2', criterion_text: 'It is refunded', rule_id: randomUUID(), action: 'replace', reason: `The law changed ${tail}`, status: 'active', source: 'person', created_by: by, created_at: AT, updated_at: AT })],
    ['spec_overlaps', { id: randomUUID(), spec_a, spec_b, level: 'conflict', found_at: AT, agreed_key: KEY, agreed_by: by, agreed_at: AT, agreed_how: `We go first ${tail}` }],
    ['spec_apis', own({ id: api, name: 'orders', created_at: AT })],
    ['spec_api_callers', { id: randomUUID(), api_id: api, name: `The till ${tail}`, contact: `till ${tail}`, note: `At night ${tail}`, routes: [], created_by: null, updated_by: by, created_at: AT, updated_at: AT }],
    ['spec_api_change_plans', { project_id, document_id: randomUUID(), version: `v2 ${tail}`, due: DAY, told: [`The branches ${tail}`], note: `In March ${tail}`, change_ids: [], updated_by: by, updated_at: AT }],
    ['vendor_risks', { project_id, platform: 'sap', way: 'program', risk: 'high', reason: `Nobody knows it ${tail}`, changed_by: by, changed_at: AT }],
    ['vendor_upgrade_findings', { project_id, upgrade_id: randomUUID(), repository_id: randomUUID(), object_key: `ZPAY ${tail}`, verdict: 'touched', names: [], said: 'nothing_to_do', reason: `It is switched off ${tail}`, said_by: by, said_by_agent: false, said_at: AT, said_about: 'x' }],
    ['word_changes', own({ way: 'exchange', words: [{ from: `Customer ${tail}`, to: 'Client', meaning: '', language: 'en' }], writing: `Short ${tail}`, state: 'done', created_by: by, created_at: AT, updated_at: AT })],
    ['expert_interviews', own({ id: interview, state: 'sent', expert_user_id: by, sent_at: AT, created_at: AT, updated_at: AT })],
    ['expert_questions', own({ interview_id: interview, position: 0, kind: 'rule', question: `Why 5 percent? ${tail}`, state: 'answered', option_chosen: `A contract ${tail}`, answer: `Of 1998 ${tail}`, who_words: `The office ${tail}`, answered_at: AT })],
    ['expert_questions', own({ interview_id: interview, position: 1, kind: 'rule', question: `Not answered yet ${tail}`, state: 'waiting' })],
    ['rule_check_answers', own({ check_id: randomUUID(), state: 'corrected', wording: `Five percent ${tail}`, right_text: `Six percent ${tail}`, code_wrong: true, answered_by: by, answered_at: AT })],
    ['rule_sample_rules', own({ id: sampleRule, sample_id: sample, place: 1, layer_id: randomUUID(), title: 'Checkout', rule_text: `A graded rule ${tail}`, text_key: KEY, code_key: KEY })],
    ['rule_sample_grades', own({ sample_id: sample, sample_rule_id: sampleRule, user_id: by, nth: 1, answer: 'nearly', right_text: `Nearly so ${tail}`, graded_at: AT })],
    ['old_spec_decisions', own({ kind: 'value', outcome: 'code', reason: `The handbook is old ${tail}`, old_keys: ['a'], now_side: 'code', decided_by: by, decided_at: AT })],
    ['lost_programs', own({ id: program, name: `Payroll ${tail}`, about: `It pays people ${tail}`, kind: 'pictures', created_by: by, created_at: AT, updated_at: AT })],
    ['lost_program_notes', own({ program_id: program, kind: 'wish', text: `Look at the end of the year ${tail}`, by_agent: false, created_by: by, created_at: AT })],
    ['lost_program_notes', own({ program_id: program, kind: 'question', text: `What is code 7? ${tail}`, answer: `A bonus ${tail}`, by_agent: true, created_at: AT, done_by: by, done_at: AT })],
    ['config_tables', own({ id: table, name: `T511 ${tail.toLowerCase()}`, key_columns: ['a'], version: 1, created_at: AT, updated_at: AT })],
    ['config_table_versions', { table_id: table, version: 1, taken_on: DAY, columns: ['a', 'clerk'], kept: ['clerk'], keep_reason: `A role, not a name ${tail}`, row_count: 0, imported_by: by, imported_at: AT }],
  ]
}

const wordsOf = async (who: 'lead' | 'eddie' | 'owner'): Promise<Array<{ orgId: string } & Words>> => JSON.parse((await archiveOf(p, who, '/api/v1/me/export', tmp))['code-words.json']!) as Array<{ orgId: string } & Words>

beforeAll(async () => {
  registerCodeWordsExportPart()
  p = await privateWorld()
  tmp = mkdtempSync(join(tmpdir(), 'code-words-'))
  area = await p.areaOf(p.P.lead)
  mine = saidBy(p.P.lead.userId, p.project.id, 'Lead')
  await put([...mine, ...saidBy(p.P.eddie.userId, area, 'Eddie')])
}, 120_000)
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true })
  await p?.close()
}, 60_000)

describe('what a person said about code and its rules, in their own export', () => {
  test('is each word that they typed, with what it was about and when', async () => {
    const own = await wordsOf('lead')
    expect(own.map((o) => o.orgId)).toEqual([p.A])
    const { orgId: _, ...words } = own[0]!
    expect(Object.keys(words)).toEqual(PARTS)
    const project = { projectId: p.project.id }
    const [spec] = mine[0]!.slice(1) as [Row]
    expect(words).toEqual({
      impact: [{ ...project, specId: spec.id, mark: 'not_affected', reason: 'Only a report Lead', markedAt: AT }],
      ruleChanges: [{ ...project, specId: spec.id, criterionId: '1.2', action: 'replace', reason: 'The law changed Lead', createdAt: AT }],
      overlaps: [{ specId: expect.any(String), otherSpecId: expect.any(String), agreed: 'We go first Lead', agreedAt: AT }],
      callers: [{ apiId: expect.any(String), name: 'The till Lead', contact: 'till Lead', note: 'At night Lead', updatedAt: AT }],
      versionPlans: [{ ...project, documentId: expect.any(String), version: 'v2 Lead', told: ['The branches Lead'], note: 'In March Lead', updatedAt: AT }],
      risks: [{ ...project, platform: 'sap', way: 'program', risk: 'high', reason: 'Nobody knows it Lead', changedAt: AT }],
      upgrades: [{ ...project, upgradeId: expect.any(String), component: 'ZPAY Lead', said: 'nothing_to_do', reason: 'It is switched off Lead', saidAt: AT }],
      words: [{ ...project, words: [{ from: 'Customer Lead', to: 'Client', meaning: '', language: 'en' }], writing: 'Short Lead', createdAt: AT }],
      answers: [{ ...project, interviewId: expect.any(String), question: 'Why 5 percent? Lead', chosen: 'A contract Lead', answer: 'Of 1998 Lead', whoKnows: 'The office Lead', answeredAt: AT }],
      ruleChecks: [{ ...project, rule: 'Five percent Lead', state: 'corrected', right: 'Six percent Lead', isCodeWrong: true, answeredAt: AT }],
      grades: [{ ...project, rule: 'A graded rule Lead', answer: 'nearly', right: 'Nearly so Lead', gradedAt: AT }],
      handbooks: [{ ...project, kind: 'value', outcome: 'code', reason: 'The handbook is old Lead', decidedAt: AT }],
      programNotes: expect.arrayContaining([
        { ...project, programId: expect.any(String), kind: 'wish', text: 'Look at the end of the year Lead', isByAgent: false, createdAt: AT, answer: null, answeredAt: null },
        { ...project, programId: expect.any(String), kind: 'question', text: 'What is code 7? Lead', isByAgent: true, createdAt: AT, answer: 'A bonus Lead', answeredAt: AT },
      ]),
      programs: [{ ...project, name: 'Payroll Lead', about: 'It pays people Lead', createdAt: AT }],
      personalDataKept: [{ tableId: expect.any(String), version: 1, columns: ['clerk'], reason: 'A role, not a name Lead', importedAt: AT }],
    } as never)
    expect(words.programNotes).toHaveLength(2)
  })

  test('has nothing of a private area that is closed to them, nor of what somebody else said', async () => {
    expect(await wordsOf('eddie')).toEqual([])
    expect(await wordsOf('owner')).toEqual([])
    // the same words are there once the area is a project like others: it is the lock that keeps them out
    await p.w.t.admin`update spec_projects set kind = 'project', private_of = null, private_to = null where id = ${area}`
    try {
      const [own] = await wordsOf('eddie')
      expect(PARTS.map((part) => [part, own![part]!.length > 0])).toEqual(PARTS.map((part) => [part, true]))
      expect(JSON.stringify(own)).not.toContain('Lead')
    } finally {
      await p.w.t.admin`update spec_projects set kind = 'private', private_of = ${p.project.id}, private_to = ${p.P.lead.userId} where id = ${area}`
    }
  })

  test('two specs that overlap, one of them in a private area: what was agreed stays out', async () => {
    const specs = (await p.w.t.admin`select id, project_id from specs where org_id = ${p.A} and project_id in (${p.project.id}, ${area})`) as Array<{ id: string; project_id: string }>
    const [spec_a, spec_b] = [specs.find((s) => s.project_id === p.project.id)!.id, specs.find((s) => s.project_id === area)!.id].sort()
    const id = randomUUID()
    await put([['spec_overlaps', { id, spec_a, spec_b, level: 'area', found_at: AT, agreed_key: KEY, agreed_by: p.P.eddie.userId, agreed_at: AT, agreed_how: 'Between the two of us' }]])
    expect(await wordsOf('eddie')).toEqual([])
    await p.w.t.admin`delete from spec_overlaps where id = ${id}`
  })

  test('has no words that the agent or an automation wrote for them, and none that somebody else wrote over theirs', async () => {
    const { lead, owner } = p.P
    await put([
      ['spec_rule_changes', { ...mine.find(([table]) => table === 'spec_rule_changes')![1], id: randomUUID(), rule_id: randomUUID(), source: 'agent', reason: 'Words of the agent' }],
      ['spec_rule_changes', { ...mine.find(([table]) => table === 'spec_rule_changes')![1], id: randomUUID(), rule_id: randomUUID(), source: 'automation', reason: 'Words of an automation' }],
      ['spec_rule_changes', { ...mine.find(([table]) => table === 'spec_rule_changes')![1], id: randomUUID(), rule_id: randomUUID(), source: 'mcp', reason: 'With a program of theirs' }],
      ['vendor_upgrade_findings', { ...mine.find(([table]) => table === 'vendor_upgrade_findings')![1], object_key: 'ZAGENT', said: 'maybe', said_by_agent: true, reason: 'Words of the agent' }],
      ['lost_program_notes', { ...mine.find(([table]) => table === 'lost_program_notes')![1], id: randomUUID(), by_agent: true, text: 'Words of the agent' }],
    ])
    await p.w.t.admin`update spec_api_callers set created_by = ${lead.userId}, updated_by = ${owner.userId} where org_id = ${p.A} and updated_by = ${lead.userId}`
    const [own] = await wordsOf('lead')
    expect(JSON.stringify(own)).not.toMatch(/Words of (the agent|an automation)/)
    expect(own!.ruleChanges!.map((r) => r.reason).sort()).toEqual(['The law changed Lead', 'With a program of theirs'])
    expect(own!.callers).toEqual([])
    expect((await wordsOf('owner'))[0]!.callers!.map((c) => c.name)).toEqual(['The till Lead'])
  })

  test('leaves out an organisation that is deleted', async () => {
    await p.w.t.admin`update organizations set deleted_at = now() where id = ${p.A}`
    expect(await wordsOf('lead')).toEqual([])
    await p.w.t.admin`update organizations set deleted_at = null where id = ${p.A}`
  })

  test('the inventory names every table that it reads', () => {
    for (const [table] of mine) {
      if (['specs', 'spec_apis', 'expert_interviews', 'config_tables'].includes(table)) continue
      expect({ table, isNamed: table in EXPORTED_COLUMNS.personal }).toEqual({ table, isNamed: true })
    }
  })
})
