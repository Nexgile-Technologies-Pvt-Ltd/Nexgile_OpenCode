/**
 * PRV-06: a profile's usage for Settings → AI (`LLM_Connection:getUsage`).
 *
 * Codex rate limits need the ChatGPT sign-in's access token: one that is about to expire
 * (or that the backend rejects) is refreshed first with the refresh token and saved, the
 * same way chats refresh it. OpenRouter and Requesty use the profile's API key and base URL.
 *
 * `NEXGILE_CHATGPT_BACKEND_URL` replaces the ChatGPT backend for the usage request only
 * (the app's tests point it at a local server).
 */
import {
  fetchProviderUsage,
  providerUsageKind,
  type FetchProviderUsageOptions,
  type ProviderUsageResult,
} from '@nexgile/shared/config/provider-usage'
import type { LlmConnection } from '@nexgile/shared/config'

/** Refresh the token when it has less than this left. */
const REFRESH_BEFORE_EXPIRY_MS = 60_000

export interface StoredOAuth {
  accessToken: string
  refreshToken?: string
  expiresAt?: number
  idToken?: string
}

export interface ConnectionUsageDeps {
  getConnection(slug: string): Pick<LlmConnection, 'providerType' | 'authType' | 'piAuthProvider' | 'providerPreset' | 'baseUrl'> | null
  getApiKey(slug: string): Promise<string | null>
  getOAuth(slug: string): Promise<StoredOAuth | null>
  setOAuth(slug: string, credentials: StoredOAuth): Promise<void>
  refreshChatGptTokens(refreshToken: string): Promise<StoredOAuth>
  fetch?: FetchProviderUsageOptions['fetch']
  chatGptBackendUrl?: string
  now?: () => number
}

/** Asks the provider for a profile's usage. Never throws. */
export async function getConnectionUsage(slug: string, deps: ConnectionUsageDeps): Promise<ProviderUsageResult> {
  const connection = deps.getConnection(slug)
  const kind = connection ? providerUsageKind(connection) : null
  if (!connection || !kind) return { ok: false, code: 'unsupported' }

  if (kind !== 'codex') {
    const apiKey = await deps.getApiKey(slug).catch(() => null)
    return fetchProviderUsage({ kind, credential: apiKey, baseUrl: connection.baseUrl, fetch: deps.fetch })
  }

  const now = deps.now ?? Date.now
  let oauth = await deps.getOAuth(slug).catch(() => null)
  if (!oauth?.accessToken) return { ok: false, code: 'not_signed_in' }

  let refreshed = false
  const refresh = async (): Promise<boolean> => {
    if (!oauth?.refreshToken) return false
    try {
      const next = await deps.refreshChatGptTokens(oauth.refreshToken)
      oauth = { ...next, refreshToken: next.refreshToken ?? oauth.refreshToken }
      await deps.setOAuth(slug, oauth)
      refreshed = true
      return true
    } catch {
      return false
    }
  }

  if (oauth.expiresAt && now() > oauth.expiresAt - REFRESH_BEFORE_EXPIRY_MS) {
    if (!(await refresh())) return { ok: false, code: 'auth' }
  }

  const ask = () => fetchProviderUsage({
    kind,
    credential: oauth!.accessToken,
    idToken: oauth!.idToken,
    chatGptBackendUrl: deps.chatGptBackendUrl,
    fetch: deps.fetch,
  })
  const result = await ask()
  // A token the backend no longer takes: refresh once and ask again
  if (!result.ok && result.code === 'auth' && !refreshed && (await refresh())) return ask()
  return result
}
