/**
 * WHL-5: the report at the end of a long run, as the page reads it (`RunReport.tsx`; service: `apps/platform-api/src/specs/recovery/report.ts`).
 */
import type { RecoveryReportRefusal } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { recoveryProblem, type RecoveryProblem } from './model'

// ---- what the API refuses ----

const REFUSAL_KEYS = {
  report_not_ready: 'specs.recovery.report.refused.notReady',
  report_line_gone: 'specs.recovery.report.refused.gone',
  report_line_elsewhere: 'specs.recovery.report.refused.elsewhere',
  report_line_closed: 'specs.recovery.report.refused.closed',
  report_weighed: 'specs.recovery.report.refused.weighed',
  report_nothing_to_change: 'specs.recovery.report.refused.nothingToChange',
  report_changing: 'specs.recovery.report.refused.changing',
} as const satisfies Record<RecoveryReportRefusal, string>

/** Refusals of the report that the page shows. Each but two means that the report is another one by now. */
export function reportProblem(error: unknown): RecoveryProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) return { key: REFUSAL_KEYS[reason as RecoveryReportRefusal], ...(reason === 'report_line_closed' || reason === 'report_changing' ? {} : { stale: true }) }
  const problem = recoveryProblem(error)
  return problem.key === 'specs.recovery.errors.changed' ? { ...problem, key: 'specs.recovery.report.refused.changed' } : problem
}
