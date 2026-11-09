/**
 * Optional Nexgile account (issue #82, Kiro KR-04): types shared by the account service,
 * the app and the Settings page. Browser-safe (no Node imports).
 *
 * The account is used for licensing only. Model access never goes through it: agents keep
 * using the user's own providers (API keys or OAuth sign-ins under Settings → AI).
 */

/** Who is signed in (from the verified ID token and the userinfo endpoint). */
export interface NexgileAccountProfile {
  /** Stable subject id from the identity provider (`sub`). */
  id: string
  email?: string
  emailVerified?: boolean
  name?: string
  /** Organization the account belongs to, when the account service reports one. */
  organization?: { id?: string; name?: string }
}

export type NexgileLicenseStatus = 'active' | 'trial' | 'expired' | 'none'

/** The account's license, as reported by the account service. */
export interface NexgileLicense {
  status: NexgileLicenseStatus
  /** Plan name, e.g. "Free", "Pro", "Enterprise". */
  plan?: string
  /** ISO time when the license or trial ends. */
  expiresAt?: string
  /** Seats in the organization's license, when it is a team license. */
  seats?: number
  /** Feature flags the license enables. */
  features?: string[]
  /** Where the license came from: the license endpoint, or the ID token's claims. */
  source: 'license_endpoint' | 'id_token'
}

export interface NexgileAccountStatus {
  /** The account server the app signs in with (NEXGILE_ACCOUNT_ISSUER, or the default). */
  issuer: string
  /** True when the issuer comes from the environment (NEXGILE_ACCOUNT_ISSUER). */
  issuerFromEnvironment: boolean
  signedIn: boolean
  /** A browser sign-in is waiting for the user. */
  signInPending: boolean
  account?: NexgileAccountProfile
  license?: NexgileLicense
  /** ISO time the license was last checked with the account service. */
  licenseCheckedAt?: string
  /** The last check could not reach the account service; the license shown is the saved one. */
  offline?: boolean
  /** The saved sign-in no longer works (refresh failed): sign in again. */
  needsSignIn?: boolean
  /** Last error, for display. */
  error?: string
}

export interface NexgileSignInResult {
  ok: boolean
  canceled?: boolean
  error?: string
  status: NexgileAccountStatus
}
