import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

import { registerAuthHandlers } from './auth'
import { registerAutomationsHandlers } from './automations'
import { registerDecisionsHandlers } from './decisions'
import { registerFilesHandlers } from './files'
import { registerHooksHandlers } from './hooks'
import { registerLabelsHandlers } from './labels'
import { cancelCopilotOAuthForClient, registerLlmConnectionsHandlers } from './llm-connections'
import { registerOAuthHandlers } from './oauth'
import { registerResourcesHandlers } from './resources'
import { registerReviewHandlers } from './review'
import { registerOnboardingHandlers } from './onboarding'
import { cleanupSessionFileWatchForClient, registerSessionsHandlers } from './sessions'
export { registerSessionsHandlers, cleanupSessionFileWatchForClient } from './sessions'
import { cleanupPrWatchForClient, registerPrWatchHandlers } from './pr-watch'
import { registerCodingReposHandlers } from './coding-repos'
import { registerSourceControlHandlers } from './source-control'
import { registerServerHandlers } from './server'
import type { ServerHandlerContext } from '../../bootstrap/headless-start'
export type { ServerHandlerContext } from '../../bootstrap/headless-start'
export { getHealthCheck } from './server'
import { registerMemoryTidyHandlers } from './memory-tidy'
import { registerLookBackHandlers } from './look-back'
import { registerSettingsHandlers } from './settings'
import { registerProjectsHandlers } from './projects'
import { registerThreadsHandlers, releaseThreadsClient } from './threads'
import { registerThreadsWaitHandlers } from './threads-waits'
import { registerThreadsOutsideHandlers } from './threads-outside'
import { registerThreadsWorkItemHandlers } from './threads-work-items'
import { registerPagesHandlers } from './pages'
import { registerArtifactsHandlers } from './artifacts'
import { registerSkillsHandlers } from './skills'
import { registerPluginsHandlers } from './plugins'
import { registerCatalogHandlers } from './catalog'
import { registerMcpConfigHandlers } from './mcp-config'
import { registerMcpServersHandlers } from './mcp-servers'
import { registerSpecsHandlers } from './specs'
import { registerRepositorySurveyHandlers } from './repository-survey'
import { registerSpecAgentJobHandlers } from './spec-agent-jobs'
import { registerSpecAgentChatHandlers } from './spec-agent-chat'
import { registerSpecTestExecutionHandlers } from './spec-test-execution'
import { registerSetupImportHandlers } from './setup-import'
import { registerSteeringHandlers } from './steering'
import { registerClaudeCodeSyncHandlers } from './claude-code-sync'
import { registerCustomAgentsHandlers } from './custom-agents'
import { registerModesHandlers } from './modes'
import { registerSteeringDocsHandlers } from './steering-docs'
import { registerSourcesHandlers } from './sources'
import { registerStatusesHandlers } from './statuses'
import { registerSystemCoreHandlers } from './system'
import { registerTasksHandlers } from './tasks'
import { registerTransferHandlers } from './transfer'
import { registerWorkspaceCoreHandlers } from './workspace'
import { registerTelemetryHandlers } from './telemetry'
import { registerManagedSettingsHandlers } from './managed-settings'
import { registerAccountHandlers } from './account'
import { registerCloudSpecsHandlers } from './cloud-specs'
import { registerCoworkSpecsHandlers } from './cowork-specs'
import { registerWorkItemsHandlers } from './work-items'
import { registerOfficeHandlers } from './office'
import { registerDesignSystemHandlers } from './design-system'
import { cleanupWorkbenchWatchForClient, registerWorkbenchHandlers } from './workbench'
import { cleanupWorkbenchSearchForClient, registerWorkbenchSearchHandlers } from './workbench-search'
import { detachTerminalClient } from './terminal'
import { detachLspClient } from './lsp'
import { cleanupCodeCompletionForClient } from './code-completion'
import { detachDebugClient } from './debug'
import { registerChatContextHandlers } from './chat-context'
import { endRunsOfClient, registerTerminalProgramHandlers } from './terminal-program'

export function registerCoreRpcHandlers(
  server: RpcServer,
  deps: HandlerDeps,
  serverCtx?: ServerHandlerContext,
): void {
  registerAuthHandlers(server, deps)
  registerAutomationsHandlers(server, deps)
  registerDecisionsHandlers(server, deps)
  registerFilesHandlers(server, deps)
  registerHooksHandlers(server, deps)
  registerLabelsHandlers(server, deps)
  registerLlmConnectionsHandlers(server, deps)
  registerOAuthHandlers(server, deps)
  registerOnboardingHandlers(server, deps)
  registerResourcesHandlers(server, deps)
  registerReviewHandlers(server, deps)
  registerSessionsHandlers(server, deps)
  if (serverCtx) registerServerHandlers(server, deps, serverCtx)
  registerSettingsHandlers(server, deps)
  registerMemoryTidyHandlers(server, deps)
  registerLookBackHandlers(server, deps)
  registerProjectsHandlers(server, deps)
  registerThreadsHandlers(server, deps)
  registerThreadsWorkItemHandlers(server, deps)
  registerThreadsWaitHandlers(server, deps)
  registerThreadsOutsideHandlers(server, deps)
  registerPagesHandlers(server, deps)
  registerArtifactsHandlers(server, deps)
  registerPrWatchHandlers(server, deps)
  registerCodingReposHandlers(server, deps)
  registerSourceControlHandlers(server, deps)
  registerSkillsHandlers(server, deps)
  registerPluginsHandlers(server, deps)
  registerCatalogHandlers(server, deps)
  registerMcpConfigHandlers(server, deps)
  registerMcpServersHandlers(server, deps)
  registerSpecsHandlers(server, deps)
  registerSpecAgentJobHandlers(server, deps)
  registerRepositorySurveyHandlers(server, deps)
  registerSpecAgentChatHandlers(server, deps)
  registerSpecTestExecutionHandlers(server, deps)
  registerSetupImportHandlers(server, deps)
  registerSteeringHandlers(server, deps)
  registerClaudeCodeSyncHandlers(server, deps)
  registerCustomAgentsHandlers(server, deps)
  registerModesHandlers(server, deps)
  registerSteeringDocsHandlers(server, deps)
  registerSourcesHandlers(server, deps)
  registerStatusesHandlers(server, deps)
  registerSystemCoreHandlers(server, deps)
  registerTasksHandlers(server, deps)
  registerTransferHandlers(server)
  registerWorkspaceCoreHandlers(server, deps)
  registerTelemetryHandlers(server, deps)
  registerManagedSettingsHandlers(server, deps)
  registerAccountHandlers(server, deps)
  registerCloudSpecsHandlers(server, deps)
  registerCoworkSpecsHandlers(server, deps)
  registerWorkItemsHandlers(server, deps)
  registerOfficeHandlers(server, deps)
  registerDesignSystemHandlers(server)
  registerWorkbenchHandlers(server, deps)
  registerWorkbenchSearchHandlers(server, deps)
  registerChatContextHandlers(server, deps)
  registerTerminalProgramHandlers(server, deps)
}

/** Per-client server state to drop when a client disconnects (session file watches, PR watches, terminal output). */
export function cleanupRpcClientResources(clientId: string): void {
  cleanupSessionFileWatchForClient(clientId)
  // RUN-07: a cloud terminal's output stops going to a client that left
  detachTerminalClient(clientId)
  // RUN-13: a cloud client's language server documents close, and its debug sessions' pushes stop (they run on)
  detachLspClient(clientId)
  detachDebugClient(clientId)
  cleanupPrWatchForClient(clientId)
  cleanupWorkbenchWatchForClient(clientId)
  cleanupWorkbenchSearchForClient(clientId)
  cleanupCodeCompletionForClient(clientId)
  // THR-23: the projects this window ran are free for the next window that opens them.
  releaseThreadsClient(clientId)
  // CLI-1: what a program of the terminal started with `-p` ends with it.
  endRunsOfClient(clientId)
  // RUN-11 step 7: a client that leaves has its GitHub Copilot device flow cancelled.
  cancelCopilotOAuthForClient(clientId)
}
