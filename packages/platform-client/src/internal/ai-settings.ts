/**
 * WEB-17's organisation AI settings, the runner's side (PLT-15 reserved both parts for WEB-17):
 *
 * GET /internal/v1/runner/ai-settings   runner.aiSettings   the session token (PLT-15)
 *
 * The answer holds the organisation's connections whose scope includes the runner's workspace (the workspace comes
 * from the credential), each with its key decrypted for this answer only, and the organisation's policies. `version`
 * is the organisation's `aiSettingsVersion`, which the heartbeat answer carries too: a runner fetches again when it
 * differs from the version it applied. platform-api never caches or logs the answer.
 *
 * A connection's `slug` is the one the runner gives it in the workspace: `org-` and the organisation's slug. ACC-5: a
 * Specs agent workspace of an organisation that uses Nexgile's own model also gets `org-platform-default` (a slug
 * organisations cannot take), with the platform's key; never as the policy's default connection.
 * `policy` has only the keys the organisation manages (a key left out is not managed); `defaultConnectionSlug` is
 * already `org-<slug>`, and only when that connection is in this answer.
 *
 * Answers accept extra fields, as every runner answer does, so the platform can add one without breaking runners.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import {
  AI_CONNECTIONS_PER_ORG,
  AI_CONNECTION_MODELS_MAX,
  AI_PERMISSION_MODES,
  AI_POLICY_LIST_MAX,
  AI_PROVIDER_TYPES,
  AiApiKey,
  AiModelDetailsList,
  AiModelId,
  AiPolicyGlob,
  AiPresetId,
  HOSTED_CONNECTION_SLUG,
  ORG_CONNECTION_SLUG_PREFIX,
} from '../schemas/ai-settings.ts'

/** The internal route, under `/internal/v1/runner/`. */
export const AI_SETTINGS_ROUTE = 'ai-settings'

/** ACC-5: Nexgile's own model in a Specs agent workspace (its turns are metered `connectionKind: platform`). */
export const HOSTED_RUNNER_CONNECTION_SLUG = `${ORG_CONNECTION_SLUG_PREFIX}${HOSTED_CONNECTION_SLUG}`

/** A workspace connection slug that belongs to the organisation: `org-` and the organisation connection's slug. */
export const OrgConnectionWorkspaceSlug = z.string().regex(/^org-[a-z0-9][a-z0-9-]{0,39}$/)

export const RunnerAiConnection = z.object({
  slug: OrgConnectionWorkspaceSlug,
  name: z.string().min(1).max(100),
  providerType: z.enum(AI_PROVIDER_TYPES),
  presetId: AiPresetId,
  baseUrl: z.string().min(1).max(2048).optional(),
  models: z.array(AiModelId).max(AI_CONNECTION_MODELS_MAX),
  defaultModel: AiModelId.optional(),
  modelDetails: AiModelDetailsList.optional(),
  apiKey: AiApiKey,
})
export type RunnerAiConnection = z.infer<typeof RunnerAiConnection>

export const RunnerAiPolicy = z.object({
  allowedModels: z.array(AiPolicyGlob).max(AI_POLICY_LIST_MAX).optional(),
  allowedMcpServers: z.array(AiPolicyGlob).max(AI_POLICY_LIST_MAX).optional(),
  defaultPermissionMode: z.enum(AI_PERMISSION_MODES).optional(),
  /** Sent only when it is false: nothing runs with Bypass permissions. */
  allowBypassPermissions: z.boolean().optional(),
  allowWorkspaceConnections: z.boolean(),
  /** WIS-6: sent only when it is false: no look back at chats. */
  allowLookBack: z.boolean().optional(),
  defaultConnectionSlug: OrgConnectionWorkspaceSlug.optional(),
  /** EVR-3: where speech may be turned into text; left out: at every connection. */
  dictation: z.discriminatedUnion('kind', [z.object({ kind: z.literal('connection'), connection: OrgConnectionWorkspaceSlug }), z.object({ kind: z.literal('browser') })]).optional(),
})
export type RunnerAiPolicy = z.infer<typeof RunnerAiPolicy>

export const RunnerAiSettingsResponse = z.object({
  version: z.number().int().min(0),
  // ACC-5: the organisation's connections and Nexgile's own model
  connections: z.array(RunnerAiConnection).max(AI_CONNECTIONS_PER_ORG + 1),
  policy: RunnerAiPolicy,
})
export type RunnerAiSettingsResponse = z.infer<typeof RunnerAiSettingsResponse>

/** What a runner applies before the platform ever answered: no organisation connection, nothing managed. */
export function emptyRunnerAiSettings(): RunnerAiSettingsResponse {
  return { version: 0, connections: [], policy: { allowWorkspaceConnections: true } }
}
