/**
 * An organisation's AI settings for its cloud workspaces (WEB-17, docs/cloud/organisation-ai.md): shared AI
 * connections, whose API keys the platform keeps encrypted (PLT-09) and hands only to the runners of the workspaces in
 * their scope, and the policies every cloud workspace of the organisation follows.
 *
 * GET    /api/v1/orgs/:orgId/ai-connections                ai.connections.list       org.read
 * POST   /api/v1/orgs/:orgId/ai-connections                ai.connections.create     secret.org.manage
 * PATCH  /api/v1/orgs/:orgId/ai-connections/:connectionId  ai.connections.update     secret.org.manage
 * PUT    /api/v1/orgs/:orgId/ai-connections/:connectionId/key  ai.connections.rotateKey  secret.org.manage
 * DELETE /api/v1/orgs/:orgId/ai-connections/:connectionId  ai.connections.delete     secret.org.manage
 * POST   /api/v1/orgs/:orgId/ai-connections/:connectionId/check  ai.connections.check  secret.org.manage
 * GET    /api/v1/orgs/:orgId/ai-policy                     ai.policy.get             org.read
 * PUT    /api/v1/orgs/:orgId/ai-policy                     ai.policy.put             org.update
 * GET    /api/v1/orgs/:orgId/ai-hosted-model               ai.hostedModel.get        org.read
 * PUT    /api/v1/orgs/:orgId/ai-hosted-model               ai.hostedModel.put        billing.manage (owners)
 * PUT    /api/v1/orgs/:orgId/ai-use                        ai.use.put                org.update
 *
 * The key is write-only: no answer carries it. Owners and admins see its last four characters (`keyLast4`) and the
 * last error a workspace reported for the connection (`lastError`); other members see `null` there, and the name,
 * provider, models and scope of each connection.
 *
 * Concurrent edits: `PATCH` and `PUT ai-policy` take `expectedVersion` (the `version` the page read; 0 for a policy
 * never saved). A different current version answers 409 `conflict` with `details: { reason: 'version_conflict',
 * currentVersion }` and changes nothing.
 *
 * Beyond these schemas the server checks the preset and the base URL with RUN-11's `providerAvailability` and
 * `checkCloudEndpointUrl` (`orgConnectionProblems` of `@nexgile/shared/config/org-ai-connections`): 400
 * `validation_failed` whose `message` is the reason key (`cloud.ai.url.privateAddress`, …). The 51st connection answers
 * 402 `quota_exceeded` with `details.limit: 'ai_connections_per_org'`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { SPECS_REPOSITORY_PROVIDERS } from './git.ts'

/** Connections an organisation may hold. */
export const AI_CONNECTIONS_PER_ORG = 50
/** Entries of an allowed-models or allowed-MCP-servers list. */
export const AI_POLICY_LIST_MAX = 100
/** Characters of one glob of those lists. */
export const AI_POLICY_GLOB_MAX = 200
/** Characters of an API key. */
export const AI_API_KEY_MIN = 8
export const AI_API_KEY_MAX = 4096
/** Models a connection lists. */
export const AI_CONNECTION_MODELS_MAX = 100
/** The smallest context window and longest answer of a model that an agent can work with, and the largest of either. */
export const AI_MODEL_CONTEXT_MIN = 4_096
export const AI_MODEL_OUTPUT_MIN = 256
export const AI_MODEL_TOKENS_MAX = 100_000_000
/** US dollars for a million tokens. */
export const AI_MODEL_PRICE_MAX = 10_000
/** Workspaces a connection with `workspaceScope: 'selected'` names. */
export const AI_CONNECTION_WORKSPACES_MAX = 500
/** A connection's slug; a workspace's runner names it `org-<slug>`. */
export const AI_CONNECTION_SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/
/** What a workspace's runner puts before an organisation connection's slug (workspaces cannot use it themselves). */
export const ORG_CONNECTION_SLUG_PREFIX = 'org-'
/**
 * ACC-5: the slug of Nexgile's own model (`docs/adr/0018-hosted-default-model.md`), `org-platform-default` in a Specs
 * agent workspace. An organisation's own connections cannot take it (400 `validation_failed`,
 * `web.settings.ai.slugReserved`).
 */
export const HOSTED_CONNECTION_SLUG = 'platform-default'

/** The engine's provider types (`LlmProviderType` of `@nexgile/shared`). */
export const AI_PROVIDER_TYPES = ['anthropic', 'pi', 'pi_compat'] as const
/** The engine's permission modes (`PermissionMode` of `@nexgile/shared`). */
export const AI_PERMISSION_MODES = ['safe', 'ask', 'accept-edits', 'guarded', 'allow-all'] as const
export const AI_WORKSPACE_SCOPES = ['all', 'selected'] as const

/**
 * Why a chat on a shared connection failed, as a workspace's runner reports it (`runner.warning`
 * `org_ai_connection_error`): the engine's error codes that are about the connection (the key, the account, the model
 * or reaching the provider). Errors of the request itself (a large image, a refusal, a tool) are not reported.
 */
export const AI_CONNECTION_ERROR_CODES = [
  'invalid_api_key',
  'invalid_credentials',
  'expired_oauth_token',
  'token_expired',
  'billing_error',
  'rate_limited',
  'invalid_model',
  'model_no_tool_support',
  'data_policy_error',
  'service_error',
  'service_unavailable',
  'provider_error',
  'network_error',
  'proxy_error',
] as const

export type AiProviderType = (typeof AI_PROVIDER_TYPES)[number]
export type AiConnectionErrorCode = (typeof AI_CONNECTION_ERROR_CODES)[number]

/**
 * The errors that last until a person does something, at the provider or here, and what it is about. The others (a rate limit, an outage, the
 * network) pass by themselves, so nobody is told of them.
 */
export const AI_CONNECTION_STOP_REASONS = ['key', 'billing', 'model', 'policy'] as const
export type AiConnectionStopReason = (typeof AI_CONNECTION_STOP_REASONS)[number]
export const AI_CONNECTION_STOPS: Readonly<Partial<Record<AiConnectionErrorCode, AiConnectionStopReason>>> = {
  invalid_api_key: 'key',
  invalid_credentials: 'key',
  expired_oauth_token: 'key',
  token_expired: 'key',
  billing_error: 'billing',
  invalid_model: 'model',
  model_no_tool_support: 'model',
  data_policy_error: 'policy',
}
export type AiPermissionMode = (typeof AI_PERMISSION_MODES)[number]
export type AiWorkspaceScope = (typeof AI_WORKSPACE_SCOPES)[number]

const NoControl = /^[^\u0000-\u001f\u007f]+$/

export const AiConnectionSlug = z.string().regex(AI_CONNECTION_SLUG, 'lower-case letters, digits and -, starting with a letter or digit, at most 40 characters')
export const AiModelId = z.string().min(1).max(200).regex(/^[^\s\u0000-\u001f\u007f]+$/, 'no spaces or control characters')
export const AiPresetId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'a provider preset id')
const AiConnectionName = z.string().trim().min(1).max(100).regex(NoControl, 'no control characters').refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const AiBaseUrl = z.string().min(1).max(2048)
export const AiApiKey = z
  .string()
  .min(AI_API_KEY_MIN, `at least ${AI_API_KEY_MIN} characters`)
  .max(AI_API_KEY_MAX, `at most ${AI_API_KEY_MAX} characters`)
  .regex(/^[\x21-\x7e]+$/, 'printable characters without spaces')
/** One glob of an allowed-models or allowed-MCP-servers list. */
export const AiPolicyGlob = z
  .string()
  .min(1)
  .max(AI_POLICY_GLOB_MAX, `at most ${AI_POLICY_GLOB_MAX} characters`)
  .regex(/^\S(?:[^\u0000-\u001f\u007f]*\S)?$/, 'no control characters, and no space at either end')
const AiPolicyList = z.array(AiPolicyGlob).max(AI_POLICY_LIST_MAX, `at most ${AI_POLICY_LIST_MAX} entries`)
const ExpectedVersion = z.number().int().min(0).max(2_147_483_647)

/** US dollars for a million tokens. */
const AiPrice = z.number().min(0).max(AI_MODEL_PRICE_MAX)
/**
 * What a model on a server of the organisation's own can do and costs, which nobody but the organisation knows. A field
 * left out is taken as the workspaces do without it: 131,072 tokens of context, 8,192 for an answer, no pictures, 0 dollars.
 * Of a provider's own models only the prices are kept (CTL-1): those of the organisation's contract, in place of the provider's list.
 */
export const AiModelDetails = z.strictObject({
  /** Tokens of the question and the answer together. */
  contextWindow: z.number().int().min(AI_MODEL_CONTEXT_MIN).max(AI_MODEL_TOKENS_MAX).optional(),
  /** Tokens of one answer, its thinking included. */
  maxOutputTokens: z.number().int().min(AI_MODEL_OUTPUT_MIN).max(AI_MODEL_TOKENS_MAX).optional(),
  readsImages: z.boolean().optional(),
  inputPrice: AiPrice.optional(),
  outputPrice: AiPrice.optional(),
  /** Input that the server had in its cache; without it that input costs `inputPrice`. */
  cachedInputPrice: AiPrice.optional(),
})
export type AiModelDetails = z.infer<typeof AiModelDetails>
/** By model id; only models of the connection's list have an entry. */
export const AiModelDetailsList = z
  .record(AiModelId, AiModelDetails)
  .refine((list) => Object.keys(list).length <= AI_CONNECTION_MODELS_MAX, `at most ${AI_CONNECTION_MODELS_MAX} models`)

export const AiConnectionLastError = z.strictObject({
  code: z.enum(AI_CONNECTION_ERROR_CODES),
  at: Timestamp,
  workspaceId: Id.nullable(),
  workspaceName: z.string().max(200).nullable(),
})
export type AiConnectionLastError = z.infer<typeof AiConnectionLastError>

export const AiConnection = z.strictObject({
  id: Id,
  slug: AiConnectionSlug,
  name: z.string().max(100),
  providerType: z.enum(AI_PROVIDER_TYPES),
  presetId: AiPresetId,
  baseUrl: AiBaseUrl.nullable(),
  models: z.array(AiModelId).max(AI_CONNECTION_MODELS_MAX),
  defaultModel: AiModelId.nullable(),
  /** Empty for a provider whose models are known by their names (`orgConnectionTakesModelDetails`). */
  modelDetails: AiModelDetailsList.default({}),
  /** The key's last four characters for owners and admins (`secret.org.manage`); null for everyone else. */
  keyLast4: z.string().max(4).nullable(),
  workspaceScope: z.enum(AI_WORKSPACE_SCOPES),
  /** The workspaces of a `selected` scope (empty for `all`). */
  workspaceIds: z.array(Id).max(AI_CONNECTION_WORKSPACES_MAX),
  version: z.number().int().min(1),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /**
   * The last error a workspace reported for this connection since its key or provider settings last changed, for
   * owners and admins (`secret.org.manage`); null when none was, and for everyone else. `workspaceId` and
   * `workspaceName` are null once that workspace is deleted.
   */
  lastError: AiConnectionLastError.nullable(),
})
export type AiConnection = z.infer<typeof AiConnection>

export const AiConnectionsList = z.strictObject({
  items: z.array(AiConnection).max(AI_CONNECTIONS_PER_ORG),
  /** The most connections the organisation may hold. */
  limit: z.number().int().min(0),
})

export const CreateAiConnectionBody = z.strictObject({
  slug: AiConnectionSlug,
  name: AiConnectionName,
  presetId: AiPresetId,
  providerType: z.enum(AI_PROVIDER_TYPES),
  baseUrl: AiBaseUrl.optional(),
  models: z.array(AiModelId).max(AI_CONNECTION_MODELS_MAX).optional(),
  defaultModel: AiModelId.optional(),
  modelDetails: AiModelDetailsList.optional(),
  apiKey: AiApiKey,
  workspaceScope: z.enum(AI_WORKSPACE_SCOPES),
  workspaceIds: z.array(Id).max(AI_CONNECTION_WORKSPACES_MAX).optional(),
})
export type CreateAiConnectionBody = z.input<typeof CreateAiConnectionBody>

/** Everything but the slug and the key; a field left out keeps its value, `null` clears an optional one. */
export const UpdateAiConnectionBody = z.strictObject({
  expectedVersion: ExpectedVersion,
  name: AiConnectionName.optional(),
  presetId: AiPresetId.optional(),
  providerType: z.enum(AI_PROVIDER_TYPES).optional(),
  baseUrl: AiBaseUrl.nullable().optional(),
  models: z.array(AiModelId).max(AI_CONNECTION_MODELS_MAX).optional(),
  defaultModel: AiModelId.nullable().optional(),
  modelDetails: AiModelDetailsList.optional(),
  workspaceScope: z.enum(AI_WORKSPACE_SCOPES).optional(),
  workspaceIds: z.array(Id).max(AI_CONNECTION_WORKSPACES_MAX).optional(),
})
export type UpdateAiConnectionBody = z.input<typeof UpdateAiConnectionBody>

export const RotateAiKeyBody = z.strictObject({ apiKey: AiApiKey })
export type RotateAiKeyBody = z.input<typeof RotateAiKeyBody>

export const AiConnectionAnswer = z.strictObject({ connection: AiConnection })

export const AiPolicy = z.strictObject({
  /** Model ids (globs, `*` any characters) workspaces may use; null: not managed; empty: none. */
  allowedModels: AiPolicyList.nullable(),
  /** MCP servers workspaces may start (globs on the name, `url:` or `command:`); null: not managed; empty: none. */
  allowedMcpServers: AiPolicyList.nullable(),
  /** The permission mode new sessions start in; null: not managed. */
  defaultPermissionMode: z.enum(AI_PERMISSION_MODES).nullable(),
  /** False: nothing in the workspaces runs with Bypass permissions (`allow-all`); what asks for it gets Auto (`guarded`). */
  allowBypassPermissions: z.boolean(),
  /** Whether members may add their own AI connections in their workspaces. */
  allowWorkspaceConnections: z.boolean(),
  /** Whether a chat can be looked back at (WIS-6, docs/cloud/look-back.md). Left out by a service of before it existed: it can. */
  allowLookBack: z.boolean().optional(),
  /** The shared connection a workspace without a default connection uses (its slug, without `org-`). */
  defaultConnectionSlug: AiConnectionSlug.nullable(),
  /** 0 until the policy is saved the first time. */
  version: z.number().int().min(0),
  updatedAt: Timestamp.nullable(),
})
export type AiPolicy = z.infer<typeof AiPolicy>

export const PutAiPolicyBody = z.strictObject({
  expectedVersion: ExpectedVersion,
  allowedModels: AiPolicyList.nullable(),
  allowedMcpServers: AiPolicyList.nullable(),
  defaultPermissionMode: z.enum(AI_PERMISSION_MODES).nullable(),
  /** Left out: it stays as it is (a client of before it existed does not undo it). */
  allowBypassPermissions: z.boolean().optional(),
  allowWorkspaceConnections: z.boolean(),
  /** Left out: it stays as it is. */
  allowLookBack: z.boolean().optional(),
  defaultConnectionSlug: AiConnectionSlug.nullable(),
})
export type PutAiPolicyBody = z.input<typeof PutAiPolicyBody>

export const AiPolicyAnswer = z.strictObject({
  policy: AiPolicy,
  /**
   * False: the organisation uses no AI (`ai.use.put`), so no agent works and nothing goes to a model. No part of the policy, which a form
   * reads and saves whole. Left out by a service of before it existed.
   */
  usesAi: z.boolean().optional(),
})

/** Whether the organisation uses AI at all. The connections and the other policies are kept while it uses none. */
export const PutAiUseBody = z.strictObject({ usesAi: z.boolean() })
export type PutAiUseBody = z.input<typeof PutAiUseBody>

/** `details` of the 409 a write with an old `expectedVersion` answers. */
export const AiVersionConflictDetails = z.object({ reason: z.literal('version_conflict'), currentVersion: z.number().int().min(0) })

export const AiConnectionParams = z.strictObject({ orgId: Id, connectionId: Id })

/**
 * ACC-5: Nexgile's own model for the Specs agent (`docs/adr/0018-hosted-default-model.md`). `offered`: the platform has
 * a key and the rollout flag `specs.hosted_model` is on for the organisation (otherwise nothing else is shown);
 * `enabled`: its owners have not turned it off (on by default); `inUse`: the agent works on it now, because it is
 * offered, enabled and the AI policy names no default shared connection (the organisation's own default always wins).
 * `canChange`: the person is an owner. `models` are those the platform offers (the first is the default) and
 * `dailyCostUsd` the most an organisation's agent work may cost in a UTC day on it. Never a key or an address.
 */
export const AiHostedModel = z.strictObject({
  offered: z.boolean(),
  enabled: z.boolean(),
  inUse: z.boolean(),
  /** False when the organisation's allowed models leave out every model of Nexgile's (then it is not in use). */
  modelsAllowed: z.boolean(),
  canChange: z.boolean(),
  provider: z.literal('anthropic'),
  models: z.array(AiModelId).max(AI_CONNECTION_MODELS_MAX),
  dailyCostUsd: z.number().min(0),
})
export type AiHostedModel = z.infer<typeof AiHostedModel>

export const AiHostedModelAnswer = z.strictObject({ hostedModel: AiHostedModel })

/** `PUT …/ai-hosted-model`: an owner turns Nexgile's model on or off for the organisation. */
export const PutAiHostedModelBody = z.strictObject({ enabled: z.boolean() })
export type PutAiHostedModelBody = z.input<typeof PutAiHostedModelBody>

/**
 * The models of Cowork's chat. `answers` says where a message is answered: `here` by the chat itself, with one of `models`;
 * `workspace` in the person's private workspace, because only that reaches the organisation's connection (an address of its
 * own, or a connection for chosen workspaces); `nowhere` while no connection is there for this person.
 */
export const CoworkModels = z.strictObject({
  models: z.array(AiModelId),
  defaultModel: AiModelId.nullable(),
  answers: z.enum(['here', 'workspace', 'nowhere']),
})
export type CoworkModels = z.infer<typeof CoworkModels>

/** The most seconds that a provider has to answer the question of a check. */
export const AI_KEY_CHECK_SECONDS = 20

/**
 * Whether the provider answers with the connection's key (`ai.connections.check`): one tiny question to one of its models.
 *
 * `works`: it answered. `credentials`: it does not take the key. The key is right, but `balance`: the account has no credit left;
 * `limited`: it takes no more requests for now; `model`: this account does not have the model. `no_answer`: it did not answer in time,
 * or failed, so nothing is known of the key. `not_tried`: nobody was asked, because only a workspace reaches the address, or the
 * organisation allows none of its models.
 */
export const AI_KEY_CHECK_RESULTS = ['works', 'credentials', 'balance', 'limited', 'model', 'no_answer', 'not_tried'] as const
export const AiKeyCheck = z.strictObject({
  result: z.enum(AI_KEY_CHECK_RESULTS),
  /** The model that was asked; null when nobody was. */
  model: AiModelId.nullable(),
})
export type AiKeyCheck = z.infer<typeof AiKeyCheck>

const KEY_IN_BODY = 'the body holds an API key, which is never stored with an idempotent answer'

/**
 * What the chat without a workspace knows of the rules for messages (CTL-13, docs/cloud/message-rules.md); the server keeps nothing of it. `key`: made by the first
 * answer in which a rule had to do with the chat, so that a value has the same sign in all of its messages. `through`: what the person let through in it, by the
 * names that the lines `kept` gave. `said`: what they answer to the line `asks` about this same message, with what that line named.
 */
const LetThrough = z.array(z.string().regex(/^[\w-]{22}$/)).max(500)
export const CoworkRulesKnown = z.strictObject({
  key: z.string().regex(/^[\w-]{43}$/),
  through: LetThrough,
  said: z.strictObject({ of: Id, goesOn: z.boolean(), asked: LetThrough }).optional(),
})
export type CoworkRulesKnown = z.infer<typeof CoworkRulesKnown>
const CoworkRulesSaid = z.object({ rules: z.array(z.string()), contact: z.string().optional() })
/**
 * Lines of the answer of `ai.cowork` where a rule had to do with the message. `kept`: it goes on, and the chat keeps `message` in the place of what was typed.
 * `asks` and `refused` end the answer: nothing was sent to a model. `rules` empty in `refused`: nobody could look at it now.
 */
export const CoworkRulesLine = z.discriminatedUnion('ruled', [
  CoworkRulesSaid.extend({ ruled: z.literal('kept'), did: z.enum(['hid', 'let_through']), message: z.string(), key: z.string(), through: z.array(z.string()) }),
  CoworkRulesSaid.extend({ ruled: z.literal('asks'), of: Id, asked: z.array(z.string()), key: z.string() }),
  CoworkRulesSaid.extend({ ruled: z.literal('refused'), isUnchecked: z.literal(true).optional() }),
])
export type CoworkRulesLine = z.infer<typeof CoworkRulesLine>

/**
 * Questions about the code of the connected repositories in the same chat (WIS-2), answered from their index on the platform. Without the switch
 * `cloud.platform_code_index` the chat answers as without `code`. `repositoryIds` left out: all that the person may open.
 */
export const COWORK_CODE_DEPTHS = ['quick', 'thorough'] as const
export type CoworkCodeDepth = (typeof COWORK_CODE_DEPTHS)[number]
export const COWORK_CODE_REPOSITORIES = 50
export const CoworkCodeAsk = z.strictObject({ depth: z.enum(COWORK_CODE_DEPTHS), repositoryIds: z.array(Id).min(1).max(COWORK_CODE_REPOSITORIES).optional() })
export type CoworkCodeAsk = z.infer<typeof CoworkCodeAsk>

/** A line of the answer while it looks: what was said before it was no answer yet. `of`: the words, the name, the file or the folder. `check`: whether the places are there. */
export const COWORK_CODE_STEPS = ['search', 'names', 'uses', 'read', 'files', 'repositories', 'check'] as const
export const CoworkCodeStep = z.object({ do: z.enum(COWORK_CODE_STEPS), of: z.string(), repository: z.string().optional() })
export type CoworkCodeStep = z.infer<typeof CoworkCodeStep>

/** A place that the answer names, and the lines around it as they were at that commit. */
export const CoworkCodePlace = z.object({
  /** As it stands in the answer: `shop/src/orders/confirm.ts:58`. */
  at: z.string(),
  repositoryId: Id,
  provider: z.enum(SPECS_REPOSITORY_PROVIDERS),
  repository: z.string(),
  path: z.string(),
  line: z.number().int().min(1),
  to: z.number().int().min(1).optional(),
  commit: z.string(),
  branch: z.string().nullable(),
  /** The line on the Git host; null: the page of this kind of host is not known. */
  url: z.string().nullable(),
  /** The first line of `text`. */
  from: z.number().int().min(1),
  text: z.string(),
})
export type CoworkCodePlace = z.infer<typeof CoworkCodePlace>

/** `rules`: a set of rules keeps this repository from the model. The others are those of `codeIndex.search`. */
export const COWORK_CODE_MISSING = ['building', 'failed', 'off', 'loading', 'not_available', 'rules'] as const
/** At the end of an answer: what it rests on. */
export const CoworkCodeSaid = z.object({
  pieces: z.number().int().min(0),
  repositories: z.number().int().min(0),
  seconds: z.number().min(0),
  /** Null: nobody knows the price of the model. */
  usd: z.number().min(0).nullable(),
  places: z.array(CoworkCodePlace),
  /** Places that the answer names and that are not in the code. */
  lost: z.array(z.string()),
  /** Repositories that could not be searched, the first ones by name, and how many there are. */
  missing: z.array(z.object({ repository: z.string(), why: z.enum(COWORK_CODE_MISSING) })),
  missingCount: z.number().int().min(0),
  /** Those that were chosen and that are not there, or not open to this person any more. */
  gone: z.array(Id),
  /** Repositories that it looked into, where something newer was pushed that is not in the index yet. */
  old: z.array(z.object({ repository: z.string(), commit: z.string(), builtAt: Timestamp })),
  /** Files that a rule for messages keeps from models. */
  heldBack: z.number().int().min(0),
  /** The person's own account on the Git host is not known, or the host does not answer: what they may open there is left out. */
  problem: z.enum(['not_linked', 'host_unavailable']).nullable(),
  /** It had to stop looking before it was done. */
  ended: z.enum(['steps', 'time', 'room']).optional(),
})
export type CoworkCodeSaid = z.infer<typeof CoworkCodeSaid>

export const AI_SETTINGS_ROUTES = {
  'ai.cowork.models': defineRoute({
    id: 'ai.cowork.models',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/ai/cowork/models',
    params: z.strictObject({ orgId: Id }),
    response: CoworkModels,
    auth: 'session',
    scope: 'org',
  }),
  'ai.cowork': defineRoute({
    id: 'ai.cowork',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/ai/cowork',
    params: z.strictObject({ orgId: Id }),
    body: z.strictObject({
      modelId: AiModelId.optional(),
      turns: z.array(z.strictObject({
        question: z.string().min(1).max(64000),
        answer: z.string().min(1).max(64000),
        /** The company map answered it with a card, and no model wrote it (USE-10). `answer`: what the browser knows of the card. */
        byMap: z.literal(true).optional(),
      })).max(20),
      message: z.string().trim().min(1).max(64000),
      rules: CoworkRulesKnown.optional(),
      code: CoworkCodeAsk.optional(),
      /** The browser can show an answer of the company map (USE-10). `{done: true, data: true}` then says: this is a question for `companyMap.ask`. */
      data: z.literal(true).optional(),
    }),
    response: { kind: 'stream', contentTypes: ['application/x-ndjson'] },
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 512 * 1024,
    idempotency: { refuse: 'Private prompt and streamed response must never enter the idempotency cache.' },
  }),
  'ai.connections.list': defineRoute({
    id: 'ai.connections.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/ai-connections',
    params: z.strictObject({ orgId: Id }),
    response: AiConnectionsList,
    auth: 'session',
    scope: 'org',
  }),
  'ai.connections.create': defineRoute({
    id: 'ai.connections.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/ai-connections',
    params: z.strictObject({ orgId: Id }),
    body: CreateAiConnectionBody,
    response: AiConnectionAnswer,
    status: 201,
    idempotency: { refuse: KEY_IN_BODY },
    auth: 'session',
    scope: 'org',
  }),
  'ai.connections.update': defineRoute({
    id: 'ai.connections.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/ai-connections/:connectionId',
    params: AiConnectionParams,
    body: UpdateAiConnectionBody,
    response: AiConnectionAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'ai.connections.rotateKey': defineRoute({
    id: 'ai.connections.rotateKey',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/ai-connections/:connectionId/key',
    params: AiConnectionParams,
    body: RotateAiKeyBody,
    response: AiConnectionAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'ai.connections.delete': defineRoute({
    id: 'ai.connections.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/ai-connections/:connectionId',
    params: AiConnectionParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'ai.connections.check': defineRoute({
    id: 'ai.connections.check',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/ai-connections/:connectionId/check',
    params: AiConnectionParams,
    response: AiKeyCheck,
    auth: 'session',
    scope: 'org',
    answerSeconds: AI_KEY_CHECK_SECONDS + 10,
    idempotency: { refuse: 'A check changes nothing, and its answer is about now: a stored one would speak of the key before.' },
  }),
  'ai.policy.get': defineRoute({
    id: 'ai.policy.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/ai-policy',
    params: z.strictObject({ orgId: Id }),
    response: AiPolicyAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'ai.policy.put': defineRoute({
    id: 'ai.policy.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/ai-policy',
    params: z.strictObject({ orgId: Id }),
    body: PutAiPolicyBody,
    response: AiPolicyAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'ai.use.put': defineRoute({
    id: 'ai.use.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/ai-use',
    params: z.strictObject({ orgId: Id }),
    body: PutAiUseBody,
    response: AiPolicyAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'ai.hostedModel.get': defineRoute({
    id: 'ai.hostedModel.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/ai-hosted-model',
    params: z.strictObject({ orgId: Id }),
    response: AiHostedModelAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'ai.hostedModel.put': defineRoute({
    id: 'ai.hostedModel.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/ai-hosted-model',
    params: z.strictObject({ orgId: Id }),
    body: PutAiHostedModelBody,
    response: AiHostedModelAnswer,
    auth: 'session',
    scope: 'org',
  }),
} as const
