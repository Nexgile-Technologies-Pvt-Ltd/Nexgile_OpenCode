/**
 * Conversations with an agent (docs/agents/conversations.md). Each message of a person is one run, so that stops, budgets, the gateway, the
 * content checks and the record work as for every other run. A run needs a workflow, and for a conversation it is this one: one step, the
 * agent. It stands in no file. Whoever loads a release for the Runtime adds it, and the digest of the package stays what it was.
 */
import type { Agent, AgentPackage, Workflow } from '../schema/index.ts'

/** No id of a file has a ":", so no workflow of a package can have such a name. */
const PREFIX = 'chat:'
/** The step of a turn, and the start of a conversation. */
export const CHAT_STEP = 'answer'
export const CHAT_START = 'chat'
/** A turn may wait for a person as long as an approval may: 366 days, and as long again for the stand-in. The agent's own time is its `timeout`. */
const LONGEST_TURN = '800d'

export const chatWorkflowId = (agent: string): string => `${PREFIX}${agent}`
/** The agent of the workflow of a conversation, or null for a workflow of the package. */
export const chatAgentOf = (workflow: string): string | null => (workflow.startsWith(PREFIX) ? workflow.slice(PREFIX.length) : null)

export type ChatAgent = Agent & { chat: NonNullable<Agent['chat']> }
const hasChat = (agent: Agent): agent is ChatAgent => agent.chat !== undefined

/** The agents of a package that people can talk with. */
export const chatAgents = (pkg: Pick<AgentPackage, 'agents'>): ChatAgent[] => Object.values(pkg.agents).filter(hasChat)

function workflowFor({ id, title, description, chat }: ChatAgent): Workflow {
  return {
    id: chatWorkflowId(id),
    title: `Conversation with ${title}`,
    ...(description !== undefined && { description }),
    time_zone: chat.time_zone,
    case: { key: '${run.id}', keep: chat.keep },
    // How it is started is no kind that a file can name: see `chatAgents`
    triggers: [],
    input: { type: 'object', properties: {} },
    steps: [{ id: CHAT_STEP, title, kind: 'agent', agent: id }],
    deadline: LONGEST_TURN,
    budget: chat.budget,
  }
}

/** The package with the workflows of its conversations. The same object when nobody can talk with one of its agents. */
export function withChats(pkg: AgentPackage): AgentPackage {
  const agents = chatAgents(pkg)
  if (agents.length === 0) return pkg
  return { ...pkg, workflows: { ...pkg.workflows, ...Object.fromEntries(agents.map((agent) => [chatWorkflowId(agent.id), workflowFor(agent)])) } }
}
