/**
 * An installation for one organisation (CTL-10, docs/cloud/single-customer.md): what may go out of it, what runs in it, and which version can follow.
 *
 * - **Out.** `gate.ts` closes what whoever runs the installation closed (`PLATFORM_OUTGOING_OFF`), and what an administrator switched off on the page. Each copy
 *   of the platform reads that at its start, every 10 seconds, and at once when one changed. Until the first answer of the database everything that has a switch
 *   is closed. Where several organisations share the product, only the setting counts, and the routes answer 404.
 * - **The update service** is one file with the names of versions. It is asked once a day while its switch is on, and when somebody presses the button. Nothing
 *   goes with the question: no name, no number and no version of this installation.
 */
import { checkMigrations, type Db, type OrgTx } from '@nexgile/db'
import { type Installation as InstallationView, type InstallationUpdate, OUTGOING_KINDS, type OutgoingKind, type OutgoingLine } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { fetchOut, onHeldBack, OutgoingClosed, setAllowedInside, setClosed, setProxyResolves } from './gate.ts'
import { OUTGOING, SWITCHED } from './outgoing.ts'
import { databaseNow, INSTALLATION_CHANNEL, readAllSwitched, readLook, readSwitched, type Switched, writeLook, writeSwitched } from './store.ts'
import { byName, firstOnTheWay, isSupported, KNOWN_VERSIONS, type NamedVersion, runningOf, shown, together, VersionList } from './versions.ts'

export const REFRESH_MS = 10_000
const TELL_AGAIN_MS = 10 * 60_000
const MOST_TOLD = 1_000
const ASK_MS = 10_000
const LIST_BYTES = 256 * 1024

export interface InstallationOptions {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  logger: Logger
  now: () => number
  /** The versions that this build knows; tests give others. */
  known?: readonly NamedVersion[]
}

export interface Changer {
  userId: string
  requestId: string
  ip: string | null
  userAgent: string | null
}

const atFirst = (kind: OutgoingKind): boolean => OUTGOING[kind].atFirst !== 'off'

/** What the gate closes: what the setting closes, what is off, and email where there is no mail server. `switched` null: nobody knows yet. */
export function closedKinds(config: Pick<PlatformConfig, 'singleOrg' | 'installation' | 'email'>, switched: readonly { kind: string; isOn: boolean }[] | null): OutgoingKind[] {
  const { closed } = config.installation
  if (!config.singleOrg) return [...closed]
  if (switched === null) return [...SWITCHED]
  const said = new Map(switched.map(({ kind, isOn }) => [kind, isOn]))
  return SWITCHED.filter((kind) => closed.includes(kind) || (kind === 'mail' && config.email.provider === 'none') || !(said.get(kind) ?? atFirst(kind)))
}

const hostOf = (address: string): string[] => {
  const url = URL.parse(address)
  return url?.host ? [url.host] : []
}

export class Installation {
  private readonly known: readonly NamedVersion[]
  private timer: ReturnType<typeof setInterval> | null = null
  private unlisten: { unlisten(): Promise<void> } | null = null
  private reading: Promise<void> | null = null
  private isFailing = false
  private readonly toldOf = new Map<string, number>()

  constructor(private readonly o: InstallationOptions) {
    this.known = o.known ?? KNOWN_VERSIONS
  }

  /** The routes and the job are of an installation for one organisation alone. */
  get isOwn(): boolean {
    return this.o.config.singleOrg
  }

  // ── the gate ─────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    const { config, db, logger } = this.o
    setClosed(closedKinds(config, null))
    setProxyResolves(config.installation.network.proxyResolves)
    setAllowedInside({ sources: config.dataHosts.allowPrivateAddresses })
    if (!this.isOwn) return
    onHeldBack((host, why) => this.tellOfHeldBack(host, why))
    await this.refresh()
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS)
    this.timer.unref?.()
    try {
      this.unlisten = await db.listen(INSTALLATION_CHANNEL, () => void this.reread())
    } catch (err) {
      logger.warn('What an administrator switches cannot be listened for; it counts from the next reading on', { event: 'installation_listen_failed', err })
    }
  }

  /** Each host and reason once in ten minutes: a job that asks again and again would fill the log. */
  private tellOfHeldBack(host: string, why: string): void {
    const at = this.o.now()
    for (const [one, when] of this.toldOf) if (at - when >= TELL_AGAIN_MS) this.toldOf.delete(one)
    const one = `${why} ${host}`
    if (this.toldOf.has(one) || this.toldOf.size >= MOST_TOLD) return
    this.toldOf.set(one, at)
    this.o.logger.warn('The network here held back a call', { event: 'installation_call_held_back', host, why })
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.unlisten?.unlisten().catch(() => undefined)
    this.unlisten = null
    await this.reading
  }

  /** Reads again what was written just now. */
  async reread(): Promise<void> {
    await this.reading
    await this.refresh()
  }

  private refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => { this.reading = null })
    return this.reading
  }

  private async read(): Promise<void> {
    const { config, db, logger } = this.o
    try {
      setClosed(closedKinds(config, await db.system('installation', readAllSwitched, { name: 'installation.read' })))
      this.isFailing = false
    } catch (err) {
      // what was read last goes on counting, and before that everything stays closed
      if (!this.isFailing) logger.warn('What this installation lets out could not be read; the last answer counts', { event: 'installation_read_failed', err })
      this.isFailing = true
    }
  }

  // ── the page ─────────────────────────────────────────────────────────────

  async view(tx: OrgTx): Promise<InstallationView> {
    const { config, now } = this.o
    const switched = new Map((await readSwitched(tx)).map((one) => [one.kind, one]))
    const look = await readLook(tx)
    const all = this.versions(look?.versions)
    const running = runningOf(all, config.installation.version, config.version)
    return {
      outgoing: OUTGOING_KINDS.map((kind) => this.line(kind, switched.get(kind))),
      version: {
        running: running && shown(running),
        build: /^[0-9a-f]{40}$/.test(config.version) ? config.version.slice(0, 12) : config.version.slice(0, 64),
        isSupported: running && isSupported(running, new Date(now())),
        newer: running ? all.filter((one) => byName(one, running) > 0).reverse().slice(0, 50).map(shown) : [],
      },
      asked: look && { at: look.at.toISOString(), isAnswered: look.isAnswered },
    }
  }

  private line(kind: OutgoingKind, switched: Switched | undefined): OutgoingLine {
    const { config } = this.o
    const addresses = OUTGOING[kind].addresses(config)
    const state = OUTGOING[kind].atFirst === 'always' ? 'always'
      : config.installation.closed.includes(kind) ? 'locked'
      : addresses === null ? 'not_set_up'
      : (switched?.isOn ?? atFirst(kind)) ? 'on' : 'off'
    return { kind, state, hosts: [...new Set((addresses ?? []).flatMap(hostOf))].slice(0, 50), changed: switched ? { at: switched.at.toISOString(), by: switched.by } : null }
  }

  /** `tx`: the transaction of the request, in which the audit log gets its line. */
  async switch(tx: OrgTx, changer: Changer, kind: OutgoingKind, isOn: boolean): Promise<InstallationView> {
    const { auditSink, config, now } = this.o
    if (OUTGOING[kind].atFirst === 'always') throw new ApiError('conflict', 'Without this one nobody signs in, or nothing starts. Its address is a setting of the installation.', { details: { reason: 'always' } })
    if (config.installation.closed.includes(kind)) throw new ApiError('conflict', 'Whoever runs this installation closed it (PLATFORM_OUTGOING_OFF). Only they can open it.', { details: { reason: 'locked' } })
    if (isOn && OUTGOING[kind].addresses(config) === null) {
      throw new ApiError('conflict', `The installation names nobody to whom this could go (${OUTGOING[kind].settings.join(', ') || 'there is no setting yet'}).`, { details: { reason: 'not_set_up' } })
    }
    if (!isOn && kind === 'mail' && config.identity.emailSignIn && !config.identity.clientId) {
      throw new ApiError('conflict', 'People sign in here with a code that an email brings, and there is no other way in (PLATFORM_OIDC_CLIENT_ID).', { details: { reason: 'only_sign_in' } })
    }
    if (await writeSwitched(tx, kind, isOn, changer.userId, new Date(now()), atFirst(kind))) {
      await auditSink.record({
        action: 'installation.outgoing_switched', orgId: tx.orgId, actor: { type: 'user', id: changer.userId }, target: { type: 'organization', id: tx.orgId }, outcome: 'success',
        details: { kind, is_on: isOn }, requestId: changer.requestId, ip: changer.ip, userAgent: changer.userAgent,
      }, tx)
    }
    return this.view(tx)
  }

  // ── versions ─────────────────────────────────────────────────────────────

  private versions(heard: unknown): NamedVersion[] {
    const { success, data } = VersionList.safeParse({ versions: heard })
    return together(this.known, success ? data.versions : [])
  }

  /** Asks the update service and keeps its answer. Throws only what the database throws. */
  async look(orgId: string): Promise<void> {
    const { config, db, logger, now } = this.o
    const url = config.installation.updatesUrl
    if (url === null) throw new ApiError('conflict', 'The installation names no update service (PLATFORM_UPDATES_URL).', { details: { reason: 'not_set_up' } })
    let versions: NamedVersion[] | null = null
    try {
      // the address is a setting of whoever runs the installation, and may be a mirror inside their network
      const answer = await fetchOut('updates')(url, { headers: { accept: 'application/json', 'user-agent': 'nexgile-platform' }, redirect: 'error', signal: AbortSignal.timeout(ASK_MS) })
      const text = answer.status === 200 && Number(answer.headers.get('content-length') ?? 0) <= LIST_BYTES ? await answer.text() : null
      if (text === null || text.length > LIST_BYTES) throw new Error(`it answered ${answer.status}`)
      versions = VersionList.parse(JSON.parse(text)).versions
    } catch (err) {
      if (err instanceof OutgoingClosed) throw new ApiError('conflict', 'The switch for the update service is off.', { details: { reason: 'off' } })
      logger.warn('The update service gave no list of versions', { event: 'installation_look_failed', reason: err instanceof Error ? err.name : 'unknown' })
    }
    await db.withOrg(orgId, (tx) => writeLook(tx, new Date(now()), versions), { name: 'installation.look' })
  }

  /** Whether `name` can follow what runs here, as it is now. */
  async update(tx: OrgTx, name: string): Promise<InstallationUpdate> {
    const { config, db } = this.o
    const all = this.versions((await readLook(tx))?.versions)
    const to = all.find((one) => one.name === name)
    const running = runningOf(all, config.installation.version, config.version)
    if (!to || !running || byName(to, running) <= 0) throw new ApiError('not_found', 'There is no such version that could follow the one that runs here.')
    const first = firstOnTheWay(all, running, to)
    const { major } = await databaseNow(tx)
    const { pending } = await checkMigrations(db)
    const checks: InstallationUpdate['checks'] = [
      { check: 'path', isGood: first === null, detail: first?.name ?? null },
      { check: 'database', isGood: major >= to.postgres, detail: major >= to.postgres ? null : `${major} ${to.postgres}` },
      { check: 'changes', isGood: pending.length === 0, detail: pending.length === 0 ? null : String(pending.length) },
    ]
    return { version: shown(to), isReady: checks.every((one) => one.isGood), checks }
  }
}
