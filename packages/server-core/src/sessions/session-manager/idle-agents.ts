/**
 * Ending the agent processes of chats that nobody works in, when the runner's memory gets short.
 *
 * A chat keeps its agent's process, and its tool servers, after an answer, so that the next message starts at once.
 * That is 150 to 200 MB for each chat, and nothing ended them: in a workspace of 2 GiB the ninth or tenth chat of a
 * day took the last memory, and the kernel then ended the agent that was working. Now the chats that have been idle
 * the longest give their memory back first. Their next message starts the process again and goes on with the
 * conversation, as after a restart of the workspace. The build of a code graph asks for their memory as well.
 *
 * Only a runner knows how much memory it has left (its cgroup's limit); on a person's computer nothing is ended.
 *
 * Part of SessionManager: functions that take `this: SessionManager` are the bodies of SessionManager methods.
 */
import { cgroupFreeMb } from '../../services/code-graph/limits.ts'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** The least that ending one chat's process gives back (measured with DeepSeek and one small tool server: 170 MB). */
export const IDLE_AGENT_MB = 150
/** So much is free before a chat works: its process, its tool servers and a command that it runs. */
export const ROOM_FOR_TURN_MB = 400
/** So much stays free while the agents, the terminals and the dev servers work (`watchIdleAgents`). */
export const ROOM_WHILE_WORKING_MB = 200
/** After an answer the same process still suggests the next message, a title or a skill. */
export const AGENT_SETTLE_MS = 20_000
const WATCH_MS = 5_000

export interface ReleaseIdleAgentsOptions {
  /** So much memory is wanted, in MB. */
  roomMb: number
  /** The chat that wants it: it keeps its own process. */
  keep?: string
  /** What is free now, in MB; null where no limit is known, and then nothing is ended. */
  freeMb?: () => number | null
  now?: number
}

/** When something last happened in a chat. */
function lastUsedAt(managed: ManagedSession): number {
  return Math.max(managed.lastMessageAt, managed.messages.at(-1)?.timestamp ?? 0)
}

/** Whether a chat's process can end without anybody missing it: no turn, no waiting message, no work in the background. */
export function agentIsIdle(managed: ManagedSession, now = Date.now()): boolean {
  if (!managed.agent || managed.isProcessing || managed.messageQueue.length > 0 || managed.pendingHandoffSummary) return false
  // Between two turns a Claude chat's program still counts as processing, so the backend is asked for its process
  if (managed.agent.hasIdleProcess ? !managed.agent.hasIdleProcess() : managed.agent.isProcessing()) return false
  for (const task of managed.backgroundTaskRegistry.values()) if (task.status === 'running') return false
  return now - lastUsedAt(managed) >= AGENT_SETTLE_MS
}

/** Ends idle chats' processes, the longest idle first, until `roomMb` should be free. Returns the chats it did that to. */
export async function releaseIdleAgents(this: SessionManager, options: ReleaseIdleAgentsOptions): Promise<string[]> {
  const free = (options.freeMb ?? cgroupFreeMb)()
  if (free === null || free >= options.roomMb) return []
  const now = options.now ?? Date.now()
  // The kernel counts the memory as free some moments after a process ended, so the number to end is worked out here
  const wanted = Math.ceil((options.roomMb - free) / IDLE_AGENT_MB)
  const idle = [...this.sessions.values()]
    .filter(managed => managed.id !== options.keep && agentIsIdle(managed, now))
    .sort((a, b) => lastUsedAt(a) - lastUsedAt(b))
    .slice(0, wanted)
  const released = await Promise.all(idle.map(async managed => (await this.releaseSessionAgent(managed.id, 'memory is short')) ? managed.id : null))
  const ids = released.filter((id): id is string => id !== null)
  if (ids.length > 0) sessionLog.info(`Ended the idle agents of ${ids.length} chats: ${Math.round(free)} MB were free, ${options.roomMb} MB are wanted`)
  return ids
}

/** The memory that ending every idle chat's process gives back at least, in MB; 0 where no limit is known. */
export function idleAgentsMb(this: SessionManager, freeMb: () => number | null = cgroupFreeMb, now = Date.now()): number {
  if (freeMb() === null) return 0
  return [...this.sessions.values()].filter(managed => agentIsIdle(managed, now)).length * IDLE_AGENT_MB
}

/** The runner's own look every few seconds: a build or a test run takes memory while no chat starts. Returns its end. */
export function watchIdleAgents(sessions: Pick<SessionManager, 'releaseIdleAgents'>, everyMs = WATCH_MS): () => void {
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void sessions.releaseIdleAgents({ roomMb: ROOM_WHILE_WORKING_MB })
      .catch(error => sessionLog.warn(`Ending idle agents failed: ${error instanceof Error ? error.message : error}`))
      .finally(() => { running = false })
  }, everyMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
