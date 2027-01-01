/**
 * Looks and proposals that begin by themselves (EVA-7, docs/agents/improve.md): the job `studio.improve.look_around`, once a minute, does what somebody has set
 * in watches.ts. Each look is an order for the Runtime, as when a person presses the button, with the same checks and the same record. The Runtime pays
 * its models, and Studio adds up what each order said that it has cost: when the money of a month is used up, no other order goes out, and nothing else stops.
 */
import { IMPROVE_LIMITS, SIGNS_OF_WORK } from '@nexgile/agent-spec/improve'
import type { Db, OrgTx } from '@nexgile/db'
import { STUDIO_SEVERITIES, type StudioSeverity, type StudioWatchProblem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { dueWhereOn } from '../../jobs/whose-turn.ts'
import { knownTo } from './findings.ts'
import { findFinding, NAME_LABEL, putProposed } from './findings-store.ts'
import { open } from './sealed.ts'
import { type ImproveEnv, namedPackage, orderChange, orderLook, placeOf } from './service.ts'
import { isUnderWay, takeTurns } from './store.ts'
import * as db from './watches-store.ts'

export const LOOK_AROUND_JOB = 'studio.improve.look_around'
const EVERY_SECONDS = 60
const MINUTE_MS = 60_000
/** In one minute. The others are due in the next one. */
const IN_A_ROUND = 200
/** So many orders of this kind a Runtime has at a time, so that those of people have room. */
const AT_ONCE = 5
/** Work that is looked at goes back so far. What was read before costs nothing again. */
const DAYS = 30
const WAYS = 3
/** A change that did not begin, because no Runtime took it, is tried so many times. */
const TRIES = 3
/** A Runtime that is away is asked again soon. When the money is used up or a setting is missing, there is time. */
const SOON_MS = 15 * MINUTE_MS
const LATER_MS = 60 * MINUTE_MS

const STUDIO: StudioActor = { userId: null, audit: { type: 'system', id: 'studio-watch' }, meta: { requestId: null, ip: null, userAgent: null } }

const PROBLEMS: Record<string, StudioWatchProblem> = {
  no_package: 'no_package', not_allowed: 'not_allowed', order_not_taken: 'not_allowed', area_unknown: 'not_allowed', area_not_for_tests: 'not_allowed', runtime_not_connected: 'not_connected', runtime_silent: 'silent',
  runtime_too_old: 'too_old', too_many_orders: 'too_many',
}
const problemOf = (err: unknown): StudioWatchProblem | null => {
  if (!(err instanceof ApiError)) return null
  return PROBLEMS[(err.details as { reason?: string } | undefined)?.reason ?? ''] ?? 'failed'
}
const IS_SOON: ReadonlySet<StudioWatchProblem> = new Set(['silent', 'too_many', 'not_connected'])

/** The most that one order may cost: a part of the month, so that one alone does not use it up. Null: there is not a cent left. */
function mostOf({ monthUsd, leftUsd, shared }: Pick<db.WatchRow, 'monthUsd' | 'leftUsd' | 'shared'>, part: number): string | null {
  // out of a limit that many share, one agent gets at most twice what each of them would get of it
  const month = shared ? Math.min(Number(shared.monthUsd), (2 * Number(shared.monthUsd)) / Math.max(shared.agents, 1)) : Number(monthUsd)
  const cents = Math.floor(Math.min(Number(leftUsd), Math.max(month * part, 0.5), 500) * 100 + 1e-6)
  return cents < 1 ? null : (cents / 100).toFixed(2)
}
const OF_A_LOOK = 1 / 4
const OF_A_CHANGE = 1 / 2

export interface Round {
  looks: number
  changes: number
}

/** What one agent needs now: its orders that are over are counted, then a change for its worst finding, then a look. */
async function lookAfter(env: ImproveEnv, tx: OrgTx, id: string): Promise<Round> {
  const done = { looks: 0, changes: 0 }
  const now = new Date(env.now())
  const held = await db.holdWatch(tx, id, now)
  if (!held) return done
  const later = (ms: number) => new Date(now.getTime() + ms)
  for (const { kind, state, failed, ended, groupId } of await db.countOver(tx, id)) {
    const isAway = state === 'failed' && (failed === 'not_taken' || failed === 'lost' || failed === 'key_taken_back')
    if (kind === 'change') {
      if (isAway && groupId) await proposeAgain(tx, held, groupId)
    } else if (state === 'failed') await db.putProblem(tx, id, isAway ? 'not_taken' : 'failed', { tryAt: later(LATER_MS), isDue: true })
    else if (ended === 'no_model') await db.putProblem(tx, id, 'no_model', { tryAt: later(LATER_MS), isDue: true })
  }
  if (!held.isOn) return done
  const watch = (await db.readWatch(tx, id, now))!
  try {
    if (await propose(env, tx, watch)) done.changes++
    if (held.isDue && (await look(env, tx, (await db.readWatch(tx, id, now))!, now))) done.looks++
  } catch (err) {
    const problem = problemOf(err)
    if (!problem) throw err
    await db.putProblem(tx, id, problem, { tryAt: later(IS_SOON.has(problem) ? SOON_MS : LATER_MS) })
  }
  return done
}

async function proposeAgain(tx: OrgTx, { projectId, runtimeId, area }: db.WatchRow, groupId: string): Promise<void> {
  await takeTurns(tx, projectId)
  const [finding] = await tx.named('studio.watches.change_of')<{ id: string }>`
    select id from studio_findings where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and group_id = ${groupId} and joined_into is null`
  if (finding) await putProposed(tx, finding.id, null)
}

async function look(env: ImproveEnv, tx: OrgTx, watch: db.WatchRow, now: Date): Promise<boolean> {
  const { id, projectId, runtimeId, area, agent } = watch
  // one that takes longer than the rhythm: this time is left out, and the next one takes what is new since
  if (watch.isLooking) {
    await db.leaveOut(tx, watch, now)
    return false
  }
  await takeTurns(tx, projectId)
  // somebody looks, or another agent of the project is looked at: it is due in the next minute too
  if ((await isUnderWay(tx, projectId, null)) || (await db.openByItself(tx, runtimeId)) >= AT_ONCE) return false
  const usd = mostOf(watch, OF_A_LOOK)
  if (usd === null) {
    await db.putProblem(tx, id, 'money', { tryAt: new Date(now.getTime() + LATER_MS) })
    return false
  }
  const project = await openProject(tx, projectId)
  const name = await namedPackage(tx, projectId)
  const { testArea } = await placeOf(env, tx, name, runtimeId, area)
  const known = await knownTo(env, tx, { projectId, runtimeId, area }, IMPROVE_LIMITS.known)
  await orderLook(env, tx, STUDIO, { projectId, runtimeId, area, testArea, version: project.version, watchId: id, groups: { package: name, days: DAYS, usd, tests: [], signs: [...SIGNS_OF_WORK], agent, known } })
  await db.putLooked(tx, watch, now)
  return true
}

/** One change at a time for an agent. */
async function propose(env: ImproveEnv, tx: OrgTx, watch: db.WatchRow): Promise<boolean> {
  const { id, projectId, runtimeId, area, proposeFrom } = watch
  if (proposeFrom === null || (await db.hasOpenChange(tx, id))) return false
  const from: StudioSeverity[] = STUDIO_SEVERITIES.slice(0, STUDIO_SEVERITIES.indexOf(proposeFrom) + 1)
  // before a finding, as the answer of a look does it: the look that comes after this takes its turn too
  await takeTurns(tx, projectId)
  const wanted = await db.wantsChange(tx, watch, from, TRIES)
  if (!wanted || (await db.openByItself(tx, runtimeId)) >= AT_ONCE) return false
  const usd = mostOf(watch, OF_A_CHANGE)
  // the sentence about the money comes with the next look: nothing is due now
  if (usd === null) return false
  const project = await openProject(tx, projectId)
  const name = await namedPackage(tx, projectId)
  const { testArea } = await placeOf(env, tx, name, runtimeId, area)
  const finding = (await findFinding(tx, projectId, wanted.id))!
  await orderChange(env, tx, STUDIO, {
    projectId, runtimeId, area, testArea, version: project.version, watchId: id, package: name, ways: WAYS, usd, own: null,
    group: { id: finding.groupId, name: await open<string>(env, tx, NAME_LABEL, finding.id, finding.name), cause: finding.cause, cases: finding.cases },
  })
  await putProposed(tx, finding.id, new Date(env.now()))
  return true
}

export interface LookAroundDeps {
  env: ImproveEnv
  /** `studio.enabled` and `studio.gaps.qua` for the organisation. */
  enabled: (orgId: string) => boolean
  logger: Pick<Logger, 'warn'>
  signal?: AbortSignal
}
export async function lookAround(all: Db, { env, enabled, logger, signal }: LookAroundDeps): Promise<Round & { failed: number }> {
  const due = await dueWhereOn(IN_A_ROUND, enabled, (without, limit) => all.system('studio.improve', (tx) => db.dueWatches(tx, new Date(env.now()), limit, without), { name: 'studio.improve.due' }))
  const sum = { looks: 0, changes: 0, failed: 0 }
  for (const { orgId, id } of due) {
    if (signal?.aborted) break
    try {
      const { looks, changes } = await all.withOrg(orgId, (tx) => lookAfter(env, tx, id), { name: 'studio.improve.look_after' })
      sum.looks += looks
      sum.changes += changes
    } catch (err) {
      // one agent never keeps the others from their look
      sum.failed++
      logger.warn('What was set for the looks at an agent failed', { event: 'studio.improve.look_failed', org_id: orgId, watch_id: id, err })
      await all.withOrg(orgId, (tx) => db.putProblem(tx, id, 'failed', { tryAt: new Date(env.now() + LATER_MS) }), { name: 'studio.improve.look_failed' })
    }
  }
  return sum
}

export function registerLookAround(registry: JobRegistry, envOf: () => Omit<LookAroundDeps, 'signal'>): void {
  if (registry.has(LOOK_AROUND_JOB)) return
  registry.register(LOOK_AROUND_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const deps = envOf()
      const { looks, changes, failed } = await lookAround(ctx.db, { ...deps, env: { ...deps.env, now: () => ctx.now().getTime() }, signal: ctx.signal })
      if (looks + changes + failed > 0) ctx.log.info('Studio has looked at the work of agents by itself', { event: LOOK_AROUND_JOB, looks, changes, failed })
    },
  })
}
