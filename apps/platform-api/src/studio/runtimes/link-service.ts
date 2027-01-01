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
 *   try, another list of releases, other rules of the units, another share of a limit of a unit, or a new version of the organisation's content rules. Each look reads the key again, so a key that is taken back ends a question that is open.
 * - **Numbers** take the place of those of the same day, so a Runtime that was away for days sends all of them, as often as it likes. Those of
 *   each agent too, and the list of an area's agents takes the place of the one before (agents.ts).
 * - **The tests of a package again** (`tests`, CNX-2): somebody at the Runtime wants them, because the models of an area there are other ones now. It is
 *   the same order as that of a person on the page of the releases.
 * - **A test out of a real case** (`cases`, QUA-3) becomes a proposal for the project of its package, where a person takes it over
 *   (../case-tests). The same one can come again.
 *
 * - **The test Runtime of ours** (ours.ts, STU-10) hears in the same way of the drafts that other organisations try in it, and answers them.
 *
 * The flag `studio.enabled` is asked for the Runtime's organisation. Off, a Runtime hears `feature_disabled` and comes back later. It goes
 * on working all the time.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  STUDIO_LINK_HEADERS, STUDIO_LINK_LIMITS as L, STUDIO_LINK_TAKEN_AS, StudioLinkOrder, studioLinkSignedText, takesOrder,
  type StudioLinkAgents, type StudioLinkAnswer, type StudioLinkAsk, type StudioLinkCase, type StudioLinkCaseSet, type StudioLinkCaseTaken, type StudioLinkTestsTaken, type StudioLinkUse, type StudioLinkSources, type StudioLinkSourcesTold, type StudioLinkSourceTables, type StudioLinkSourceTablesTold, type StudioLinkTestsWanted, type StudioLinkNews, type StudioLinkNow, type StudioLinkNowTold, type StudioLinkNumbers, type StudioLinkOrderKind, type StudioLinkPair, type StudioLinkPaired, type StudioLinkProofDays, type StudioLinkRefusal, type StudioLinkReleases, type StudioLinkRules, type StudioLinkTold, type OrderProgress,
} from '@nexgile/agent-spec/studio-link'
import { STUDIO_RUNTIME_LIMITS, STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import { codeOrgs, hashOfCode, isMakerHere } from '../../signed-link/pairing.ts'
import { isPublicKey, problemOf, signedBy } from '../../signed-link/signatures.ts'
import { LinkSignals } from '../../signed-link/signals.ts'
import { keepCase, titleOf } from '../case-tests/service.ts'
import { keepPart, readPart } from '../tests/runs/service.ts'
import { readFiles } from '../projects/store.ts'
import type { ContentRulesForRuntimes } from '../content-rules/for-runtimes.ts'
import type { MailDesignsForRuntimes } from '../mail-designs/for-runtimes.ts'
import { packageReading } from '../reading/index.ts'
import type { PackagePlaces } from '../reading/places.ts'
import { isKept } from '../tries/files.ts'
import { isFileOfTry } from '../tries/service.ts'
import { packageOfTry } from '../pick-model/keeper.ts'
import { tryOfOrder } from '../pick-model/store.ts'
import { improvingGoesOn, storeGroupsProgress, storeImproveProgress } from '../improve/told.ts'
import { goingOn, storeRoundProgress } from '../rounds/told.ts'
import { endTry, saidTo, storeProgress } from '../tries/told.ts'
import { NO_RULES, type RulesForRuntimes } from '../units/for-runtimes.ts'
import type { LimitDesk } from '../units/limit-desk.ts'
import { storeAgentDays, storeAgents } from './agents.ts'
import { forgetSources, storeSources, storeSourceTables } from '../../company-map/sources/from-runtime.ts'
import { forgetNow, storeNow } from './now.ts'
import { storeUseDays } from './use-days.ts'
import { storeProofDays } from './proof-days.ts'
import type { HostedHeard } from '../hosted/real/heard.ts'
import { failLent, homeOf, keepLent, lentOrders, takeLent, type LentOrder } from './ours.ts'
import { ANSWER_LABEL, failOpenOrders, LEASE_MS, ORDER_LABEL, STUDIO_LINK_CHANNEL, tellRuntime, tellWaiting, TRIES, type OrderKeepers } from './orders.ts'
import { fromOlder } from './older.ts'
import { digestOfList, NO_RELEASES, type ReleaseList } from './releases.ts'
import { storeNumbers, storeSaid } from './store.ts'

export const STUDIO_FLAG = 'studio.enabled'

/** A question looks by itself this often, for a message that was lost. */
const LOOK_MS = 2_000
/** A signed word cannot come again once its time is too old: the clocks differ by this much at most, in both directions. */
const NONCE_LIVES_MS = 2 * L.clockMs
/** A Runtime that works asks at least twice in this time. */
const HEARD_MS = 60_000
/** Orders of one answer: a Runtime reads at most 48 MB, and an order can have 8. It asks again at once, and gets the next ones. */
const ORDERS_OF_NEWS = 4
const DAY_MS = 86_400_000
/** A day begins up to 14 hours before ours. What a wrong clock dates into another year is no day of a Runtime. */
const isOfRuntime = (now: number, days: number = STUDIO_RUNTIME_LIMITS.numberDays) => {
  const day = (at: number) => new Date(at).toISOString().slice(0, 10)
  const [first, last] = [day(now - days * DAY_MS), day(now + DAY_MS)]
  return (line: { day: string }): boolean => line.day >= first && line.day <= last
}
/** Runtimes of whose list of releases, and of whose rules, the digest is remembered. */
const MOST_LISTS = 10_000
/** What the others have used of a budget changes all the time, and so can the unit of a project. A question looks at that no more often than this. */
const RULES_AGAIN_MS = 30_000

export interface StudioLinkDeps {
  db: Db
  auditSink: AuditSink
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  now(): number
  enabled(orgId: string): boolean
  places: PackagePlaces
  /** Where the files lie that people handed in for a try. */
  objects(): Pick<ObjectsService, 'read'>
  releases?: ReleaseList
  /** What the units of the organisation say. Left out: nobody says anything. */
  rules?: RulesForRuntimes
  /** Divides the limits of units between their Runtimes. Left out: there are none. */
  limits?: LimitDesk
  /** The page of a Runtime that Nexgile runs waits for what it says. Left out: this installation has none. */
  hosted?: HostedHeard
  /** The versions of the organisation's content rules. Left out: there are none. */
  contentRules?: ContentRulesForRuntimes
  /** The designs for emails (STP-3). Without it no Runtime hears of one. */
  mailDesigns?: MailDesignsForRuntimes
  /** Whether the organisation takes tests out of real cases (`studio.gaps.qua`). Left out: none does. */
  takesCases?(orgId: string): boolean
  /** Whether the organisation has the company map (`cloud.company_map`), in whose list the databases of its Runtimes stand. Left out: none has. */
  takesSources?(orgId: string): boolean
  /** Orders the tests that somebody at a Runtime wants again (`studio.gaps.cnx`). Left out, or null: this organisation does not let one do so. */
  testsWanted?(orgId: string): ((tx: OrgTx, runtimeId: string, wanted: StudioLinkTestsWanted) => Promise<StudioLinkTestsTaken>) | null
  /** What becomes of the answers to each kind of order. Those of a kind that is left out are stored as they came. */
  keepers: OrderKeepers
  metrics?: { asked(result: 'news' | 'nothing'): void; refused(reason: string): void; answered(kind: string, result: string): void }
}

/** The orders that the settings of this Runtime take. */
const kindsFor = ({ takes }: StudioLinkAsk): StudioLinkOrderKind[] => (Object.keys(STUDIO_LINK_TAKEN_AS) as StudioLinkOrderKind[]).filter((kind) => takesOrder(takes, kind))

/**
 * Its shares are told with every answer, and only another one than it goes by is worth one. One that it does not name yet, because it has just heard of the
 * limit, is news when it became another one while the question was open.
 */
const isShareNew = ({ shares = [] }: StudioLinkNews, { limits = [] }: StudioLinkAsk, first: StudioLinkNews): boolean =>
  shares.some(({ id, number }) => number !== ((limits.find((limit) => limit.id === id) ?? first.shares?.find((share) => share.id === id))?.number ?? number))

/** A request that a Runtime signed. */
export interface SignedIn {
  orgId: string
  runtimeId: string
  publicKey: string
  /** What the request says is the SHA-256 of its body. */
  digest: string
  /** It is the test Runtime of ours, and works for other organisations too. */
  isOurs: boolean
}

export class StudioLinkService {
  private readonly signals: LinkSignals
  private readonly releases: ReleaseList
  /** The digest of an organisation's list and the mark that it had then: as long as nothing was released, nobody reads the list again. */
  private readonly lists = new Map<string, { mark: string; digest: string }>()
  /** The same for the rules of a Runtime, and when they were put together. */
  private readonly rules = new Map<string, { mark: string; digest: string; at: number }>()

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
        await codeOrgs(tx, await tx.named('studio.link.code_org')<{ orgId: string }>`select org_id as "orgId" from studio_runtimes where code_hash = ${hashOfCode(body.code)}`)
        const [found] = await tx.named('studio.link.by_code')<{ orgId: string; id: string; name: string; organization: string; again: boolean }>`
          select r.org_id as "orgId", r.id, r.name, o.name as organization, r.public_key is not null as again from studio_runtimes r join organizations o on o.id = r.org_id
          where r.code_hash = ${hashOfCode(body.code)} and r.code_expires_at > ${at} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and ${isMakerHere(tx, 'studio.runtime.manage')} for update of r`
        if (!found) return null
        this.requireOn(found.orgId)
        await tx.named('studio.link.pair')`
          update studio_runtimes set code_hash = null, code_expires_at = null, code_made_by = null, public_key = ${body.publicKey}, paired_at = ${at}, taken_back_at = null, version = ${body.version},
            link = null, last_seen_at = null, said = '{}', clock_behind_ms = 0, clock_wrong_at = null, keeps_back = null, console_address = null
          where org_id = ${found.orgId} and id = ${found.id}`
        await forgetNow(tx, found.orgId, found.id)
        await forgetSources(tx, found.orgId, found.id, [])
        await failLent(tx, found.id, at)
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
      (tx) => tx.named('studio.link.by_id')<{ orgId: string; publicKey: string | null; isOurs: boolean }>`
        select r.org_id as "orgId", r.public_key as "publicKey", r.is_ours as "isOurs" from studio_runtimes r join organizations o on o.id = r.org_id
        where r.id = ${signed.id} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`,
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
    return { orgId: runtime.orgId, runtimeId: signed.id, publicKey: runtime.publicKey, digest: signed.digest, isOurs: runtime.isOurs }
  }

  /** The body that came is another one than was signed. */
  wrongBody(): ApiError {
    return this.refuse('signature_invalid', 'The body is not the one that was signed.')
  }

  // ── a question ─────────────────────────────────────────────────────────────

  /** What the Runtime says of itself is kept, and it hears what is new, as soon as something is. */
  async ask(me: SignedIn, asked: StudioLinkAsk, signal: AbortSignal): Promise<StudioLinkNews> {
    const at = new Date(this.deps.now())
    // those that wait are its own like the others. Only their places are not counted, and the Runtime has done that in "free"
    const ask = asked.waiting?.length ? { ...asked, busy: [...asked.busy, ...asked.waiting] } : asked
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
        await this.deps.limits?.heard(tx, me.runtimeId, ask, at.getTime())
        await this.deps.hosted?.heard(tx, me.runtimeId, ask, at)
      },
      { name: 'studio.link.said' },
    )
    if (me.isOurs) await keepLent(this.deps.db, me, ask.busy, at)
    const until = performance.now() + (ask.wait ? L.waitMs : 0)
    let first: StudioLinkNews | null = null
    for (;;) {
      const woken = this.signals.next(me.runtimeId, Math.max(0, Math.min(LOOK_MS, until - performance.now())), signal)
      const news = await this.look(me, ask).catch((err: unknown) => {
        woken.cancel()
        throw err
      })
      first ??= news
      const isNew = news.orders.length + news.stopped.length + (news.said?.length ?? 0) > 0 || news.releases !== null || news.rules !== undefined || isShareNew(news, ask, first) || news.contentRules !== undefined || news.mailDesigns !== undefined
      if (isNew || signal.aborted || this.signals.isClosed || performance.now() >= until) {
        woken.cancel()
        this.deps.metrics?.asked(isNew ? 'news' : 'nothing')
        return news
      }
      await woken
    }
  }

  /** While a question is open, the key may be taken back, another Runtime paired, or the organisation deleted. Answers whether it is ours now. */
  private async requireKey(tx: OrgTx, me: SignedIn): Promise<boolean> {
    const [row] = await tx.named('studio.link.key')<{ isOurs: boolean }>`
      select r.is_ours as "isOurs" from studio_runtimes r join organizations o on o.id = r.org_id
      where r.org_id = ${tx.orgId} and r.id = ${me.runtimeId} and r.public_key = ${me.publicKey} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`
    if (!row) throw this.refuse('runtime_unknown', 'Studio does not know this Runtime any more. Its key was taken back, or it was removed. Pair it again.')
    return row.isOurs
  }

  private async look(me: SignedIn, asked: StudioLinkAsk): Promise<StudioLinkNews> {
    this.requireOn(me.orgId)
    // an order of an organisation that Studio is turned off for counts as stopped
    const lent = me.isOurs ? (await lentOrders(this.deps.db, me, asked.busy, asked.heard)).filter(({ orgId }) => this.deps.enabled(orgId)) : []
    const ask = { ...asked, busy: asked.busy.filter((id) => !lent.some((order) => order.id === id)) }
    const news = await this.lookAtHome(me, ask)
    if (!me.isOurs) return news
    const orders = [...news.orders, ...(await this.takeLent(me, asked, Math.min(asked.free, ORDERS_OF_NEWS) - news.orders.length))]
    return { ...news, orders, ...(news.said && { said: [...news.said, ...(await this.saidToLent(lent, asked))] }) }
  }

  /** What is new for a Runtime in its own organisation. */
  private lookAtHome(me: SignedIn, ask: StudioLinkAsk): Promise<StudioLinkNews> {
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        // an operator may say so while the question is open
        me.isOurs = await this.requireKey(tx, me)
        const stopped =
          ask.busy.length === 0
            ? []
            : await tx.named('studio.link.stopped')<{ id: string }>`
                select id::text from unnest(${textArray(ask.busy)}::uuid[]) as id
                where not exists (select 1 from studio_runtime_orders o where o.org_id = ${tx.orgId} and o.runtime_id = ${me.runtimeId} and o.id = id.id and o.state = 'taken')`
        // the first programs do not say what they have heard, and would be told the same again and again
        const [rules, shares, contentRules] = [await this.newRules(tx, me, ask), ask.takes.includes('rules') ? await this.deps.limits?.news(tx, me.runtimeId, ask, this.deps.now()) : undefined, await this.deps.contentRules?.news(tx, ask)]
        const mailDesigns = await this.deps.mailDesigns?.news(tx, ask)
        return { orders: await this.take(tx, me, ask), ...(ask.waiting && { waiting: L.waiting }), stopped: stopped.map(({ id }) => id), ...(ask.heard && { said: await saidTo(this.deps, tx, me.runtimeId, ask) }), releases: await this.newList(tx, me, ask), ...(rules && { rules }), ...(shares && { shares }), ...(contentRules !== undefined && { contentRules }), ...(mailDesigns && { mailDesigns }) }
      },
      { name: 'studio.link.look' },
    )
  }

  private async take(tx: OrgTx, me: SignedIn, ask: StudioLinkAsk): Promise<StudioLinkOrder[]> {
    const kinds = kindsFor(ask)
    if (ask.free === 0 || kinds.length === 0) return []
    const at = new Date(this.deps.now())
    const rows = await tx.named('studio.link.take')<{ id: string; order: Uint8Array }>`
      with next as materialized (
        select id from studio_runtime_orders
        where org_id = ${tx.orgId} and runtime_id = ${me.runtimeId} and kind = any(${textArray(kinds)}::text[]) and link <= ${ask.link} and tries < ${TRIES} and id <> all(${textArray(ask.busy)}::uuid[])
          and ((state = 'waiting' and expires_at > ${at}) or (state = 'taken' and taken_until < ${at}))
        order by created_at, id limit ${Math.min(ask.free, ORDERS_OF_NEWS)} for update skip locked)
      update studio_runtime_orders o set state = 'taken', tries = o.tries + 1, taken_until = ${new Date(at.getTime() + LEASE_MS)}, taken_at = coalesce(o.taken_at, ${at})
      where o.org_id = ${tx.orgId} and o.id in (select id from next) returning o.id, o.order_encrypted as "order"`
    // an update answers in any order, and the first that was asked for is the first to run
    rows.sort((a, b) => (a.id < b.id ? -1 : 1))
    const orders: StudioLinkOrder[] = []
    for (const row of rows) orders.push(await this.readable(tx, row))
    return orders
  }

  private async readable(tx: OrgTx, row: { id: string; order: Uint8Array }): Promise<StudioLinkOrder> {
    const text = new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: ORDER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.order))))
    const order = StudioLinkOrder.parse(JSON.parse(text))
    // a program that had it before has done a part of it, perhaps
    if (order.do === 'groups' || order.do === 'improve') return improvingGoesOn(this.deps, tx, order)
    return order.do === 'simulate' ? goingOn(this.deps, tx, order) : order
  }

  // ── what other organisations try in the test Runtime of ours ───────────────

  private async takeLent(me: SignedIn, ask: StudioLinkAsk, most: number): Promise<StudioLinkOrder[]> {
    const kinds = kindsFor(ask)
    if (most <= 0 || kinds.length === 0) return []
    const orders: StudioLinkOrder[] = []
    for (const row of await takeLent(this.deps.db, me, ask, kinds, most, new Date(this.deps.now()))) {
      if (!this.deps.enabled(row.orgId)) continue
      try {
        orders.push(await this.deps.db.withOrg(row.orgId, (tx) => this.readable(tx, row), { name: 'studio.ours.read' }))
      } catch (err) {
        // the trouble of one organisation keeps nobody else waiting. The order is given out again, and fails after the last time
        this.deps.logger.error('An order for the test Runtime cannot be read', { event: 'studio.ours.order_unreadable', org_id: row.orgId, order_id: row.id, err })
      }
    }
    return orders
  }

  /** As much as one answer has room for. The Runtime asks again at once, and hears the rest. */
  private async saidToLent(lent: readonly LentOrder[], ask: StudioLinkAsk): Promise<NonNullable<StudioLinkNews['said']>> {
    const said: NonNullable<StudioLinkNews['said']> = []
    for (const { id, orgId, runtimeId } of lent.filter(({ hasNews }) => hasNews)) {
      if (Buffer.byteLength(JSON.stringify(said)) > STUDIO_TRY_LIMITS.lookBytes) break
      said.push(...(await this.deps.db.withOrg(orgId, (tx) => saidTo(this.deps, tx, runtimeId, { ...ask, busy: [id] }), { name: 'studio.ours.said' })))
    }
    return said
  }

  /**
   * For what a Runtime asks or tells about one order: `work` runs in the transaction of the organisation that the order belongs to, with the
   * row that the order names. That is its own, or for the test Runtime of ours the one of whoever tries a draft there. `readsPackage`: it waits
   * for a place first (#1544).
   */
  private async withOrderOf<T>(me: SignedIn, orderId: string, name: string, work: (tx: OrgTx, runtimeId: string) => Promise<T>, { readsPackage = false } = {}): Promise<T> {
    const lent = me.isOurs ? await homeOf(this.deps.db, me, orderId) : null
    const transaction = () =>
      this.deps.db.withOrg(
        lent?.orgId ?? me.orgId,
        async (tx) => {
          if (!lent) await this.requireKey(tx, me)
          return work(tx, lent?.runtimeId ?? me.runtimeId)
        },
        { name },
      )
    return readsPackage ? this.deps.places.hold({ orgId: lent?.orgId ?? me.orgId, userId: null }, transaction) : transaction()
  }

  /** The list of releases, when the Runtime takes it and has another one. A Runtime without a list knows an empty one already. */
  private async newList(tx: OrgTx, { runtimeId }: SignedIn, ask: StudioLinkAsk): Promise<StudioLinkReleases | null> {
    if (!ask.takes.includes('releases')) return null
    const mark = await this.releases.mark(tx, runtimeId)
    const known = this.lists.get(runtimeId)
    if (known?.mark === mark && known.digest === ask.releases) return null
    const [releases, keys] = [await this.releases.list(tx, runtimeId), await this.releases.keys(tx)]
    const digest = digestOfList(releases, keys)
    if (this.lists.size >= MOST_LISTS) this.lists.clear()
    this.lists.set(runtimeId, { mark, digest })
    return digest === ask.releases || (ask.releases === null && releases.length === 0 && keys.length === 0) ? null : { digest, releases, keys }
  }

  /** What the units say, when the Runtime takes it and has something else. One that never heard of a rule hears nothing as long as there is none. */
  private async newRules(tx: OrgTx, { runtimeId }: SignedIn, ask: StudioLinkAsk): Promise<StudioLinkRules | null> {
    if (!this.deps.rules || !ask.takes.includes('rules')) return null
    const has = ask.rules ?? NO_RULES.digest
    const [mark, now, known] = [await this.deps.rules.mark(tx), this.deps.now(), this.rules.get(runtimeId)]
    if (mark === '' && has === NO_RULES.digest) return null
    if (known?.mark === mark && known.digest === has && now >= known.at && now - known.at < RULES_AGAIN_MS) return null
    const rules = await this.deps.rules.of(tx, runtimeId, now)
    if (this.rules.size >= MOST_LISTS) this.rules.clear()
    this.rules.set(runtimeId, { mark, digest: rules.digest, at: now })
    return rules.digest === has ? null : rules
  }

  // ── numbers ────────────────────────────────────────────────────────────────

  async numbers(me: SignedIn, { days }: StudioLinkNumbers): Promise<StudioLinkTold> {
    const now = this.deps.now()
    const kept = days.filter(isOfRuntime(now))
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

  async agents(me: SignedIn, { days, areas }: StudioLinkAgents): Promise<StudioLinkTold> {
    const now = this.deps.now()
    const kept = days.filter(isOfRuntime(now))
    const leftOut = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return (await storeAgentDays(tx, me.runtimeId, kept, new Date(now))) + (await storeAgents(tx, me.runtimeId, areas, new Date(now)))
      },
      { name: 'studio.link.agents' },
    )
    if (leftOut > 0) this.deps.logger.warn('A Runtime told of more agents than Studio keeps', { event: 'studio.link.agents_left_out', org_id: me.orgId, runtime_id: me.runtimeId, lines: leftOut })
    return leftOut > 0 ? { leftOut } : {}
  }

  /** What waits in each area, what is left of its budget, and what the Runtime keeps back (OBS-5). */
  async now(me: SignedIn, said: StudioLinkNow): Promise<StudioLinkNowTold> {
    const now = this.deps.now()
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        // whoever keeps back the cost does not take it out of a budget of a unit
        const costCounts = said.keepsBack.includes('cost') && ((await this.deps.rules?.of(tx, me.runtimeId, now))?.budgets.length ?? 0) > 0
        await storeNow(tx, me.runtimeId, said, costCounts, new Date(now))
        return costCounts ? { costCounts } : {}
      },
      { name: 'studio.link.now' },
    )
  }

  /** What the record of each area held on each day, and how its settings stood then (GRD-1). */
  async proofs(me: SignedIn, { days }: StudioLinkProofDays): Promise<StudioLinkTold> {
    const now = this.deps.now()
    const kept = days.filter(isOfRuntime(now, STUDIO_RUNTIME_LIMITS.proofDays))
    const leftOut = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return storeProofDays(tx, me.runtimeId, kept, new Date(now))
      },
      { name: 'studio.link.proofs' },
    )
    if (leftOut > 0) this.deps.logger.warn('A Runtime told of more areas for a day than Studio keeps', { event: 'studio.link.proofs_left_out', org_id: me.orgId, runtime_id: me.runtimeId, lines: leftOut })
    return leftOut > 0 ? { leftOut } : {}
  }

  /** The databases of the areas that let Studio know them (CMP-3). Where the company map is off nothing is kept, and the Runtime tells them again a little later. */
  async sources(me: SignedIn, said: StudioLinkSources): Promise<StudioLinkSourcesTold> {
    if (!this.deps.takesSources?.(me.orgId)) return {}
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return storeSources(this.deps, tx, me.runtimeId, said)
      },
      { name: 'studio.link.sources' },
    )
  }

  /** A page of the tables of one of them. */
  async sourceTables(me: SignedIn, page: StudioLinkSourceTables): Promise<StudioLinkSourceTablesTold> {
    if (!this.deps.takesSources?.(me.orgId)) return { goOn: false }
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return storeSourceTables({ now: this.deps.now, log: this.deps.logger }, tx, me.runtimeId, page)
      },
      { name: 'studio.link.source_tables' },
    )
  }

  /** The use of agents on whole days, of areas that let Studio know it (SEE-4). */
  async use(me: SignedIn, { days }: StudioLinkUse): Promise<StudioLinkTold> {
    const now = this.deps.now()
    const kept = days.filter(isOfRuntime(now))
    const leftOut = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return storeUseDays(tx, me.runtimeId, kept, new Date(now))
      },
      { name: 'studio.link.use' },
    )
    if (leftOut > 0) this.deps.logger.warn('A Runtime told of more lines of use for a day than Studio keeps', { event: 'studio.link.use_left_out', org_id: me.orgId, runtime_id: me.runtimeId, lines: leftOut })
    return leftOut > 0 ? { leftOut } : {}
  }

  /** A test out of a real case, as a proposal for the project of its package. */
  async cases(me: SignedIn, sent: StudioLinkCase): Promise<StudioLinkCaseTaken> {
    const { auditSink: audit, db, logger, now, places, takesCases } = this.deps
    if (!takesCases?.(me.orgId)) throw new ApiError('feature_disabled', 'Studio takes no tests out of real cases for now.', { details: { flag: 'studio.gaps.qua' } })
    const title = await places.hold({ orgId: me.orgId, userId: null }, () => titleOf(sent))
    const problem = await db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return keepCase({ audit, now }, tx, me.runtimeId, sent, title)
      },
      { name: 'studio.link.cases' },
    )
    logger.info('A Runtime sent a test out of a real case', { event: 'studio.link.case', org_id: me.orgId, runtime_id: me.runtimeId, result: problem ?? 'kept' })
    return { problem }
  }

  /** A part of a set of tests out of real runs (EVA-6). */
  async caseSets(me: SignedIn, sent: StudioLinkCaseSet): Promise<StudioLinkCaseTaken> {
    const { auditSink: audit, db, logger, now, places, takesCases } = this.deps
    if (!takesCases?.(me.orgId)) throw new ApiError('feature_disabled', 'Studio takes no tests out of real cases for now.', { details: { flag: 'studio.gaps.qua' } })
    const read = await places.hold({ orgId: me.orgId, userId: null }, () => readPart(sent))
    const problem = await db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return keepPart({ audit, now }, tx, me.runtimeId, sent, read)
      },
      { name: 'studio.link.case_sets' },
    )
    logger.info('A Runtime sent a part of a set of tests out of real runs', { event: 'studio.link.case_set', org_id: me.orgId, runtime_id: me.runtimeId, cases: sent.rows.length, is_last: sent.isLast, result: problem ?? 'kept' })
    return { problem }
  }

  /** The tests of a package, because the models of an area there are other ones now. */
  async tests(me: SignedIn, wanted: StudioLinkTestsWanted): Promise<StudioLinkTestsTaken> {
    const { db, logger, places, testsWanted } = this.deps
    const order = testsWanted?.(me.orgId)
    if (!order) throw new ApiError('feature_disabled', 'Studio starts no tests for a Runtime for now.', { details: { flag: 'studio.gaps.cnx' } })
    // the locked cases of the project are read in the transaction that writes the order
    const taken = await places.hold({ orgId: me.orgId, userId: null }, () =>
      db.withOrg(
        me.orgId,
        async (tx) => {
          await this.requireKey(tx, me)
          return order(tx, me.runtimeId, wanted)
        },
        { name: 'studio.link.tests' },
      ),
    )
    logger.info('A Runtime wants the tests of a package again', { event: 'studio.link.tests', org_id: me.orgId, runtime_id: me.runtimeId, result: taken.problem ?? 'ordered' })
    return taken
  }

  // ── orders and releases ────────────────────────────────────────────────────

  /** The draft that an order is about, as an archive without a signature. 404 when nobody waits for the order any more, and when it is about none. */
  async package(me: SignedIn, orderId: string): Promise<Uint8Array> {
    const draft = await this.withOrderOf(me, orderId, 'studio.link.package', async (tx, runtimeId) => {
      const [order] = await tx.named('studio.link.package')<{ projectId: string; version: number }>`
        select project_id as "projectId", project_version as version from studio_runtime_orders where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and id = ${orderId} and state = 'taken' and kind <> 'judge'`
      return order ? { files: await readFiles(tx, order.projectId, order.version), tried: await tryOfOrder(tx, orderId) } : null
    })
    if (!draft) throw new ApiError('not_found', 'Nobody waits for this order any more.')
    const { files, tried } = draft
    if (!tried) return packageReading().pack(files)
    // the tests of one agent with another model (BLD-2): nothing of it is saved, and the person has seen that the package can be read
    const changed = await this.deps.places.hold({ orgId: me.orgId, userId: null }, () => packageOfTry(files, tried))
    if (!changed) throw new ApiError('unavailable', 'This package could not be read. Try again in a moment.', { details: { reason: 'reading_unavailable' } })
    return packageReading().pack(changed)
  }

  /** A file with which somebody tries a draft in this Runtime. 404 when nobody waits for the try any more, when it does not name the file, and when that is deleted. */
  async file(me: SignedIn, orderId: string, fileId: string): Promise<ReadableStream<Uint8Array>> {
    const orgId = await this.withOrderOf(me, orderId, 'studio.link.file', async (tx, runtimeId) => {
      const [order] = await tx.named('studio.link.file')<{ id: string }>`select id from studio_runtime_orders where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and id = ${orderId} and kind = 'try' and state = 'taken'`
      return order && (await isFileOfTry(this.deps, tx, orderId, fileId)) && (await isKept(tx, fileId)) ? tx.orgId : null
    })
    if (!orgId) throw new ApiError('not_found', 'This order has no such file, or nobody waits for it any more.')
    return this.deps.objects().read(orgId, fileId)
  }

  /** The file of a release that stands in the list of the organisation. */
  async release(me: SignedIn, digest: string): Promise<Uint8Array> {
    const file = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return this.releases.file(tx, me.runtimeId, digest)
      },
      { name: 'studio.link.release' },
    )
    if (!file) throw new ApiError('not_found', 'There is no such release.')
    return file
  }

  /** A signed design for emails. Every Runtime of the organisation may take it. */
  async mailDesign(me: SignedIn, digest: string): Promise<Uint8Array> {
    const file = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return (await this.deps.mailDesigns?.file(tx, digest)) ?? null
      },
      { name: 'studio.link.mail_design' },
    )
    if (!file) throw new ApiError('not_found', 'There is no such design.')
    return file
  }

  /** A signed version of the organisation's content rules. Every Runtime of the organisation may take it. */
  async contentRules(me: SignedIn, digest: string): Promise<Uint8Array> {
    const file = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await this.requireKey(tx, me)
        return (await this.deps.contentRules?.file(tx, digest)) ?? null
      },
      { name: 'studio.link.content_rules' },
    )
    if (!file) throw new ApiError('not_found', 'There is no such version of the rules.')
    return file
  }

  /** How far a try or a round is. Of an order that nobody waits for any more, nothing is kept, and the Runtime hears of it with its next question. */
  async progress(me: SignedIn, orderId: string, progress: OrderProgress): Promise<void> {
    await this.withOrderOf(me, orderId, 'studio.link.progress', async (tx, runtimeId) => {
      if ('talks' in progress) return storeRoundProgress(this.deps, tx, runtimeId, orderId, progress)
      if ('groups' in progress) return storeGroupsProgress(tx, runtimeId, orderId, progress)
      if ('improve' in progress) return storeImproveProgress(this.deps, tx, runtimeId, orderId, progress)
      return storeProgress(this.deps, tx, runtimeId, orderId, progress, new Date(this.deps.now()))
    })
  }

  /** What came of an order. A second answer changes nothing, and neither does one for an order that was stopped. */
  async answer(me: SignedIn, orderId: string, said: StudioLinkAnswer): Promise<void> {
    const { now, encryptForOrg, keepers } = this.deps
    const done = await this.withOrderOf(me, orderId, 'studio.link.answer', async (tx, runtimeId) => {
      const [order] = await tx.named('studio.link.answered')<{ id: string; kind: StudioLinkOrderKind; state: string; projectId: string; version: number; createdBy: string | null; tokenId: string | null }>`
        select id, kind, state, project_id as "projectId", project_version as version, created_by as "createdBy", token_id as "tokenId" from studio_runtime_orders
        where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and id = ${orderId} for update`
      if (!order) throw new ApiError('not_found', 'There is no such order.')
      if (order.state !== 'taken') return null
      const answer = await fromOlder(tx, order, said)
      const kept = (await keepers[order.kind]?.(tx, order, answer)) ?? answer
      const failed = 'failed' in kept ? kept.failed : null
      const encrypted = packEncrypted(await encryptForOrg(tx, { label: ANSWER_LABEL, id: orderId }, JSON.stringify(kept)))
      await tx.named('studio.link.answer')`
        update studio_runtime_orders set state = ${failed ? 'failed' : 'done'}, failed = ${failed}, answer_encrypted = ${encrypted}, taken_until = null, ended_at = ${new Date(now())} where org_id = ${tx.orgId} and id = ${orderId}`
      if (order.kind === 'try') await endTry(tx, orderId, answer)
      await tellWaiting(tx, [orderId])
      return { kind: order.kind, failed }
    }, { readsPackage: true })
    if (done) this.deps.metrics?.answered(done.kind, done.failed ?? 'done')
  }
}
