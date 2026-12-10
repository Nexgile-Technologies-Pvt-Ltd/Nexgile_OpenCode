/**
 * WEB-16's hosted source sign-in, the runner's side: before `oauth:start` answers a tab, the runner records the sign-in
 * with platform-api, which the hosted callback (`GET /api/v1/oauth/source-callback`) checks before it hands the code to
 * that runner (`oauth:completeHosted`).
 *
 * POST /internal/v1/runner/source-sign-ins   runner.sourceSignIns.create   the session token (PLT-15)
 *
 * The workspace and organisation come from the credential. The state itself never leaves the runner: only its SHA-256
 * (base64url, no padding) is recorded, which the callback compares with the hash of the state it receives.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { SourceSlug } from '../schemas/source-sign-ins.ts'

export { SourceSlug }

/** The internal route, under `/internal/v1/runner/`. */
export const SOURCE_SIGN_INS_ROUTE = 'source-sign-ins'

/** A recorded sign-in expires at most this long after it is recorded (WEB-16 step 4). */
export const SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS = 10 * 60

/** Pending (not consumed, not expired) sign-ins a workspace may have at once; one more answers 429. */
export const SOURCE_SIGN_INS_PENDING_PER_WORKSPACE = 20

/** base64url (no padding) of a SHA-256: 43 characters. */
export const StateHash = z.string().max(43).regex(/^[A-Za-z0-9_-]{43}$/)

export const SourceSignInRecordRequest = z.strictObject({
  stateHash: StateHash,
  /** The engine's flow id (`oauth:start`'s answer). */
  flowId: z.string().min(1).max(100).regex(/^[A-Za-z0-9-]+$/),
  sourceSlug: SourceSlug,
  /** The person who started it (their token's `sub`), who must hold a role on the workspace. */
  userId: z.uuid(),
  /** When the engine forgets the flow: at most `SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS` from now. */
  expiresAt: z.iso.datetime({ offset: true }).max(40),
})
export type SourceSignInRecordRequest = z.infer<typeof SourceSignInRecordRequest>

export const SourceSignInRecordResponse = z.strictObject({ recorded: z.literal(true) })
export type SourceSignInRecordResponse = z.infer<typeof SourceSignInRecordResponse>
