/**
 * The claims of the two kinds of token a runner accepts, checked at the WebSocket handshake.
 *
 * - `RunnerTokenClaims`: a person's runner access token, minted by the gateway (PLT-08) and signed with
 *   PLT-09's keys (`typ: nexgile-runner-access+jwt`). PLT-09 owns the schema:
 *   `packages/platform-client/src/internal/runner-token.ts`.
 * - `PlatformCallClaims`: a platform service calling the runner (`callRunner`, PLT-15 step 8,
 *   `typ: nexgile-platform-call+jwt`), signed with the same keys. PLT-15 owns the schema:
 *   `packages/platform-client/src/internal/platform-call.ts`.
 * Both are re-exported here, so the runner's own files import one place.
 */
import { RUNNER_TOKEN_MAX_LIFETIME_SECONDS } from '@nexgile/platform-client/internal'

export { PLATFORM_CALL_TOKEN_TYP, PlatformCallClaims, RUNNER_ACCESS_TOKEN_TYP, RunnerTokenClaims } from '@nexgile/platform-client/internal'

/** Longest lifetime (`exp - iat`) of either token, in seconds. */
export const MAX_TOKEN_LIFETIME_SECONDS = RUNNER_TOKEN_MAX_LIFETIME_SECONDS
