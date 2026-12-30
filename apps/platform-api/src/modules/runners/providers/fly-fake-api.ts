/**
 * Fly.io's Machines API in memory, for the tests of `fly-machines-host.ts` (ADR 0015): the calls the binding makes,
 * answered the way Fly.io answered them on 2026-12-17 (docs/cloud/fly.md, "What was measured"):
 *
 * - a Machine made with `skip_launch` is `created`, and a start of it is refused (412) for as long as it is; a second
 *   one of the same name in an app is 409;
 * - an update without a launch leaves a Machine `replacing` for a moment, then `stopped`, and starts its events anew;
 * - a Machine whose host Fly.io could not ask is answered all the same (200): `host_status` `unreachable`, no `config`,
 *   no events, the state Fly.io last knew, and `incomplete_config` with what Fly.io keeps itself (`unreachable()`);
 * - `exec` answers 412 on a Machine that is not started; a missing Machine is 404 `machine not found`;
 * - a volume with `source_volume_id` is a fork: the source's size, no `size_gb`, `hydrating` for a while; a volume grows and never shrinks;
 * - two volumes may share a name; a volume is attached to the one Machine that mounts it;
 * - a Machine's private address is fixed when it is made.
 *
 * It also plays fly-init.sh's first rule: a Machine without `/run/nexgile-fly/firewall.nft` ends with code 78 as soon
 * as it is started. And it is stricter than Fly.io where the binding must never go: an update of a started Machine
 * is refused, as is a start while a Machine is `replacing`.
 *
 * With `health: true` a Machine's address is a loopback one (127.77.x.y, and the next number for each further fake) and a started runner answers `GET /health`
 * on its health port there, as a runner does on 6PN: PLT-07's provider contract asks it. Loopback addresses beyond
 * 127.0.0.1 exist on Linux and Windows, not on macOS.
 *
 * Only for test files. Not a socket server: `fetch` is handed to the binding.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface FakeEvent {
  type: string
  status: string
  timestamp: number
  request?: { exit_event?: { exit_code: number; oom_killed: boolean; requested_stop: boolean } }
}

export interface FakeMachineConfig {
  image?: string
  guest?: { cpu_kind: string; cpus: number; memory_mb: number }
  env?: Record<string, string>
  metadata?: Record<string, string>
  files?: Array<{ guest_path: string; raw_value?: string }>
  mounts?: Array<{ volume: string; path: string }>
  processes?: Array<{ exec: string[]; user: string }>
  restart?: unknown
  auto_destroy?: boolean
}

export interface FakeMachine {
  app: string
  id: string
  name: string
  state: string
  region: string
  private_ip: string
  config: FakeMachineConfig
  events: FakeEvent[]
  /** Reads that still answer `replacing` after an update. */
  changing: number
  /** Reads that Fly.io answers without asking the Machine's host; `bare`: without the metadata it keeps. */
  unreachable?: number
  bare?: boolean
}

export interface FakeVolume {
  app: string
  id: string
  name: string
  state: string
  size_gb: number
  region: string
  encrypted: boolean
  attached_machine_id: string | null
  created_at: string
  /** Fly.io's word on the volume's host; absent is `ok`. */
  host_status?: string
  files: Map<string, string>
}

export interface FakeCall {
  method: string
  app: string
  /** The path below `/v1/apps/<app>`, with its query. */
  path: string
  body: any
}

export const FIREWALL_PATH = '/run/nexgile-fly/firewall.nft'

function answer(status: number, body: unknown): Response {
  if (status === 204) return new Response(null, { status })
  return new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

let withHealth = 0

export class FakeFlyApi {
  readonly url = 'https://fly-api.stub.invalid'
  readonly calls: FakeCall[] = []
  readonly machines = new Map<string, FakeMachine>()
  readonly volumes = new Map<string, FakeVolume>()
  readonly policies = new Map<string, unknown[]>()
  readonly execs: Array<{ machine: string; command: string[] }> = []
  /** Every `authorization` header seen, by app. */
  readonly authorizations = new Map<string, Set<string>>()
  /** How many reads answer `replacing` after an update (Fly.io: a few seconds). */
  settleReads = 0
  /** How many reads a fork of a volume answers `hydrating` before `created` (Fly.io moves the data in the background). */
  forkReads = 0
  private readonly hydrating = new Map<string, number>()
  private readonly dir = mkdtempSync(join(tmpdir(), 'fly-fake-api-'))
  private readonly tokens = new Map<string, string>()
  private readonly failures: Array<{ method: string; path: RegExp; status: number; body: unknown; times: number }> = []
  private readonly servers = new Map<string, ReturnType<typeof Bun.serve>>()
  private serial = 0
  /** Two fakes of one test file serve health at the same time, each on addresses of its own. */
  private readonly net: number
  private clock = Date.parse('2026-12-17T22:00:00Z')

  constructor(
    readonly apps: readonly string[],
    private readonly o: { health?: boolean } = {},
  ) {
    this.net = 77 + (o.health ? withHealth++ % 100 : 0)
    for (const app of apps) this.setToken(app, `FlyV1 fm2_${app}_${'t'.repeat(48)}`)
  }

  close(): void {
    for (const server of this.servers.values()) server.stop(true)
    this.servers.clear()
    rmSync(this.dir, { recursive: true, force: true })
  }

  /** A started runner answers its health port; any other state closes it. */
  private serve(m: FakeMachine | undefined, id: string): void {
    if (!this.o.health) return
    const port = Number((JSON.parse(m?.config.metadata?.nexgile_peers ?? '{}') as { ports?: { health?: number } }).ports?.health)
    const up = m?.state === 'started' && m.config.metadata?.nexgile_role === 'runner' && Number.isInteger(port)
    const server = this.servers.get(id)
    if (up && !server && m) this.servers.set(id, Bun.serve({ hostname: m.private_ip, port, fetch: (req) => (new URL(req.url).pathname === '/health' ? new Response('ok') : new Response('not found', { status: 404 })) }))
    if (!up && server) {
      server.stop(true)
      this.servers.delete(id)
    }
  }

  /** The file of an app's API token, as RUNNER_FLY_API_TOKEN_FILE names it. */
  tokenFile(app: string): string {
    return join(this.dir, `${app}.token`)
  }

  tokenOf(app: string): string {
    return this.tokens.get(app) ?? ''
  }

  /** A new token for an app, written to its file (a rotation). */
  setToken(app: string, token: string): void {
    this.tokens.set(app, token)
    writeFileSync(this.tokenFile(app), `${token}\n`)
  }

  /** The next call that matches answers `status` (`times` calls). */
  fail(method: string, path: RegExp, status: number, body: unknown = { error: 'injected' }, times = 1): void {
    this.failures.push({ method, path, status, body, times })
  }

  machineNamed(app: string, name: string): FakeMachine | undefined {
    return [...this.machines.values()].find((m) => m.app === app && m.name === name)
  }

  /** The text of a file in a Machine's configuration (null: not there). */
  fileOf(machine: FakeMachine, path: string): string | null {
    const found = machine.config.files?.find((f) => f.guest_path === path)
    return found?.raw_value === undefined ? null : Buffer.from(found.raw_value, 'base64').toString('utf8')
  }

  /** The Machine's main process ends by itself. */
  exit(id: string, how: { code: number; oom?: boolean }): void {
    const m = this.machines.get(id)
    if (!m) throw new Error(`fake fly: no machine ${id}`)
    m.state = 'stopped'
    m.events.unshift({ type: 'exit', status: 'stopped', timestamp: this.tick(), request: { exit_event: { exit_code: how.code, oom_killed: how.oom === true, requested_stop: false } } })
    this.serve(m, id)
  }

  /** Fly.io moved the Machine to another host: a new private address. */
  move(id: string): void {
    const m = this.machines.get(id)
    if (!m) throw new Error(`fake fly: no machine ${id}`)
    m.private_ip = this.address(m.app)
  }

  private tick(): number {
    this.clock += 1000
    return this.clock
  }

  private address(app: string): string {
    if (this.o.health) {
      const n = ++this.serial
      return `127.${this.net}.${(n >> 8) & 255}.${n & 255}`
    }
    return `fdaa:0:${(this.apps.indexOf(app) + 1).toString(16)}:a7b:${(++this.serial).toString(16)}:0:0:2`
  }

  /** The next `reads` answers about a Machine are the ones Fly.io gives when it cannot ask the Machine's host. */
  unreachable(id: string, reads: number, o: { bare?: boolean } = {}): void {
    const m = this.machines.get(id)
    if (!m) throw new Error(`fake fly: no machine ${id}`)
    m.unreachable = reads
    m.bare = o.bare === true
  }

  private view(m: FakeMachine): Record<string, unknown> {
    const { app: _app, changing: _changing, unreachable: _unreachable, bare: _bare, ...rest } = m
    if ((m.unreachable ?? 0) > 0) {
      m.unreachable = (m.unreachable ?? 0) - 1
      const { image, guest, metadata, mounts, restart, processes } = structuredClone(m.config)
      return { id: m.id, name: m.name, state: m.state, region: m.region, private_ip: m.private_ip, host_status: 'unreachable', config: null, incomplete_config: m.bare ? { image, guest } : { image, guest, metadata, mounts, restart, processes } }
    }
    if (m.changing > 0) {
      m.changing--
      return { ...structuredClone(rest), state: 'replacing', host_status: 'ok' }
    }
    return { ...structuredClone(rest), host_status: 'ok' }
  }

  private volumeId(): string {
    return `vol_${(++this.serial).toString(36).padStart(8, '0')}`
  }

  private volumeView(v: FakeVolume): Record<string, unknown> {
    const { app: _app, files: _files, ...rest } = v
    const left = this.hydrating.get(v.id)
    if (left !== undefined) {
      if (left <= 1) {
        this.hydrating.delete(v.id)
        v.state = 'created'
      } else this.hydrating.set(v.id, left - 1)
    }
    return { ...rest }
  }

  private mount(m: FakeMachine, mounts: FakeMachineConfig['mounts']): Response | null {
    for (const at of mounts ?? []) {
      const v = this.volumes.get(at.volume)
      if (!v || v.app !== m.app) return answer(422, { error: `volume ${at.volume} not found` })
      if (v.attached_machine_id && v.attached_machine_id !== m.id) return answer(422, { error: `volume ${at.volume} is attached to another machine` })
    }
    for (const v of this.volumes.values()) if (v.attached_machine_id === m.id) v.attached_machine_id = null
    for (const at of mounts ?? []) (this.volumes.get(at.volume) as FakeVolume).attached_machine_id = m.id
    return null
  }

  readonly fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = (init?.method ?? 'GET').toUpperCase()
    init?.signal?.throwIfAborted()
    const match = /^\/v1\/apps\/([^/]+)(\/.*)$/.exec(url.pathname)
    if (url.origin !== this.url || !match) return answer(404, { error: 'not found' })
    const app = match[1] as string
    const rest = match[2] as string
    const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : undefined
    this.calls.push({ method, app, path: `${rest}${url.search}`, body })
    const sent = new Headers(init?.headers).get('authorization') ?? ''
    const seen = this.authorizations.get(app) ?? new Set<string>()
    seen.add(sent)
    this.authorizations.set(app, seen)
    if (!this.apps.includes(app)) return answer(404, { error: 'app not found' })
    if (sent !== this.tokens.get(app)) return answer([...this.tokens.values()].includes(sent) ? 403 : 401, { error: 'unauthorized' })
    const failure = this.failures.find((f) => f.method === method && f.path.test(`${rest}${url.search}`))
    if (failure) {
      if (--failure.times <= 0) this.failures.splice(this.failures.indexOf(failure), 1)
      return answer(failure.status, failure.body)
    }

    if (rest === '/network_policies' && method === 'GET') return answer(200, this.policies.get(app) ?? [])

    if (rest === '/volumes') {
      if (method === 'GET') return answer(200, [...this.volumes.values()].filter((v) => v.app === app).map((v) => this.volumeView(v)))
      if (method === 'POST') {
        if (typeof body?.name !== 'string' || !/^[a-z0-9_]{1,30}$/.test(body.name)) return answer(400, { error: 'invalid volume name' })
        if (body.source_volume_id !== undefined) {
          // A fork has the size and the encryption of its source; a request that names a size as well is refused
          const source = this.volumes.get(body.source_volume_id)
          if (!source || source.app !== app) return answer(404, { error: 'source volume not found' })
          if (body.size_gb !== undefined || body.snapshot_id !== undefined) return answer(400, { error: 'size_gb and snapshot_id cannot be set with source_volume_id' })
          if (source.state !== 'created') return answer(412, { error: `failed_precondition: source volume is ${source.state}` })
          const fork: FakeVolume = { ...source, id: this.volumeId(), name: body.name, state: this.forkReads > 0 ? 'hydrating' : 'created', region: body.region ?? source.region, attached_machine_id: null, created_at: new Date(this.tick()).toISOString(), files: new Map(source.files) }
          if (this.forkReads > 0) this.hydrating.set(fork.id, this.forkReads)
          this.volumes.set(fork.id, fork)
          return answer(201, this.volumeView(fork))
        }
        if (!Number.isInteger(body.size_gb)) return answer(400, { error: 'size_gb is required' })
        const v: FakeVolume = { app, id: this.volumeId(), name: body.name, state: 'created', size_gb: body.size_gb, region: body.region, encrypted: body.encrypted !== false, attached_machine_id: null, created_at: new Date(this.tick()).toISOString(), files: new Map() }
        this.volumes.set(v.id, v)
        return answer(201, this.volumeView(v))
      }
    }
    const extended = /^\/volumes\/([^/]+)\/extend$/.exec(rest)
    if (extended && method === 'PUT') {
      const v = this.volumes.get(extended[1] as string)
      if (!v || v.app !== app) return answer(404, { error: 'volume not found' })
      if (!Number.isInteger(body?.size_gb) || body.size_gb < v.size_gb) return answer(422, { error: 'a volume can only be extended' })
      v.size_gb = body.size_gb
      return answer(200, { needs_restart: v.attached_machine_id !== null, volume: this.volumeView(v) })
    }
    const volume = /^\/volumes\/([^/]+)$/.exec(rest)
    if (volume && method === 'DELETE') {
      const v = this.volumes.get(volume[1] as string)
      if (!v || v.app !== app) return answer(404, { error: 'volume not found' })
      if (v.attached_machine_id) return answer(409, { error: 'volume is attached' })
      this.volumes.delete(v.id)
      return answer(200, this.volumeView(v))
    }

    if (rest === '/machines') {
      if (method === 'GET') {
        const wanted = [...url.searchParams].filter(([k]) => k.startsWith('metadata.')).map(([k, v]) => [k.slice('metadata.'.length), v] as const)
        return answer(200, [...this.machines.values()].filter((m) => m.app === app && wanted.every(([k, v]) => m.config.metadata?.[k] === v)).map((m) => this.view(m)))
      }
      if (method === 'POST') {
        if (typeof body?.name !== 'string' || !body.config?.image || typeof body.region !== 'string') return answer(400, { error: 'invalid machine' })
        if (this.machineNamed(app, body.name)) return answer(409, { error: 'already_exists: unique machine name violation' })
        const m: FakeMachine = { app, id: (++this.serial).toString(16).padStart(14, '0'), name: body.name, state: body.skip_launch ? 'created' : 'started', region: body.region, private_ip: this.address(app), config: structuredClone(body.config), events: [{ type: 'launch', status: 'created', timestamp: this.tick() }], changing: 0 }
        const refused = this.mount(m, m.config.mounts)
        if (refused) return refused
        this.machines.set(m.id, m)
        return answer(200, this.view(m))
      }
    }
    const one = /^\/machines\/([^/]+)(?:\/(start|stop|exec|metadata\/[A-Za-z0-9_]+))?$/.exec(rest)
    if (one) {
      const m = this.machines.get(one[1] as string)
      if (!m || m.app !== app) return answer(404, { error: 'machine not found' })
      const action = one[2]
      if (!action && method === 'GET') return answer(200, this.view(m))
      if (!action && method === 'DELETE') {
        if (m.state === 'started' && url.searchParams.get('force') !== 'true') return answer(412, { error: 'failed_precondition: machine is running' })
        this.machines.delete(m.id)
        this.serve(undefined, m.id)
        for (const v of this.volumes.values()) if (v.attached_machine_id === m.id) v.attached_machine_id = null
        return answer(200, { ok: true })
      }
      if (!action && method === 'POST') {
        // the fake's own rule: the binding never changes a Machine that runs (Fly.io would restart it)
        if (m.state === 'started') return answer(400, { error: 'fake fly: an update of a started machine' })
        if (!body?.config?.image) return answer(400, { error: 'invalid machine' })
        const refused = this.mount(m, body.config.mounts)
        if (refused) return refused
        m.config = structuredClone(body.config)
        m.state = body.skip_launch ? 'stopped' : 'started'
        m.events = [
          { type: 'update', status: m.state, timestamp: this.tick() },
          { type: 'launch', status: 'created', timestamp: this.tick() },
        ]
        m.changing = this.settleReads
        return answer(200, this.view(m))
      }
      if (action === 'start' && method === 'POST') {
        if (m.changing > 0) return answer(412, { error: 'failed_precondition: machine is replacing' })
        if (m.state === 'started') return answer(200, { ok: true })
        // Fly.io, measured 2026-12-17: 30 starts in 42 s, each refused, until the Machine was updated
        if (m.state === 'created') return answer(412, { error: "failed_precondition: unable to start machine from current state: 'created'" })
        if (!m.config.files?.some((f) => f.guest_path === FIREWALL_PATH)) {
          // fly-init.sh: no firewall, no process
          this.exit(m.id, { code: 78 })
          return answer(200, { ok: true })
        }
        m.state = 'started'
        m.events.unshift({ type: 'start', status: 'started', timestamp: this.tick() })
        this.serve(m, m.id)
        return answer(200, { ok: true })
      }
      if (action === 'stop' && method === 'POST') {
        if (m.state === 'started') {
          m.state = 'stopped'
          m.events.unshift({ type: 'exit', status: 'stopped', timestamp: this.tick(), request: { exit_event: { exit_code: 0, oom_killed: false, requested_stop: true } } })
          this.serve(m, m.id)
        }
        return answer(200, { ok: true })
      }
      if (action === 'exec' && method === 'POST') {
        if (m.state !== 'started') return answer(412, { error: 'failed_precondition: machine not running' })
        this.execs.push({ machine: m.id, command: body?.command ?? [] })
        return answer(200, { stdout: '', stderr: '', exit_code: 0 })
      }
      if (action?.startsWith('metadata/') && method === 'POST') {
        m.config.metadata = { ...m.config.metadata, [action.slice('metadata/'.length)]: String(body?.value ?? '') }
        m.events.unshift({ type: 'metadata_update', status: m.state, timestamp: this.tick() })
        return answer(204, undefined)
      }
    }
    return answer(404, { error: 'not found' })
  }) as typeof fetch
}
