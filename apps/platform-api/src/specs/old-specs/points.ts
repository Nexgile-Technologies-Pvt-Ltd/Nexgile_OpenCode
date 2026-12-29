/**
 * RUL-9 step 3: each difference becomes an open point (RUL-4), proposed for a person to decide.
 *
 * - A rule of a feature document: a point of the kind `behaviour` about the rule, with what the old specs say as its sides.
 *   Any other passage: a `contradiction` between it and the old specs.
 * - Near-copies that say the same are sides of one point, and so is every other old spec that says otherwise at the same
 *   place later, while the point waits and has room (`addSide`). A point that a person decided is not asked again: the
 *   difference names it.
 * - Everybody of the project reads a point. So a file that not all of them may read, or whose confidentiality label asks first (TRC-9),
 *   makes none by itself: the difference stays with those who may read the file, and one of them can add the point.
 * - What a person decided already, with the same words on both sides, makes no point (OLD-4). Neither does another difference about a
 *   sentence that a person called out of date at some point: it stays in the list of the comparison.
 * - When as many proposed points wait as may, the others are made once there is room (work.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, RESTRICTED_SOURCES_REASON, type OpenPointSideBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { findLiveProject } from '../authz.ts'
import { ruleDecisionsOn } from '../open-points/behaviour.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import { RESTRICTED_FLAG } from '../restricted/switch.ts'
import { addSide, createPoint, OpenPointExists, SidesRefused, type NewSide, type OpenPointsEnv } from '../open-points/service.ts'
import { decisionsOf } from './differences.ts'
import { standOf } from './known.ts'
import { nextWithoutPoint, pointOfPassage, readPlan, setPoint, type FindingRow, type PlanRow } from './store.ts'

type Difference = FindingRow & { fileId: string }
type Point = { id: string; number: number }

const oldSide = (f: Difference): OpenPointSideBody => ({ target: { kind: 'knowledge', fileId: f.fileId, quote: f.quote, ...(f.headingPath.length > 0 ? { section: f.headingPath.at(-1)! } : {}) } })

/** Refusals that are about one difference: it stays without a point, and the others go on. */
const OWN: ReadonlySet<string> = new Set(['source_refused', 'limit_reached', 'personal_data_refused', 'validation_failed', 'not_found', 'conflict', 'forbidden'])

class Refused extends Error {
  constructor(
    readonly code: string,
    readonly ids: string[],
  ) {
    super(`a difference has no open point: ${code}`)
  }
}

export interface PointsEnv {
  points: OpenPointsEnv
  db: OpenPointsEnv['db']
  switchOn(key: typeof RESTRICTED_FLAG, who: { orgId: string; userId: string }): boolean
}

/** Makes the open points of all differences that have none. `full`: as many proposed points wait as may. */
export async function raisePoints(env: PointsEnv, orgId: string, planId: string, userId: string): Promise<'done' | 'full'> {
  const run = { userId, name: 'specs.old_specs.points' }
  for (;;) {
    try {
      if (!(await env.db.withOrg(orgId, (tx) => raiseNext(env, tx, planId, userId), run))) return 'done'
    } catch (err) {
      if (!(err instanceof Refused)) throw err
      if (err.code === 'open_points_proposed') return 'full'
      await env.db.withOrg(
        orgId,
        async (tx) => {
          await readPlan(tx, planId, { lock: true })
          await setPoint(tx, err.ids, { pointId: null, pointState: 'refused', pointError: err.code })
        },
        run,
      )
    }
  }
}

/** The next difference, with those of near-copies that say the same; false when none is left. */
async function raiseNext(env: PointsEnv, tx: OrgTx, planId: string, userId: string): Promise<boolean> {
  const plan = await readPlan(tx, planId, { lock: true })
  const same = plan ? await nextWithoutPoint(tx, planId) : []
  const waiting = same.filter((f) => f.pointState === 'waiting')
  if (!plan || waiting.length === 0) return false
  if (await isSaid(tx, plan, waiting[0]!)) {
    await setPoint(tx, waiting.map((f) => f.id), { pointId: null, pointState: 'refused', pointError: 'decided' })
    return true
  }
  if (env.switchOn(RESTRICTED_FLAG, { orgId: tx.orgId, userId })) {
    const restricted = new Set((await restrictedAmong(tx, plan.projectId, await peopleOf(tx, plan.projectId), waiting.map((f) => f.fileId))).map((f) => f.id))
    const closed = waiting.filter((f) => restricted.has(f.fileId))
    if (closed.length > 0) {
      await setPoint(tx, closed.map((f) => f.id), { pointId: null, pointState: 'refused', pointError: RESTRICTED_SOURCES_REASON })
      return true
    }
  }
  try {
    const point = await pointFor(env.points, tx, plan, userId, same)
    await setPoint(tx, waiting.map((f) => f.id), { pointId: point.id, pointState: 'made', pointError: null })
    return true
  } catch (err) {
    // some of these come after something was written: that is rolled back, and the reason is kept in a transaction of its own
    if (err instanceof ApiError && OWN.has(err.code)) throw new Refused(reasonOf(err), waiting.map((f) => f.id))
    throw err
  }
}

/** OLD-4: a person decided it, or asked an expert, in an earlier comparison or before there was room for its point: nobody has to be asked again. */
async function isSaid(tx: OrgTx, plan: PlanRow, f: Difference): Promise<boolean> {
  const sides = { oldKeys: f.oldKeys, nowSide: 'said' as const, nowKeys: f.nowKeys }
  return sides.oldKeys.length > 0 && sides.nowKeys.length > 0 && standOf(sides, null, await decisionsOf(tx, plan.projectId)).state !== 'open'
}

function reasonOf(err: ApiError): string {
  if (err instanceof SidesRefused) return err.refused[0]!.problem
  const details = err.details as { limit?: unknown } | undefined
  return err.code === 'limit_reached' && typeof details?.limit === 'string' ? details.limit : err.code
}

async function pointFor(env: OpenPointsEnv, tx: OrgTx, plan: PlanRow, userId: string, same: readonly Difference[]): Promise<Point> {
  const [first] = same as [Difference, ...Difference[]]
  if (first.documentId === null || first.documentQuote === null) throw new ApiError('not_found')
  const waiting = same.filter((f) => f.pointState === 'waiting')
  const made = same.find((f) => f.pointId !== null)
  const known = made ? await numberOf(tx, made.pointId!) : first.ruleId === null ? await pointOfPassage(tx, plan.projectId, first.documentId, first.documentQuote) : null
  const point = known ?? (await createdOrThere(env, tx, plan, userId, first, waiting))
  const [reader, actor] = [{ userId }, { userId, source: 'agent' as const }]
  for (const f of waiting) {
    try {
      await addSide(tx, env, reader, actor, plan.projectId, point.number, oldSide(f))
    } catch (err) {
      // the file changed since: the difference is known, its words are no source any more
      if (!(err instanceof SidesRefused)) throw err
    }
  }
  return point
}

async function numberOf(tx: OrgTx, pointId: string): Promise<Point | null> {
  const [row] = await tx.named('specs.old_specs.point')<Point>`select id, number from open_points where org_id = ${tx.orgId} and id = ${pointId}`
  return row ?? null
}

async function createdOrThere(env: OpenPointsEnv, tx: OrgTx, plan: PlanRow, userId: string, first: Difference, waiting: readonly Difference[]): Promise<Point> {
  const project = await findLiveProject(tx, plan.projectId)
  if (!project) throw new ApiError('not_found')
  const aboutRule = first.ruleId !== null && ruleDecisionsOn(env, tx.orgId, userId)
  const today: NewSide[] = aboutRule ? [] : [{ target: { kind: 'document', documentId: first.documentId!, quote: first.documentQuote! } }]
  let old = waiting.slice(0, aboutRule ? OPEN_POINT_LIMITS.ruleSidesMax : OPEN_POINT_LIMITS.sidesMax - 1).map(oldSide)
  for (;;) {
    try {
      const { id, number } = await createPoint(tx, env, { userId }, { userId, source: 'agent' }, project, {
        body: { kind: aboutRule ? 'behaviour' : 'contradiction', title: first.title ?? first.quote.slice(0, OPEN_POINT_LIMITS.titleChars), ...(aboutRule ? { ruleId: first.ruleId! } : {}), sides: [...today, ...old] },
        links: aboutRule ? [] : [{ documentId: first.documentId! }],
        state: 'proposed',
        oncePerSentence: 'outdated',
        ...(first.agentJobId ? { sourceRef: { agentRunId: first.agentJobId } } : {}),
      })
      return { id, number }
    } catch (err) {
      // somebody said already, at another point, that this sentence of the old file is out of date: the difference stays in the list
      if (err instanceof OpenPointExists && err.about === 'sentence') throw new Refused('sentence_decided', waiting.map((f) => f.id))
      if (err instanceof OpenPointExists) {
        const [row] = await tx.named('specs.old_specs.point_there')<Point>`select id, number from open_points where org_id = ${tx.orgId} and project_id = ${project.id} and number = ${err.point.number}`
        return row!
      }
      if (!(err instanceof SidesRefused)) throw err
      // both come before anything is written: one copy that changed since does not keep the others from being a point
      const gone = new Set(err.refused.map((r) => r.index - today.length))
      const left = old.filter((_, i) => !gone.has(i))
      if (gone.has(-1) || left.length === 0) throw err
      old = left
    }
  }
}
