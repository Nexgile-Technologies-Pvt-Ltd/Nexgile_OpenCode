import type { CustomAgentScope } from '@nexgile/shared/custom-agents'

/**
 * Which new chats start with the workspace's default agent. The default is one id for the whole workspace, and an
 * agent of a folder (`.nexgile/agents`) is known only to the chats of that folder: a chat in any other folder starts
 * with the built-in Default agent. Settings → Agents says so, with the agents of the folder it is open in.
 */
export type DefaultAgentReach =
  /** A built-in agent or one of the person's own: every new chat. */
  | 'everywhere'
  /** An agent of the folder in view: only the chats of this folder. */
  | 'folderOnly'
  /** An agent that the folder in view does not have: not the chats of this folder. */
  | 'notHere'

export function defaultAgentReach(agents: ReadonlyArray<{ id: string; scope: CustomAgentScope }>, defaultAgentId: string): DefaultAgentReach {
  // Nothing is said while the agents are still being read
  if (agents.length === 0) return 'everywhere'
  const agent = agents.find(entry => entry.id === defaultAgentId)
  if (!agent) return 'notHere'
  return agent.scope === 'workspace' ? 'folderOnly' : 'everywhere'
}
