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

/** The state of a cloud workspace as the desktop lists it (PLT-07's states, as `@nexgile/platform-client` names them). */
export type CloudWorkspaceState = string

/** A cloud workspace the signed-in person may open from the desktop (HND-05: `myAccess` owner, editor or viewer). */
export interface CloudWorkspaceItem {
  id: string
  name: string
  state: CloudWorkspaceState
  role: 'owner' | 'editor' | 'viewer'
  /** `owner/name` of each repository in it, by which the `nexgile` program finds the one of a folder (CLI-4). */
  repositories?: string[]
}

/** One organisation of the signed-in person with the cloud workspaces they may open (`cloudAccount:listWorkspaces`). */
export interface CloudWorkspaceOrganisation {
  id: string
  slug: string
  name: string
  workspaces: CloudWorkspaceItem[]
  /** The list could not be read for this organisation (for example its single sign-on is enforced): its message. */
  error?: string
}

/** What `cloudAccount:listWorkspaces` answers: the address in force and each organisation's workspaces. */
export type CloudWorkspaceList =
  | { state: 'ok'; address: string; organisations: CloudWorkspaceOrganisation[] }
  | { state: 'needs_sign_in' | 'unreachable' | 'no_address'; address: string | null; message?: string }

/** What `cloudAccount:signIn` answers: the account's own sign-in at the address in force (HND-05's Add workspace step). */
export type CloudAccountSignInResult =
  | { state: 'signed_in' }
  | { state: 'cancelled' | 'unreachable' | 'no_address'; message?: string }

/**
 * A sign-in with a code (`cloudAccount:signInWithCode`, `cloudAccount:waitForCode`, CLI-1): the person types the code in a browser, on this computer
 * or on another one.
 */
export type CloudCodeSignIn =
  | { state: 'signed_in'; address: string }
  /** `expiresAt`: epoch milliseconds */
  | { state: 'waiting'; address: string; userCode: string; page: string; pageWithCode: string; expiresAt: number }
  /** `not_offered`: the address has no such sign-in, or not for anybody yet */
  | { state: 'refused' | 'expired' | 'cancelled' | 'not_offered' | 'unreachable' | 'failed' | 'no_address'; address: string | null; message?: string }

/** The cloud workspace the Open a cloud workspace step adds to this computer's list (`cloudAccount:addWorkspace`). */
export interface CloudWorkspaceChoice {
  orgId: string
  orgName: string
  workspaceId: string
  /** The workspace's name in the cloud; the local entry is named after it. */
  name: string
}

/** Where a tunnel into a cloud workspace leads (CLI-4, docs/cloud/ssh.md): SSH with this public key, or one port. */
export type CloudTunnelTarget = { kind: 'ssh'; key: string; isOwn?: boolean } | { kind: 'port'; port: number }

/** What `cloudAccount:openTunnel` answers. */
export type CloudTunnel =
  /** `ticket` opens lines at this address for so many seconds from now on. */
  | { state: 'open'; address: string; ticket: string; seconds: number; workspace: { id: string; name: string } }
  /** The platform said no: with its own words, a code and, for some, a reason. */
  | { state: 'refused'; address: string; code: string; reason?: string; message: string }
  | { state: 'needs_sign_in' | 'unreachable' | 'no_address'; address: string | null; message?: string }

/** A gateway token and when it ends (epoch milliseconds): `cloudAccount:getGatewayToken`, asked on every connect. */
export interface CloudGatewayToken {
  token: string
  expiresAt: number
}
