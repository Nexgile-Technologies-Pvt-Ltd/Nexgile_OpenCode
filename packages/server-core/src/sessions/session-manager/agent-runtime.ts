/**
 * Agent runtime disposal and refresh when connection or backend settings change.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { unregisterSessionScopedToolCallbacks } from '@nexgile/shared/agent'
import { resolveBackendContext } from '@nexgile/shared/agent/backend'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { toCustomEndpointModel } from '@nexgile/shared/config'
import { buildBackendRuntimeSignature, buildRestartRequiredSignature, differsInModelOnly } from '../runtime-config'
import { forChat } from '@nexgile/shared/rule-sets/in-force'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export async function disposeManagedAgentRuntime(this: SessionManager, managed: ManagedSession, reason: string): Promise<void> {
  const sessionId = managed.id
  this.recoverPendingSteers(managed)

  if (managed.agent) {
    try {
      if (managed.agent.disposeForRestart) {
        await managed.agent.disposeForRestart()
      } else {
        managed.agent.dispose()
      }
    } catch (error) {
      sessionLog.warn(`Failed to dispose agent for ${sessionId} during ${reason}: ${error instanceof Error ? error.message : error}`)
    }
  }

  if (managed.poolServer) {
    try {
      await managed.poolServer.stop()
    } catch (error) {
      sessionLog.warn(`Failed to stop pool server for ${sessionId} during ${reason}: ${error instanceof Error ? error.message : error}`)
    }
  }

  if (managed.mcpPool) {
    try {
      await managed.mcpPool.disconnectAll()
    } catch (error) {
      sessionLog.warn(`Failed to disconnect MCP pool for ${sessionId} during ${reason}: ${error instanceof Error ? error.message : error}`)
    }
  }

  managed.agent = null
  managed.poolServer = undefined
  managed.mcpPool = undefined
  managed.envOverrides = undefined
  managed.projectEnv = undefined
  managed.agentReady = undefined
  managed.agentReadyResolve = undefined
  managed.backendRuntimeSignature = undefined
  managed.backendRestartSignature = undefined
  unregisterSessionScopedToolCallbacks(sessionId)
}

/**
 * Whether the agent is in the middle of something that a restart would cut off. The program of a Claude chat goes on
 * between two turns, and `isProcessing()` says yes all that time: with it alone nothing that somebody changed (a secret, a
 * connection) ever reached an open chat. Its sub-agents may still work in the background, though.
 */
export function agentIsMidWork(managed: ManagedSession): boolean {
  if (!managed.agent?.isProcessing()) return false
  return !managed.agent.hasIdleProcess?.() || [...managed.backgroundTaskRegistry.values()].some(task => task.status === 'running')
}

/**
 * Refresh an existing agent's runtime config in place when the session's
 * resolved connection signature has drifted from what the agent was created
 * with. No-ops when the agent doesn't exist, when the signature still
 * matches, or when the agent is mid-stream (the gate is `agentIsMidWork`
 * — `managed.isProcessing` is not used because `sendMessage` flips it before
 * calling `getOrCreateAgent`, which would make every send-path refresh dead
 * code).
 *
 * Concurrency: per-session serialization via `agentRefreshLocks`. A second
 * caller (e.g. `sendMessage` arriving mid-`SAVE`-refresh) awaits the
 * in-flight refresh, then re-evaluates from the post-refresh state — so the
 * subsequent `agent.chat()` is sent only after the subprocess has applied
 * the runtime update (or the agent has been disposed for recreation).
 *
 * The helper distinguishes two kinds of drift:
 *   - Restart-required (provider/auth/slug/piAuthProvider): goes straight
 *     to dispose + recreate because `update_runtime_config` cannot fully
 *     re-route credential/provider state in a live subprocess.
 *   - In-place safe (model/baseUrl/customEndpoint/customModels): attempts
 *     `agent.updateRuntimeConfig` and falls back to dispose if the backend
 *     can't apply the update.
 */
export async function tryRefreshAgentRuntime(this: SessionManager, managed: ManagedSession, reason: string): Promise<void> {
  // Serialize against any in-flight refresh on this session. The waiter
  // doesn't propagate the prior call's errors — those are logged at the
  // origin call site.
  const inflight = this.agentRefreshLocks.get(managed.id)
  if (inflight) {
    await inflight.catch(() => undefined)
  }

  if (!managed.agent) return

  const workspaceConfig = loadWorkspaceConfig(managed.workspace.rootPath)
  const backendContext = forChat(managed.id, () => resolveBackendContext({
    sessionConnectionSlug: managed.llmConnection,
    workspaceDefaultConnectionSlug: workspaceConfig?.defaults?.defaultLlmConnection,
    managedModel: managed.model,
  }))
  const connection = backendContext.connection
  const sigInput = {
    connection,
    provider: backendContext.provider,
    authType: backendContext.authType,
    resolvedModel: backendContext.resolvedModel,
  }
  const runtimeSignature = buildBackendRuntimeSignature(sigInput)
  const restartSignature = forChat(managed.id, () => buildRestartRequiredSignature(sigInput))

  if (!managed.backendRuntimeSignature || !managed.backendRestartSignature) {
    managed.backendRuntimeSignature = runtimeSignature
    managed.backendRestartSignature = restartSignature
    return
  }

  const restartRequired = managed.backendRestartSignature !== restartSignature
  const runtimeChanged = managed.backendRuntimeSignature !== runtimeSignature

  if (!restartRequired && !runtimeChanged) return

  // Another model alone reaches a Claude chat's program while it goes on (`beginPersistentTurn`)
  const isForProgram = managed.agent.isProcessing() && !restartRequired && differsInModelOnly(managed.backendRuntimeSignature, runtimeSignature)
  if (isForProgram || agentIsMidWork(managed)) {
    sessionLog.info(`Runtime config changed for ${managed.id}; deferring refresh until session is idle (${reason})`)
    return
  }

  const work = this.runAgentRuntimeRefresh(
    managed,
    backendContext,
    runtimeSignature,
    restartSignature,
    restartRequired,
    reason,
  )
  // Track the work so concurrent callers serialize. Swallow errors on the
  // tracked promise — the awaiter shouldn't get someone else's exception;
  // errors are logged inside `runAgentRuntimeRefresh`.
  const tracked = work.then(() => undefined, () => undefined)
  this.agentRefreshLocks.set(managed.id, tracked)
  try {
    await work
  } finally {
    // Concurrent callers awaited `tracked` before reaching this point and
    // each registered their own work serially, so the slot is always ours
    // to clear when our own work resolves.
    if (this.agentRefreshLocks.get(managed.id) === tracked) {
      this.agentRefreshLocks.delete(managed.id)
    }
  }
}

export async function runAgentRuntimeRefresh(
  this: SessionManager,
  managed: ManagedSession,
  backendContext: ReturnType<typeof resolveBackendContext>,
  runtimeSignature: string,
  restartSignature: string,
  restartRequired: boolean,
  reason: string,
): Promise<void> {
  if (restartRequired) {
    sessionLog.info(`Restart-required field changed for session ${managed.id}; recreating backend runtime (${reason})`)
    await this.disposeManagedAgentRuntime(managed, 'restart-required runtime change')
    return
  }

  const connection = backendContext.connection
  let refreshed = false
  if (managed.agent?.updateRuntimeConfig) {
    try {
      refreshed = await managed.agent.updateRuntimeConfig({
        model: backendContext.resolvedModel,
        providerType: connection?.providerType,
        authType: backendContext.authType,
        runtime: connection ? {
          baseUrl: connection.baseUrl,
          piAuthProvider: connection.piAuthProvider,
          customEndpoint: connection.customEndpoint,
          customModels: connection.models?.map(toCustomEndpointModel),
        } : undefined,
      })
    } catch (error) {
      sessionLog.warn(`Runtime config in-place refresh failed for ${managed.id}: ${error instanceof Error ? error.message : error}`)
    }
  }

  if (refreshed) {
    managed.backendRuntimeSignature = runtimeSignature
    managed.backendRestartSignature = restartSignature
    sessionLog.info(`Refreshed runtime config for session ${managed.id} (${reason})`)
  } else {
    sessionLog.info(`Recreating backend runtime for session ${managed.id} after config change (${reason})`)
    await this.disposeManagedAgentRuntime(managed, 'runtime config refresh')
  }
}

/**
 * Push a connection's runtime updates (e.g. `supportsImages` toggle) to every
 * active session that uses it. Called from the `llmConnections.SAVE` handler
 * so capability changes reach live Pi subprocesses immediately instead of
 * waiting for the next send to lazily notice the signature drift.
 */
export async function refreshConnectionRuntime(this: SessionManager, connectionSlug: string): Promise<void> {
  for (const managed of this.sessions.values()) {
    if (managed.llmConnection !== connectionSlug) continue
    try {
      await this.tryRefreshAgentRuntime(managed, 'connection update')
    } catch (error) {
      sessionLog.warn(`refreshConnectionRuntime failed for ${managed.id}: ${error instanceof Error ? error.message : error}`)
    }
  }
}
