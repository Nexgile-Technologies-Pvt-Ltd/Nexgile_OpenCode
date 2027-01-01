/**
 * SRC-10 (#913): the relays of the customers, seen from here (docs/adr/0031-relay-inside-the-company-network.md). A relay reads
 * systems that have no way in; it only calls out. What the two say to each other is `packages/platform-client/src/schemas/relay.ts`.
 *
 * - **Pairing**: an Owner or Admin asks for a code (`newCode`), which is told once and stored as its hash. The program that
 *   sends it with its own public key within 15 minutes is the relay from then on (`pair`): the code goes with its use, in the
 *   same statement, so two that send it at once are not both paired. Another code replaces the program with a new one, and
 *   the old one's next request is refused, as that of a removed connection's is.
 * - **Every other request is signed** (`signedIn`): the key is looked up by the relay's id, the signature is checked, and the
 *   word in it is written down, so that the same request is refused the second time. Only then is a body read.
 * - **Orders** (`ask`): a sync, a reading of permissions or a check writes one down and waits for its answer. The relay takes
 *   it with its next request for work (`work`), which is open most of the time, so this takes milliseconds. An order that a
 *   relay took and does not speak of any more (`busy`) goes to its next request; one that was taken three times is given up.
 *   The bytes of an original come first (`file`) and lie in object storage until whoever waits has read them.
 * - **A relay that does not answer** is no failure: `throttled`, and the sync comes back after a minute and goes on where it
 *   was, for hours (sync.ts). So a cut loses nothing.
 * - **A relay says no** to an order for a source that its file does not have, or whose host the file does not list
 *   (`RELAY_REFUSALS`). That is written on the relay, for the page of the connection, and into the audit log.
 *
 * **Orders for Git servers** (RPO-9), and for a Jira, are taken and answered with the others, in places of their own; git.ts asks for
 * them. **An order for a connection** (MCH-12, systems/tunnels.ts) is given once, and answered by the line that the relay opens for it.
 *
 * Nothing here can name an address: an order has the relay's own word for a source. The kill switch `specs.knowledge_relay` is
 * asked before anything else; off, a relay hears `feature_disabled` and comes back later, and no order is written.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import {
  RELAY_GIT_KINDS,
  RELAY_LIMITS,
  RELAY_REFUSALS,
  RELAY_SOURCE_KINDS,
  RELAY_TRACKER_KINDS,
  RelayAnswerBody,
  RelayOrder,
  type KnowledgePairingCode,
  type RelayListed,
  type RelayPairBody,
  type RelayPairResult,
  type RelayPartResult,
  type RelayRead,
  type RelayRefusal,
  type RelayReaders,
  type RelaySignInProblem,
  type RelayWorkBody,
  type RelayWorkResult,
} from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import type { RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { MemoryRateLimitStore } from '../http/middleware/rate-limit.ts'
import { onPurpose } from '../http/waited.ts'
import type { StoredPlace } from '../knowledge/connections/kinds.ts'
import { storeCheck } from '../knowledge/connections/store.ts'
import { ConnectorError, ITEM_ERRORS, SOURCE_ERRORS, type ConnectorErrorCode } from '../knowledge/connectors/connector.ts'
import { readSoon } from '../knowledge/readers/reading.ts'
import { textArray } from '../modules/oauth/clients.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../notifications/email-data.ts'
import type { Logger } from '../observability/logger.ts'
import { codeOrgs, hashOfCode, isMakerHere, newPairingCode } from '../signed-link/pairing.ts'
import type { TrackerRelayPort } from './asked.ts'
import { GIT_RELAY_FLAG, GitRelay } from './git.ts'
import { GitStreams, type Part } from './git-stream.ts'
import { ANSWER_LABEL, LEASE_MS, ORDER_LABEL, ORDER_LIVES_MS, TRIES } from './order-rules.ts'
import { digestOf, isPublicKey, signatureProblem, signedHeaders, type SignedHeaders } from './signatures.ts'
import { RELAY_ANSWERS_CHANNEL, RELAY_ORDERS_CHANNEL, RelaySignals } from './signals.ts'
import { foundOf, isSilent, relayOfConnection, type RelayRow } from './store.ts'
import { RelaySystems, type RelaySystemsDeps } from './systems/service.ts'
import { isServed, standingOf } from './versions.ts'

export const RELAY_FLAG = 'specs.knowledge_relay'
export { GIT_RELAY_FLAG }

/** A wait looks by itself this often, for a message that was lost. */
const LOOK_MS = 1_000
/** The same refusal again within this time is written once. */
const REFUSED_AGAIN_MS = 60 * 60_000
/** A signed word cannot come again once its time is too old: the clocks differ by this much at most, in both directions. */
const NONCE_LIVES_MS = 2 * RELAY_LIMITS.clockMs

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never
/** An order for documents. Those for Git servers are git.ts's, and those for a program's connection systems/tunnels.ts's. */
export type RelayAsk = WithoutId<Exclude<RelayOrder, { do: 'git' | 'git_repositories' | 'tunnel' }>>
export interface RelayOriginal extends RelayRead {
  body: ReadableStream<Uint8Array>
}
interface Answers {
  list: RelayListed
  read: RelayOriginal
  readers: RelayReaders
}

/** What a connector needs of the relays (knowledge/connectors/relay.ts), and the connection to a Jira behind one. */
export interface RelayPort extends TrackerRelayPort {
  enabled(orgId: string): boolean
  /** Throws a `ConnectorError`: the source's own, `throttled` while the relay does not answer, or what a refusal means. */
  ask<K extends RelayAsk['do']>(orgId: string, connectionId: string, order: Extract<RelayAsk, { do: K }>, opts: { signal: AbortSignal }): Promise<Answers[K]>
}

export interface RelayDeps {
  db: Db
  auditSink: AuditSink
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  objects(): Pick<ObjectsService, 'putFromServer' | 'read' | 'delete'>
  now(): number
  /** The kill switch `specs.knowledge_relay`, and `specs.knowledge_connections`. */
  enabled(orgId: string): boolean
  /** RPO-9: the switch `cloud.git_relay`, which needs the one before it; off when left out. */
  gitEnabled?(orgId: string): boolean
  /** RPO-9: the relay says something else of its Git servers than before; these connections go to one of them. */
  onGitServers?(tx: OrgTx, installationIds: readonly string[]): Promise<void>
  /** MCH-12: the systems in a customer's network. `enabled`: the switch `cloud.private_network`, which needs the one before it; off when left out. */
  systems?: Pick<RelaySystemsDeps, 'enabled' | 'isTaken' | 'rateLimitStore' | 'limits' | 'metrics'>
  metrics?: { orders(kind: string, result: string): void; refusedRequests(reason: string): void; waitedSeconds(kind: string, seconds: number): void }
}

/** A request that a relay signed. */
export interface SignedIn {
  orgId: string
  relayId: string
  connectionId: string
  /** What the request says is the SHA-256 of its body. */
  digest: string
  isPaused: boolean
}

export interface CodeMaker {
  orgId: string
  userId: string
  meta?: { requestId?: string | null; ip?: string | null; userAgent?: string | null }
}

const isRefusal = (word: string): word is RelayRefusal => (RELAY_REFUSALS as readonly string[]).includes(word)
const isOfItem = (word: string): boolean => (ITEM_ERRORS as readonly string[]).includes(word)
const isOfSource = (word: string): boolean => (SOURCE_ERRORS as readonly string[]).includes(word)

/** What a relay's "no" means for whoever asked: `reads`, one original; a list or permissions are about the whole source. */
function problemOfAnswer(failed: string, retryAfter: string | null, reads: boolean): ConnectorError {
  if (isOfItem(failed) && reads) return new ConnectorError(failed as ConnectorErrorCode)
  if (isOfSource(failed)) return new ConnectorError(failed as ConnectorErrorCode, { retryAfter })
  if (failed === 'source_not_listed') return new ConnectorError('place_gone')
  // one original can lie on another host than the rest: it is left out, and the others are copied
  if (failed === 'host_not_listed') return new ConnectorError(reads ? 'blocked' : 'unauthorized')
  return new ConnectorError('unavailable')
}

const samePlaces = (a: readonly StoredPlace[], b: readonly StoredPlace[]): boolean => {
  const told = (places: readonly StoredPlace[]) => JSON.stringify(places.map((p) => [p.ref, p.name, p.access, p.readers ?? null, p.system ?? null, p.problem ?? null]))
  return told(a) === told(b)
}

interface TakenRow {
  id: string
  order: Uint8Array
}

export class RelayService implements RelayPort {
  private readonly signals: RelaySignals
  private readonly streams: GitStreams
  /** RPO-9: requests to the Git servers of a relay. */
  readonly git: GitRelay
  /** MCH-12: the systems that programs in the workspaces reach. */
  readonly systems: RelaySystems

  constructor(private readonly deps: RelayDeps) {
    this.signals = new RelaySignals(deps)
    this.streams = new GitStreams({ ...deps, signals: this.signals })
    this.git = new GitRelay({
      ...deps,
      signals: this.signals,
      streams: this.streams,
      enabled: (orgId) => this.isGitOn(orgId),
      trackersEnabled: (orgId) => this.enabled(orgId),
      count: (kind, result, seconds) => {
        deps.metrics?.orders(kind, result)
        deps.metrics?.waitedSeconds(kind, seconds)
      },
    })
    const systems = deps.systems ?? { enabled: () => false, isTaken: () => false, rateLimitStore: new MemoryRateLimitStore() }
    this.systems = new RelaySystems({ ...deps, metrics: undefined, ...systems, signals: this.signals, enabled: (orgId) => this.enabled(orgId) && systems.enabled(orgId) })
  }

  enabled(orgId: string): boolean {
    return this.deps.enabled(orgId)
  }

  async close(): Promise<void> {
    // each connection hears why it ends, which can go through the database
    await this.systems.tunnels.close()
    await this.signals.close()
  }

  /** A request to a Jira that the relay names. Throws a `GitRelayError`. */
  tracker: TrackerRelayPort['tracker'] = (...ask) => this.git.tracker(...ask)

  /** 403 while Git through relays is off for the organisation. */
  requireGit(orgId: string): void {
    if (!this.isGitOn(orgId)) throw new ApiError('feature_disabled', 'Git servers behind a relay are turned off for now.', { details: { flag: GIT_RELAY_FLAG } })
  }

  private isGitOn(orgId: string): boolean {
    return this.deps.enabled(orgId) && this.deps.gitEnabled?.(orgId) === true
  }

  private requireOn(orgId: string): void {
    if (!this.deps.enabled(orgId)) throw new ApiError('feature_disabled', 'Relays are turned off for now.', { details: { flag: RELAY_FLAG } })
  }

  // ── pairing ────────────────────────────────────────────────────────────────

  /** A new code for the connection's relay; the one before does not work any more. The caller checked the right. */
  async newCode(tx: OrgTx, maker: CodeMaker, connectionId: string): Promise<KnowledgePairingCode> {
    this.requireOn(maker.orgId)
    const [connection] = await tx.named('relay.connection')<{ kind: string }>`select kind from knowledge_connections where org_id = ${tx.orgId} and id = ${connectionId}`
    if (!connection) throw new ApiError('not_found')
    if (connection.kind !== 'relay') throw new ApiError('conflict', 'Only a relay is paired with a code.', { details: { reason: 'kind_not_supported' } })
    const code = newPairingCode()
    const expiresAt = new Date(this.deps.now() + RELAY_LIMITS.codeMinutes * 60_000)
    const [relay] = await tx.named('relay.set_code')<{ paired: boolean }>`
      update relays set code_hash = ${hashOfCode(code)}, code_expires_at = ${expiresAt}, code_made_by = ${maker.userId} where org_id = ${tx.orgId} and connection_id = ${connectionId} returning public_key is not null as paired`
    if (!relay) throw new ApiError('not_found')
    await this.deps.auditSink.record(
      {
        action: 'specs.knowledge.relay_code_made',
        orgId: tx.orgId,
        actor: { type: 'user', id: maker.userId },
        target: { type: 'knowledge_connection', id: connectionId },
        outcome: 'success',
        details: { again: relay.paired },
        requestId: maker.meta?.requestId ?? null,
        ip: maker.meta?.ip ?? null,
        userAgent: maker.meta?.userAgent ?? null,
      },
      tx,
    )
    return { code, expiresAt: expiresAt.toISOString() }
  }

  async pair(body: RelayPairBody, ip: string | null): Promise<RelayPairResult> {
    const { db, now } = this.deps
    // the same words for a code that is wrong, used or too old: which of them it is, is nobody's to know
    const refused = () => new ApiError('validation_failed', 'This code does not work.', { details: [{ path: 'code', message: 'is wrong, was used, or is older than 15 minutes', reason: 'code_invalid' }] })
    if (!isPublicKey(body.publicKey)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'publicKey', message: 'is not an Ed25519 key' }] })
    const at = new Date(now())
    const paired = await db.system(
      'relay',
      async (tx) => {
        await codeOrgs(tx, await tx.named('relay.code_org')<{ orgId: string }>`select org_id as "orgId" from relays where code_hash = ${hashOfCode(body.code)}`)
        const [found] = await tx.named('relay.by_code')<{ orgId: string; id: string }>`
          select r.org_id as "orgId", r.id from relays r join organizations o on o.id = r.org_id
          where r.code_hash = ${hashOfCode(body.code)} and r.code_expires_at > ${at} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and ${isMakerHere(tx, 'knowledge.connect')} for update of r`
        if (!found) return null
        this.requireOn(found.orgId)
        const [row] = await tx.named('relay.pair')<{ connectionId: string; again: boolean }>`
          update relays r set code_hash = null, code_expires_at = null, code_made_by = null, public_key = ${body.publicKey}, paired_at = ${at}, version = ${body.version}, last_seen_at = null, told_at = null, refused = null
          from relays before where r.org_id = ${found.orgId} and r.id = ${found.id} and before.org_id = r.org_id and before.id = r.id
          returning r.connection_id as "connectionId", before.public_key is not null as again`
        // what the program before had taken is the new one's now
        await tx.named('relay.free_orders')`update relay_orders set state = 'waiting', taken_until = null where org_id = ${found.orgId} and relay_id = ${found.id} and state = 'taken'`
        const [connection] = await tx.named('relay.name')<{ name: string }>`select name from knowledge_connections where org_id = ${found.orgId} and id = ${row!.connectionId}`
        await this.deps.auditSink.record(
          {
            action: 'specs.knowledge.relay_paired',
            orgId: found.orgId,
            actor: { type: 'system', id: 'relay' },
            target: { type: 'knowledge_connection', id: row!.connectionId },
            outcome: 'success',
            details: { version: body.version, again: row!.again },
            ip,
          },
          tx,
        )
        return { orgId: found.orgId, relayId: found.id, connectionId: row!.connectionId, name: connection?.name ?? '' }
      },
      { name: 'relay.pair' },
    )
    if (!paired) {
      this.deps.logger.info('A pairing code was refused', { event: 'relay.pair_refused' })
      throw refused()
    }
    await db.withOrg(paired.orgId, (tx) => this.tellConnection(tx, paired.connectionId), { name: 'relay.paired' })
    this.deps.logger.info('A relay was paired', { event: 'relay.paired', org_id: paired.orgId, connection_id: paired.connectionId, version: body.version })
    return { relayId: paired.relayId, name: paired.name }
  }

  // ── signed requests ────────────────────────────────────────────────────────

  private refuse(reason: RelaySignInProblem, message: string, details: object = {}): ApiError {
    this.deps.metrics?.refusedRequests(reason)
    return new ApiError('unauthenticated', message, { details: { reason, ...details } })
  }

  /** The relay that sent this request, or 401. Its body was not read yet. */
  async signedIn(headers: Headers, method: string, path: string): Promise<SignedIn> {
    const { db, now } = this.deps
    const signed: SignedHeaders | null = signedHeaders(headers)
    if (!signed) throw this.refuse('signature_invalid', 'This request is not signed by a relay.')
    const [relay] = await db.system(
      'relay',
      (tx) => tx.named('relay.by_id')<{ orgId: string; connectionId: string; publicKey: string | null; state: string }>`
        select r.org_id as "orgId", r.connection_id as "connectionId", r.public_key as "publicKey", c.state from relays r
          join knowledge_connections c on c.org_id = r.org_id and c.id = r.connection_id join organizations o on o.id = r.org_id
        where r.id = ${signed.relayId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`,
      { name: 'relay.by_id' },
    )
    // of a relay that was removed there is nothing left, so it hears the same as one that never was
    if (!relay?.publicKey) throw this.refuse('relay_unknown', 'There is no such relay.')
    const problem = signatureProblem({ ...signed, method, path, publicKey: relay.publicKey, now: now() })
    if (problem === 'clock') throw this.refuse('clock', "The relay's clock is wrong.", { time: now() })
    if (problem) throw this.refuse(problem, 'The signature is wrong.')
    this.requireOn(relay.orgId)
    const fresh = await db.withOrg(
      relay.orgId,
      (tx) => tx.named('relay.nonce')`
        insert into relay_nonces (org_id, relay_id, nonce, until) values (${tx.orgId}, ${signed.relayId}, ${signed.nonce}, ${new Date(Number(signed.time) + NONCE_LIVES_MS)}) on conflict do nothing returning 1`,
      { name: 'relay.nonce' },
    )
    if (fresh.length === 0) throw this.refuse('replayed', 'This request was sent before.')
    return { orgId: relay.orgId, relayId: signed.relayId, connectionId: relay.connectionId, digest: signed.digest, isPaused: relay.state === 'paused' }
  }

  /** The body that came is another one than was signed. */
  wrongBody(): ApiError {
    return this.refuse('signature_invalid', 'The body is not the one that was signed.')
  }

  // ── work ───────────────────────────────────────────────────────────────────

  /** What the relay says of itself is kept, and it gets orders, as soon as there are any. */
  async work(me: SignedIn, body: RelayWorkBody, ctx: Pick<RequestContext, 'signal' | 'waited'>): Promise<RelayWorkResult> {
    const { signal } = ctx
    const { db, now } = this.deps
    const standing = standingOf(body.version)
    await db.withOrg(
      me.orgId,
      async (tx) => {
        await tx.named('relay.seen')`
          update relays set last_seen_at = ${new Date(now())}, version = ${body.version}, sources = ${JSON.stringify(uniqueSources(body.sources))}::text::jsonb,
            trackers = ${JSON.stringify(uniqueSources(body.trackers))}::text::jsonb where org_id = ${tx.orgId} and id = ${me.relayId}`
        await this.storeGitHosts(tx, me, body.git)
        if (body.busy.length > 0) {
          await tx.named('relay.still_busy')`
            update relay_orders set taken_until = ${new Date(now() + LEASE_MS)} where org_id = ${tx.orgId} and relay_id = ${me.relayId} and state = 'taken' and id = any(${textArray(body.busy)}::uuid[])`
        }
        // RPO-9: a relay asks for work with one request at a time, so what it took and does not name is lost. Somebody waits for it now
        await tx.named('relay.git_lost')`
          update relay_orders set taken_until = ${new Date(now() - 1)} where org_id = ${tx.orgId} and relay_id = ${me.relayId} and state = 'taken' and kind like 'git%' and taken_until >= ${new Date(now())}
            and not (id = any(${textArray(body.busy)}::uuid[]))`
        await tx.named('relay.old_nonces')`delete from relay_nonces where org_id = ${tx.orgId} and relay_id = ${me.relayId} and until < ${new Date(now())}`
        await this.tellConnection(tx, me.connectionId)
      },
      { name: 'relay.seen' },
    )
    const answer = (orders: RelayOrder[]): RelayWorkResult => ({ orders, newest: standing.newest, endsAt: standing.endsAt?.toISOString() ?? null })
    // a connection that is paused copies no documents; Git goes on
    const free = me.isPaused ? 0 : body.free
    // a Jira is asked in the places for Git
    const freeGit = this.isGitOn(me.orgId) || body.trackers.length > 0 ? body.freeGit : 0
    const freeTunnels = this.systems.enabled(me.orgId) ? body.freeTunnels : 0
    if (free + freeGit + freeTunnels === 0 || !isServed(standing, now())) return answer([])
    const until = performance.now() + (body.wait ? RELAY_LIMITS.waitMs : 0)
    for (;;) {
      const woken = this.signals.next(me.relayId, Math.max(0, Math.min(LOOK_MS, until - performance.now())), signal)
      const orders = await this.take(me, { free, freeGit, freeTunnels }).catch((err: unknown) => {
        woken.cancel()
        throw err
      })
      if (orders.length > 0 || signal.aborted || this.signals.isClosed || performance.now() >= until) {
        woken.cancel()
        return answer(orders)
      }
      await onPurpose(ctx, () => woken)
    }
  }

  private async take(me: SignedIn, { free, freeGit, freeTunnels }: { free: number; freeGit: number; freeTunnels: number }): Promise<RelayOrder[]> {
    const { db, now, decryptForOrg } = this.deps
    return db.withOrg(
      me.orgId,
      async (tx) => {
        const at = new Date(now())
        const open = tx.fragment`org_id = ${tx.orgId} and relay_id = ${me.relayId} and expires_at > ${at} and tries < ${TRIES}`
        // what writes at a Git server is given once, and so is a connection; nothing is given again whose answer began
        const rows = await tx.named('relay.take')<TakenRow>`
          with documents as materialized (
            select id from relay_orders where ${open} and kind not like 'git%' and kind <> 'tunnel' and (state = 'waiting' or (state = 'taken' and taken_until < ${at})) order by created_at limit ${free} for update skip locked),
          git as materialized (
            select id from relay_orders where ${open} and kind like 'git%' and (state = 'waiting' or (state = 'taken' and taken_until < ${at} and kind <> 'git_write' and answer_encrypted is null))
            order by created_at limit ${freeGit} for update skip locked),
          tunnels as materialized (
            select id from relay_orders where ${open} and kind = 'tunnel' and state = 'waiting' order by created_at limit ${freeTunnels} for update skip locked)
          update relay_orders o set state = 'taken', tries = o.tries + 1, taken_until = ${new Date(now() + LEASE_MS)}
          where o.org_id = ${tx.orgId} and o.id in (select id from documents union all select id from git union all select id from tunnels)
          returning o.id, o.order_encrypted as "order"`
        const orders: RelayOrder[] = []
        for (const row of rows) {
          const text = new TextDecoder().decode(await decryptForOrg(tx, { label: ORDER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.order))))
          orders.push(RelayOrder.parse(JSON.parse(text)))
        }
        return orders
      },
      { name: 'relay.take' },
    )
  }

  /** The bytes of an original, as they come; 404 when nobody waits for them any more. */
  async file(me: SignedIn, orderId: string, body: ReadableStream<Uint8Array>): Promise<void> {
    const { db } = this.deps
    if (!(await db.withOrg(me.orgId, (tx) => this.isTaken(tx, me, orderId), { name: 'relay.file_wanted' }))) throw new ApiError('not_found')
    const hash = createHash('sha256')
    const hashed = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          hash.update(chunk)
          controller.enqueue(chunk)
        },
      }),
    )
    const objects = this.deps.objects()
    const object = await objects.putFromServer({ orgId: me.orgId, class: 'relay_file', fileName: 'original', contentType: 'application/octet-stream', body: hashed, createdBy: null, ownerRef: `relay_order:${orderId}` })
    const good = hash.digest('hex') === me.digest
    const kept = await db.withOrg(
      me.orgId,
      async (tx) => {
        const [row] = good
          ? await tx.named('relay.file')<{ before: string | null }>`
              update relay_orders o set object_id = ${object.id} from relay_orders before
              where o.org_id = ${tx.orgId} and o.relay_id = ${me.relayId} and o.id = ${orderId} and o.state = 'taken' and before.org_id = o.org_id and before.id = o.id returning before.object_id as before`
          : []
        // sent twice, not what was signed, or nobody waits: only one stays, and only while somebody does
        const old = row ? row.before : object.id
        if (old) await objects.delete(tx, me.orgId, old)
        return row !== undefined
      },
      { name: 'relay.file' },
    )
    if (!good) throw this.wrongBody()
    if (!kept) throw new ApiError('not_found')
  }

  private async isTaken(tx: OrgTx, me: SignedIn, orderId: string): Promise<boolean> {
    const rows = await tx.named('relay.is_taken')`select 1 from relay_orders where org_id = ${tx.orgId} and relay_id = ${me.relayId} and id = ${orderId} and state = 'taken' and expires_at > ${new Date(this.deps.now())}`
    return rows.length > 0
  }

  // ── a Git server's long answer, and what is sent along (RPO-9) ──────────────

  /** What a request to a Git server sends along, when that is long; 404 when nobody waits for it any more. */
  async gitBody(me: SignedIn, orderId: string): Promise<ReadableStream<Uint8Array>> {
    const objectId = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        const [row] = await tx.named('relay.git_body')<{ id: string | null }>`
          select body_object_id as id from relay_orders where org_id = ${tx.orgId} and relay_id = ${me.relayId} and id = ${orderId} and state = 'taken' and expires_at > ${new Date(this.deps.now())}`
        return row?.id ?? null
      },
      { name: 'relay.git_body' },
    )
    if (!objectId) throw new ApiError('not_found')
    return this.deps.objects().read(me.orgId, objectId)
  }

  /** A part of a long answer, or its end; 404 when nobody waits for it any more. */
  async gitPart(me: SignedIn, orderId: string, part: number, what: Part, signal: AbortSignal): Promise<RelayPartResult> {
    const state = await this.streams.arrived(me, orderId, part, what, signal)
    if (!state) throw new ApiError('not_found')
    return { state }
  }

  /** What came of an order; 404 when nobody waits for it any more. */
  async answer(me: SignedIn, orderId: string, body: RelayAnswerBody): Promise<void> {
    const { db, encryptForOrg } = this.deps
    await db.withOrg(
      me.orgId,
      async (tx) => {
        if (!(await this.isTaken(tx, me, orderId))) throw new ApiError('not_found')
        const answer = packEncrypted(await encryptForOrg(tx, { label: ANSWER_LABEL, id: orderId }, JSON.stringify(body)))
        const refusal = 'failed' in body && isRefusal(body.failed) ? body.failed : null
        // the relay's row before its order's, as `work` takes them: in the other order the two would wait for each other
        if (refusal) await relayOfConnection(tx, me.connectionId, { lock: true })
        // RPO-9: a long answer begins with this, and the relay goes on with it
        const goesOn = 'git' in body && body.git.body === null
        const [row] = await tx.named('relay.answer')<{ order: Uint8Array }>`
          update relay_orders set state = ${goesOn ? 'taken' : 'answered'}, answer_encrypted = ${answer}, taken_until = ${goesOn ? new Date(this.deps.now() + LEASE_MS) : null} where org_id = ${tx.orgId} and relay_id = ${me.relayId} and id = ${orderId} and state = 'taken'
          returning order_encrypted as "order"`
        if (!row) throw new ApiError('not_found')
        if (refusal) await this.noteRefusal(tx, me, orderId, row.order, refusal)
        await tx.named('relay.answered')`select pg_notify(${RELAY_ANSWERS_CHANNEL}, ${orderId})`
      },
      { name: 'relay.answer' },
    )
    // the relay's own log says more under the same number: the error there, which never leaves the customer's network
    if ('failed' in body) this.deps.logger.info('A relay could not do an order', { event: 'relay.order_failed', org_id: me.orgId, connection_id: me.connectionId, order_id: orderId, reason: body.failed })
  }

  /** Written on the relay for its page, and into the audit log: the same again within an hour is one refusal. */
  private async noteRefusal(tx: OrgTx, me: SignedIn, orderId: string, encrypted: Uint8Array, reason: RelayRefusal): Promise<void> {
    const order = RelayOrder.parse(JSON.parse(new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: ORDER_LABEL, id: orderId }, unpackEncrypted(new Uint8Array(encrypted))))))
    const relay = await relayOfConnection(tx, me.connectionId)
    // a connection to a system is refused on its own line, and never answered here
    if (!relay || order.do === 'tunnel') return
    const isTracker = order.do === 'git' && relay.trackers.some((t) => t.ref === order.source)
    const known = (isTracker ? relay.trackers : order.do === 'git' || order.do === 'git_repositories' ? relay.gitHosts : relay.sources).find((s) => s.ref === order.source)
    const source = known?.name ?? order.source
    const at = new Date(this.deps.now())
    const again = relay.refused && relay.refused.source === source && relay.refused.reason === reason && at.getTime() - Date.parse(relay.refused.at) < REFUSED_AGAIN_MS
    if (again) return
    await tx.named('relay.refused')`update relays set refused = ${JSON.stringify({ at: at.toISOString(), source, reason })}::text::jsonb where org_id = ${tx.orgId} and id = ${me.relayId}`
    await this.deps.auditSink.record(
      {
        action: 'specs.knowledge.relay_refused',
        orgId: tx.orgId,
        actor: { type: 'system', id: 'relay' },
        target: { type: 'knowledge_connection', id: me.connectionId },
        outcome: 'failure',
        details: { reason, order: isTracker ? 'tracker' : order.do, system: [...RELAY_SOURCE_KINDS, ...RELAY_GIT_KINDS, ...RELAY_TRACKER_KINDS].find((k) => k === known?.kind) ?? null },
      },
      tx,
    )
    this.deps.logger.info('A relay refused an order', { event: 'relay.order_refused', org_id: tx.orgId, connection_id: me.connectionId, order_id: orderId, reason, kind: order.do })
  }

  /** RPO-9: the Git servers it names, and what that means for the connections that go through it. */
  private async storeGitHosts(tx: OrgTx, me: SignedIn, given: RelayWorkBody['git']): Promise<void> {
    const hosts = JSON.stringify(uniqueSources(given))
    const changed = await tx.named('relay.git_hosts')`update relays set git_hosts = ${hosts}::text::jsonb where org_id = ${tx.orgId} and id = ${me.relayId} and git_hosts <> ${hosts}::text::jsonb returning 1`
    if (changed.length === 0) return
    const connections = await tx.named('relay.git_connections')<{ id: string }>`select installation_id as id from git_token_credentials where org_id = ${tx.orgId} and relay_connection_id = ${me.connectionId}`
    if (connections.length > 0) await this.deps.onGitServers?.(tx, connections.map((c) => c.id))
  }

  /** The connection says what its relay says, once it is something else than before. */
  private async tellConnection(tx: OrgTx, connectionId: string): Promise<void> {
    const at = new Date(this.deps.now())
    const relay = await relayOfConnection(tx, connectionId)
    if (relay) await storeRelayFound(tx, connectionId, relay, at, this.deps.logger)
  }

  // ── asking ─────────────────────────────────────────────────────────────────

  async ask<K extends RelayAsk['do']>(orgId: string, connectionId: string, ask: Extract<RelayAsk, { do: K }>, { signal }: { signal: AbortSignal }): Promise<Answers[K]> {
    const began = performance.now()
    const count = (result: string) => {
      this.deps.metrics?.orders(ask.do, result)
      this.deps.metrics?.waitedSeconds(ask.do, (performance.now() - began) / 1000)
    }
    try {
      const answer = await this.asked(orgId, connectionId, ask, signal)
      count('ok')
      return answer as Answers[K]
    } catch (err) {
      count(err instanceof ConnectorError ? err.code : 'failed')
      throw err
    }
  }

  private async asked(orgId: string, connectionId: string, ask: RelayAsk, signal: AbortSignal): Promise<Answers[keyof Answers]> {
    const { db, now, encryptForOrg } = this.deps
    if (!this.deps.enabled(orgId)) throw new ConnectorError('unavailable')
    const id = Bun.randomUUIDv7()
    const order = RelayOrder.parse({ ...ask, id })
    await db.withOrg(
      orgId,
      async (tx) => {
        const relay = await relayOfConnection(tx, connectionId)
        this.requireAnswering(relay)
        const encrypted = packEncrypted(await encryptForOrg(tx, { label: ORDER_LABEL, id }, JSON.stringify(order)))
        await tx.named('relay.order')`
          insert into relay_orders (id, org_id, relay_id, kind, order_encrypted, expires_at, created_at) values (${id}, ${tx.orgId}, ${relay!.id}, ${order.do}, ${encrypted}, ${new Date(now() + ORDER_LIVES_MS)}, ${new Date(now())})`
        await tx.named('relay.ordered')`select pg_notify(${RELAY_ORDERS_CHANNEL}, ${relay!.id})`
      },
      { name: 'relay.order' },
    )
    let objectId: string | null = null
    try {
      const answer = await this.answerOf(orgId, connectionId, id, signal, (object) => (objectId = object))
      if ('failed' in answer) throw problemOfAnswer(answer.failed, answer.retryAfter ?? null, ask.do === 'read')
      if (ask.do === 'list' && 'listed' in answer) return answer.listed
      if (ask.do === 'readers' && 'readers' in answer) return answer.readers
      if (ask.do !== 'read' || !('read' in answer) || !objectId) throw new ConnectorError('unavailable')
      const body = await this.originalOf(orgId, objectId)
      objectId = null
      return { ...answer.read, body }
    } finally {
      const left = objectId
      await db
        .withOrg(
          orgId,
          async (tx) => {
            const [row] = await tx.named('relay.order_over')<{ objectId: string | null }>`delete from relay_orders where org_id = ${tx.orgId} and id = ${id} returning object_id as "objectId"`
            for (const object of new Set([left, row?.objectId])) if (object) await this.deps.objects().delete(tx, orgId, object)
          },
          { name: 'relay.order_over' },
        )
        // it goes by itself after a while (relay/jobs.ts)
        .catch((err: unknown) => this.deps.logger.warn('An order of a relay could not be taken away', { event: 'relay.order_left', org_id: orgId, order_id: id, err }))
    }
  }

  /** Throws unless the relay asks for work now. */
  private requireAnswering(relay: RelayRow | null): void {
    if (!relay?.publicKey) throw new ConnectorError('unauthorized')
    if (relay.version && !isServed(standingOf(relay.version), this.deps.now())) throw new ConnectorError('unauthorized')
    if (isSilent(relay, this.deps.now())) throw new ConnectorError('throttled', { retryAfter: '60' })
  }

  private async answerOf(orgId: string, connectionId: string, id: string, signal: AbortSignal, onObject: (id: string) => void): Promise<RelayAnswerBody> {
    const { db, now, decryptForOrg } = this.deps
    for (;;) {
      const woken = this.signals.next(id, LOOK_MS, signal)
      try {
        const answer = await db.withOrg(
          orgId,
          async (tx) => {
            const [row] = await tx.named('relay.look')<{ state: string; tries: number; takenUntil: Date | null; expiresAt: Date }>`
              select state, tries, taken_until as "takenUntil", expires_at as "expiresAt" from relay_orders where org_id = ${tx.orgId} and id = ${id}`
            // the connection, and its relay and orders with it, was removed meanwhile
            if (!row) throw new ConnectorError('unauthorized')
            if (row.state !== 'answered') {
              if (row.expiresAt.getTime() <= now() || (row.tries >= TRIES && row.takenUntil && row.takenUntil.getTime() < now())) throw new ConnectorError('unavailable')
              this.requireAnswering(await relayOfConnection(tx, connectionId))
              return null
            }
            const [done] = await tx.named('relay.fetch')<{ answer: Uint8Array; objectId: string | null }>`
              delete from relay_orders where org_id = ${tx.orgId} and id = ${id} returning answer_encrypted as answer, object_id as "objectId"`
            const text = new TextDecoder().decode(await decryptForOrg(tx, { label: ANSWER_LABEL, id }, unpackEncrypted(new Uint8Array(done!.answer))))
            if (done!.objectId) onObject(done!.objectId)
            return RelayAnswerBody.parse(JSON.parse(text))
          },
          { name: 'relay.look' },
        )
        if (answer) return answer
        await woken
        signal.throwIfAborted()
        if (this.signals.isClosed) throw new ConnectorError('throttled', { retryAfter: '5' })
      } finally {
        woken.cancel()
      }
    }
  }

  /** The bytes, which are deleted here once they were read, or given up. */
  private async originalOf(orgId: string, objectId: string): Promise<ReadableStream<Uint8Array>> {
    const { db, logger } = this.deps
    const objects = this.deps.objects()
    const reader = (await objects.read(orgId, objectId)).getReader()
    let gone = false
    const drop = async () => {
      if (gone) return
      gone = true
      await db.withOrg(orgId, (tx) => objects.delete(tx, orgId, objectId), { name: 'relay.file_read' }).catch((err: unknown) => logger.warn('A file of a relay could not be taken away', { event: 'relay.file_left', org_id: orgId, object_id: objectId, err }))
    }
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read()
          if (!done) return controller.enqueue(value)
          await drop()
          controller.close()
        } catch (err) {
          await drop()
          controller.error(err)
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => undefined)
        await drop()
      },
    })
  }
}

/** Each word once: a file that names two sources alike has the first of them. */
const uniqueSources = <T extends { ref: string }>(sources: readonly T[]): T[] => [...new Map([...sources].reverse().map((s) => [s.ref, s])).values()].reverse()

/** Writes what the relay says of itself on its connection, when it is something else than there. Whether it was. */
export async function storeRelayFound(tx: OrgTx, connectionId: string, relay: RelayRow, at: Date, logger: Logger): Promise<boolean> {
  const [row] = await tx.named('relay.connection_state')<{ state: string; problem: string | null; places: StoredPlace[]; ended: boolean }>`
    select state, last_error_code as problem, config -> 'places' as places, access_ended_at is not null as ended from knowledge_connections where org_id = ${tx.orgId} and id = ${connectionId}`
  if (!row) return false
  const found = foundOf(relay, at.getTime())
  if (row.problem === found.problem && samePlaces(row.places, found.places) && (row.state === 'paused' || (row.state === 'ok') === (found.problem === null))) return false
  await storeCheck(tx, connectionId, { config: { credential: 'relay', places: found.places }, problem: found.problem, at })
  // SRC-9: the files that closed when nobody could check them any more
  if (found.problem === null && row.ended) await readSoon(tx, { connectionId })
  if (row.problem !== found.problem) logger.info('Knowledge connection changed its state', { event: 'knowledge.connection_state', org_id: tx.orgId, connection_id: connectionId, result: found.problem ?? 'ok' })
  return true
}

/** For the routes: a digest of what was read whole. */
export { digestOf }
