/**
 * DSI-7: the rows of AI test sets (migration 0338): what is read of them, and the targets of the project's documents that name
 * one. Every function runs in the caller's transaction. A set is always asked for with its project.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AI_TEST_LIMITS,
  type AiTestCase,
  type AiTestCases,
  type AiTestCasesQuery,
  type AiTestCounts,
  type AiTestGroupCounts,
  type AiTestResult,
  type AiTestSetSummary,
  type AiTestSetVersion,
} from '@nexgile/platform-client'
import { AI_TARGET_NAMES, aiBehaviorOf, aiTargetsOf, testSetKey, type AiTarget, type AiTestSetFacts } from '@nexgile/spec-model/ai-behavior'
import { ApiError } from '../../http/errors.ts'
import { projectWritingStandard } from '../../specs/templates.ts'
import type { AiCase } from './file.ts'

const L = AI_TEST_LIMITS

export interface AiSetRow {
  id: string
  projectId: string
  name: string
  version: number
}

export async function readSet(tx: OrgTx, projectId: string, setId: string, opts: { forUpdate?: boolean } = {}): Promise<AiSetRow> {
  const [row] = await tx.named('tests.ai_sets.get')<AiSetRow>`
    select id, project_id as "projectId", name, version from ai_test_sets where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${setId}
    ${opts.forUpdate ? tx.fragment`for no key update` : tx.fragment``}`
  if (!row) throw new ApiError('not_found')
  return row
}

const day = (value: Date | string): string => (typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10))
const iso = (value: Date | string): string => new Date(value).toISOString()
const person = (id: string | null, name: string | null) => (id ? { id, name: name ? name.slice(0, 200) : null } : null)

/** The runs of a set, the last one first: of the latest day, then the one that was imported last. */
const LAST_FIRST = (tx: OrgTx) => tx.fragment`r.ran_on desc, r.created_at desc, r.id desc`

export async function listSets(tx: OrgTx, projectId: string, only?: string): Promise<AiTestSetSummary[]> {
  const rows = await tx.named('tests.ai_sets.list')<{
    id: string
    name: string
    version: number
    cases: number
    updatedAt: Date
    resultId: string | null
    model: string
    ranOn: string
    ranVersion: number
    ran: number
    correct: number
    dangerous: number | null
    handedOver: number | null
  }>`
    select s.id, s.name, s.version, v.cases, s.updated_at as "updatedAt", l.id as "resultId", l.model, to_char(l.ran_on, 'YYYY-MM-DD') as "ranOn", l.version as "ranVersion",
           l.cases as ran, l.correct, l.dangerous, l.handed_over as "handedOver"
    from ai_test_sets s join ai_test_set_versions v on v.org_id = s.org_id and v.set_id = s.id and v.version = s.version
    left join lateral (select r.* from ai_test_results r where r.org_id = s.org_id and r.set_id = s.id order by ${LAST_FIRST(tx)} limit 1) l on true
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and (${only ?? null}::uuid is null or s.id = ${only ?? null}::uuid)
    order by lower(s.name), s.id limit ${L.setsPerProject}`
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    version: r.version,
    cases: r.cases,
    updatedAt: iso(r.updatedAt),
    latest: r.resultId ? { id: r.resultId, model: r.model, ranOn: r.ranOn, version: r.ranVersion, counts: { cases: r.ran, right: r.correct, dangerous: r.dangerous, handedOver: r.handedOver } } : null,
  }))
}

export async function setCount(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('tests.ai_sets.count')<{ n: number }>`select count(*)::int as n from ai_test_sets where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

/** What the checks of a document ask (`runSpecChecks`, `aiTestSets`). */
export async function testSetFacts(tx: OrgTx, projectId: string): Promise<AiTestSetFacts[]> {
  return (await listSets(tx, projectId)).map((s) => ({ name: s.name, cases: s.cases, latest: s.latest && { model: s.latest.model, counts: s.latest.counts } }))
}

export async function versionsOf(tx: OrgTx, setId: string): Promise<AiTestSetVersion[]> {
  const rows = await tx.named('tests.ai_sets.versions')<{ version: number; cases: number; hidden: number; added: number | null; changed: number | null; gone: number | null; importedAt: Date; by: string | null; byName: string | null }>`
    select v.version, v.cases, v.hidden, v.added, v.changed, v.gone, v.imported_at as "importedAt", v.imported_by as by, u.display_name as "byName"
    from ai_test_set_versions v left join users u on u.id = v.imported_by
    where v.org_id = ${tx.orgId} and v.set_id = ${setId} order by v.version desc limit ${L.versionsPerSet}`
  return rows.map((r) => ({ version: r.version, cases: r.cases, hidden: r.hidden, changes: r.added === null ? null : { added: r.added, changed: r.changed!, gone: r.gone! }, importedAt: iso(r.importedAt), importedBy: person(r.by, r.byName) }))
}

/** Every case of a version, by its position. */
export async function casesOf(tx: OrgTx, setId: string, version: number): Promise<AiCase[]> {
  return tx.named('tests.ai_sets.all_cases')<AiCase>`
    select group_name as "group", input, expected, rules from ai_test_set_cases where org_id = ${tx.orgId} and set_id = ${setId} and version = ${version} order by position`
}

/** The group of each case of a version, by its position; empty for a version that does not exist. */
export async function groupsByPosition(tx: OrgTx, setId: string, version: number): Promise<string[]> {
  const rows = await tx.named('tests.ai_sets.case_groups')<{ group: string }>`
    select group_name as "group" from ai_test_set_cases where org_id = ${tx.orgId} and set_id = ${setId} and version = ${version} order by position`
  return rows.map((r) => r.group)
}

export async function insertVersion(tx: OrgTx, of: { setId: string; version: number; cases: readonly AiCase[]; hidden: number; changes: { added: number; changed: number; gone: number } | null; userId: string; at: Date }): Promise<void> {
  await tx.named('tests.ai_sets.version_insert')`
    insert into ai_test_set_versions (set_id, version, org_id, cases, hidden, added, changed, gone, imported_by, imported_at)
    values (${of.setId}, ${of.version}, ${tx.orgId}, ${of.cases.length}, ${of.hidden}, ${of.changes?.added ?? null}, ${of.changes?.changed ?? null}, ${of.changes?.gone ?? null}, ${of.userId}, ${of.at})`
  await tx.named('tests.ai_sets.cases_insert')`
    insert into ai_test_set_cases (set_id, version, position, org_id, group_name, input, expected, rules)
    select ${of.setId}, ${of.version}, c.position, ${tx.orgId}, c.value ->> 'group', c.value ->> 'input', c.value ->> 'expected', c.value ->> 'rules'
    from jsonb_array_elements(${JSON.stringify(of.cases)}::text::jsonb) with ordinality as c(value, position)`
}

// ---- runs ----

export interface AiResultRow {
  id: string
  version: number
  model: string
  ranOn: string
  counts: AiTestCounts
  ofCases: number
  groups: AiTestGroupCounts[]
  outcomes: string | null
  testRunId: string | null
  createdAt: Date
  createdBy: string | null
  createdByName: string | null
}

interface RawResult {
  id: string
  version: number
  model: string
  ranOn: string
  cases: number
  correct: number
  dangerous: number | null
  handedOver: number | null
  ofCases: number
  groups: AiTestGroupCounts[]
  outcomes: string | null
  testRunId: string | null
  createdAt: Date
  createdBy: string | null
  createdByName: string | null
}

export async function resultsOf(tx: OrgTx, setId: string, limit: number = L.resultsListed, only?: string): Promise<AiResultRow[]> {
  const rows = await tx.named('tests.ai_sets.results')<RawResult>`
    select r.id, r.version, r.model, to_char(r.ran_on, 'YYYY-MM-DD') as "ranOn", r.cases, r.correct, r.dangerous, r.handed_over as "handedOver", v.cases as "ofCases", r.groups, r.outcomes,
           t.id as "testRunId", r.created_at as "createdAt", r.created_by as "createdBy", u.display_name as "createdByName"
    from ai_test_results r join ai_test_set_versions v on v.org_id = r.org_id and v.set_id = r.set_id and v.version = r.version
    left join test_runs t on t.org_id = r.org_id and t.id = r.test_run_id and t.deleted_at is null
    left join users u on u.id = r.created_by
    where r.org_id = ${tx.orgId} and r.set_id = ${setId} and (${only ?? null}::uuid is null or r.id = ${only ?? null}::uuid)
    order by ${LAST_FIRST(tx)} limit ${limit}`
  return rows.map(({ cases, correct, dangerous, handedOver, ...r }) => ({ ...r, counts: { cases, right: correct, dangerous, handedOver } }))
}

export async function readResult(tx: OrgTx, setId: string, resultId: string): Promise<AiResultRow> {
  const [row] = await resultsOf(tx, setId, 1, resultId)
  if (!row) throw new ApiError('not_found')
  return row
}

export async function resultCount(tx: OrgTx, setId: string): Promise<number> {
  const [row] = await tx.named('tests.ai_sets.result_count')<{ n: number }>`select count(*)::int as n from ai_test_results where org_id = ${tx.orgId} and set_id = ${setId}`
  return row!.n
}

export const resultJson = (row: AiResultRow): AiTestResult => ({
  id: row.id,
  version: row.version,
  model: row.model,
  ranOn: day(row.ranOn),
  counts: row.counts,
  ofCases: row.ofCases,
  groups: row.groups,
  hasCases: row.outcomes !== null,
  testRunId: row.testRunId,
  createdAt: iso(row.createdAt),
  createdBy: person(row.createdBy, row.createdByName),
})

const LETTERS = { r: 'right', w: 'wrong', d: 'dangerous' } as const
const outcomeOf = (letter: string): Pick<AiTestCase, 'outcome' | 'handedOver'> => ({ outcome: LETTERS[letter.toLowerCase() as keyof typeof LETTERS] ?? null, handedOver: /^[RWD]$/.test(letter) })

/** A page of the cases of a version, or of those of a run with what came out of each. */
export async function casesPage(tx: OrgTx, set: AiSetRow, q: AiTestCasesQuery): Promise<AiTestCases> {
  const run = q.result ? await readResult(tx, set.id, q.result) : null
  const before = q.before ? await readResult(tx, set.id, q.before) : null
  if (before && run && before.version !== run.version) throw new ApiError('validation_failed', 'The two runs are of different versions of the test set.', { details: { reason: 'other_version' } })
  const version = run?.version ?? q.version ?? set.version
  const [now, was] = [run?.outcomes ?? '', before?.outcomes ?? '']
  const search = q.search ? `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null
  const where = tx.fragment`c.org_id = ${tx.orgId} and c.set_id = ${set.id} and c.version = ${version}
      and (${q.group ?? null}::text is null or c.group_name = ${q.group ?? null}::text)
      and (${search}::text is null or c.input ilike ${search}::text or c.expected ilike ${search}::text or c.rules ilike ${search}::text)
      and (${q.only !== 'not_right'}::boolean or lower(substr(${now}::text, c.position, 1)) in ('w', 'd'))
      and (${q.only !== 'worse'}::boolean or (lower(substr(${now}::text, c.position, 1)) in ('w', 'd') and lower(substr(${was}::text, c.position, 1)) = 'r')
           or (lower(substr(${now}::text, c.position, 1)) = 'd' and lower(substr(${was}::text, c.position, 1)) = 'w'))`
  const [count] = await tx.named('tests.ai_sets.cases_count')<{ n: number }>`select count(*)::int as n from ai_test_set_cases c where ${where}`
  const rows = await tx.named('tests.ai_sets.cases_page')<AiCase & { position: number }>`
    select c.position, c.group_name as "group", c.input, c.expected, c.rules from ai_test_set_cases c where ${where} order by c.position limit ${L.casesPage} offset ${q.offset}`
  return { items: rows.map((r) => ({ position: r.position, group: r.group, input: r.input, expected: r.expected, rules: r.rules, ...outcomeOf(now[r.position - 1] ?? '') })), total: count!.n, offset: q.offset }
}

// ---- the targets of the project's documents ----

export interface SpecTargets {
  specId: string
  specSlug: string
  specTitle: string
  /** What the document says about the model; empty: nothing. */
  model: string
  /** The targets that name the test set, each criterion once. */
  targets: AiTarget[]
}

/** The targets that name this test set, in the project's live specs, by the spec's title. */
export async function targetsOf(tx: OrgTx, set: Pick<AiSetRow, 'projectId' | 'name'>): Promise<SpecTargets[]> {
  // the names of the targets, as a note may name its test set without the words "test set"; the rest is for `aiTargetsOf` to say
  const targetNames = `(${Object.values(AI_TARGET_NAMES).flatMap((names) => Object.values(names)).join('|')})`
  const rows = await tx.named('tests.ai_sets.documents')<{ specId: string; specSlug: string; specTitle: string; markdown: string }>`
    select s.id as "specId", s.slug as "specSlug", s.title as "specTitle", d.markdown
    from specs s join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind = 'requirements' and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${set.projectId} and s.deleted_at is null and (d.markdown ~* '(test\\s*set|testsatz|jeu\\s+de\\s+tests?)' or d.markdown ~* ${targetNames})
    order by lower(s.title), s.id`
  if (rows.length === 0) return []
  const { language } = await projectWritingStandard(tx, set.projectId)
  const key = testSetKey(set.name)
  const out: SpecTargets[] = []
  let left: number = L.targetsListed
  for (const row of rows) {
    const seen = new Set<string>()
    const targets = aiTargetsOf(row.markdown, { language, testSets: [set.name] }).filter((t) => t.testSet !== null && testSetKey(t.testSet) === key && !seen.has(t.criterionId) && seen.add(t.criterionId)).slice(0, left)
    if (targets.length === 0) continue
    left -= targets.length
    out.push({ specId: row.specId, specSlug: row.specSlug, specTitle: row.specTitle, model: aiBehaviorOf(row.markdown)?.parts.model?.text ?? '', targets })
  }
  return out
}
