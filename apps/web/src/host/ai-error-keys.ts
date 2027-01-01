import { isAboutRight } from './role-refusal'
/**
 * The runner's AI connection messages in the person's language (WEB-06 step 3).
 *
 * RUN-11's refusals answer `{ success: false, error, reasonKey? }` in English. The web host words them with keys:
 *
 * - the runner's limits, by exact text (`RUNNER_AI_MESSAGES`; a unit test compares them with the runner's own
 *   constants, so a change there fails here): "This value is too long." → `cloud.ai.error.tooLong`, and so on;
 * - a refusal with one of RUN-11's reason keys that needs no value (`cloud.ai.url.privateAddress`, …) → that key;
 *   `cloud.ai.url.notAllowed` keeps the runner's words, which name the host ("Ask an organisation admin to allow
 *   example.com in Settings > Network access.");
 * - a request RUN-09's gateway refused on the way out (its `X-Nexgile-Egress-Reason`, or the proxy's 403 to a tunnel,
 *   in Node's words or Bun 1.4's) → `cloud.ai.url.blockedByPolicy`.
 *
 * Any other text is shown as the runner sent it: the provider's own status and words, never the key.
 */

/** The runner's messages (apps/cloud-runner/src/providers: setup-checks.ts, test-limiter.ts, signin-policy.ts). */
export const RUNNER_AI_MESSAGES = Object.freeze({
  'This value is too long.': 'cloud.ai.error.tooLong',
  'This workspace has the most connections it can hold.': 'cloud.ai.error.connectionLimit',
  'Too many connection tests. Try again in a few minutes.': 'cloud.ai.error.tooManyTests',
  'Paste the service account JSON instead.': 'cloud.ai.error.pasteServiceAccountJson',
  'This sign-in is not available in the cloud yet. Use an API key.': 'cloud.ai.signInNotOffered',
} as const)

export type AiErrorKey = (typeof RUNNER_AI_MESSAGES)[keyof typeof RUNNER_AI_MESSAGES] | 'cloud.ai.url.blockedByPolicy' | WordedReasonKey

/** RUN-11's reason keys whose words need no value from the request. */
const WORDED_REASON_KEYS = [
  'cloud.ai.url.invalid',
  'cloud.ai.url.notHttps',
  'cloud.ai.url.localAddress',
  'cloud.ai.url.privateAddress',
  'cloud.ai.url.closedPort',
  'cloud.ai.url.ipAddress',
  'cloud.ai.localAddress',
  'cloud.ai.environmentAuth',
  'cloud.ai.localCredentialFile',
  'cloud.ai.signInNotOffered',
  'cloud.ai.notInEdition',
  'cloud.ai.unknownProvider',
] as const
type WordedReasonKey = (typeof WORDED_REASON_KEYS)[number]

/** A request RUN-09's gateway refused: its reason header, or the proxy's answer to a refused tunnel (Node, Bun 1.4). */
const EGRESS_REFUSAL = /X-Nexgile-Egress-Reason|Proxy response \(403\)|Proxy refused to open a tunnel: 403\b/i

/** The key for a runner's error text and reason key, or null to show the text as it came. */
export function aiErrorKey(error: unknown, reasonKey?: unknown): AiErrorKey | null {
  if (typeof reasonKey === 'string' && (WORDED_REASON_KEYS as readonly string[]).includes(reasonKey)) return reasonKey as WordedReasonKey
  if (typeof error !== 'string') return null
  if (Object.prototype.hasOwnProperty.call(RUNNER_AI_MESSAGES, error)) return RUNNER_AI_MESSAGES[error as keyof typeof RUNNER_AI_MESSAGES]
  return EGRESS_REFUSAL.test(error) ? 'cloud.ai.url.blockedByPolicy' : null
}

/** The client methods whose answers carry the runner's AI connection refusals (`{ success: false, error }`). */
export const AI_RESULT_METHODS = [
  'setupLlmConnection',
  'testLlmConnectionSetup',
  'saveLlmConnection',
  'duplicateLlmConnection',
  'testLlmConnection',
  'listProviderModels',
  'deleteLlmConnection',
  'setDefaultLlmConnection',
] as const

/** The answer with its `error` worded by key when the runner's text has one; any other answer unchanged. */
export function wordAiResult<T>(result: T, t: (key: string) => string): T {
  if (!result || typeof result !== 'object') return result
  const record = result as Record<string, unknown>
  if (record.success !== false) return result
  const key = aiErrorKey(record.error, record.reasonKey)
  return key ? { ...record, error: t(key) } as T : result
}

/**
 * A failed answer's code for the crash reporter's breadcrumb (WEB-06 observability): RUN-11's reason key, the key of a
 * runner message this file words, else `failed`. Null for an answer that did not fail. Never the runner's text, which
 * can hold the provider's words or an address.
 */
export function aiFailureCode(result: unknown): string | null {
  if (!result || typeof result !== 'object' || (result as { success?: unknown }).success !== false) return null
  const record = result as { error?: unknown; reasonKey?: unknown }
  if (typeof record.reasonKey === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(record.reasonKey)) return record.reasonKey
  return aiErrorKey(record.error) ?? 'failed'
}

/** A thrown error's code for the breadcrumb: the runner's (`FORBIDDEN_ROLE`, `NOT_OFFERED_IN_CLOUD`…), else `error`. */
export function aiErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'error'
}

/** An error the runner threw (a sign-in not offered, `NOT_OFFERED_IN_CLOUD`) with its message worded by key. */
export function wordAiError(error: unknown, t: (key: string) => string): unknown {
  if (!(error instanceof Error)) return error
  const key = aiErrorKey(error.message)
  if (!key) return error
  const worded = new Error(t(key))
  const code = (error as Error & { code?: unknown }).code
  if (code !== undefined) (worded as Error & { code?: unknown }).code = code
  return worded
}

/**
 * WEB-17's refusals of RUN-10's guard (apps/cloud-runner/src/providers/org-ai-settings.ts), by exact text: an owner
 * changing a connection the organisation shares, or adding one while the organisation keeps workspaces to its shared
 * connections. They come as `FORBIDDEN_ROLE`, as a role refusal does, so their words are chosen here.
 */
export const ORG_POLICY_MESSAGES = Object.freeze({
  'This connection is managed by your organisation.': 'cloud.ai.orgPolicy.managed',
  'Your organisation only allows its shared AI connections.': 'cloud.ai.orgPolicy.workspaceConnectionsOff',
} as const)

/** The words of a `FORBIDDEN_ROLE` on an AI connection channel: the organisation's rule, else the owner's (D11). */
export function aiRoleRefusalKey(error: unknown): (typeof ORG_POLICY_MESSAGES)[keyof typeof ORG_POLICY_MESSAGES] | 'cloud.ai.ownerManages' | 'cloud.workspace.rightRefused' {
  if (isAboutRight(error)) return 'cloud.workspace.rightRefused'
  const message = error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message
  if (typeof message === 'string' && Object.prototype.hasOwnProperty.call(ORG_POLICY_MESSAGES, message)) {
    return ORG_POLICY_MESSAGES[message as keyof typeof ORG_POLICY_MESSAGES]
  }
  return 'cloud.ai.ownerManages'
}

/**
 * The channels of AI connections and sign-ins: a refusal for the person's role on one of them shows
 * `cloud.ai.ownerManages` ("Only the workspace's owner can change AI connections.") instead of the general view-only
 * toast (D11), or the organisation's rule (`aiRoleRefusalKey`, WEB-17).
 */
export function isAiConnectionChannel(channel: string): boolean {
  return channel.startsWith('LLM_Connection:')
    || channel === 'settings:setupLlmConnection'
    || channel === 'settings:testLlmConnectionSetup'
    || channel === 'onboarding:startClaudeOAuth'
    || channel === 'onboarding:exchangeClaudeCode'
    || channel === 'onboarding:deferSetup'
    || channel.startsWith('chatgpt:')
    || channel.startsWith('copilot:')
}
