/**
 * What a Runtime in a customer's network says to Studio, and what it hears (STU-12). The messages are
 * `packages/agent-spec/src/studio-link`; docs/agents/connect-studio.md is the guide.
 *
 * - **Pairing**: an Owner or Admin makes a row and gets a code, which is told once and stored as its hash. The Runtime that sends it with
 *   its own public key within 15 minutes is this one from then on. The code goes with its use, in the same statement, so two that send it
 *   at once are not both paired. Another code replaces the Runtime with a new one.
 * - **Every other request is signed** (`signedIn`): the key is looked up by the Runtime's id, the signature is checked, and the word in it
 *   is written down, so that the same request is refused the second time. Only then is a body read.
 * - **A question** (`ask`) stays open until there is something new: an order, an order that was stopped, something that a person said to a
 *   try, or another list of releases. Each look reads the key again, so a key that is taken back ends a question that is open.
 * - **Numbers** take the place of those of the same day, so a Runtime that was away for days sends all of them, as often as it likes.
 *
 * The flag `studio.enabled` is asked for the Runtime's organisation. Off, a Runtime hears `feature_disabled` and comes back later. It goes
 * on working all the time.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  STUDIO_LINK_HEADERS, STUDIO_LINK_LIMITS as L, StudioLinkOrder, studioLinkSignedText,
  type StudioLinkAnswer, type StudioLinkAsk, type StudioLinkNews, type StudioLinkNumbers, type StudioLinkPair, type StudioLinkPaired, type StudioLinkRefusal, type StudioLinkReleases, type StudioLinkTold, type TryProgress,
} from '@nexgile/agent-spec/studio-link'
import { STUDIO_RUNTIME_LIMITS } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import { hashOfCode } from '../../signed-link/pairing.ts'
import { isPublicKey, problemOf, signedBy } from '../../signed-link/signatures.ts'
import { LinkSignals } from '../../signed-link/signals.ts'
import { readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { endTry, saidTo, storeProgress } from '../tries/told.ts'
import { ANSWER_LABEL, failOpenOrders, LEASE_MS, ORDER_LABEL, STUDIO_LINK_CHANNEL, tellRuntime, tellWaiting, TRIES } from './orders.ts'
import { digestOfList, NO_RELEASES, type ReleaseList } from './releases.ts'
import { storeNumbers, storeSaid } from './store.ts'

export const STUDIO_FLAG = 'studio.enabled'

/** A question looks by itself this often, for a message that was lost. */
const LOOK_MS = 2_000
/** A signed word cannot come again once its time is too old: the clocks differ by this much at most, in both directions. */
const NONCE_LIVES_MS = 2 * L.clockMs
/** A Runtime that works asks at least twice in this time. */
const HEARD_MS = 60_000
const DAY_MS = 86_400_000

export interface StudioLinkDeps {
  db: Db
  auditSink: AuditSink
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  now(): number
  enabled(orgId: string): boolean
  releases?: ReleaseList
  metrics?: { asked(result: 'news' | 'nothing'): void; refused(reason: string): void; answered(kind: string, result: string): void }
}

/** A request that a Runtime signed. */
export interface SignedIn {
  orgId: string
  runtimeId: string
  publicKey: string
  /** What the request says is the SHA-256 of its body. */
  digest: string
}

export class StudioLinkService {
  private readonly signals: LinkSignals
  private readonly releases: ReleaseList

  constructor(private readonly deps: StudioLinkDeps) {
    this.signals = new LinkSignals(deps, [STUDIO_LINK_CHANNEL])
    this.releases = deps.releases ?? NO_RELEASES
  }

  close(): Promise<void> {
    return this.signals.close()
  }

  private requireOn(orgId: string): void {
    if (!this.deps.enabled(orgId)) throw new ApiError('feature_disabled', 'Studio is turned off for now.', { details: { flag: STUDIO_FLAG } })
  }

  // ── pairing ────────────────────────────────────────────────────────────────

  async pair(body: StudioLinkPair, ip: string | null): Promise<StudioLinkPaired> {
    if (!isPublicKey(body.publicKey)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'publicKey', message: 'is not an Ed25519 key' }] })
    const at = new Date(this.deps.now())
    const paired = await this.deps.db.system(
      'studio.runtimes',
      async (tx) => {
        const [found] = await tx.named('studio.link.by_code')<{ orgId: string; id: string; name: string; organization: string; again: boolean }>`
          select r.org_id as "orgId", r.id, r.name, o.name as organization, r.public_key is not null as again from studio_runtimes r join organizations o on o.id = r.org_id
          where r.code_hash = ${hashOfCode(body.code)} and r.code_expires_at > ${at} and o.deleted_at is null and o.suspended_at is null for update of r`
        if (!found) return null
        this.requireOn(found.orgId)
        await tx.named('studio.link.pair')`
          update studio_runtimes set code_hash = null, code_expires_at = null, public_key = ${body.publicKey}, paired_at = ${at}, taken_back_at = null, version = ${body.version},
            link = null, last_seen_at = null, said = '{}', clock_behind_ms = 0, clock_wrong_at = null
          where org_id = ${found.orgId} and id = ${found.id}`
        await this.deps.auditSink.record(
          { action: 'studio.runtime.paired', orgId: found.orgId, actor: { type: 'system', id: 'studio-link' }, target: { type: 'studio_runtime', id: found.id }, outcome: 'success', details: { version: body.version, again: found.again }, ip },
          tx,
        )
        return found
      },
      { name: 'studio.link.pair' },
    )
    if (!paired) {
      this.deps.logger.info('A pairing code of Studio was refused', { event: 'studio.link.pair_refused' })
      // the same words for a code that is wrong, used or too old: which of them it is, is nobody's to know
      throw new ApiError('validation_failed', 'This code does not work.', { details: [{ path: 'code', message: `is wrong, was used, or is older than ${L.codeMinutes} minutes`, reason: 'code_invalid' }] })
    }
    // a question of the Runtime that was there before is open, and an order that it took is not for the new one, whose areas are others
    await this.deps.db.withOrg(
      paired.orgId,
      async (tx) => {
        await failOpenOrders(tx, paired.id, 'lost', at)
        await tellRuntime(tx, paired.id)
      },
      { name: 'studio.link.paired' },
    )
    this.deps.logger.info('A Runtime was paired with Studio', { event: 'studio.link.paired', org_id: paired.orgId, runtime_id: paired.id, version: body.version })
    return { runtimeId: paired.id, name: paired.name, organization: paired.organization.slice(0, 200) }
  }

  // ── signed requests ────────────────────────────────────────────────────────

  private refuse(reason: StudioLinkRefusal, message: string, details: object = {}): ApiError {
    this.deps.metrics?.refused(reason)
    return new ApiError('unauthenticated', message, { details: { reason, ...details } })
  }

  /** The Runtime that sent this request, or 401. Its body was not read yet. */
  async signedIn(headers: Headers, method: string, path: string): Promise<SignedIn> {
    const { db, now } = this.deps
    const signed = signedBy(headers, STUDIO_LINK_HEADERS)
    if (!signed) throw this.refuse('signature_invalid', 'This request is not signed by a Runtime.')
    const [runtime] = await db.system(
      'studio.runtimes',
      (tx) => tx.named('studio.link.by_id')<{ orgId: string; publicKey: string | null }>`
        select r.org_id as "orgId", r.public_key as "publicKey" from studio_runtimes r join organizations o on o.id = r.org_id
        where r.id = ${signed.id} and o.deleted_at is null and o.suspended_at is null`,
      { name: 'studio.link.by_id' },
    )
    // a key that was taken back, a row that was deleted and an organisation that is gone sound the same as a Runtime that never was
    if (!runtime?.publicKey) throw this.refuse('runtime_unknown', 'Studio does not know this Runtime. Its key was taken back, or it was removed. Pair it again.')
    const at = now()
    const problem = problemOf({ text: studioLinkSignedText({ ...signed, method, path }), signature: signed.signature, publicKey: runtime.publicKey, time: signed.time, now: at, clockMs: L.clockMs })
    if (problem === 'signature_invalid') throw this.refuse(problem, 'The signature is wrong.')
    this.requireOn(runtime.orgId)
    if (problem === 'clock') {
      await db.withOrg(
        runtime.orgId,
        // One that is heard says itself how wrong its clock is. What comes with an old time beside it was recorded, and is sent again by somebody else
        (tx) => tx.named('studio.link.clock')`
          update studio_runtimes set clock_behind_ms = ${at - Number(signed.time)}, clock_wrong_at = ${new Date(at)}
          where org_id = ${tx.orgId} and id = ${signed.id} and (last_seen_at is null or last_seen_at < ${new Date(at - HEARD_MS)})`,
        { name: 'studio.link.clock' },
      )
      throw this.refuse(problem, "The clock of the Runtime's server is wrong.", { time: at })
    }
    const fresh = await db.withOrg(
      runtime.orgId,
      (tx) => tx.named('studio.link.nonce')`
        insert into studio_runtime_nonces (org_id, runtime_id, nonce, until) select ${tx.orgId}, id, ${signed.nonce}, ${new Date(Number(signed.time) + NONCE_LIVES_MS)}
        from studio_runtimes where org_id = ${tx.orgId} and id = ${signed.id} on conflict do nothing returning 1`,
      { name: 'studio.link.nonce' },
    )
    if (fresh.length === 0) throw this.refuse('replayed', 'This request was sent before.')
    return { orgId: runtime.orgId, runtimeId: signed.id, publicKey: runtime.publicKey, digest: signed.digest }
  }

  /** The body that came is another one than was signed. */
  wrongBody(): ApiError {
    return this.refuse('signature_invalid', 'The body is not the one that was signed.')
  }

  // ── a question ─────────────────────────────────────────────────────────────

  /** What the Runtime says of itself is kept, and it hears what is new, as soon as something is. */
  async ask(me: SignedIn, ask: StudioLinkAsk, signal: AbortSignal): Promise<StudioLinkNews> {
    const at = new Date(this.deps.now())
    await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        await storeSaid(tx, me.runtimeId, ask, at)
        if (ask.busy.length > 0) {
          await tx.named('studio.link.busy')`
            update studio_runtime_orders set taken_until = ${new Date(at.getTime() + LEASE_MS)}
            where org_id = ${tx.orgId} and runtime_id = ${me.runtimeId} and state = 'taken' and id = any(${textArray(ask.busy)}::uuid[])`
        }
        await tx.named('studio.link.old_nonces')`delete from studio_runtime_nonces where org_id = ${tx.orgId} and runtime_id = ${me.runtimeId} and until < ${at}`
      },
      { name: 'studio.link.said' },
    )
    const until = performance.now() + (ask.wait ? L.waitMs : 0)
    for (;;) {
      const woken = this.signals.next(me.runtimeId, Math.max(0, Math.min(LOOK_MS, until - performance.now())), signal)
      const news = await this.look(me, ask).catch((err: unknown) => {
        woken.cancel()
        throw err
      })
      const isNew = news.orders.length + news.stopped.length + (news.said?.length ?? 0) > 0 || news.releases !== null
      if (isNew || signal.aborted || this.signals.isClosed || performance.now() >= until) {
        woken.cancel()
        this.deps.metrics?.asked(isNew ? 'news' : 'nothing')
        return news
      }
      await woken
    }
  }

  /** While a question is open, the key may be taken back, another Runtime paired, or the organisation deleted. */
  private async requireKey(tx: OrgTx, me: SignedIn): Promise<void> {
    const [row] = await tx.named('studio.link.key')`
      select 1 from studio_runtimes r join organizations o on o.id = r.org_id
      where r.org_id = ${tx.orgId} and r.id = ${me.runtimeId} and r.public_key = ${me.publicKey} and o.deleted_at is null and o.suspended_at is null`
    if (!row) throw this.refuse('runtime_unknown', 'Studio does not know this Runtime any more. Its key was taken back, or it was removed. Pair it again.')
  }

  private look(me: SignedIn, ask: StudioLinkAsk): Promise<StudioLinkNews> {
    this.requireOn(me.orgId)
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        const stopped =
          ask.busy.length === 0
            ? []
            : await tx.named('studio.link.stopped')<{ id: string }>`
                select id::text from unnest(${textArray(ask.busy)}::uuid[]) as id
                where not exists (select 1 from studio_runtime_orders o where o.org_id = ${tx.orgId} and o.runtime_id = ${me.runtimeId} and o.id = id.id and o.state = 'taken')`
        // the first programs do not say what they have heard, and would be told the same again and again
        return { orders: await this.take(tx, me, ask), stopped: stopped.map(({ id }) => id), ...(ask.heard && { said: await saidTo(this.deps, tx, me.runtimeId, ask) }), releases: await this.newList(tx, ask) }
      },
      { name: 'studio.link.look' },
    )
  }

  private async take(tx: OrgTx, me: SignedIn, ask: StudioLinkAsk): Promise<StudioLinkOrder[]> {
    const kinds = ask.takes.filter((kind) => kind !== 'releases')
    if (ask.free === 0 || kinds.length === 0) return []
    const at = new Date(this.deps.now())
    const rows = await tx.named('studio.link.take')<{ id: string; order: Uint8Array }>`
      with next as materialized (
        select id from studio_runtime_orders
        where org_id = ${tx.orgId} and runtime_id = ${me.runtimeId} and kind = any(${textArray(kinds)}::text[]) and link <= ${ask.link} and tries < ${TRIES} and id <> all(${textArray(ask.busy)}::uuid[])
          and ((state = 'waiting' and expires_at > ${at}) or (state = 'taken' and taken_until < ${at}))
        order by created_at, id limit ${ask.free} for update skip locked)
      update studio_runtime_orders o set state = 'taken', tries = o.tries + 1, taken_until = ${new Date(at.getTime() + LEASE_MS)}, taken_at = coalesce(o.taken_at, ${at})
      where o.org_id = ${tx.orgId} and o.id in (select id from next) returning o.id, o.order_encrypted as "order"`
    // an update answers in any order, and the first that was asked for is the first to run
    rows.sort((a, b) => (a.id < b.id ? -1 : 1))
    const orders: StudioLinkOrder[] = []
    for (const row of rows) {
      const text = new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: ORDER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.order))))
      orders.push(StudioLinkOrder.parse(JSON.parse(text)))
    }
    return orders
  }

  /** The list of releases, when the Runtime takes it and has another one. A Runtime without a list knows an empty one already. */
  private async newList(tx: OrgTx, ask: StudioLinkAsk): Promise<StudioLinkReleases | null> {
    if (!ask.takes.includes('releases')) return null
    const releases = await this.releases.list(tx)
    const digest = digestOfList(releases)
    return digest === ask.releases || (ask.releases === null && releases.length === 0) ? null : { digest, releases }
  }

  // ── numbers ────────────────────────────────────────────────────────────────

  async numbers(me: SignedIn, { days }: StudioLinkNumbers): Promise<StudioLinkTold> {
    const now = this.deps.now()
    const day = (at: number) => new Date(at).toISOString().slice(0, 10)
    // a day begins up to 14 hours before ours; what a wrong clock dates into another year is no day of this Runtime
    const [first, last] = [day(now - STUDIO_RUNTIME_LIMITS.numberDays * DAY_MS), day(now + DAY_MS)]
    const kept = days.filter((line) => line.day >= first && line.day <= last)
    const leftOut = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return storeNumbers(tx, me.runtimeId, kept, new Date(now))
      },
      { name: 'studio.link.numbers' },
    )
    if (leftOut > 0) this.deps.logger.warn('A Runtime told more lines of numbers for a day than Studio keeps', { event: 'studio.link.numbers_left_out', org_id: me.orgId, runtime_id: me.runtimeId, lines: leftOut })
    return leftOut > 0 ? { leftOut } : {}
  }

  // ── orders and releases ────────────────────────────────────────────────────

  /** The draft that an order is about, as an archive without a signature. 404 when nobody waits for the order any more. */
  async package(me: SignedIn, orderId: string): Promise<Uint8Array> {
    const files = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        const [order] = await tx.named('studio.link.package')<{ projectId: string; version: number }>`
          select project_id as "projectId", project_version as version from studio_runtime_orders where org_id = ${tx.orgId} and runtime_id = ${me.runtimeId} and id = ${orderId} and state = 'taken'`
        return order ? readFiles(tx, order.projectId, order.version) : null
      },
      { name: 'studio.link.package' },
    )
    if (!files) throw new ApiError('not_found', 'Nobody waits for this order any more.')
    return packageReading().pack(files)
  }

  /** The file of a release that stands in the list of the organisation. */
  async release(me: SignedIn, digest: string): Promise<Uint8Array> {
    const file = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return this.releases.file(tx, digest)
      },
      { name: 'studio.link.release' },
    )
    if (!file) throw new ApiError('not_found', 'There is no such release.')
    return file
  }

  /** How far a try is. Of an order that nobody waits for any more, nothing is kept, and the Runtime hears of it with its next question. */
  async progress(me: SignedIn, orderId: string, progress: TryProgress): Promise<void> {
    await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        await storeProgress(this.deps, tx, me.runtimeId, orderId, progress, new Date(this.deps.now()))
      },
      { name: 'studio.link.progress' },
    )
  }

  /** What came of an order. A second answer changes nothing, and neither does one for an order that was stopped. */
  async answer(me: SignedIn, orderId: string, answer: StudioLinkAnswer): Promise<void> {
    const { db, now, encryptForOrg } = this.deps
    const failed = 'failed' in answer ? answer.failed : null
    const kind = await db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        const [order] = await tx.named('studio.link.answered')<{ kind: string; state: string }>`
          select kind, state from studio_runtime_orders where org_id = ${tx.orgId} and runtime_id = ${me.runtimeId} and id = ${orderId} for update`
        if (!order) throw new ApiError('not_found', 'There is no such order.')
        if (order.state !== 'taken') return null
        const encrypted = packEncrypted(await encryptForOrg(tx, { label: ANSWER_LABEL, id: orderId }, JSON.stringify(answer)))
        await tx.named('studio.link.answer')`
          update studio_runtime_orders set state = ${failed ? 'failed' : 'done'}, failed = ${failed}, answer_encrypted = ${encrypted}, taken_until = null, ended_at = ${new Date(now())} where org_id = ${tx.orgId} and id = ${orderId}`
        if (order.kind === 'try') await endTry(tx, orderId, answer)
        await tellWaiting(tx, [orderId])
        return order.kind
      },
      { name: 'studio.link.answer' },
    )
    if (kind) this.deps.metrics?.answered(kind, failed ?? 'done')
  }
}
