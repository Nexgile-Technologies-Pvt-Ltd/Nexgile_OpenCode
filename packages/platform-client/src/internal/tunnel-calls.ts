/**
 * How the platform reaches SSH and single ports of a workspace (CLI-4, apps/platform-api/src/modules/tunnels): a WebSocket to the runner's own port, at `TUNNEL_CALL_PATH`,
 * with a token in `TUNNEL_CALL_TOKEN_HEADER`. The runner answers with the messages of `tunnel-line.ts`, which the platform passes on as they are.
 *
 * The token (`typ: nexgile-tunnel-call+jwt`, signed with the platform's keys) names the workspace, the runner, who comes, and either one port or the one public key that
 * may sign in. It is good for one minute, and for one connection: the runner remembers which ones it has seen. Browser-safe: zod only.
 */
import { z } from 'zod'
import { TunnelKey, TunnelPort } from '../schemas/tunnels.ts'
import { RUNNER_TOKEN_MAX_LIFETIME_SECONDS } from './runner-token.ts'

export const TUNNEL_CALL_TOKEN_TYP = 'nexgile-tunnel-call+jwt'
export const TUNNEL_CALL_MAX_LIFETIME_SECONDS = RUNNER_TOKEN_MAX_LIFETIME_SECONDS
export const TUNNEL_CALL_PATH = '/tunnel'
export const TUNNEL_CALL_TOKEN_HEADER = 'x-nexgile-tunnel-token'

/** In the sandbox of a person's shells: who hands a connection to the SSH server. No other sandbox and no page reaches it. */
export const SSH_DOOR_PORT = 8_722

export const TunnelCallClaims = z.strictObject({
  iss: z.string().url(), // PLATFORM_PUBLIC_URL
  aud: z.string().startsWith('nexgile-runner:'), // 'nexgile-runner:<workspaceId>'
  /** Whose shells these are: the person, or the service token that came. */
  sub: z.uuid(),
  org: z.uuid(),
  ws: z.uuid(),
  rid: z.uuid(),
  scope: z.literal('tunnel'),
  /** The person in whose name Git signs in there; without it (a service token) the workspace's own way holds. */
  person: z.uuid().optional(),
  /** The workspace's name in a form for a host: `shop-demo`. */
  host: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
  to: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('ssh'), key: TunnelKey }), z.strictObject({ kind: z.literal('port'), port: TunnelPort, look: z.boolean().optional() })]),
  /** The ticket that this connection came with. One for SSH is good once. */
  ticket: z.uuid(),
  jti: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(), // exp - iat <= 60
})
export type TunnelCallClaims = z.infer<typeof TunnelCallClaims>

/** With this code the platform tells the runner that the person may not be there any more: whatever still runs in their name ends, too. */
export const TUNNEL_CALL_NOT_ALLOWED = 4_003
