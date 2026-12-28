/** Where a judge can be measured, and how the last measurement of it is (QUA-1). `measure.ts` starts and ends one. */
import { STUDIO_LINK_TAKEN_AS } from '@nexgile/agent-spec/studio-link'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_RELEASE_LIMITS, STUDIO_RUNTIME_LIMITS, type StudioJudgeMeasurement, type StudioJudgePlace } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { person } from '../projects/store.ts'
import { LINK_OF, readOrder, type OrderFailure } from '../runtimes/orders.ts'
import * as db from './store.ts'

/** The areas for tests of connected Runtimes whose settings take orders. `classify`: for the marked cases of a step (FLW-6). */
export async function placesOf({ now }: { now(): number }, tx: OrgTx, kind: 'judge' | 'classify' = 'judge'): Promise<StudioJudgePlace[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  return await tx.named('studio.judges.places')<StudioJudgePlace>`
    select r.id as "runtimeId", r.name, a.value->>'id' as area, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere", r.link < ${LINK_OF[kind]} as "isTooOld",
      case when jsonb_typeof(a.value->'models') = 'array' then (select coalesce(jsonb_agg(m->>'role' order by m->>'role'), '[]') from jsonb_array_elements(a.value->'models') m) end as roles
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and r.said->'takes' ?| ${textArray([...STUDIO_LINK_TAKEN_AS[kind]])}::text[] and (a.value->>'isTest')::boolean
    order by lower(r.name), r.id, area limit ${STUDIO_RELEASE_LIMITS.testPlaces}`
}

/** Why there is no result, when no answer came. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the answers within 15 minutes. Look whether its program runs and reaches Studio, and measure again.',
  lost: 'The program of the Runtime stopped while the judge looked at the answers, again and again. Its log says more.',
  key_taken_back: 'The Runtime was disconnected before the judge had looked at all answers.',
}

const STEADY = 0.9
/** Whether one result came at least nine of ten times. No result at all is no result that anybody can count on. */
const isSteady = (results: ReadonlyArray<number | null>): boolean => [...Map.groupBy(results, (one) => one)].some(([result, some]) => result !== null && some.length / results.length >= STEADY)

export async function measurementJson(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, m: db.MeasurementRow): Promise<StudioJudgeMeasurement> {
  const state = m.state ?? (m.order === 'waiting' ? 'waiting' : m.order === 'taken' ? 'running' : m.order === 'stopped' ? 'stopped' : 'failed')
  // the order ended without a word of the Runtime, or is gone: then its row says it
  const answer = m.state === null && state === 'failed' ? (await forNobody(tx, () => readOrder(env.decryptForOrg, tx, m.id)))?.answer : null
  const all = Object.values(m.results ?? {})
  return {
    id: m.id, version: m.version, projectId: m.projectId, runtime: m.runtime, area: m.area, model: m.model, startedBy: person(m.createdBy, m.createdByName), startedAt: m.createdAt.toISOString(),
    state, endedAt: (m.endedAt ?? (state === 'waiting' || state === 'running' ? null : (m.orderEndedAt ?? m.createdAt)))?.toISOString() ?? null,
    message: state !== 'failed' ? null : (m.message ?? (answer && 'failed' in answer ? answer.message : (WHY[(m.orderFailed ?? 'lost') as OrderFailure] ?? 'The Runtime could not ask the judge.'))),
    answers: m.answers, times: m.times, compared: m.compared, agreed: m.agreed, none: all.filter((results) => results.every((one) => one === null)).length,
    steady: m.times > 1 && m.results ? all.filter(isSteady).length : null, costUsd: m.costUsd,
  }
}

/** The one that somebody started last for this version of the judge. */
export async function lastOf(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, of: db.Of, version: number): Promise<StudioJudgeMeasurement | null> {
  const last = await db.lastMeasurement(tx, of, version)
  return last && measurementJson(env, tx, last)
}
