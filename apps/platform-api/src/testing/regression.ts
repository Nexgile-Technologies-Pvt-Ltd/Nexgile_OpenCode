/**
 * Regression tests from bugs (TST-7). Once a bug is fixed, a test case that would have caught it keeps it from coming
 * back; `test_bug_cases` (migration 0138) links a bug to the cases that guard against it.
 *
 * - **Create regression test** (`createRegressionCase`, `POST …/test-bugs/:bugId/regression-case`, `tests.write`): a
 *   new Draft case prefilled from the bug, made by TST-1's `createTestCase` (its limits, history and activity) and
 *   linked to the bug (`origin` created), in the caller's transaction:
 *   - its title is the bug's title ending "stays fixed", for the person to rewrite as the correct behaviour;
 *   - found in an execution, it gets the preconditions and steps of the execution's copy of the case, and the last
 *     step expects what the bug's description says was expected (`expectedOfBug`; the step's own expected result
 *     when it says nothing), and the criteria (of live specs) and the rules the case checks now;
 *   - without an execution, one step that is empty (its expected result filled in when the description says what was
 *     expected), for the person to fill in: TST-1's create allows it for this Draft case only, and the case cannot be
 *     made Active until every step has its action and expected result.
 * - An Ask the agent proposal that names the bug (`propose_test_cases` with `bug`, **Find covering case**) links the
 *   cases it creates or updates when the person applies it (`linkBugCase`, `origin` agent).
 *
 * At most 50 cases a bug (422 `limit_reached`, `cases_per_bug`). A deleted bug answers 404 (the route). The bug's text
 * never reaches an audit row or a log line: the activity names the case by key, as any create.
 */
import type { OrgTx } from '@nexgile/db'
import { criterionRef, testBugKey, testBugTitle, TEST_BUG_LIMITS, TEST_LIMITS, type TestBugCaseOrigin, type TestStepView } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { BugRow } from './bug-store.ts'
import { copyRules } from './rules.ts'
import { createTestCase, projectKeyOf, type TestsActor, type TestsEnv } from './service.ts'
import type { CaseRow } from './store.ts'

/** The words a regression case's title ends with. */
export const REGRESSION_TITLE_END = ' stays fixed'

const codePoints = (s: string): string[] => [...s]

/** Cut to `max` code points, with an ellipsis when it was cut. */
function cut(text: string, max: number): string {
  const chars = codePoints(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

/** "<the bug's title> stays fixed", within a case title's 300 characters (the bug's title cut, never the ending). */
export function regressionTitle(bug: { title: string; description: string }): string {
  const own = testBugTitle(bug)
    .replace(/(?<![\s.!?:;,])[\s.!?:;,]+$/u, '')
    .trim()
  const base = own || 'The bug'
  return `${cut(base, TEST_LIMITS.titleChars - REGRESSION_TITLE_END.length)}${REGRESSION_TITLE_END}`
}

const EXPECTED_WORDS = String.raw`expected(?:\s+(?:result|results|behaviou?r|outcome))?`
/** A heading alone ("## Expected result") or a bold line alone ("**Expected**"): what follows, up to the next heading or label. */
const EXPECTED_HEADING = new RegExp(String.raw`^\s*(?:#{1,6}\s*${EXPECTED_WORDS}|(?:\*\*|__)${EXPECTED_WORDS}:?(?:\*\*|__))\s*:?\s*$`, 'iu')
/** A label ("Expected: …", "**Expected result:** …"): its line, and the lines after it up to a blank line, a heading or a label. */
const EXPECTED_LABEL = new RegExp(String.raw`^\s*(?:[-*+]\s+)?(?:\*\*|__)?${EXPECTED_WORDS}\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$`, 'iu')
/** What ends a part: a heading, or a label line ("Actual:", "**Steps**"). */
const PART_END = /^\s*(?:#{1,6}\s+\S|(?:\*\*|__)?[\p{L}][\p{L} ]{0,40}(?:\*\*|__)?\s*:(?:\*\*|__)?(?:\s|$)|(?:\*\*|__)[\p{L}][\p{L} ]{0,40}(?:\*\*|__)\s*$)/u

/** A list item that is a label ("- Actual: …"): it ends a label's part (a list under a heading goes on). */
const LIST_LABEL = /^\s*[-*+]\s+(?:\*\*|__)?[\p{L}][\p{L} ]{0,40}(?:\*\*|__)?\s*:/u

/**
 * What a bug's description says was expected: the text under an "Expected" heading (or bold line), or after an
 * "Expected:" label ("Expected result", "Expected behaviour" too), up to the next heading or label (a label's part also
 * ends at a blank line), trimmed and cut to a step's 4,000 characters; null when it says nothing. Pure.
 */
export function expectedOfBug(description: string): string | null {
  const lines = description.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    const heading = EXPECTED_HEADING.test(line)
    const label = heading ? null : EXPECTED_LABEL.exec(line)
    if (!heading && !label) continue
    const taken: string[] = []
    const rest = (label?.[1] ?? '').trim()
    if (rest) taken.push(rest)
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j] as string
      if (PART_END.test(next)) break
      if (label && ((next.trim() === '' && taken.length > 0) || LIST_LABEL.test(next))) break
      taken.push(next)
    }
    const text = taken.join('\n').trim()
    if (text) return cut(text, TEST_LIMITS.stepChars)
  }
  return null
}

/** The steps of a regression case: the execution's copy with the bug's expected result last, or one empty step. Pure. */
export function regressionSteps(copy: readonly TestStepView[] | null, expected: string | null): Array<{ action: string; expected: string }> {
  const steps = (copy ?? []).slice(0, TEST_LIMITS.stepsPerCase).map((s) => ({ action: s.action, expected: s.expected }))
  if (steps.length === 0) return [{ action: '', expected: expected ?? '' }]
  if (expected) steps[steps.length - 1] = { action: steps[steps.length - 1]!.action, expected }
  return steps
}

/** The description of a regression case: why it is there, with a link to the bug, then the bug's own words (cut). */
export function regressionDescription(bug: Pick<BugRow, 'number' | 'description'>, link: string): string {
  const head = `Guards against [${testBugKey(bug.number)}](${link}) coming back once it is fixed. Rewrite the title as the behaviour it checks.`
  const intro = `${head}\n\n## The bug\n\n`
  return `${intro}${cut(bug.description, TEST_LIMITS.descriptionChars - codePoints(intro).length)}`
}

/** The cases that guard a bug now (the limit of 50). */
async function caseCount(tx: OrgTx, bugId: string): Promise<number> {
  const [row] = await tx.named('tests.bug_case_count')<{ n: number }>`select count(*)::int as n from test_bug_cases where org_id = ${tx.orgId} and bug_id = ${bugId}`
  return row?.n ?? 0
}

/**
 * Links a case to a bug of the same project (`origin` as made); nothing when they are linked already. 422
 * `limit_reached` (`cases_per_bug`) past 50 cases a bug. The bug's row should be locked by the caller.
 */
export async function linkBugCase(tx: OrgTx, bug: Pick<BugRow, 'id' | 'projectId'>, caseId: string, origin: TestBugCaseOrigin, actor: Pick<TestsActor, 'userId'>, at: Date): Promise<void> {
  const [already] = await tx.named('tests.bug_case_exists')<{ one: number }>`select 1 as one from test_bug_cases where org_id = ${tx.orgId} and bug_id = ${bug.id} and case_id = ${caseId}`
  if (already) return
  if ((await caseCount(tx, bug.id)) >= TEST_BUG_LIMITS.casesPerBug) {
    throw new ApiError('limit_reached', `A bug is guarded by at most ${TEST_BUG_LIMITS.casesPerBug} test cases.`, { details: { limit: 'cases_per_bug', max: TEST_BUG_LIMITS.casesPerBug } })
  }
  await tx.named('tests.bug_case_insert')`
    insert into test_bug_cases (org_id, project_id, bug_id, case_id, origin, linked_by, linked_at)
    values (${tx.orgId}, ${bug.projectId}, ${bug.id}, ${caseId}, ${origin}, ${actor.userId}::uuid, ${at})
    on conflict do nothing`
}

async function orgSlug(tx: OrgTx): Promise<string> {
  const [row] = await tx.named('tests.regression_org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return row?.slug ?? ''
}

/** The execution's copy of its case (kept when the run or the case was deleted since), or null. */
async function executionCopy(tx: OrgTx, executionId: string | null): Promise<{ preconditions: string; steps: TestStepView[] } | null> {
  if (!executionId) return null
  const [row] = await tx.named('tests.regression_copy')<{ preconditions: string; steps: TestStepView[] }>`
    select case_preconditions as preconditions, case_steps as steps from test_executions where org_id = ${tx.orgId} and id = ${executionId}`
  return row ?? null
}

/** The criteria the bug's case checks now, as `<spec slug>:<id>` of live specs (none without a case). */
async function caseCriteria(tx: OrgTx, caseId: string | null): Promise<string[]> {
  if (!caseId) return []
  const rows = await tx.named('tests.regression_criteria')<{ slug: string; criterionId: string }>`
    select s.slug, cc.criterion_id as "criterionId"
    from test_case_criteria cc join specs s on s.org_id = cc.org_id and s.id = cc.spec_id
    where cc.org_id = ${tx.orgId} and cc.case_id = ${caseId} and s.deleted_at is null
    order by s.slug, cc.criterion_id
    limit ${TEST_LIMITS.criteriaPerCase}`
  return rows.map((r) => criterionRef(r.slug, r.criterionId))
}

/** **Create regression test**: the Draft case made from the (locked) bug, linked to it. */
export async function createRegressionCase(tx: OrgTx, env: TestsEnv, actor: TestsActor, bug: BugRow): Promise<CaseRow> {
  if ((await caseCount(tx, bug.id)) >= TEST_BUG_LIMITS.casesPerBug) {
    throw new ApiError('limit_reached', `A bug is guarded by at most ${TEST_BUG_LIMITS.casesPerBug} test cases.`, { details: { limit: 'cases_per_bug', max: TEST_BUG_LIMITS.casesPerBug } })
  }
  const copy = await executionCopy(tx, bug.executionId)
  const expected = expectedOfBug(bug.description)
  const steps = regressionSteps(copy?.steps ?? null, expected)
  const link = `/o/${encodeURIComponent(await orgSlug(tx))}/specs/${encodeURIComponent(await projectKeyOf(tx, bug.projectId))}/tests/bugs/${bug.number}`
  const criteria = await caseCriteria(tx, bug.caseId)
  const row = await createTestCase(
    tx,
    env,
    actor,
    bug.projectId,
    {
      title: regressionTitle(bug),
      description: regressionDescription(bug, link),
      ...(copy?.preconditions.trim() ? { preconditions: cut(copy.preconditions, TEST_LIMITS.preconditionsChars) } : {}),
      steps,
      status: 'draft',
      ...(criteria.length > 0 ? { criteria } : {}),
    },
    { blankSteps: true },
  )
  if (bug.caseId) await copyRules(tx, env, actor, bug.caseId, row)
  await linkBugCase(tx, bug, row.id, 'created', actor, new Date(env.now()))
  return row
}
