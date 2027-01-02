/**
 * The test case tables (TST-1 step 1): numbers, cases, their labels, work items and criteria, history and comments,
 * read and written inside the caller's `withOrg` transaction. Answers are built here too (`summaryJson`, `caseJson`).
 *
 * Numbers: `TC-<n>` comes from `test_counters` with an upsert that returns the previous value in the insert's
 * transaction; the counter row is locked until the transaction ends, so concurrent creates of a project never share a
 * number and a rolled-back create gives its number back.
 *
 * Lists page by offset (`o.<n>` in base64url): a project holds at most 5,000 live cases, and the groupings order by
 * fields a keyset cursor would have to carry.
 */
import type { OrgTx } from '@nexgile/db'
import {
  criterionRef,
  parseCriterionRef,
  testBugKey,
  testBugTitle,
  testCaseKey,
  TEST_BUG_LIMITS,
  workItemKey,
  type TestCase,
  type TestCaseBug,
  type TestCaseCriterion,
  type TestCaseGroup,
  type TestCaseGroupCount,
  type TestCaseListQuery,
  type TestCaseOrigin,
  type TestCaseStatus,
  type TestResult,
  type SpecVariantMark,
  type TestCaseSummary,
  type TestCaseVariantResult,
  type TestCaseWorkItem,
  type TestComment,
  type TestActorSource,
  type TestEventSource,
  type TestStepView,
  type WorkItemLabel,
  type WorkItemStatus,
  WORK_ITEM_LIMITS,
} from '@nexgile/platform-client'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { ApiError } from '../http/errors.ts'
import { originsOf } from './imports/store.ts'
import { byMoment, byPerson, fromMoment, fromNumber, type NumberPlace, numberCursor, pageByMoment, type Placed, placeOfPerson } from './pages.ts'
import { IS_THERE, RULE_OF, WITHOUT_RULE } from './rule-rows.ts'
import { wordingKey } from '../specs/rule-certainty.ts'
import { chosenVariant, isFor } from '../specs/variants/store.ts'
import { holdsWords } from '../text-search/looked-for.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Postgres uuid[] literal of checked ids (Bun binds a JS array as comma text, which PostgreSQL refuses as an array). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('tests: not an id')
  return `{${ids.join(',')}}`
}

/** A Postgres text[] literal (each value quoted). */
export function textArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`
}

const iso = (d: Date | string): string => new Date(d).toISOString()
const cutName = (name: string | null | undefined): string | null => (name ? name.slice(0, 200) : null)

// ---- numbers ----

/** The next `TC` number of the project, taken in `tx` (the counter row stays locked until it ends). */
export async function takeNumber(tx: OrgTx, projectId: string, kind: 'case' | 'bug'): Promise<number> {
  const rows = await tx.named('tests.number')<{ number: number }>`
    insert into test_counters (org_id, project_id, kind, next_number) values (${tx.orgId}, ${projectId}, ${kind}, 2)
    on conflict (org_id, project_id, kind) do update set next_number = test_counters.next_number + 1
    returning next_number - 1 as number`
  const n = rows[0]?.number
  if (!n) throw new Error('tests: the counter returned no number')
  return n
}

// ---- cases ----

export interface CaseRow {
  id: string
  projectId: string
  number: number
  title: string
  description: string
  preconditions: string
  steps: TestStepView[]
  status: TestCaseStatus
  defaultAssigneeId: string | null
  defaultAssigneeName: string | null
  variants: SpecVariantMark | null
  version: number
  source: TestActorSource
  sourceRef: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
}

const CASE_COLUMNS = (tx: OrgTx) => tx.fragment`
  c.id, c.project_id as "projectId", c.number, c.title, c.description, c.preconditions, c.steps, c.status,
  c.default_assignee_id as "defaultAssigneeId", a.display_name as "defaultAssigneeName", c.variant_mark as variants, c.version, c.source,
  c.source_ref as "sourceRef", c.created_by as "createdBy", cb.display_name as "createdByName",
  c.created_at as "createdAt", c.updated_at as "updatedAt", c.deleted_at as "deletedAt"`

/** A case of the organisation (a deleted one only with `deleted`), locked for the transaction with `forUpdate`. */
export async function readCase(tx: OrgTx, id: string, opts: { forUpdate?: boolean; deleted?: boolean } = {}): Promise<CaseRow | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update of c` : tx.fragment``
  const rows = await tx.named('tests.case_read')<CaseRow>`
    select ${CASE_COLUMNS(tx)}
    from test_cases c
    left join users a on a.id = c.default_assignee_id
    left join users cb on cb.id = c.created_by
    where c.org_id = ${tx.orgId} and c.id = ${id} and (${opts.deleted ?? false}::boolean or c.deleted_at is null)
    ${lock}`
  return rows[0] ?? null
}

/** Holds several cases, in one order for everybody: two changes of the same ones come one after the other. */
export async function lockCases(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('tests.cases_lock')`select id from test_cases where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id for no key update`
}

/** The labels of each case, by name. */
export async function labelsOf(tx: OrgTx, caseIds: readonly string[]): Promise<Map<string, WorkItemLabel[]>> {
  const out = new Map<string, WorkItemLabel[]>()
  if (caseIds.length === 0) return out
  const rows = await tx.named('tests.case_labels')<{ caseId: string; id: string; name: string; colour: string }>`
    select cl.case_id as "caseId", l.id, l.name, l.colour
    from test_case_labels cl join work_item_labels l on l.org_id = cl.org_id and l.id = cl.label_id
    where cl.org_id = ${tx.orgId} and cl.case_id = any(${uuidArray(caseIds)}::uuid[])
    order by lower(l.name)`
  for (const r of rows) out.set(r.caseId, [...(out.get(r.caseId) ?? []), { id: r.id, name: r.name, colour: r.colour }])
  return out
}

/** The work items a case checks, by number. */
export async function workItemsOf(tx: OrgTx, caseId: string): Promise<TestCaseWorkItem[]> {
  const rows = await tx.named('tests.case_work_items')<{ id: string; projectKey: string; number: number; title: string; status: WorkItemStatus }>`
    select w.id, p.key as "projectKey", w.number, w.title, w.status
    from test_case_work_items cw
    join work_items w on w.org_id = cw.org_id and w.id = cw.work_item_id
    join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where cw.org_id = ${tx.orgId} and cw.case_id = ${caseId}
    order by w.number`
  return rows.map((r) => ({ id: r.id, key: workItemKey(r.projectKey, r.number), title: r.title, status: r.status }))
}

/** The criterion ids of a spec's requirements (or bugfix) document now, with their text, in the document's order. */
export async function criteriaTextOf(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>()
  if (specIds.length === 0) return out
  const docs = await tx.named('tests.criteria_documents')<{ specId: string; kind: string; markdown: string }>`
    select spec_id as "specId", kind, markdown from spec_documents
    where org_id = ${tx.orgId} and spec_id = any(${uuidArray(specIds)}::uuid[]) and kind in ('requirements', 'bugfix') and deleted_at is null
    order by kind desc`
  for (const d of docs) {
    const file = d.kind === 'requirements' ? parseRequirements(d.markdown) : parseBugfix(d.markdown)
    const texts = out.get(d.specId) ?? new Map<string, string>()
    for (const c of file.criteria ?? []) if (!texts.has(c.id)) texts.set(c.id, c.text.slice(0, 4000))
    out.set(d.specId, texts)
  }
  return out
}

/** The criteria a case checks, with their text in the spec now. */
export async function criteriaOf(tx: OrgTx, caseId: string): Promise<TestCaseCriterion[]> {
  const rows = await tx.named('tests.case_criteria')<{ specId: string; slug: string; criterionId: string; key: string | null }>`
    select cc.spec_id as "specId", s.slug, cc.criterion_id as "criterionId", cc.criterion_key as "key"
    from test_case_criteria cc join specs s on s.org_id = cc.org_id and s.id = cc.spec_id
    where cc.org_id = ${tx.orgId} and cc.case_id = ${caseId} and s.deleted_at is null
    order by s.slug, cc.criterion_id`
  const texts = await criteriaTextOf(tx, [...new Set(rows.map((r) => r.specId))])
  return rows.map((r) => {
    const text = texts.get(r.specId)?.get(r.criterionId) ?? null
    return { ref: criterionRef(r.slug, r.criterionId), specId: r.specId, specSlug: r.slug, criterionId: r.criterionId, text, changed: hasOtherWords(r.key, text) }
  })
}

/** Whether a criterion says something else than it did when a case was linked to it (`key`); a link from before that was kept, and a criterion that is gone, do not tell. */
function hasOtherWords(key: string | null, text: string | null): boolean {
  return key !== null && text !== null && wordingKey(text) !== key
}

export function summaryJson(row: Pick<CaseRow, 'id' | 'projectId' | 'number' | 'title' | 'status' | 'defaultAssigneeId' | 'defaultAssigneeName' | 'variants' | 'version' | 'createdAt' | 'updatedAt'> & { stepCount: number }, labels: WorkItemLabel[], origin: TestCaseOrigin | null): TestCaseSummary {
  return {
    id: row.id,
    key: testCaseKey(row.number),
    number: row.number,
    projectId: row.projectId,
    title: row.title,
    status: row.status,
    defaultAssignee: row.defaultAssigneeId ? { id: row.defaultAssigneeId, name: cutName(row.defaultAssigneeName) } : null,
    labels,
    variants: row.variants,
    stepCount: row.stepCount,
    version: row.version,
    origin,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

/** TST-7: the bugs a case guards against, newest link first (at most 100), a deleted one marked; titles as they show now. */
export async function bugsOfCase(tx: OrgTx, caseId: string): Promise<TestCaseBug[]> {
  const rows = await tx.named('tests.case_bugs')<{ id: string; number: number; title: string; description: string; status: TestCaseBug['status']; deleted: boolean }>`
    select b.id, b.number, b.title, left(b.description, 2000) as description, b.status, b.deleted_at is not null as deleted
    from test_bug_cases l join test_bugs b on b.org_id = l.org_id and b.id = l.bug_id
    where l.org_id = ${tx.orgId} and l.case_id = ${caseId}
    order by l.linked_at desc, l.bug_id
    limit ${TEST_BUG_LIMITS.bugsListedPerCase}`
  return rows.map((r) => ({ id: r.id, key: testBugKey(r.number), title: testBugTitle(r), status: r.status, deleted: r.deleted }))
}

/** SCP-10: the case's latest result for each variant that a run was made for, by the variant's codes. */
export async function variantResultsOf(tx: OrgTx, caseId: string): Promise<TestCaseVariantResult[]> {
  const rows = await tx.named('tests.case_variant_results')<Omit<TestCaseVariantResult, 'finishedAt'> & { finishedAt: Date | null }>`
    select distinct on (r.variant) r.variant, e.result, r.id as "runId", r.name as "runName", e.finished_at as "finishedAt"
    from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id
    where e.org_id = ${tx.orgId} and e.case_id = ${caseId} and e.result <> 'untested' and r.variant is not null and r.deleted_at is null
    order by r.variant, e.finished_at desc nulls last, e.id desc
    limit 100`
  return rows.map((r) => ({ ...r, finishedAt: r.finishedAt ? iso(r.finishedAt) : null }))
}

/** A case with what its page shows: steps, labels, work items, criteria and the bugs it guards (one query at a time on the transaction). */
export async function caseJson(tx: OrgTx, row: CaseRow): Promise<TestCase> {
  const labels = (await labelsOf(tx, [row.id])).get(row.id) ?? []
  const workItems = await workItemsOf(tx, row.id)
  const criteria = await criteriaOf(tx, row.id)
  const bugs = await bugsOfCase(tx, row.id)
  const origin = (await originsOf(tx, [row.id])).get(row.id) ?? null
  return {
    ...summaryJson({ ...row, stepCount: row.steps.length }, labels, origin),
    description: row.description,
    preconditions: row.preconditions,
    steps: row.steps.map((s) => ({ action: s.action, expected: s.expected })),
    workItems,
    criteria,
    source: row.source,
    sourceRef: row.sourceRef,
    createdBy: row.createdBy ? { id: row.createdBy, name: cutName(row.createdByName) } : null,
    bugs,
    variantResults: await variantResultsOf(tx, row.id),
  }
}

/** Live cases of the project (the 5,000 limit). */
export async function liveCaseCount(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('tests.case_count')<{ n: number }>`select count(*)::int as n from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null`
  return row?.n ?? 0
}

// ---- the list ----


interface ListRow {
  id: string
  projectId: string
  number: number
  title: string
  status: TestCaseStatus
  defaultAssigneeId: string | null
  defaultAssigneeName: string | null
  variants: SpecVariantMark | null
  version: number
  stepCount: number
  createdAt: Date
  updatedAt: Date
}

/** The filters of the list as SQL values: what each condition compares with (null: no condition). */
interface ListFilters {
  status: TestCaseStatus | null
  result: TestResult | null
  assignee: string | null
  noAssignee: boolean
  label: string | null
  workItemId: string | null
  criterion: { specId: string; criterionId: string } | null
  /** RUL-8: a rule of a feature document, or every rule of one (the document's id). */
  rule: string | null
  feature: string | null
  words: string | null
  /** `TC-12`: the case of that number, and an imported one with that key in its tool. */
  key: { number: number; there: string } | null
  /** Only cases that nothing says the rule or the criterion of. */
  noRule: boolean
  /** The marks of cases that are not for the variant asked for. */
  notFor: SpecVariantMark[]
}

/** The work item a list filter names (its key or id), in the project; null when there is none (the list is empty). */
async function workItemOfProject(tx: OrgTx, projectId: string, ref: string): Promise<string | null> {
  const key = /^([A-Z][A-Z0-9]{1,5})-([1-9][0-9]{0,8})$/.exec(ref.toUpperCase())
  const rows = key
    ? await tx.named('tests.filter_item_key')<{ id: string }>`
        select w.id from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
        where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and p.key = ${key[1]} and w.number = ${Number(key[2])}`
    : UUID.test(ref)
      ? await tx.named('tests.filter_item_id')<{ id: string }>`select id from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${ref}`
      : []
  return rows[0]?.id ?? null
}

/** The live spec a criterion filter names (`cart:2.3`), in the project; null when there is none. */
export async function specOfSlug(tx: OrgTx, projectId: string, slug: string): Promise<{ id: string; slug: string } | null> {
  const rows = await tx.named('tests.spec_by_slug')<{ id: string; slug: string }>`
    select id, slug from specs where org_id = ${tx.orgId} and project_id = ${projectId} and slug = ${slug} and deleted_at is null`
  return rows[0] ?? null
}

/**
 * SQL: whether the run `t` tests the product itself. Only such a run says whether the product does what a case asks: a run
 * on the old system or on another one does not (RUL-8). A run of which nobody said it counts as the product's.
 *
 * Not `coalesce(t.system, 'new') = 'new'`: PostgreSQL takes that for a condition that hardly any run meets, begins with the runs
 * instead of the case's own results, and reads a large programme five times slower.
 */
export const productRun = (tx: OrgTx) => tx.fragment`(t.system is null or t.system = 'new')`

/** SQL: the last result of the case `c` on the product in a run that is not deleted, or null; Untested is no result. */
export const lastResult = (tx: OrgTx) => tx.fragment`(
  select e.result from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id
  where e.org_id = c.org_id and e.case_id = c.id and e.result <> 'untested' and t.deleted_at is null and ${productRun(tx)}
  order by e.finished_at desc nulls last, e.id desc limit 1)`

/** The marks in the project's cases that say no to the variant. */
async function marksNotFor(tx: OrgTx, projectId: string, codes: readonly string[]): Promise<SpecVariantMark[]> {
  const chosen = await chosenVariant(tx, projectId, codes, 'query.variant')
  const marks = await tx.named('tests.case_marks')<{ mark: SpecVariantMark }>`
    select distinct variant_mark as mark from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and variant_mark is not null and deleted_at is null`
  return marks.map((m) => m.mark).filter((mark) => !isFor(mark, chosen))
}

async function filtersOf(tx: OrgTx, projectId: string, q: TestCaseListQuery, viewerId: string | null): Promise<ListFilters | null> {
  let workItemId: string | null = null
  if (q.workItem) {
    workItemId = await workItemOfProject(tx, projectId, q.workItem)
    if (!workItemId) return null
  }
  let criterion: ListFilters['criterion'] = null
  if (q.criterion) {
    const ref = parseCriterionRef(q.criterion)
    const spec = ref ? await specOfSlug(tx, projectId, ref.specSlug) : null
    if (!ref || !spec) return null
    criterion = { specId: spec.id, criterionId: ref.criterionId }
  }
  if (q.assignee === 'me' && !viewerId) return null
  const keyed = q.q ? /^tc-([1-9][0-9]{0,8})$/i.exec(q.q.trim()) : null
  return {
    status: q.status ?? null,
    result: q.result ?? null,
    assignee: q.assignee === 'me' ? viewerId : q.assignee && q.assignee !== 'none' ? q.assignee : null,
    noAssignee: q.assignee === 'none',
    label: q.label ?? null,
    workItemId,
    criterion,
    rule: q.rule ?? null,
    feature: q.feature ?? null,
    words: keyed ? null : (q.q ?? null),
    key: keyed ? { number: Number(keyed[1]), there: q.q!.trim().toLowerCase() } : null,
    noRule: q.noRule === 'true',
    notFor: q.variant ? await marksNotFor(tx, projectId, q.variant) : [],
  }
}

function whereOf(tx: OrgTx, projectId: string, f: ListFilters) {
  return tx.fragment`
    c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null
      and (${f.status}::text is null or c.status = ${f.status}::text)
      and (${f.result}::text is null or coalesce(${lastResult(tx)}, 'untested') = ${f.result}::text)
      and (${f.assignee}::uuid is null or c.default_assignee_id = ${f.assignee}::uuid)
      and (not ${f.noAssignee}::boolean or c.default_assignee_id is null)
      and (${f.label}::uuid is null or exists (select 1 from test_case_labels cl where cl.org_id = c.org_id and cl.case_id = c.id and cl.label_id = ${f.label}::uuid))
      and (${f.workItemId}::uuid is null or exists (select 1 from test_case_work_items cw where cw.org_id = c.org_id and cw.case_id = c.id and cw.work_item_id = ${f.workItemId}::uuid))
      and (${f.criterion?.specId ?? null}::uuid is null or exists (
        select 1 from test_case_criteria cc where cc.org_id = c.org_id and cc.case_id = c.id and cc.spec_id = ${f.criterion?.specId ?? null}::uuid and cc.criterion_id = ${f.criterion?.criterionId ?? null}::text))
      and ${holdsWords(tx, tx.fragment`concat_ws(' ', c.title, (select concat_ws(' ', o.external_key, o.folder) from test_case_origins o where o.org_id = c.org_id and o.case_id = c.id))`, f.words)}
      and (${f.key?.number ?? null}::int is null or c.number = ${f.key?.number ?? null}::int or exists (
        select 1 from test_case_origins o where o.org_id = c.org_id and o.case_id = c.id and lower(o.external_key) = ${f.key?.there ?? null}::text))
      and ((${f.rule}::uuid is null and ${f.feature}::uuid is null) or exists (
        select 1 from test_case_rules l ${RULE_OF(tx)} where l.org_id = c.org_id and l.case_id = c.id and l.status = 'accepted' and ${IS_THERE(tx)}
          and (${f.rule}::uuid is null or f.id = ${f.rule}::uuid) and (${f.feature}::uuid is null or f.document_id = ${f.feature}::uuid)))
      ${f.noRule ? tx.fragment`and ${WITHOUT_RULE(tx)}` : tx.fragment``}
      and (${f.notFor.length === 0} or c.variant_mark is null or not exists (select 1 from jsonb_array_elements((${{ v: f.notFor }}::jsonb) -> 'v') m where m = c.variant_mark))`
}

function orderOf(tx: OrgTx, groupBy: TestCaseGroup) {
  switch (groupBy) {
    case 'status':
      return tx.fragment`array_position(array['draft', 'active', 'deprecated'], c.status), c.number`
    case 'assignee':
      return tx.fragment`${byPerson(tx, tx.fragment`a.display_name`, tx.fragment`c.default_assignee_id`)}, c.number`
    default:
      return tx.fragment`c.number`
  }
}

/** SQL: what comes after this place in the same order. */
function behind(tx: OrgTx, groupBy: TestCaseGroup, place: NumberPlace | null) {
  if (!place) return tx.fragment``
  if (groupBy === 'none' || groupBy === 'label') return tx.fragment`and c.number > ${place.number}::int`
  const there = groupBy === 'status' ? tx.fragment`array_position(array['draft', 'active', 'deprecated'], ${place.group}::text)` : placeOfPerson(tx, place.group)
  return tx.fragment`and (${orderOf(tx, groupBy)}) > (${there}, ${place.number}::int)`
}

async function groupCounts(tx: OrgTx, projectId: string, f: ListFilters, groupBy: TestCaseGroup): Promise<TestCaseGroupCount[]> {
  if (groupBy === 'none') return []
  const where = whereOf(tx, projectId, f)
  if (groupBy === 'status') {
    const rows = await tx.named('tests.groups_status')<{ value: string; count: number }>`
      select c.status as value, count(*)::int as count from test_cases c where ${where} group by c.status
      order by array_position(array['draft', 'active', 'deprecated'], c.status)`
    return rows
  }
  if (groupBy === 'assignee') {
    const rows = await tx.named('tests.groups_assignee')<{ value: string | null; count: number }>`
      select c.default_assignee_id::text as value, count(*)::int as count from test_cases c left join users a on a.id = c.default_assignee_id
      where ${where} group by c.default_assignee_id, a.display_name order by a.display_name is null, lower(a.display_name), c.default_assignee_id`
    return rows
  }
  const rows = await tx.named('tests.groups_label')<{ value: string | null; count: number }>`
    select l.id::text as value, count(*)::int as count
    from test_cases c
    left join test_case_labels cl on cl.org_id = c.org_id and cl.case_id = c.id
    left join work_item_labels l on l.org_id = cl.org_id and l.id = cl.label_id
    where ${where} group by l.id, l.name order by l.name is null, lower(l.name)`
  return rows.slice(0, 1000)
}

/** A page of the project's live cases for the list's filters, with the total and the group sizes. */
export async function listCases(tx: OrgTx, projectId: string, q: TestCaseListQuery, viewerId: string | null): Promise<{ items: TestCaseSummary[]; nextCursor: string | null; total: number; groups: TestCaseGroupCount[] }> {
  const from = fromNumber(q.groupBy, q.groupBy === 'status' ? ['draft', 'active', 'deprecated'] : q.groupBy === 'assignee' ? 'people' : null, q.cursor)
  const f = await filtersOf(tx, projectId, q, viewerId)
  if (!f) return { items: [], nextCursor: null, total: 0, groups: [] }
  const where = whereOf(tx, projectId, f)
  const rows = await tx.named('tests.case_list')<ListRow>`
    select c.id, c.project_id as "projectId", c.number, c.title, c.status, c.default_assignee_id as "defaultAssigneeId",
      a.display_name as "defaultAssigneeName", c.variant_mark as variants, c.version, jsonb_array_length(c.steps)::int as "stepCount",
      c.created_at as "createdAt", c.updated_at as "updatedAt"
    from test_cases c left join users a on a.id = c.default_assignee_id
    where ${where} ${behind(tx, q.groupBy, from.after)}
    order by ${orderOf(tx, q.groupBy)}
    limit ${q.limit + 1} offset ${from.skip}`
  const [count] = await tx.named('tests.case_total')<{ n: number }>`select count(*)::int as n from test_cases c where ${where}`
  const groups = await groupCounts(tx, projectId, f, q.groupBy)
  const page = rows.slice(0, q.limit)
  const ids = page.map((r) => r.id)
  const labels = await labelsOf(tx, ids)
  const origins = await originsOf(tx, ids)
  const last = page.at(-1)
  return {
    items: page.map((r) => summaryJson(r, labels.get(r.id) ?? [], origins.get(r.id) ?? null)),
    nextCursor: rows.length > q.limit && last ? numberCursor(q.groupBy, { group: q.groupBy === 'status' ? last.status : q.groupBy === 'assignee' ? last.defaultAssigneeId : null, number: last.number }) : null,
    total: count?.n ?? 0,
    groups,
  }
}

/** Every label that a live case of the project has, by name: what the lists can be filtered by. */
export async function labelsInUse(tx: OrgTx, projectId: string): Promise<WorkItemLabel[]> {
  return tx.named('tests.labels_in_use')<WorkItemLabel>`
    select l.id, l.name, l.colour from work_item_labels l
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and exists (
      select 1 from test_case_labels cl join test_cases c on c.org_id = cl.org_id and c.id = cl.case_id
      where cl.org_id = l.org_id and cl.label_id = l.id and c.deleted_at is null)
    order by lower(l.name) limit ${WORK_ITEM_LIMITS.labelsPerProject}`
}

// ---- criteria counts (the requirements page) ----

/** Each criterion of the spec with the Active, live cases that check it (criteria with none are left out). */
export async function criterionCounts(tx: OrgTx, specId: string): Promise<Array<{ criterionId: string; active: number }>> {
  return tx.named('tests.criterion_counts')<{ criterionId: string; active: number }>`
    select cc.criterion_id as "criterionId", count(*)::int as active
    from test_case_criteria cc join test_cases c on c.org_id = cc.org_id and c.id = cc.case_id
    where cc.org_id = ${tx.orgId} and cc.spec_id = ${specId} and c.status = 'active' and c.deleted_at is null
    group by cc.criterion_id
    order by cc.criterion_id`
}

/** How many of the Active, live cases of each criterion of the spec were linked to other words than the criterion has now (`texts`). */
export async function changedCounts(tx: OrgTx, specId: string, texts: ReadonlyMap<string, string>): Promise<Map<string, number>> {
  const rows = await tx.named('tests.criterion_changed')<{ criterionId: string; key: string; active: number }>`
    select cc.criterion_id as "criterionId", cc.criterion_key as "key", count(*)::int as active
    from test_case_criteria cc join test_cases c on c.org_id = cc.org_id and c.id = cc.case_id
    where cc.org_id = ${tx.orgId} and cc.spec_id = ${specId} and cc.criterion_key is not null and c.status = 'active' and c.deleted_at is null
    group by cc.criterion_id, cc.criterion_key`
  const out = new Map<string, number>()
  for (const r of rows) if (hasOtherWords(r.key, texts.get(r.criterionId) ?? null)) out.set(r.criterionId, (out.get(r.criterionId) ?? 0) + r.active)
  return out
}

// ---- history ----

export interface EventRow {
  id: string
  field: string
  old: unknown
  new: unknown
  source: TestEventSource
  actorUserId: string | null
  actorName: string | null
  sourceRef: string | null
  at: Date
}

export async function listEvents(tx: OrgTx, caseId: string, page: { limit: number; cursor?: string }): Promise<{ items: EventRow[]; nextCursor: string | null }> {
  const from = fromMoment(page.cursor)
  const by = byMoment(tx, tx.fragment`e.at`, tx.fragment`e.id`, from, 'oldest')
  const rows = await tx.named('tests.case_events')<EventRow & Placed>`
    select ${by.moment} as moment, e.id, e.field, e.old, e.new, e.source, e.actor_user_id as "actorUserId", u.display_name as "actorName", e.source_ref as "sourceRef", e.at
    from test_case_events e left join users u on u.id = e.actor_user_id
    where e.org_id = ${tx.orgId} and e.case_id = ${caseId} ${by.behind}
    order by ${by.order}
    limit ${page.limit + 1} offset ${from.skip}`
  const { rows: items, nextCursor } = pageByMoment(rows, page.limit)
  return { items, nextCursor }
}

export function eventJson(e: EventRow) {
  return { id: e.id, field: e.field, old: e.old ?? null, new: e.new ?? null, source: e.source, actorUserId: e.actorUserId, actorName: cutName(e.actorName), sourceRef: e.sourceRef ?? null, at: iso(e.at) }
}

// ---- comments ----

export interface CommentRow {
  id: string
  authorUserId: string | null
  authorName: string | null
  source: TestActorSource
  sourceRef: string | null
  body: string
  mentions: string[]
  createdAt: Date
}

export async function listComments(tx: OrgTx, targetType: 'test_case' | 'test_bug', targetId: string, page: { limit: number; cursor?: string }): Promise<{ items: CommentRow[]; nextCursor: string | null }> {
  const from = fromMoment(page.cursor)
  const by = byMoment(tx, tx.fragment`c.created_at`, tx.fragment`c.id`, from, 'oldest')
  const rows = await tx.named('tests.comments')<CommentRow & Placed>`
    select ${by.moment} as moment, c.id, c.author_user_id as "authorUserId", u.display_name as "authorName", c.source, c.source_ref as "sourceRef", c.body,
      c.mentions::text[] as mentions, c.created_at as "createdAt"
    from test_comments c left join users u on u.id = c.author_user_id
    where c.org_id = ${tx.orgId} and c.target_type = ${targetType} and c.target_id = ${targetId} ${by.behind}
    order by ${by.order}
    limit ${page.limit + 1} offset ${from.skip}`
  const { rows: items, nextCursor } = pageByMoment(rows, page.limit)
  return { items, nextCursor }
}

export function commentJson(c: CommentRow): TestComment {
  return { id: c.id, authorUserId: c.authorUserId, authorName: cutName(c.authorName), source: c.source, sourceRef: c.sourceRef ?? null, body: c.body, mentions: c.mentions ?? [], createdAt: iso(c.createdAt) }
}
