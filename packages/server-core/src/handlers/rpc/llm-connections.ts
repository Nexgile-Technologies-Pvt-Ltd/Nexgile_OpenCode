import { RPC_CHANNELS, SETUP_CONNECTION_TEST_TIMEOUT_MS, type LlmConnectionSetup, type ListProviderModelsParams, type ListProviderModelsResult } from '@nexgile/shared/protocol'
import { getLlmConnections, getLlmConnection, addLlmConnection, updateLlmConnection, deleteLlmProfile, duplicateLlmConnection, detachLlmProfileCredentials, validateProfileName, ProfileError, PROFILE_ERROR_MESSAGES, type ProfileErrorCode, getDefaultLlmConnection, setDefaultLlmConnection, touchLlmConnection, isCompatProvider, isAnthropicProvider, getDefaultModelsForConnection, getDefaultModelForConnection, type LlmConnection, type LlmConnectionWithStatus, toBedrockNativeId, fromBedrockNativeId, bedrockInferencePrefix, bedrockAuthTypeFor, normalizeProviderOptions, validateBedrockArn, isHttpUrl } from '@nexgile/shared/config'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { usesLegacyClaudeOAuthSlot } from '@nexgile/shared/auth'
import { rememberLastSessionChoice, setSetupDeferred } from '@nexgile/shared/config/storage'
import {
  resolveSetupTestConnectionHint,
  testBackendConnection,
  validateStoredBackendConnection,
} from '@nexgile/shared/agent/backend'
import { getModelRefreshService } from '@nexgile/server-core/model-fetchers'
import { parseTestConnectionError, createBuiltInConnection, customEndpointName, validateModelList, piAuthProviderDisplayName, validateSetupTestInput, setupTestRequiresApiKey, resolveCustomEndpointSetup, resolveSetupTestApiKey, maskApiKey, isMaskedApiKey, isOtherProvider, resolveCatalogProviderSetup, catalogStaticPickerModels, editionSetupError, connectionForEdition, getConnectionUsage, storeSetupOAuthToken, deleteConnectionCredentials, releaseLegacyClaudeSlot } from '@nexgile/server-core/domain'
import { homedir } from 'node:os'
import { fetchCatalogProviderModels, getCatalogProvider, parseFoundryServicePrincipal, type FoundryServicePrincipal } from '@nexgile/shared/config/provider-catalog'
import { qwenCodeBaseUrl, readQwenCodeCredentials, validateVertexCredentialsJson } from '@nexgile/shared/config/provider-credentials'
import { getWorkspaceOrThrow, buildBackendHostRuntimeContext } from '@nexgile/server-core/handlers'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { randomUUID } from 'node:crypto'
import { CLIENT_OPEN_EXTERNAL } from '@nexgile/server-core/transport'
import type { ProviderUsageResult } from '@nexgile/shared/config/provider-usage'
import { recoverProjectConnections } from './connection-recovery'
import { connectionsChanged } from './threads-background'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'

// Local OAuth state
/**
 * GitHub Copilot device flows in progress, by the client that started each (RUN-11 step 7): a new start cancels only
 * that client's earlier flow, so two members signing in at once both complete. A client that disconnects has its
 * flow cancelled ({@link cancelCopilotOAuthForClient}).
 */
const copilotOAuthAborts = new Map<string, AbortController>()

/** Cancels the device flow `clientId` started, if any (the transport's disconnect cleanup). */
export function cancelCopilotOAuthForClient(clientId: string): boolean {
  const abort = copilotOAuthAborts.get(clientId)
  if (!abort) return false
  copilotOAuthAborts.delete(clientId)
  abort.abort()
  return true
}

/** How many Copilot device flows are in progress (tests). */
export function copilotOAuthFlowsInProgress(): number {
  return copilotOAuthAborts.size
}

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.llmConnections.LIST,
  RPC_CHANNELS.llmConnections.LIST_WITH_STATUS,
  RPC_CHANNELS.llmConnections.GET,
  RPC_CHANNELS.llmConnections.GET_API_KEY,
  RPC_CHANNELS.llmConnections.SAVE,
  RPC_CHANNELS.llmConnections.DELETE,
  RPC_CHANNELS.llmConnections.TEST,
  RPC_CHANNELS.llmConnections.SET_DEFAULT,
  RPC_CHANNELS.llmConnections.SET_WORKSPACE_DEFAULT,
  RPC_CHANNELS.llmConnections.REFRESH_MODELS,
  RPC_CHANNELS.llmConnections.DUPLICATE,
  RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS,
  RPC_CHANNELS.llmConnections.GET_USAGE,
  RPC_CHANNELS.chatgpt.START_OAUTH,
  RPC_CHANNELS.chatgpt.COMPLETE_OAUTH,
  RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL,
  RPC_CHANNELS.chatgpt.CANCEL_OAUTH,
  RPC_CHANNELS.chatgpt.GET_AUTH_STATUS,
  RPC_CHANNELS.chatgpt.LOGOUT,
  RPC_CHANNELS.copilot.START_OAUTH,
  RPC_CHANNELS.copilot.CANCEL_OAUTH,
  RPC_CHANNELS.copilot.GET_AUTH_STATUS,
  RPC_CHANNELS.copilot.LOGOUT,
  RPC_CHANNELS.settings.SETUP_LLM_CONNECTION,
  RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP,
  RPC_CHANNELS.pi.GET_API_KEY_PROVIDERS,
  RPC_CHANNELS.pi.GET_PROVIDER_BASE_URL,
  RPC_CHANNELS.pi.GET_PROVIDER_MODELS,
] as const


/** `~` at the start of a path is the home folder (Google auth reads the path as is). */
function expandHome(path: string): string {
  return path === '~' ? homedir() : path.replace(/^~(?=[\\/])/, homedir())
}

/** The endpoint in a Qwen Code credentials file, or undefined when the file cannot be read yet. */
function readQwenBaseUrl(path: string | undefined): string | undefined {
  try {
    return qwenCodeBaseUrl(readQwenCodeCredentials(path))
  } catch {
    return undefined
  }
}

export function registerLlmConnectionsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager } = deps

  // Fire-and-forget model-list refresh after a credential change (setup, re-auth,
  // validation). Re-auth can switch to an account with different model
  // entitlements, so the cached list from the previous account must be replaced
  // (#820). Never throws into the caller — a failed refresh must not fail the
  // credential flow that triggered it.
  const refreshModelsInBackground = (slug: string, context: string) => {
    try {
      getModelRefreshService().refreshNow(slug).catch(err => {
        deps.platform.logger?.warn(`Model refresh after ${context} failed for ${slug}: ${err instanceof Error ? err.message : err}`)
      })
    } catch (err) {
      deps.platform.logger?.warn(`Model refresh service unavailable after ${context} for ${slug}: ${err instanceof Error ? err.message : err}`)
    }
  }

  // Unified handler for LLM connection setup
  server.handle(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, async (_ctx, setup: LlmConnectionSetup): Promise<{ success: boolean; error?: string }> => {
    try {
      const manager = getCredentialManager()

      if (setup.vertexCredentialsJson?.trim()) {
        const invalid = validateVertexCredentialsJson(setup.vertexCredentialsJson.trim())
        if (invalid) return { success: false, error: invalid }
      }
      // RUN-23: a Foundry service principal is checked before anything is saved; its secret is never in the error
      let servicePrincipal: FoundryServicePrincipal | null = null
      if (setup.foundryServicePrincipalJson?.trim()) {
        const parsed = parseFoundryServicePrincipal(setup.foundryServicePrincipalJson)
        if ('error' in parsed) return { success: false, error: parsed.error }
        servicePrincipal = parsed.principal
      }
      if (setup.vertex?.keyFile?.trim().startsWith('~')) {
        setup = { ...setup, vertex: { ...setup.vertex, keyFile: expandHome(setup.vertex.keyFile.trim()) } }
      }
      // PRV-07: a TAA build sets up no connection to a provider or model it leaves out
      const editionError = editionSetupError({
        piAuthProvider: setup.piAuthProvider ?? getLlmConnection(setup.slug)?.piAuthProvider,
        providerPreset: setup.providerPreset,
        baseUrl: setup.baseUrl,
        models: [setup.defaultModel, ...(setup.models ?? [])],
      })
      if (editionError) return { success: false, error: editionError }

      // Ensure connection exists in config
      let connection = getLlmConnection(setup.slug)
      let isNewConnection = false
      if (!connection) {
        // Reauth guard: if updateOnly is set, the connection must already exist.
        // Clean up any orphaned credentials from a preceding OAuth flow.
        if (setup.updateOnly) {
          await manager.deleteLlmCredentials(setup.slug).catch(() => {})
          deps.platform.logger?.warn(`[SETUP_LLM_CONNECTION] updateOnly rejected for missing slug: ${setup.slug}`)
          return { success: false, error: 'Connection not found. Cannot re-authenticate a non-existent connection.' }
        }
        // Create connection with appropriate defaults based on slug
        connection = createBuiltInConnection(setup.slug, setup.baseUrl)
        isNewConnection = true
      }

      const updates: Partial<LlmConnection> = {}
      const hasConfiguredBaseUrl = !!setup.baseUrl?.trim()
      if (setup.baseUrl !== undefined) {
        updates.baseUrl = setup.baseUrl?.trim() || undefined

        // Only mutate providerType for API key connections (not OAuth connections)
        if (isAnthropicProvider(connection.providerType) && connection.authType !== 'oauth') {
          if (hasConfiguredBaseUrl) {
            updates.providerType = 'pi_compat'
            updates.authType = 'api_key_with_endpoint'
            updates.customEndpoint = { api: 'anthropic-messages' }
          } else {
            updates.providerType = 'anthropic'
            updates.authType = 'api_key'
            updates.models = getDefaultModelsForConnection('anthropic')
            updates.defaultModel = getDefaultModelForConnection('anthropic')
          }
        }

        // Pi API key flow: store baseUrl on the connection (Pi SDK doesn't use it yet,
        // but it's persisted for future backend support)

      }

      if (setup.defaultModel !== undefined) {
        updates.defaultModel = setup.defaultModel ?? undefined
      }
      if (setup.models !== undefined) {
        updates.models = setup.models ?? undefined
      }
      if (setup.modelSelectionMode !== undefined) {
        updates.modelSelectionMode = setup.modelSelectionMode
      }

      const customEndpoint = hasConfiguredBaseUrl ? setup.customEndpoint : undefined
      const isCustomEndpointCompat = !!customEndpoint
      if (customEndpoint) {
        updates.customEndpoint = customEndpoint
        updates.providerType = 'pi_compat'
        const branch = resolveCustomEndpointSetup({
          baseUrl: setup.baseUrl ?? undefined,
          credential: setup.credential ?? undefined,
          customEndpointApi: customEndpoint.api,
        })
        updates.authType = branch.authType
        if (branch.name !== undefined) updates.name = branch.name
        if (branch.piAuthProvider !== undefined) updates.piAuthProvider = branch.piAuthProvider

        // Brand-name override on first setup only (user-renamed connections aren't clobbered on re-save).
        if (isNewConnection && !updates.name && setup.baseUrl?.toLowerCase().includes('manifest.build')) {
          updates.name = 'Manifest'
        }
        // OpenCode Go, the other branded OpenAI-compatible preset, is named the same way (PRV-08)
        if (isNewConnection && !updates.name && setup.baseUrl?.toLowerCase().includes('opencode.ai/zen/go')) {
          updates.name = 'OpenCode Go'
        }
        // A company's own endpoint has no brand: its host tells it from the next one, here and in a chat's model menu
        if (isNewConnection && !updates.name) {
          const name = customEndpointName(setup.baseUrl, getLlmConnections().map(c => c.name))
          if (name) updates.name = name
        }
      } else if (setup.baseUrl !== undefined) {
        // Base URL was explicitly updated without custom protocol config.
        // Treat this as non-custom mode and clear stale custom endpoint metadata.
        // Only downgrade existing connections — new ones already have the correct
        // providerType from createBuiltInConnection().
        updates.customEndpoint = undefined
        if (connection.providerType === 'pi_compat' && connection.authType !== 'oauth' && !isNewConnection) {
          updates.providerType = 'pi'
          updates.authType = 'api_key'
        }
      }

      // Pi API key flow: set piAuthProvider from setup data (e.g. 'anthropic', 'google', 'openai').
      // Skip when custom endpoint protocol is driving routing.
      if (setup.piAuthProvider && !isCustomEndpointCompat) {
        updates.piAuthProvider = setup.piAuthProvider
        // Update connection name to show the actual provider (e.g. "Craft Agents Backend (Google AI Studio)")
        const providerName = piAuthProviderDisplayName(setup.piAuthProvider)
        if (providerName) {
          updates.name = `Nexgile Code Backend (${providerName})`
        }
        // Only set default models when using standard Pi provider AND user didn't pick explicit models
        if (!hasConfiguredBaseUrl && !setup.models?.length) {
          updates.models = getDefaultModelsForConnection('pi', setup.piAuthProvider)
          updates.defaultModel = getDefaultModelForConnection('pi', setup.piAuthProvider)
          updates.modelSelectionMode ??= 'automaticallySyncedFromProvider'
        }
      }

      // Pi+Bedrock auth method override — set authType for IAM or environment auth.
      // providerType stays 'pi' (Bedrock routes through Pi SDK).
      if (setup.bedrockAuthMethod) {
        updates.authType = bedrockAuthTypeFor(setup.bedrockAuthMethod)
      }

      // Provider-specific options (PRV-02). A custom ARN must be well formed and in the
      // connection's region before it replaces the model id on every request.
      if (setup.providerOptions !== undefined) {
        const providerOptions = normalizeProviderOptions(setup.providerOptions)
        const arn = providerOptions?.bedrock?.customArn
        if (arn) {
          const check = validateBedrockArn(arn, providerOptions?.bedrock?.region ?? setup.awsRegion)
          if (!check.ok) {
            return { success: false, error: check.error === 'invalidArnFormat'
              ? 'Invalid ARN format. Please check the format requirements.'
              : `The ARN's region (${check.arnRegion}) does not match the selected AWS region.` }
          }
        }
        if (setup.bedrockAuthMethod === 'profile' && !providerOptions?.bedrock?.profile) {
          return { success: false, error: 'Enter the AWS profile name.' }
        }
        const anthropicBaseUrl = providerOptions?.anthropic?.baseUrl
        if (anthropicBaseUrl && !isHttpUrl(anthropicBaseUrl)) {
          return { success: false, error: 'Enter a base URL that starts with http:// or https://.' }
        }
        updates.providerOptions = providerOptions
      }

      // Resolved Anthropic OAuth identity (issue #838). Threaded through SETUP so
      // it persists on both the new-connection path (addLlmConnection) and the
      // re-auth path (updateLlmConnection) via the shared pendingConnection/updates
      // flow below. Fail-soft: only stamp when at least one identity block arrived.
      const oauthIdentity = setup.oauthIdentity
      if (oauthIdentity?.account || oauthIdentity?.organization) {
        // Set only fields that are actually present, so `updates` never carries an
        // explicit `undefined` (matches the guarded-assignment style used above and
        // keeps the update intent clean). Missing sub-fields are simply not touched;
        // on re-auth the storage allowlist then preserves any prior value.
        if (oauthIdentity.account?.uuid) updates.oauthAccountUuid = oauthIdentity.account.uuid
        if (oauthIdentity.account?.emailAddress) updates.oauthAccountEmail = oauthIdentity.account.emailAddress
        if (oauthIdentity.organization?.uuid) updates.oauthOrganizationUuid = oauthIdentity.organization.uuid
        if (oauthIdentity.organization?.name) updates.oauthOrganizationName = oauthIdentity.organization.name
        updates.oauthProfileVerifiedAt = Date.now()
      }

      // PRV-01 catalog providers: the catalog decides routing, base URL, headers and models.
      // Applied last so the generic base-URL guesses above never route them.
      const catalogSetup = resolveCatalogProviderSetup(setup, {
        isNewConnection,
        qwenBaseUrl: setup.providerPreset === 'qwen-code' ? readQwenBaseUrl(setup.credentialsPath) : undefined,
      })
      if (catalogSetup && !catalogSetup.ok) {
        return { success: false, error: catalogSetup.error }
      }
      if (catalogSetup?.ok) {
        if (!isNewConnection) delete updates.name
        Object.assign(updates, catalogSetup.updates)
      } else if (connection.providerPreset) {
        // Switched to a provider outside the catalog: drop the preset's own settings
        updates.providerPreset = undefined
        updates.vertex = undefined
        updates.foundry = undefined
        updates.credentialsPath = undefined
      }

      const effectiveProviderType = updates.providerType ?? connection.providerType
      if (effectiveProviderType === 'pi') {
        const isBedrockPi = (updates.piAuthProvider ?? connection.piAuthProvider) === 'amazon-bedrock'
        // For Pi+Bedrock, normalize bare Anthropic IDs to Bedrock-native before adding pi/ prefix
        // so that resolvePiModel() can find them in the amazon-bedrock registry.
        // Use the configured AWS region to select the correct inference profile prefix (us/eu).
        // Cross-region (us./eu.), global (global.) or in-region model ids (PRV-02)
        const bedrockOptions = (updates.providerOptions !== undefined ? updates.providerOptions : connection.providerOptions)?.bedrock
        const regionPrefix = isBedrockPi
          ? bedrockInferencePrefix({ ...bedrockOptions, region: bedrockOptions?.region ?? setup.awsRegion })
          : undefined
        const toPiModelId = (id: string) => {
          const bare = id.startsWith('pi/') ? id.slice(3) : id
          // A form that sends Bedrock options chose the inference scope: re-map known
          // native ids too (us. → global. …). Older callers keep native ids as they are.
          const source = isBedrockPi && setup.providerOptions?.bedrock ? fromBedrockNativeId(bare) : bare
          const normalized = isBedrockPi ? toBedrockNativeId(source, regionPrefix) : bare
          return `pi/${normalized}`
        }
        if (updates.models) {
          // Each model once: Best / Balanced / Fast may name the same model, and mapping Bedrock ids
          // to one inference scope turns its us. / eu. / global. variants into one id (PRV-08)
          const seen = new Set<string>()
          updates.models = updates.models
            .map(m => typeof m === 'string' ? toPiModelId(m) : { ...m, id: toPiModelId(m.id) })
            .filter(m => {
              const id = typeof m === 'string' ? m : m.id
              if (seen.has(id)) return false
              seen.add(id)
              return true
            })
        }
        if (updates.defaultModel) {
          updates.defaultModel = toPiModelId(updates.defaultModel)
        }
      }

      const pendingConnection: LlmConnection = {
        ...connection,
        ...updates,
      }

      if (pendingConnection.providerType === 'pi') {
        const modelIds = (pendingConnection.models ?? []).map(m => typeof m === 'string' ? m : m.id)
        deps.platform.logger?.info('Pi setup pending connection snapshot', {
          slug: pendingConnection.slug,
          piAuthProvider: pendingConnection.piAuthProvider,
          modelSelectionMode: pendingConnection.modelSelectionMode,
          defaultModel: pendingConnection.defaultModel,
          modelCount: modelIds.length,
          modelsFirst5: modelIds.slice(0, 5),
          setupModelCount: setup.models?.length,
          setupDefaultModel: setup.defaultModel,
        })
      }

      if (pendingConnection.providerType === 'pi' && pendingConnection.piAuthProvider && !pendingConnection.modelSelectionMode) {
        const inferredMode = setup.models?.length
          ? 'userDefined3Tier'
          : 'automaticallySyncedFromProvider'
        pendingConnection.modelSelectionMode = inferredMode
        updates.modelSelectionMode = inferredMode
      }

      if (updates.models && updates.models.length > 0) {
        const validation = validateModelList(updates.models, pendingConnection.defaultModel)
        if (!validation.valid) {
          return { success: false, error: validation.error }
        }
        if (validation.resolvedDefaultModel) {
          pendingConnection.defaultModel = validation.resolvedDefaultModel
          updates.defaultModel = validation.resolvedDefaultModel
        }
      }

      if (isCompatProvider(pendingConnection.providerType) && !pendingConnection.defaultModel) {
        return { success: false, error: 'Default model is required for compatible endpoints.' }
      }

      if (isNewConnection) {
        const added = addLlmConnection(pendingConnection)
        if (!added) {
          deps.platform.logger?.error(`Failed to persist LLM connection: ${setup.slug} (config may be inaccessible)`)
          return { success: false, error: 'Failed to save connection. Check server logs for details.' }
        }
        deps.platform.logger?.info(`Created LLM connection: ${setup.slug}`)
      } else if (Object.keys(updates).length > 0) {
        const updated = updateLlmConnection(setup.slug, updates)
        if (!updated) {
          deps.platform.logger?.error(`Failed to update LLM connection: ${setup.slug}`)
          return { success: false, error: 'Failed to update connection. Check server logs for details.' }
        }
        deps.platform.logger?.info(`Updated LLM connection settings: ${setup.slug}`)
      }

      // Store credential if provided (skip masked placeholders from GET_API_KEY)
      const isMasked = isMaskedApiKey(setup.credential)
      // A profile that uses another profile's sign-in (PRV-03) gets its own copy before a new
      // API key or IAM keys are written, so editing it never changes the profile it came from.
      // OAuth re-auth keeps the shared sign-in: one refresh token, never two copies of it.
      if (!isNewConnection && connection.credentialsFrom && pendingConnection.authType !== 'oauth'
        && ((setup.credential && !isMasked) || setup.iamCredentials || setup.vertexCredentialsJson?.trim() || servicePrincipal)) {
        await detachLlmProfileCredentials(setup.slug)
      }
      // Another provider than before, and no key sent (a masked one means "the saved key"): the saved key belongs to the
      // provider before, so it goes, or the next chat would send it to the new one
      if (!isNewConnection && !setup.credential && isOtherProvider(connection, pendingConnection)) {
        if (connection.credentialsFrom) updateLlmConnection(setup.slug, { credentialsFrom: undefined })
        await manager.deleteLlmApiKey(setup.slug)
      }
      if (setup.credential && !isMasked) {
        const authType = pendingConnection.authType
        if (authType === 'oauth') {
          if (await storeSetupOAuthToken(manager, setup.slug, setup.credential)) {
            deps.platform.logger?.info('Saved OAuth access token to LLM connection')
          }
        } else {
          await manager.setLlmApiKey(setup.slug, setup.credential)
          deps.platform.logger?.info('Saved API key to LLM connection')
        }
      }

      // Vertex AI credentials JSON (PRV-01) — in the credential store, never in config.json
      if (catalogSetup?.ok && catalogSetup.updates.vertex && setup.vertexCredentialsJson?.trim()) {
        await manager.setLlmServiceAccount(setup.slug, {
          serviceAccountJson: setup.vertexCredentialsJson.trim(),
          projectId: catalogSetup.updates.vertex.projectId,
          region: catalogSetup.updates.vertex.region,
        })
        deps.platform.logger?.info('Saved Vertex AI credentials to LLM connection')
      }

      // Microsoft Foundry's service principal (RUN-23) — in the credential store, as its three fields
      if (catalogSetup?.ok && catalogSetup.updates.foundry?.auth === 'service_principal' && servicePrincipal) {
        await manager.setLlmServiceAccount(setup.slug, { serviceAccountJson: JSON.stringify(servicePrincipal) })
        deps.platform.logger?.info('Saved a Microsoft Foundry service principal to LLM connection')
      }

      // Pi+Bedrock IAM credentials — stored separately from API keys
      if (setup.iamCredentials) {
        await manager.setLlmIamCredentials(setup.slug, {
          ...setup.iamCredentials,
          region: setup.awsRegion,
        })
        deps.platform.logger?.info('Saved IAM credentials to LLM connection')
      }

      // Set as default only if no default exists yet (first connection)
      if (!getDefaultLlmConnection()) {
        setDefaultLlmConnection(setup.slug)
        deps.platform.logger?.info(`Set default LLM connection: ${setup.slug}`)
      }

      // Fetch available models before returning to the UI.
      // Always refresh for auto-synced connections (e.g. Copilot, Bedrock) — the static
      // catalog from setup is just a seed that needs replacing with live API data
      // filtered by the user's policy. For user-defined connections, only refresh
      // when no models were populated during setup.
      // Awaited so the model selector shows real available models immediately.
      const pendingModels = Array.isArray(pendingConnection.models) ? pendingConnection.models : []
      const isAutoSynced = pendingConnection.modelSelectionMode === 'automaticallySyncedFromProvider'
      if (!pendingModels.length || isAutoSynced) {
        try {
          await getModelRefreshService().refreshNow(setup.slug)
        } catch (err) {
          deps.platform.logger?.warn(`Model refresh after setup failed for ${setup.slug}: ${err instanceof Error ? err.message : err}`)
        }
      }

      // Reinitialize auth for the connection that was just created/updated,
      // not the global default (which may be a different connection).
      await sessionManager.reinitializeAuth(setup.slug)
      deps.platform.logger?.info('Reinitialized auth after LLM connection setup')

      // Clear "Setup later" flag now that user has configured a provider
      setSetupDeferred(false)

      connectionsChanged()
      return { success: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger?.error('Failed to setup LLM connection:', message)
      return { success: false, error: message }
    }
  })

  // Unified connection test — uses the agent factory to spawn a real agent subprocess
  // and validate credentials via runMiniCompletion(). Same code path as actual chat.
  server.handle(RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP, async (_ctx, params: import('@nexgile/shared/protocol').TestLlmConnectionParams): Promise<import('@nexgile/shared/protocol').TestLlmConnectionResult> => {
    const { provider, apiKey, baseUrl, model, piAuthProvider, customEndpoint, connectionSlug, providerPreset } = params
    const providerOptions = normalizeProviderOptions(params.providerOptions)
    // PRV-07: nor tests one
    const editionError = editionSetupError({ piAuthProvider, providerPreset, baseUrl, models: [model] })
    if (editionError) return { success: false, error: editionError }
    const catalogProvider = getCatalogProvider(providerPreset)
    const allowEmptyApiKey = !setupTestRequiresApiKey(baseUrl) || (!!catalogProvider && catalogProvider.apiKey !== 'required')

    // The edit form echoes the stored key back as the GET_API_KEY placeholder;
    // resolve it to the real credential instead of testing the bullets (OSS #1048).
    const keyResolution = await resolveSetupTestApiKey(
      { apiKey, connectionSlug, allowEmptyApiKey },
      (slug) => getCredentialManager().getLlmApiKey(slug),
    )
    if (!keyResolution.ok) {
      return { success: false, error: keyResolution.error }
    }
    if (keyResolution.source === 'stored') {
      deps.platform.logger?.info(`[testLlmConnectionSetup] Using the stored API key of ${connectionSlug}`)
    }
    const trimmedKey = keyResolution.apiKey

    const setupValidation = validateSetupTestInput({ provider, baseUrl, piAuthProvider })
    if (!setupValidation.valid) {
      return { success: false, error: setupValidation.error }
    }

    const hint = resolveSetupTestConnectionHint({ provider, baseUrl, piAuthProvider, customEndpoint })
    deps.platform.logger?.info(`[testLlmConnectionSetup] Testing: provider=${provider}${piAuthProvider ? ` piAuth=${piAuthProvider}` : ''}${baseUrl ? ` baseUrl=${baseUrl}` : ''} hasCustomEndpoint=${!!customEndpoint} hintProvider=${hint.providerType}`)

    const startedAt = Date.now()
    try {
      const testModel = model || getDefaultModelForConnection(provider, piAuthProvider)
      deps.platform.logger?.info(`[testLlmConnectionSetup] Resolved model: ${testModel}`)
      const result = await testBackendConnection({
        provider,
        apiKey: trimmedKey,
        allowEmptyApiKey,
        model: testModel,
        baseUrl,
        timeoutMs: SETUP_CONNECTION_TEST_TIMEOUT_MS,
        hostRuntime: buildBackendHostRuntimeContext(deps.platform),
        connection: providerOptions ? { ...hint, providerOptions } : hint,
      })
      const elapsed = Date.now() - startedAt

      if (!result.success) {
        deps.platform.logger?.info(`[testLlmConnectionSetup] Elapsed: ${elapsed}ms, success=false`)
        deps.platform.logger?.info(`[testLlmConnectionSetup] Raw error: ${(result.error || '').slice(0, 1000)}`)
        return { success: false, error: parseTestConnectionError(result.error || 'Unknown error') }
      }
      deps.platform.logger?.info(`[testLlmConnectionSetup] Elapsed: ${elapsed}ms, success=true`)
      return { success: true }
    } catch (error) {
      const elapsed = Date.now() - startedAt
      const msg = error instanceof Error ? error.message : String(error)
      deps.platform.logger?.info(`[testLlmConnectionSetup] Elapsed: ${elapsed}ms, threw: ${msg.slice(0, 1000)}`)
      return { success: false, error: parseTestConnectionError(msg) }
    }
  })

  // ============================================================
  // Pi Provider Discovery (main process only — Pi SDK can't run in renderer)
  // ============================================================

  server.handle(RPC_CHANNELS.pi.GET_API_KEY_PROVIDERS, async () => {
    const { getPiApiKeyProviders } = await import('@nexgile/shared/config')
    return getPiApiKeyProviders()
  })

  server.handle(RPC_CHANNELS.pi.GET_PROVIDER_BASE_URL, async (_ctx, provider: string) => {
    const { getPiProviderBaseUrl } = await import('@nexgile/shared/config')
    return getPiProviderBaseUrl(provider)
  })

  // Refresh models (PRV-01): a catalog provider's own model list, fetched here so the
  // renderer is not subject to CORS and never needs the stored key.
  server.handle(RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS, async (_ctx, params: ListProviderModelsParams): Promise<ListProviderModelsResult> => {
    const provider = getCatalogProvider(params.providerPreset)
    if (!provider || provider.models.kind !== 'fetch') {
      return { success: false, error: 'This provider has no model list to refresh.' }
    }
    let apiKey = params.apiKey?.trim() ?? ''
    if (isMaskedApiKey(apiKey)) {
      apiKey = (params.connectionSlug ? await getCredentialManager().getLlmApiKey(params.connectionSlug) : null) ?? ''
    }
    if (provider.apiKey === 'required' && !apiKey) {
      return { success: false, error: `Enter your ${provider.keyName ?? provider.label} API key first.` }
    }
    try {
      const models = await fetchCatalogProviderModels(provider, { baseUrl: params.baseUrl, apiKey })
      return { success: true, models }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      deps.platform.logger?.warn(`[listProviderModels] ${provider.id}: ${message}`)
      return { success: false, error: parseTestConnectionError(message) }
    }
  })

  // PRV-06: Codex rate limits (ChatGPT sign-in) or the OpenRouter / Requesty balance
  server.handle(RPC_CHANNELS.llmConnections.GET_USAGE, async (_ctx, slug: string): Promise<ProviderUsageResult> => {
    const manager = getCredentialManager()
    const result = await getConnectionUsage(slug, {
      getConnection: getLlmConnection,
      getApiKey: (s) => manager.getLlmApiKey(s),
      getOAuth: (s) => manager.getLlmOAuth(s),
      setOAuth: (s, credentials) => manager.setLlmOAuth(s, credentials),
      refreshChatGptTokens: async (refreshToken) => {
        const { refreshChatGptTokens } = await import('@nexgile/shared/auth')
        return refreshChatGptTokens(refreshToken)
      },
      chatGptBackendUrl: process.env.NEXGILE_CHATGPT_BACKEND_URL,
    })
    if (!result.ok && result.code !== 'unsupported') {
      deps.platform.logger?.warn(`[getUsage] ${slug}: ${result.code}${result.status ? ` ${result.status}` : ''}`)
    }
    return result
  })

  server.handle(RPC_CHANNELS.pi.GET_PROVIDER_MODELS, async (_ctx, provider: string) => {
    // PRV-01 static registries (SambaNova, Qwen Code, Claude on Vertex): same shape as the Pi catalog
    const staticModels = catalogStaticPickerModels(provider)
    if (staticModels.length > 0) {
      return {
        models: staticModels.map(m => ({
          id: m.id,
          name: m.id,
          costInput: m.inputPrice,
          costOutput: m.outputPrice,
          contextWindow: m.contextWindow,
          reasoning: !!m.reasoning,
        })),
        totalCount: staticModels.length,
      }
    }
    const { getPiCatalogModels } = await import('@nexgile/shared/config')
    try {
      const { filterModelsForEdition, isProviderExcludedInEdition } = await import('@nexgile/shared/config/taa')
      // PRV-07: a TAA build lists no Chinese-domiciled provider's models, and no Chinese-origin model of any catalog
      const models = isProviderExcludedInEdition(provider) ? [] : filterModelsForEdition(getPiCatalogModels(provider))
      const sorted = [...models].sort((a, b) => b.cost.output - a.cost.output || b.cost.input - a.cost.input)
      return {
        models: sorted.map(m => ({
          id: m.id.startsWith('pi/') ? m.id : `pi/${m.id}`,
          name: m.name,
          costInput: m.cost.input,
          costOutput: m.cost.output,
          contextWindow: m.contextWindow,
          reasoning: m.reasoning,
        })),
        totalCount: models.length,
      }
    } catch {
      return { models: [], totalCount: 0 }
    }
  })

  // ============================================================
  // LLM Connections (provider configurations)
  // ============================================================

  // List all LLM connections (includes built-in and custom)
  // PRV-07: a TAA build lists no Chinese-origin model a standard build may have saved
  server.handle(RPC_CHANNELS.llmConnections.LIST, async (): Promise<LlmConnection[]> => {
    return getLlmConnections().map(conn => connectionForEdition(conn))
  })

  // List all LLM connections with authentication status
  server.handle(RPC_CHANNELS.llmConnections.LIST_WITH_STATUS, async (): Promise<LlmConnectionWithStatus[]> => {
    const connections = getLlmConnections()
    const credentialManager = getCredentialManager()
    const defaultSlug = getDefaultLlmConnection()

    return Promise.all(connections.map(async (conn): Promise<LlmConnectionWithStatus> => {
      // Check if credentials exist for this connection
      const hasCredentials = await credentialManager.hasLlmCredentials(conn.slug, conn.authType)
      return {
        ...connectionForEdition(conn),
        isAuthenticated: conn.authType === 'none' || hasCredentials,
        isDefault: conn.slug === defaultSlug,
      }
    }))
  })

  // Get a specific LLM connection by slug
  server.handle(RPC_CHANNELS.llmConnections.GET, async (_ctx, slug: string): Promise<LlmConnection | null> => {
    const connection = getLlmConnection(slug)
    return connection ? connectionForEdition(connection) : null
  })

  // Get stored API key for an LLM connection (masked — for edit form display only)
  server.handle(RPC_CHANNELS.llmConnections.GET_API_KEY, async (_ctx, slug: string): Promise<string | null> => {
    const manager = getCredentialManager()
    const key = await manager.getLlmApiKey(slug)
    if (!key) return null
    // Provider prefix + mask + last four; the test handler resolves this back by slug
    return maskApiKey(key)
  })

  // Save (create or update) an LLM connection
  // If connection.slug exists and is found, updates it; otherwise creates new
  server.handle(RPC_CHANNELS.llmConnections.SAVE, async (_ctx, connection: LlmConnection): Promise<{ success: boolean; error?: string; code?: ProfileErrorCode }> => {
    try {
      // PRV-07: a TAA build saves no connection to a provider or model it leaves out
      const editionError = editionSetupError({ ...connection, models: [connection.defaultModel, ...(connection.models ?? [])] })
      if (editionError) return { success: false, error: editionError }
      // Check if this is an update or create
      const existing = getLlmConnection(connection.slug)
      if (existing) {
        // A rename must keep names non-empty and unique (PRV-03)
        if (connection.name !== existing.name) {
          const nameError = validateProfileName(connection.name ?? '', getLlmConnections(), connection.slug)
          if (nameError) return { success: false, error: PROFILE_ERROR_MESSAGES[nameError], code: nameError }
          connection = { ...connection, name: connection.name.trim() }
        }
        // Update existing connection (can't change slug)
        const { slug: _slug, ...updates } = connection
        const success = updateLlmConnection(connection.slug, updates)
        if (!success) {
          return { success: false, error: 'Failed to update connection' }
        }
      } else {
        // Create new connection
        const success = addLlmConnection(connection)
        if (!success) {
          return { success: false, error: 'Connection with this slug already exists' }
        }
      }
      deps.platform.logger?.info(`LLM connection saved: ${connection.slug}`)
      // Push runtime updates (e.g. supportsImages toggle) to live sessions on
      // this connection. Detached so SAVE doesn't block on the per-session
      // 15s `update_runtime_config` timeout when subprocesses are slow or
      // wedged. SessionManager serializes the refresh with the next send via
      // its per-session mutex, and the lazy `getOrCreateAgent` refresh remains
      // the correctness backstop if the detached push fails.
      sessionManager.refreshConnectionRuntime(connection.slug).catch(error => {
        deps.platform.logger?.warn(
          `Detached runtime push failed for ${connection.slug}: ${error instanceof Error ? error.message : error}`,
        )
      })
      // Reinitialize auth if the saved connection is the current default
      // (updates env vars and summarization model override)
      const defaultSlug = getDefaultLlmConnection()
      if (defaultSlug === connection.slug) {
        await sessionManager.reinitializeAuth()
      }
      await sessionManager.refreshDefaultSessionModels()
      pushTyped(server, RPC_CHANNELS.llmConnections.CHANGED, { to: 'all' })
      connectionsChanged()
      return { success: true }
    } catch (error) {
      deps.platform.logger?.error('Failed to save LLM connection:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // Delete an LLM connection (profile). The only profile is never deleted (PRV-03).
  server.handle(RPC_CHANNELS.llmConnections.DELETE, async (_ctx, slug: string): Promise<{ success: boolean; error?: string; code?: ProfileErrorCode }> => {
    try {
      const connection = getLlmConnection(slug)
      if (!connection) {
        return { success: false, error: 'Connection not found', code: 'profileNotFound' }
      }
      // Read before the delete, which can move the default to another profile
      const wasDefault = getDefaultLlmConnection() === slug
      // deleteLlmProfile refuses the only profile and hands a shared sign-in to the profiles using it
      const result = await deleteLlmProfile(slug)
      if (!result.success) {
        return { success: false, error: PROFILE_ERROR_MESSAGES[result.code], code: result.code }
      }
      const success = true
      if (success) {
        // Stop any periodic model refresh timer for this connection
        getModelRefreshService().stopConnection(slug)
        // Also delete associated credentials
        await deleteConnectionCredentials(getCredentialManager(), connection, wasDefault)
        const changedProjects = recoverProjectConnections(slug)
        await deps.sessionManager.recoverRemovedConnection(slug)
        await deps.sessionManager.refreshDefaultSessionModels()
        for (const event of changedProjects) {
          const workspace = getWorkspaceOrThrow(event.workspaceId)
          pushTyped(server, RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId: event.workspaceId }, event.workspaceId, loadWorkspaceProjects(workspace.rootPath))
          pushTyped(server, RPC_CHANNELS.threads.CHANGED, { to: 'workspace', workspaceId: event.workspaceId }, event)
        }
        pushTyped(server, RPC_CHANNELS.llmConnections.CHANGED, { to: 'all' })
        connectionsChanged()
        deps.platform.logger?.info(`LLM connection deleted: ${slug}`)
      }
      return { success }
    } catch (error) {
      deps.platform.logger?.error('Failed to delete LLM connection:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // Add a profile (PRV-03): a copy of an existing one with a new name, using its sign-in
  server.handle(RPC_CHANNELS.llmConnections.DUPLICATE, async (_ctx, sourceSlug: string, name: string): Promise<{ success: boolean; slug?: string; error?: string; code?: ProfileErrorCode }> => {
    try {
      const profile = duplicateLlmConnection(sourceSlug, name)
      deps.platform.logger?.info(`LLM profile added: ${profile.slug} (from ${sourceSlug})`)
      return { success: true, slug: profile.slug }
    } catch (error) {
      if (error instanceof ProfileError) return { success: false, error: error.message, code: error.code }
      deps.platform.logger?.error('Failed to add LLM profile:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // Test an LLM connection (validate credentials and connectivity with actual API call)
  server.handle(RPC_CHANNELS.llmConnections.TEST, async (_ctx, slug: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const result = await validateStoredBackendConnection({
        slug,
        hostRuntime: buildBackendHostRuntimeContext(deps.platform),
        timeoutMs: SETUP_CONNECTION_TEST_TIMEOUT_MS,
      })

      if (!result.success) {
        if (!result.unparsed) return { success: false, error: result.error }
        deps.platform.logger?.info(`[LLM_CONNECTION_TEST] ${slug} failed: ${(result.error || '').slice(0, 1000)}`)
        return { success: false, error: parseTestConnectionError(result.error || 'Unknown error') }
      }

      touchLlmConnection(slug)

      if (result.shouldRefreshModels) {
        refreshModelsInBackground(slug, 'validation')
      }

      deps.platform.logger?.info(`LLM connection validated: ${slug}`)
      return { success: true }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      deps.platform.logger?.info(`[LLM_CONNECTION_TEST] Error for ${slug}: ${msg.slice(0, 500)}`)
      const { parseValidationError } = await import('@nexgile/shared/config')
      return { success: false, error: parseValidationError(msg) }
    }
  })

  // Set global default LLM connection
  server.handle(RPC_CHANNELS.llmConnections.SET_DEFAULT, async (_ctx, slug: string): Promise<{ success: boolean; error?: string }> => {
    try {
      // PRV-07: nor makes one the default
      const target = getLlmConnection(slug)
      const editionError = target ? editionSetupError(target) : null
      if (editionError) return { success: false, error: editionError }
      const manager = getCredentialManager()
      const previousSlug = getDefaultLlmConnection()
      const previous = previousSlug ? getLlmConnection(previousSlug) : null
      const previousUsedSlot = previous ? await usesLegacyClaudeOAuthSlot(manager, previous.slug) : false
      const success = setDefaultLlmConnection(slug)
      if (success) {
        await releaseLegacyClaudeSlot(manager, previous, previousUsedSlot, slug)
        deps.platform.logger?.info(`Global default LLM connection set to: ${slug}`)
        // Choosing a default is a choice too (COW-04): the next new chat starts on it, with its own
        // model and effort, rather than on the connection a chat used last
        rememberLastSessionChoice({ llmConnection: slug })
        // Reinitialize auth so env vars and summarization model override match the new default
        await sessionManager.reinitializeAuth()
        await sessionManager.refreshDefaultSessionModels()
        pushTyped(server, RPC_CHANNELS.llmConnections.CHANGED, { to: 'all' })
        connectionsChanged()
      }
      return { success, error: success ? undefined : 'Connection not found' }
    } catch (error) {
      deps.platform.logger?.error('Failed to set default LLM connection:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // Set workspace default LLM connection
  server.handle(RPC_CHANNELS.llmConnections.SET_WORKSPACE_DEFAULT, async (_ctx, workspaceId: string, slug: string | null): Promise<{ success: boolean; error?: string }> => {
    try {
      const workspace = getWorkspaceOrThrow(workspaceId)

      // Validate connection exists if setting (not clearing)
      if (slug) {
        const connection = getLlmConnection(slug)
        if (!connection) {
          return { success: false, error: 'Connection not found' }
        }
        const editionError = editionSetupError(connection)
        if (editionError) return { success: false, error: editionError }
      }

      const { loadWorkspaceConfig, saveWorkspaceConfig } = await import('@nexgile/shared/workspaces')
      const config = loadWorkspaceConfig(workspace.rootPath)
      if (!config) {
        return { success: false, error: 'Failed to load workspace config' }
      }

      // Update workspace defaults
      config.defaults = config.defaults || {}
      if (slug) {
        config.defaults.defaultLlmConnection = slug
      } else {
        delete config.defaults.defaultLlmConnection
      }

      saveWorkspaceConfig(workspace.rootPath, config)
      await sessionManager.refreshDefaultSessionModels(undefined, workspaceId)
      pushTyped(server, RPC_CHANNELS.llmConnections.CHANGED, { to: 'all' })
      connectionsChanged()
      deps.platform.logger?.info(`Workspace ${workspaceId} default LLM connection set to: ${slug}`)
      return { success: true }
    } catch (error) {
      deps.platform.logger?.error('Failed to set workspace default LLM connection:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // Refresh available models for a connection (dynamic model discovery)
  server.handle(RPC_CHANNELS.llmConnections.REFRESH_MODELS, async (_ctx, slug: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const connection = getLlmConnection(slug)
      if (!connection) {
        return { success: false, error: 'Connection not found' }
      }

      // Refresh Models in Model Settings (PRV-04-16): a failed fetch is an error, not "refreshed"
      const fetchError = await getModelRefreshService().refreshNow(slug)
      if (fetchError) return { success: false, error: fetchError }
      return { success: true }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger?.error(`Failed to refresh models for ${slug}: ${msg}`)
      return { success: false, error: msg }
    }
  })

  // ============================================================
  // ChatGPT OAuth (for Codex chatgptAuthTokens mode)
  // Server-owned: prepare + exchange happen here, browser + callback on client.
  // ============================================================

  interface PendingChatGptFlow {
    flowId: string
    state: string
    codeVerifier: string
    connectionSlug: string
    ownerClientId: string
    createdAt: number
  }
  const pendingChatGptFlows = new Map<string, PendingChatGptFlow>()
  const CHATGPT_FLOW_TTL_MS = 5 * 60 * 1000

  function cleanupExpiredChatGptFlows() {
    const now = Date.now()
    for (const [state, flow] of pendingChatGptFlows) {
      if (now - flow.createdAt > CHATGPT_FLOW_TTL_MS) {
        pendingChatGptFlows.delete(state)
      }
    }
  }

  // chatgpt:startOAuth — prepare PKCE + auth URL, store flow, return to client
  server.handle(RPC_CHANNELS.chatgpt.START_OAUTH, async (ctx, connectionSlug: string): Promise<{
    authUrl: string
    state: string
    flowId: string
  }> => {
    cleanupExpiredChatGptFlows()
    const { prepareChatGptOAuth } = await import('@nexgile/shared/auth')

    const prepared = prepareChatGptOAuth()
    const flowId = randomUUID()

    pendingChatGptFlows.set(prepared.state, {
      flowId,
      state: prepared.state,
      codeVerifier: prepared.codeVerifier,
      connectionSlug,
      ownerClientId: ctx.clientId,
      createdAt: Date.now(),
    })

    deps.platform.logger?.info(`[ChatGPT OAuth] Flow started for ${connectionSlug} (flow=${flowId})`)
    return { authUrl: prepared.authUrl, state: prepared.state, flowId }
  })

  /** Exchanges a pending flow's code for tokens and stores them (both completion channels). */
  async function completeChatGptFlow(flow: PendingChatGptFlow, code: string): Promise<{ success: boolean; error?: string }> {
    const { state } = flow
    try {
      const { exchangeChatGptTokens } = await import('@nexgile/shared/auth')
      const credentialManager = getCredentialManager()

      const tokens = await exchangeChatGptTokens(code, flow.codeVerifier)

      await credentialManager.setLlmOAuth(flow.connectionSlug, {
        accessToken: tokens.accessToken,
        idToken: tokens.idToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
      })

      pendingChatGptFlows.delete(state)
      deps.platform.logger?.info(`[ChatGPT OAuth] Flow complete for ${flow.connectionSlug}`)
      refreshModelsInBackground(flow.connectionSlug, 'ChatGPT auth')
      return { success: true }
    } catch (error) {
      pendingChatGptFlows.delete(state)
      deps.platform.logger?.error('[ChatGPT OAuth] Token exchange failed:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Token exchange failed',
      }
    }
  }

  // chatgpt:completeOAuth — exchange code for tokens and store credentials
  server.handle(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH, async (ctx, args: {
    flowId: string
    code: string
    state: string
  }): Promise<{ success: boolean; error?: string }> => {
    const { flowId, code, state } = args
    const flow = pendingChatGptFlows.get(state)

    if (!flow) throw new Error('Unknown or expired ChatGPT OAuth flow')
    if (flow.flowId !== flowId) throw new Error('Flow ID mismatch')
    if (flow.ownerClientId !== ctx.clientId) throw new Error('OAuth flow owned by different client')
    if (Date.now() - flow.createdAt > CHATGPT_FLOW_TTL_MS) {
      pendingChatGptFlows.delete(state)
      throw new Error('ChatGPT OAuth flow expired')
    }
    return completeChatGptFlow(flow, code)
  })

  // chatgpt:completeOAuthFromUrl (RUN-11 step 6) — the cloud's flow: the browser cannot reach the registered
  // localhost redirect, so the person pastes the address it ended on. The flow is found by its id, so a pasted
  // address of another sign-in (another state) is refused rather than completing it.
  server.handle(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, async (ctx, flowId: string, pastedUrl: string): Promise<{ success: boolean; error?: string }> => {
    cleanupExpiredChatGptFlows()
    const flow = typeof flowId === 'string' ? [...pendingChatGptFlows.values()].find(f => f.flowId === flowId) : undefined
    if (!flow) throw new Error('Unknown or expired ChatGPT OAuth flow')
    if (flow.ownerClientId !== ctx.clientId) throw new Error('OAuth flow owned by different client')
    const { parseChatGptCallbackUrl } = await import('@nexgile/shared/auth')
    const parsed = parseChatGptCallbackUrl(pastedUrl)
    if (!parsed.ok) {
      return {
        success: false,
        error: parsed.reason === 'denied'
          ? 'The sign-in was cancelled or refused. Start again.'
          : 'Paste the whole address from the browser\'s address bar: it starts with http://localhost:1455/auth/callback and holds a code.',
      }
    }
    if (parsed.state !== flow.state) throw new Error('ChatGPT OAuth state mismatch: this address belongs to another sign-in. Start again.')
    return completeChatGptFlow(flow, parsed.code)
  })

  // Cancel ongoing ChatGPT OAuth flow
  server.handle(RPC_CHANNELS.chatgpt.CANCEL_OAUTH, async (ctx, args?: { state?: string }): Promise<{ success: boolean }> => {
    if (args?.state) {
      const flow = pendingChatGptFlows.get(args.state)
      if (flow && flow.ownerClientId === ctx.clientId) {
        pendingChatGptFlows.delete(args.state)
        deps.platform.logger?.info(`[ChatGPT OAuth] Flow cancelled for ${flow.connectionSlug}`)
      }
    }
    return { success: true }
  })

  // Get ChatGPT authentication status
  server.handle(RPC_CHANNELS.chatgpt.GET_AUTH_STATUS, async (_ctx, connectionSlug: string): Promise<{
    authenticated: boolean
    expiresAt?: number
    hasRefreshToken?: boolean
  }> => {
    try {
      const credentialManager = getCredentialManager()
      const creds = await credentialManager.getLlmOAuth(connectionSlug)

      if (!creds) {
        return { authenticated: false }
      }

      // Check if expired (with 5-minute buffer)
      const isExpired = creds.expiresAt && Date.now() > creds.expiresAt - 5 * 60 * 1000

      return {
        authenticated: !isExpired || !!creds.refreshToken, // Can refresh if has refresh token
        expiresAt: creds.expiresAt,
        hasRefreshToken: !!creds.refreshToken,
      }
    } catch (error) {
      deps.platform.logger?.error('Failed to get ChatGPT auth status:', error)
      return { authenticated: false }
    }
  })

  // Logout from ChatGPT (clear stored tokens)
  server.handle(RPC_CHANNELS.chatgpt.LOGOUT, async (_ctx, connectionSlug: string): Promise<{ success: boolean }> => {
    try {
      const credentialManager = getCredentialManager()
      await credentialManager.deleteLlmCredentials(connectionSlug)
      deps.platform.logger?.info('ChatGPT credentials cleared')
      return { success: true }
    } catch (error) {
      deps.platform.logger?.error('Failed to clear ChatGPT credentials:', error)
      return { success: false }
    }
  })

  // ============================================================
  // GitHub Copilot OAuth
  // ============================================================

  // Start GitHub Copilot OAuth flow (device flow via Pi SDK)
  server.handle(RPC_CHANNELS.copilot.START_OAUTH, async (ctx, connectionSlug: string): Promise<{
    success: boolean
    error?: string
  }> => {
    // Cancel this client's previous in-flight flow (another client's goes on)
    cancelCopilotOAuthForClient(ctx.clientId)
    const abort = new AbortController()
    copilotOAuthAborts.set(ctx.clientId, abort)
    try {
      const { loginGitHubCopilot } = await import('@nexgile/shared/auth')
      const credentialManager = getCredentialManager()

      deps.platform.logger?.info(`Starting GitHub Copilot OAuth device flow for connection: ${connectionSlug}`)

      // App-owned login flow (pi-ai 0.81.x no longer exports one) — handles the
      // device code flow AND the critical Copilot token exchange that determines
      // the correct API endpoint for the user's subscription tier via proxy-ep.
      const credentials = await loginGitHubCopilot({
        onDeviceCode: ({ userCode, verificationUri }) => {
          deps.platform.logger?.info(`[GitHub OAuth] Device code: ${userCode}`)
          pushTyped(server, RPC_CHANNELS.copilot.DEVICE_CODE, { to: 'client', clientId: ctx.clientId }, {
            userCode,
            verificationUri,
          })
          // Open GitHub device code page on the client's machine
          server.invokeClient(ctx.clientId, CLIENT_OPEN_EXTERNAL, verificationUri).catch(err => {
            deps.platform.logger?.warn(`Failed to open browser for GitHub OAuth: ${err}`)
          })
        },
        onProgress: (message) => {
          deps.platform.logger?.info(`[GitHub OAuth] ${message}`)
        },
        signal: abort.signal,
      })

      // Store the full OAuth credential:
      // - accessToken = Copilot API token (contains proxy-ep for correct endpoint)
      // - refreshToken = GitHub access token (used to refresh the Copilot token)
      // - expiresAt = Copilot token expiry (short-lived, ~1 hour)
      await credentialManager.setLlmOAuth(connectionSlug, {
        accessToken: credentials.access,
        refreshToken: credentials.refresh,
        expiresAt: credentials.expires,
      })

      deps.platform.logger?.info('GitHub Copilot OAuth completed successfully')
      refreshModelsInBackground(connectionSlug, 'Copilot auth')
      return { success: true }
    } catch (error) {
      deps.platform.logger?.error('GitHub Copilot OAuth failed:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'OAuth authentication failed',
      }
    } finally {
      if (copilotOAuthAborts.get(ctx.clientId) === abort) copilotOAuthAborts.delete(ctx.clientId)
    }
  })

  // Cancel ongoing GitHub OAuth flow
  server.handle(RPC_CHANNELS.copilot.CANCEL_OAUTH, async (ctx): Promise<{ success: boolean }> => {
    if (cancelCopilotOAuthForClient(ctx.clientId)) deps.platform.logger?.info('GitHub Copilot OAuth cancelled')
    return { success: true }
  })

  // Get GitHub Copilot authentication status
  server.handle(RPC_CHANNELS.copilot.GET_AUTH_STATUS, async (_ctx, connectionSlug: string): Promise<{
    authenticated: boolean
  }> => {
    try {
      const credentialManager = getCredentialManager()
      const creds = await credentialManager.getLlmOAuth(connectionSlug)

      return {
        authenticated: !!creds?.accessToken,
      }
    } catch (error) {
      deps.platform.logger?.error('Failed to get GitHub auth status:', error)
      return { authenticated: false }
    }
  })

  // Logout from Copilot (clear stored tokens)
  server.handle(RPC_CHANNELS.copilot.LOGOUT, async (_ctx, connectionSlug: string): Promise<{ success: boolean }> => {
    try {
      const credentialManager = getCredentialManager()
      await credentialManager.deleteLlmCredentials(connectionSlug)
      deps.platform.logger?.info('Copilot credentials cleared')
      return { success: true }
    } catch (error) {
      deps.platform.logger?.error('Failed to clear Copilot credentials:', error)
      return { success: false }
    }
  })
}
