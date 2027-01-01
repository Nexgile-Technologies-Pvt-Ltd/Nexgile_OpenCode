/** PRV-2 (#2477): who may have the questions with known answers asked, and how that is ordered (work.ts does it). */
import type { OrgTx } from '@nexgile/db'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import type { QualityEnv } from './env.ts'

export const MEASURE_JOB = 'company_map.measure'

export const enqueue = (env: Pick<QualityEnv, 'queue'>, tx: OrgTx, measureId: string, at: Date, to = at) =>
  env.queue.enqueue({ kind: MEASURE_JOB, orgId: tx.orgId, payload: { measureId }, runAt: to, dedupeKey: `${MEASURE_JOB}:${measureId}:${to.getTime()}` }, tx)

/** Whether somebody may measure: they write in the map and may ask its sources. */
export const mayMeasure = (standing: Standing | null): standing is Standing => standing !== null && memberAllows(standing, 'company_map.write') && memberAllows(standing, 'data.ask')
