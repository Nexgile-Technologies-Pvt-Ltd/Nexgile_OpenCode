/**
 * The runner access token (PLT-09 step 7): the claims a person's token carries when the gateway (PLT-08) connects
 * them to a workspace's runner, signed by `signRunnerToken` in apps/platform-api with the platform's Ed25519 keys
 * (`typ: nexgile-runner-access+jwt`, header `kid`, published at `GET /internal/v1/jwks.json`).
 *
 * The runner (RUN-01) checks, before it accepts the connection:
 * - the signature against the JWKS, with `alg` EdDSA only and the `typ` above;
 * - `iss` is the platform's public URL, `aud` is `nexgile-runner:<its workspace id>` and `ws` is that workspace;
 * - `rid` is its own runner instance id; `role` is owner, editor or viewer (the claim schema);
 * - `exp` has not passed (30 s leeway at most), `exp - iat <= 60`, and `jti` was not seen within its lifetime.
 * A reference verifier with those checks is packages/platform-client/test/internal/runner-token.test.ts.
 */
import { z } from 'zod'
import { COWORK_RIGHTS, type CoworkRight } from '../schemas/rights.ts'

export const RUNNER_ACCESS_TOKEN_TYP = 'nexgile-runner-access+jwt'

/** Longest lifetime of a runner access token (`exp - iat`), in seconds. */
export const RUNNER_TOKEN_MAX_LIFETIME_SECONDS = 60

/** Clock leeway a verifier may allow on `exp`, in seconds. */
export const RUNNER_TOKEN_CLOCK_TOLERANCE_SECONDS = 30

/** The `aud` of a token for one workspace's runner. */
export function runnerTokenAudience(workspaceId: string): string {
  return `nexgile-runner:${workspaceId}`
}

export const RunnerTokenClaims = z.strictObject({
  iss: z.string().url(), // PLATFORM_PUBLIC_URL
  aud: z.string().startsWith('nexgile-runner:'), // 'nexgile-runner:<workspaceId>'
  sub: z.uuid(), // the person's user id
  org: z.uuid(),
  ws: z.uuid(),
  rid: z.uuid(), // org, workspace, runner instance
  role: z.enum(['owner', 'editor', 'viewer']), // the person's workspace role (D11, PLT-07); RUN-10's table checks it per channel
  name: z.string().max(200), // display name, so the runner can show who is connected and who wrote a message
  cid: z.string().max(64), // gateway connection id
  scope: z.literal('rpc'),
  jti: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(), // exp - iat <= 60
})
export type RunnerTokenClaims = z.infer<typeof RunnerTokenClaims>

/** What the caller of `signRunnerToken` gives; the platform adds `iss`, `aud`, `scope`, `jti`, `iat` and `exp`. */
export type RunnerTokenSubject = Pick<RunnerTokenClaims, 'sub' | 'org' | 'ws' | 'rid' | 'role' | 'name' | 'cid'> & {
  /** What the person may do there (`placeIn`); left out: everything that `role` allows. */
  rights?: readonly CoworkRight[]
}

/**
 * CTL-3: the rights of somebody whose roles in the organisation do not give all that their place in the workspace allows stand in the token's
 * header, which is signed like the claims (RFC 7515, 4.3). They are no claim, because `RunnerTokenClaims` is strict: a runner of an older image
 * refuses a token with a claim that it does not know, and the platform is never rolled out in the same moment as the images. Such a runner does not
 * see them, and the gateway has checked each call before.
 */
export const RUNNER_TOKEN_RIGHTS_HEADER = 'nexgile_rights'

/** The header's part for this person; empty when the place alone decides. */
export const runnerTokenRights = ({ role, rights }: Pick<RunnerTokenSubject, 'role' | 'rights'>): Record<string, unknown> =>
  role === 'viewer' || rights === undefined || COWORK_RIGHTS.every((right) => rights.includes(right)) ? {} : { [RUNNER_TOKEN_RIGHTS_HEADER]: COWORK_RIGHTS.filter((right) => rights.includes(right)) }

const Rights = z.array(z.string().max(60)).max(100)
/** What a token's header says: `undefined` when everything that the role allows is allowed, null when it cannot be read. */
export function readRunnerTokenRights(header: Readonly<Record<string, unknown>>): string[] | undefined | null {
  if (header[RUNNER_TOKEN_RIGHTS_HEADER] === undefined) return undefined
  return Rights.safeParse(header[RUNNER_TOKEN_RIGHTS_HEADER]).data ?? null
}
