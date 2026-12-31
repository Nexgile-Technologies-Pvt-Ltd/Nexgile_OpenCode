/**
 * MCH-12 (#2337): the part `systems` of the relay's file: what programs in a workspace may reach inside the network. Nothing else can
 * be reached, whatever Nexgile asks for.
 *
 * - **`address`** says what kind it is: `https://…` or `http://…` (requests), `postgres://host:5432` (a database that the relay can
 *   sign in to), or `tcp://host:port` (any other database). A path of a web address is the only part of it that is let through.
 * - **`names`** are other names that programs use for the same system, such as one that a package server writes into its own links.
 *   The relay calls `address` whatever the name was. A database that has only an IP address needs one.
 * - **`allow`** names the paths and methods. Without it every request below the address is let through.
 * - **`signIn`** is what the relay signs in with, so no password reaches a workspace. Without it the relay passes on what the program sends.
 */
import { isIP } from 'node:net'
import { RELAY_LIMITS, RelaySourceRef, RelaySystemHost, type RelaySystemKind } from '@nexgile/platform-client/schemas/relay'
import { z } from 'zod'
import { patternOf, type PathRule } from './paths.ts'

export const SYSTEM_PORTS: Readonly<Record<RelaySystemKind, number>> = { https: 443, http: 80, postgres: 5432, tcp: 0 }
/** Below this a program in a workspace cannot be given a port of its own to call. */
const FIRST_FREE_PORT = 1024
const METHODS = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const READS: readonly string[] = ['GET', 'HEAD', 'OPTIONS']
/** These say where a request goes and how long it is: a value of the file must not change that. */
const NOT_A_SIGN_IN = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'te', 'upgrade', 'expect', 'trailer', 'keep-alive', 'proxy-authorization', 'proxy-connection'])

const Secret = z.union([z.string().min(1).max(10_000), z.strictObject({ env: z.string().min(1).max(200) }), z.strictObject({ file: z.string().min(1).max(1000) })])

const Address = z
  .string()
  .max(500)
  .refine((v) => {
    const url = URL.parse(v)
    return url !== null && ['https:', 'http:', 'postgres:', 'tcp:'].includes(url.protocol) && url.hostname !== '' && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
  }, 'is not an address that begins with https://, http://, postgres:// or tcp://, without a name or password in it')

const SignIn = z.union([
  z.strictObject({ user: z.string().min(1).max(200), password: Secret }),
  z.strictObject({ token: Secret }),
  z.strictObject({ header: z.string().max(100).regex(/^[A-Za-z0-9][A-Za-z0-9-]*$/, 'is not the name of a header'), value: Secret }),
])
export type SystemSignIn = z.infer<typeof SignIn>

export const SystemConfig = z
  .strictObject({
    ref: z.string().refine((v) => RelaySourceRef.safeParse(v).success, 'is not a short word of small letters, digits and "-", such as packages or orders-db'),
    /** What people read in Nexgile; else `ref`. */
    name: z.string().min(1).max(RELAY_LIMITS.nameChars).optional(),
    address: Address,
    names: z.array(z.string().min(1).max(253)).max(RELAY_LIMITS.systemNames - 1).default([]),
    allow: z.array(z.strictObject({ path: z.string().max(1000), methods: z.array(z.enum(METHODS, 'is not a method, such as GET')).min(1).max(METHODS.length).optional() })).min(1).max(100).optional(),
    signIn: SignIn.optional(),
    /**
     * Of `postgres://` with `signIn`: `verified` (when nothing is said): the way to the database is encrypted, with a certificate that
     * this relay trusts; `any`: encrypted when the database can, and its certificate is not looked at.
     */
    encryption: z.enum(['verified', 'any']).optional(),
    /** Connections of all workspaces together at the same time. */
    connections: z.number().int().min(1).max(RELAY_LIMITS.tunnelsAtOnce).default(RELAY_LIMITS.tunnelsAtOnce),
    /** Megabytes in a second, of all workspaces together. */
    megabytesPerSecond: z.number().min(0.1).max(10_000).optional(),
  })
  .superRefine((system, ctx) => {
    const say = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
    const url = URL.parse(system.address)
    if (!url) return
    const kind = url.protocol.slice(0, -1) as RelaySystemKind
    const isWeb = kind === 'https' || kind === 'http'
    const host = hostOf(url)
    if (!RelaySystemHost.safeParse(host).success) say(['address'], 'has a host that is no name and no IP address')
    if (kind === 'tcp' && url.port === '') say(['address'], 'has no port, such as tcp://db.acme.internal:3306')
    if (!isWeb) {
      if (url.port !== '' && Number(url.port) < FIRST_FREE_PORT) say(['address'], `has a port below ${FIRST_FREE_PORT}, which programs in a workspace cannot reach this way`)
      if (!['', '/'].includes(url.pathname)) say(['address'], 'has a path, which a database has not')
      if (isIP(host) && system.names.length === 0) say(['names'], 'is missing: programs reach a database by a name, and this address has none')
      if (system.allow) say(['allow'], 'is for https:// and http:// alone: a database has no paths')
    }
    system.names.forEach((name, i) => {
      if (isIP(name) || !RelaySystemHost.safeParse(name.toLowerCase()).success) say(['names', i], 'is not a name such as packages.acme.internal')
    })
    system.allow?.forEach(({ path }, i) => {
      if (!patternOf(path)) say(['allow', i, 'path'], 'is not a path such as /npm/* or /v2/orders, with "*" at its end only')
      else if (isWeb && !isBelow(path, url.pathname)) say(['allow', i, 'path'], 'is not below the path of the address')
    })
    const signIn = system.signIn
    if (signIn && kind === 'tcp') say(['signIn'], 'is for https://, http:// and postgres:// alone: here the program signs in itself')
    if (signIn && kind === 'postgres' && !('user' in signIn)) say(['signIn'], 'is not a "user" with a "password", which a database needs')
    if (signIn && 'header' in signIn && NOT_A_SIGN_IN.has(signIn.header.toLowerCase())) say(['signIn', 'header'], 'is not a header to sign in with')
    if (signIn && 'user' in signIn && isWeb && signIn.user.includes(':')) say(['signIn', 'user'], 'has a ":", which a user name must not have')
    if (system.encryption && (kind !== 'postgres' || !signIn)) say(['encryption'], 'is for postgres:// with "signIn" alone: else the program says itself how it connects')
  })

const isBelow = (path: string, base: string): boolean => {
  const at = base.replace(/\/+$/, '')
  return at === '' || path === at || path.startsWith(`${at}/`)
}

const hostOf = (url: URL): string => url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')

/** A system, read. */
export interface System {
  ref: string
  name: string
  kind: RelaySystemKind
  /** Where the relay calls. */
  host: string
  port: number
  /** The names that programs use, the host of the address among them unless a program could not use it. */
  hosts: string[]
  /** As people read it, without a password. */
  address: string
  /** Of the kinds `https` and `http`: what is let through. */
  rules: PathRule[]
  signIn: SystemSignIn | null
  encryption: 'verified' | 'any'
  connections: number
  bytesPerSecond: number | null
}

export const isWebKind = (kind: RelaySystemKind): kind is 'https' | 'http' => kind === 'https' || kind === 'http'

/** Whether nothing but requests that change nothing is let through. */
export const readsOnly = (system: Pick<System, 'kind' | 'rules'>): boolean => isWebKind(system.kind) && system.rules.every((r) => r.methods !== null && r.methods.every((m) => READS.includes(m)))
/** Whether some paths below its address are not let through. */
export const isLimited = (system: Pick<System, 'kind' | 'rules' | 'address'>): boolean => {
  if (!isWebKind(system.kind)) return false
  const base = new URL(system.address).pathname.replace(/\/+$/, '')
  return !system.rules.some((r) => r.isBelow && r.path === base)
}

export function systemOf(config: z.infer<typeof SystemConfig>): System {
  const url = new URL(config.address)
  const kind = url.protocol.slice(0, -1) as RelaySystemKind
  const host = hostOf(url)
  const port = url.port === '' ? SYSTEM_PORTS[kind] : Number(url.port)
  const isWeb = isWebKind(kind)
  const base = url.pathname.replace(/\/+$/, '')
  const own = isWeb || !isIP(host) ? [host] : []
  const rules = config.allow?.map(({ path, methods }) => ({ ...patternOf(path)!, methods: methods ?? null })) ?? [...(base === '' ? [] : [{ path: base, isBelow: false, methods: null }]), { path: base, isBelow: true, methods: null }]
  return {
    ref: config.ref,
    name: config.name ?? config.ref,
    kind,
    host,
    port,
    hosts: [...new Set([...own, ...config.names.map((n) => n.toLowerCase())])],
    address: isWeb ? `${kind}://${url.host.toLowerCase()}${base}` : `${host.includes(':') ? `[${host}]` : host}:${port}`,
    rules: isWeb ? rules : [],
    signIn: config.signIn ?? null,
    encryption: config.encryption ?? 'verified',
    connections: config.connections,
    bytesPerSecond: config.megabytesPerSecond ? config.megabytesPerSecond * 1024 * 1024 : null,
  }
}
