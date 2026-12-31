/** Where the tests of a draft can run, and how the last run of them is (STU-8, #1470). What starts and ends one is in `test-runs.ts`. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_RELEASE_LIMITS as L, STUDIO_RUNTIME_LIMITS, type StudioTestPlace, type StudioTestRun } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'
import { readOrder, type OrderFailure } from '../runtimes/orders.ts'
import { placesOfRelease } from '../ways/store.ts'
import type { ReleaseEnv } from './env.ts'

type Env = Pick<ReleaseEnv, 'now' | 'decryptForOrg'>

/** The areas for tests of connected Runtimes whose settings take `tests`. */
export async function placesOf({ now }: Pick<Env, 'now'>, tx: OrgTx): Promise<StudioTestPlace[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  return await tx.named('studio.test_runs.places')<StudioTestPlace>`
    select r.id as "runtimeId", r.name, a.value->>'id' as area, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere"
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.said->'takes' ? 'tests' and (a.value->>'isTest')::boolean
    order by lower(r.name), r.id, area limit ${L.testPlaces}`
}

/** The areas of connected Runtimes that a release of this branch would go to: those of its step (../ways/), or all with real work. */
export async function workPlacesOf({ now }: Pick<Env, 'now'>, tx: OrgTx, projectId: string): Promise<StudioTestPlace[]> {
  const own = (await placesOfRelease(tx, projectId, { forTests: false }))?.map(({ runtimeId, area }) => `${runtimeId} ${area}`) ?? null
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  return await tx.named('studio.releases.places')<StudioTestPlace>`
    select r.id as "runtimeId", r.name, a.value->>'id' as area, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere"
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and case when ${own === null} then not (a.value->>'isTest')::boolean else (${{ own }}::jsonb)->'own' ? (r.id::text || ' ' || (a.value->>'id')) end
    order by lower(r.name), r.id, area limit ${L.testPlaces}`
}

/** Why there is no report, when no answer came. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the tests within 15 minutes. Look whether its program runs and reaches Studio, and start them again.',
  lost: 'The program of the Runtime stopped while the tests ran, again and again, and none came back with a report. Its log says more.',
  key_taken_back: 'The Runtime was disconnected before the tests were over.',
}

export async function runOf(env: Env, tx: OrgTx, projectId: string, id: string): Promise<StudioTestRun | null> {
  const found = await readOrder(env.decryptForOrg, tx, id)
  if (!found || found.order.projectId !== projectId || found.order.kind !== 'tests') return null
  const { order, answer } = found
  const [names] = await tx.named('studio.test_runs.names')<{ runtime: string; person: string | null; token: string | null }>`
    select r.name as runtime, u.display_name as person, api_token_name(r.org_id, ${order.tokenId}) as token from studio_runtimes r left join users u on u.id = ${order.createdBy} where r.org_id = ${tx.orgId} and r.id = ${order.runtimeId}`
  return {
    id, version: order.version, runtime: { id: order.runtimeId, name: names!.runtime }, area: order.area,
    startedBy: person(order.createdBy, names!.person, names!.token), ...(order.byRuntime && { byRuntime: true as const }), startedAt: order.createdAt.toISOString(),
    state: order.state === 'taken' ? 'running' : order.state,
    takenAt: order.takenAt?.toISOString() ?? null, endedAt: order.endedAt?.toISOString() ?? null,
    message: order.state !== 'failed' ? null : answer && 'failed' in answer ? answer.message : (WHY[order.failed!] ?? 'The Runtime could not run the tests.'),
  }
}

/** The id of the report that this run brought: the stored answer of the Runtime names it (`reportKeeper`). */
export async function reportIdOf(env: Env, tx: OrgTx, projectId: string, id: string): Promise<string | null> {
  const found = await readOrder(env.decryptForOrg, tx, id)
  if (!found || found.order.projectId !== projectId || found.order.kind !== 'tests' || !found.answer || !('result' in found.answer)) return null
  const { report } = found.answer.result as { report?: unknown }
  return typeof report === 'string' ? report : null
}

/** The run that somebody started last, of whatever version, of those that the reader sees. A try with another model (../pick-model) is none: it says nothing about a release. */
export async function lastRun(env: Env, tx: OrgTx, projectId: string): Promise<StudioTestRun | null> {
  const [last] = await tx.named('studio.test_runs.last')<{ id: string }>`
    select id from studio_runtime_orders o where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'tests' and exists (select 1 from studio_runtimes r where r.org_id = o.org_id and r.id = o.runtime_id)
      and not exists (select 1 from studio_model_tries t where t.org_id = o.org_id and t.id = o.id) order by created_at desc, id desc limit 1`
  return last ? runOf(env, tx, projectId, last.id) : null
}
