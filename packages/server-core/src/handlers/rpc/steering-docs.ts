import { existsSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.steeringDocs.GENERATE,
] as const

export interface GenerateSteeringDocsResult {
  steeringDir: string
  written: string[]
  skipped: string[]
  /** Prompt for the agent turn that rewrites the drafts (`written`) with real project knowledge; empty without a draft. */
  refinePrompt: string
}

export function registerSteeringDocsHandlers(server: RpcServer, deps: HandlerDeps): void {
  // "Generate steering docs" (E6-2): write draft product.md / tech.md / structure.md into
  // <project>/.nexgile/steering/, and return the prompt the renderer starts an agent turn with.
  server.handle(
    RPC_CHANNELS.steeringDocs.GENERATE,
    async (_ctx, workspaceId: string, workingDirectory: string | undefined, options?: { overwrite?: boolean }): Promise<GenerateSteeringDocsResult> => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
      const { resolveNexgileProjectRoot } = await import('@nexgile/shared/nexgile-project')
      const projectRoot = resolveNexgileProjectRoot({
        workspaceRootPath: workspace.rootPath,
        workingDirectory: workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined,
      })
      const { generateSteeringDocs, buildSteeringGenerationPrompt } = await import('@nexgile/shared/steering/generate')
      const result = generateSteeringDocs(projectRoot, { overwrite: options?.overwrite })
      deps.platform.logger?.info(`STEERING_DOCS_GENERATE: wrote ${result.written.length}, kept ${result.skipped.length} in ${result.steeringDir}`)
      // The Steering panel and an open steering page reload
      if (result.written.length > 0) pushTyped(server, RPC_CHANNELS.steering.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id)
      return {
        steeringDir: result.steeringDir,
        written: result.written,
        skipped: result.skipped,
        refinePrompt: buildSteeringGenerationPrompt(projectRoot, result),
      }
    },
  )
}
