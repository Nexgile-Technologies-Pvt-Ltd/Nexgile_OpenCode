/**
 * Dynamic client registration (RFC 7591, HND-06 step 5): the rules for a registration body. Pure.
 *
 * - Public clients only: `token_endpoint_auth_method` is `none` (absent is taken as `none`; anything else is
 *   `invalid_client_metadata`, "Only public clients are supported").
 * - `grant_types` within `authorization_code` and `refresh_token`; `response_types` within `code`.
 * - 1 to 10 `redirect_uris` by the rules of redirects.ts (`invalid_redirect_uri`).
 * - `client_name` required, 1 to 100 characters once control and format characters are removed (a right-to-left
 *   override cannot reverse the name the consent page shows) and spaces collapsed.
 * - `client_uri` (https only), `software_id` and `software_version` are kept when valid; `logo_uri` is accepted and
 *   ignored (never shown, so a client cannot borrow a brand's logo); `scope` and unknown metadata are ignored
 *   (RFC 7591 §2): every client may ask for every scope, and the person decides on the consent page.
 */
import { OAUTH_MAX_REDIRECT_URIS } from '@nexgile/platform-client'
import { checkRedirectUris } from './redirects.ts'

export const CLIENT_NAME_MAX = 100

export interface RegistrationInput {
  clientName: string
  redirectUris: string[]
  clientUri: string | null
  softwareId: string | null
  softwareVersion: string | null
}

export type RegistrationCheck = { ok: true; client: RegistrationInput } | { ok: false; error: 'invalid_client_metadata' | 'invalid_redirect_uri'; description: string }

/** A display name with control and format characters removed and runs of spaces collapsed; null when nothing is left or it is too long. */
export function cleanClientName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw
    .replace(/[\t\n\v\f\r\u0085\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (cleaned.length === 0 || cleaned.length > CLIENT_NAME_MAX) return null
  return cleaned
}

const metadataError = (description: string): RegistrationCheck => ({ ok: false, error: 'invalid_client_metadata', description })

function optionalString(body: Record<string, unknown>, key: string, max: number): { ok: true; value: string | null } | { ok: false } {
  const v = body[key]
  if (v === undefined || v === null) return { ok: true, value: null }
  if (typeof v !== 'string' || v.length > max) return { ok: false }
  return { ok: true, value: v.length === 0 ? null : v }
}

function isHttpsUrl(v: string): boolean {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !u.username && !u.password && !v.includes('#')
  } catch {
    return false
  }
}

/** Checks a parsed JSON registration body. */
export function checkRegistration(body: unknown, extraSchemes: readonly string[] = []): RegistrationCheck {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return metadataError('The body must be a JSON object of client metadata.')
  const b = body as Record<string, unknown>
  const method = b.token_endpoint_auth_method
  if (method !== undefined && method !== 'none') return metadataError('Only public clients are supported: token_endpoint_auth_method must be "none".')
  const grants = b.grant_types
  if (grants !== undefined) {
    if (!Array.isArray(grants) || grants.length === 0 || grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
      return metadataError('grant_types may hold only "authorization_code" and "refresh_token".')
    }
  }
  const responses = b.response_types
  if (responses !== undefined) {
    if (!Array.isArray(responses) || responses.length === 0 || responses.some((r) => r !== 'code')) return metadataError('response_types may hold only "code".')
  }
  const uris = checkRedirectUris(b.redirect_uris, extraSchemes, OAUTH_MAX_REDIRECT_URIS)
  if (!uris.ok) return { ok: false, error: 'invalid_redirect_uri', description: uris.reason }
  const clientName = cleanClientName(b.client_name)
  if (clientName === null) return metadataError(`client_name is required: 1 to ${CLIENT_NAME_MAX} characters.`)
  const clientUri = optionalString(b, 'client_uri', 2048)
  if (!clientUri.ok || (clientUri.value !== null && !isHttpsUrl(clientUri.value))) return metadataError('client_uri must be an https URL.')
  const softwareId = optionalString(b, 'software_id', 200)
  if (!softwareId.ok) return metadataError('software_id must be a string of at most 200 characters.')
  const softwareVersion = optionalString(b, 'software_version', 100)
  if (!softwareVersion.ok) return metadataError('software_version must be a string of at most 100 characters.')
  return {
    ok: true,
    client: {
      clientName,
      redirectUris: [...new Set(b.redirect_uris as string[])],
      clientUri: clientUri.value,
      softwareId: softwareId.value,
      softwareVersion: softwareVersion.value,
    },
  }
}
