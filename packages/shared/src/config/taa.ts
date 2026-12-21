/**
 * TAA edition (PRV-07): one source, two builds.
 *
 * - `standard`: every provider and model (the default).
 * - `taa` (Trade Agreements Act): providers run by companies domiciled in China, the
 *   models of Chinese-origin families and OpenRouter routes through Chinese-domiciled
 *   hosts are left out.
 *
 * The edition is set when the app is BUILT: every bundler replaces `__NEXGILE_EDITION__`
 * with a string literal (`scripts/build/edition.ts`: the main process, the Pi agent
 * server and the renderer). Nothing reads it at run time, so neither an environment
 * variable nor a managed setting on an installed build can change it ("a customer's env
 * vars must not be able to change compliance behavior"). Code that is not bundled (unit
 * tests, `bun run` of a package) has no define and is the standard edition.
 *
 * Renderer-safe: no Node or Pi SDK imports.
 */

export type NexgileEdition = 'standard' | 'taa'

/** Replaced by the bundler's define with `"standard"` or `"taa"` (see `scripts/build/edition.ts`). */
declare const __NEXGILE_EDITION__: string | undefined

export const NEXGILE_EDITION: NexgileEdition =
  typeof __NEXGILE_EDITION__ !== 'undefined' && __NEXGILE_EDITION__ === 'taa' ? 'taa' : 'standard'

export const isTaaEdition: boolean = NEXGILE_EDITION === 'taa'

/** Logged at startup and written to `.nexgile-edition` next to the bundles, so a build can be checked. */
export const editionSentinel = `nexgile-edition:${NEXGILE_EDITION}`

export function editionSentinelFor(edition: NexgileEdition): string {
  return `nexgile-edition:${edition}`
}

// ============================================================
// Providers
// ============================================================

/**
 * Providers run by companies domiciled in China: the reference's five (`deepseek`,
 * `moonshot`, `minimax`, `qwen-code`, `zai`) and the ids OpenCode stores for the same
 * companies: Kimi (Coding), Moonshot AI and Moonshot AI (CN), Minimax Global and CN,
 * z.ai (GLM) and its China coding plan, and the Pi SDK's Qwen, Xiaomi and Ant Ling plans.
 */
export const TAA_RESTRICTED_PROVIDERS: readonly string[] = [
  'ant-ling',
  'deepseek',
  'kimi-coding',
  'minimax',
  'minimax-cn',
  'minimax-global',
  'moonshot',
  'moonshotai',
  'moonshotai-cn',
  'qwen-code',
  'qwen-token-plan',
  'qwen-token-plan-cn',
  'qwen-token-plan-individual',
  'xiaomi',
  'xiaomi-token-plan-ams',
  'xiaomi-token-plan-cn',
  'xiaomi-token-plan-sgp',
  'zai',
  'zai-coding-cn',
]

/** Provider ids a later Pi SDK may add for the same companies (`qwen-…`, `xiaomi-…`, `zai-…`). */
const TAA_RESTRICTED_PROVIDER_PREFIX = /^(?:ant-ling|baidu|bytedance|deepseek|doubao|kimi|minimax|moonshot|qwen|stepfun|tencent|xiaomi|z-?ai|zhipu)(?:$|[-_])/i

export function isTaaRestrictedProvider(provider: string | undefined | null): boolean {
  if (!provider) return false
  return TAA_RESTRICTED_PROVIDERS.includes(provider) || TAA_RESTRICTED_PROVIDER_PREFIX.test(provider)
}

/** True when `provider` must not be offered or used in this build. Always false in the standard edition. */
export function isProviderExcludedInEdition(provider: string | undefined | null, edition: NexgileEdition = NEXGILE_EDITION): boolean {
  return edition === 'taa' && isTaaRestrictedProvider(provider)
}

/**
 * The endpoints of those providers, so a connection that reaches one through a custom
 * or compatible endpoint (an Anthropic-compatible Kimi, MiniMax or z.ai URL, DashScope)
 * is caught too.
 */
const TAA_RESTRICTED_HOST = /(?:^|\.)(?:deepseek\.com|moonshot\.(?:ai|cn)|kimi\.(?:com|ai)|minimaxi?\.(?:io|com|chat)|z\.ai|bigmodel\.cn|zhipuai\.cn|aliyuncs\.com|xiaomimimo\.com|volces\.com|siliconflow\.(?:cn|com)|baidubce\.com)$/i

export function isTaaRestrictedEndpointUrl(url: string | undefined | null): boolean {
  if (!url?.trim()) return false
  try {
    return TAA_RESTRICTED_HOST.test(new URL(url.trim()).hostname)
  } catch {
    return false
  }
}

// ============================================================
// Models
// ============================================================

/**
 * Chinese-origin model families, matched against model ids from the static registries
 * (the Pi SDK catalogs, PRV-01's SambaNova and Qwen Code lists) and from catalogs fetched
 * at run time (OpenRouter, Vercel AI Gateway, LiteLLM, Requesty, Unbound, Poe, LM Studio,
 * Ollama). Aggregators prefix them with the lab (`deepseek/…`, `moonshotai/…`, `z-ai/…`,
 * `Qwen/…`) or use the bare family (`glm-4.6`, `kimi-k2.6`, `MiniMax-M3`).
 *
 * The reference's pattern, plus families the Pi SDK catalogs carry under bare names:
 * Kimi `k3` and `k3.1`, Ant Group's Ling / Ring, Tencent's `hy4`, StepFun's `step-5` (OpenCode Go),
 * rednote's `dots`.
 *
 * Maintenance: add a family here on the strength of who built it, not only when one of
 * the registries we ship lists it. For aggregator catalogs this pattern is the only control.
 */
export const taaRestrictedModelIdPattern: RegExp =
  /deepseek|\bglm|chatglm|kimi|qwen|qwq|minimax|moonshot|\bz-?ai\b|zai-org|zhipu|thudm|bigmodel|\byi-|01-ai|ernie|qianfan|baidu|hunyuan|tencent|baichuan|doubao|bytedance|seed-oss|longcat|meituan|internlm|stepfun|pangu|inclusionai|xiaomi|\bmimo|minicpm|openbmb|skywork|sensenova|iflytek|(?:^|\/)k\d+(?:\.\d+)?(?:-|$)|\b[lr]ing-\d|\bhy\d|(?:^|\/)step-\d|rednote|\bdots[.-]/i

export function isTaaRestrictedModelId(modelId: string | undefined | null): boolean {
  return !!modelId && taaRestrictedModelIdPattern.test(modelId)
}

/** True when `modelId` must not be offered or run in this build. Always false in the standard edition. */
export function isModelExcludedInEdition(modelId: string | undefined | null, edition: NexgileEdition = NEXGILE_EDITION): boolean {
  return edition === 'taa' && isTaaRestrictedModelId(modelId)
}

type ModelLike = string | { id: string }

const modelIdOf = (model: ModelLike): string => (typeof model === 'string' ? model : model.id)

/**
 * `models` itself in the standard edition; in the TAA edition a copy without the
 * Chinese-origin models. Used for every model list a picker or a refresh can show.
 */
export function filterModelsForEdition<T extends ModelLike>(models: readonly T[], edition: NexgileEdition = NEXGILE_EDITION): T[] {
  if (edition !== 'taa') return models as T[]
  return models.filter(m => !isTaaRestrictedModelId(modelIdOf(m)))
}

/**
 * The default model to keep: `preferred` when the edition allows it, otherwise the first
 * model of `models` the edition allows (so a default never points at a removed model).
 */
export function editionDefaultModelId(preferred: string | undefined, models: readonly ModelLike[], edition: NexgileEdition = NEXGILE_EDITION): string | undefined {
  if (!isModelExcludedInEdition(preferred, edition)) return preferred
  const first = models.map(modelIdOf).find(id => !isModelExcludedInEdition(id, edition))
  return first
}

// ============================================================
// OpenRouter routes
// ============================================================

/**
 * Chinese-domiciled hosting companies that serve models on aggregators (OpenRouter's
 * provider routing). In the TAA edition no request is routed to them, even for a western
 * model. Lab names double as host names on OpenRouter ("DeepSeek", "MiniMax"), so
 * {@link isTaaRestrictedEndpointProvider} consults the model pattern too.
 */
export const taaRestrictedEndpointProviderPattern: RegExp =
  /siliconflow|alibaba|aliyun|novita|volcengine|huawei|ucloud|gmi[\s-]?cloud|ppinfra|infinigence/i

export function isTaaRestrictedEndpointProvider(providerName: string | undefined | null): boolean {
  if (!providerName) return false
  return taaRestrictedEndpointProviderPattern.test(providerName) || taaRestrictedModelIdPattern.test(providerName)
}

/**
 * OpenRouter provider slugs a TAA build sends as `provider.ignore`, so OpenRouter's own
 * load balancing never picks a Chinese-domiciled host.
 */
export const TAA_OPENROUTER_IGNORED_PROVIDERS: readonly string[] = [
  'alibaba',
  'baidu',
  'bytedance',
  'deepseek',
  'gmicloud',
  'huawei',
  'inclusionai',
  'infinigence',
  'meituan',
  'minimax',
  'moonshotai',
  'novita',
  'ppinfra',
  'siliconflow',
  'stepfun',
  'tencent',
  'ucloud',
  'volcengine',
  'xiaomi',
  'z-ai',
]

// ============================================================
// Connections
// ============================================================

/** The parts of an LLM connection the edition looks at. */
export interface EditionConnectionInfo {
  name?: string
  piAuthProvider?: string
  providerPreset?: string
  baseUrl?: string
}

/** Why the edition refuses a connection or a model. */
export type EditionBlock =
  | { kind: 'provider'; id: string }
  | { kind: 'model'; id: string }

/** The provider-level reason a connection is refused in `edition`, or null when it may be used. */
export function connectionEditionBlock(connection: EditionConnectionInfo | null | undefined, edition: NexgileEdition = NEXGILE_EDITION): EditionBlock | null {
  if (edition !== 'taa' || !connection) return null
  for (const id of [connection.providerPreset, connection.piAuthProvider]) {
    if (id && isTaaRestrictedProvider(id)) return { kind: 'provider', id }
  }
  if (isTaaRestrictedEndpointUrl(connection.baseUrl)) return { kind: 'provider', id: hostOf(connection.baseUrl!) }
  return null
}

/** The reason running `modelId` on `connection` is refused in `edition`, or null. */
export function editionBlockFor(
  connection: EditionConnectionInfo | null | undefined,
  modelId: string | undefined | null,
  edition: NexgileEdition = NEXGILE_EDITION,
): EditionBlock | null {
  const block = connectionEditionBlock(connection, edition)
  if (block) return block
  const bare = modelId?.startsWith('pi/') ? modelId.slice(3) : modelId
  return bare && isModelExcludedInEdition(bare, edition) ? { kind: 'model', id: bare } : null
}

/** The message a refused connection or model gives, as the reference words it. */
export function editionBlockMessage(block: EditionBlock): string {
  return block.kind === 'provider'
    ? `The "${block.id}" provider is not available in this edition of Nexgile Code.\n\nPlease choose a different connection in Settings > AI.`
    : `The "${block.id}" model is not available in this edition of Nexgile Code.\n\nPlease choose a different model.`
}

/** Throws the edition's message when `modelId` on `connection` may not run in this build. */
export function assertAllowedInEdition(
  connection: EditionConnectionInfo | null | undefined,
  modelId?: string | null,
  edition: NexgileEdition = NEXGILE_EDITION,
): void {
  const block = editionBlockFor(connection, modelId, edition)
  if (block) throw new Error(editionBlockMessage(block))
}

function hostOf(url: string): string {
  try {
    return new URL(url.trim()).hostname
  } catch {
    return url
  }
}
