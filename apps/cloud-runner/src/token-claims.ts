/**
 * The claims of the two kinds of token a runner accepts, checked at the WebSocket handshake.
 *
 * - `RunnerTokenClaims`: a person's runner access token, minted by the gateway (PLT-08) and signed with
 *   PLT-09's keys (`typ: nexgile-runner-access+jwt`). PLT-09 owns the schema: it is
 *   `packages/platform-client/src/internal/runner-token.ts`, re-exported here.
 * - `PlatformCallClaims`: a platform service calling the runner (`callRunner`, PLT-15 step 8,
 *   `typ: nexgile-platform-call+jwt`), signed with the same keys. PLT-15 owns this schema and will ship
 *   it in `@nexgile/platform-client/internal`; replace this copy with the import then.
 */
import { RUNNER_TOKEN_MAX_LIFETIME_SECONDS } from '@nexgile/platform-client/internal'
import { z } from 'zod'

export { RUNNER_ACCESS_TOKEN_TYP, RunnerTokenClaims } from '@nexgile/platform-client/internal'
export const PLATFORM_CALL_TOKEN_TYP = 'nexgile-platform-call+jwt'

/** Longest lifetime (`exp - iat`) of either token, in seconds. */
export const MAX_TOKEN_LIFETIME_SECONDS = RUNNER_TOKEN_MAX_LIFETIME_SECONDS

/** PLT-15 step 8. */
export const PlatformCallClaims = z.strictObject({
  iss: z.string().url(), aud: z.string().startsWith('nexgile-runner:'),
  sub: z.string().regex(/^platform:[a-z-]+$/),                 // 'platform:<service>'
  act: z.strictObject({ sub: z.string().max(200) }),           // the person ('<user id>') or automation ('automation:<id>') it acts for
  org: z.uuid(), ws: z.uuid(), rid: z.uuid(), scope: z.literal('platform_call'),
  jti: z.uuid(), iat: z.number().int(), exp: z.number().int(),  // exp - iat <= 60
})
export type PlatformCallClaims = z.infer<typeof PlatformCallClaims>
