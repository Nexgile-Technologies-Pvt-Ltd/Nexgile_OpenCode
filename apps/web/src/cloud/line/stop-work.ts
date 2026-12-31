/** TIM-4: takes the person's own request out of the line, or stops it when it runs, with the route that this kind of work has. The line goes on by itself. */
import type { WorkspaceWorkRef } from '@nexgile/platform-client'
import type { LineClient } from './line-store'

export async function stopWork(client: LineClient, orgId: string, work: WorkspaceWorkRef): Promise<void> {
  switch (work.type) {
    case 'chat':
      await client.call('specs.agentChats.cancel', { params: { orgId, chatId: work.chatId } })
      return
    case 'recovery':
      await client.call('specs.recovery.pause', { params: { orgId, projectId: work.projectId, runId: work.runId } })
      return
    case 'job':
      await client.call('specs.agentJobs.cancel', { params: { orgId, jobId: work.jobId } })
      return
    case 'test_run':
      await client.call('specs.testRuns.agentRunStop', { params: { orgId, runId: work.testRunId } })
      return
    case 'program':
      await client.call('specs.lostPrograms.stopSession', { params: { orgId, projectId: work.projectId, programId: work.programId }, body: {} })
      return
    case 'studio':
      await client.call('studio.assistant.stop', { params: { orgId, projectId: work.studioProjectId, chatId: work.chatId } })
      return
    case 'cloud_run':
      await client.call('specs.cloudRuns.stop', { params: { orgId, runId: work.runId } })
      return
    case 'workspace':
      await client.call('workspaces.stop', { params: { orgId, workspaceId: work.workspaceId } })
      return
    case 'thread_machine':
      await client.call('threadMachines.stop', { params: { orgId, workspaceId: work.workspaceId, machineId: work.machineId } })
  }
}

/** Whether two answers speak of the same work. A part of a long run has a new answer each time: its run is the work. */
export function isSameWork(a: WorkspaceWorkRef, b: WorkspaceWorkRef): boolean {
  if (a.type === 'recovery' && b.type === 'recovery') return a.runId === b.runId
  return JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
}
