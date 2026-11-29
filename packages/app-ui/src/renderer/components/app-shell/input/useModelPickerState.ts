import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAllowedModels } from '@/hooks/useManagedSettings'
import { useExtendedContext } from '@/hooks/useExtendedContext'
import { isContext1MModelId, withContext1MEntries, withoutContext1M } from '@config/context-1m'
import { ANTHROPIC_MODELS, getModelDisplayName } from '@config/models'
import { canSwitchClaudeAccount, resolveEffectiveConnectionSlug, isCompatProvider, type LlmConnectionWithStatus } from '@config/llm-connections'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { isAutoModel } from '@nexgile/shared/agent/model-router'
import { derivePickerMode } from './picker-mode'
import { groupConnectionsByProvider, stripPiPrefixForDisplay } from './model-picker-helpers'

/**
 * What the chat's model picker (ComposerModelMenu) shows for a model on a connection: the
 * connection's models (those the organization allows, 1M entries after theirs), which of the four
 * picker UIs, the model's name, whether it thinks, and the connections by provider. Every model
 * chip uses it (the chat's in FreeFormInput, the project chat's for its coordinator and a
 * thread's, the compact drawer's and Crafty's panel), so they list and name models alike.
 */
export function useModelPickerState({ currentModel, currentConnection, connectionUnavailable = false, isEmptySession, ...explicit }: {
  currentModel: string
  currentConnection?: string
  /** The connection was removed or failed: no models are listed */
  connectionUnavailable?: boolean
  /** Nothing sent yet: the connection can still change (the picker's switcher) */
  isEmptySession: boolean
  /** The connections to use instead of the app shell's (Crafty's panel has no app shell) */
  llmConnections?: LlmConnectionWithStatus[]
  /** With `llmConnections`: the workspace default connection to use instead of the app shell's */
  workspaceDefaultConnection?: string
}) {
  const { t } = useTranslation()
  // Read connection default model, connections, and workspace info from context unless given.
  // Uses optional variant so playground (no provider) doesn't crash.
  const appShellCtx = useOptionalAppShellContext()
  const llmConnections = explicit.llmConnections ?? appShellCtx?.llmConnections ?? []
  const workspaceDefaultConnection = explicit.llmConnections ? explicit.workspaceDefaultConnection : appShellCtx?.workspaceDefaultLlmConnection

  // Derive connectionDefaultModel per-session from the effective connection.
  // Only non-null for compat providers (custom endpoints with fixed models).
  // Standard providers (anthropic, pi) → null → normal model picker.
  const connectionDefaultModel = React.useMemo(() => {
    const effectiveSlug = resolveEffectiveConnectionSlug(currentConnection, workspaceDefaultConnection, llmConnections)
    const conn = llmConnections.find(c => c.slug === effectiveSlug)
    if (!conn) return null
    if (!isCompatProvider(conn.providerType)) return null
    // Allow model switching when connection has multiple models
    if (conn.models && conn.models.length > 1) return null
    return conn.defaultModel ?? null
  }, [currentConnection, workspaceDefaultConnection, llmConnections])

  // Decide which of the four picker UIs to render. The `switcher` branch
  // wins over `locked-single` so users with a single-model pi_compat default
  // can still reach the connection list on a fresh session (#727).
  const pickerMode = derivePickerMode({
    connectionUnavailable,
    connectionDefaultModel,
    isEmptySession,
    connectionCount: llmConnections.length,
  })

  const allowedModels = useAllowedModels()
  // The 1M context window entries (COW-04), offered while Extended Context (1M) is on
  const extendedContext = useExtendedContext()
  // Compute available models from the effective connection.
  // All connections have models populated by backfillAllConnectionModels().
  const availableModels = React.useMemo(() => {
    // Connection removed — don't fall through to another connection's models
    if (connectionUnavailable) return []

    // Determine effective connection using the canonical fallback chain
    const effectiveSlug = resolveEffectiveConnectionSlug(currentConnection, workspaceDefaultConnection, llmConnections)
    const connection = llmConnections.find(c => c.slug === effectiveSlug)

    if (!connection) {
      return ANTHROPIC_MODELS // Safety net — shouldn't happen
    }

    // Only models the organization allows (managed settings, issue #79); each 1M entry after its model (COW-04)
    return withContext1MEntries(allowedModels.filter(connection.models || ANTHROPIC_MODELS), connection, extendedContext)
  }, [llmConnections, currentConnection, workspaceDefaultConnection, connectionUnavailable, allowedModels, extendedContext])

  // "Auto" picks the model per request; capability checks (thinking, images, context window) use
  // the connection's default model, which Auto uses for substantial work.
  const isAuto = isAutoModel(currentModel)
  const capabilityModel = React.useMemo(() => {
    if (!isAuto) return currentModel
    const effectiveSlug = resolveEffectiveConnectionSlug(currentConnection, workspaceDefaultConnection, llmConnections)
    const conn = llmConnections.find(c => c.slug === effectiveSlug)
    const first = availableModels[0]
    return conn?.defaultModel ?? (first ? (typeof first === 'string' ? first : first.id) : currentModel)
  }, [isAuto, currentModel, currentConnection, workspaceDefaultConnection, llmConnections, availableModels])

  // Disable thinking selector when the current model explicitly doesn't support it
  const thinkingDisabled = React.useMemo(() => {
    const model = availableModels.find(m => typeof m !== 'string' && m.id === capabilityModel)
    return typeof model !== 'string' && model?.supportsThinking === false
  }, [availableModels, capabilityModel])

  // Get display name for current model (full name, not short name)
  const currentModelDisplayName = React.useMemo(() => {
    if (isAutoModel(currentModel) && !connectionDefaultModel) return t('chat.modelPicker.auto')
    const modelToDisplay = connectionDefaultModel ?? currentModel
    const model = availableModels.find(m =>
      typeof m === 'string' ? m === modelToDisplay : m.id === modelToDisplay
    )
    if (!model) {
      // Fallback: use helper function to format unknown model IDs nicely
      return stripPiPrefixForDisplay(getModelDisplayName(modelToDisplay))
    }
    if (typeof model === 'string') return stripPiPrefixForDisplay(model)
    // Defensive: partial entries (custom-endpoint user-config or vision-toggle
    // promotions) may lack `name`. Fall back to the id so the trigger button
    // never goes blank.
    const name = model.name ?? stripPiPrefixForDisplay(model.id)
    // The 1M context entry shows as "Opus 4.8 · 1M" (COW-04)
    return isContext1MModelId(model.id) ? t('chat.modelPicker.context1MName', { model: getModelDisplayName(withoutContext1M(model.id)) }) : name
  }, [availableModels, currentModel, connectionDefaultModel, t])

  // Group connections by provider type for hierarchical dropdown.
  // Each provider (Anthropic, Pi) can have multiple connections (API Key, OAuth, etc.)
  const connectionsByProvider = React.useMemo(
    () => groupConnectionsByProvider(llmConnections),
    [llmConnections],
  )

  // Find current connection details for display
  const currentConnectionDetails = React.useMemo(() => {
    if (!currentConnection) return null
    return llmConnections.find(c => c.slug === currentConnection) ?? null
  }, [llmConnections, currentConnection])

  // Effective connection: canonical fallback chain (session → workspace default → global default → first)
  const effectiveConnection = resolveEffectiveConnectionSlug(currentConnection, workspaceDefaultConnection, llmConnections)

  // Effective connection details (with fallbacks) for model list
  // Unlike currentConnectionDetails which is null when no explicit connection is set,
  // this resolves to the actual connection being used (including workspace default)
  const effectiveConnectionDetails = React.useMemo(() => {
    if (!effectiveConnection) return null
    return llmConnections.find(c => c.slug === effectiveConnection) ?? null
  }, [llmConnections, effectiveConnection])

  // Signed-in Claude accounts a started chat can move to (`canSwitchClaudeAccount`, upstream OSS #1155);
  // empty before the first message
  const accountSwitchTargets = React.useMemo(() => !isEmptySession && pickerMode === 'flat'
    ? llmConnections.filter(conn => conn.isAuthenticated && canSwitchClaudeAccount(currentConnectionDetails, conn, currentModel))
    : [], [isEmptySession, pickerMode, llmConnections, currentConnectionDetails, currentModel])

  return {
    llmConnections,
    accountSwitchTargets,
    workspaceDefaultConnection,
    connectionDefaultModel,
    pickerMode,
    availableModels,
    isAuto,
    capabilityModel,
    thinkingDisabled,
    currentModelDisplayName,
    connectionsByProvider,
    currentConnectionDetails,
    effectiveConnection,
    effectiveConnectionDetails,
  }
}

/** What `useModelPickerState` works out: `ComposerModelMenu` takes it whole as `state`. */
export type ModelPickerState = ReturnType<typeof useModelPickerState>
