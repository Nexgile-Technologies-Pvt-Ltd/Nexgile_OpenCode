/**
 * AUT-3: an event of GitHub can reach a task on two ways: the task looks at its repository by itself (`githubTrigger`), and the platform tells
 * it what happened where its triggers listen. It gets one run for both.
 *
 * What the task heard stands in its ledger before a run begins, so the other way finds it there, also after a kill. Where the ledger does not
 * say that the run began, its thread is looked for, as for every start from outside.
 *
 * Part of SessionManager: functions that take `this: SessionManager` are the bodies of its methods.
 */
import type { RunScheduledTaskInput, RunScheduledTaskResult } from '@nexgile/server-core/handlers'
import type { HeardEvent } from '@nexgile/shared/automations/task-ledger'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { githubEventStamp, markOfGitHubEvent } from '@nexgile/shared/threads/github-events'
import { taskStartStamp } from '@nexgile/shared/threads/task-starts'
import type { SessionManager } from '../SessionManager'
import { sessionLog, sessionRuntimeHooks } from './runtime'
import { limitedTasks, limitsOfWorkspace } from './task-limits'
import { stampArrived } from './task-starts'

type Heard = Omit<HeardEvent, 'at' | 'ran' | 'twin'>

/** Why an event starts nothing: by the way on which the task heard of it first. */
export const RAN_ALREADY = {
  own: 'the task saw this event on GitHub by itself and ran for it',
  platform: 'the task ran for this event already: it is in its list of triggers as well',
} as const

/** How long a start of the platform waits for the other way; then it comes again. */
const OTHER_WAIT_MS = 15_000

/** A start for an event at this moment. `given`: the thread that goes on has not taken it yet, which takes minutes for one that has to be made again. */
interface UnderWay {
  way: Heard['way']
  id: string
  given: boolean
  over: Promise<void>
}
const underWayOf = new WeakMap<SessionManager, Map<string, UnderWay>>()

function heardOf({ trigger, event, start }: RunScheduledTaskInput): Heard | null {
  if (trigger === 'github' && event) {
    const mark = markOfGitHubEvent(event)
    return mark === null ? null : { mark, way: 'own', id: event.key, stamp: githubEventStamp(event) }
  }
  const mark = trigger === 'start' ? start?.trigger?.mark : undefined
  // whoever starts the task again from an event wants another run
  return mark && !start!.againBy ? { mark, way: 'platform', id: start!.id, stamp: taskStartStamp(start!) } : null
}

/** Runs the task for its event unless it ran for the same one already. What starts it otherwise goes on at once. */
export async function onceForEvent(this: SessionManager, input: RunScheduledTaskInput, run: () => Promise<RunScheduledTaskResult>): Promise<RunScheduledTaskResult> {
  const heard = heardOf(input)
  const workspace = heard && getWorkspaceByNameOrId(input.workspaceId)
  if (!heard || !workspace) return run()
  const { taskId } = input
  const { ledger } = await limitsOfWorkspace.call(this, workspace)
  const known = (way: Heard['way']): RunScheduledTaskResult => {
    sessionLog.info(`[Automations] task ${taskId}: ${heard.mark} came on both ways, and it ran for it`)
    return { skipped: RAN_ALREADY[way] }
  }

  const underWay = underWayOf.get(this) ?? new Map<string, UnderWay>()
  underWayOf.set(this, underWay)
  const key = JSON.stringify([workspace.id, taskId, heard.mark])
  for (let other = underWay.get(key); other; other = underWay.get(key)) {
    if (heard.way === 'own' && other.way === 'platform' && other.given) {
      // the platform hands it over until the thread has it
      ledger.settleEvent(taskId, other, { twin: heard.id })
      return known(other.way)
    }
    const isOver = await Promise.race([other.over.then(() => true), ...(heard.way === 'own' ? [] : [new Promise<boolean>(resolve => { setTimeout(resolve, OTHER_WAIT_MS, false).unref?.() })])])
    if (!isOver) return { underWay: true }
  }
  let end!: () => void
  const own: UnderWay = { way: heard.way, id: heard.id, given: false, over: new Promise<void>(resolve => { end = resolve }) }
  underWay.set(key, own)
  const over = () => {
    underWay.delete(key)
    end()
  }
  try {
    const other = ledger.heardBefore(taskId, heard)
    if (other) {
      const projectId = limitedTasks(workspace.rootPath)?.find(task => task.id === taskId)?.projectId
      if (other.ran || (projectId && await sessionRuntimeHooks.threadOfStart?.({ workspaceId: workspace.id, projectId, taskId, start: { stamp: other.stamp } }))) {
        ledger.settleEvent(taskId, other, 'ran')
        ledger.settleEvent(taskId, other, { twin: heard.id })
        return known(other.way)
      }
      // the program was killed before that run began
      ledger.settleEvent(taskId, other, 'gone')
    }
    ledger.hears(taskId, heard)
    const result = await run()
    if (result.continued && result.projectId && result.threadId) {
      own.given = true
      void stampArrived.call(this, workspace.id, { stamp: heard.stamp }, { projectId: result.projectId, threadId: result.threadId })
        .catch(() => false)
        .then(hasIt => ledger.settleEvent(taskId, heard, hasIt ? 'ran' : 'gone'))
        .finally(over)
    } else {
      ledger.settleEvent(taskId, heard, result.threadId || result.sessionId ? 'ran' : 'gone')
    }
    return result
  } catch (error) {
    ledger.settleEvent(taskId, heard, 'gone')
    throw error
  } finally {
    if (!own.given) over()
  }
}
