/**
 * Room for those who wait (TIM-4). An agent's workspace keeps its machine for half an hour after its last use, so that the next question finds it. While
 * somebody waits in line it goes to sleep as soon as its work is over, and its next use starts it again: nothing is lost, its files stay.
 *
 * Only the workspaces of agents (`specs_agent`, `studio_agent`): a person's workspace is never stopped for another one. And only one that rests:
 * nobody is connected to its runner, no work of the line is open in it, and the runner said that it is not busy (an open terminal, a session, a
 * command that runs are all "busy", apps/cloud-runner/src/activity.ts) when the last piece of work was over. The runner says so a moment before the
 * platform has written down that the work ended, or a moment after it. Without such a word it has to be quiet for `QUIET_MINUTES`.
 *
 * A workspace that hangs does not hold up the line for ever: one whose runner says nothing for `SILENT_MS`, or that says that it is busy so long after
 * its last piece of work, is stopped too. A clone or an open terminal is no such case (`LONG_WORK`): it takes as long as it takes.
 */
import type { OrgTx } from '@nexgile/db'
import { isAgentWorkspace } from '@nexgile/platform-client'
import { AGENT_NETWORK_REST_MINUTES, idleVerdict, type WorkspaceActivitySource } from '../idle.ts'
import { AGENT_REST_MINUTES } from '../resting-agents.ts'
import { restOf, type MachineRow, type RestRow } from './store.ts'

/** Longer than the half minute between two heartbeats, by which the runner says that it works. */
export const QUIET_MINUTES = AGENT_NETWORK_REST_MINUTES
export const SILENT_MS = 10 * 60_000
/** Between the runner's word that it has nothing to do and the end of the work that is written here. */
export const WORD_BEFORE_END_MS = 5_000
/** What goes on in a runner for long without any work of the line, and must not be lost: it is no sign that it hangs. */
const LONG_WORK = ['clone', 'terminal', 'person_active', 'debug_session', 'spec_tasks', 'workflow_run']

export type Rest = 'rests' | 'hangs' | 'works'

/** Whether an agent's workspace only waits for its sleep. Pure: `restsNow` reads what it needs. */
export function restVerdict(w: Pick<MachineRow, 'lastActiveAt' | 'stateChangedAt' | 'nextWakeAt'>, rest: RestRow, seen: { openConnections: number; busy: boolean | null }, now: number): Rest {
  if (seen.openConnections > 0) return 'works'
  const lastUse = Math.max(w.lastActiveAt?.getTime() ?? 0, w.stateChangedAt.getTime(), rest.endedAt?.getTime() ?? 0)
  if (seen.busy === null) return rest.openRows === 0 && now - Math.max(lastUse, rest.heartbeatAt?.getTime() ?? 0) >= SILENT_MS ? 'hangs' : 'works'
  if (seen.busy) {
    const since = Math.max(rest.endedAt?.getTime() ?? 0, w.stateChangedAt.getTime())
    return rest.openRows === 0 && now - since >= SILENT_MS && !rest.reasons.some((r) => LONG_WORK.includes(r)) ? 'hangs' : 'works'
  }
  const verdict = (idleStopMinutes: number) =>
    idleVerdict({ openConnections: 0, busy: false, lastActiveAt: w.lastActiveAt, runningSince: w.stateChangedAt, idleStopMinutes, nextWakeAt: w.nextWakeAt, now: new Date(now) })
  // Its last use was work of the line, that is over, and the runner said since then that nothing goes on.
  const ended = rest.openRows === 0 ? rest.endedAt : null
  const word = rest.heartbeatAt?.getTime() ?? 0
  if (ended && word > (rest.begunAt?.getTime() ?? 0) && word > ended.getTime() - WORD_BEFORE_END_MS && (w.lastActiveAt === null || w.lastActiveAt.getTime() <= ended.getTime() + 2_000) && ended >= w.stateChangedAt && verdict(0) === 'idle') return 'rests'
  return verdict(rest.openRows > 0 ? AGENT_REST_MINUTES : QUIET_MINUTES) === 'idle' ? 'rests' : 'works'
}

/** The agents' workspaces among `running` that may go to sleep now, the one that was not used for the longest time first. */
export async function restsNow(tx: OrgTx, running: readonly MachineRow[], source: WorkspaceActivitySource, now: number): Promise<string[]> {
  const agents = running
    .filter((w) => isAgentWorkspace(w.kind) && w.state === 'running' && w.desiredState === 'running')
    .sort((a, b) => Math.max(a.lastActiveAt?.getTime() ?? 0, a.stateChangedAt.getTime()) - Math.max(b.lastActiveAt?.getTime() ?? 0, b.stateChangedAt.getTime()))
  if (agents.length === 0) return []
  const rests = await restOf(tx, agents.map((w) => w.id))
  const out: string[] = []
  for (const w of agents) {
    const rest = rests.get(w.id)
    if (!rest) continue
    const [openConnections, busy] = [await source.openConnections(w.id, tx.orgId, tx), await source.runnerBusy(w.id, tx.orgId, tx)]
    if (restVerdict(w, rest, { openConnections, busy }, now) !== 'works') out.push(w.id)
  }
  return out
}
