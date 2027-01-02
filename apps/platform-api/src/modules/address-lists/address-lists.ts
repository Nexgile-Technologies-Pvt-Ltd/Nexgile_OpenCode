/**
 * CTL-4 (#2384): the lists of addresses from which organisations are reached (docs/cloud/allowed-addresses.md), asked with each request.
 *
 * `authorize()` asks `refuses` for everybody whom it would let into an organisation (authz/authorize.ts), so a route of an organisation has nothing
 * to say about it, and nobody outside of the organisation learns that there is a list. What is not a route of one organisation asks `outside`, or
 * `require`, itself: the pages of a person that show something of several ones, and the doors of previews and hosted applications. What stays open
 * looks again with each `onLook`: sockets and streams.
 *
 * Each copy of the platform has all lists that are not off in memory, reads them again every 10 seconds, and at once when one changed or its listener was away. While the
 * database does not answer, the last ones count; when they are older than a minute, `refuses` reads the list of its organisation with the question.
 * Who was refused, or would have been, is counted in memory and written every 10 seconds.
 *
 * CTL-9: an organisation whose own key does not open its data any more (modules/customer-keys/lock.ts) keeps everybody out at the same places, whatever
 * their address and whether it has a list.
 *
 * Exempt, because they are nobody of an organisation at an address: our own runners and the machines of a company, which prove themselves with
 * their own keys; calls that carry a signature, of Git hosts, chat programs and payment; what the platform does by itself for a person, with
 * principals that it makes (a notification, a job, an agent's turn); and operators.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AddressSet, type AddressListMode, type CallerGroup, CALLER_GROUPS, type OwnKeyRefusedDetails, type Range, readRange, writeAddress } from '@nexgile/platform-client'
import { isOwnerRow } from '../../authz/own-roles.ts'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'
import { isOwnClient } from '../oauth/own-clients.ts'
import { uuidArray } from '../storage/lifecycle.ts'
import { type CameFrom, whereFrom } from './came-from.ts'

export const ADDRESS_LISTS_FLAG = 'cloud.ip_list'
export const ADDRESS_LISTS_CHANNEL = 'address_lists'
export const REFRESH_MS = 10_000
/** Older than this, and the list is read with the question. */
export const TOO_OLD_MS = 60_000
/** The same caller at the same address is one row of the audit log for so long. */
const REPEAT_MS = 3_600_000
/** A signed link to a file works for everybody who has it: while a list is on, only for as long as it takes to follow it. */
export const LINK_SECONDS = 60
/** Callers that are counted in memory between two writes; what is more is left out of the page, never let in. */
const COUNTED_MAX = 20_000
const WRITTEN_AT_ONCE = 1_000

interface Loaded {
  organisation: string
  version: number
  mode: Exclude<AddressListMode, 'off'>
  ask: string
  /** Null: from anywhere. */
  sets: Record<CallerGroup, AddressSet | null>
}

export interface AddressRefusalOf {
  organisation: string
  address: string | null
  ask: string
}

interface Counted {
  orgId: string
  refused: boolean
  caller: CallerGroup
  who: string
  userId: string | null
  token: string | null
  address: string | null
  userAgent: string | null
  times: number
  first: Date
  last: Date
}

interface Row {
  org_id: string
  organisation: string
  mode: AddressListMode
  version: number
  ask: string
  anywhere: CallerGroup[]
  ranges: Array<{ range: string; groups: CallerGroup[] }>
}

/** Whom a list holds: a person with a session of their own, their tokens and apps, and the tokens of the organisation. Null: nobody at an address. */
export function groupOf(principal: Principal): CallerGroup | null {
  if (whereFrom(principal)?.isPlatform) return null
  switch (principal.kind) {
    // a principal that a service made for itself says nothing about a sign-in (`ssoSubject`)
    case 'user': return principal.identityProviderId === undefined ? null : 'people'
    // one that is only being thought of, before it is made, has no id
    case 'api_token': return principal.tokenId === '' ? null : principal.tokenKind === 'service' ? 'service_tokens' : 'tokens'
    // the tokens that the platform makes for a turn, a job or a workspace
    case 'oauth': return isOwnClient(principal.clientId) ? null : 'tokens'
    default: return null
  }
}

const whoOf = (principal: Principal): Pick<Counted, 'who' | 'userId' | 'token'> | null =>
  principal.kind === 'user' ? { who: principal.userId, userId: principal.userId, token: null }
  : principal.kind === 'api_token' ? { who: principal.tokenId, userId: principal.userId, token: null }
  : principal.kind === 'oauth' ? { who: principal.grantId, userId: principal.userId, token: principal.clientName.slice(0, 200) || null }
  : null

const byRegistry = new WeakMap<MetricsRegistry, Counter>()

/** One counter for a registry, however often the services are made with it (as the other metrics). */
export function createAddressListMetrics(registry: MetricsRegistry): Counter {
  const before = byRegistry.get(registry)
  if (before) return before
  const refusals = registry.counter('address_list_refusals_total', 'Requests from an address that an organisation did not list, by the mode of its list (on: refused, watch: let in and written down).', ['mode'])
  for (const mode of ['on', 'watch']) refusals.inc({ mode }, 0)
  byRegistry.set(registry, refusals)
  return refusals
}

export interface AddressListsOptions {
  db: Db | null
  now(): number
  logger: Logger
  isOn(orgId: string): boolean
  /** Whether the switches were read since the service started. Until then a list counts, whatever the switch is: a service that starts while the database is away lets nobody in who is kept out. */
  isSure?(): boolean
  /** `address_list_refusals_total{mode}`. */
  refusals?: Counter
}

export class AddressLists {
  private lists = new Map<string, Loaded>()
  /** CTL-9: the organisations whose own key does not open their data. */
  private shut: ReadonlyMap<string, OwnKeyRefusedDetails> = new Map()
  /** Owners who came in with a way back: until when, by organisation and session. */
  private ways = new Map<string, number>()
  private counted = new Map<string, Counted>()
  /** When each refusal went into the audit log. */
  private readonly told = new Map<string, number>()
  private loadedAt: number | null = null
  private failing = false
  private refreshing: Promise<void> | null = null
  private writing: Promise<void> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private unlisten: { unlisten(): Promise<void> } | null = null
  private readonly lookers = new Set<() => void>()

  constructor(private readonly o: AddressListsOptions) {}

  /**
   * Whether the list of the transaction's organisation refuses this caller, whom the organisation knows. `isOwner`: they may have come in with a way
   * back. In `tx`, in which their rights are read. `isRepeat` is asked by whoever writes the refusal into the audit log, and by nobody else: asked once, it
   * is taken for written.
   */
  async refuses(tx: OrgTx, principal: Principal, isOwner: boolean): Promise<(AddressRefusalOf & { isRepeat: () => boolean }) | null> {
    const group = groupOf(principal)
    if (!group || !this.isOn(tx.orgId)) return null
    const list = await this.listFor(tx)
    const from = whereFrom(principal)
    if (!list || this.holds(list, group, from)) return null
    if (list.mode === 'on' && isOwner && (await this.cameBack(tx, principal))) return null
    this.count(tx.orgId, list.mode === 'on', group, principal, from)
    return list.mode === 'on' ? { ...refusalOf(list, from), isRepeat: () => this.isRepeat(tx.orgId, principal, from) } : null
  }

  /**
   * The same from memory, for what is not a route of the organisation, and for what is open already. Nothing is counted: whoever is refused here is
   * refused at the organisation too. Before the lists were read for the first time, everybody is outside.
   */
  outside(principal: Principal, orgId: string): boolean {
    if (this.shut.has(orgId)) return true
    const group = groupOf(principal)
    return group !== null && this.isOn(orgId) && this.keepsOut(orgId, group, whereFrom(principal)) && !(principal.kind === 'user' && this.isLetIn(orgId, principal.sessionId))
  }

  /** The same for somebody without an account, such as the guest of a preview: a person in a browser. */
  strangerOutside(from: CameFrom, orgId: string): boolean {
    return this.shut.has(orgId) || (this.isOn(orgId) && this.keepsOut(orgId, 'people', from))
  }

  /** The organisations that refuse this caller from where they are, for a page of a person that shows something of several ones. */
  outsideOf(principal: Principal): string[] {
    // nobody knows which ones: such a page has to wait for the first look at the lists, which `start` waits for
    if (this.loadedAt === null && this.timer !== null && groupOf(principal) !== null) throw new ApiError('unavailable')
    return [...new Set([...this.lists.keys(), ...this.shut.keys()])].filter((orgId) => this.outside(principal, orgId))
  }

  /** Whether an organisation refuses people from somewhere: what is sent to them elsewhere, such as to a phone, then says nothing of it. */
  holdsPeople(orgId: string): boolean {
    return this.shut.has(orgId) || this.isOn(orgId) && (this.loadedAt === null || (this.lists.get(orgId)?.mode === 'on' && this.lists.get(orgId)!.sets.people !== null))
  }

  /** How long a link to a file may work, from wherever it is opened; null: as long as its kind says. */
  mostLinkSeconds(orgId: string): number | null {
    return this.isOn(orgId) && (this.loadedAt === null || this.lists.get(orgId)?.mode === 'on') ? LINK_SECONDS : null
  }

  /** Refuses as the organisation's own routes do. */
  require(principal: Principal, orgId: string): void {
    if (this.outside(principal, orgId)) throw this.refusal(orgId, whereFrom(principal))
  }

  /** CTL-9: what reads something of the organisation for whoever has the address of it. */
  requireKey(orgId: string): void {
    const shut = this.shut.get(orgId)
    if (shut) throw new ApiError('own_key_refused', undefined, { details: { ...shut } })
  }

  /** The same for somebody without an account, who showed that they were let in, such as with a password. */
  requireStranger(from: CameFrom, orgId: string): void {
    if (this.strangerOutside(from, orgId)) throw this.refusal(orgId, from)
  }

  private isOn(orgId: string): boolean {
    return this.o.isOn(orgId) || (this.timer !== null && this.o.isSure?.() === false)
  }

  private refusal(orgId: string, from: CameFrom | undefined): ApiError {
    this.requireKey(orgId)
    const list = this.lists.get(orgId)
    // before the first look at the lists nobody knows whether there is one
    return list ? new ApiError('address_refused', undefined, { details: { ...refusalOf(list, from), wayBack: false } }) : new ApiError('unavailable')
  }

  /** Called after each reading of the lists, so at least every 10 seconds and at once after a change; answers how to stop it. */
  onLook(tell: () => void): () => void {
    this.lookers.add(tell)
    return () => void this.lookers.delete(tell)
  }

  private keepsOut(orgId: string, group: CallerGroup, from: CameFrom | undefined): boolean {
    if (this.loadedAt === null) return true
    const list = this.lists.get(orgId)
    return list?.mode === 'on' && !this.holds(list, group, from)
  }

  private holds(list: Loaded, group: CallerGroup, from: CameFrom | undefined): boolean {
    const set = list.sets[group]
    return set === null || (!!from?.address && set.has(from.address))
  }

  private isLetIn(orgId: string, sessionId: string): boolean {
    return (this.ways.get(`${orgId}:${sessionId}`) ?? 0) > this.o.now()
  }

  /** Asked of the database where memory does not know: a way back that was used a moment ago, at another copy of the platform. */
  private async cameBack(tx: OrgTx, principal: Principal): Promise<boolean> {
    if (principal.kind !== 'user') return false
    if (this.isLetIn(tx.orgId, principal.sessionId)) return true
    const ways = await tx.named('address_lists.let_in')`
      select 1 from org_address_ways_back where org_id = ${tx.orgId} and session_id = ${principal.sessionId} and let_in_until > ${new Date(this.o.now())} limit 1`
    return ways.length > 0
  }

  private async listFor(tx: OrgTx): Promise<Loaded | undefined> {
    if (this.loadedAt !== null && this.o.now() - this.loadedAt <= TOO_OLD_MS) return this.lists.get(tx.orgId)
    const [row] = await tx.named('address_lists.one')<Row>`${selectLists(tx)} where l.org_id = ${tx.orgId} and l.mode <> 'off'`
    return row && loadedOf(row)
  }

  /** Whether the audit log has this refusal already: a page that is left open asks every few seconds, and one row an hour says it. */
  private isRepeat(orgId: string, principal: Principal, from: CameFrom | undefined): boolean {
    const key = JSON.stringify([orgId, whoOf(principal)?.who, from?.address ? writeAddress(from.address) : null])
    const now = this.o.now()
    if (now - (this.told.get(key) ?? -Infinity) < REPEAT_MS) return true
    if (this.told.size >= COUNTED_MAX) this.told.clear()
    this.told.set(key, now)
    return false
  }

  private count(orgId: string, refused: boolean, caller: CallerGroup, principal: Principal, from: CameFrom | undefined): void {
    const who = whoOf(principal)
    if (!who || from?.written.has(orgId)) return
    from?.written.add(orgId)
    this.o.refusals?.inc({ mode: refused ? 'on' : 'watch' })
    if (!from?.address) this.o.logger.warn('A caller has no address that a proxy in front wrote', { event: 'address_list_no_address', org_id: orgId, refused, principal: principal.kind })
    const address = from?.address ? writeAddress(from.address) : null
    const key = JSON.stringify([orgId, refused, who.who, address, from?.userAgent ?? null])
    const now = new Date(this.o.now())
    const before = this.counted.get(key)
    if (before) {
      before.times += 1
      before.last = now
    } else if (this.counted.size < COUNTED_MAX) {
      this.counted.set(key, { orgId, refused, caller, ...who, address, userAgent: from?.userAgent ?? null, times: 1, first: now, last: now })
    }
  }

  /** Writes what was counted. */
  write(): Promise<void> {
    const before = this.writing ?? Promise.resolve()
    const run = before.then(() => this.writeNow()).finally(() => { if (this.writing === run) this.writing = null })
    this.writing = run
    return run
  }

  private async writeNow(): Promise<void> {
    const { db } = this.o
    if (!db || this.counted.size === 0) return
    const taken = this.counted
    this.counted = new Map()
    const byOrg = Map.groupBy(taken.entries(), ([, one]) => one.orgId)
    for (const [orgId, all] of byOrg) {
      try {
        await db.withOrg(orgId, async (tx) => {
          // all of them in one question: an organisation that refuses a whole network has thousands at a time
          for (let i = 0; i < all.length; i += WRITTEN_AT_ONCE) {
            const rows = all.slice(i, i + WRITTEN_AT_ONCE).map(([, { orgId: _orgId, ...one }]) => ({ id: Bun.randomUUIDv7(), ...one }))
            await tx.named('address_lists.count')`
              insert into org_address_refusals (org_id, id, refused, caller, who, user_id, app, address, user_agent, times, first_at, last_at)
              select ${orgId}, min(one.id::text)::uuid, one.refused, min(one.caller), one.who, min(u.id::text)::uuid, min(one.token), one.address, one."userAgent", least(sum(one.times), 2000000000)::int, min(one.first), max(one.last)
              from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as one (id uuid, refused boolean, caller text, who uuid, "userId" uuid, token text, address inet, "userAgent" text, times int, first timestamptz, last timestamptz)
                left join users u on u.id = one."userId"
              where exists (select 1 from organizations where id = ${orgId})
              group by one.refused, one.who, one.address, one."userAgent"
              on conflict (org_id, refused, who, address, user_agent) do update set times = least(org_address_refusals.times::bigint + excluded.times, 2000000000), last_at = greatest(org_address_refusals.last_at, excluded.last_at)`
          }
        }, { name: 'address_lists.count' })
      } catch (err) {
        this.o.logger.warn('Who was refused by a list of addresses could not be written down', { event: 'address_list_count_failed', org_id: orgId, err })
        // tried again with the next ones, beside what came meanwhile
        for (const [key, one] of all) {
          const now = this.counted.get(key)
          if (now) [now.times, now.first] = [now.times + one.times, one.first]
          else if (this.counted.size < COUNTED_MAX) this.counted.set(key, one)
        }
      }
    }
  }

  /** Reads the lists again; what was just announced or written is in what it reads. */
  async reread(): Promise<void> {
    await this.refreshing
    await this.refresh()
  }

  refresh(): Promise<void> {
    this.refreshing ??= this.read().finally(() => { this.refreshing = null })
    return this.refreshing
  }

  private async read(): Promise<void> {
    const { db, logger } = this.o
    if (!db) return
    const began = this.o.now()
    try {
      await db.system('address_lists', async (tx) => {
        const heads = await tx.named('address_lists.heads')<{ org_id: string; version: number; organisation: string }>`
          select l.org_id, l.version, o.name as organisation from org_address_lists l join organizations o on o.id = l.org_id where l.mode <> 'off'`
        const shut = await tx.named('address_lists.shut')<{ org_id: string; organisation: string; reason: 'refused' | 'no_answer'; since: Date }>`
          select o.id as org_id, o.name as organisation, coalesce(k.trouble, 'refused') as reason, coalesce(k.trouble_since, o.key_locked_at) as since
          from organizations o left join org_customer_keys k on k.org_id = o.id where o.key_locked_at is not null`
        const ways = await tx.named('address_lists.ways')<{ org_id: string; session_id: string; until: Date }>`
          select w.org_id, w.session_id, w.let_in_until as until from org_address_ways_back w join memberships m on m.org_id = w.org_id and m.user_id = w.user_id
          where w.let_in_until > ${new Date(began)} and ${isOwnerRow(tx)}`
        const news = heads.filter((head) => this.lists.get(head.org_id)?.version !== head.version).map((head) => head.org_id)
        const rows = news.length === 0 ? [] : await tx.named('address_lists.load')<Row>`${selectLists(tx)} where l.mode <> 'off' and l.org_id = any(${uuidArray(news)}::uuid[])`
        const next = new Map(heads.flatMap(({ org_id, organisation }) => { const known = this.lists.get(org_id); return known ? [[org_id, { ...known, organisation }] as const] : [] }))
        for (const row of rows) next.set(row.org_id, loadedOf(row))
        this.lists = next
        this.shut = new Map(shut.map(({ org_id, organisation, reason, since }) => [org_id, { organisation, reason, since: new Date(since).toISOString(), maySee: false }]))
        this.ways = new Map(ways.map((way) => [`${way.org_id}:${way.session_id}`, new Date(way.until).getTime()]))
      }, { name: 'address_lists.read' })
      this.loadedAt = began
      if (this.failing) logger.info('The lists of addresses are read again', { event: 'address_lists_read_again' })
      this.failing = false
    } catch (err) {
      if (!this.failing) logger.warn('The lists of addresses could not be read; the last ones count', { event: 'address_lists_read_failed', err })
      this.failing = true
    }
    for (const tell of [...this.lookers]) tell()
  }

  async start(): Promise<void> {
    await this.refresh()
    this.timer ??= setInterval(() => { void this.refresh(); void this.write() }, REFRESH_MS)
    this.timer.unref?.()
    try {
      // what was changed while the connection of the listener was gone nobody told us: it is read as soon as it is back
      this.unlisten ??= (await this.o.db?.listen(ADDRESS_LISTS_CHANNEL, () => void this.reread(), { onListen: () => void this.reread() })) ?? null
    } catch (err) {
      this.o.logger.warn('Changes of the lists of addresses cannot be listened for; they count from the next read on', { event: 'address_lists_listen_failed', err })
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const unlisten = this.unlisten
    this.unlisten = null
    await unlisten?.unlisten().catch(() => undefined)
    await this.refreshing
    await this.write()
  }
}

const selectLists = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  select l.org_id, o.name as organisation, l.mode, l.version, l.ask, l.anywhere,
    coalesce((select jsonb_agg(jsonb_build_object('range', r.range::text, 'groups', r.groups)) from org_address_ranges r where r.org_id = l.org_id), '[]') as ranges
  from org_address_lists l join organizations o on o.id = l.org_id`

const refusalOf = (list: Loaded, from: CameFrom | undefined): AddressRefusalOf => ({ organisation: list.organisation, address: from?.address ? writeAddress(from.address) : null, ask: list.ask })

function loadedOf(row: Row): Loaded {
  const ranges = row.ranges.map(({ range, groups }) => ({ range: readRange(range) as Range, groups }))
  const setOf = (group: CallerGroup) => (row.anywhere.includes(group) ? null : new AddressSet(ranges.filter((one) => one.groups.includes(group)).map((one) => one.range)))
  return { organisation: row.organisation, version: row.version, mode: row.mode as Loaded['mode'], ask: row.ask, sets: Object.fromEntries(CALLER_GROUPS.map((group) => [group, setOf(group)])) as Loaded['sets'] }
}

