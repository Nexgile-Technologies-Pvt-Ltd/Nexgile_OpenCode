/**
 * Results (SHL-5): the answers for one project and for all projects that somebody sees as a whole. Every read is in a transaction of the person,
 * so row-level security holds; somebody with a part of a project only, and a guest, have no results of it, since a number would be
 * of what they see and read as if it were the project's.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RESULT_LIMITS, type OrgResults, type ProjectResults, type ResultNumberName, type ResultPeriodOf, type ResultsQuery } from '@nexgile/platform-client'
import { resultPeriodAt, resultPeriodFrom, resultPeriodStep, resultPoints, type ResultPeriod } from '@nexgile/shared/specs/project-results'
import type { Who } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { allowedSpecsActions, findLiveProject, wholeProjectCondition, type SpecsActor } from '../authz.ts'
import { openDifferences } from '../old-specs/open-count.ts'
import { countResults, type CountedNumbers, type CountOptions } from './counts.ts'
import { catchUpReleaseCriteria } from './release-criteria.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const DAY_MS = 86_400_000
/** What a page waits for: one number, all of them, and the criteria of releases that nobody counted yet. */
const TIMES = { numberMs: 4_000, allMs: 10_000, releasesMs: 3_000 }
/** Releases that one request reads at most; the job reads the others. */
const RELEASES_IN_REQUEST = 60

export interface ResultsEnv {
  db: Pick<Db, 'withOrg'>
  now(): number
  logger: Pick<Logger, 'warn'>
  /** The comparison with old documents is switched on for this person. */
  oldDocuments?: boolean
  /** Tests only. */
  times?: Partial<typeof TIMES>
  beforeNumber?: CountOptions['beforeNumber']
}

const day = (at: Date): string => at.toISOString().slice(0, 10)

/** The period that was asked for; 400 for one that does not begin with this month, one that has not begun, and one of long ago. */
export function askedPeriod(query: Pick<ResultsQuery, 'period' | 'from'>, nowMs: number): ResultPeriod {
  const now = resultPeriodAt(query.period, new Date(nowMs))
  if (query.from === undefined) return now
  const asked = resultPeriodFrom(query.period, query.from)
  const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'query.from', message }] })
  if (!asked) throw refuse(`is not the first month of a ${query.period}`)
  if (asked.start > now.start) throw refuse('has not begun yet')
  if (asked.start.getUTCFullYear() < now.start.getUTCFullYear() - RESULT_LIMITS.yearsBack) throw refuse(`is more than ${RESULT_LIMITS.yearsBack} years ago`)
  return asked
}

function periodJson(p: ResultPeriod, nowMs: number): ResultPeriodOf {
  const before = resultPeriodStep(p, -1)
  return { kind: p.kind, from: day(p.start), to: day(new Date(p.end.getTime() - DAY_MS)), beforeFrom: day(before.start), beforeTo: day(new Date(before.end.getTime() - DAY_MS)), running: p.end.getTime() > nowMs }
}

/** The project, when the person sees all of it: 404 when they do not know of it, 403 when they see a part. */
export async function wholeProject(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, projectId: string) {
  const project = await findLiveProject(tx, projectId)
  const access = project && (await allowedSpecsActions(tx, actor, project))
  if (!project || !access?.role) throw new ApiError('not_found')
  if (access.areas || access.guest || !access.allowed.includes('project.view')) throw new ApiError('forbidden')
  return project
}

async function count(env: ResultsEnv, tx: OrgTx, orgId: string, projectIds: readonly string[], period: ResultPeriod): Promise<CountedNumbers> {
  const times = { ...TIMES, ...env.times }
  return countResults(
    tx,
    projectIds,
    { now: period, before: resultPeriodStep(period, -1), points: resultPoints(period) },
    {
      ...times,
      onFailed: (number: ResultNumberName, err) => env.logger.warn('A number of the results could not be counted', { event: 'specs.results.number_failed', org_id: orgId, number, projects: projectIds.length, err }),
      ...(env.beforeNumber ? { beforeNumber: env.beforeNumber } : {}),
    },
  )
}

/** The criteria of the releases that the page needs, before anything is counted; what cannot be read in time stays for the job. */
async function readReleases(env: ResultsEnv, orgId: string, projectIds: readonly string[], period: ResultPeriod): Promise<void> {
  if (projectIds.length === 0) return
  const from = [resultPeriodStep(period, -1), ...resultPoints(period)].reduce((first, p) => (p.start < first ? p.start : first), period.start)
  try {
    await catchUpReleaseCriteria(env.db, orgId, { projectIds, from, until: performance.now() + (env.times?.releasesMs ?? TIMES.releasesMs) }, RELEASES_IN_REQUEST)
  } catch (err) {
    env.logger.warn('The criteria of a release could not be counted', { event: 'specs.results.release_failed', org_id: orgId, err })
  }
}

/** The differences from old documents that wait today; null when they could not be counted in time, 0 when nobody can look at them. */
async function openWithOldDocuments(env: ResultsEnv, orgId: string, projectId: string, as: { userId: string; name: string }): Promise<number | null> {
  if (!env.oldDocuments) return 0
  const { numberMs } = { ...TIMES, ...env.times }
  const until = performance.now() + numberMs
  try {
    return await env.db.withOrg(
      orgId,
      async (tx) => {
        await tx.named('specs.results.time')`select set_config('statement_timeout', ${String(numberMs)}, true)`
        await env.beforeNumber?.('oldDocuments', tx)
        return openDifferences(tx, projectId, new Date(env.now()), () => {
          if (performance.now() > until) throw new Error('the comparisons before it took too long')
        })
      },
      as,
    )
  } catch (err) {
    env.logger.warn('A number of the results could not be counted', { event: 'specs.results.number_failed', org_id: orgId, number: 'oldDocuments', projects: 1, err })
    return null
  }
}

interface ProjectRow {
  id: string
  key: string
  name: string
  createdAt: Date
}

export async function projectResults(env: ResultsEnv, orgId: string, actor: Pick<SpecsActor, 'userId'>, projectId: string, query: Pick<ResultsQuery, 'period' | 'from'>): Promise<{ name: string; results: ProjectResults }> {
  const as = { userId: actor.userId, name: 'specs.results.project' }
  const now = env.now()
  const period = askedPeriod(query, now)
  // who may not see it causes no work
  const project = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { id } = await wholeProject(tx, actor, projectId)
      const [row] = await tx.named('specs.results.project')<ProjectRow>`select id, key, left(name, 200) as name, created_at as "createdAt" from spec_projects where org_id = ${tx.orgId} and id = ${id}`
      if (!row) throw new ApiError('not_found')
      return row
    },
    as,
  )
  await readReleases(env, orgId, [project.id], period)
  const { numbers } = await env.db.withOrg(orgId, (tx) => count(env, tx, orgId, [project.id], period), as)
  const old = await openWithOldDocuments(env, orgId, project.id, as)
  // "none found" would be a claim that nobody has looked at
  if (old === null && numbers.differences.state === 'none_found') numbers.differences.state = 'failed'
  else if (numbers.differences.state !== 'failed') numbers.differences.leftOut = old ?? 0
  return { name: project.name, results: { period: periodJson(period, now), madeAt: new Date(now).toISOString(), since: day(project.createdAt), numbers } }
}

export async function orgResults(env: ResultsEnv, orgId: string, userId: string, who: Who, query: Pick<ResultsQuery, 'period' | 'from'>): Promise<OrgResults> {
  const as = { userId, name: 'specs.results.org' }
  const now = env.now()
  const period = askedPeriod(query, now)
  const projects = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.results.projects')<ProjectRow>`
      select p.id, p.key, left(p.name, 200) as name, p.created_at as "createdAt" from spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
      where p.org_id = ${tx.orgId} and p.archived_at is null and p.kind = 'project' and ${wholeProjectCondition(tx, who)}
      order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`,
    as,
  )
  const ids = projects.map((p) => p.id)
  await readReleases(env, orgId, ids, period)
  const counted = await env.db.withOrg(orgId, (tx) => count(env, tx, orgId, ids, period), as)
  return {
    period: periodJson(period, now),
    madeAt: new Date(now).toISOString(),
    since: projects.length === 0 ? null : day(new Date(Math.min(...projects.map((p) => p.createdAt.getTime())))),
    numbers: counted.numbers,
    projects: projects.slice(0, RESULT_LIMITS.projects).map((p) => ({ id: p.id, key: p.key, name: p.name, numbers: counted.of(p.id) })),
    moreProjects: Math.max(0, projects.length - RESULT_LIMITS.projects),
  }
}
