/**
 * PRQ-7: signed commits, the runner's side (under PLT-15's rules for runner routes):
 *
 * POST /internal/v1/runner/commit-signing        runner.commitSigning       whose keys sign here, and for which repositories
 * POST /internal/v1/runner/commit-signing/sign   runner.commitSigningSign   the signature of one commit
 *
 * A runner never gets a private key: the platform signs. The workspace and its organisation come from the credential; the body names
 * the person who works in the session, whom the platform believes only while they are there.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'

/** The part of the routes after `/internal/v1/runner/`. */
export const COMMIT_SIGNING_ROUTE = 'commit-signing'

/** The longest text of a commit that is signed, in bytes: its message, its parents and its headers. */
export const SIGNED_COMMIT_MAX = 700 * 1024
/** The keys that a workspace knows, so that `git log --show-signature` there says whose signature is good. */
export const KNOWN_SIGNERS_MAX = 500

export const RunnerCommitSigningRequest = z.strictObject({
  /** Who works in the session; null: nobody known, or it is not in a person's name. */
  userId: z.uuid().nullable(),
})
export type RunnerCommitSigningRequest = z.infer<typeof RunnerCommitSigningRequest>

const PublicKey = z.string().min(20).max(2000).regex(/^[a-z0-9-]+ [A-Za-z0-9+/=]+$/)
const Committer = z.object({ name: z.string().min(1).max(200), email: z.string().min(3).max(320) })
const Address = z.url({ protocol: /^https?$/ }).max(2048)

export const RunnerSigningServer = z.object({
  /** `github`, `gitlab`, `azure_devops`, `bitbucket` or `generic`: how its addresses are spelled. */
  provider: z.string().min(1).max(40),
  /** As a Git credential of this workspace names it (`GitCredential.host`). */
  host: z.string().min(1).max(261),
  /** The server as the runner reaches it, without a slash at its end. */
  baseUrl: Address,
  repositories: z.array(z.object({ id: z.uuid(), fullName: z.string().min(1).max(512), cloneUrl: Address })).max(100),
  /** The committer of what is in the person's name here, signed with their own key; null: they have none, or no name here. */
  person: Committer.nullable(),
})
export type RunnerSigningServer = z.infer<typeof RunnerSigningServer>

export const RunnerCommitSigning = z.object({
  /** The organisation's key with the account that holds it at the Git servers, which is the committer; null: it has none. */
  organisation: Committer.extend({ publicKey: PublicKey }).nullable(),
  /** The public half of the person's own key; null: they have none, or are not here. */
  person: z.object({ publicKey: PublicKey }).nullable(),
  servers: z.array(RunnerSigningServer).max(20),
  /** `until`: the key signed until then, and a later signature with it is not good. */
  signers: z.array(z.object({ email: z.string().min(3).max(320), publicKey: PublicKey, until: z.iso.datetime().nullable() })).max(KNOWN_SIGNERS_MAX),
})
export type RunnerCommitSigning = z.infer<typeof RunnerCommitSigning>

export const RunnerSignRequest = z.strictObject({
  userId: z.uuid().nullable(),
  repositoryId: z.uuid(),
  /** The commit as Git wrote it, without a signature, in base64. */
  commit: z.base64().min(1).max(Math.ceil(SIGNED_COMMIT_MAX / 3) * 4),
})
export type RunnerSignRequest = z.infer<typeof RunnerSignRequest>

/** Why a commit is not signed, at `details.reason`: the workspace has no such repository; it is no commit; it names another committer; or there is no key now. */
export const SIGN_REFUSALS = ['not_here', 'not_a_commit', 'committer', 'no_key'] as const
export type SignRefusal = (typeof SIGN_REFUSALS)[number]

export const RunnerSignature = z.object({ signature: z.string().min(100).max(8000) })
export type RunnerSignature = z.infer<typeof RunnerSignature>
