/**
 * What a drift check run says on GitHub when it compared nothing (SAG-06 steps 3, 5, 6 and 12): a cancelled check, a
 * skipped one, and the `neutral` ones that could not run. The text is English (GitHub shows it outside the app) and
 * holds no pull request text, path or evidence: only the reason, its code and the link to the project in Nexgile.
 * The verdict's own summary is `summary.ts`, an urgent fix's is `urgent.ts`.
 */

export interface CheckOutput {
  title: string
  summary: string
}

/** The reasons a check names when it did not compare anything, and their words. */
export const REASON_TITLES: Readonly<Record<string, string>> = {
  hourly_limit: 'Hourly limit for drift checks reached',
  turned_off: 'Drift checks are turned off for now',
  responsible_missing: 'Set who drift checks are attributed to in the project settings',
  feature_disabled: 'The drift check could not run',
  cost_limit: "Daily cost limit for the organisation's agent jobs reached",
  jobs_limit: "Daily limit of the organisation's agent jobs reached",
}

const COULD_NOT_RUN = 'The drift check could not run'

/** QAL-1: why no agent compared anything, for those who read it at the Git host; every other code is named as it is. */
const COULD_NOT_RUN_WORDS: Readonly<Record<string, string>> = {
  feature_disabled: 'The agent is turned off for this organisation.',
  agent_not_ready: 'The agent has no AI connection to work with. An Owner or Admin of the organisation can set one up in Nexgile under Settings, AI; then use Re-run.',
  forbidden: "The person drift checks are attributed to may not start the agent in the project. A project Admin or Owner saves the project's drift settings to become that person; then use Re-run.",
  timeout: 'The agent took too long and was stopped. Use Re-run on this check.',
  runner_unavailable: 'No machine was free for the agent. Use Re-run on this check.',
  checkout_failed: "The agent could not get the code that is to be merged. Check the repository's connection to its Git host in Nexgile, then use Re-run.",
  no_verdict: 'The agent answered without a result. Use Re-run on this check.',
}

/**
 * What a completed check did, for `drift_checks_total{outcome}` and the "could not run" alert
 * (`infra/observability/alerts/specs-drift.yaml`): `verdict` (an agent compared), `could_not_run` (the job failed or
 * agent drafting is off), `limited` (the hourly, cost or jobs limit), `off` (the kill switch, or nobody to attribute
 * it to), `urgent` (IMP-5: an urgent fix, whose spec is owed), `cancelled` (a newer commit).
 */
export type DriftOutcome = 'verdict' | 'could_not_run' | 'limited' | 'off' | 'urgent' | 'cancelled'

export function outcomeOf(reason: string | null, cancelled: boolean): DriftOutcome {
  if (cancelled) return 'cancelled'
  if (reason === null) return 'verdict'
  if (reason === 'hourly_limit' || reason === 'cost_limit' || reason === 'jobs_limit') return 'limited'
  if (reason === 'turned_off' || reason === 'responsible_missing') return 'off'
  if (reason === 'urgent_fix' || reason === 'urgent_blocked') return 'urgent'
  return 'could_not_run'
}

/** `could_not_run:<code>` → `<code>`; other reasons are their own code. */
export const reasonCode = (reason: string): string => (reason.startsWith('could_not_run:') ? reason.slice('could_not_run:'.length) : reason)

/** The output of a check that compared nothing, by its reason, with the link to the project in Nexgile. */
export function reasonOutput(reason: string, detailsUrl: string, limit?: number): CheckOutput {
  const code = reasonCode(reason)
  const title = REASON_TITLES[reason] ?? COULD_NOT_RUN
  const lines: string[] = []
  switch (reason) {
    case 'hourly_limit':
      lines.push(`This repository started ${limit ?? 'the most'} drift checks in the last hour, so this one was skipped and no agent read the pull request.`, 'Push again later, or use Re-run on this check, to check it.')
      break
    case 'turned_off':
      lines.push('Drift checks are paused for this organisation. Nothing was compared.')
      break
    case 'cost_limit':
    case 'jobs_limit':
      lines.push(`The organisation's agent jobs reached a daily limit (\`${code}\`), so this check was skipped and no agent read the pull request.`, 'Use Re-run on this check once the limit resets.')
      break
    case 'responsible_missing':
      lines.push(
        "The person drift checks are attributed to can no longer suggest in the project. A project Admin or Owner saves the project's drift settings to become that person; then use Re-run.",
      )
      break
    default:
      lines.push(...(Object.hasOwn(COULD_NOT_RUN_WORDS, code) ? [COULD_NOT_RUN_WORDS[code]!] : []), `Reason: \`${code}\`. This is not a verdict on the pull request.`)
  }
  lines.push('', `[Details in Nexgile](${detailsUrl})`)
  return { title, summary: lines.join('\n') }
}

/** A check stopped because a newer commit of the pull request is checked instead. */
export function cancelledOutput(detailsUrl: string): CheckOutput {
  return { title: 'A newer commit is checked instead', summary: ['This check stopped: the pull request has a newer head commit, which gets its own drift check.', '', `[Details in Nexgile](${detailsUrl})`].join('\n') }
}
