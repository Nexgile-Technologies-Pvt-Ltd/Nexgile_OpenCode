import type { AgentProvider, LlmAuthType } from '@nexgile/shared/agent/backend'
import { extraCommandEnvKey } from '@nexgile/shared/agent/extra-env'
import { getAgentKeyBroker } from '@nexgile/shared/agent/key-broker'
import { isCompatProvider, modelSupportsImages, toCustomEndpointModel, type LlmConnection } from '@nexgile/shared/config'
import type { FileAttachment, SentAttachment } from '@nexgile/shared/protocol'

export interface BackendRuntimeSignatureInput {
  connection: LlmConnection | null
  provider: AgentProvider
  authType?: LlmAuthType
  resolvedModel: string
}

export interface ModelAttachmentFilterResult {
  /** Attachments safe to pass to the model, or undefined when none remain. */
  attachments?: FileAttachment[]
  /** Image attachments intentionally omitted from the model payload. */
  omittedImages: FileAttachment[]
}

function definedObject<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined))
}

function normalizeCustomModels(connection: LlmConnection): Array<Record<string, unknown>> {
  return (connection.models ?? [])
    .map(model => {
      const entry = toCustomEndpointModel(model)
      return typeof entry === 'string' ? { id: entry } : definedObject({ ...entry })
    })
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
}

/**
 * Build a stable signature over the fields that the `update_runtime_config`
 * IPC envelope cannot safely propagate to a live subprocess. When this
 * signature drifts, the in-place refresh path must be skipped in favour of
 * a clean dispose + recreate so the new auth/provider routing actually takes
 * effect.
 *
 * Concretely, `update_runtime_config` (see `pi-agent.ts:requestRuntimeConfigUpdate`
 * and the matching handler at `pi-agent-server/src/index.ts:handleUpdateRuntimeConfig`)
 * carries `model, providerType, authType, baseUrl, customEndpoint, customModels` —
 * but NOT `piAuthProvider`, and switching `slug`/`providerType`/`authType` mid-life
 * pulls in credential routing and provider-registry state the subprocess doesn't
 * fully reset on a runtime update.
 */
export function buildRestartRequiredSignature(input: BackendRuntimeSignatureInput): string {
  const { connection, provider, authType } = input
  return JSON.stringify(definedObject({
    provider,
    authType,
    slug: connection?.slug,
    providerType: connection?.providerType,
    piAuthProvider: connection?.piAuthProvider,
    // Provider-specific options (PRV-02) go to the subprocess at init (and into its env)
    providerOptions: connection?.providerOptions,
    // Profile model settings the Pi subprocess applies (PRV-04). The reasoning effort only
    // picks a new session's level, and prices are applied by the host, so neither restarts.
    modelSettings: connection && provider === 'pi' ? piSubprocessModelSettings(connection.modelSettings) : undefined,
    // The extra variables for commands (the cloud runner's workspace secrets, RUN-04) go into the agent
    // process's environment at its start; none on the desktop, so its signature is unchanged there.
    commandEnv: extraCommandEnvKey(),
    // An endpoint without a key is reached through the cloud's key proxy only while budgets in money are kept (CTL-1), a model without a key has a price (AUT-5) or a rule for messages holds (CTL-13)
    counted: connection?.authType === 'none' && getAgentKeyBroker()?.keyless?.() ? true : undefined,
  }))
}

/** The part of a profile's model settings the Pi subprocess reads at init. */
function piSubprocessModelSettings(settings: LlmConnection['modelSettings']): Record<string, unknown> | undefined {
  if (!settings) return undefined
  const info = settings.customModelInfo
  const shape = definedObject({
    temperature: settings.temperature,
    verbosity: settings.verbosity,
    rateLimitSeconds: settings.rateLimitSeconds,
    contextWindow: info?.contextWindow,
    maxTokens: info?.maxTokens,
    supportsImages: info?.supportsImages,
  })
  return Object.keys(shape).length > 0 ? shape : undefined
}

/**
 * Build a stable signature for config fields that affect an already-created
 * backend runtime. Metadata such as `lastUsedAt` is intentionally omitted.
 */
export function buildBackendRuntimeSignature(input: BackendRuntimeSignatureInput): string {
  const { connection, provider, authType, resolvedModel } = input

  const connectionShape = connection
    ? definedObject({
        slug: connection.slug,
        providerType: connection.providerType,
        authType: connection.authType,
        defaultModel: connection.defaultModel,
        providerOptions: connection.providerOptions,
        ...(isCompatProvider(connection.providerType)
          ? {
              baseUrl: connection.baseUrl,
              piAuthProvider: connection.piAuthProvider,
              customEndpoint: connection.customEndpoint
                ? definedObject({
                    api: connection.customEndpoint.api,
                    supportsImages: typeof connection.customEndpoint.supportsImages === 'boolean'
                      ? connection.customEndpoint.supportsImages
                      : undefined,
                    maxTokens: connection.customEndpoint.maxTokens,
                    headers: connection.customEndpoint.headers,
                    // LM Studio speculative decoding (PRV-01): sent with every request
                    draftModel: connection.customEndpoint.draftModel,
                    // OpenAI Compatible / Ollama options (PRV-02)
                    hostHeader: connection.customEndpoint.hostHeader,
                    reasoning: connection.customEndpoint.reasoning,
                    numCtx: connection.customEndpoint.numCtx,
                  })
                : undefined,
              models: normalizeCustomModels(connection),
            }
          : {}),
      })
    : null

  return JSON.stringify(definedObject({
    provider,
    authType,
    resolvedModel,
    connection: connectionShape,
  }))
}

/** Whether two such signatures differ in nothing but the model of the chat. */
export function differsInModelOnly(one: string, other: string): boolean {
  const withoutModel = (signature: string) => signature.replace(/"resolvedModel":"[^"]*",?/, '')
  return one !== other && withoutModel(one) === withoutModel(other)
}

export function isImageAttachment(attachment: Pick<FileAttachment, 'type' | 'mimeType'>): boolean {
  return attachment.type === 'image' || attachment.mimeType?.startsWith('image/') === true
}

/**
 * Enforce saved custom-endpoint image capability at send time. The session can
 * still persist/display image attachments, but they are not passed to text-only
 * models even if an older subprocess has stale vision-capable registry state.
 */
export function filterAttachmentsForModelInput(
  attachments: FileAttachment[] | undefined,
  connection: LlmConnection | null,
  modelId: string,
): ModelAttachmentFilterResult {
  if (!attachments?.length) return { attachments, omittedImages: [] }
  if (!connection || !isCompatProvider(connection.providerType)) return { attachments, omittedImages: [] }
  if (modelSupportsImages(connection, modelId)) return { attachments, omittedImages: [] }

  const modelAttachments: FileAttachment[] = []
  const omittedImages: FileAttachment[] = []

  for (const attachment of attachments) {
    if (isImageAttachment(attachment)) {
      omittedImages.push(attachment)
      // The agent is told that there is one, and where: it can still put it into the project, or read the words in it with a program
      const { base64: _, ...place } = attachment as FileAttachment & Partial<SentAttachment>
      if (place.storedPath) modelAttachments.push(place)
    } else {
      modelAttachments.push(attachment)
    }
  }

  return {
    attachments: modelAttachments.length > 0 ? modelAttachments : undefined,
    omittedImages,
  }
}
