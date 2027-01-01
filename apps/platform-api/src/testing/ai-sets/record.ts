/**
 * DSI-7: a run of a test set as results of the criteria it measures. Every target that names the test set has a test case of its
 * own (`ai_target_cases`), and the last run of the test set is one completed test run with a result for each: Pass when the target is
 * reached, Fail when it is missed, Blocked when the run says nothing about it. So a criterion under its target fails wherever the
 * tests of criteria are shown, and nothing else has to know about AI.
 *
 * - The last run counts: the one of the latest day. An older one that is imported later is there to compare.
 * - The targets are read from the documents as they are now. A target that is gone leaves its case deprecated, with its history.
 *   One that only got another number (`1.2` is now `1.3`) keeps its case.
 * - A result is recorded by the person who imports the run, or who counts it again after a target was changed (`isCounted`).
 */
import type { OrgTx } from '@nexgile/db'
import { criterionRef, TEST_LIMITS, TEST_RUN_LIMITS, type AiTestTarget } from '@nexgile/platform-client'
import { countOf, judgeAiTarget, shareOf100, type AiCounts, type AiTarget, type AiTargetKind, type AiVerdict } from '@nexgile/spec-model/ai-behavior'
import { createTestRun, deleteTestRun, endTestRun, updateTestExecution } from '../runs.ts'
import { createTestCase, linksNow, lockNewCases, updateTestCase, type TestsActor, type TestsEnv } from '../service.ts'
import { lockCases, readCase } from '../store.ts'
import type { AiResultRow, AiSetRow, SpecTargets } from './store.ts'

const cut = (text: string, max: number) => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text)

const RESULT_OF: Readonly<Record<AiVerdict, 'pass' | 'fail' | 'blocked'>> = { reached: 'pass', missed: 'fail', too_few: 'blocked', unknown: 'blocked' }

const COUNTED: Readonly<Record<AiTargetKind, string>> = { right: 'right', dangerous: 'dangerous', handed_over: 'handed over to a person' }

/** What the result says: "93 of 100 cases right. The target is at least 95 of 100." */
export function resultComment(target: Pick<AiTarget, 'kind' | 'share' | 'isLeast' | 'minCases'>, counts: AiCounts, verdict: AiVerdict): string {
  const n = countOf(target.kind, counts)
  if (n === null) return `The run does not say how many cases were ${COUNTED[target.kind]}.`
  const share = counts.cases === 100 ? '' : ` (${shareOf100(n, counts.cases, !target.isLeast)} of 100)`
  const said = `${n} of ${counts.cases} cases ${COUNTED[target.kind]}${share}.`
  if (target.share === null) return `${said} The target names no share of 100 cases.`
  const wanted = `The target is ${target.isLeast ? 'at least' : 'at most'} ${target.share} of 100.`
  return verdict === 'too_few' ? `${said} ${wanted} It asks for ${target.minCases} cases or more.` : `${said} ${wanted}`
}

const TITLES: Readonly<Record<AiTargetKind, string>> = { right: 'Right answers', dangerous: 'Dangerous answers', handed_over: 'Handed over to a person' }
const titleOf = (kind: AiTargetKind, set: Pick<AiSetRow, 'name'>) => cut(`${TITLES[kind]}: test set "${set.name}"`, TEST_LIMITS.titleChars)

interface TargetCase {
  caseId: string
  specId: string
  criterionId: string
  kind: AiTargetKind
}

const keyOf = (target: { specId: string; criterionId: string; kind: AiTargetKind }) => `${target.specId}:${target.criterionId}:${target.kind}`

/** The cases of the test set's targets that nobody deleted. */
async function targetCases(tx: OrgTx, setId: string): Promise<TargetCase[]> {
  return tx.named('tests.ai_sets.target_cases')<TargetCase>`
    select t.case_id as "caseId", t.spec_id as "specId", t.criterion_id as "criterionId", t.kind
    from ai_target_cases t join test_cases c on c.org_id = t.org_id and c.id = t.case_id and c.deleted_at is null
    where t.org_id = ${tx.orgId} and t.set_id = ${setId} order by c.number`
}

/** The targets with what the last run says of them, and whether the criterion's test case says the same. */
export async function judged(tx: OrgTx, set: AiSetRow, documents: readonly SpecTargets[], latest: Pick<AiResultRow, 'counts' | 'testRunId'> | null): Promise<AiTestTarget[]> {
  const recorded = new Map(
    latest?.testRunId
      ? (
          await tx.named('tests.ai_sets.recorded')<{ specId: string; criterionId: string; kind: AiTargetKind; result: string; comment: string }>`
            select t.spec_id as "specId", t.criterion_id as "criterionId", t.kind, e.result, e.comment
            from ai_target_cases t join test_cases c on c.org_id = t.org_id and c.id = t.case_id and c.deleted_at is null
            join test_executions e on e.org_id = t.org_id and e.case_id = t.case_id and e.run_id = ${latest.testRunId}
            join test_case_criteria l on l.org_id = t.org_id and l.case_id = t.case_id and l.spec_id = t.spec_id and l.criterion_id = t.criterion_id
            where t.org_id = ${tx.orgId} and t.set_id = ${set.id}`
        ).map((r) => [keyOf(r), r] as const)
      : [],
  )
  return documents.flatMap((document) =>
    document.targets.map((target): AiTestTarget => {
      const verdict = latest && judgeAiTarget(target, latest.counts)
      const row = recorded.get(keyOf({ specId: document.specId, ...target }))
      return {
        specId: document.specId,
        specSlug: document.specSlug,
        specTitle: cut(document.specTitle, 1000),
        criterionId: target.criterionId,
        kind: target.kind,
        text: cut(target.text, 500),
        share: target.share,
        isLeast: target.isLeast,
        minCases: target.minCases,
        verdict,
        isCounted: verdict !== null && row?.result === RESULT_OF[verdict] && row.comment === resultComment(target, latest!.counts, verdict),
      }
    }),
  )
}

/** The test case of each target, made or brought up to date; the cases of targets that are gone are deprecated. */
async function casesFor(tx: OrgTx, env: TestsEnv, actor: TestsActor, set: AiSetRow, documents: readonly SpecTargets[]): Promise<Map<string, string>> {
  // somebody deleted the case: its target gets another one
  await tx.named('tests.ai_sets.target_cases_clear')`
    delete from ai_target_cases t using test_cases c where t.org_id = ${tx.orgId} and t.set_id = ${set.id} and c.org_id = t.org_id and c.id = t.case_id and c.deleted_at is not null`
  const known = await targetCases(tx, set.id)
  // a target can need a new case: before the cases, as an import of tests takes them
  await lockNewCases(tx, set.projectId)
  await lockCases(tx, known.map((row) => row.caseId))
  const wanted = documents.flatMap(({ specId, specSlug, targets }) => targets.map(({ criterionId, kind }) => ({ specId, specSlug, criterionId, kind })))
  const of = new Map(known.map((row) => [keyOf(row), row]))
  const wants = new Set(wanted.map(keyOf))
  const left = known.filter((row) => !wants.has(keyOf(row)))
  const out = new Map<string, string>()
  for (const target of wanted) {
    let row = of.get(keyOf(target))
    if (!row) {
      // the criterion got another number: the one case that lost its target is the one of the only target without a case
      const alike = (other: { specId: string; kind: AiTargetKind }) => other.specId === target.specId && other.kind === target.kind
      const lost = left.filter(alike)
      if (lost.length === 1 && wanted.filter((other) => alike(other) && !of.has(keyOf(other))).length === 1) {
        row = lost[0]!
        left.splice(left.indexOf(row), 1)
      }
    }
    const criterion = criterionRef(target.specSlug, target.criterionId)
    let caseId: string
    if (row) {
      caseId = row.caseId
      const was = criterionRef(target.specSlug, row.criterionId)
      const now = (await readCase(tx, caseId))!
      const { criteria } = await linksNow(tx, caseId)
      await updateTestCase(tx, env, actor, caseId, {
        version: now.version,
        ...(now.status === 'active' ? {} : { status: 'active' }),
        ...(criteria.includes(criterion) ? {} : { criteria: [...criteria.filter((ref) => ref !== was), criterion].slice(-TEST_LIMITS.criteriaPerCase) }),
      })
    } else {
      const made = await createTestCase(tx, env, actor, set.projectId, {
        title: titleOf(target.kind, set),
        description: `Recorded when a run of the test set "${set.name}" is imported. The criterion says the target.`,
        steps: [{ action: `Run every case of the test set "${set.name}", and import what came out.`, expected: 'The target of the criterion is reached.' }],
        status: 'active',
        criteria: [criterion],
      })
      caseId = made.id
    }
    await tx.named('tests.ai_sets.target_case_set')`
      insert into ai_target_cases (set_id, case_id, org_id, spec_id, criterion_id, kind) values (${set.id}, ${caseId}, ${tx.orgId}, ${target.specId}, ${target.criterionId}, ${target.kind})
      on conflict (set_id, case_id) do update set criterion_id = excluded.criterion_id`
    out.set(keyOf(target), caseId)
  }
  await deprecate(tx, env, actor, left)
  return out
}

async function deprecate(tx: OrgTx, env: TestsEnv, actor: TestsActor, cases: readonly TargetCase[]): Promise<void> {
  await lockCases(tx, cases.map((c) => c.caseId))
  for (const { caseId } of cases) {
    const row = await readCase(tx, caseId)
    if (row && row.status !== 'deprecated') await updateTestCase(tx, env, actor, caseId, { version: row.version, status: 'deprecated' })
  }
}

/** Before a test set is deleted: nothing measures its targets any more. */
export async function deprecateCases(tx: OrgTx, env: TestsEnv, actor: TestsActor, setId: string): Promise<void> {
  await deprecate(tx, env, actor, await targetCases(tx, setId))
}

/** `Customer questions, version 2: some-model, 2026-12-23`: a long model is cut, so that the day stays. */
function runName(set: Pick<AiSetRow, 'name'>, run: Pick<AiResultRow, 'version' | 'model' | 'ranOn'>): string {
  const [before, after] = [`${set.name}, version ${run.version}: `, `, ${run.ranOn}`]
  return `${before}${cut(run.model, TEST_RUN_LIMITS.nameChars - Array.from(before + after).length)}${after}`
}

/**
 * Records the last run for every target that names the test set, in place of what was recorded of it before. The test run it makes, or null when no
 * document has such a target.
 */
export async function record(tx: OrgTx, env: TestsEnv, actor: TestsActor, set: AiSetRow, run: Pick<AiResultRow, 'id' | 'version' | 'model' | 'ranOn' | 'counts' | 'testRunId'>, documents: readonly SpecTargets[]): Promise<string | null> {
  if (run.testRunId) await deleteTestRun(tx, env, actor, run.testRunId)
  const cases = await casesFor(tx, env, actor, set, documents)
  let testRunId: string | null = null
  if (cases.size > 0) {
    const manage = { manage: true }
    const made = await createTestRun(tx, env, actor, set.projectId, { name: runName(set, run), caseIds: [...new Set(cases.values())] })
    testRunId = made.run.id
    const executions = new Map(
      (await tx.named('tests.ai_sets.executions')<{ id: string; caseId: string; version: number }>`select id, case_id as "caseId", version from test_executions where org_id = ${tx.orgId} and run_id = ${testRunId}`).map((e) => [e.caseId, e] as const),
    )
    for (const document of documents) {
      for (const target of document.targets) {
        const execution = executions.get(cases.get(keyOf({ specId: document.specId, ...target }))!)!
        const verdict = judgeAiTarget(target, run.counts)
        await updateTestExecution(tx, env, actor, execution.id, { version: execution.version, result: RESULT_OF[verdict], comment: resultComment(target, run.counts, verdict) }, manage, { ownWords: true })
      }
    }
    await endTestRun(tx, env, actor, testRunId, manage)
  }
  await tx.named('tests.ai_sets.result_recorded')`update ai_test_results set test_run_id = ${testRunId}::uuid where org_id = ${tx.orgId} and id = ${run.id}`
  return testRunId
}
