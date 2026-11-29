/**
 * The claims of the two kinds of token a runner accepts, checked at the WebSocket handshake.
 *
 * - `RunnerTokenClaims`: a person's runner access token, minted by the gateway (PLT-08) and signed with
 *   PLT-09's keys (`typ: nexgile-runner-access+jwt`). PLT-09 owns this schema and will ship it in
 *   `packages/platform-client/src/internal/runner-token.ts`; until then this is the same `zod` schema
 *   (PLT-09 step 7). When PLT-09 lands, replace this copy with the import from
 *   `@nexgile/platform-client/internal`.
 * - `PlatformCallClaims`: a platform service calling the runner (`callRunner`, PLT-15 step 8,
 *   `typ: nexgile-platform-call+jwt`), signed with the same keys. PLT-15 owns this schema and will ship
 *   it in `@nexgile/platform-client/internal`; replace this copy with the import then.
 */
import { z } from 'zod'

export const RUNNER_ACCESS_TOKEN_TYP = 'nexgile-runner-access+jwt'
export const PLATFORM_CALL_TOKEN_TYP = 'nexgile-platform-call+jwt'

/** Longest lifetime (`exp - iat`) of either token, in seconds. */
export const MAX_TOKEN_LIFETIME_SECONDS = 60

/** PLT-09 step 7. */
export const RunnerTokenClaims = z.strictObject({
  iss: z.string().url(),                 // PLATFORM_PUBLIC_URL
  aud: z.string().startsWith('nexgile-runner:'),   // 'nexgile-runner:<workspaceId>'
  sub: z.uuid(),                         // the person's user id
  org: z.uuid(), ws: z.uuid(), rid: z.uuid(),      // org, workspace, runner instance
  role: z.enum(['owner', 'editor', 'viewer']),     // the person's workspace role (D11, PLT-07); RUN-10's table checks it per channel
  name: z.string().max(200),             // display name, so the runner can show who is connected and who wrote a message
  cid: z.string().max(64),               // gateway connection id
  scope: z.literal('rpc'),
  jti: z.uuid(), iat: z.number().int(), exp: z.number().int(),   // exp - iat <= 60
})
export type RunnerTokenClaims = z.infer<typeof RunnerTokenClaims>

/** PLT-15 step 8. */
export const PlatformCallClaims = z.strictObject({
  iss: z.string().url(), aud: z.string().startsWith('nexgile-runner:'),
  sub: z.string().regex(/^platform:[a-z-]+$/),                 // 'platform:<service>'
  act: z.strictObject({ sub: z.string().max(200) }),           // the person ('<user id>') or automation ('automation:<id>') it acts for
  org: z.uuid(), ws: z.uuid(), rid: z.uuid(), scope: z.literal('platform_call'),
  jti: z.uuid(), iat: z.number().int(), exp: z.number().int(),  // exp - iat <= 60
})
export type PlatformCallClaims = z.infer<typeof PlatformCallClaims>
