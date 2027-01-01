/**
 * The tests of what an item is done when (WRK-3, docs/specs/tests.md#tests-in-a-work-item): for each line, the test cases that
 * check it and how they went last on the product.
 *
 * A line that is a criterion of the item's spec has the cases of `test_case_criteria`, so its number is the one that the
 * requirements document shows. One of the page of a feature (DPH-7) has the cases that check that rule (`test_case_rules`), which
 * the feature's page shows too. A line of the item's own has those of `test_case_item_lines`. It is known by the key of its
 * words (`wordingKey`), which `carryLineTests` (specs/work-items/lines.ts) changes with the line: the links stay, and say that the line has other words than
 * the case was linked to.
 *
 * Nothing here ticks a line or changes an item.
 */
import type { OrgTx } from '@nexgile/db'
import {
  LINE_TEST_LIMITS,
  testCaseKey,
  TEST_LIMITS,
  type ItemLineTests,
  type LineTest,
  type LineTestCounts,
  type LineTests,
  type LineTestState,
  type TestResult,
  type WorkItemLine,
} from '@nexgile/platform-client'
import { lastTries, triedOf, type TriedItem } from '../handoff/tried-lines.ts'
import { ApiError } from '../http/errors.ts'
import { wordingKey } from '../specs/rule-certainty.ts'
import { bareId, criterionIdOf, criterionPlace, requireLine, rulesNamed, specLinesOf, type LinesOf, type RuleNamed } from '../specs/work-items/lines.ts'
import { keyOf, type AcceptanceSource, type WorkItemRow } from '../specs/work-items/records.ts'
import { ACCEPTED_LINKS, FITS } from './rule-rows.ts'
import { requireRuleCases } from './rule-tests.ts'
import { linkRule, unlinkRule } from './rules.ts'
import { productRun, readCase, textArray, uuidArray } from './store.ts'
import { linksNow, recordLinks, type TestsActor, type TestsEnv } from './service.ts'

/** The lines of an item as it is stored. */
export const linesOf = (row: WorkItemRow): LinesOf => ({ id: row.id, key: keyOf(row), specId: row.specId, acceptance: row.acceptance, requirementIds: row.requirementIds })

interface Row {
  item: string | null
  /** The spec of a criterion, or the rule of a feature. */
  spec: string | null
  line: string
  words: string | null
  id: string
  number: number
  title: string
  status: 'active' | 'draft'
}
type Last = NonNullable<LineTest['last']>

/** What the tests of a line say together, the worst first. */
export function lineTestState(counts: LineTestCounts, runs: boolean): LineTestState {
  if (counts.active === 0) return counts.drafts > 0 ? 'draft' : 'none'
  if (!runs) return 'hidden'
  if (counts.failed > 0) return 'failed'
  if (counts.blocked > 0) return 'blocked'
  if (counts.toCheck > 0) return 'to_check'
  return counts.notRun > 0 ? 'not_run' : 'passed'
}

const tickName = (criterion: string | null, words: string) => `${criterion ?? ''}\n${words}`

function lineOf(criterion: string | null, text: string | null, rows: readonly Row[], last: ReadonlyMap<string, Last>, runs: boolean, ticks: ReadonlySet<string>): Omit<LineTests, 'tried'> {
  const key = text === null ? null : wordingKey(text)
  const tests = rows.map((r): LineTest => ({ id: r.id, key: testCaseKey(r.number), title: r.title, status: r.status, changed: key !== null && r.words !== null && r.words !== key, last: last.get(r.id) ?? null }))
  const active = tests.filter((t) => t.status === 'active')
  const withResult = (result: TestResult) => active.filter((t) => t.last?.result === result).length
  const [failed, blocked, passed] = [withResult('fail'), withResult('blocked'), withResult('pass')]
  const counts: LineTestCounts = { active: active.length, drafts: tests.length - active.length, failed, blocked, passed, toCheck: active.filter((t) => t.changed).length, notRun: runs ? active.length - failed - blocked - passed : 0 }
  return { criterion, text, state: lineTestState(counts, runs), ticked: key !== null && ticks.has(tickName(criterion, key)), counts, tests: tests.slice(0, LINE_TEST_LIMITS.testsPerLine) }
}

/** The last result of each case on the product, as `lastResult` of the list of test cases takes it, with its evidence. */
async function lastResults(tx: OrgTx, caseIds: readonly string[]): Promise<Map<string, Last>> {
  if (caseIds.length === 0) return new Map()
  const rows = await tx.named('tests.lines.last')<Omit<Last, 'finishedAt'> & { caseId: string; finishedAt: Date | null }>`
    select c.id as "caseId", l.* from unnest(${uuidArray(caseIds)}::uuid[]) as c(id) cross join lateral (
      select e.result, e.finished_at as "finishedAt", e.id as "executionId", t.id as "runId", t.name as "runName", t.environment,
        (select count(*)::int from spec_attachments a where a.org_id = e.org_id and a.target_type = 'test_execution' and a.target_id = e.id and a.status = 'ready' and a.deleted_at is null) as evidence
      from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id
      where e.org_id = ${tx.orgId} and e.case_id = c.id and e.result <> 'untested' and t.deleted_at is null and ${productRun(tx)}
      order by e.finished_at desc nulls last, e.id desc limit 1) l`
  return new Map(rows.map(({ caseId, finishedAt, ...last }) => [caseId, { ...last, finishedAt: finishedAt ? finishedAt.toISOString() : null }]))
}

/**
 * The lines of each item with their tests, its own lines first. `runs`: whether the reader sees the runs of the project; without
 * them the tests have no result, and their number is all that is said. `tries`: what cloud runs tried out is said too, with `parts` also
 * of a criterion that the item does a part of.
 */
export async function lineTestsOf(tx: OrgTx, items: readonly LinesOf[], runs: boolean, tries = false, parts = false): Promise<ItemLineTests[]> {
  if (items.length === 0) return []
  const specs = await specLinesOf(tx, [...new Set(items.flatMap((i) => (i.specId && i.requirementIds.length > 0 ? [i.specId] : [])))])
  const criteria = items.flatMap((i) => {
    const spec = i.specId ? specs.get(i.specId) : undefined
    return spec ? i.requirementIds.map((id) => ({ spec: i.specId!, id: criterionIdOf(id, spec) })) : []
  })
  const isInSpec = (i: LinesOf, id: string) => {
    const spec = i.specId ? specs.get(i.specId) : undefined
    return spec !== undefined && !!spec.texts.get(criterionIdOf(id, spec))
  }
  const rules = await rulesNamed(tx, items.map((i) => ({ id: i.id, requirementIds: i.requirementIds.filter((id) => !isInSpec(i, id)) })))
  const ruleIds = [...new Set([...rules.values()].flatMap((of) => [...of.values()].flatMap((r) => r?.ruleIds ?? [])))]
  const rows = await tx.named('tests.lines.cases')<Row>`
    select l.item, l.spec, l.line, l.words, c.id, c.number, c.title, c.status from (
      select il.work_item_id as item, null::uuid as spec, il.line_key as line, il.words_key as words, il.case_id
      from test_case_item_lines il where il.org_id = ${tx.orgId} and il.work_item_id = any(${uuidArray(items.map((i) => i.id))}::uuid[])
      union all
      select null, cc.spec_id, cc.criterion_id, cc.criterion_key, cc.case_id
      from (select distinct spec, id from unnest(${uuidArray(criteria.map((c) => c.spec))}::uuid[], ${textArray(criteria.map((c) => c.id))}::text[]) as x(spec, id)) w
        join test_case_criteria cc on cc.org_id = ${tx.orgId} and cc.spec_id = w.spec and cc.criterion_id = w.id
      union all
      select null, l.rule_id, '', case when not ${FITS(tx)} then '' end, l.case_id from ${ACCEPTED_LINKS(tx)}
      where l.org_id = ${tx.orgId} and l.rule_id = any(${uuidArray(ruleIds)}::uuid[])
    ) l join test_cases c on c.org_id = ${tx.orgId} and c.id = l.case_id
    where c.deleted_at is null and c.status <> 'deprecated'
    order by c.status = 'draft', c.number`
  const last = runs ? await lastResults(tx, [...new Set(rows.map((r) => r.id))]) : new Map<string, Last>()
  const byLine = Map.groupBy(rows, (r) => `${r.item ?? r.spec}\n${r.line}`)
  const ticked = await tx.named('tests.lines.ticks')<{ item: string; name: string }>`
    select work_item_id as item, criterion || E'\n' || words_key as name from work_item_ticks where org_id = ${tx.orgId} and work_item_id = any(${uuidArray(items.map((i) => i.id))}::uuid[])`
  const ticksOf = Map.groupBy(ticked, (t) => t.item)
  const tried = runs && tries ? await lastTries(tx, items.map((i) => i.id)) : new Map<string, TriedItem>()
  return items.map((item) => {
    const ticks = new Set(ticksOf.get(item.id)?.map((t) => t.name))
    const spec = item.specId ? specs.get(item.specId) : undefined
    const casesOf = (ruleId: string) => byLine.get(`${ruleId}\n`) ?? []
    /** A whole requirement of a page passed when each of its criteria did: with one that no active case checks it is not run yet. */
    const ruleLine = (id: string, rule: RuleNamed) => {
      const line = lineOf(id, rule.text, [...new Map(rule.ruleIds.flatMap(casesOf).map((r) => [r.id, r])).values()].sort((a, b) => Number(a.status === 'draft') - Number(b.status === 'draft') || a.number - b.number), last, runs, ticks)
      const isOpen = line.state === 'passed' && rule.ruleIds.length > 1 && !casesOf(rule.id).some((r) => r.status === 'active') && rule.ruleIds.slice(1).some((k) => !casesOf(k).some((r) => r.status === 'active'))
      return isOpen ? { ...line, state: 'not_run' as const } : line
    }
    return {
      itemId: item.id,
      key: item.key,
      lines: [
        ...item.acceptance.map((text) => lineOf(null, text, byLine.get(`${item.id}\n${wordingKey(text)}`) ?? [], last, runs, ticks)),
        ...item.requirementIds.map((id) => {
          const rule = isInSpec(item, id) ? null : rules.get(item.id)?.get(bareId(id))
          if (rule) return ruleLine(id, rule)
          if (!spec) return lineOf(id, null, [], last, runs, ticks)
          const inSpec = criterionIdOf(id, spec)
          return lineOf(id, spec.texts.get(inSpec) ?? null, byLine.get(`${item.specId}\n${inSpec}`) ?? [], last, runs, ticks)
        }),
      ].map((line) => ({ ...line, tried: triedOf(tried.get(item.id), item.key, line, parts) })),
    }
  })
}

/**
 * CWK-4: the active test cases of each of these lines, that is those which check it as it is worded now: a case that was linked to other
 * words first needs a person who says that it still fits.
 */
export async function activeCasesOf(tx: OrgTx, lines: readonly AcceptanceSource[]): Promise<string[][]> {
  if (lines.length === 0) return []
  const specs = await specLinesOf(tx, [...new Set(lines.flatMap((l) => ('specId' in l ? [l.specId] : [])))])
  const ofPages = lines.flatMap((l) => ('itemId' in l && 'criterion' in l ? [l] : []))
  const named = await rulesNamed(tx, [...Map.groupBy(ofPages, (l) => l.itemId)].map(([id, of]) => ({ id, requirementIds: of.map((l) => l.criterion) })))
  const wanted = lines.flatMap((l, i): Array<{ i: number; item: string | null; spec: string | null; rule: string | null; line: string; words: string | null }> => {
    if ('words' in l) return [{ i, item: l.itemId, spec: null, rule: null, line: wordingKey(l.words), words: wordingKey(l.words) }]
    if ('itemId' in l) return (named.get(l.itemId)?.get(bareId(l.criterion))?.ruleIds ?? []).map((rule) => ({ i, item: null, spec: null, rule, line: '', words: null }))
    const spec = specs.get(l.specId)
    const line = spec ? criterionIdOf(l.criterion, spec) : l.criterion
    const text = spec?.texts.get(line)
    return [{ i, item: null, spec: l.specId, rule: null, line, words: text === undefined ? null : wordingKey(text) }]
  })
  const rows = await tx.named('tests.lines.active_cases')<{ i: number; id: string }>`
    with wanted as (select x.* from jsonb_to_recordset(${wanted}::jsonb) as x(i int, item uuid, spec uuid, rule uuid, line text, words text))
    select w.i, c.id from wanted w join test_case_item_lines l on l.org_id = ${tx.orgId} and l.work_item_id = w.item and l.line_key = w.line and l.words_key = w.words
      join test_cases c on c.org_id = l.org_id and c.id = l.case_id where c.deleted_at is null and c.status = 'active'
    union all
    select w.i, c.id from wanted w join test_case_criteria l on l.org_id = ${tx.orgId} and l.spec_id = w.spec and l.criterion_id = w.line and (l.criterion_key is null or l.criterion_key = w.words)
      join test_cases c on c.org_id = l.org_id and c.id = l.case_id where c.deleted_at is null and c.status = 'active'
    union all
    select w.i, c.id from ${ACCEPTED_LINKS(tx)} join wanted w on w.rule = l.rule_id where l.org_id = ${tx.orgId} and c.status = 'active' and ${FITS(tx)}`
  const byLine = Map.groupBy(rows, (r) => r.i)
  return lines.map((_, i) => [...new Set((byLine.get(i) ?? []).map((r) => r.id))])
}

/**
 * Links cases to a line of an item, or takes them off it, as `test_case_events` and the activity say it. A case that is linked
 * already is said to fit the line as it is worded now. All or nothing; a case that is no live case of the project is 404.
 */
export async function changeLineTests(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, itemId: string, readItem: () => Promise<LinesOf | null>, line: WorkItemLine, change: { add: readonly string[]; remove: readonly string[] }): Promise<void> {
  // the item first: whoever words the line anew, or takes back a decision, has the item alone and comes to its cases next
  await lockWording(tx, itemId)
  const wanted = await casesNamed(tx, projectId, [...change.add, ...change.remove])
  const idsOf = (refs: readonly string[]) => new Set(refs.map((ref) => wanted.get(ref.toLowerCase())!))
  const [add, remove] = [idsOf(change.add), idsOf(change.remove)]
  const rows = []
  for (const id of [...new Set([...add, ...remove])].sort()) {
    const row = await readCase(tx, id, { forUpdate: true })
    if (!row) throw new ApiError('not_found', 'This test case is not there any more.')
    if (add.has(id) && row.status === 'deprecated') throw new ApiError('invalid_test_case', `${testCaseKey(row.number)} is deprecated: it checks nothing any more.`, { details: { field: 'body.add', rule: 'deprecated' } })
    rows.push(row)
  }
  const item = await readItem()
  if (!item) throw new ApiError('not_found')
  const place = line.criterion === null ? null : await criterionPlace(tx, item, line.criterion)
  const key = requireLine(item, line, place)
  if (place && 'rule' in place) {
    // the link that the page of the feature shows too
    requireRuleCases(env, tx.orgId, actor.userId)
    for (const row of rows) {
      if (add.has(row.id)) await linkRule(tx, env, actor, row.id, place.rule.id, { fits: true })
      else for (const { ruleId } of await linkedRules(tx, row.id, place.rule.ruleIds)) await unlinkRule(tx, env, actor, row.id, ruleId)
    }
    return
  }
  const criterion = place?.id ?? null
  const name = place ? `${place.spec.slug}:${place.id}` : `${item.key}: ${line.text}`

  for (const row of rows) {
    const { criteria, workItems } = await linksNow(tx, row.id)
    const full = (max: number, what: string) => new ApiError('invalid_test_case', `${testCaseKey(row.number)} checks ${max} ${what} already.`, { details: { field: 'body.add', rule: 'max_items', max } })
    if (!add.has(row.id)) {
      const gone = criterion === null
        ? await tx.named('tests.lines.remove')`delete from test_case_item_lines where org_id = ${tx.orgId} and case_id = ${row.id} and work_item_id = ${item.id} and line_key = ${key} returning case_id`
        : await tx.named('tests.lines.remove_criterion')`delete from test_case_criteria where org_id = ${tx.orgId} and case_id = ${row.id} and spec_id = ${item.specId} and criterion_id = ${criterion} returning case_id`
      if (gone.length > 0) await recordLinks(tx, env, actor, row, { old: [name], new: [] })
      continue
    }
    if (criterion === null && !workItems.includes(item.key) && workItems.length >= TEST_LIMITS.workItemsPerCase) throw full(TEST_LIMITS.workItemsPerCase, 'work items')
    if (criterion !== null && !criteria.includes(name) && criteria.length >= TEST_LIMITS.criteriaPerCase) throw full(TEST_LIMITS.criteriaPerCase, 'criteria')
    if (criterion === null) await tx.named('tests.lines.add_item')`insert into test_case_work_items (org_id, case_id, work_item_id) values (${tx.orgId}, ${row.id}, ${item.id}) on conflict do nothing`
    // a row that is there with the same words is left alone and answers nothing; `xmax` is 0 for a new one
    const [set] = criterion === null
      ? await tx.named('tests.lines.add')<{ isNew: boolean }>`
        insert into test_case_item_lines as l (org_id, case_id, work_item_id, line_key, words_key, created_at) values (${tx.orgId}, ${row.id}, ${item.id}, ${key}, ${key}, ${new Date(env.now())})
        on conflict (org_id, case_id, work_item_id, line_key) do update set words_key = excluded.words_key where l.words_key <> excluded.words_key returning l.xmax = 0 as "isNew"`
      : await tx.named('tests.lines.add_criterion')<{ isNew: boolean }>`
        insert into test_case_criteria as l (org_id, case_id, spec_id, criterion_id, criterion_key) values (${tx.orgId}, ${row.id}, ${item.specId}, ${criterion}, ${key})
        on conflict (org_id, case_id, spec_id, criterion_id) do update set criterion_key = excluded.criterion_key where l.criterion_key is distinct from excluded.criterion_key returning l.xmax = 0 as "isNew"`
    if (set) await recordLinks(tx, env, actor, row, { old: set.isNew ? [] : [name], new: [name] })
  }
}

/** Holds the lines of a work item as they are worded, before any case that tests them. */
export async function lockWording(tx: OrgTx, itemId: string): Promise<void> {
  await tx.named('tests.lines.item_lock')`select id from work_items where org_id = ${tx.orgId} and id = ${itemId} for share`
}

/** Which of these rules a case is linked to. */
const linkedRules = (tx: OrgTx, caseId: string, ruleIds: readonly string[]) =>
  tx.named('tests.lines.linked_rules')<{ ruleId: string }>`select rule_id as "ruleId" from test_case_rules where org_id = ${tx.orgId} and case_id = ${caseId} and rule_id = any(${uuidArray(ruleIds)}::uuid[]) and status = 'accepted'`

/** The ids of the cases of the project that `refs` name (keys or ids), by the ref in small letters; 404 names those that are not there. */
async function casesNamed(tx: OrgTx, projectId: string, refs: readonly string[]): Promise<Map<string, string>> {
  const asked = [...new Set(refs.map((r) => r.toLowerCase()))]
  const rows = await tx.named('tests.lines.named')<{ id: string; ref: string }>`
    select c.id, r.ref from unnest(${textArray(asked)}::text[]) as r(ref) join test_cases c on c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null and (c.id::text = r.ref or 'tc-' || c.number = r.ref)`
  const out = new Map(rows.map((r) => [r.ref, r.id]))
  const missing = asked.filter((ref) => !out.has(ref))
  if (missing.length > 0) throw new ApiError('not_found', 'Some of these test cases are not there any more: nothing was changed.', { details: { missing } })
  return out
}
