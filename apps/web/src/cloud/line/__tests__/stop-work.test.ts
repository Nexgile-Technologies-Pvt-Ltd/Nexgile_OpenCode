/** TIM-4: each kind of work has its own way to end. */
import { expect, test } from 'bun:test'
import type { WorkspaceWorkRef } from '@nexgile/platform-client'
import { isSameWork, stopWork } from '../stop-work'
import { lineClient, ORG } from './fixtures'

const WORK: ReadonlyArray<[WorkspaceWorkRef, string, Record<string, string>]> = [
  [{ type: 'chat', projectId: 'p', chatId: 'c', messageId: 'm' }, 'specs.agentChats.cancel', { chatId: 'c' }],
  [{ type: 'recovery', projectId: 'p', runId: 'r', messageId: 'm' }, 'specs.recovery.pause', { projectId: 'p', runId: 'r' }],
  [{ type: 'job', jobId: 'j' } as WorkspaceWorkRef, 'specs.agentJobs.cancel', { jobId: 'j' }],
  [{ type: 'test_run', testRunId: 't' } as WorkspaceWorkRef, 'specs.testRuns.agentRunStop', { runId: 't' }],
  [{ type: 'program', projectId: 'p', programId: 'g' } as WorkspaceWorkRef, 'specs.lostPrograms.stopSession', { projectId: 'p', programId: 'g' }],
  [{ type: 'studio', studioProjectId: 's', chatId: 'c' } as WorkspaceWorkRef, 'studio.assistant.stop', { projectId: 's', chatId: 'c' }],
  [{ type: 'cloud_run', runId: 'r' } as WorkspaceWorkRef, 'specs.cloudRuns.stop', { runId: 'r' }],
  [{ type: 'workspace', workspaceId: 'w' }, 'workspaces.stop', { workspaceId: 'w' }],
  [{ type: 'thread_machine', workspaceId: 'w', machineId: 'm' }, 'threadMachines.stop', { workspaceId: 'w', machineId: 'm' }],
]

test('every kind is ended with the route that it has', async () => {
  for (const [work, route, params] of WORK) {
    const { client, calls } = lineClient({ [route]: [{}] })
    await stopWork(client, ORG, work)
    expect(calls.map((c) => [c.route, (c.input as { params: unknown }).params])).toEqual([[route, { orgId: ORG, ...params }]])
  }
})

test('the same work is found again, also when a long run has a new answer', () => {
  for (const [work] of WORK) for (const [other] of WORK) expect(isSameWork(work, other)).toBe(work === other)
  expect(isSameWork({ type: 'recovery', projectId: 'p', runId: 'r', messageId: 'm' }, { type: 'recovery', projectId: 'p', runId: 'r', messageId: 'later' })).toBe(true)
  expect(isSameWork({ type: 'chat', projectId: 'p', chatId: 'c', messageId: 'm' }, { type: 'chat', messageId: 'm', chatId: 'c', projectId: 'p' })).toBe(true)
})
