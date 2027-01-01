import { resolveBackendContext } from '@nexgile/shared/agent/backend'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { getAllowedConnectionModel } from '@nexgile/shared/config'
import { getManagedSettings, isModelAllowed } from '@nexgile/shared/managed-settings'
import { isAutoModel } from '@nexgile/shared/agent/model-router'
import type { SessionManager } from '../SessionManager'
import { resolveSupportsBranching, type ManagedSession } from './managed-session'

const applied = new WeakMap<ManagedSession, string>()

/** Untouched empty regular chats follow Settings; explicit picks and started chats keep their own. */
export async function refreshDefaultSessionModels(this: SessionManager, sessionId?: string, workspaceId?: string): Promise<void> {
  const candidates = sessionId ? [this.sessions.get(sessionId)] : this.sessions.values()
  for (const managed of candidates) {
    if (!managed || (workspaceId && managed.workspace.id !== workspaceId)) continue
    if (managed.llmConnection || managed.connectionLocked || managed.isProcessing || managed.hidden
      || managed.parentSessionId || managed.projectId || managed.agentId || managed.systemPromptPreset) continue
    await this.ensureMessagesLoaded(managed)
    if (managed.llmConnection || managed.connectionLocked || managed.isProcessing || managed.messages.length) continue
    const defaults = loadWorkspaceConfig(managed.workspace.rootPath)?.defaults
    const context = resolveBackendContext({
      workspaceDefaultConnectionSlug: defaults?.defaultLlmConnection,
      managedModel: defaults?.model,
    })
    if (!context.connection || !context.resolvedModel) continue
    const settings = getManagedSettings(managed.id)
    const model = !isAutoModel(context.resolvedModel) && !isModelAllowed(settings, context.resolvedModel)
      ? getAllowedConnectionModel(context.connection, managed.id) : context.resolvedModel
    if (!model) continue
    const key = `${context.connection.slug}:${model}`
    if (applied.get(managed) === key && managed.model === model) continue
    managed.model = model
    this.setMetadataWriteGuard(managed)
    this.persistSession(managed)
    await this.flushSession(managed.id)
    applied.set(managed, key)
    // Keep llmConnection unset in storage: that is how this untouched draft follows defaults.
    // Send the resolved connection and model together so the renderer never mixes providers.
    this.sendEvent({ type: 'connection_changed', sessionId: managed.id, connectionSlug: context.connection.slug,
      supportsBranching: resolveSupportsBranching(managed) }, managed.workspace.id)
    this.sendEvent({ type: 'session_model_changed', sessionId: managed.id, model: managed.model }, managed.workspace.id)
  }
}
