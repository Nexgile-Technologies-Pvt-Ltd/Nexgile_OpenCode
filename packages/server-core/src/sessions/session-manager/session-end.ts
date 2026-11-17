/**
 * SessionEnd hooks when the app quits (MSH-12). A chat deleted or let go of runs its SessionEnd
 * hooks as its agent is destroyed; quitting destroys no agent, so the quit path asks every chat
 * with a live agent to run them (`sessionEnd.reason` `app_quit`). They run side by side, and the
 * quit waits for them at most `SESSION_END_QUIT_BUDGET_MS` in all: a hook still running then is
 * stopped, so a slow or stuck hook can never hold the app open.
 */

import type { AgentBackend } from '@nexgile/shared/agent/backend'

/** How long quitting waits for every chat's SessionEnd hooks, in all (ms). */
export const SESSION_END_QUIT_BUDGET_MS = 5_000

/** Run the SessionEnd hooks of every chat with a live agent; resolves within `budgetMs` (plus a moment). */
export async function endSessionsForQuit(
  agents: Iterable<Pick<AgentBackend, 'endSessionHooks'> | null | undefined>,
  budgetMs: number = SESSION_END_QUIT_BUDGET_MS,
): Promise<number> {
  const runs: Promise<void>[] = []
  for (const agent of agents) {
    if (!agent?.endSessionHooks) continue
    runs.push(agent.endSessionHooks('app_quit', budgetMs).catch(() => {}))
  }
  if (runs.length === 0) return 0
  // Each run stops its own hooks at the budget; this cap only guards against one that never settles
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.all(runs),
    new Promise<void>(resolve => { timer = setTimeout(resolve, budgetMs + 500) }),
  ])
  if (timer) clearTimeout(timer)
  return runs.length
}
