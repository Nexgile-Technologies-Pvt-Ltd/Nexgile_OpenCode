import type { AiConnectionErrorCode } from '@nexgile/platform-client'

/**
 * The words for each code a workspace's runner reports about a shared connection: what went wrong and, where the
 * admin can fix it here, what to do. The runner sends the code only (never the provider's text), so this is all the
 * page knows.
 */
export const LAST_ERROR_KEYS: Readonly<Record<AiConnectionErrorCode, string>> = {
  invalid_api_key: 'web.settings.ai.lastErrorInvalidApiKey',
  invalid_credentials: 'web.settings.ai.lastErrorInvalidCredentials',
  expired_oauth_token: 'web.settings.ai.lastErrorExpired',
  token_expired: 'web.settings.ai.lastErrorExpired',
  billing_error: 'web.settings.ai.lastErrorBilling',
  rate_limited: 'web.settings.ai.lastErrorRateLimited',
  invalid_model: 'web.settings.ai.lastErrorInvalidModel',
  model_no_tool_support: 'web.settings.ai.lastErrorNoToolSupport',
  data_policy_error: 'web.settings.ai.lastErrorDataPolicy',
  service_error: 'web.settings.ai.lastErrorService',
  service_unavailable: 'web.settings.ai.lastErrorUnavailable',
  provider_error: 'web.settings.ai.lastErrorProvider',
  network_error: 'web.settings.ai.lastErrorNetwork',
  proxy_error: 'web.settings.ai.lastErrorProxy',
}
