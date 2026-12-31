/**
 * The platform-call token (PLT-15 step 8): what a platform service's `callRunner` connection to a workspace's runner
 * carries, signed by apps/platform-api with PLT-09's Ed25519 keys (`typ: nexgile-platform-call+jwt`, header `kid`,
 * published at `GET /internal/v1/jwks.json`), one token per connection.
 *
 * The runner (RUN-01, apps/cloud-runner/src/auth.ts) checks, before it accepts the connection:
 * - the signature against the JWKS, with `alg` EdDSA only and the `typ` above;
 * - `iss` is the platform's public URL, `aud` is `nexgile-runner:<its workspace id>` and `ws` is that workspace;
 * - `rid` is its own runner instance id; `sub` is `platform:<service>` for a service of `PLATFORM_SERVICES`;
 * - `exp` has not passed (30 s leeway at most), `exp - iat <= 60`, and `jti` was not seen within its lifetime;
 * then lets the connection call only the service's `channels` and receive only its `pushes`, and logs `act.sub`.
 * With `act.chat` it lets the connection call only what `one-chat.ts` of the protocol lists, for that chat.
 * `act.sub` is the person (`<user id>`) or automation (`automation:<id>`) the service acts for.
 */
import { z } from 'zod'
import { RUNNER_TOKEN_MAX_LIFETIME_SECONDS } from './runner-token.ts'

export const PLATFORM_CALL_TOKEN_TYP = 'nexgile-platform-call+jwt'

/** Longest lifetime of a platform-call token (`exp - iat`), in seconds: the same as a person's runner token. */
export const PLATFORM_CALL_MAX_LIFETIME_SECONDS = RUNNER_TOKEN_MAX_LIFETIME_SECONDS

/** A service name as it appears in `sub` (`platform:<service>`): lower-case letters and dashes. */
export const PLATFORM_SERVICE_NAME = /^[a-z-]+$/

/** An automation id as it appears in `act.sub` (`automation:<id>`). */
export const AUTOMATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/

export const PlatformCallClaims = z.strictObject({
  iss: z.string().url(), // PLATFORM_PUBLIC_URL
  aud: z.string().startsWith('nexgile-runner:'), // 'nexgile-runner:<workspaceId>'
  sub: z.string().regex(/^platform:[a-z-]+$/), // 'platform:<service>'
  // the person ('<user id>') or automation ('automation:<id>') it acts for; `chat`: a person who has this one chat of the workspace and nothing else (SHW-4)
  act: z.strictObject({ sub: z.string().max(200), chat: z.string().min(1).max(200).optional() }),
  org: z.uuid(),
  ws: z.uuid(),
  rid: z.uuid(),
  scope: z.literal('platform_call'),
  jti: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(), // exp - iat <= 60
})
export type PlatformCallClaims = z.infer<typeof PlatformCallClaims>

/**
 * Who a platform call acts for: a person, or an automation of the platform (SAG-04, OPS-07). `oneChat`: the person has no place in the workspace, only
 * this chat was shared with them (SHW-4); the call may then do what `packages/protocol/src/one-chat.ts` lists, for that chat alone.
 */
export type PlatformCallActingFor = { userId: string; oneChat?: string } | { automation: string }

/** `act.sub` of a call: the person's id, or `automation:<id>`; throws for anything else. */
export function actingForSubject(actingFor: PlatformCallActingFor): string {
  if ('userId' in actingFor) {
    if (!z.uuid().safeParse(actingFor.userId).success) throw new TypeError('actingFor.userId must be a user id')
    return actingFor.userId.toLowerCase()
  }
  if (typeof actingFor.automation !== 'string' || !AUTOMATION_ID.test(actingFor.automation)) {
    throw new TypeError('actingFor.automation must be 1 to 180 letters, digits, ., _, : or -, starting with a letter or digit')
  }
  return `automation:${actingFor.automation}`
}
