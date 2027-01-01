/**
 * Goals of workstreams that are a number (AUT-7, docs/cloud/workstream-goals.md): what the shared code asks this host (`workstreamGoals` of the runtime
 * hooks). They are there while the platform says that `cloud.workstream_goal` is on for the organisation. A goal works for whoever set it, so it begins
 * nothing that this person may not begin now; and what people do with a goal goes to the platform as `workstream_goal.changed`, for the audit log.
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { setSessionRuntimeHooks } from '@nexgile/server-core/sessions'
import { isFeatureEnabled } from './disabled-features.ts'
import { logEvent } from './log.ts'
import type { RunnerEventEntry } from './events-outbox.ts'

type Hook = NonNullable<Parameters<typeof setSessionRuntimeHooks>[0]['workstreamGoals']>

export const WORKSTREAM_GOAL_FEATURE = 'cloud.workstream_goal'
export const WORKSTREAM_GOAL_CHANGED_EVENT = 'workstream_goal.changed'

export function workstreamGoals({ emit, may, now = Date.now }: { emit: (events: RunnerEventEntry[]) => void; may: Hook['may']; now?: () => number }): Hook {
  return {
    isOn: () => isFeatureEnabled(WORKSTREAM_GOAL_FEATURE),
    may,
    acted: ({ projectId, goalId, change, measure, target, weeklyUsd, by }) => {
      const data = { projectId, goalId, change, measure, target, weeklyUsd }
      if (!RUNNER_EVENT_TYPES[WORKSTREAM_GOAL_CHANGED_EVENT].safeParse(data).success) {
        logEvent('runner.events_outbox', { result: 'goal_not_sent' }, 'warn')
        return
      }
      emit([{ id: randomUUID(), type: WORKSTREAM_GOAL_CHANGED_EVENT, at: new Date(now()).toISOString(), ...(by ? { userId: by } : {}), data }])
    },
  }
}
