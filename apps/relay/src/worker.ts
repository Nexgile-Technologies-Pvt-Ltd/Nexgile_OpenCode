/**
 * SRC-10 (#913): the work of the relay. It asks Nexgile for orders, does them, and sends what came of each. Nothing asks the
 * relay: it has no port.
 *
 * - **One request for work is open at a time**, for up to 25 seconds; up to eight orders are worked on beside it. Each request says
 *   which orders are still worked on, so that nobody else gets them.
 * - **Requests to Git servers** (RPO-9), to a Jira, and to a space that is published to, have places of their own (git/work.ts), so a long clone and a large sync do not wait for each other.
 *   While all places of one kind are taken, a request for work is answered at once, and made again as soon as one is free, or in a second.
 * - **A program's connection to a system** (MCH-12) has a line of its own to Nexgile (systems/work.ts). It is not named among what the relay is
 *   busy with, because it is given once and ends with its line.
 * - **An order is done only when the relay's file allows it**: it names a source of the file, whose host the file lists. Otherwise the
 *   answer is `source_not_listed` or `host_not_listed`, and nothing was called.
 * - **An original** goes through a file of this computer, because its SHA-256 is signed before the first byte is sent. It is taken
 *   away as soon as it was sent.
 * - **When Nexgile does not answer** the relay asks again after a second, two, four and so on up to a minute. What was found is sent for
 *   ten minutes; later nobody waits for it, and the sync asks again. So a cut loses nothing.
 * - **When the relay was removed** or another program was paired in its place, each request is refused. It then asks for nothing
 *   and looks at its key file, which a new pairing writes.
 */
import { createHash } from 'node:crypto'
import { mkdir, open, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { RELAY_LIMITS, type RelayAnswerBody, type RelayOrder, type RelaySource } from '@nexgile/platform-client/schemas/relay'
import { ConnectorError } from '@nexgile/document-systems/connector'
import { HostNotListed } from './hosts.ts'
import type { GitWork } from './git/work.ts'
import type { SystemWork } from './systems/work.ts'
import type { Identity } from './identity.ts'
import { errorWords, type Log } from './log.ts'
import { Refused, type Server } from './server.ts'
import type { Source, SourceState } from './sources.ts'
import { VERSION } from './version.ts'

/** Whoever asked waits for two minutes, and five for an original. */
type DocumentOrder = Exclude<RelayOrder, { do: 'git' | 'git_repositories' | 'tunnel' }>
const ORDER_MS: Readonly<Record<DocumentOrder['do'], number>> = { list: 110_000, read: 280_000, readers: 110_000 }
/** Orders that are worked on are named this often. */
const BEAT_MS = 25_000
const CHECK_MS = 60_000
const CHECK_EVERY_MS = 5 * 60_000
const CHECK_AFTER_FAILURE_MS = 60_000
const SEND_FOR_MS = 10 * 60_000
const WAIT_MAX_MS = 60_000
/** No order came, and sooner than a request stays open: the connection is paused. */
const PAUSED_MS = 10_000
/** While all places of a kind are taken. */
const FULL_MS = 1_000
const NOT_PAIRED_MS = 10_000
const REMOVED_MS = 30_000
const OUTDATED_MS = 10 * 60_000

export interface WorkerSource {
  ref: string
  name: string
  kind: RelaySource['kind']
  /** Null: the relay's file does not list its host. */
  source: Source | null
}

export interface WorkerDeps {
  server: Server
  /** Read again whenever Nexgile does not know this relay (any more). */
  identity(): Identity | null
  sources: readonly WorkerSource[]
  git?: GitWork
  systems?: SystemWork
  /** A folder for the originals on their way. */
  temp: string
  log: Log
  /** Tests wait for nothing. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<unknown>
}

export class Worker {
  private readonly busy = new Map<string, Promise<void>>()
  private readonly busyGit = new Map<string, Promise<void>>()
  private readonly states = new Map<string, SourceState>()
  private readonly bySource: ReadonlyMap<string, WorkerSource>
  private checked = 0
  private checking: Promise<void> | null = null
  /** The relay that Nexgile heard the systems of. */
  private toldSystemsAs: string | null = null
  private isToldNeeded = false
  private stopping = new AbortController()

  constructor(private readonly deps: WorkerDeps) {
    this.bySource = new Map(deps.sources.map((s) => [s.ref, s]))
  }

  /** Until `signal`; then it waits a moment for what it works on. */
  async run(signal: AbortSignal): Promise<void> {
    const { log, temp } = this.deps
    signal.addEventListener('abort', () => this.stopping.abort(), { once: true })
    await mkdir(temp, { recursive: true, mode: 0o700 })
    // what a relay that was killed left behind
    for (const name of await readdir(temp)) await rm(join(temp, name), { force: true })
    let me = this.deps.identity()
    if (!me) log.warn('relay.not_paired')
    let failures = 0
    while (!signal.aborted) {
      if (!me) {
        await this.wait(NOT_PAIRED_MS)
        me = this.deps.identity()
        if (me) log.info('relay.paired')
        continue
      }
      if (this.checked === 0) await this.check()
      if (this.toldSystemsAs !== me.relayId) await this.tellSystems(me)
      else if (Date.now() - this.checked > CHECK_EVERY_MS) {
        void this.check()
        void this.tellSystems(me, this.isToldNeeded)
      }
      const git = this.deps.git?.hasServers ? this.deps.git : null
      const full = [this.busy, ...(git ? [this.busyGit] : [])].filter((places) => places.size >= (places === this.busy ? RELAY_LIMITS.atOnce : RELAY_LIMITS.gitAtOnce))
      // without one of these servers there is nothing to ask for until a place is free
      if (full.length > 0) await Promise.race([...full.flatMap((places) => [...places.values()]), this.wait(git ? FULL_MS : BEAT_MS)])
      const began = Date.now()
      const free = RELAY_LIMITS.atOnce - this.busy.size
      const freeGit = RELAY_LIMITS.gitAtOnce - this.busyGit.size
      const wait = !git || (free > 0 && freeGit > 0)
      // a Nexgile from before there was any does not know the word
      const trackers = git?.toldOfTrackers() ?? []
      const freeTunnels = this.deps.systems?.free ?? 0
      try {
        const { orders, unknown, endsAt } = await this.deps.server.work(me, { version: VERSION, sources: this.told(), busy: [...this.busy.keys(), ...this.busyGit.keys()], free, ...(git ? { git: git.told(), freeGit, wait, ...(trackers.length > 0 ? { trackers } : {}) } : {}), ...(freeTunnels > 0 ? { freeTunnels } : {}) }, signal)
        if (failures > 0) log.info('relay.in_contact')
        failures = 0
        for (const order of orders) this.begin(me, order)
        for (const id of unknown) this.turnDown(me, id)
        if (endsAt && Date.parse(endsAt) <= Date.now()) {
          log.warn('relay.outdated', { version: VERSION })
          await this.wait(OUTDATED_MS)
        } else if (orders.length + unknown.length === 0 && free > 0 && wait && Date.now() - began < PAUSED_MS / 2) await this.wait(PAUSED_MS)
      } catch (err) {
        if (signal.aborted) break
        if (err instanceof Refused && err.status === 401) {
          log.warn('relay.refused', { reason: err.reason })
          await this.wait(REMOVED_MS)
          me = this.deps.identity()
          continue
        }
        if (failures++ === 0) log.warn('relay.no_contact', err instanceof Refused ? { status: err.status, code: err.code } : errorWords(err))
        const turnedOff = err instanceof Refused && err.code === 'feature_disabled'
        await this.wait(turnedOff ? WAIT_MAX_MS : err instanceof Refused && err.retryAfterSeconds ? err.retryAfterSeconds * 1000 : waitAfter(failures))
      }
    }
    await Promise.race([Promise.allSettled([...this.busy.values(), ...this.busyGit.values()]), sleep(5_000)])
  }

  /** Ends early when the relay stops. */
  private async wait(ms: number): Promise<void> {
    const { signal } = this.stopping
    await (this.deps.sleep ? this.deps.sleep(ms, signal) : sleep(ms, undefined, { signal })).catch(() => undefined)
  }

  // ── the sources ────────────────────────────────────────────────────────────

  /** What is told of them, with each request. */
  told(): RelaySource[] {
    return this.deps.sources.map(({ ref, name, kind, source }) => ({ ref, name, kind, ...(source ? (this.states.get(ref) ?? { problem: null, readers: 'none' }) : { problem: 'host_not_listed', readers: 'none' }) }))
  }

  /** Says which systems there are, once it is known who this relay is. Nexgile of before there were any does not know the way, and hears it again later. */
  private async tellSystems(me: Identity, again = false): Promise<void> {
    if (!this.deps.systems) return
    try {
      await this.deps.systems.check(me, this.stopping.signal, again)
      this.toldSystemsAs = me.relayId
      this.isToldNeeded = false
    } catch (err) {
      if (!this.isToldNeeded && this.deps.systems.hasSystems) this.deps.log.warn('systems.not_told', err instanceof Refused ? { status: err.status, code: err.code } : errorWords(err))
      this.isToldNeeded = true
      // the next look tries again; what else there is to do does not wait for it
      this.toldSystemsAs = me.relayId
    }
  }

  /** Looks at each source and Git server; one at a time, however often it is asked for. */
  check(): Promise<void> {
    this.checked = Date.now()
    this.checking ??= Promise.all([
      this.deps.git?.check(AbortSignal.any([this.stopping.signal, AbortSignal.timeout(CHECK_MS)])),
      ...this.deps.sources.map(async ({ ref, source }) => {
        if (!source) return
        const state = await source.check(AbortSignal.any([this.stopping.signal, AbortSignal.timeout(CHECK_MS)])).catch((err: unknown): SourceState => ({ problem: err instanceof HostNotListed ? 'host_not_listed' : 'unreachable', readers: 'none' }))
        const before = this.states.get(ref)
        if (before?.problem !== state.problem || !before) this.deps.log[state.problem ? 'warn' : 'info']('source.checked', { source: ref, problem: state.problem, readers: state.readers })
        this.states.set(ref, state)
      }),
    ])
      .then(() => undefined)
      .finally(() => (this.checking = null))
    return this.checking
  }

  // ── the orders ─────────────────────────────────────────────────────────────

  private begin(me: Identity, order: RelayOrder): void {
    // the same order twice: its answer is on its way
    if (this.busy.has(order.id) || this.busyGit.has(order.id)) return
    if (order.do === 'tunnel') {
      void this.deps.systems?.work(me, order, this.stopping.signal).catch((err: unknown) => this.deps.log.warn('order.failed', { order: order.id, ...errorWords(err) }))
      return
    }
    const isGit = order.do === 'git' || order.do === 'git_repositories'
    const places = isGit ? this.busyGit : this.busy
    const work = (isGit ? this.workOnGit(me, order) : this.work(me, order))
      .catch((err: unknown) => this.deps.log.warn('order.failed', { order: order.id, ...errorWords(err) }))
      .finally(() => places.delete(order.id))
    places.set(order.id, work)
  }

  private async workOnGit(me: Identity, order: Extract<RelayOrder, { do: 'git' | 'git_repositories' }>): Promise<void> {
    // a file without any of these servers was asked for one all the same
    if (!this.deps.git) return this.send(() => this.deps.server.answer(me, order.id, { failed: 'source_not_listed' }))
    const looksWrong = await this.deps.git.work(me, order, this.stopping.signal)
    if (looksWrong && Date.now() - this.checked > CHECK_AFTER_FAILURE_MS) void this.check()
  }

  /** An order of a later version: whoever asked hears at once that it is not done. */
  private turnDown(me: Identity, id: string): void {
    this.deps.log.warn('order.unknown', { order: id, version: VERSION })
    void this.send(() => this.deps.server.answer(me, id, { failed: 'unavailable' })).catch((err: unknown) => this.deps.log.warn('order.failed', { order: id, ...errorWords(err) }))
  }

  private async work(me: Identity, order: DocumentOrder): Promise<void> {
    const began = Date.now()
    const answer = await this.answerTo(me, order)
    const failed = 'failed' in answer ? answer.failed : null
    this.deps.log[failed ? 'warn' : 'info']('order.done', { order: order.id, do: order.do, source: order.source, failed, ms: Date.now() - began })
    await this.send(() => this.deps.server.answer(me, order.id, answer))
    if (failed && ['unauthorized', 'unavailable', 'place_gone'].includes(failed) && Date.now() - this.checked > CHECK_AFTER_FAILURE_MS) void this.check()
  }

  /** What came of the order; an original's bytes are sent already. Public for tests. */
  async answerTo(me: Identity, order: DocumentOrder): Promise<RelayAnswerBody> {
    const found = this.bySource.get(order.source)
    if (!found) return { failed: 'source_not_listed' }
    const { source } = found
    if (!source) return { failed: 'host_not_listed' }
    const signal = AbortSignal.any([this.stopping.signal, AbortSignal.timeout(ORDER_MS[order.do])])
    try {
      if (order.do === 'list') return { listed: await source.list(order.marker, order.runId, signal) }
      if (order.do === 'readers') return { readers: await source.readers(order, signal) }
      const { body, ...read } = await source.read(order.item, signal)
      return await this.withFile(order.id, body, order.maxBytes, async (file) => {
        if (file.size === 0) return { failed: 'empty_file' }
        await this.send(() => this.deps.server.file(me, order.id, file))
        return { read }
      })
    } catch (err) {
      if (err instanceof HostNotListed) return { failed: 'host_not_listed' }
      if (err instanceof ConnectorError) return { failed: err.code, ...(err.retryAfter ? { retryAfter: err.retryAfter.slice(0, 40) } : {}) }
      this.deps.log.warn('order.error', { order: order.id, do: order.do, source: order.source, ...errorWords(err) })
      return { failed: 'unavailable' }
    }
  }

  /** The bytes as a file with their SHA-256, for as long as `use` takes. */
  private async withFile<T>(id: string, body: ReadableStream<Uint8Array>, maxBytes: number, use: (file: { body: Blob; digest: string; size: number }) => Promise<T>): Promise<T> {
    const path = join(this.deps.temp, id)
    const hash = createHash('sha256')
    let size = 0
    try {
      const file = await open(path, 'w', 0o600)
      try {
        for await (const chunk of body) {
          size += chunk.byteLength
          if (size > maxBytes) throw new ConnectorError('too_large')
          hash.update(chunk)
          await file.appendFile(chunk)
        }
      } finally {
        await file.close()
      }
      return await use({ body: Bun.file(path), digest: hash.digest('hex'), size })
    } finally {
      await rm(path, { force: true })
    }
  }

  /** Again until it was heard; nobody waits for it after ten minutes, or when the answer says so (404). */
  async send(once: () => Promise<void>, forMs = SEND_FOR_MS): Promise<void> {
    const until = Date.now() + forMs
    for (let tries = 1; ; tries++) {
      try {
        return await once()
      } catch (err) {
        if (err instanceof Refused && err.status !== 429 && err.status < 500) {
          if (err.status === 404) return
          throw err
        }
        const wait = err instanceof Refused && err.retryAfterSeconds ? err.retryAfterSeconds * 1000 : waitAfter(tries)
        if (this.stopping.signal.aborted || Date.now() + wait > until) throw err
        await this.wait(wait)
      }
    }
  }
}

/** A second, two, four, up to a minute; not all relays at the same moment after Nexgile was away. */
const waitAfter = (failures: number): number => Math.min(WAIT_MAX_MS, 1000 * 2 ** Math.min(failures - 1, 6)) * (0.75 + Math.random() / 2)
