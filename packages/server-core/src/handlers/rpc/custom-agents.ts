import { existsSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { CustomAgentsListing, NewCustomAgentInput } from '@nexgile/shared/custom-agents'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.customAgents.LIST,
  RPC_CHANNELS.customAgents.CREATE,
  RPC_CHANNELS.customAgents.SET_DEFAULT,
] as const

/** The workspace and the project root its `.nexgile/agents` folder lives in. */
async function locate(workspaceId: string, workingDirectory?: string) {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
  const { resolveNexgileProjectRoot } = await import('@nexgile/shared/nexgile-project')
  // A thin client may pass a local path that does not exist on this server
  const projectRoot = resolveNexgileProjectRoot({
    workspaceRootPath: workspace.rootPath,
    workingDirectory: workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined,
  })
  return { workspace, projectRoot }
}

export function registerCustomAgentsHandlers(server: RpcServer, deps: HandlerDeps): void {
  // Built-in, user and workspace agents for the agent selector and the `/` menu (E9-7)
  server.handle(RPC_CHANNELS.customAgents.LIST, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<CustomAgentsListing> => {
    const { workspace, projectRoot } = await locate(workspaceId, workingDirectory)
    const { listCustomAgents } = await import('@nexgile/shared/custom-agents')
    return listCustomAgents({ projectRoot, workspaceRootPath: workspace.rootPath })
  })

  // Write a new agent file from the template; returns its path
  server.handle(RPC_CHANNELS.customAgents.CREATE, async (_ctx, workspaceId: string, workingDirectory: string | undefined, input: NewCustomAgentInput): Promise<string> => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    const { createCustomAgentFile } = await import('@nexgile/shared/custom-agents')
    const { discoverCommandFiles } = await import('@nexgile/shared/slash-commands/commands')
    const commandNames = discoverCommandFiles({ projectRoot, projectTrusted: true }).filter(file => !file.unused).map(file => file.name.toLowerCase())
    const filePath = createCustomAgentFile({ projectRoot }, input, commandNames)
    deps.platform.logger?.info(`CUSTOM_AGENTS_CREATE: ${input.scope} agent "${input.id}" at ${filePath}`)
    return filePath
  })

  // Default agent for new sessions in the workspace (`default` clears it)
  server.handle(RPC_CHANNELS.customAgents.SET_DEFAULT, async (_ctx, workspaceId: string, agentId: string, workingDirectory?: string): Promise<void> => {
    const { workspace, projectRoot } = await locate(workspaceId, workingDirectory)
    const { listCustomAgents, setDefaultCustomAgentId } = await import('@nexgile/shared/custom-agents')
    // An agent that is not there (its file was deleted meanwhile) would leave every new chat without the one that was chosen
    if (agentId && !listCustomAgents({ projectRoot, workspaceRootPath: workspace.rootPath }).agents.some(agent => agent.id === agentId)) {
      throw new Error(`There is no agent "${agentId}" here`)
    }
    setDefaultCustomAgentId(workspace.rootPath, agentId)
    deps.platform.logger?.info(`CUSTOM_AGENTS_SET_DEFAULT: ${workspaceId} → ${agentId}`)
  })
}
