/**
 * What the Workflows view offers for a run (renderer-local: @nexgile/shared/tasks is Node-only).
 * Statuses come from the run log (see packages/shared/src/tasks/run-summary.ts); `active` says
 * whether the Conductor holds the run live.
 */

interface RunControlState {
  status: string
  active: boolean
}

/** Pause stops new steps from starting; only a live, running run can be paused. */
export function canPause(run: RunControlState): boolean {
  return run.active && run.status === 'running'
}

/** Resume continues a paused run, or rebuilds an interrupted one (the app restarted mid-run). */
export function canResume(run: RunControlState): boolean {
  return (run.active && run.status === 'paused') || run.status === 'interrupted'
}

/** Stop ends a live run that has not finished. */
export function canStop(run: RunControlState): boolean {
  return run.active && (run.status === 'running' || run.status === 'paused' || run.status === 'verifying')
}

/** A run that ended for good: a step that is still pending was never run, and nothing will run it. */
export function hasEnded(run: Pick<RunControlState, 'status'>): boolean {
  return run.status === 'completed' || run.status === 'failed' || run.status === 'stopped'
}

/** Why a step ended as it did, for a person; not the bare "rejected" that the decision's own line says already. */
export function stepReason(step: { reason?: string; approval?: string }): string | undefined {
  return step.reason === step.approval ? undefined : step.reason
}

/** i18n keys of the run statuses (literal keys keep the i18n coverage check effective). */
export const RUN_STATUS_LABEL_KEYS: Record<string, string> = {
  running: 'workflows.status.running',
  paused: 'workflows.status.paused',
  verifying: 'workflows.status.verifying',
  completed: 'workflows.status.completed',
  failed: 'workflows.status.failed',
  stopped: 'workflows.status.stopped',
  interrupted: 'workflows.status.interrupted',
}

/** Params as `key=value` pairs for a run row. */
export function formatParams(params: Record<string, unknown>): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ')
}

/** A step's answer that is data (an object or a list as JSON), not text for a person to read. */
export function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
