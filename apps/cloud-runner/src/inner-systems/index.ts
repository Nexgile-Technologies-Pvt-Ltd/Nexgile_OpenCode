/**
 * MCH-12 (#2337): programs in the workspace reach the systems of the company's network that somebody opened for it.
 *
 *   program → the sandbox's bridge → its session's egress proxy → the door of this module → platform-api → the company's relay → the system
 *
 * - The heartbeat's answer says which version of the list holds (`systemsVersion`; without one there are no systems, or the platform is older).
 *   Another one is fetched (`runner.systems`) and written for the sandboxes (`files.ts`).
 * - **The door** is a Unix socket in a folder that no command sees. A session's proxy asks it for each connection to a name of the list, open
 *   or not: whether it is open is decided at the platform, at that moment, so a system that was opened a second ago works at once, and one
 *   that was closed does not. The runner adds only for whom the session works (the record at the platform names the person).
 * - What the platform or the relay says about a refusal goes back as a sentence, which the sandbox prints for the person.
 *
 * The workspace's network gateway (`egress-gateway.ts`) has no part in it: it knows addresses and not sessions, and has no credential of the
 * platform. It stays what it was, the way to the public internet.
 */
import { accessSync, chmodSync, constants, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { RunnerSystems, SYSTEMS_ROUTE, type SystemOpen } from '@nexgile/platform-client/internal'
import { startEgressProxy, type EgressPortRouteAnswer, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import { SYSTEM_CLOSED, SYSTEM_UNKNOWN, SYSTEMS_SESSION_HEADER } from '@nexgile/shared/sandbox/systems'
import { TunnelFailed } from '@nexgile/tunnel'
import type { RunnerConfig } from '../config.ts'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'
import { RUNNER_SYSTEMS_FOLDER } from '../sandbox-launcher.ts'
import { SystemsFolder, type SystemsFolderOptions } from './files.ts'
import { openSystemTunnel } from './tunnel.ts'

export interface InnerSystemsOptions extends SystemsFolderOptions {
  api: PlatformApi
  token: () => string
  /** The person that the commands of a session work for now; null: nobody, or nobody in particular. */
  personOf(session: string): string | null
  /** For tests. */
  open?: (open: Omit<SystemOpen, 't'>) => Promise<Duplex>
}

/** Where the folder is; a runner on a developer's machine has one of its own, below its home folder. */
export function innerSystemsFolder(cfg: Pick<RunnerConfig, 'homeDir'>): string {
  try {
    accessSync('/run/nexgile', constants.W_OK)
    return RUNNER_SYSTEMS_FOLDER
  } catch {
    return join(cfg.homeDir, '.nexgile', 'systems')
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export class InnerSystems {
  private readonly folder: SystemsFolder
  private door: Promise<EgressProxy> | null = null
  /** Of the list that is written. */
  private version: string | null = null
  private fetching: Promise<void> | null = null
  private readonly first = Promise.withResolvers<void>()

  constructor(private readonly o: InnerSystemsOptions) {
    this.folder = new SystemsFolder(o)
    this.folder.prepare()
  }

  /** The file with the certificates of the relays' own authorities; it is there while there are any. */
  get certificates(): string {
    return this.folder.files.authorities
  }

  /** Every answer of the heartbeat says it, so a fetch that failed is tried again with the next one. */
  onHeartbeat(version: string | undefined): Promise<void> {
    this.fetching ??= this.follow(version).finally(() => {
      this.fetching = null
      this.first.resolve()
    })
    return this.fetching
  }

  /** Resolves once the first answer of the platform was looked at, at the latest after `ms`: a build begins with its steps at once, and knows what is open by then. */
  async known(ms = 30_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.first.promise, new Promise<void>((done) => { timer = setTimeout(done, ms) })])
    clearTimeout(timer)
  }

  private async follow(version: string | undefined): Promise<void> {
    if ((version ?? null) === this.version) return
    if (version === undefined) return this.take(null)
    try {
      await (this.door ??= this.startDoor())
      this.take(await this.o.api.call({ method: 'GET', route: SYSTEMS_ROUTE, token: this.o.token(), schema: RunnerSystems }))
    } catch (error) {
      logEvent('systems.list', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }

  private take(list: RunnerSystems | null): void {
    this.folder.write(list)
    this.version = list?.version ?? null
    logEvent('systems.list', { result: 'ok', open: list?.open.length ?? 0, closed: list?.closed.length ?? 0, authorities: list?.authorities.length ?? 0 })
  }

  private async startDoor(): Promise<EgressProxy> {
    const socketPath = this.folder.files.door
    rmSync(socketPath, { force: true })
    const door = await startEgressProxy({ socketPath }, {
      isAllowed: () => false,
      upstream: null,
      route: { matches: () => true, open: ({ host, port, kind, req }) => (kind === 'connect' ? this.enter(host, port, req.headers[SYSTEMS_SESSION_HEADER.toLowerCase()]) : Promise.resolve(refused(SYSTEM_UNKNOWN, null))) },
    })
    chmodSync(socketPath, 0o600)
    return door
  }

  private async enter(host: string, port: number, session: string | string[] | undefined): Promise<Duplex | EgressPortRouteAnswer> {
    const person = typeof session === 'string' && session ? this.o.personOf(session) : null
    const started = performance.now()
    try {
      return await (this.o.open ?? ((open) => openSystemTunnel({ baseUrl: this.o.api.baseUrl, token: this.o.token }, open)))({ host, port, person: person && UUID.test(person) ? person : null })
    } catch (error) {
      const code = error instanceof TunnelFailed ? error.code : 'failed'
      // the name of the system is the customer's: it stays in the platform's record
      logEvent('systems.connection', { result: 'refused', code, ms: Math.round(performance.now() - started) }, code === 'not_open' ? 'info' : 'warn')
      const note = error instanceof TunnelFailed ? error.note : null
      if (code === 'not_open') return refused(SYSTEM_CLOSED, note)
      if (code === 'not_offered') return refused(SYSTEM_UNKNOWN, note)
      return refused('system_failed', note ?? `${host} cannot be reached: the way into your company's network does not answer. Try again in a moment.`)
    }
  }

  async stop(): Promise<void> {
    await this.door?.then((door) => door.close()).catch(() => undefined)
  }
}

const refused = (reason: string, note: string | null): EgressPortRouteAnswer => ({ status: reason === 'system_failed' ? 502 : 403, reason, note, contentType: 'text/plain; charset=utf-8', body: note ? `${note}\n` : '' })
