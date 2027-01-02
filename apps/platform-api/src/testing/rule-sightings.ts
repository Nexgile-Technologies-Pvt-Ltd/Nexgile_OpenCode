/**
 * RUL-8: what test runs on the system that runs today show of the rules of the features (`rule_sightings`, migration
 * 0326; docs/specs/tests.md, "Runs on the system that runs today").
 *
 * - A **Pass** or **Fail** in a run of the old system is kept for each rule the case tests, with the rule's words, as part
 *   of recording the result. Passed: the rule was seen in the running system on that day. It says nothing of a rule that
 *   says something else since the case was written for it.
 * - A result that is changed, taken back or whose run is said to be of another system changes what was kept, and so does
 *   deleting the run.
 * - A **Fail** makes an open point about the rule (RUL-4): either the rule is not what the system does, or the test is
 *   wrong. A point that is there about the rule already hears of it in a comment, and so does the point of a case whose
 *   result is another one later. Points are written by a job, each in a transaction of its own: a result is never lost
 *   because there can be no point (a limit, a switch, the organisation's rules for personal data).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue } from '@nexgile/db'
import { OPEN_POINT_LIMITS, OPEN_POINT_TESTS_LISTED, REQUIREMENT_SOURCE_LIMITS, testCaseKey, type OpenPointTest } from '@nexgile/platform-client'
import { plainText } from '@nexgile/spec-model/grammar/spec/lines'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { allowedSpecsActions, findLiveProject } from '../specs/authz.ts'
import { syncFeatureRules } from '../specs/feature-rules.ts'
import { commentPoint, createPoint, OpenPointExists, type OpenPointsEnv } from '../specs/open-points/service.ts'
import { raisesPoints, unlessRefused } from '../specs/rule-checks/code-wrong.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import { FITS } from './rule-rows.ts'
import { ruleTestsOn, type RuleTestsEnv } from './rule-tests.ts'

export const RULE_POINTS_JOB = 'tests.rule_points'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SOURCES: ReadonlySet<string> = new Set(['person', 'agent', 'mcp', 'api', 'automation'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('rule points enqueue their job in the transaction of the change only')
    },
  }),
)

/** What changed: one result, or a whole run (its system, an import, its deletion). */
export interface SightedChange {
  runId: string
  executionId?: string
}

/** Rows whose point is not told what they say. */
const UNTOLD = (tx: OrgTx) => tx.fragment`((s.result = 'fail' and s.open_point_id is null) or (s.open_point_id is not null and s.told is distinct from s.result))`

/** Keeps what the results of the change show of the rules now, in the transaction of the change. */
export async function sightRules(tx: OrgTx, env: RuleTestsEnv & { now: () => number }, actor: Pick<SpecsChangeActor, 'userId' | 'source'>, change: SightedChange): Promise<void> {
  const on = ruleTestsOn(env, tx.orgId, actor.userId)
  const at = new Date(env.now())
  const changed = tx.fragment`e.org_id = ${tx.orgId} and e.run_id = ${change.runId} and (${change.executionId ?? null}::uuid is null or e.id = ${change.executionId ?? null}::uuid)`
  if (on) {
    const documents = await tx.named('tests.sightings.documents')<{ id: string }>`
      select distinct f.document_id as id from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id and t.system = 'old' and t.deleted_at is null
      join test_case_rules l on l.org_id = e.org_id and l.case_id = e.case_id and l.status = 'accepted' join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id
      where ${changed} order by 1`
    for (const { id } of documents) await syncFeatureRules(tx, id, at)
  }
  const shows = tx.fragment`
    select e.org_id, e.project_id, e.id as execution_id, l.rule_id, e.result, f.text_key, e.finished_at
    from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id and t.system = 'old' and t.deleted_at is null
    join test_case_rules l on l.org_id = e.org_id and l.case_id = e.case_id and l.status = 'accepted'
    join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id and f.gone_at is null and ${FITS(tx)}
    join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.retired_at is null
    where ${changed} and e.result in ('pass', 'fail')`
  await tx.named('tests.sightings.gone')`
    delete from rule_sightings s using test_executions e
    where s.org_id = ${tx.orgId} and e.id = s.execution_id and ${changed} and s.open_point_id is null
      and not exists (select 1 from (${shows}) x where x.execution_id = s.execution_id and x.rule_id = s.rule_id)`
  await tx.named('tests.sightings.taken_back')`
    update rule_sightings s set result = 'none', updated_at = ${at} from test_executions e
    where s.org_id = ${tx.orgId} and e.id = s.execution_id and ${changed} and s.open_point_id is not null and s.result <> 'none'
      and not exists (select 1 from (${shows}) x where x.execution_id = s.execution_id and x.rule_id = s.rule_id)`
  if (on) {
    await tx.named('tests.sightings.keep')`
      insert into rule_sightings (org_id, project_id, execution_id, rule_id, result, rule_key, seen_at, created_at, updated_at)
      select x.org_id, x.project_id, x.execution_id, x.rule_id, x.result, x.text_key, x.finished_at, ${at}, ${at} from (${shows}) x
      on conflict (org_id, execution_id, rule_id) do update set result = excluded.result, rule_key = excluded.rule_key, seen_at = excluded.seen_at, updated_at = excluded.updated_at
        where rule_sightings.result <> excluded.result or rule_sightings.rule_key <> excluded.rule_key`
  }
  const [untold] = await tx.named('tests.sightings.untold')<{ n: number }>`
    select count(*)::int as n from rule_sightings s join test_executions e on e.org_id = s.org_id and e.id = s.execution_id where ${changed} and ${UNTOLD(tx)}`
  if (!untold?.n) return
  await IN_TX.enqueue({ kind: RULE_POINTS_JOB, payload: { runId: change.runId, executionId: change.executionId ?? null, userId: actor.userId, source: actor.source }, dedupeKey: `rule-points:${Bun.randomUUIDv7()}` }, tx)
}

// ── the points ──────────────────────────────────────────────────────────────

export interface RulePointsEnv extends RuleTestsEnv {
  db: Db
  logger: Pick<Logger, 'info' | 'warn'>
  points: OpenPointsEnv
}

interface UntoldRow {
  executionId: string
  ruleId: string
  result: 'pass' | 'fail' | 'none'
  pointNumber: number | null
  projectId: string
  runName: string
  ownerId: string | null
  caseNumber: number
  caseTitle: string
  comment: string
  seenAt: Date
  ref: string | null
  ruleText: string
}

const cut = (text: string, max: number) => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** What the point says of a case that did not pass. */
export function failedWords(row: Pick<UntoldRow, 'caseNumber' | 'caseTitle' | 'comment' | 'seenAt' | 'runName'>): string {
  // a side of a point is shown as plain words
  const comment = plainText(row.comment)
  const said = comment ? ` The tester wrote: ${comment}` : ''
  return `The system that runs today does not do this: test case ${testCaseKey(row.caseNumber)} (${row.caseTitle}) did not pass on ${DAY.format(new Date(row.seenAt))}, in the run "${row.runName}".${said}`
}

async function untoldRow(tx: OrgTx, executionId: string, ruleId: string): Promise<UntoldRow | null> {
  const [row] = await tx.named('tests.rule_points.row')<UntoldRow>`
    select s.execution_id as "executionId", s.rule_id as "ruleId", s.result, p.number as "pointNumber", s.project_id as "projectId", t.name as "runName", t.owner_id as "ownerId",
           e.case_number as "caseNumber", e.case_title as "caseTitle", e.comment, s.seen_at as "seenAt", r.ref, r.text as "ruleText"
    from rule_sightings s join test_executions e on e.org_id = s.org_id and e.id = s.execution_id join test_runs t on t.org_id = e.org_id and t.id = e.run_id
    join feature_rules r on r.org_id = s.org_id and r.id = s.rule_id left join open_points p on p.org_id = s.org_id and p.id = s.open_point_id
    where s.org_id = ${tx.orgId} and s.execution_id = ${executionId} and s.rule_id = ${ruleId} and ${UNTOLD(tx)} for no key update of s`
  return row ?? null
}

/** Tells the point about one rule what one case showed; a new point when there is none. */
async function tellPoint(tx: OrgTx, env: RulePointsEnv, actor: SpecsChangeActor, executionId: string, ruleId: string): Promise<'made' | 'told' | null> {
  const row = await untoldRow(tx, executionId, ruleId)
  const project = row && (await findLiveProject(tx, row.projectId))
  if (!row || !project) return null
  const reader = { userId: actor.userId }
  const key = testCaseKey(row.caseNumber)
  let number = row.pointNumber
  let made = false
  if (number !== null) {
    const words = {
      fail: () => failedWords(row),
      pass: () => `Test case ${key} passes now on the system that runs today, in the run "${row.runName}".`,
      none: () => `The result of test case ${key} in the run "${row.runName}" was taken back.`,
    }[row.result]()
    await commentPoint(tx, env.points, reader, actor, project.id, number, cut(words, OPEN_POINT_LIMITS.commentChars))
  } else {
    // who has the run decides, as long as they are of the project
    const ownerId = row.ownerId && (await allowedSpecsActions(tx, { userId: row.ownerId }, project)).role ? row.ownerId : null
    try {
      const point = await createPoint(tx, env.points, reader, actor, project, {
        body: {
          kind: 'behaviour',
          title: cut(`The running system does something else: ${row.ref ?? row.ruleText}`, OPEN_POINT_LIMITS.titleChars),
          note: 'Either the rule is not what the system does, or the test is wrong. What the tester saw is with the result of the test.',
          ruleId: row.ruleId,
          sides: [{ target: { kind: 'statement', statement: cut(failedWords(row), REQUIREMENT_SOURCE_LIMITS.quoteChars) } }],
          ownerId,
        },
        links: [],
        state: 'open',
      })
      number = point.number
      made = true
    } catch (err) {
      // found before anything was written
      if (!(err instanceof OpenPointExists)) throw err
      number = err.point.number
      await commentPoint(tx, env.points, reader, actor, project.id, number, cut(failedWords(row), OPEN_POINT_LIMITS.commentChars))
    }
  }
  await tx.named('tests.rule_points.told')`
    update rule_sightings set told = ${row.result}, open_point_id = (select id from open_points where org_id = ${tx.orgId} and project_id = ${project.id} and number = ${number}), updated_at = ${new Date(env.points.now())}
    where org_id = ${tx.orgId} and execution_id = ${executionId} and rule_id = ${ruleId}`
  return made ? 'made' : 'told'
}

/** The job `tests.rule_points`: every point that is not told yet what the change showed. */
export async function tellPoints(env: RulePointsEnv, orgId: string, change: SightedChange, actor: SpecsChangeActor): Promise<{ made: number; told: number }> {
  const out = { made: 0, told: 0 }
  if (!ruleTestsOn(env, orgId, actor.userId) || !raisesPoints(env.points, orgId, actor.userId)) return out
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('tests.rule_points.rows')<{ executionId: string; ruleId: string }>`
      select s.execution_id as "executionId", s.rule_id as "ruleId" from rule_sightings s join test_executions e on e.org_id = s.org_id and e.id = s.execution_id
      where s.org_id = ${tx.orgId} and e.run_id = ${change.runId} and (${change.executionId ?? null}::uuid is null or e.id = ${change.executionId ?? null}::uuid) and ${UNTOLD(tx)}
      order by e.case_number, s.rule_id`,
    { userId: actor.userId, name: 'tests.rule_points.rows' },
  )
  for (const { executionId, ruleId } of rows) {
    const done = await unlessRefused(() => env.db.withOrg(orgId, (tx) => tellPoint(tx, env, actor, executionId, ruleId), { userId: actor.userId, name: 'tests.rule_points' }))
    if (done) out[done]++
    else env.logger.info('A rule that the running system does not follow has no open point', { event: 'tests.rule_points.none', org_id: orgId, execution_id: executionId, rule_id: ruleId })
  }
  return out
}

export function registerRulePointsJob(registry: JobRegistry, env: () => RulePointsEnv): void {
  if (registry.has(RULE_POINTS_JOB)) return
  registry.register(RULE_POINTS_JOB, {
    samplePayload: { runId: '01a2273d-97a2-7000-9e62-918f72541cb5', executionId: null, userId: '01a2273d-97a2-7000-9e62-918f72541cb6', source: 'person' },
    maxAttempts: 4,
    async handler(payload, ctx: JobContext) {
      const text = (v: unknown) => (typeof v === 'string' ? v : '')
      const [runId, executionId, userId, source] = [text(payload.runId), text(payload.executionId), text(payload.userId), text(payload.source)]
      if (!ctx.orgId || !UUID.test(runId) || !UUID.test(userId) || !SOURCES.has(source)) throw new Error(`${RULE_POINTS_JOB} needs the job's organisation, a run and who recorded`)
      await tellPoints(env(), ctx.orgId, { runId, ...(UUID.test(executionId) ? { executionId } : {}) }, { userId, source: source as SpecsChangeActor['source'] })
    },
  })
}

/** The cases that did not pass on the old system and that a point was told of, the newest first. */
export async function testsOfPoint(tx: OrgTx, pointId: string): Promise<{ tests: OpenPointTest[]; more: number }> {
  const rows = await tx.named('tests.rule_points.of_point')<{ executionId: string; runId: string; runName: string; caseNumber: number; caseTitle: string; result: OpenPointTest['result']; at: Date; files: number; found: number }>`
    select count(*) over ()::int as found, s.execution_id as "executionId", t.id as "runId", t.name as "runName", e.case_number as "caseNumber", e.case_title as "caseTitle", s.result, s.seen_at as at,
           (select count(*)::int from spec_attachments a where a.org_id = s.org_id and a.target_type = 'test_execution' and a.target_id = e.id and a.deleted_at is null and a.status = 'ready') as files
    from rule_sightings s join test_executions e on e.org_id = s.org_id and e.id = s.execution_id join test_runs t on t.org_id = e.org_id and t.id = e.run_id and t.deleted_at is null
    where s.org_id = ${tx.orgId} and s.open_point_id = ${pointId} order by s.seen_at desc, s.execution_id desc limit ${OPEN_POINT_TESTS_LISTED}`
  return { tests: rows.map(({ caseNumber, at, found: _, ...r }) => ({ ...r, caseKey: testCaseKey(caseNumber), at: new Date(at).toISOString() })), more: (rows[0]?.found ?? 0) - rows.length }
}
