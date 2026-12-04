/**
 * What the desktop's Nexgile Cloud channels answer (HND-03, issue #435): browser-safe types shared by server-core's
 * `cloudSpecs:*` handler and the renderer's Settings → Account → Nexgile Cloud section.
 */
import type { CloudAddressSource } from './config'

/** The signed-in person and organisations (HND-01's `whoami`). */
export interface CloudProfile {
  email: string | null
  name: string | null
  organisations: Array<{ id: string; slug: string; name: string }>
}

/** A workspace's `nexgile-specs` source: signed in, needing a sign-in, refused by the organisation or not reachable. */
export type CloudSpecsSourceState = 'signed_in' | 'needs_sign_in' | 'blocked' | 'unreachable'

export interface CloudSpecsStatus {
  /** The address in force, or null (Sign in stays off until one is typed). */
  address: string | null
  addressFrom: CloudAddressSource
  /** NEXGILE_CLOUD_URL's address, when it names one. */
  environmentAddress?: string
  /** A configured address that was refused, and why. */
  addressProblem?: string
  /** The computer's cloud account (one per computer, shared by its workspaces). */
  account: { address: string | null; signedIn: boolean; needsSignIn: boolean; signInPending: boolean }
  /** This workspace's `nexgile-specs` source, when it has one. */
  source?: { slug: string; state: CloudSpecsSourceState; enabled: boolean }
  /** The signed-in person and organisations, when the cloud answered (or the last answer while it cannot be reached). */
  me?: CloudProfile
  /** The cloud could not be reached just now (with what failed). */
  unreachable?: string
  /** The organisation's MCP allow-list refuses the source (its message). */
  blocked?: string
  /** The local workspaces with a `nexgile-specs` source of this address. */
  workspaces: Array<{ id: string; name: string; signedIn: boolean; current: boolean }>
}

/**
 * `cloudSpecs:signIn`'s answer: `source_ready` tells the renderer to run the source's own sign-in
 * (`performOAuth({ sourceSlug })`), which the account's grant already covers.
 */
export type CloudSpecsSignInResult =
  | { state: 'source_ready'; sourceSlug: string }
  | { state: 'blocked' | 'unreachable' | 'cancelled'; message?: string }
