/**
 * A run's steps as the API answers them (CWK-2). A step that was at work when its run ended is never shown at work: `finishRun`
 * closes it for a run that was stopped or failed, and here it is so for a run that finished and whose workspace never said how the
 * step ended (`REPORT_GRACE_MS` after its end, since that report comes a moment after the thread's).
 */
import type { CloudRunStep } from '@nexgile/platform-client'
import type { RunRow, StepRow } from './store.ts'

/** How long a finished run's last report of steps, with the pull request it looks up, may still be on its way. */
export const REPORT_GRACE_MS = 90_000

const iso = (at: string | null): string | null => (at ? new Date(at).toISOString() : null)

/** The seconds a step was at work until `endMs`. */
export function secondsUntil(step: Pick<StepRow, 'seconds' | 'activeSince'>, endMs: number): number {
  return step.seconds + (step.activeSince ? Math.max(0, Math.round((endMs - Date.parse(step.activeSince)) / 1000)) : 0)
}

function shown(r: Pick<RunRow, 'status' | 'finishedAt' | 'round'>, s: StepRow, view: { seesCosts: boolean; now: number }): CloudRunStep {
  const over = s.state === 'running' && (s.round < r.round || (r.finishedAt !== null && (r.status !== 'finished' || view.now - r.finishedAt.getTime() >= REPORT_GRACE_MS)))
  const end = over ? (r.finishedAt?.getTime() ?? view.now) : 0
  return {
    round: s.round,
    step: s.step,
    state: over ? 'stopped' : s.state,
    reason: over ? null : s.reason,
    startedAt: iso(s.startedAt),
    endedAt: over ? new Date(end).toISOString() : iso(s.endedAt),
    activeSince: over ? null : iso(s.activeSince),
    seconds: over ? secondsUntil(s, end) : s.seconds,
    summary: s.summary,
    numbers: s.numbers,
    costUsd: view.seesCosts ? s.costUsd : null,
    models: s.models.map((m) => ({ ...m, costUsd: view.seesCosts ? m.costUsd : null })),
  }
}

export const shownSteps = (r: Pick<RunRow, 'status' | 'finishedAt' | 'round' | 'steps'>, view: { seesCosts: boolean; now: number }): CloudRunStep[] => r.steps.map((s) => shown(r, s, view))
