/** Why a thread failed, as the doors outside the app say it: half a sentence that names no workspace and no limit. */
import type { CoworkThreadError } from '@nexgile/platform-client'

const FAILED: Partial<Record<CoworkThreadError, string>> = {
  quota_exceeded: 'the limits of this organisation left no room for it',
  cost_limit: 'the limit for costs is reached',
  daily_cap: 'the limit of runs for a day is reached',
  budget_reached: 'the money for this work is used up',
  message_rules: 'a rule of the organisation does not let this text go to a model',
  paused: 'the work of agents is paused',
  person_gone: 'the person who asked for it is no member any more',
  access_lost: 'the person who asked for it may no longer work in the workspace',
  repository_gone: 'the repository is not connected any more',
  workspace_gone: 'its workspace was deleted',
  workspace_unavailable: 'its workspace did not start',
  runner_unavailable: 'its workspace did not start',
  silent: 'its workspace said nothing any more',
}

export const whyFailed = (code: CoworkThreadError | null): string => FAILED[code ?? 'thread_failed'] ?? 'something went wrong'
/** Of one that stopped without a person who stopped it: why, or null when there is no more to say. */
export const whyStopped = (code: CoworkThreadError | null): string | null => (code && FAILED[code]) ?? null
