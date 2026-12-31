/**
 * MCH-12 (#2337): the connections of programs in the workspaces to the systems of the companies' networks. Each has two ends, both of which
 * called here: the workspace's runner, and the relay. In between is this service, which passes on what comes, and decides:
 *
 * - **Whether** there is a connection: the switch, whether the system is open for the workspace (store.ts), whether the person that the
 *   program works for still has access to it, and how many the workspace has already. It is asked again every 20 seconds, and at once when
 *   an administrator closes something or somebody loses their access: what is not open any more is cut.
 * - **Through which relay**, when two offer the same system: one that is in contact, the one that was added first; when it does not come,
 *   the next one.
 * - **How fast.** No end may be ahead of the other one by more than the window (`../../../../../packages/tunnel/src/index.ts`),
 *   and what a workspace reads in a second has an end.
 *
 * What went through is counted, for the record of who used what. What it was, nobody here looks at.
 *
 * The runner's line comes to one copy of this service, and that copy has the connection. When the relay's line comes to another copy again
 * and again, that one passes everything on through the database (crossing.ts).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { RelayOrder } from '@nexgile/platform-client'
import { SystemOpen } from '@nexgile/platform-client/internal'
import { TUNNEL_LIMITS, tunnelWordOf, type TunnelWord } from '@nexgile/tunnel'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { WORKSPACE_ACCESS_CHANNEL } from '../../modules/runners/access.ts'
import { packEncrypted, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import { ORDER_LABEL } from '../order-rules.ts'
import type { SignedIn } from '../service.ts'
import { RELAY_ANSWERS_CHANNEL, RELAY_ORDERS_CHANNEL } from '../signals.ts'
import { isSilent } from '../store.ts'
import { isServed, standingOf } from '../versions.ts'
import { CrossingLine, type CrossingDeps, type End, type Line, type LineEvents } from './crossing.ts'
import { hostOf, refusals, sentenceOf, sinceWords, SYSTEM_LIMITS, type Refusal } from './rules.ts'
import { addUse, countTunnels, dropTunnel, insertTunnel, keepTunnels, personAt, systemsFor, tunnelElsewhere, whoOpens, type PersonAt, type SystemFor, type Used, type UsedBy } from './store.ts'

/** Payload: an organisation's id. What is open there for whom is something else than before. */
export const SYSTEMS_CHANNEL = 'relay_systems'

/** The relay's line came to the wrong copy of this service so often: from now on the other one is reached through the database. */
const LINE_TRIES = 3
const LOOK_MS = 1_000
/** Relays that are asked one after the other, when several offer the system. */
const RELAYS_TRIED = 3
/** With another relay to ask, the first one gets less time. */
const LINE_MS_OF_SEVERAL = 4_000
/** Both ends said that they are done, and have not hung up. */
const DONE_MS = 30_000
/** The database may be away for a moment when a connection ends. */
const AGAIN_MS = [1_000, 5_000, 15_000, 30_000]
/** All that waits here for ends that do not read: one that says that it read, and did not, cannot fill this process. */
const WAITING_BYTES = 256 * 1024 * 1024

/** A line, and how much of what was sent has not left yet. */
export interface SocketLine extends Line {
  waiting(): number
}

/** The runner that opened a line: what its credential says. */
export interface Runner {
  orgId: string
  workspaceId: string
  runnerInstanceId: string
}

export interface TunnelDeps extends CrossingDeps {
  db: Db
  encryptForOrg: EncryptForOrg
  logger: Logger
  rateLimitStore: Pick<RateLimitStore, 'hit'>
  /** The switches `cloud.private_network` and `specs.knowledge_relay`. */
  enabled(orgId: string): boolean
  /** Names that no relay may have (rules.ts). */
  isTaken(host: string): boolean
  /** Tests wait less. */
  limits?: Partial<Record<'lineMs' | 'askMs' | 'lookMs' | 'perWorkspace' | 'bytesPerSecond' | 'triesPerMinute', number>>
  metrics?: { opened(result: string, seconds: number): void; bytes(up: number, down: number): void; open(count: number): void }
}

/** What a workspace reads in a second: whoever sends hears a little later that there is room again. */
class Pace {
  private next = 0
  constructor(private readonly bytesPerSecond: number) {}
  after(bytes: number, then: () => void): void {
    const at = performance.now()
    const begin = Math.max(this.next, at - 1000)
    this.next = begin + (bytes / this.bytesPerSecond) * 1000
    if (begin <= at) then()
    else setTimeout(then, begin - at)
  }
  get isIdle(): boolean {
    return this.next < performance.now()
  }
}

const other = (end: End): End => (end === 'program' ? 'relay' : 'program')
const wordText = (word: TunnelWord): string => JSON.stringify(word)

/** One connection: its two lines, and what may go over them. */
class Tunnel {
  /** The order's id too. Another one for each relay that is asked. */
  id = ''
  relayId = ''
  host = 'The system'
  by: UsedBy | null = null
  /** There is a row of it. */
  isStored = false
  isOver = false
  /** Resolved when the relay's line is there, or when it is over. */
  settled = Promise.withResolvers<void>()
  readonly stop = new AbortController()
  readonly used: Used = { connections: 0, requests: 0, refused: 0, bytesUp: 0, bytesDown: 0 }
  private told: Used = { ...this.used }
  private relay: Line | null = null
  /** What the program sent before the relay was there. */
  private early: (string | Uint8Array)[] = []
  /** What was sent to an end that it has not read yet. */
  private readonly unread: Record<End, number> = { program: 0, relay: 0 }
  private readonly hasEnded: Record<End, boolean> = { program: false, relay: false }
  private readonly heardAt: Record<End, number> = { program: Date.now(), relay: Date.now() }
  private isAsked = false
  private readonly askTimer: ReturnType<typeof setTimeout>

  constructor(
    private readonly all: SystemTunnels,
    readonly runner: Runner,
    private readonly program: SocketLine,
  ) {
    this.askTimer = setTimeout(() => this.isAsked || this.end('silent', refusals.cut(this.host)), all.limits.askMs)
  }

  get isThere(): boolean {
    return this.relay !== null
  }
  get waiting(): number {
    return this.program.waiting() + (this.relay && 'waiting' in this.relay ? (this.relay as SocketLine).waiting() : 0)
  }
  get isSilent(): boolean {
    const since = Date.now() - TUNNEL_LIMITS.silentMs
    return this.heardAt.program < since || (this.relay !== null && this.heardAt.relay < since)
  }
  /** Both ends are done, for so long that they should have hung up. */
  get isLeft(): boolean {
    return this.hasEnded.program && this.hasEnded.relay && Date.now() - Math.max(this.heardAt.program, this.heardAt.relay) > DONE_MS
  }

  // ── the program's end ──────────────────────────────────────────────────────

  heard(message: string | Uint8Array): void {
    if (this.isAsked) return this.pass('program', message)
    this.isAsked = true
    clearTimeout(this.askTimer)
    const ask = typeof message === 'string' ? openOf(message) : null
    if (!ask) return this.end('wrong_word', refusals.cut(this.host))
    this.all.open(this, ask)
  }

  // ── the relay's end ────────────────────────────────────────────────────────

  attach(line: Line): LineEvents {
    this.relay = line
    this.heardAt.relay = Date.now()
    this.used.connections = 1
    // the first word says that this is the place
    line.send(wordText({ t: 'beat' }))
    for (const message of this.early.splice(0)) line.send(message)
    this.settled.resolve()
    return { heard: (message) => this.pass('relay', message), lost: () => this.lost('relay') }
  }

  // ── what goes through ──────────────────────────────────────────────────────

  private send(to: End, message: string | Uint8Array): void {
    if (to === 'program') this.program.send(message)
    else if (this.relay) this.relay.send(message)
    else this.early.push(message)
  }

  private pass(from: End, message: string | Uint8Array): void {
    if (this.isOver) return
    this.heardAt[from] = Date.now()
    const to = other(from)
    if (typeof message !== 'string') {
      this.unread[to] += message.byteLength
      if (this.unread[to] > TUNNEL_LIMITS.windowBytes || message.byteLength > TUNNEL_LIMITS.messageBytes || this.hasEnded[from]) return this.end('too_much', refusals.cut(this.host))
      this.used[from === 'program' ? 'bytesUp' : 'bytesDown'] += message.byteLength
      this.send(to, message)
      // an end that says that it read what still waits here
      if (this.waiting > TUNNEL_LIMITS.windowBytes / 4 && !this.all.hasRoom()) this.end('too_much', refusals.cut(this.host))
      return
    }
    const word = tunnelWordOf(message)
    if (word?.t === 'credit') {
      const n = Math.min(word.n, this.unread[from])
      this.unread[from] -= n
      if (n > 0) this.all.paceOf(this.runner.workspaceId).after(n, () => this.isOver || this.send(to, wordText({ t: 'credit', n })))
    } else if (word?.t === 'end') {
      if (this.hasEnded[from]) return
      this.hasEnded[from] = true
      this.send(to, message)
    } else if (word?.t === 'failed') {
      if (from === 'relay') this.end(word.code, { code: word.code, note: sentenceOf(word.note ?? '') || refusals.cut(this.host).note })
      else this.end('program', null)
    } else if (word?.t === 'ready' && from === 'relay') this.send('program', wordText({ t: 'ready' }))
    else if (word?.t === 'count' && from === 'relay') this.used.requests = Math.max(this.used.requests, word.requests)
  }

  /** An end hung up. After it said that it is done, that is how a connection ends. */
  lost(from: End): void {
    if (this.isOver) return
    if (this.hasEnded[from]) return this.end('ok', null, from)
    this.end('cut', from === 'relay' ? refusals.cut(this.host) : null, from)
  }

  beat(): void {
    this.program.send(wordText({ t: 'beat' }))
    this.relay?.send(wordText({ t: 'beat' }))
  }

  /** `why`: for the program. An end that did not hang up by itself hears that it is over. */
  end(result: string, why: Refusal | null, gone: End | null = null): void {
    if (this.isOver) return
    this.isOver = true
    clearTimeout(this.askTimer)
    if (gone !== 'program' && why) this.program.send(wordText({ t: 'failed', code: why.code, note: why.note.slice(0, 500) }))
    if (gone !== 'relay' && result !== 'ok') this.relay?.send(wordText({ t: 'failed', code: 'cut' }))
    this.program.close()
    this.relay?.close()
    this.stop.abort()
    this.settled.resolve()
    this.all.over(this, result, this.relay instanceof CrossingLine ? this.relay : null)
  }

  /** What went through since the last time that it was asked. */
  since(): Used {
    const now = { ...this.used }
    const before = this.told
    this.told = now
    return { connections: now.connections - before.connections, requests: now.requests - before.requests, refused: 0, bytesUp: now.bytesUp - before.bytesUp, bytesDown: now.bytesDown - before.bytesDown }
  }
  /** It could not be written down. */
  again(used: Used): void {
    for (const key of Object.keys(used) as (keyof Used)[]) this.told[key] -= used[key]
  }
}

function openOf(text: string): SystemOpen | null {
  try {
    return SystemOpen.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

interface Allowed {
  systems: SystemFor[]
  person: PersonAt | null
  workspaceName: string
}

export class SystemTunnels {
  /** Those whose program is here. */
  private readonly tunnels = new Map<string, Tunnel>()
  private readonly asking = new Set<Tunnel>()
  private readonly paces = new Map<string, Pace>()
  /** What is passed on to another copy of this service. */
  private readonly crossings = new Set<CrossingLine>()
  /** What is still written after a connection was over. */
  private readonly closing = new Set<Promise<unknown>>()
  /** When a relay that did not take an order was heard of last: until it says something again nobody waits for it. */
  private readonly quiet = new Map<string, number>()
  private timer: ReturnType<typeof setInterval> | null = null
  private looking = new Map<string, { isAgain: boolean }>()
  private lookedAt = Date.now()
  private listening: Promise<{ unlisten(): Promise<void> }[]> | null = null
  private isClosed = false

  readonly limits: Record<keyof typeof SYSTEM_LIMITS, number>

  constructor(private readonly deps: TunnelDeps) {
    this.limits = { ...SYSTEM_LIMITS, ...deps.limits }
  }

  /** A runner's line: what comes over it goes to the answer. */
  program(runner: Runner, line: SocketLine): LineEvents {
    const tunnel = new Tunnel(this, runner, line)
    this.asking.add(tunnel)
    if (this.isClosed) tunnel.end('restarting', refusals.restarting(tunnel.host))
    return { heard: (message) => tunnel.heard(message), lost: () => tunnel.lost('program') }
  }

  /** The line that a relay opened for an order. `elsewhere`: the connection is at another copy, ask once more; null: nobody waits for it. */
  async relay(me: Pick<SignedIn, 'orgId' | 'relayId'>, orderId: string, line: Line): Promise<LineEvents | 'elsewhere' | null> {
    const here = this.tunnels.get(orderId)
    if (here) return here.runner.orgId === me.orgId && here.relayId === me.relayId && !here.isThere && !here.isOver ? here.attach(line) : null
    const { db, now } = this.deps
    const found = await db.withOrg(
      me.orgId,
      async (tx) => {
        const row = await tunnelElsewhere(tx, orderId, me.relayId, now())
        if (row && row.tries >= LINE_TRIES) {
          await tx.named('systems.crossing')`update relay_tunnels set is_crossing = true where org_id = ${tx.orgId} and id = ${orderId}`
          await tx.named('systems.crossing_there')`select pg_notify(${RELAY_ANSWERS_CHANNEL}, ${crossingOf(orderId)})`
        }
        return row
      },
      { name: 'systems.elsewhere' },
    )
    if (!found || this.isClosed) return null
    if (found.tries < LINE_TRIES) return 'elsewhere'
    const crossing = new CrossingLine(this.deps, { orgId: me.orgId, id: orderId }, 'program', {
      heard: (message) => line.send(message),
      lost: () => {
        this.crossings.delete(crossing)
        line.close()
      },
    })
    this.crossings.add(crossing)
    return { heard: (message) => crossing.send(message), lost: () => crossing.close() }
  }

  paceOf(workspaceId: string): Pace {
    let pace = this.paces.get(workspaceId)
    if (!pace) this.paces.set(workspaceId, (pace = new Pace(this.limits.bytesPerSecond)))
    return pace
  }

  // ── opening ────────────────────────────────────────────────────────────────

  open(t: Tunnel, ask: SystemOpen): void {
    const began = performance.now()
    t.host = hostOf(ask.host).slice(0, 253)
    void this.opened(t, ask)
      .catch((err: unknown) => {
        this.deps.logger.error('A connection to a system in the network of a customer could not be opened', { event: 'systems.open_failed', org_id: t.runner.orgId, workspace_id: t.runner.workspaceId, err })
        return refusals.cut(t.host)
      })
      .then((refusal) => {
        this.deps.metrics?.opened(refusal?.code ?? (t.isThere ? 'ok' : 'given_up'), (performance.now() - began) / 1000)
        if (refusal) t.end(refusal.code, refusal)
      })
  }

  /** Null: it is open, or the program went away meanwhile. */
  private async opened(t: Tunnel, ask: SystemOpen): Promise<Refusal | null> {
    const { orgId, workspaceId } = t.runner
    const { db, enabled, rateLimitStore } = this.deps
    if (!enabled(orgId)) return refusals.turnedOff(t.host)
    if (!(await rateLimitStore.hit(`systems.tries:${workspaceId}`, this.limits.triesPerMinute, 60)).allowed) return refusals.tooOften(t.host)
    const found = await db.withOrg(orgId, (tx) => this.allowed(tx, t, ask), { name: 'systems.allowed' })
    if ('code' in found) return found
    const tried = found.systems.slice(0, RELAYS_TRIED)
    for (const system of tried) {
      const refusal = await this.through(t, system, found, tried.length > 1 ? Math.min(LINE_MS_OF_SEVERAL, this.limits.lineMs) : this.limits.lineMs)
      if (refusal) return refusal
      if (t.isThere || t.isOver) return null
    }
    return refusals.relaySilent(t.host, tried[0]!.relayName)
  }

  /** Those of the system's relays that can be asked now, or why there is no connection. */
  private async allowed(tx: OrgTx, t: Tunnel, ask: SystemOpen): Promise<Allowed | Refusal> {
    const { workspaceId } = t.runner
    const now = this.deps.now()
    const all = (await systemsFor(tx, workspaceId)).filter((s) => s.port === ask.port && s.hosts.includes(t.host) && !s.hosts.some(this.deps.isTaken))
    if (all.length === 0) return refusals.notOffered(t.host, ask.port)
    const [workspace] = await tx.named('systems.workspace')<{ name: string }>`select name from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
    const workspaceName = workspace?.name ?? ''
    const refused = async (why: Refusal): Promise<Refusal> => {
      await addUse(tx, usedBy(all[0]!, t.runner, workspaceName, null), { refused: 1 }, new Date(now))
      return why
    }
    const open = all.filter((s) => s.isOpen)
    if (open.length === 0) return refused(refusals.notOpen(t.host, await whoOpens(tx)))
    const person = ask.person ? await personAt(tx, workspaceId, ask.person) : null
    if (ask.person && !person) return refused(refusals.personGone(t.host))
    t.by = usedBy(open[0]!, t.runner, workspaceName, ask.person)
    const inContact = open.filter((s) => s.publicKey && !isSilent({ lastSeenAt: s.lastSeenAt }, now) && (!s.version || isServed(standingOf(s.version), now)) && this.quiet.get(s.relayId) !== s.lastSeenAt!.getTime())
    if (inContact.length === 0) return refusals.relayAway(t.host, open[0]!.relayName, sinceWords(open[0]!.lastSeenAt, now))
    return { systems: inContact, person, workspaceName }
  }

  /** Asks one relay for the connection. Null: `t.isThere` says whether it came. */
  private async through(t: Tunnel, system: SystemFor, { person, workspaceName }: Allowed, waitMs: number): Promise<Refusal | null> {
    const { db, now, encryptForOrg } = this.deps
    const { orgId, workspaceId, runnerInstanceId } = t.runner
    if (t.isOver) return null
    const id = Bun.randomUUIDv7()
    Object.assign(t, { id, relayId: system.relayId, by: { ...t.by!, systemId: system.id, systemName: system.name, relayName: system.relayName } })
    const order: RelayOrder = { do: 'tunnel', id, source: system.ref, host: t.host, by: { workspace: workspaceName.slice(0, 200), person: (person?.email ?? person?.name)?.slice(0, 320) ?? null } }
    // it is known here before the relay can hear of it
    this.tunnels.set(id, t)
    this.begin()
    const isFull = await db.withOrg(
      orgId,
      async (tx) => {
        const at = new Date(now())
        if ((await countTunnels(tx, workspaceId, now())) >= this.limits.perWorkspace) {
          await addUse(tx, t.by!, { refused: 1 }, at)
          return true
        }
        await insertTunnel(tx, { id, relayId: system.relayId, systemId: system.id, workspaceId, runnerInstanceId, person: t.by!.person, at })
        const encrypted = packEncrypted(await encryptForOrg(tx, { label: ORDER_LABEL, id }, JSON.stringify(order)))
        await tx.named('systems.order')`
          insert into relay_orders (id, org_id, relay_id, kind, order_encrypted, expires_at, created_at) values (${id}, ${tx.orgId}, ${system.relayId}, 'tunnel', ${encrypted}, ${new Date(now() + waitMs)}, ${at})`
        await tx.named('systems.ordered')`select pg_notify(${RELAY_ORDERS_CHANNEL}, ${system.relayId})`
        return false
      },
      { name: 'systems.order' },
    )
    if (isFull) return refusals.tooMany(t.host)
    t.isStored = true
    // the program went away while it was written
    if (t.isOver) this.forget(t, null)
    else await this.line(t, waitMs)
    const wasTaken = await db.withOrg(
      orgId,
      async (tx) => {
        const [row] = await tx.named('systems.order_over')<{ state: string }>`delete from relay_orders where org_id = ${tx.orgId} and id = ${id} returning state`
        if (!t.isThere && !t.isOver) await dropTunnel(tx, id)
        if (t.isThere && !t.isOver) await this.count(tx, t)
        return row?.state !== 'waiting'
      },
      { name: 'systems.order_over' },
    )
    if (t.isThere || t.isOver) return null
    this.tunnels.delete(id)
    t.isStored = false
    if (!wasTaken) this.quiet.set(system.relayId, system.lastSeenAt!.getTime())
    this.deps.logger.info('A relay did not open the line of a connection', { event: 'systems.no_line', org_id: orgId, relay_id: system.relayId, was_taken: wasTaken })
    return null
  }

  /** Until the relay's line is there, here or at another copy, or the time is over. */
  private async line(t: Tunnel, waitMs: number): Promise<void> {
    const { signals, db } = this.deps
    for (const until = performance.now() + waitMs; !t.isThere && !t.isOver && performance.now() < until; ) {
      const woken = signals.next(crossingOf(t.id), Math.max(0, Math.min(LOOK_MS, until - performance.now())), t.stop.signal)
      try {
        await Promise.race([woken, t.settled.promise])
      } finally {
        woken.cancel()
      }
      if (t.isThere || t.isOver) return
      const [row] = await db.withOrg(t.runner.orgId, (tx) => tx.named('systems.is_crossing')<{ yes: boolean }>`select is_crossing as yes from relay_tunnels where org_id = ${tx.orgId} and id = ${t.id}`, { name: 'systems.is_crossing' })
      if (!row?.yes || t.isThere || t.isOver) continue
      const events: { to: LineEvents | null } = { to: null }
      const line = new CrossingLine(this.deps, { orgId: t.runner.orgId, id: t.id }, 'relay', { heard: (m) => events.to?.heard(m), lost: () => events.to?.lost() })
      events.to = t.attach(line)
    }
  }

  // ── while it is open ───────────────────────────────────────────────────────

  /** What went through is written down. */
  private async count(tx: OrgTx, t: Tunnel): Promise<void> {
    const used = t.since()
    if (Object.values(used).every((n) => n === 0) || !t.by) return
    try {
      await addUse(tx, t.by, used, new Date(this.deps.now()))
    } catch (err) {
      t.again(used)
      throw err
    }
  }

  private begin(): void {
    this.deps.metrics?.open(this.tunnels.size)
    if (!this.timer) {
      this.lookedAt = Date.now()
      this.timer = setInterval(() => this.look(), this.limits.lookMs)
      this.timer.unref?.()
    }
    this.listening ??= Promise.all([
      this.deps.db.listen(SYSTEMS_CHANNEL, (orgId) => this.lookAt(orgId)),
      this.deps.db.listen(WORKSPACE_ACCESS_CHANNEL, (text) => {
        try {
          this.lookAt((JSON.parse(text) as { org_id: string }).org_id)
        } catch {
          // none of ours
        }
      }),
    ]).catch((err: unknown) => {
      this.deps.logger.warn('Changes of who may use a system are not heard of at once; they are looked for every 20 seconds', { event: 'systems.listen_failed', err })
      this.listening = null
      return []
    })
  }

  private look(): void {
    for (const t of this.tunnels.values()) {
      if (t.isSilent) t.end('cut', refusals.cut(t.host))
      else if (t.isLeft) t.end('ok', null)
      else t.beat()
    }
    for (const [id, pace] of this.paces) if (pace.isIdle) this.paces.delete(id)
    for (const orgId of new Set([...this.tunnels.values()].map((t) => t.runner.orgId))) this.lookAt(orgId)
    if (this.tunnels.size === 0) {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
    }
  }

  /** Whether each connection of the organisation may go on; one look at a time. */
  private lookAt(orgId: string): void {
    const running = this.looking.get(orgId)
    if (running) return void (running.isAgain = true)
    const mine = () => [...this.tunnels.values()].filter((t) => t.runner.orgId === orgId && t.isStored && !t.isOver)
    if (mine().length === 0) return
    const state = { isAgain: false }
    this.looking.set(orgId, state)
    void (async () => {
      do {
        state.isAgain = false
        await this.keep(orgId, mine())
      } while (state.isAgain)
      this.lookedAt = Date.now()
    })()
      .catch((err: unknown) => {
        this.deps.logger.warn('It could not be looked at whether connections may go on', { event: 'systems.look_failed', org_id: orgId, err })
        // nobody can say for too long whether they may
        if (Date.now() - this.lookedAt > SYSTEM_LIMITS.staleMs) for (const t of mine()) t.end('cut', refusals.cut(t.host))
      })
      .finally(() => this.looking.delete(orgId))
  }

  private async keep(orgId: string, tunnels: readonly Tunnel[]): Promise<void> {
    const { db, enabled, now } = this.deps
    if (!enabled(orgId)) {
      for (const t of tunnels) t.end('turned_off', refusals.turnedOff(t.host))
      return
    }
    const ends = await db.withOrg(
      orgId,
      async (tx) => {
        const kept = new Set((await keepTunnels(tx, tunnels.map((t) => t.id), new Date(now()))).map((r) => r.id))
        const out: [Tunnel, Refusal][] = []
        for (const t of tunnels) {
          await this.count(tx, t)
          if (kept.has(t.id)) continue
          const isGone = t.by?.person && !(await personAt(tx, t.runner.workspaceId, t.by.person))
          out.push([t, isGone ? refusals.personGone(t.host) : refusals.closed(t.host)])
        }
        return out
      },
      { name: 'systems.keep' },
    )
    for (const [t, why] of ends) t.end(why.code, why)
  }

  /** Whether there is room for what waits here. */
  hasRoom(): boolean {
    let waiting = 0
    for (const t of this.tunnels.values()) waiting += t.waiting
    return waiting < WAITING_BYTES
  }

  // ── the end ────────────────────────────────────────────────────────────────

  over(t: Tunnel, result: string, crossing: CrossingLine | null): void {
    this.asking.delete(t)
    this.deps.metrics?.bytes(t.used.bytesUp, t.used.bytesDown)
    this.deps.logger.info('A connection to a system in the network of a customer is over', {
      event: 'systems.over',
      org_id: t.runner.orgId,
      workspace_id: t.runner.workspaceId,
      system_id: t.by?.systemId ?? null,
      result,
      requests: t.used.requests,
      bytes_up: t.used.bytesUp,
      bytes_down: t.used.bytesDown,
    })
    if (t.isStored) this.forget(t, crossing)
    else this.tunnels.delete(t.id)
  }

  /** Its row goes, and what went through is written down. */
  private forget(t: Tunnel, crossing: CrossingLine | null): void {
    t.isStored = false
    this.tunnels.delete(t.id)
    this.deps.metrics?.open(this.tunnels.size)
    const { db, logger } = this.deps
    const write = async (tries: number): Promise<void> => {
      try {
        await db.withOrg(
          t.runner.orgId,
          async (tx) => {
            await this.count(tx, t)
            await dropTunnel(tx, t.id)
          },
          { name: 'systems.over' },
        )
      } catch (err) {
        const wait = AGAIN_MS[tries]
        if (wait === undefined || this.isClosed) throw err
        await Bun.sleep(wait)
        await write(tries + 1)
      }
    }
    const done = (async () => {
      await crossing?.drained()
      await write(0)
    })()
      // the row goes by itself after a while (relay/jobs.ts)
      .catch((err: unknown) => logger.warn('The end of a connection could not be written down', { event: 'systems.over_failed', org_id: t.runner.orgId, tunnel_id: t.id, err }))
      .finally(() => this.closing.delete(done))
    this.closing.add(done)
  }

  /** Ends all of them, each with a sentence, and waits until that is written. */
  async close(): Promise<void> {
    this.isClosed = true
    if (this.timer) clearInterval(this.timer)
    for (const t of new Set([...this.asking, ...this.tunnels.values()])) t.end('restarting', refusals.restarting(t.host))
    const crossings = [...this.crossings]
    for (const line of crossings) line.close()
    await Promise.allSettled([...this.closing, ...crossings.map((line) => line.drained())])
    for (const sub of (await this.listening) ?? []) await sub.unlisten().catch(() => undefined)
  }
}

const crossingOf = (id: string): string => `tunnel:${id}`

const usedBy = (s: SystemFor, runner: Runner, workspaceName: string, person: string | null): UsedBy => ({
  systemId: s.id,
  systemName: s.name,
  relayName: s.relayName,
  workspaceId: runner.workspaceId,
  workspaceName,
  person,
})
