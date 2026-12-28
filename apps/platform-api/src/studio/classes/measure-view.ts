/** How a measurement of the marked cases of a step is (FLW-6). `measure.ts` starts and ends one. */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioClassMeasurement } from '@nexgile/platform-client'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { person } from '../projects/store.ts'
import { readOrder, type OrderFailure } from '../runtimes/orders.ts'
import type * as db from './store.ts'

/** Why there is no result, when no answer came. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the cases within 15 minutes. Look whether its program runs and reaches Studio, and measure again.',
  lost: 'The program of the Runtime stopped while the model looked at the cases, again and again. Its log says more.',
  key_taken_back: 'The Runtime was disconnected before the model had looked at all cases.',
}

export async function measurementJson(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, m: db.MeasurementRow): Promise<StudioClassMeasurement> {
  const state = m.state ?? (m.order === 'waiting' ? 'waiting' : m.order === 'taken' ? 'running' : m.order === 'stopped' ? 'stopped' : 'failed')
  // the order ended without a word of the Runtime, or is gone: then its row says it
  const answer = m.state === null && state === 'failed' ? (await forNobody(tx, () => readOrder(env.decryptForOrg, tx, m.id)))?.answer : null
  return {
    id: m.id, of: m.of, runtime: m.runtime, area: m.area, model: m.model, startedBy: person(m.createdBy, m.createdByName), startedAt: m.createdAt.toISOString(),
    state, endedAt: (m.endedAt ?? (state === 'waiting' || state === 'running' ? null : (m.orderEndedAt ?? m.createdAt)))?.toISOString() ?? null,
    message: state !== 'failed' ? null : (m.message ?? (answer && 'failed' in answer ? answer.message : (WHY[(m.orderFailed ?? 'lost') as OrderFailure] ?? 'The Runtime could not ask the model.'))),
    cases: m.cases, none: Object.values(m.results ?? {}).filter((one) => one === null).length, costUsd: m.costUsd,
  }
}
