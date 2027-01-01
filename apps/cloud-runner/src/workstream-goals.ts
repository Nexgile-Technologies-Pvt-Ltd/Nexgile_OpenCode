/**
 * Goals of workstreams that are a number (AUT-7, docs/cloud/workstream-goals.md): what the shared code asks this host (`workstreamGoals` of the runtime
 * hooks). They are there while the platform says that `cloud.workstream_goal` is on for the organisation. A goal works for whoever set it, so it begins
 * nothing that this person may not begin now; and what people do with a goal goes to the platform as `workstream_goal.changed`, for the audit log.
 *
 * #2470: numbers of the company map can measure a goal. The platform asks them (databases.ts) and is told how such a goal stands as `workstream_goal.number`.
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
export const WORKSTREAM_GOAL_NUMBER_EVENT = 'workstream_goal.number'

interface Options {
  emit: (events: RunnerEventEntry[]) => void
  may: Hook['may']
  /** Null: there is no platform that could ask. */
  numbers?: () => Omit<NonNullable<Hook['numbers']>, 'stands'> | null
  now?: () => number
}

export function workstreamGoals({ emit, may, numbers = () => null, now = Date.now }: Options): Hook {
  const send = (type: typeof WORKSTREAM_GOAL_CHANGED_EVENT | typeof WORKSTREAM_GOAL_NUMBER_EVENT, data: Record<string, unknown>, by: string | undefined): void => {
    if (!RUNNER_EVENT_TYPES[type].safeParse(data).success) return logEvent('runner.events_outbox', { result: 'goal_not_sent' }, 'warn')
    emit([{ id: randomUUID(), type, at: new Date(now()).toISOString(), ...(by ? { userId: by } : {}), data }])
  }
  return {
    isOn: () => isFeatureEnabled(WORKSTREAM_GOAL_FEATURE),
    may,
    acted: ({ projectId, goalId, change, measure, target, weeklyUsd, by }) => {
      send(WORKSTREAM_GOAL_CHANGED_EVENT, { projectId, goalId, change, measure, target, weeklyUsd }, by)
    },
    numbers: {
      isOn: () => numbers()?.isOn() ?? false,
      find: async (personId, words) => (await numbers()?.find(personId, words)) ?? 'off',
      ask: async (question, signal) => (await numbers()?.ask(question, signal)) ?? 'off',
      stands: ({ by, ...data }) => send(WORKSTREAM_GOAL_NUMBER_EVENT, data, by),
    },
  }
}
