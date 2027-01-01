/** A task, its address and its messages as `tasks.read` answers them (AUT-1), for the unit tests. */
import type { ShownTaskTrigger, TaskAddress, TaskMessage, TaskOverview } from '@nexgile/platform-client'

export const PLACE = { orgId: '00000000-0000-4000-8000-0000000000a1', workspaceId: '00000000-0000-4000-8000-0000000000b1', taskId: 'task1' }
export const AT = '2026-12-31T08:00:00.000Z'

export const address = (more: Partial<TaskAddress> = {}): TaskAddress => ({ ends: '3f9c', madeAt: AT, madeBy: { id: PLACE.orgId, name: 'Olivia Owner' }, lastUsedAt: null, fields: null, idFrom: null, signature: null, version: 1, ...more })

export const message = (number: number, more: Partial<TaskMessage> = {}): TaskMessage => ({
  id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
  number,
  receivedAt: AT,
  times: 1,
  lastCameAt: null,
  title: `Message ${number}`,
  trigger: null,
  state: 'finished',
  reason: null,
  detail: null,
  nothingNew: false,
  run: null,
  spentUsd: null,
  check: null,
  againOf: null,
  againBy: null,
  hasContent: true,
  ...more,
})

/** A project of Specs, a tracker and a repository to listen to. */
export const SOURCE = '00000000-0000-4000-8000-0000000000c1'
export const shownTrigger = (more: Partial<ShownTaskTrigger> = {}): ShownTaskTrigger => ({
  id: '00000000-0000-4000-8000-0000000000d1',
  type: 'alarm',
  trigger: { type: 'alarm', projectId: SOURCE, severities: ['critical'] },
  enabled: true,
  source: { name: 'Shop', project: null, system: null, about: {} },
  problem: null,
  madeAt: AT,
  madeBy: { id: PLACE.orgId, name: 'Olivia Owner' },
  lastUsedAt: null,
  version: 1,
  ...more,
})

export const overview = (more: Partial<Omit<TaskOverview, 'task'>> & { task?: Partial<TaskOverview['task']> } = {}): TaskOverview => ({
  address: address(),
  triggers: [],
  check: null,
  waiting: null,
  messages: [],
  more: false,
  known: [],
  skipped: 0,
  may: { run: true, manage: true },
  ...more,
  task: { id: PLACE.taskId, name: 'Look at the alert', project: null, enabled: true, runs: 'thread', uses: [], hasAddress: true, lastMessageAt: null, ...more.task } as TaskOverview['task'],
})
