/**
 * A way from a person's own computer into a workspace (CLI-4, docs/cloud/ssh.md): SSH, and single ports. The `nexgile` program asks here for a ticket, and opens
 * one line for each connection with it (`tunnel-line.ts`).
 *
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/tunnels   tunnels.open       who may change files and use the terminal there: a ticket for SSH or for one port
 * GET  /api/v1/orgs/:orgId/tunnel-rules                      tunnels.rules      whether people of the organisation may do that, and with keys of their own
 * PUT  /api/v1/orgs/:orgId/tunnel-rules                      tunnels.saveRules  for administrators
 *
 * A ticket opens nothing by itself: the sign-in it was asked with, the person's rights, the rule and the switch are looked at again for each line, and every few
 * seconds as long as the line is open.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

export const TUNNEL_LIMITS = {
  /** A ticket for SSH opens one connection, within this time. */
  sshSeconds: 120,
  /** A ticket for a port opens any number of connections to it. */
  portSeconds: 12 * 60 * 60,
  keyChars: 1_500,
  /** Connections of one person to one workspace at the same time. */
  perPerson: 48,
} as const

/** What a person's own key may be. A key that `nexgile` makes is always the first. */
export const TUNNEL_KEY_TYPES = [
  'ssh-ed25519', 'sk-ssh-ed25519@openssh.com', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'sk-ecdsa-sha2-nistp256@openssh.com', 'ssh-rsa',
] as const

/** Ports below need rights that a command of a workspace does not have. */
export const TunnelPort = z.number().int().min(1_024).max(65_535)

/** One line of a `.pub` file: kind, key and, if it has one, a comment. No options: they would decide what the key may do. */
export const TunnelKey = z.string().min(1).max(TUNNEL_LIMITS.keyChars).regex(/^[a-z0-9@.-]+ [A-Za-z0-9+/]+={0,2}(?: [^\u0000-\u001f\u007f]*)?$/, { message: 'must be one line of a public key file' })

export const TunnelTarget = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('ssh'),
    /** The public key that this one connection may use. */
    key: TunnelKey,
    /** It is a key of the person's own and none that the program made. The organisation has to allow that. */
    isOwn: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('port'), port: TunnelPort }),
])
export type TunnelTarget = z.infer<typeof TunnelTarget>

export const OpenTunnelRequest = z.strictObject({ to: TunnelTarget })
export type OpenTunnelRequest = z.infer<typeof OpenTunnelRequest>

export const OpenTunnelResponse = z.strictObject({
  /** Goes into the first message of the line, never into an address. */
  ticket: z.string().min(40).max(6_000),
  /** It is good for so long from now on. A computer whose clock is wrong counts it by itself. */
  seconds: z.number().int().min(1),
  workspace: z.strictObject({ id: Id, name: z.string() }),
})
export type OpenTunnelResponse = z.infer<typeof OpenTunnelResponse>

/** Without a word of an administrator people may, with the keys that the program makes. */
export const TUNNEL_RULES = { isOn: true, ownKeys: false } as const
export const TunnelRules = z.strictObject({ isOn: z.boolean(), ownKeys: z.boolean() })
export type TunnelRules = z.infer<typeof TunnelRules>
export const SaveTunnelRulesRequest = TunnelRules.extend({ /** The one that was read; with another one there nothing is saved. */ revision: z.number().int().min(0).optional() })
export type SaveTunnelRulesRequest = z.infer<typeof SaveTunnelRulesRequest>
export const TunnelRulesResponse = z.strictObject({ rules: TunnelRules, revision: z.number().int() })
export type TunnelRulesResponse = z.infer<typeof TunnelRulesResponse>

const OrgParams = z.strictObject({ orgId: Id })
const RULES = { auth: 'session', scope: 'org' } as const

export const TUNNEL_ROUTES = {
  /** For a program on the computer: a page of the browser cannot do SSH. */
  'tunnels.open': defineRoute({
    id: 'tunnels.open', method: 'POST', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/tunnels', params: z.strictObject({ orgId: Id, workspaceId: Id }), body: OpenTunnelRequest, response: OpenTunnelResponse,
    auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write', 'workspaces:connect'],
  }),
  'tunnels.rules': defineRoute({ id: 'tunnels.rules', method: 'GET', path: '/api/v1/orgs/:orgId/tunnel-rules', params: OrgParams, response: TunnelRulesResponse, ...RULES }),
  'tunnels.saveRules': defineRoute({ id: 'tunnels.saveRules', method: 'PUT', path: '/api/v1/orgs/:orgId/tunnel-rules', params: OrgParams, body: SaveTunnelRulesRequest, response: TunnelRulesResponse, ...RULES, idempotency: 'supported' }),
} as const

/** RSA keys below this can be broken. */
const RSA_BITS = 2_048

/** The kind and the key of a line of a `.pub` file, without its comment; null: it is no key that we take, or it says to be another kind than it is. */
export function publicKeyOf(line: string): { type: (typeof TUNNEL_KEY_TYPES)[number]; line: string } | null {
  const [type, data] = line.trim().split(' ')
  const known = TUNNEL_KEY_TYPES.find((one) => one === type)
  if (!known || !data) return null
  let bytes: Uint8Array
  try {
    bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
  const parts: Uint8Array[] = []
  for (let at = 0; at < bytes.length;) {
    if (at + 4 > bytes.length || parts.length > 8) return null
    const length = new DataView(bytes.buffer, at, 4).getUint32(0)
    if (at + 4 + length > bytes.length) return null
    parts.push(bytes.subarray(at + 4, at + 4 + length))
    at += 4 + length
  }
  if (parts.length < 2 || new TextDecoder().decode(parts[0]) !== known) return null
  if (known === 'ssh-ed25519' && (parts.length !== 2 || parts[1]!.length !== 32)) return null
  // the modulus, with a zero before it
  if (known === 'ssh-rsa' && (parts.length !== 3 || parts[2]!.length * 8 < RSA_BITS)) return null
  return { type: known, line: `${known} ${data}` }
}

/** What a workspace is called where only the name of a computer can stand: `Shop Demo (neu)` is `shop-demo-neu`. */
export function tunnelHost(name: string): string {
  const plain = name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replaceAll('ß', 'ss').replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '')
  return plain || 'workspace'
}

/** The same with the end of its id: no other workspace is called so, whatever it is named and in whichever organisation it is. */
export const exactTunnelHost = ({ id, name }: { id: string; name: string }): string => `${tunnelHost(name)}-${id.slice(-6)}`
/** Behind each of these names, so that they are no computers of the internet. */
export const TUNNEL_HOST_END = '.nexgile'
