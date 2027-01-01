/**
 * `RunnerHost` on Fly.io Machines (ADR 0015, docs/cloud/fly.md "Runners"): the binding `HostedRunnerProvider` runs
 * on where there is no cluster. A Machine is a Firecracker microVM with a kernel of its own, so a sandbox is two
 * Machines and the workspace's volume:
 *
 * - the runner's Machine, in the runners' app (`runnersApp`): the runner image, the workspace's volume at /data, its
 *   secret files, and RUN-09's egress gateway as its only way out;
 * - the gateway's Machine `<sandbox>-egress`, in the gateways' app (`egressApp`): the runner's image in gateway mode
 *   (docker-egress.ts's `GATEWAY_COMMAND` and `gatewayEnv`, as on Kubernetes). Fly.io starts it again when it ends
 *   with an error, `GATEWAY_RETRIES` times; after that it stays stopped and its sandbox reads `failed`;
 * - the volume, a Fly volume of the runners' app, encrypted by Fly.io.
 *
 * What holds a runner to its gateway (measured on Fly.io on 2026-12-17, docs/cloud/fly.md has the record):
 *
 * 1. Fly.io's network policy on the runners' app, set outside the Machine, for every Machine of the app: egress to
 *    the gateway's port and the platform's port only, ingress to the RPC and health ports only. A policy names ports,
 *    never an address, and Fly.io lets DNS (fdaa::3) and ICMPv6 through before any policy. `checkPolicies` reads the
 *    policies before a sandbox is created and refuses to create one when they are missing or wider than that.
 * 2. A firewall inside each Machine (nftables), loaded by root before the runner's code starts (fly-init.sh, which
 *    then drops to the image's user with no capability). The runner's rules name its own gateway's address and the
 *    platform's addresses and refuse everything else, DNS and ICMPv6 included; the gateway's rules take connections
 *    from its runner's address only and refuse every private address on the way out except Fly.io's resolver. A
 *    Machine whose firewall does not load runs nothing. Fly.io drops packets that do not come from a Machine's own
 *    address, so a runner cannot pass for another one at a gateway.
 * 3. No resolver in the runner (a DNS query is a way out): its names are host entries, as on Kubernetes.
 *
 * What this does not give, and Kubernetes does: the firewall of point 2 is inside the runner's own microVM. A
 * process that became root there could change it, and would then be held by point 1 alone: other Machines of the
 * organisation on the gateway's and the platform's ports, DNS through Fly.io's resolver and ICMPv6. The runner runs
 * without a capability, with no_new_privs and a cleared bounding set, and a user namespace's root cannot touch the
 * rules (they belong to the first network namespace).
 *
 * Names. Fly.io's DNS answers `<value>.<key>.kv._metadata.<app>.internal` for a started Machine's metadata, so the
 * runner domain is `nexgile_sandbox.kv._metadata.<runners app>.internal` (`flyRunnerDomain`) and a sandbox's Machine
 * carries `nexgile_sandbox=<sandbox>`: platform-api dials `wss://<sandbox>.<runner domain>:<rpc port>` as it does
 * everywhere, and the certificate is for that name.
 *
 * Addresses. A Machine's private address is fixed when the Machine is made, so the gateway is made first (not
 * launched), then the runner with the gateway's address in its firewall, then the gateway gets the runner's. Fly.io
 * can move a Machine to another host, which changes its address: `getSandbox` then answers `failed`
 * (`egress-gateway.moved`, `network.platform-moved`) instead of a runner that looks healthy and reaches nothing.
 *
 * Scopes, for developers' machines (docs/cloud/local-stack.md, "Workspaces on Fly.io"). Several platform-api, each
 * with a database of its own, may share the two apps: one with a `scope` writes it on its Machines
 * (`nexgile_scope`) and lists the runners that carry it and no other, so its clean-up of runners it does not know
 * never reaches another one's. Without a scope a host lists the runners that carry none, as staging's does. Such a
 * platform-api is outside Fly.io's network, so its host name has no address there: `addresses` gives the addresses
 * to write into a runner's host entry and firewall in place of a lookup (the developers' relay, which passes the
 * runner's connection on).
 *
 * Volumes. A Fly volume has a name of 30 characters and no labels, and two volumes may share a name. The binding
 * takes volumes named `nexgile-ws-<workspace id>` only (hosted.ts `volumeNameOf`), keeps the id in the Fly name
 * (`ws_<base32 of the id>`), answers the labels `nexgile.managed` and `nexgile.workspace` from it and stores no
 * other label. After a create it reads the list again: when two volumes have the name, the older one is the volume
 * and the other is removed.
 *
 * Secret files. Fly.io has no secret store per Machine (an app's secrets reach every Machine of the app), so the
 * files travel in the Machine's own configuration (`files`), which Fly.io keeps and only the app's API token reads.
 * `putSecretFiles` keeps them in this process until `createSandbox` puts them there. `deleteSecretFiles` removes
 * them from a Machine that is not running; in a running one it removes the file inside the Machine and takes it out
 * of the configuration when the Machine stops. fly-init.sh moves the files from the Machine's disk into memory.
 *
 * Copies for threads (MCH-1). `createCopy` forks a workspace's volume, and a thread's volume is a fork of the copy.
 *
 * Snapshots. Fly.io takes a daily snapshot of every volume by itself (kept 5 days), unless `withoutCopies`; its snapshots have no names or
 * tags, cannot be removed on request and do not leave their region. The named snapshots of this interface are not
 * built here: `createSnapshot` answers `invalid`, the list is empty and every other call finds no snapshot.
 * config.ts refuses BACKUP_VOLUME_SNAPSHOTS with this provider.
 *
 * States. After an update without a launch Fly.io shows a Machine as `replacing` for a few seconds and then as
 * `stopped`, and its event list starts anew. The binding waits that state out before it decides anything
 * (`settled`), and keeps how a runner ended in the Machine's metadata when it rewrites a stopped one.
 *
 * Nothing here logs or puts a secret in an error: Fly.io's error texts are cut short and long tokens are removed.
 */
import { createHash } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { readFileSync, statSync } from 'node:fs'
import { isIP, isIPv6 } from 'node:net'
import { checkPodSecurity } from './hosted-security.ts'
import { gatewayBrowsePort, type EgressGatewayModule } from './kubernetes-host.ts'
import { RunnerHostError, type HostCall, type HostCopy, type HostSandbox, type HostSandboxPhase, type HostSandboxRequest, type HostSecretFiles, type HostSnapshot, type HostVolume, type RunnerHost, type RunnerHostErrorCode } from './runner-host.ts'

/** The isolation class `HostedRunnerProvider` asks for on this host: a Fly Machine (a Firecracker microVM). */
export const FLY_RUNTIME_CLASS = 'fly-machine'
export const FLY_API_URL = 'https://api.machines.dev'
/** What a volume's key is called on this host: Fly.io encrypts every volume with a key of its own. */
export const FLY_VOLUME_KEY_ID = 'fly-volume-encryption'
/** The adapter's deadline for one host call here: a Machine is made with its image, about 1 GB for a runner. */
export const FLY_CALL_TIMEOUT_MS = 180_000
/** How often Fly.io starts a gateway again after it ended with an error, before it stays stopped. */
export const GATEWAY_RETRIES = 3
/** The metadata key Fly.io's DNS answers a sandbox's name under. */
export const SANDBOX_KEY = 'nexgile_sandbox'
export const EGRESS_SUFFIX = '-egress'
/** Where the binding's files are in a Machine (fly-init.sh reads them). */
export const FLY_DIR = '/run/nexgile-fly'
export const INIT_FILE = 'fly-init.sh'
/** infra/Dockerfile.runner's ENTRYPOINT and WORKDIR: the init runs them as the image's user (a test compares both). */
export const RUNNER_COMMAND: readonly string[] = Object.freeze(['/usr/bin/tini', '--', 'bun', 'run', '/app/apps/cloud-runner/src/index.ts'])
export const RUNNER_WORKDIR = '/app/apps/cloud-runner'
/** docker-egress.ts's GATEWAY_RUN_ARGS: 256 MiB, one CPU, a 16 MiB /tmp in memory. */
export const GATEWAY_GUEST = Object.freeze({ cpu_kind: 'shared', cpus: 1, memory_mb: 256 })
export const GATEWAY_TMPFS = Object.freeze([{ path: '/tmp', sizeBytes: 16 * 1024 * 1024 }])
/** Fly.io's resolver, the same address in every Machine. */
export const FLY_RESOLVER = 'fdaa::3'
export const PIDS_LIMIT_ENV = 'NEXGILE_PIDS_LIMIT'
/** Variables the binding sets on a runner; a request that brings one is refused. */
const BINDING_ENV = ['NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', PIDS_LIMIT_ENV, 'NEXGILE_RPC_HOST', 'NEXGILE_HEALTH_HOST', 'TINI_SUBREAPER']
const META = Object.freeze({ sandbox: SANDBOX_KEY, role: 'nexgile_role', labels: 'nexgile_labels', secrets: 'nexgile_secrets', peers: 'nexgile_peers', runner: 'nexgile_runner_ip', exit: 'nexgile_exit', scope: 'nexgile_scope' })
const ENVIRONMENTS = ['development', 'test', 'staging', 'production']
const RESOLVE_TIMEOUT_MS = 5_000
const POLICY_TTL_MS = 60_000
const STASH_TTL_MS = 15 * 60_000
/** How often a Machine that Fly.io could not ask is read again before the call fails as `unavailable`, and the pause. */
const UNREAD_RETRIES = 2
const UNREAD_PAUSE_MS = 500

const NAME = /^[a-z][a-z0-9-]{0,62}$/
const SCOPE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/
const APP = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/
const REGION = /^[a-z]{3}$/
const IMAGE = /^([a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(\/[a-z0-9]+([._-][a-z0-9]+)*)+)@(sha256:[0-9a-f]{64})$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const FILE_NAME = /^[-._a-zA-Z0-9]{1,253}$/
const LABEL_KEY = /^[A-Za-z0-9]([-A-Za-z0-9_./]{0,251}[A-Za-z0-9])?$/
const LABEL_VALUE = /^[-A-Za-z0-9_.]{0,63}$/
const ABSOLUTE_PATH = /^\/[A-Za-z0-9._/-]{1,255}$/
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** hosted.ts `volumeNameOf`: the only volume names this binding stores (the id is all a Fly volume's name can hold). */
const VOLUME_NAME = new RegExp(`^nexgile-ws-(${UUID})$`)
const FLY_VOLUME = /^ws_([a-z2-7]{26})$/
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

function invalid(message: string): never {
  throw new RunnerHostError('invalid', `fly: ${message}`)
}

// ── Names ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The DNS suffix of every runner's name on Fly.io (hosted.ts `runnerDomain`). */
export function flyRunnerDomain(runnersApp: string): string {
  return `${SANDBOX_KEY}.kv._metadata.${runnersApp}.internal`
}

export function gatewayNameOf(sandbox: string): string {
  return `${sandbox}${EGRESS_SUFFIX}`
}

/** The gateway's name in its runner's host entries and proxy variables (it exists nowhere else). */
export function gatewayHostName(sandbox: string): string {
  return `${gatewayNameOf(sandbox)}.gateway.internal`
}

/** `ws_<base32 of the workspace id>` for `nexgile-ws-<workspace id>`; null for any other name. */
export function flyVolumeName(name: string): string | null {
  const id = VOLUME_NAME.exec(name)?.[1]
  if (!id) return null
  const bytes = Buffer.from(id.replaceAll('-', ''), 'hex')
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return `ws_${out}`
}

/** nexgile-copy-<20 hex digits> (volume-copies.ts `newCopyRef`). */
const COPY_NAME = /^nexgile-copy-([0-9a-f]{20})$/
const FLY_COPY = /^cp_([a-z2-7]{9})_([a-z2-7]{16})$/

function base32(bytes: Buffer): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return out
}

/**
 * A copy for threads (MCH-1) is a volume named `cp_<scope>_<the copy's 80 bits>`: a Fly volume has no labels, so the first 45
 * bits of the scope's SHA-256 say whose copy it is where several platforms share an app.
 */
export function flyCopyName(name: string, scope: string | null): string | null {
  const hex = COPY_NAME.exec(name)?.[1]
  return hex ? `cp_${flyCopyScope(scope)}_${base32(Buffer.from(hex, 'hex'))}` : null
}

const flyCopyScope = (scope: string | null): string => base32(createHash('sha256').update(scope ?? '').digest()).slice(0, 9)

/** The copy a Fly volume's name says, or null when it is none of this scope's. */
export function copyOfFlyVolume(flyName: string, scope: string | null): string | null {
  const [, of, id] = FLY_COPY.exec(flyName) ?? []
  if (!id || of !== flyCopyScope(scope)) return null
  let value = 0n
  for (const ch of id) value = (value << 5n) | BigInt(BASE32.indexOf(ch))
  return `nexgile-copy-${value.toString(16).padStart(20, '0')}`
}

/** The workspace id in a Fly volume's name, or null when the name is not the binding's. */
export function workspaceOfFlyVolume(flyName: string): string | null {
  const text = FLY_VOLUME.exec(flyName)?.[1]
  if (!text) return null
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const ch of text) {
    value = (value << 5) | BASE32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  if (bytes.length !== 16 || (value & ((1 << bits) - 1)) !== 0) return null
  const hex = Buffer.from(bytes).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ── The firewalls ─────────────────────────────────────────────────────────────────────────────────────────────────

function address(value: string): string {
  if (!isIP(value)) invalid('a firewall rule needs an address')
  return value
}

function port(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 65_535) invalid('a firewall rule needs a port from 1 to 65535')
  return value
}

function daddr(value: string): string {
  return `${isIPv6(address(value)) ? 'ip6' : 'ip'} daddr ${value}`
}

function saddr(value: string): string {
  return `${isIPv6(address(value)) ? 'ip6' : 'ip'} saddr ${value}`
}

const FIREWALL_HEAD = ['flush ruleset', 'table inet nexgile {']
const NEIGHBOURS_IN = '    icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } accept'
const NEIGHBOURS_OUT = '    icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-solicit } accept'
const FORWARD = ['  chain forward {', '    type filter hook forward priority 0; policy drop;', '  }']

export interface RunnerFirewall {
  /**
   * The gateway's address and port: the runner's only way out; and its `browse` listener's port when the runner opens
   * it (AGT-8: a Specs agent workspace's web reader), else none.
   */
  gateway: { address: string; port: number; browsePort?: number | null }
  /** The runner's direct hosts (platform-api's internal listener, the collector): each address with its port. */
  direct: ReadonlyArray<{ address: string; port: number }>
  /** Who may call the runner's RPC and health ports: platform-api's addresses. */
  callers: readonly string[]
  ports: { rpc: number; health: number }
}

/**
 * A runner's rules: out to its gateway and its direct hosts and nothing else (no DNS, no ICMP echo; a refused
 * connection fails at once), in from platform-api on the RPC and health ports.
 */
export function runnerFirewall(f: RunnerFirewall): string {
  if (f.callers.length === 0) invalid("a runner's firewall needs platform-api's address")
  return [
    ...FIREWALL_HEAD,
    '  chain input {',
    '    type filter hook input priority 0; policy drop;',
    '    iif "lo" accept',
    '    ct state established,related accept',
    NEIGHBOURS_IN,
    ...f.callers.map((a) => `    ${saddr(a)} tcp dport { ${port(f.ports.rpc)}, ${port(f.ports.health)} } accept`),
    '  }',
    '  chain output {',
    '    type filter hook output priority 0; policy drop;',
    '    oif "lo" accept',
    '    ct state established,related accept',
    NEIGHBOURS_OUT,
    `    ${daddr(f.gateway.address)} tcp dport ${port(f.gateway.port)} accept`,
    ...(f.gateway.browsePort ? [`    ${daddr(f.gateway.address)} tcp dport ${port(f.gateway.browsePort)} accept`] : []),
    ...f.direct.map((d) => `    ${daddr(d.address)} tcp dport ${port(d.port)} accept`),
    '    reject',
    '  }',
    ...FORWARD,
    '}',
    '',
  ].join('\n')
}

/**
 * A gateway's rules: in from its runner on its port (and on its `browse` port, AGT-8, when it listens there); out to
 * the internet over TCP and UDP and to Fly.io's resolver, never to a private, link-local or multicast address (the
 * organisation's other Machines, the database among them).
 */
export function gatewayFirewall(f: { runner: string; port: number; browsePort?: number | null }): string {
  return [
    ...FIREWALL_HEAD,
    '  chain input {',
    '    type filter hook input priority 0; policy drop;',
    '    iif "lo" accept',
    '    ct state established,related accept',
    NEIGHBOURS_IN,
    `    ${saddr(f.runner)} tcp dport ${port(f.port)} accept`,
    ...(f.browsePort ? [`    ${saddr(f.runner)} tcp dport ${port(f.browsePort)} accept`] : []),
    '  }',
    '  chain output {',
    '    type filter hook output priority 0; policy drop;',
    '    oif "lo" accept',
    '    ct state established,related accept',
    NEIGHBOURS_OUT,
    `    ip6 daddr ${FLY_RESOLVER} meta l4proto { tcp, udp } th dport 53 accept`,
    '    ip6 daddr { fc00::/7, fe80::/10, ff00::/8 } reject',
    '    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/3 } reject',
    '    meta l4proto { tcp, udp } accept',
    '    reject',
    '  }',
    ...FORWARD,
    '}',
    '',
  ].join('\n')
}

/** Host entries, one line per address with every name at it. */
export function hostsFile(names: ReadonlyArray<{ host: string; addresses: readonly string[] }>): string {
  const lines = new Map<string, string[]>()
  for (const { host, addresses } of names) {
    if (isIP(host)) continue
    for (const a of addresses) {
      const at = lines.get(address(a)) ?? []
      if (!at.includes(host)) at.push(host)
      lines.set(a, at)
    }
  }
  return [...lines].map(([a, hosts]) => `${a} ${hosts.join(' ')}\n`).join('')
}

// ── Fly.io's objects ──────────────────────────────────────────────────────────────────────────────────────────────

interface FlyFile {
  guest_path: string
  raw_value?: string
}

interface FlyMachineConfig {
  image: string
  guest: { cpu_kind: string; cpus: number; memory_mb: number }
  env: Record<string, string>
  metadata: Record<string, string>
  files: FlyFile[]
  mounts?: Array<{ volume: string; path: string }>
  processes: Array<{ exec: string[]; user: string }>
  restart: { policy: 'no' } | { policy: 'on-failure'; max_retries: number }
  auto_destroy: false
}

interface FlyEvent {
  type?: string
  status?: string
  timestamp?: number
  request?: { exit_event?: { exit_code?: number; oom_killed?: boolean; requested_stop?: boolean } }
}

interface FlyMachine {
  id: string
  name?: string
  state?: string
  region?: string
  private_ip?: string
  config?: Partial<FlyMachineConfig> | null
  events?: FlyEvent[]
  /** `ok`, or what Fly.io says when it could not ask the Machine's host (`unreachable`, `unknown`): see `unread`. */
  host_status?: string
  /** What Fly.io keeps of the configuration itself, given in place of `config` when the host did not answer. */
  incomplete_config?: Partial<FlyMachineConfig> | null
}

interface FlyVolume {
  id: string
  name?: string
  state?: string
  size_gb?: number
  region?: string
  encrypted?: boolean
  attached_machine_id?: string | null
  created_at?: string
  host_status?: string
}

interface FlyPolicy {
  selector?: { all?: boolean }
  netpolSelector?: { all?: boolean }
  rules?: Array<{ action?: string; direction?: string; ports?: Array<{ protocol?: string; port?: number }> }>
}

/** What a runner's Machine knows of its network (in its metadata): its gateway's address and its direct hosts'. */
interface Peers {
  gateway: string
  direct: Array<{ host: string; port: number; addresses: string[] }>
  ports: { rpc: number; health: number }
}

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64')
}

function file(path: string, text: string): FlyFile {
  return { guest_path: path, raw_value: b64(text) }
}

function json<T>(text: string | undefined, fallback: T): T {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/** The runner's direct hosts with their ports (kubernetes-host.ts `directHosts`): its platform, JWKS and collector URLs'. */
export function directEndpoints(env: Record<string, string>): Array<{ key: string; host: string; port: number }> {
  const out: Array<{ key: string; host: string; port: number }> = []
  for (const key of ['NEXGILE_PLATFORM_URL', 'NEXGILE_RUNNER_JWKS_URL', 'NEXGILE_RUNNER_OTLP_ENDPOINT']) {
    let url: URL
    try {
      url = new URL(env[key] ?? '')
    } catch {
      continue
    }
    const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '')
    const at = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    if ((/^[a-z0-9]([a-z0-9._-]{0,251}[a-z0-9])?$/.test(host) || isIP(host)) && !out.some((d) => d.host === host && d.port === at)) out.push({ key, host, port: at })
  }
  return out
}

function tmpfsFile(list: ReadonlyArray<{ path: string; sizeBytes: number }>): string {
  return list.map((t) => `${t.path} ${t.sizeBytes}\n`).join('')
}

function initLine(mode: 'runner' | 'gateway', uid: number, gid: number, workdir: string, secrets: string, command: readonly string[]): string[] {
  return ['/bin/sh', `${FLY_DIR}/init.sh`, mode, String(uid), String(gid), workdir, secrets, '--', ...command]
}

export interface FlyEgress {
  module: EgressGatewayModule
  /** The gateway's allow-list from the runner's NEXGILE_EGRESS_ALLOWED_DOMAINS (index.ts: `workspaceGatewayAllowList`); default the runner's own. */
  allowList?: (runnerList: string | undefined) => string
}

/** docker-egress.ts errors name variables, never values; they become `invalid` like every refused request. */
function fromModule<T>(what: string, fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    invalid(`${what}: ${err instanceof Error ? err.message : 'refused'}`)
  }
}

export function gatewayEnvOf(r: HostSandboxRequest, egress: FlyEgress): Record<string, string> {
  const runnerList = r.env.NEXGILE_EGRESS_ALLOWED_DOMAINS
  const allowed = egress.allowList ? egress.allowList(runnerList) : (runnerList ?? '')
  const workspaceId = r.env.NEXGILE_WORKSPACE_ID || r.volume.name
  const env = fromModule("the egress gateway's variables", () => egress.module.gatewayEnv({ workspaceId, env: { ...r.env, NEXGILE_EGRESS_ALLOWED_DOMAINS: allowed } }))
  // 6PN is IPv6 only: the gateway listens on every address of its Machine, and its firewall decides who gets in
  return { ...Object.fromEntries(env), NEXGILE_EGRESS_HOST: '::' }
}

export function checkSandboxRequest(r: HostSandboxRequest, runnerDomain: string): void {
  if (typeof r.name !== 'string' || !NAME.test(r.name) || r.name.length > 63 - EGRESS_SUFFIX.length || r.name.endsWith(EGRESS_SUFFIX)) {
    invalid(`a sandbox name starts with a letter, has lower-case letters, digits and - only, at most ${63 - EGRESS_SUFFIX.length} characters, and does not end in ${EGRESS_SUFFIX}`)
  }
  if (typeof r.image !== 'string' || !IMAGE.test(r.image)) invalid('the image must be <repository>@sha256:<64 hex>, by digest only')
  if (r.runtimeClass !== FLY_RUNTIME_CLASS) invalid(`runtimeClass must be ${FLY_RUNTIME_CLASS} (a Fly Machine is the only isolation this host has)`)
  const { cpus, memoryMiB, pids, ephemeralGiB } = r.resources ?? ({} as HostSandboxRequest['resources'])
  if (![1, 2, 4, 8, 16].includes(cpus)) invalid('cpus must be 1, 2, 4, 8 or 16 (the sizes of a shared-CPU Machine)')
  if (!Number.isInteger(memoryMiB) || memoryMiB % 256 !== 0 || memoryMiB < 256 * cpus || memoryMiB > 2048 * cpus) invalid('memoryMiB must be a multiple of 256, from 256 to 2048 for each CPU')
  if (!Number.isInteger(pids) || pids < 16 || pids > 4_194_304) invalid('pids must be a whole number from 16')
  if (!Number.isInteger(ephemeralGiB) || ephemeralGiB < 1 || ephemeralGiB > 1024) invalid('ephemeralGiB must be a whole number from 1')
  if (r.env === null || typeof r.env !== 'object') invalid('env must be an object')
  for (const [key, value] of Object.entries(r.env)) {
    if (!ENV_NAME.test(key)) invalid('an environment variable name is not allowed')
    if (BINDING_ENV.includes(key)) invalid(`${key} is set by the binding`)
    if (typeof value !== 'string' || value.includes('\0') || value.length > 32_768) invalid(`${key} has a value that is not allowed`)
  }
  if (!ENVIRONMENTS.includes(r.env.NEXGILE_ENV ?? '')) invalid(`NEXGILE_ENV must be one of ${ENVIRONMENTS.join(', ')} (the egress gateway runs in the runner's environment)`)
  checkLabels(r.labels)
  if (r.dnsName !== `${r.name}.${runnerDomain}`) invalid(`dnsName must be ${r.name}.${runnerDomain} (the name Fly.io's DNS answers for the sandbox's Machine)`)
  const { rpc, health } = r.ports ?? ({} as HostSandboxRequest['ports'])
  for (const p of [rpc, health]) if (!Number.isInteger(p) || p < 1 || p > 65_535) invalid('ports must be from 1 to 65535')
  if (rpc === health) invalid('the RPC and health ports must differ')
  if (flyVolumeName(r.volume?.name) === null) invalid('the volume must be named nexgile-ws-<workspace id>')
  if (r.volume.mountPath !== '/data') invalid('the volume is mounted at /data')
  if (!Array.isArray(r.secrets?.names) || r.secrets.names.length === 0 || r.secrets.names.length > 8) invalid('secrets must name 1 to 8 secrets')
  for (const n of r.secrets.names) if (typeof n !== 'string' || !NAME.test(n)) invalid('a secret name is not allowed')
  if (new Set(r.secrets.names).size !== r.secrets.names.length) invalid('a secret is named twice')
  const mount = r.secrets.mountPath
  if (typeof mount !== 'string' || !ABSOLUTE_PATH.test(mount) || mount.includes('..') || mount.includes('//') || mount.endsWith('/')) invalid('the secrets mount path must be an absolute path')
  try {
    checkPodSecurity(r.security)
  } catch (err) {
    invalid(err instanceof Error ? err.message : 'the security settings are weaker than RUN-09 allows')
  }
  if (r.security.runAsUser < 1000) invalid('the runner does not run as a system user')
  for (const path of ['/data', FLY_DIR, ...r.security.tmpfs.map((t) => t.path)]) {
    if (mount === path || mount.startsWith(`${path}/`) || path.startsWith(`${mount}/`)) invalid(`the secrets mount path overlaps ${path}`)
  }
  for (const t of r.security.tmpfs) if (!ABSOLUTE_PATH.test(t.path) || !Number.isInteger(t.sizeBytes) || t.sizeBytes < 1) invalid('a scratch folder needs an absolute path and a size')
}

export function checkLabels(labels: Record<string, string>): Record<string, string> {
  if (labels === null || typeof labels !== 'object') invalid('labels must be an object')
  for (const [key, value] of Object.entries(labels)) if (!LABEL_KEY.test(key) || typeof value !== 'string' || !LABEL_VALUE.test(value)) invalid('labels hold ids only')
  return labels
}

/** How a sandbox's two Machines are built: everything but the calls. Exported for the tests and the isolation check. */
export interface MachineParts {
  init: string
  egress: FlyEgress
  /** The repository gateways are pulled from; the digest is the runner's. */
  egressImageRepository: string | null
  /** `FlyMachinesRunnerHostOptions.scope`: written on both Machines; absent or null writes nothing. */
  scope?: string | null
}

export function gatewayImageOf(image: string, repository: string | null): string {
  const m = IMAGE.exec(image)
  if (!m) invalid('the image must be <repository>@sha256:<64 hex>, by digest only')
  return repository ? `${repository}@${m[6]}` : image
}

/** The gateway's Machine; `runner` is its runner's address, absent until the runner's Machine exists (the init refuses to start without the firewall). */
export function gatewayMachineConfig(r: HostSandboxRequest, parts: MachineParts, runner: string | null): FlyMachineConfig {
  const m = parts.egress.module
  const { runAsUser: uid, runAsGroup: gid } = r.security
  return {
    image: gatewayImageOf(r.image, parts.egressImageRepository),
    guest: { ...GATEWAY_GUEST },
    env: { ...gatewayEnvOf(r, parts.egress) },
    metadata: { [META.sandbox]: r.name, [META.role]: 'gateway', [META.runner]: runner ?? '', ...(parts.scope ? { [META.scope]: parts.scope } : {}) },
    files: [
      file(`${FLY_DIR}/init.sh`, parts.init),
      file(`${FLY_DIR}/tmpfs`, tmpfsFile(GATEWAY_TMPFS)),
      ...(runner ? [file(`${FLY_DIR}/firewall.nft`, gatewayFirewall({ runner, port: m.GATEWAY_PORT, browsePort: gatewayBrowsePort(r.env, m) }))] : []),
    ],
    processes: [{ exec: initLine('gateway', uid, gid, m.GATEWAY_WORKDIR, '-', ['bun', ...m.GATEWAY_COMMAND]), user: 'root' }],
    // A gateway that ends is started again a few times; one that keeps ending stays stopped, and its sandbox fails.
    restart: { policy: 'on-failure', max_retries: GATEWAY_RETRIES },
    auto_destroy: false,
  }
}

export interface RunnerNetwork {
  /** The gateway Machine's private address. */
  gateway: string
  direct: Array<{ host: string; port: number; addresses: string[] }>
}

function peersOf(r: Pick<HostSandboxRequest, 'ports'>, net: RunnerNetwork): Peers {
  return { gateway: net.gateway, direct: net.direct, ports: r.ports }
}

/** The network files and metadata of a runner's Machine for its gateway's address and its direct hosts' addresses. */
function networkFiles(sandbox: string, env: Record<string, string>, peers: Peers, module: Pick<EgressGatewayModule, 'GATEWAY_PORT' | 'BROWSE_PORT'>): FlyFile[] {
  const platformHost = directEndpoints(env).find((d) => d.key === 'NEXGILE_PLATFORM_URL')?.host
  const callers = peers.direct.filter((d) => d.host === platformHost).flatMap((d) => d.addresses)
  // a Runtime that Nexgile runs calls nobody but its gateway, the platform neither: it is no runner, and has nothing to say to the platform's inside (RDY-6).
  // The runner of a search has a list of its own too (SCN-2), and is one.
  const direct = env.NEXGILE_EGRESS_ONLY_LISTED === '1' && env.NEXGILE_RUNNER_MODE !== 'platform' ? [] : peers.direct
  const firewall = runnerFirewall({
    gateway: { address: peers.gateway, port: module.GATEWAY_PORT, browsePort: gatewayBrowsePort(env, module) },
    direct: direct.flatMap((d) => d.addresses.map((a) => ({ address: a, port: d.port }))),
    callers: [...new Set(callers)],
    ports: peers.ports,
  })
  const hosts = hostsFile([{ host: gatewayHostName(sandbox), addresses: [peers.gateway] }, ...direct])
  return [file(`${FLY_DIR}/firewall.nft`, firewall), file(`${FLY_DIR}/hosts`, hosts)]
}

export function runnerMachineConfig(r: HostSandboxRequest, parts: MachineParts, o: { volumeId: string; network: RunnerNetwork; secrets: ReadonlyArray<HostSecretFiles> }): FlyMachineConfig {
  const m = parts.egress.module
  const { runAsUser: uid, runAsGroup: gid } = r.security
  const direct = [...new Set(directEndpoints(r.env).map((d) => d.host))].filter((h) => !isIP(h))
  const proxy = fromModule("the runner's proxy variables", () => ({ ...m.runnerProxyEnv(gatewayHostName(r.name), direct) }))
  const env: Record<string, string> = { ...r.env, ...proxy, NEXGILE_RPC_HOST: '::', NEXGILE_HEALTH_HOST: '::', TINI_SUBREAPER: '1', [PIDS_LIMIT_ENV]: String(r.resources.pids) }
  // The runner trusts platform-api's internal listener through the CA file the adapter puts with the secrets.
  const ca = r.env.NEXGILE_RPC_TLS_CA
  if (typeof ca === 'string' && ca.startsWith(`${r.secrets.mountPath}/`)) env.NODE_EXTRA_CA_CERTS = ca
  const secretFiles: FlyFile[] = []
  const listed: Record<string, string[]> = {}
  for (const s of o.secrets) {
    listed[s.name] = Object.keys(s.files)
    for (const [name, text] of Object.entries(s.files)) secretFiles.push(file(`${r.secrets.mountPath}/${name}`, text))
  }
  const peers = peersOf(r, o.network)
  return {
    image: r.image,
    guest: { cpu_kind: 'shared', cpus: r.resources.cpus, memory_mb: r.resources.memoryMiB },
    env,
    metadata: { [META.sandbox]: r.name, [META.role]: 'runner', [META.labels]: JSON.stringify(r.labels), [META.secrets]: JSON.stringify(listed), [META.peers]: JSON.stringify(peers), ...(parts.scope ? { [META.scope]: parts.scope } : {}) },
    files: [file(`${FLY_DIR}/init.sh`, parts.init), file(`${FLY_DIR}/tmpfs`, tmpfsFile(r.security.tmpfs)), ...networkFiles(r.name, r.env, peers, m), ...secretFiles],
    mounts: [{ volume: o.volumeId, path: r.volume.mountPath }],
    processes: [{ exec: initLine('runner', uid, gid, RUNNER_WORKDIR, r.secrets.mountPath, RUNNER_COMMAND), user: 'root' }],
    restart: { policy: 'no' },
    auto_destroy: false,
  }
}

// ── A sandbox from its Machines ───────────────────────────────────────────────────────────────────────────────────

/** A Machine whose configuration Fly.io is still writing: it may end started or not, so nothing is decided from it. */
const CHANGING = new Set(['creating', 'updating', 'replacing'])
const STARTING = new Set(['starting', 'restarting'])
const ENDED = new Set(['stopped', 'suspended'])
const GONE = new Set(['destroyed', 'replaced', 'migrated'])

function isoOf(ms: number | undefined): string | undefined {
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined
}

function live(m: FlyMachine | null | undefined): m is FlyMachine {
  return !!m && !GONE.has(m.state ?? '')
}

/**
 * A Machine whose host Fly.io could not ask. Fly.io then answers 200 all the same, after about 5 s: `host_status` is
 * not `ok`, there is no `config` and there are no events, `state` is the last one Fly.io knew, and `incomplete_config`
 * holds what Fly.io keeps itself (measured on staging on 17 December 2026: about one read in 200, of Machines that
 * ran well). Such an answer says nothing of the Machine now: it is neither gone nor failed.
 */
function unread(m: FlyMachine | null | undefined): boolean {
  return live(m) && ((m.host_status !== undefined && m.host_status !== 'ok') || !m.config)
}

/** A Machine's metadata: its configuration's, or what Fly.io keeps of it when the host did not answer. */
function metaOf(m: FlyMachine | null | undefined): Record<string, string> {
  return m?.config?.metadata ?? m?.incomplete_config?.metadata ?? {}
}

interface FlyExit {
  exit_code?: number
  oom_killed?: boolean
  requested_stop?: boolean
}

/** How a Machine last ended, from its newest `exit` event or, after an update, from the copy in its metadata. */
function exitOf(machine: FlyMachine): FlyExit | null {
  const event = machine.events?.find((e) => e.type === 'exit')?.request?.exit_event
  if (event) return event
  const kept = json<FlyExit | null>(machine.config?.metadata?.[META.exit], null)
  return kept && typeof kept === 'object' ? kept : null
}

/** A sandbox as the adapter sees it, from the runner's Machine and its gateway's (null: no such sandbox). */
export function sandboxOf(name: string, runner: FlyMachine | null, gateway: FlyMachine | null, platform?: readonly string[] | null): HostSandbox | null {
  if (!live(runner)) return null
  const labels = json<Record<string, string>>(metaOf(runner)[META.labels], {})
  const state = runner.state ?? ''
  const started = runner.events?.find((e) => e.type === 'start' && e.status === 'started')
  const startedAt = isoOf(started?.timestamp)
  const base: HostSandbox = { name, phase: 'starting', labels, ...(startedAt ? { startedAt } : {}) }
  const as = (phase: HostSandboxPhase, more: Partial<HostSandbox> = {}): HostSandbox => ({ ...base, phase, ...more })
  // Fly.io could not ask a host: what is known is old, so the sandbox is not called running, stopped or failed.
  // (`getSandbox` never comes here with such a Machine: it reads again, then fails as `unavailable`.)
  if (unread(runner) || unread(gateway)) return base
  if (state === 'created') return as('created')
  if (STARTING.has(state) || CHANGING.has(state)) return base
  if (state === 'stopping' || state === 'destroying') return as('stopping')
  if (ENDED.has(state)) {
    // How it ended: Fly.io's event, or what this binding kept of it (an update starts a Machine's events anew).
    const exit = exitOf(runner)
    const code = typeof exit?.exit_code === 'number' ? exit.exit_code : undefined
    if (exit?.oom_killed) return as('failed', { reason: 'oom-killed', ...(code !== undefined ? { exitCode: code } : {}) })
    if (exit && !exit.requested_stop && code !== undefined && code !== 0) return as('failed', { reason: 'exited', exitCode: code })
    return as('stopped', { exitCode: exit?.requested_stop ? 0 : (code ?? 0) })
  }
  if (state !== 'started') return as('failed', { reason: /^[a-z_]{1,40}$/.test(state) ? state : 'unknown-state' })
  // Running only with its gateway, at the addresses its firewall names.
  const peers = json<Peers | null>(runner.config?.metadata?.[META.peers], null)
  if (!peers || !runner.private_ip) return as('failed', { reason: 'network.unknown' })
  if (!live(gateway)) return as('failed', { reason: 'egress-gateway.missing' })
  if (gateway.private_ip !== peers.gateway) return as('failed', { reason: 'egress-gateway.moved' })
  if (gateway.config?.metadata?.[META.runner] !== runner.private_ip) return as('failed', { reason: 'egress-gateway.peer' })
  const g = gateway.state ?? ''
  if (g === 'created' || STARTING.has(g) || CHANGING.has(g)) return base
  if (g !== 'started') return as('failed', { reason: `egress-gateway.${/^[a-z_]{1,40}$/.test(g) ? g : 'unknown-state'}` })
  if (platform && platform.length > 0) {
    const known = peers.direct.flatMap((d) => d.addresses)
    if (!platform.some((a) => known.includes(a))) return as('failed', { reason: 'network.platform-moved' })
  }
  const host = runner.private_ip.includes(':') ? `[${runner.private_ip}]` : runner.private_ip
  return as('running', { healthAddress: `${host}:${peers.ports.health}` })
}

// ── The API client ────────────────────────────────────────────────────────────────────────────────────────────────

function scrub(text: string): string {
  return text
    .replace(/[A-Za-z0-9+/=_-]{40,}/g, '…')
    .replace(/\s+/g, ' ')
    .slice(0, 200)
}

function errorOf(what: string, status: number, body: string): RunnerHostError {
  const detail = scrub(json<{ error?: string }>(body, {}).error ?? '')
  const text = detail.toLowerCase()
  let code: RunnerHostErrorCode = 'unavailable'
  if (status === 401 || status === 403) code = 'unauthorized'
  else if (status === 404) code = 'not_found'
  else if (status === 409 || status === 412) code = 'conflict'
  else if (status === 408 || status === 504) code = 'timeout'
  else if (status === 400 || status === 422) code = /quota|limit|capacity|insufficient/.test(text) ? 'quota' : 'invalid'
  return new RunnerHostError(code, `fly: ${what}: HTTP ${status}${detail ? ` (${detail})` : ''}`)
}

export interface FlyApiOptions {
  url: string
  /** The API token's file (read again when it changes and after a 401). */
  tokenFile: string
  fetch?: typeof fetch
}

export class FlyApi {
  private token = ''
  private readAt = -1
  private readonly fetch: typeof fetch
  private readonly url: string

  constructor(private readonly o: FlyApiOptions) {
    this.fetch = o.fetch ?? fetch
    this.url = o.url.replace(/\/+$/, '')
  }

  private header(what: string): string {
    try {
      const changed = statSync(this.o.tokenFile).mtimeMs
      if (changed !== this.readAt || !this.token) {
        this.token = readFileSync(this.o.tokenFile, 'utf8').trim()
        this.readAt = changed
      }
    } catch {
      throw new RunnerHostError('unauthorized', `fly: ${what}: the API token's file cannot be read`)
    }
    if (!this.token || /[\r\n]/.test(this.token)) throw new RunnerHostError('unauthorized', `fly: ${what}: the API token's file holds no token`)
    return this.token.startsWith('FlyV1 ') || this.token.startsWith('Bearer ') ? this.token : `Bearer ${this.token}`
  }

  /** One call; `null` for a 404 when `missing` allows it. A 429 is tried again while the caller waits. */
  async send<T>(what: string, method: string, path: string, c: HostCall, body?: unknown, missing: 'null' | 'error' = 'error'): Promise<T | null> {
    for (let attempt = 0; ; attempt++) {
      if (c.signal.aborted) throw new RunnerHostError('timeout', `fly: ${what}: given up`)
      let res: Response
      try {
        res = await this.fetch(`${this.url}${path}`, {
          method,
          signal: c.signal,
          headers: { authorization: this.header(what), accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
      } catch (err) {
        if (err instanceof RunnerHostError) throw err
        throw new RunnerHostError(c.signal.aborted ? 'timeout' : 'unavailable', `fly: ${what}: ${c.signal.aborted ? 'given up' : 'no answer from the Machines API'}`)
      }
      const text = await res.text().catch(() => '')
      if (res.status === 429 && attempt < 4) {
        await pause(400 * (attempt + 1), c.signal)
        continue
      }
      if (res.status === 404 && missing === 'null') return null
      // A refused token is read from its file again on the next call, whatever the file's time says: a file system
      // with coarse times (Windows) can show a rotation written right after the last read with the same time.
      if (res.status === 401) this.readAt = -1
      if (!res.ok) throw errorOf(what, res.status, text)
      return json<T | null>(text, null)
    }
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

// ── The binding ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface FlyMachinesRunnerHostOptions {
  /** The Machines API; default `https://api.machines.dev`. */
  apiUrl?: string
  /** The app of the runners' Machines and the workspaces' volumes, and its API token's file. */
  runnersApp: string
  tokenFile: string
  /** The app of the gateways' Machines, and its API token's file (default: the runners' file). */
  egressApp: string
  egressTokenFile?: string
  /** The repository gateways' images come from (default: the runner image's own). */
  egressImageRepository?: string | null
  /** Fly.io's region of every Machine and volume, such as `iad`. */
  region: string
  /** What `HostVolume.encryptionKeyId` is on this host: Fly.io encrypts volumes with its own keys. */
  encryptionKeyId: string
  /** infra/runner/security/fly-init.sh's text. */
  init: string
  egress: FlyEgress
  /** How long `startSandbox` waits for the gateway and `stopSandbox` beyond the grace, in ms. */
  gatewayWaitMs?: number
  stopMarginMs?: number
  /** The pause before a Machine that Fly.io could not ask is read again, in ms. */
  unreadPauseMs?: number
  /**
   * Whose Machines these are, where several platform-api share the two apps (developers' machines, RUNNER_FLY_SCOPE):
   * every Machine this host makes carries it, and the host sees the runners that carry it and no other. Without one
   * (staging, production) it sees the runners that carry none. So one service's clean-up of runners it does not know
   * (`sweepOrphans`) never removes another's.
   */
  scope?: string | null
  /** Fly.io takes no daily snapshot of the volumes that this host makes (HST-1): a snapshot stays for its five days after the volume is gone, and no call removes it. */
  withoutCopies?: true
  /**
   * Direct hosts whose addresses are given, not looked up (RUNNER_FLY_PLATFORM_ADDRESSES): for a platform-api that
   * runs outside Fly.io's private network and cannot ask its DNS.
   */
  addresses?: Readonly<Record<string, readonly string[]>>
  /** The addresses of a direct host (default: `dns.lookup`, every address); the tests give their own. */
  resolve?: (host: string, signal: AbortSignal) => Promise<string[]>
  fetch?: typeof fetch
  now?: () => number
}

async function lookupAll(host: string, signal: AbortSignal): Promise<string[]> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(RESOLVE_TIMEOUT_MS)])
  stop.throwIfAborted()
  let onAbort = (): void => {}
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(stop.reason)
    stop.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return (await Promise.race([dnsLookup(host, { all: true, verbatim: true }), aborted])).map((a) => a.address)
  } finally {
    stop.removeEventListener('abort', onAbort)
  }
}

export class FlyMachinesRunnerHost implements RunnerHost {
  readonly name = 'fly-machines'
  readonly region: string
  readonly runnerDomain: string
  private readonly runners: FlyApi
  private readonly gateways: FlyApi
  private readonly parts: MachineParts
  private readonly resolve: (host: string, signal: AbortSignal) => Promise<string[]>
  private readonly now: () => number
  private readonly gatewayWaitMs: number
  private readonly stopMarginMs: number
  private readonly unreadPauseMs: number
  /** Secret files between `putSecretFiles` and `createSandbox`, in this process only. */
  private readonly stash = new Map<string, { secret: HostSecretFiles; at: number }>()
  private policiesAt = 0
  private platform: { host: string; addresses: string[]; at: number } | null = null

  constructor(private readonly o: FlyMachinesRunnerHostOptions) {
    if (!APP.test(o.runnersApp) || !APP.test(o.egressApp)) throw new Error('fly: the runners app and the egress app must be Fly.io app names')
    if (o.runnersApp === o.egressApp) throw new Error("fly: the gateways need an app of their own (the runners app's network policy would shut them in)")
    if (!REGION.test(o.region)) throw new Error('fly: the region must be a Fly.io region code such as iad')
    if (!o.encryptionKeyId) throw new Error('fly: encryptionKeyId is required (what volumes report as their key)')
    if (o.egressImageRepository && IMAGE.exec(`${o.egressImageRepository}@sha256:${'0'.repeat(64)}`) === null) throw new Error('fly: the egress image repository must be registry/path')
    const init = o.init.replaceAll('\r\n', '\n')
    if (!init.startsWith('#!/bin/sh\n') || !init.includes('nft -f') || !init.includes('setpriv')) throw new Error(`fly: ${INIT_FILE} is not the Machines' init script`)
    this.region = o.region
    this.runnerDomain = flyRunnerDomain(o.runnersApp)
    const url = o.apiUrl ?? FLY_API_URL
    this.runners = new FlyApi({ url, tokenFile: o.tokenFile, ...(o.fetch ? { fetch: o.fetch } : {}) })
    this.gateways = new FlyApi({ url, tokenFile: o.egressTokenFile ?? o.tokenFile, ...(o.fetch ? { fetch: o.fetch } : {}) })
    if (o.scope && !SCOPE.test(o.scope)) throw new Error('fly: the scope must be 2 to 40 lower-case letters, digits and -')
    this.parts = { init, egress: o.egress, egressImageRepository: o.egressImageRepository ?? null, scope: o.scope || null }
    const lookup = o.resolve ?? lookupAll
    const given = new Map(Object.entries(o.addresses ?? {}).map(([host, list]) => [host.toLowerCase(), [...list]] as const))
    for (const [host, list] of given) if (list.length === 0 || !list.every((a) => isIP(a))) throw new Error(`fly: the addresses given for ${host} must be IP addresses`)
    this.resolve = (host, signal) => {
      const known = given.get(host.toLowerCase())
      return known ? Promise.resolve([...known]) : lookup(host, signal)
    }
    this.now = o.now ?? Date.now
    this.gatewayWaitMs = o.gatewayWaitMs ?? 30_000
    this.stopMarginMs = o.stopMarginMs ?? 10_000
    this.unreadPauseMs = o.unreadPauseMs ?? UNREAD_PAUSE_MS
  }

  private runnersPath(rest: string): string {
    return `/v1/apps/${this.o.runnersApp}${rest}`
  }

  private gatewaysPath(rest: string): string {
    return `/v1/apps/${this.o.egressApp}${rest}`
  }

  // ── The network policies ────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Refuses unless Fly.io holds every Machine of the runners' app to the given ports (out: the gateway's and the
   * direct hosts'; in: RPC and health) and every Machine of the gateways' app to the gateway's port coming in. A
   * policy that names more, or no policy for every Machine, is not the isolation a sandbox is created under. The
   * gateway's `browse` port (AGT-8) may be named too, out of the runners and into the gateways: only a Specs agent
   * workspace's Machines open it in their own firewalls (`runnerFirewall`, `gatewayFirewall`), and only its gateway
   * listens there.
   */
  async checkPolicies(allowed: { egress: readonly number[]; ingress: readonly number[] }, c: HostCall): Promise<void> {
    if (this.now() - this.policiesAt < POLICY_TTL_MS && this.policiesAt > 0) return
    const what = 'read the network policies'
    const [runners, gateways] = await Promise.all([
      this.runners.send<FlyPolicy[]>(what, 'GET', this.runnersPath('/network_policies'), c),
      this.gateways.send<FlyPolicy[]>(what, 'GET', this.gatewaysPath('/network_policies'), c),
    ])
    const browse = Number.isInteger(this.parts.egress.module.BROWSE_PORT) ? this.parts.egress.module.BROWSE_PORT! : 3129
    const problem = policyProblem(runners ?? [], 'egress', [...allowed.egress, browse]) ?? policyProblem(runners ?? [], 'ingress', allowed.ingress)
    if (problem) throw new RunnerHostError('unavailable', `fly: the runners app ${this.o.runnersApp} ${problem}; no sandbox is created without it (docs/cloud/fly.md, "Runners")`)
    const gatewayProblem = policyProblem(gateways ?? [], 'ingress', [this.parts.egress.module.GATEWAY_PORT, browse])
    if (gatewayProblem) throw new RunnerHostError('unavailable', `fly: the gateways app ${this.o.egressApp} ${gatewayProblem}; no sandbox is created without it (docs/cloud/fly.md, "Runners")`)
    this.policiesAt = this.now()
  }

  // ── Volumes ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The Fly volume of a name: the oldest one that is not being removed (two may share a name). */
  private async flyVolume(name: string, what: string, c: HostCall): Promise<FlyVolume | null> {
    const flyName = flyVolumeName(name) ?? flyCopyName(name, this.parts.scope ?? null)
    if (!flyName) return null
    const all = (await this.runners.send<FlyVolume[]>(what, 'GET', this.runnersPath('/volumes'), c)) ?? []
    // A volume that Fly.io lists without a name, because it could not ask its host, may be this one: not known is not
    // absent (a volume taken for absent would be made a second time, empty).
    if (all.some((v) => !v.name && v.host_status !== undefined && v.host_status !== 'ok')) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io cannot reach the host of a volume right now, so the volumes are not all known`)
    const mine = all.filter((v) => v.name === flyName && !/destroy|deleted/.test(v.state ?? '')).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))
    return mine[0] ?? null
  }

  private volumeOf(name: string, v: FlyVolume): HostVolume {
    const workspace = workspaceOfFlyVolume(v.name ?? '') as string
    return { name, sizeGiB: v.size_gb ?? 0, encryptionKeyId: v.encrypted === false ? '' : this.o.encryptionKeyId, labels: { 'nexgile.managed': '1', 'nexgile.workspace': workspace } }
  }

  async getVolume(name: string, c: HostCall): Promise<HostVolume | null> {
    const v = await this.flyVolume(name, `get volume ${name}`, c)
    return v ? this.volumeOf(name, v) : null
  }

  private checkVolume(volume: HostVolume): string {
    const flyName = flyVolumeName(volume.name)
    if (!flyName) invalid('a volume must be named nexgile-ws-<workspace id> (a Fly volume has no labels; its name holds the id)')
    checkLabels(volume.labels)
    if (volume.labels['nexgile.workspace'] !== workspaceOfFlyVolume(flyName)) invalid("the volume's nexgile.workspace label must be the id in its name")
    if (!Number.isInteger(volume.sizeGiB) || volume.sizeGiB < 1 || volume.sizeGiB > 500) invalid('a volume has a whole number of GiB from 1 to 500')
    if (volume.encryptionKeyId !== this.o.encryptionKeyId) invalid(`volumes on Fly.io are encrypted by Fly.io's own key (${this.o.encryptionKeyId}); another key cannot be asked for`)
    return flyName
  }

  private async makeVolume(what: string, volume: HostVolume, c: HostCall): Promise<HostVolume> {
    const flyName = this.checkVolume(volume)
    return this.volumeOf(volume.name, await this.postVolume(what, volume.name, { name: flyName, region: this.region, size_gb: volume.sizeGiB, encrypted: true, ...(this.o.withoutCopies && { auto_backup_enabled: false }) }, c))
  }

  /** Makes the volume of a name once: two calls at the same moment leave one, and `conflict` for the other. */
  private async postVolume(what: string, name: string, body: Record<string, unknown>, c: HostCall): Promise<FlyVolume> {
    if (await this.flyVolume(name, what, c)) throw new RunnerHostError('conflict', `fly: ${what}: the volume exists`)
    const made = await this.runners.send<FlyVolume>(what, 'POST', this.runnersPath('/volumes'), c, body)
    if (!made?.id) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io answered without a volume`)
    // Fly.io lets two volumes share a name: the older one is the volume, and a create that lost the race undoes itself.
    const kept = await this.flyVolume(name, what, c)
    if (kept && kept.id !== made.id) {
      await this.runners.send(what, 'DELETE', this.runnersPath(`/volumes/${made.id}`), c, undefined, 'null')
      throw new RunnerHostError('conflict', `fly: ${what}: the volume exists`)
    }
    return made
  }

  createVolume(volume: HostVolume, c: HostCall): Promise<HostVolume> {
    return this.makeVolume(`create volume ${volume?.name}`, volume, c)
  }

  async deleteVolume(name: string, c: HostCall): Promise<void> {
    const what = `delete volume ${name}`
    const v = await this.flyVolume(name, what, c)
    if (!v) throw new RunnerHostError('not_found', `fly: ${what}: no such volume`)
    // whether it is attached is the host's to say
    if (v.host_status !== undefined && v.host_status !== 'ok') throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io cannot reach the volume's host right now`)
    if (v.attached_machine_id) throw new RunnerHostError('conflict', `fly: ${what}: the volume is attached to a sandbox`)
    await this.runners.send(what, 'DELETE', this.runnersPath(`/volumes/${v.id}`), c)
  }

  // ── Secret files ────────────────────────────────────────────────────────────────────────────────────────────────

  async putSecretFiles(secret: HostSecretFiles, c: HostCall): Promise<void> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'fly: put secret: given up')
    if (typeof secret?.name !== 'string' || !NAME.test(secret.name)) invalid('a secret name is not allowed')
    const entries = Object.entries(secret.files ?? {})
    if (entries.length === 0 || entries.length > 16) invalid('a secret holds 1 to 16 files')
    let bytes = 0
    for (const [name, text] of entries) {
      if (!FILE_NAME.test(name) || name === '.' || name === '..') invalid('a secret file name is not allowed')
      if (typeof text !== 'string') invalid('a secret file is text')
      bytes += Buffer.byteLength(text)
    }
    if (bytes > 256 * 1024) invalid('the secret files are larger than 256 KiB')
    checkLabels(secret.labels)
    const now = this.now()
    for (const [name, kept] of this.stash) if (now - kept.at > STASH_TTL_MS) this.stash.delete(name)
    this.stash.set(secret.name, { secret: { name: secret.name, files: { ...secret.files }, labels: { ...secret.labels } }, at: now })
  }

  async deleteSecretFiles(name: string, c: HostCall): Promise<void> {
    const what = `delete secret ${name}`
    const stashed = this.stash.delete(name)
    let found = stashed
    let unknown = false
    for (const machine of await this.runnerMachines(what, c)) {
      const listed = json<Record<string, string[]>>(metaOf(machine)[META.secrets], {})
      const files = listed[name]
      if (unread(machine)) {
        // Fly.io could not ask this Machine's host: its files cannot be taken away now. Fly.io keeps the metadata
        // itself, so the list of what the Machine holds is still known, unless the answer came without it.
        if (files) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io cannot reach the host of Machine ${machine.id} right now`)
        if (metaOf(machine)[META.secrets] === undefined) unknown = true
        continue
      }
      if (!files) continue
      found = true
      const mount = secretsMountOf(machine)
      const rest = Object.fromEntries(Object.entries(listed).filter(([n]) => n !== name))
      if (machine.state === 'started' || STARTING.has(machine.state ?? '')) {
        // A running Machine keeps its configuration (an update restarts it): the files go from its memory now, and
        // from the configuration when it stops (`stopSandbox`, which reads this list).
        if (mount) await this.runners.send(what, 'POST', this.runnersPath(`/machines/${machine.id}/exec`), c, { command: ['rm', '-f', '--', ...files.map((f) => `${mount}/${f}`)], timeout: 10 }).catch(() => {})
        await this.runners.send(what, 'POST', this.runnersPath(`/machines/${machine.id}/metadata/${META.secrets}`), c, { value: JSON.stringify(rest) })
      } else if (live(machine)) await this.dropSecretFiles(what, machine, rest, c)
    }
    if (!found && unknown) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io cannot reach every runner's host right now, and does not say what one of them holds`)
    if (!found) throw new RunnerHostError('not_found', `fly: ${what}: no such secret`)
  }

  /** Takes every secret file that is no longer listed out of a Machine's configuration, without launching it. */
  private async dropSecretFiles(what: string, machine: FlyMachine, listed: Record<string, string[]>, c: HostCall): Promise<void> {
    const config = machine.config as FlyMachineConfig | undefined
    const mount = secretsMountOf(machine)
    if (!config || !mount) return
    const keep = new Set(Object.values(listed).flatMap((files) => files.map((f) => `${mount}/${f}`)))
    const files = (config.files ?? []).filter((f) => !f.guest_path.startsWith(`${mount}/`) || keep.has(f.guest_path))
    const metadata: Record<string, string> = { ...config.metadata, [META.secrets]: JSON.stringify(listed) }
    if (files.length === (config.files ?? []).length && config.metadata?.[META.secrets] === metadata[META.secrets]) return
    // An update starts the Machine's events anew: how it ended is kept beside its configuration.
    const exit = exitOf(machine)
    if (exit) metadata[META.exit] = JSON.stringify({ exit_code: exit.exit_code, oom_killed: exit.oom_killed === true, requested_stop: exit.requested_stop === true })
    await this.runners.send(what, 'POST', this.runnersPath(`/machines/${machine.id}`), c, { config: { ...config, files, metadata }, skip_launch: true })
    // Fly.io shows the Machine as `replacing` for a moment after it answers; the next reader should not take that for a start.
    const deadline = this.now() + this.gatewayWaitMs
    for (;;) {
      const now = await this.runners.send<FlyMachine>(what, 'GET', this.runnersPath(`/machines/${machine.id}`), c, undefined, 'null')
      if (!now || !CHANGING.has(now.state ?? '') || c.signal.aborted || this.now() >= deadline) return
      await pause(500, c.signal)
    }
  }

  // ── Sandboxes ───────────────────────────────────────────────────────────────────────────────────────────────────

  private async runnerMachines(what: string, c: HostCall): Promise<FlyMachine[]> {
    const all = (await this.runners.send<FlyMachine[]>(what, 'GET', this.runnersPath(`/machines?metadata.${META.role}=runner`), c)) ?? []
    // One that Fly.io could not ask is listed too (`unread`); Fly.io's own filter chose it when it shows no metadata.
    return all.filter((m) => live(m) && (metaOf(m)[META.role] ?? (unread(m) ? 'runner' : '')) === 'runner' && this.mine(m))
  }

  /**
   * Whether a runner's Machine is this host's: it carries this host's scope, or none when the host has none. One that
   * Fly.io could not ask and that shows no metadata at all is kept, as above: its files and its sandbox are not
   * forgotten because a host was slow to answer.
   */
  private mine(m: FlyMachine): boolean {
    const meta = metaOf(m)
    if (unread(m) && meta[META.role] === undefined) return true
    return (meta[META.scope] ?? '') === (this.parts.scope ?? '')
  }

  /**
   * A sandbox's Machine of one role, or null when there is none. A Machine that Fly.io could not ask (`unread`) is
   * neither: it is read again, and the call fails as `unavailable` when Fly.io still cannot ask its host. So a sandbox
   * is never taken for gone, nor for one without its gateway, because a host was slow to answer Fly.io.
   */
  private async machineOf(api: FlyApi, path: string, role: 'runner' | 'gateway', sandbox: string, what: string, c: HostCall): Promise<FlyMachine | null> {
    for (let attempt = 0; ; attempt++) {
      const all = (await api.send<FlyMachine[]>(what, 'GET', `${path}/machines?metadata.${META.sandbox}=${encodeURIComponent(sandbox)}`, c)) ?? []
      // Fly.io's filter chose every Machine of the answer by the sandbox's name; one without metadata is an unread one.
      const mine = all.filter((m) => live(m) && (metaOf(m)[META.sandbox] ?? (unread(m) ? sandbox : '')) === sandbox && (metaOf(m)[META.role] ?? (unread(m) ? role : '')) === role)
      const read = mine.find((m) => !unread(m))
      if (read) return read
      const stub = mine[0]
      if (!stub) return null
      if (attempt >= UNREAD_RETRIES || c.signal.aborted) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io cannot reach the host of Machine ${stub.id} right now; what the Machine does is not known`)
      await pause(this.unreadPauseMs, c.signal)
    }
  }

  private pair(name: string, what: string, c: HostCall): Promise<[FlyMachine | null, FlyMachine | null]> {
    return Promise.all([
      this.machineOf(this.runners, this.runnersPath(''), 'runner', name, what, c),
      this.machineOf(this.gateways, this.gatewaysPath(''), 'gateway', name, what, c),
    ])
  }

  private async resolveDirect(env: Record<string, string>, what: string, c: HostCall): Promise<RunnerNetwork['direct']> {
    const out: RunnerNetwork['direct'] = []
    for (const d of directEndpoints(env)) {
      let addresses: string[]
      if (isIP(d.host)) addresses = [d.host]
      else {
        try {
          addresses = [...new Set(await this.resolve(d.host, c.signal))].filter((a) => isIP(a)).sort().slice(0, 8)
        } catch {
          if (c.signal.aborted) throw new RunnerHostError('timeout', `fly: ${what}: given up`)
          addresses = []
        }
      }
      // a name is in the error, never a URL (a URL may carry more than a host)
      if (addresses.length === 0) throw new RunnerHostError('unavailable', `fly: ${what}: the host of ${d.key} has no address from here, so the runner could not reach it`)
      out.push({ host: d.host, port: d.port, addresses })
    }
    if (!out.some((d) => directEndpoints(env).find((e) => e.key === 'NEXGILE_PLATFORM_URL')?.host === d.host)) invalid('NEXGILE_PLATFORM_URL must be set (the runner reaches platform-api directly)')
    return out
  }

  /** platform-api's addresses now, for `sandboxOf`'s check; null when they cannot be read (the check is then skipped). */
  private async platformNow(runner: FlyMachine | null, c: HostCall): Promise<string[] | null> {
    const host = directEndpoints(runner?.config?.env ?? {}).find((d) => d.key === 'NEXGILE_PLATFORM_URL')?.host
    if (!host || isIP(host)) return null
    if (this.platform && this.platform.host === host && this.now() - this.platform.at < 30_000) return this.platform.addresses
    try {
      const addresses = await this.resolve(host, c.signal)
      this.platform = { host, addresses, at: this.now() }
      return addresses
    } catch {
      return null
    }
  }

  async createSandbox(request: HostSandboxRequest, c: HostCall): Promise<HostSandbox> {
    checkSandboxRequest(request, this.runnerDomain)
    const what = `create sandbox ${request.name}`
    const gatewayPort = this.parts.egress.module.GATEWAY_PORT
    // Everything the binding adds is worked out before the first call: a refusal creates nothing.
    gatewayMachineConfig(request, this.parts, null)
    const endpoints = directEndpoints(request.env)
    await this.checkPolicies({ egress: [gatewayPort, ...endpoints.map((d) => d.port)], ingress: [request.ports.rpc, request.ports.health] }, c)
    const secrets: HostSecretFiles[] = []
    for (const name of request.secrets.names) {
      const kept = this.stash.get(name)
      if (!kept) invalid('a secret does not exist')
      secrets.push(kept.secret)
    }
    const volume = await this.flyVolume(request.volume.name, what, c)
    if (!volume) invalid('the volume does not exist')
    const [existing, leftover] = await this.pair(request.name, what, c)
    if (existing) throw new RunnerHostError('conflict', `fly: ${what}: the sandbox exists`)
    const direct = await this.resolveDirect(request.env, what, c)
    // A gateway without its runner is the binding's own leftover (a create that was cut short): it goes first.
    if (leftover) await this.gateways.send(what, 'DELETE', this.gatewaysPath(`/machines/${leftover.id}?force=true`), c, undefined, 'null')
    const made: Array<() => Promise<unknown>> = []
    const undo = { signal: AbortSignal.timeout(8_000) }
    try {
      // The gateway first, not launched and without a firewall (its init refuses to run without one): its address is
      // what the runner's firewall names. Then the runner, then the gateway learns its runner's address.
      const gateway = await this.gateways.send<FlyMachine>(what, 'POST', this.gatewaysPath('/machines'), c, { name: gatewayNameOf(request.name), region: this.region, skip_launch: true, config: gatewayMachineConfig(request, this.parts, null) })
      if (!gateway?.id || !gateway.private_ip) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io answered without the gateway's address`)
      made.push(() => this.gateways.send(`${what}: undo`, 'DELETE', this.gatewaysPath(`/machines/${gateway.id}?force=true`), undo, undefined, 'null'))
      const config = runnerMachineConfig(request, this.parts, { volumeId: volume.id, network: { gateway: gateway.private_ip, direct }, secrets })
      const runner = await this.runners.send<FlyMachine>(what, 'POST', this.runnersPath('/machines'), c, { name: request.name, region: this.region, skip_launch: true, config })
      if (!runner?.id || !runner.private_ip) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io answered without the runner's address`)
      made.push(() => this.runners.send(`${what}: undo`, 'DELETE', this.runnersPath(`/machines/${runner.id}?force=true`), undo, undefined, 'null'))
      const ready = await this.gateways.send<FlyMachine>(what, 'POST', this.gatewaysPath(`/machines/${gateway.id}`), c, { skip_launch: true, config: gatewayMachineConfig(request, this.parts, runner.private_ip) })
      // The files are in the Machine's configuration now; this process forgets them.
      for (const name of request.secrets.names) this.stash.delete(name)
      return sandboxOf(request.name, { ...runner, config }, ready ?? gateway) as HostSandbox
    } catch (err) {
      // A refusal leaves nothing of the sandbox behind. After a timeout or an outage the Machines may exist: they
      // stay, the adapter's getSandbox sees the sandbox, and startSandbox finishes the gateway.
      if (err instanceof RunnerHostError && ['quota', 'invalid', 'unauthorized', 'conflict', 'not_found'].includes(err.code)) for (const remove of made.reverse()) await remove().catch(() => {})
      throw err
    }
  }

  async getSandbox(name: string, c: HostCall): Promise<HostSandbox | null> {
    if (typeof name !== 'string' || !NAME.test(name)) return null
    const [runner, gateway] = await this.pair(name, `get sandbox ${name}`, c)
    return sandboxOf(name, runner, gateway, runner?.state === 'started' ? await this.platformNow(runner, c) : null)
  }

  /** The request a runner's Machine was made from, as far as a gateway is built from it. */
  private requestOf(name: string, runner: FlyMachine, what: string): HostSandboxRequest {
    const config = runner.config as FlyMachineConfig | undefined
    const exec = config?.processes?.[0]?.exec ?? []
    const peers = json<Peers | null>(config?.metadata?.[META.peers], null)
    const uid = Number(exec[3])
    const gid = Number(exec[4])
    if (!config?.image || !config.env || !peers || !Number.isInteger(uid) || !Number.isInteger(gid)) throw new RunnerHostError('conflict', `fly: ${what}: the runner's Machine was not made by this binding; not changing it`)
    return { name, image: config.image, env: config.env, ports: peers.ports, volume: { name: '', mountPath: '/data' }, security: { runAsUser: uid, runAsGroup: gid } } as unknown as HostSandboxRequest
  }

  async startSandbox(name: string, c: HostCall): Promise<void> {
    const what = `start sandbox ${name}`
    if (typeof name !== 'string' || !NAME.test(name)) throw new RunnerHostError('not_found', `fly: ${what}: no such sandbox`)
    let [runner, gateway] = await this.settled(name, what, c)
    if (!runner) throw new RunnerHostError('not_found', `fly: ${what}: no such sandbox`)
    const state = runner.state ?? ''
    const running = state === 'started' || STARTING.has(state)
    const request = this.requestOf(name, runner, what)
    const peers = json<Peers | null>(runner.config?.metadata?.[META.peers], null) as Peers
    if (!runner.private_ip) throw new RunnerHostError('unavailable', `fly: ${what}: the runner's Machine has no address`)
    // The gateway: made again when it is gone, and told its runner's address when it does not hold it.
    if (!gateway) {
      if (running) throw new RunnerHostError('conflict', `fly: ${what}: the sandbox runs without its egress gateway; stop it first`)
      gateway = await this.gateways.send<FlyMachine>(what, 'POST', this.gatewaysPath('/machines'), c, { name: gatewayNameOf(name), region: this.region, skip_launch: true, config: gatewayMachineConfig(request, this.parts, runner.private_ip) })
      if (!gateway?.id || !gateway.private_ip) throw new RunnerHostError('unavailable', `fly: ${what}: Fly.io answered without the gateway's address`)
    } else if (gateway.config?.metadata?.[META.runner] !== runner.private_ip) {
      if (running) throw new RunnerHostError('conflict', `fly: ${what}: the sandbox's egress gateway does not know it; stop it first`)
      gateway = (await this.gateways.send<FlyMachine>(what, 'POST', this.gatewaysPath(`/machines/${gateway.id}`), c, { skip_launch: true, config: gatewayMachineConfig(request, this.parts, runner.private_ip) })) ?? gateway
    }
    if (running) {
      if (ENDED.has(gateway.state ?? '') || gateway.state === 'created') await this.launch(this.gateways, this.gatewaysPath(''), gateway, what, c)
      return
    }
    // The runner's firewall names the gateway's and the platform's addresses of now.
    const direct = await this.resolveDirect(request.env, what, c)
    const next: Peers = { gateway: gateway.private_ip as string, direct, ports: peers.ports }
    if (JSON.stringify(next) !== JSON.stringify(peers)) {
      const config = runner.config as FlyMachineConfig
      const keep = config.files.filter((f) => f.guest_path !== `${FLY_DIR}/firewall.nft` && f.guest_path !== `${FLY_DIR}/hosts`)
      const files = [...keep, ...networkFiles(name, config.env, next, this.parts.egress.module)]
      runner = (await this.runners.send<FlyMachine>(what, 'POST', this.runnersPath(`/machines/${runner.id}`), c, { skip_launch: true, config: { ...config, files, metadata: { ...config.metadata, [META.peers]: JSON.stringify(next) } } })) ?? runner
    }
    await this.checkPolicies({ egress: [this.parts.egress.module.GATEWAY_PORT, ...direct.map((d) => d.port)], ingress: [peers.ports.rpc, peers.ports.health] }, c)
    // An update without a launch leaves a Machine `replacing` for a moment: nothing is asked of it until that is over.
    ;[runner, gateway] = (await this.settled(name, what, c)) as [FlyMachine, FlyMachine]
    if (!runner || !gateway) throw new RunnerHostError('conflict', `fly: ${what}: the sandbox changed while it was started`)
    if (gateway.state !== 'started') {
      if (!STARTING.has(gateway.state ?? '')) await this.launch(this.gateways, this.gatewaysPath(''), gateway, what, c)
      await this.waitFor(this.gateways, this.gatewaysPath(`/machines/${gateway.id}`), 'started', this.gatewayWaitMs, `${what}: its egress gateway`, c)
    }
    await this.launch(this.runners, this.runnersPath(''), runner, what, c)
  }

  /**
   * Starts a Machine that does not run. Fly.io refuses to start one that was made without a launch and has not
   * changed since: it stays `created`, and a start answers 412 for as long as it does (measured on staging on
   * 17 December 2026, on a new runner each time). Its configuration is sent once more, still without a launch, which
   * leaves it `stopped`; that is waited for, and then it starts.
   */
  private async launch(api: FlyApi, base: string, machine: FlyMachine, what: string, c: HostCall): Promise<void> {
    const path = `${base}/machines/${machine.id}`
    if (machine.state === 'created') {
      await api.send(what, 'POST', path, c, { skip_launch: true, config: machine.config })
      const deadline = this.now() + this.gatewayWaitMs
      for (;;) {
        const now = await api.send<FlyMachine>(what, 'GET', path, c, undefined, 'null')
        if (now && !unread(now) && !CHANGING.has(now.state ?? '')) break
        if (c.signal.aborted || this.now() >= deadline) throw new RunnerHostError('timeout', `fly: ${what}: Fly.io is still changing Machine ${machine.id}`)
        await pause(500, c.signal)
      }
    }
    await api.send(what, 'POST', `${path}/start`, c)
  }

  /** A sandbox's two Machines once Fly.io has finished writing their configuration (`CHANGING`). */
  private async settled(name: string, what: string, c: HostCall): Promise<[FlyMachine | null, FlyMachine | null]> {
    const deadline = this.now() + this.gatewayWaitMs
    for (;;) {
      const pair = await this.pair(name, what, c)
      if (!pair.some((m) => m && CHANGING.has(m.state ?? ''))) return pair
      if (c.signal.aborted || this.now() >= deadline) throw new RunnerHostError('timeout', `fly: ${what}: Fly.io is still changing its Machines`)
      await pause(1_000, c.signal)
    }
  }

  /** Waits until a Machine is started, or has ended, by reading it once a second (well under Fly.io's rate limit). */
  private async waitFor(api: FlyApi, path: string, state: 'started' | 'stopped', ms: number, what: string, c: HostCall): Promise<void> {
    const deadline = this.now() + ms
    for (;;) {
      const now = await api.send<FlyMachine>(what, 'GET', path, c, undefined, 'null')
      const at = now?.state ?? ''
      // an answer Fly.io gave without asking the host holds an old state: it is read again
      const known = !unread(now)
      if (known && (state === 'stopped' ? !live(now) || ENDED.has(at) || at === 'created' : at === 'started')) return
      if (known && state === 'started' && (!live(now) || ENDED.has(at) || at === 'failed' || at === 'launch_failed')) throw new RunnerHostError('unavailable', `fly: ${what} did not start (${/^[a-z_]{1,40}$/.test(at) ? at : 'gone'})`)
      if (c.signal.aborted || this.now() >= deadline) throw new RunnerHostError('timeout', `fly: ${what} is not ${state} after ${Math.round(ms / 1000)} s`)
      await pause(1_000, c.signal)
    }
  }

  async stopSandbox(name: string, graceSeconds: number, c: HostCall): Promise<void> {
    const what = `stop sandbox ${name}`
    if (typeof name !== 'string' || !NAME.test(name)) throw new RunnerHostError('not_found', `fly: ${what}: no such sandbox`)
    const [runner, gateway] = await this.pair(name, what, c)
    if (!runner) throw new RunnerHostError('not_found', `fly: ${what}: no such sandbox`)
    const grace = Math.max(1, Math.min(300, Math.ceil(graceSeconds)))
    // The runner first: it flushes through its gateway.
    if (runner.state === 'started' || STARTING.has(runner.state ?? '') || runner.state === 'stopping') {
      if (runner.state !== 'stopping') await this.runners.send(what, 'POST', this.runnersPath(`/machines/${runner.id}/stop`), c, { signal: 'SIGTERM', timeout: `${grace}s` })
      await this.waitFor(this.runners, this.runnersPath(`/machines/${runner.id}`), 'stopped', grace * 1000 + this.stopMarginMs, what, c)
    }
    if (gateway && (gateway.state === 'started' || STARTING.has(gateway.state ?? ''))) {
      await this.gateways.send(what, 'POST', this.gatewaysPath(`/machines/${gateway.id}/stop`), c, { signal: 'SIGTERM', timeout: '5s' }).catch((err) => {
        if (!(err instanceof RunnerHostError && (err.code === 'conflict' || err.code === 'not_found'))) throw err
      })
    }
    // Secret files that were deleted while the Machine ran leave its configuration now.
    const stopped = await this.machineOf(this.runners, this.runnersPath(''), 'runner', name, what, c)
    if (stopped && ENDED.has(stopped.state ?? '')) await this.dropSecretFiles(what, stopped, json<Record<string, string[]>>(metaOf(stopped)[META.secrets], {}), c)
  }

  async deleteSandbox(name: string, c: HostCall): Promise<void> {
    const what = `delete sandbox ${name}`
    if (typeof name !== 'string' || !NAME.test(name)) throw new RunnerHostError('not_found', `fly: ${what}: no such sandbox`)
    const [runner, gateway] = await this.pair(name, what, c)
    if (!runner && !gateway) throw new RunnerHostError('not_found', `fly: ${what}: no such sandbox`)
    if (runner) await this.runners.send(what, 'DELETE', this.runnersPath(`/machines/${runner.id}?force=true`), c, undefined, 'null')
    if (gateway) await this.gateways.send(what, 'DELETE', this.gatewaysPath(`/machines/${gateway.id}?force=true`), c, undefined, 'null')
  }

  async listSandboxes(labels: Record<string, string>, c: HostCall): Promise<HostSandbox[]> {
    checkLabels(labels)
    const what = 'list sandboxes'
    const [runners, gateways] = await Promise.all([
      this.runnerMachines(what, c),
      this.gateways.send<FlyMachine[]>(what, 'GET', this.gatewaysPath(`/machines?metadata.${META.role}=gateway`), c),
    ])
    const out: HostSandbox[] = []
    for (const runner of runners) {
      // A Machine that Fly.io could not ask is listed by what Fly.io keeps of it: a sandbox does not leave the list,
      // and no gateway is called missing, because a host was slow to answer (`sandboxOf` gives it no phase of now).
      const name = metaOf(runner)[META.sandbox]
      if (!name) continue
      const own = json<Record<string, string>>(metaOf(runner)[META.labels], {})
      if (!Object.entries(labels).every(([k, v]) => own[k] === v)) continue
      const gateway = (gateways ?? []).find((g) => live(g) && metaOf(g)[META.sandbox] === name && metaOf(g)[META.role] === 'gateway') ?? (gateways ?? []).find((g) => unread(g) && g.name === gatewayNameOf(name)) ?? null
      const sandbox = sandboxOf(name, runner, gateway)
      if (sandbox) out.push(sandbox)
    }
    return out
  }

  // ── Snapshots: Fly.io's own daily ones only ─────────────────────────────────────────────────────────────────────

  async createSnapshot(snapshot: { name: string; volumeName: string; tags: Record<string, string> }, c: HostCall): Promise<HostSnapshot> {
    if (!(await this.flyVolume(snapshot.volumeName, `create snapshot ${snapshot.name}`, c))) throw new RunnerHostError('not_found', 'fly: create snapshot: no such volume')
    return invalid('named snapshots are not built on Fly.io (Fly.io keeps its own daily snapshot of each volume for 5 days)')
  }

  async getSnapshot(_name: string, c: HostCall): Promise<HostSnapshot | null> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'fly: get snapshot: given up')
    return null
  }

  async listSnapshots(_volumeName: string, c: HostCall): Promise<HostSnapshot[]> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'fly: list snapshots: given up')
    return []
  }

  async deleteSnapshot(_name: string, c: HostCall): Promise<void> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'fly: delete snapshot: given up')
    throw new RunnerHostError('not_found', 'fly: delete snapshot: no such snapshot')
  }

  async restoreSnapshot(_restore: { snapshotName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'fly: restore snapshot: given up')
    throw new RunnerHostError('not_found', 'fly: restore snapshot: no such snapshot')
  }

  async copySnapshot(_copy: { snapshotName: string; region: string; name: string }, c: HostCall): Promise<HostSnapshot> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'fly: copy snapshot: given up')
    throw new RunnerHostError('not_found', 'fly: copy snapshot: no such snapshot')
  }

  // ── Copies for threads (MCH-1): forks ───────────────────────────────────────────────────────────────────────────

  /**
   * A copy is a fork of the workspace's volume, and a thread's volume a fork of the copy (`source_volume_id`,
   * https://docs.fly.io/api/machines/volumes/create-volume). A fork has the size and the encryption of its source, so
   * `size_gb` is not sent, and the volume of a thread that has more room is extended afterwards. Fly.io takes the fork of
   * the moment of the call and moves the data in the background (`hydrating`), so the workspace goes on after the answer.
   * No daily snapshots of either: they would stay for days after the thread is over.
   */
  readonly copyHoldMaxMs = 10_000

  private copyView(name: string, v: FlyVolume): HostCopy {
    const state = v.state ?? ''
    return { name, createdAt: v.created_at ?? new Date(0).toISOString(), isCut: true, isReady: state === 'created', ...(/fail|error/.test(state) ? { failed: `Fly.io says ${state}` } : {}) }
  }

  async createCopy(copy: { name: string; volumeName: string }, c: HostCall): Promise<HostCopy> {
    const what = `create copy ${copy.name}`
    const flyName = flyCopyName(copy.name, this.parts.scope ?? null)
    if (!flyName) invalid('a copy must be named nexgile-copy-<20 hex digits>')
    const source = flyVolumeName(copy.volumeName) ? await this.flyVolume(copy.volumeName, what, c) : null
    if (!source) throw new RunnerHostError('not_found', `fly: ${what}: no such volume`)
    return this.copyView(copy.name, await this.fork(what, copy.name, flyName, source, c))
  }

  private fork(what: string, name: string, flyName: string, source: FlyVolume, c: HostCall): Promise<FlyVolume> {
    return this.postVolume(what, name, { name: flyName, region: this.region, source_volume_id: source.id, auto_backup_enabled: false }, c)
  }

  async getCopy(name: string, c: HostCall): Promise<HostCopy | null> {
    const v = COPY_NAME.test(name) ? await this.flyVolume(name, `get copy ${name}`, c) : null
    return v ? this.copyView(name, v) : null
  }

  async listCopies(c: HostCall): Promise<HostCopy[]> {
    const all = (await this.runners.send<FlyVolume[]>('list copies', 'GET', this.runnersPath('/volumes'), c)) ?? []
    return all.flatMap((v) => {
      const name = /destroy|deleted/.test(v.state ?? '') ? null : copyOfFlyVolume(v.name ?? '', this.parts.scope ?? null)
      return name ? [this.copyView(name, v)] : []
    })
  }

  async deleteCopy(name: string, c: HostCall): Promise<void> {
    if (!COPY_NAME.test(name)) throw new RunnerHostError('not_found', 'fly: delete copy: no such copy')
    await this.deleteVolume(name, c)
  }

  async createVolumeFromCopy(from: { copyName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume> {
    const what = `create volume ${from.volume?.name} from ${from.copyName}`
    const flyName = this.checkVolume(from.volume)
    const source = COPY_NAME.test(from.copyName) ? await this.flyVolume(from.copyName, what, c) : null
    if (!source) throw new RunnerHostError('not_found', `fly: ${what}: no such copy`)
    if (!this.copyView(from.copyName, source).isReady) throw new RunnerHostError('unavailable', `fly: ${what}: the copy is not ready`)
    const made = this.volumeOf(from.volume.name, await this.fork(what, from.volume.name, flyName, source, c))
    if (made.sizeGiB >= from.volume.sizeGiB) return made
    await this.growVolume(from.volume.name, from.volume.sizeGiB, c)
    return { ...made, sizeGiB: from.volume.sizeGiB }
  }

  async growVolume(name: string, sizeGiB: number, c: HostCall): Promise<void> {
    const what = `grow volume ${name}`
    const v = await this.flyVolume(name, what, c)
    if (!v) throw new RunnerHostError('not_found', `fly: ${what}: no such volume`)
    if ((v.size_gb ?? 0) < sizeGiB) await this.runners.send(what, 'PUT', this.runnersPath(`/volumes/${v.id}/extend`), c, { size_gb: sizeGiB })
  }
}

/** The secrets folder of a runner's Machine: the fifth argument of its init line. */
function secretsMountOf(machine: FlyMachine): string | null {
  const mount = machine.config?.processes?.[0]?.exec?.[6]
  return typeof mount === 'string' && ABSOLUTE_PATH.test(mount) ? mount : null
}

/**
 * Why an app's policies do not hold every Machine to `allowed` in a direction, or null when they do: a policy for
 * every Machine must have a rule in that direction (Fly.io then refuses the rest), and no policy may allow anything
 * but TCP to the allowed ports.
 */
export function policyProblem(policies: readonly FlyPolicy[], direction: 'egress' | 'ingress', allowed: readonly number[]): string | null {
  let covered = false
  for (const p of policies) {
    const all = (p.netpolSelector ?? p.selector)?.all === true
    for (const rule of p.rules ?? []) {
      if (rule.direction !== direction) continue
      if (rule.action !== 'allow') continue
      if (all) covered = true
      for (const at of rule.ports ?? []) if (at.protocol !== 'tcp' || !allowed.includes(at.port ?? -1)) return `has a network policy that allows ${direction} beyond TCP ${[...new Set(allowed)].join(', ')}`
    }
  }
  return covered ? null : `has no network policy that limits ${direction} for every Machine`
}
