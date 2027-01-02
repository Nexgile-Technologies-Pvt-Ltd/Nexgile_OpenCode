/**
 * The agents that work on the tickets of a project whose system was switched off (RPL-9), or that is archived: their threads belong to the organisation, so nothing
 * else ends them with the project, and they would work, and cost, until they are done. They stop as if somebody had taken the ticket away, and say why in its
 * comment: that is the last word which the ticket gets of them. What they did stays on its branch. Opened again, whoever mentions the agent has it go on.
 */
import type { Db } from '@nexgile/db'
import { stopAtDoor } from '../../cowork/threads/service.ts'
import { readThreadRow } from '../../cowork/threads/store.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../../specs/activity.ts'
import { findLiveProject, isReadOnly } from '../../specs/authz.ts'
import { enqueueWrite } from './queue.ts'
import { readRun, runsOfProject, saveRun } from './store.ts'

export const TICKET_PROJECT_SUBSCRIBER = 'ticket-agents.project'

const SAID = { archived: 'The project of the ticket was archived.', system_off: 'The system of the ticket’s project was switched off.' } as const

/** main.ts, once per process; returns what stops it. */
export function endTicketRunsWithProject(deps: { db: Db; now: () => number; logger: Logger }): () => void {
  return onSpecsActivity(TICKET_PROJECT_SUBSCRIBER, ['specs.project.archived', 'specs.closing.closed'], (entry) => endTicketRuns(deps, entry))
}

async function endTicketRuns({ db, now, logger }: { db: Db; now: () => number; logger: Logger }, { orgId, projectId, actorUserId }: SpecsActivityEntry): Promise<void> {
  const ended = await db.withOrg(
    orgId,
    async (tx) => {
      // restored or opened again since, or the project of the new system, which hears of the closing too: what works in it may go on
      const why = !(await findLiveProject(tx, projectId)) ? 'archived' : (await isReadOnly(tx, projectId)) ? 'system_off' : null
      if (!why) return []
      const runs = await runsOfProject(tx, projectId)
      for (const { id, threadId } of runs) {
        const run = await readRun(tx, { id }, { lock: true })
        const thread = run?.state === 'working' ? await readThreadRow(tx, threadId, { lock: true }) : null
        if (!run || !thread) continue
        await saveRun(tx, run, { state: 'ended', endedAs: why, endedBy: null }, new Date(now()))
        await stopAtDoor(tx, thread, actorUserId ? { userId: actorUserId } : { webhook: `${run.kind}:${run.trackerId}` }, SAID[why])
        await enqueueWrite(tx, { runId: id })
      }
      return runs
    },
    { name: 'ticket_agents.project_over' },
  )
  if (ended.length > 0) logger.info('Agents stopped with the project of their tickets', { event: 'ticket_agents.project_over', org_id: orgId, project_id: projectId, runs: ended.length })
}
