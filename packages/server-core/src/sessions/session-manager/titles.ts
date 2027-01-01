/**
 * Session names and generated titles.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { createBackendFromConnection } from '@nexgile/shared/agent/backend'
import { getLlmConnection, getPersistedUiLanguage, resolveTitleLanguageName } from '@nexgile/shared/config'
import { i18n } from '@nexgile/shared/i18n/instance'
import { withoutSigns } from '@nexgile/shared/message-rules/signs'
import { selectSpreadMessages } from '@nexgile/shared/utils'
import { getUtilityModel } from '@nexgile/shared/config'
import { sessionLog, buildBackendHostRuntimeContext } from './runtime'
import type { AgentInstance, ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export async function renameSession(this: SessionManager, sessionId: string, name: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.name = name
    this.persistSession(managed)
    // On disk before the watcher is told: it read the header with the old name (the write waits
    // half a second), took it for somebody else's change in a chat this run had not written yet,
    // and put the old name back.
    await this.flushSession(managed.id)
    // Notify renderer of the name change
    this.sendEvent({ type: 'title_generated', sessionId, title: name }, managed.workspace.id)
    // Workaround: Bun's fs.watch({ recursive: true }) on Linux doesn't track
    // directories created after the watcher started.
    // https://github.com/oven-sh/bun/issues/15939
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

/**
 * Regenerate the session title based on recent messages.
 * Uses the last few user messages to capture what the session has evolved into.
 * Automatically uses the same provider as the session (Claude or OpenAI).
 */
/**
 * Regenerate the session title. `onlyIfName` (automatic refreshes) keeps a title the user set
 * while the new one was being generated.
 */
export async function refreshTitle(this: SessionManager, sessionId: string, options?: { onlyIfName?: string }): Promise<{ success: boolean; title?: string; error?: string }> {
  sessionLog.info(`refreshTitle called for session ${sessionId}`)
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`refreshTitle: Session ${sessionId} not found`)
    return { success: false, error: 'Session not found' }
  }

  // Ensure messages are loaded from disk (lazy loading support)
  await this.ensureMessagesLoaded(managed)

  // Select a spread of user messages (first, middle, last) to capture the session's purpose
  const allUserContents = managed.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
  const userMessages = selectSpreadMessages(allUserContents)

  sessionLog.info(`refreshTitle: Selected ${userMessages.length} spread messages from ${allUserContents.length} total`)

  if (userMessages.length === 0) {
    sessionLog.warn(`refreshTitle: No user messages found`)
    return { success: false, error: 'No user messages to generate title from' }
  }

  // Get the most recent assistant response
  const lastAssistantMsg = managed.messages
    .filter((m) => m.role === 'assistant' && !m.isIntermediate)
    .slice(-1)[0]

  const assistantResponse = lastAssistantMsg?.content ?? ''

  // Resolve title language from the explicitly persisted UI language (disk-backed,
  // race-free vs. main-process i18n async hydration); undefined => auto-detect (#885).
  const titleLanguage = resolveTitleLanguageName()
  const titleOptions = { language: titleLanguage }
  sessionLog.info(`[refreshTitle] language at call time`, {
    sessionId,
    persistedUiLanguage: getPersistedUiLanguage() ?? null,
    resolvedLanguage: i18n.resolvedLanguage ?? null,
    titleLanguage: titleLanguage ?? null,
  })

  // Use existing agent or create temporary one
  let agent: AgentInstance | null = managed.agent
  let isTemporary = false

  if (!agent && managed.llmConnection) {
    try {
      const connection = getLlmConnection(managed.llmConnection)
      const resolvedMiniModel = connection ? getUtilityModel(connection, managed.model) : undefined

      agent = createBackendFromConnection(managed.llmConnection, {
        workspace: managed.workspace,
        // Preserve the selected model as a fallback if the account rejects its mini model.
        model: managed.model,
        miniModel: resolvedMiniModel,
        session: {
          id: `title-${managed.id}`,
          workspaceRootPath: managed.workspace.rootPath,
          llmConnection: managed.llmConnection,
          createdAt: Date.now(),
          lastUsedAt: Date.now(),
        },
        isHeadless: true,
      }, buildBackendHostRuntimeContext()) as AgentInstance
      await agent.postInit()
      isTemporary = true
      sessionLog.info(`refreshTitle: Created temporary agent for session ${sessionId}`)
    } catch (error) {
      sessionLog.error(`refreshTitle: Failed to create temporary agent:`, error)
      return { success: false, error: 'Failed to create agent for title generation' }
    }
  }

  if (!agent) {
    sessionLog.warn(`refreshTitle: No agent and no connection for session ${sessionId}`)
    return { success: false, error: 'No agent available' }
  }

  sessionLog.info(`refreshTitle: Calling agent.regenerateTitle...`)


  // Notify renderer that title regeneration has started (for shimmer effect)
  managed.isAsyncOperationOngoing = true
  this.sendEvent({ type: 'async_operation', sessionId, isOngoing: true }, managed.workspace.id)
  // Keep legacy event for backward compatibility
  this.sendEvent({ type: 'title_regenerating', sessionId, isRegenerating: true }, managed.workspace.id)

  try {
    const title = withoutSigns((await agent.regenerateTitle(userMessages, assistantResponse, titleOptions)) ?? '')
    sessionLog.info(`refreshTitle: regenerateTitle returned: ${title ? `"${title}"` : 'null'}`)
    if (title && options?.onlyIfName !== undefined && managed.name !== options.onlyIfName) {
      sessionLog.info(`refreshTitle: session ${sessionId} was renamed meanwhile, keeping "${managed.name}"`)
      this.sendEvent({ type: 'title_regenerating', sessionId, isRegenerating: false }, managed.workspace.id)
      return { success: false, error: 'Renamed meanwhile' }
    }
    if (title) {
      managed.name = title
      managed.autoTitle = title
      this.persistSession(managed)
      // title_generated will also clear isRegeneratingTitle via the event handler
      this.sendEvent({ type: 'title_generated', sessionId, title }, managed.workspace.id)
      // Not the title itself: it is written from the chat (RUN-12's content policy)
      sessionLog.info(`Refreshed title for session ${sessionId} (${title.length} characters)`)
      return { success: true, title }
    }
    // Failed to generate - clear regenerating state
    this.sendEvent({ type: 'title_regenerating', sessionId, isRegenerating: false }, managed.workspace.id)
    return { success: false, error: 'Failed to generate title' }
  } catch (error) {
    // Error occurred - clear regenerating state
    this.sendEvent({ type: 'title_regenerating', sessionId, isRegenerating: false }, managed.workspace.id)
    const message = error instanceof Error ? error.message : 'Unknown error'
    sessionLog.error(`Failed to refresh title for session ${sessionId}:`, error)
    return { success: false, error: message }
  } finally {
    // Clean up temporary agent
    if (isTemporary && agent) {
      agent.destroy()
    }
    // Signal async operation end
    managed.isAsyncOperationOngoing = false
    this.sendEvent({ type: 'async_operation', sessionId, isOngoing: false }, managed.workspace.id)
  }
}

/**
 * Generate an AI title for a session from the user's first message.
 * Uses the agent's generateTitle() method which handles provider-specific SDK calls.
 * If no agent exists, creates a temporary one using the session's connection.
 */
export async function generateTitle(this: SessionManager, managed: ManagedSession, userMessage: string): Promise<void> {
  sessionLog.info(`[generateTitle] Starting for session ${managed.id}`)

  // Use existing agent or create temporary one
  let agent: AgentInstance | null = managed.agent
  let isTemporary = false

  // Wait briefly for agent to be created (it's created concurrently)
  if (!agent) {
    let attempts = 0
    while (!managed.agent && attempts < 10) {
      await new Promise(resolve => setTimeout(resolve, 100))
      attempts++
    }
    agent = managed.agent
  }

  // If still no agent, create a temporary one using the session's connection
  if (!agent && managed.llmConnection) {
    try {
      const connection = getLlmConnection(managed.llmConnection)

      agent = createBackendFromConnection(managed.llmConnection, {
        workspace: managed.workspace,
        model: managed.model,
        miniModel: connection ? getUtilityModel(connection, managed.model) : undefined,
        session: {
          id: `title-${managed.id}`,
          workspaceRootPath: managed.workspace.rootPath,
          llmConnection: managed.llmConnection,
          createdAt: Date.now(),
          lastUsedAt: Date.now(),
        },
        isHeadless: true,
      }, buildBackendHostRuntimeContext()) as AgentInstance
      await agent.postInit()
      isTemporary = true
      sessionLog.info(`[generateTitle] Created temporary agent for session ${managed.id}`)
    } catch (error) {
      sessionLog.error(`[generateTitle] Failed to create temporary agent:`, error)
      return
    }
  }

  if (!agent) {
    sessionLog.warn(`[generateTitle] No agent and no connection for session ${managed.id}`)
    return
  }

  try {
    // Race-free language resolution from persisted UI language; undefined => auto-detect (#885).
    const titleLanguage = resolveTitleLanguageName()
    sessionLog.info(`[generateTitle] language at call time`, {
      sessionId: managed.id,
      persistedUiLanguage: getPersistedUiLanguage() ?? null,
      resolvedLanguage: i18n.resolvedLanguage ?? null,
      titleLanguage: titleLanguage ?? null,
    })
    const title = withoutSigns((await agent.generateTitle(userMessage, { language: titleLanguage })) ?? '')
    if (title && managed.autoTitle !== undefined && managed.name !== managed.autoTitle) {
      // Renamed while the title was generating: the user's (or an external) name wins.
      sessionLog.info(`[generateTitle] Session ${managed.id} was renamed meanwhile, keeping "${managed.name}"`)
    } else if (title) {
      managed.name = title
      managed.autoTitle = title
      this.persistSession(managed)
      // Flush immediately to ensure disk is up-to-date before notifying renderer.
      // This prevents race condition where lazy loading reads stale disk data
      // (the persistence queue has a 500ms debounce).
      await this.flushSession(managed.id)
      // Now safe to notify renderer - disk is authoritative
      this.sendEvent({ type: 'title_generated', sessionId: managed.id, title }, managed.workspace.id)
      // Not the title itself: it is written from the chat (RUN-12's content policy)
      sessionLog.info(`Generated title for session ${managed.id} (${title.length} characters)`)
    } else {
      sessionLog.warn(`Title generation returned null for session ${managed.id}`)
    }
  } catch (error) {
    sessionLog.error(`Failed to generate title for session ${managed.id}:`, error)

    // Surface quota/auth errors to the user — these indicate the main chat call will also fail
    const errorMsg = error instanceof Error ? error.message : String(error)
    if (errorMsg.includes('quota') || errorMsg.includes('429') || errorMsg.includes('401') || errorMsg.includes('insufficient')) {
      this.sendEvent({
        type: 'typed_error',
        sessionId: managed.id,
        error: {
          code: 'provider_error',
          title: 'API Error',
          message: `API error: ${errorMsg.slice(0, 200)}`,
          actions: [{ key: 'r', label: 'Retry', action: 'retry' }],
          canRetry: true,
        }
      }, managed.workspace.id)
    }
  } finally {
    // Clean up temporary agent
    if (isTemporary && agent) {
      agent.destroy()
    }
  }
}
