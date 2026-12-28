/**
 * The sessions of the Specs agent on a workspace's runner: chats ("Ask the agent"), jobs and test runs.
 *
 * The agent workspace of a project works for everybody in it, and each of these sessions belongs to one of them: what it
 * holds was asked and read with that person's rights. Two rules follow, both kept here for the three handlers:
 *
 * - `keepSpecAgentSessionApart`: the session sees nothing of the other sessions of its workspace, neither with a file tool
 *   or an attachment (`cloud-path-guard.ts`) nor with a command (`SessionSandbox` without the workspace's folder).
 * - `sweepSpecAgentSessions`: sessions a stopped runner left behind go at the first turn of the next one. A handler deletes
 *   its session when it is done with it, but it only knows the sessions of its own process.
 */
import { setSessionKeptApart } from '@nexgile/shared/agent'
import type { ISessionManager } from '../session-manager-interface'

/** What the names of these sessions start with; the id of the chat, the job or the run follows. */
export const SPEC_AGENT_SESSION_NAMES = {
  chat: 'Ask the agent: ',
  helper: 'Helper of an answer: ',
  job: 'Specs agent: ',
  testRun: 'Run tests: ',
  program: 'Program without source: ',
} as const

/** Keeps a session from the others of its workspace, or lets go of it once it is deleted. */
export const keepSpecAgentSessionApart = setSessionKeptApart

export type SweptSessions = Pick<ISessionManager, 'getSessions' | 'deleteSession'>

/**
 * Deletes the hidden sessions with one of these names that no turn of this process uses. A session a person named like
 * that is not hidden and stays. The sessions are listed before anything is awaited, so call it before the process makes
 * its first. Returns how many went; one that cannot be deleted is logged and left for the next start.
 */
export async function sweepSpecAgentSessions(
  sessions: SweptSessions,
  engineWorkspaceId: string,
  names: readonly string[],
  inUse: (sessionId: string) => boolean,
  log: { info(message: string): void; warn(message: string): void },
  tag: string,
): Promise<number> {
  let gone = 0
  try {
    for (const session of sessions.getSessions(engineWorkspaceId)) {
      if (!session.hidden || !names.some((name) => session.name?.startsWith(name)) || inUse(session.id)) continue
      try {
        await sessions.deleteSession(session.id)
        gone += 1
      } catch (err) {
        log.warn(`${tag}: leftover session ${session.id} not deleted: ${err instanceof Error ? err.name : 'error'}`)
      }
    }
  } catch (err) {
    log.warn(`${tag}: leftover sessions not looked for: ${err instanceof Error ? err.name : 'error'}`)
  }
  if (gone) log.info(`${tag}: ${gone} leftover session${gone === 1 ? '' : 's'} of a stopped runner deleted`)
  return gone
}
