/**
 * CTL-7 (#2387): sources that each person signs in to with their own account (docs/cloud/personal-sign-ins.md,
 * docs/security/person-source-sign-ins.md).
 *
 * - An Owner or Admin chooses for a source of a workspace, by its address, for the whole organisation (`choose`, `update`).
 * - Each person signs in once (`beginFor`; sign-ins.ts), for every workspace of the organisation, and ends it (`endMine`).
 * - A runner hears what holds for its sources (`forRunner`), asks whether the person of a turn is signed in (`statesFor`), and has the
 *   platform make each call (call.ts). It never gets a sign-in.
 *
 * What is ended is deleted here first, and then given back at the source as far as that takes it: nobody waits for its answer.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  type BeginSourceSignInResult,
  type ChoosePersonSourceBody,
  type MySource,
  type MySourceList,
  PERSON_SOURCES_LIMITS,
  type PersonAtSource,
  type PersonSignIn,
  type PersonSource,
  type PersonSourceClient,
  type PersonSourceList,
  type SourceCallbackQuery,
  sourceAddress,
  type UpdatePersonSourceBody,
  type WorkspacePersonSource,
} from '@nexgile/platform-client'
import type { PersonSourceFor, ReportedSource, RunnerPersonSources, RunnerPersonSourceStates } from '@nexgile/platform-client/internal'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { FlagService } from '../../flags/flags.ts'
import { ApiError } from '../../http/errors.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { ClientRefused, type OAuthRules, registerThere, requireKnown, type SystemClient } from '../../knowledge/systems/oauth.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import { placeFor } from '../runners/access.ts'
import type { CallRules } from './development.ts'
import { slackRules } from './slack.ts'
import { begin, finish, handBack, keepKey, openSecret, type SignInEnd } from './sign-ins.ts'
import * as store from './store.ts'
import type { SourceRow } from './store.ts'
import { expectedWay, type KeptWay, partsOf, type Secret, type Service, settleWay, shownWay } from './ways.ts'
import { whoseSignIn } from './who.ts'

export const PERSON_SOURCES_FLAG = 'cloud.personal_sign_ins' as const
/** The label of `person_sources.client_encrypted`, whose id is the row's. */
export const PERSON_SOURCE_CLIENT_LABEL = 'person-source-client'
/** Where a person signs in, in the web app. */
export const SIGN_INS_PAGE = '/account/connected-apps'
/** The questions to a service before a choice is kept. */
const SETTLE_MS = 25_000

export interface PersonSourcesDeps {
  db: Db
  auditSink: AuditSink
  flags: Pick<FlagService, 'isEnabled'>
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  /** The address that people have us at. */
  publicUrl: string
  callbackPath: string
  /** Nexgile's own clients at Google, Microsoft and Slack; null: none is configured. */
  builtIn(service: Service): SystemClient | null
  /** How addresses are called: another way than the internet is for a development machine and for tests only. */
  rules: CallRules
  logger: Logger
  now(): number
}

export interface Meta {
  requestId: string | null
  ip: string | null
  userAgent: string | null
}
/** A person who did something themselves. */
export interface Who {
  orgId: string
  userId: string
  meta: Meta | null
}
export type Actor = { type: 'user' | 'system' | 'api_token'; id: string | null }

type Verb = 'person_source.mode_changed' | 'person_source.signed_in' | 'person_source.signed_out' | 'person_source.ended'
type GoneReason = AuditDetailsOf<'person_source.signed_out'>['reason']

/** What was had at a source and is not kept here any more. */
export interface Taken {
  orgId: string
  source: SourceRow
  secrets: Secret[]
}

const invalid = (path: string, message: string, reason: string) => new ApiError('validation_failed', undefined, { details: [{ path, message, reason }] })
const changedMeanwhile = (source: PersonSource | null) =>
  new ApiError('conflict', 'Somebody else chose for this source meanwhile. Look at it again.', { details: { reason: 'changed_meanwhile', source } })
const cursorOf = (parts: readonly string[]): string => Buffer.from(JSON.stringify(parts)).toString('base64url')
function partsOfCursor(cursor: string | undefined, count: number): string[] | null {
  if (!cursor) return null
  try {
    const parts: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(parts) && parts.length === count && parts.every((p) => typeof p === 'string') && UUID.test(parts.at(-1) as string)) return parts as string[]
  } catch {
    // said below
  }
  throw invalid('cursor', 'is not a cursor of this list', 'cursor')
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export class PersonSources {
  readonly callbackUrl: string

  constructor(readonly deps: PersonSourcesDeps) {
    this.callbackUrl = `${deps.publicUrl}${deps.callbackPath}`
  }

  enabled(orgId: string): boolean {
    return this.deps.flags.isEnabled(PERSON_SOURCES_FLAG, { orgId })
  }
  requireOn(orgId: string): void {
    if (!this.enabled(orgId)) throw new ApiError('feature_disabled', 'Signing in to sources with your own account is turned off for now.', { details: { flag: PERSON_SOURCES_FLAG } })
  }

  oauthRules(way?: KeptWay): OAuthRules {
    const { rules, isDevelopment, pageOf } = this.deps.rules
    return { rules: way?.by === 'page' && way.service === 'slack' ? slackRules(rules) : rules, isDevelopment, pageOf }
  }

  async record<V extends Verb>(tx: OrgTx, who: { orgId: string; userId: string | null; meta: Meta | null; actor?: Actor }, action: V, sourceId: string, details: AuditDetailsOf<V>, sink = this.deps.auditSink): Promise<void> {
    await sink.record(
      {
        action,
        orgId: who.orgId,
        actor: who.actor ?? (who.userId ? { type: 'user', id: who.userId } : { type: 'system', id: null }),
        target: { type: 'person_source', id: sourceId },
        outcome: 'success',
        details: details as never,
        requestId: who.meta?.requestId ?? null,
        ip: who.meta?.ip ?? null,
        userAgent: who.meta?.userAgent ?? null,
      },
      tx,
    )
  }

  // ── how Nexgile is known at a service ──────────────────────────────────────

  async sealClient(tx: OrgTx, id: string, client: SystemClient): Promise<Uint8Array> {
    return packEncrypted(await this.deps.encryptForOrg(tx, { label: PERSON_SOURCE_CLIENT_LABEL, id }, JSON.stringify(client)))
  }
  async openClient(tx: OrgTx, { id, client }: Pick<SourceRow, 'id' | 'client'>): Promise<SystemClient | null> {
    if (!client) return null
    return JSON.parse(new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: PERSON_SOURCE_CLIENT_LABEL, id }, unpackEncrypted(new Uint8Array(client))))) as SystemClient
  }
  /** Null: the service does not know Nexgile yet. */
  async clientOf(orgId: string, source: SourceRow): Promise<SystemClient | null> {
    if (source.client) return this.deps.db.withOrg(orgId, (tx) => this.openClient(tx, source), { name: 'person_sources.client' })
    return source.way.by === 'page' && source.way.service ? this.deps.builtIn(source.way.service) : null
  }

  // ── for administrators ─────────────────────────────────────────────────────

  async list(tx: OrgTx, { q, limit, cursor }: { q?: string | undefined; limit: number; cursor?: string | undefined }): Promise<PersonSourceList> {
    const after = partsOfCursor(cursor, 2)
    const { rows, total } = await store.listSources(tx, { q, limit: limit + 1, after: after && [after[0]!, after[1]!] })
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    return { items: items.map(sourceJson), nextCursor: rows.length > limit && last ? cursorOf([last.sort, last.id]) : null, total }
  }

  async people(tx: OrgTx, sourceId: string, { q, limit, cursor }: { q?: string | undefined; limit: number; cursor?: string | undefined }): Promise<{ items: PersonAtSource[]; nextCursor: string | null; total: number }> {
    if (!(await store.findSource(tx, sourceId))) throw new ApiError('not_found')
    const after = partsOfCursor(cursor, 2)
    const { rows, total } = await store.peopleAt(tx, sourceId, { q, limit: limit + 1, after: after && [after[0]!, after[1]!] })
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    return {
      items: items.map((p) => ({ person: { id: p.userId, name: p.name, email: p.email }, signIn: signInJson(p) })),
      nextCursor: rows.length > limit && last ? cursorOf([last.sort, last.userId]) : null,
      total,
    }
  }

  /** The source of one workspace; null when people cannot sign in to it themselves. */
  async ofWorkspace(tx: OrgTx, userId: string, workspaceId: string, slug: string): Promise<WorkspacePersonSource | null> {
    const place = await store.placeOf(tx, workspaceId, slug)
    if (!place) return null
    const current = await store.sourceAt(tx, place.kind, place.address)
    const member = await standingIn(tx, userId)
    const canChoose = member !== null && memberAllows(member, 'org.update')
    if (!current) return { slug, mode: 'all', signIn: place.way.shown, canChoose, mine: null, source: null }
    const [mine] = await store.mySources(tx, userId, { id: current.id })
    const listed = canChoose ? await store.listedSource(tx, current.id) : null
    return { slug, mode: current.mode, signIn: shownWay(current.way), canChoose, mine: mine ? mineJson(mine) : null, source: listed && sourceJson(listed) }
  }

  /** The first choice for a source, or another one, from the page of the source in a workspace. */
  async choose(who: Who, workspaceId: string, slug: string, body: ChoosePersonSourceBody): Promise<WorkspacePersonSource> {
    const { place, current } = await this.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        const isThere = (await placeFor(tx, workspaceId, who.userId)) !== null
        const place = isThere ? await store.placeOf(tx, workspaceId, slug) : null
        return { place, current: place && (await store.sourceAt(tx, place.kind, place.address)) }
      },
      { userId: who.userId, name: 'person_sources.choose_look' },
    )
    if (!place) throw new ApiError('not_found')
    if ((current?.version ?? null) !== body.version) throw changedMeanwhile(current && (await this.shown(who.orgId, current.id)))
    if (current) await this.change(who, current, body)
    else if (body.mode !== 'all') await this.add(who, place, { ...body, mode: body.mode })
    return this.deps.db.withOrg(who.orgId, async (tx) => (await this.ofWorkspace(tx, who.userId, workspaceId, slug))!, { userId: who.userId, name: 'person_sources.chosen' })
  }

  /** The same from the list of all of them. */
  async update(who: Who, sourceId: string, body: UpdatePersonSourceBody): Promise<PersonSource | null> {
    const current = await this.deps.db.withOrg(who.orgId, (tx) => store.findSource(tx, sourceId), { userId: who.userId, name: 'person_sources.update_look' })
    if (!current) throw new ApiError('not_found')
    if (current.version !== body.version) throw changedMeanwhile(await this.shown(who.orgId, sourceId))
    await this.change(who, current, body)
    return this.shown(who.orgId, sourceId)
  }

  private async shown(orgId: string, sourceId: string): Promise<PersonSource | null> {
    const row = await this.deps.db.withOrg(orgId, (tx) => store.listedSource(tx, sourceId), { name: 'person_sources.shown' })
    return row && sourceJson(row)
  }

  /** The way as it is now at the service, and how Nexgile is known there. */
  private async settled(place: Pick<store.PlaceRow, 'kind' | 'address' | 'way'>, given: PersonSourceClient | undefined): Promise<{ way: KeptWay; client: SystemClient | null }> {
    const signal = AbortSignal.timeout(SETTLE_MS)
    try {
      const { way: said, test } = place.way
      const way = await settleWay({ kind: place.kind, address: place.address, way: said, ...(test ? { test } : {}) }, this.oauthRules(), signal)
      if (way.by === 'key') {
        if (given) throw invalid('client', 'is only for a source where people sign in on a page', 'not_a_page')
        return { way, client: null }
      }
      const rules = this.oauthRules(way)
      if (given) {
        const client: SystemClient = { clientId: given.id, ...(given.secret ? { clientSecret: given.secret } : { method: 'none' }) }
        const { registers: _registers, ...known } = way
        await requireKnown(way.signIn, client, this.callbackUrl, this.deps.now(), rules, signal).catch((err: unknown) => {
          throw err instanceof ClientRefused ? invalid('client', 'The service does not know this client, or its secret is another one.', 'client_refused') : err
        })
        return { way: known, client }
      }
      if (way.service) {
        if (!this.deps.builtIn(way.service)) throw new ConnectionProblem('client_needed', 'The service has to know Nexgile first.')
        return { way, client: null }
      }
      if (way.registers) return { way, client: await registerThere(way.signIn, this.callbackUrl, rules, signal) }
      if (said.by === 'oauth' && said.clientId) return { way, client: { clientId: said.clientId, method: 'none' } }
      throw new ConnectionProblem('client_needed', 'The service does not let Nexgile make itself known.')
    } catch (err) {
      if (err instanceof ConnectionProblem) throw invalid(err.code === 'client_needed' ? 'client' : 'source', err.message, err.code)
      throw err
    }
  }

  private async add(who: Who, place: store.PlaceRow, body: { mode: store.KeptMode; unattended: boolean; client?: PersonSourceClient | undefined }): Promise<void> {
    const { way, client } = await this.settled(place, body.client)
    const id = Bun.randomUUIDv7()
    const by = { by: who.userId, at: new Date(this.deps.now()) }
    const taken = await this.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        await store.lockChoices(tx)
        const there = await store.sourceAt(tx, place.kind, place.address)
        if (there) return there.id
        if ((await store.countSources(tx)) >= PERSON_SOURCES_LIMITS.perOrganisation) {
          throw new ApiError('conflict', `People can sign in to at most ${PERSON_SOURCES_LIMITS.perOrganisation} sources themselves.`, { details: { reason: 'too_many', max: PERSON_SOURCES_LIMITS.perOrganisation } })
        }
        await store.insertSource(tx, { id, kind: place.kind, address: place.address, name: place.name, way, client: client && (await this.sealClient(tx, id, client)), mode: body.mode, unattended: body.unattended, ...by })
        await this.record(tx, who, 'person_source.mode_changed', id, { kind: place.kind, host: hostOf(place.address), mode_was: 'all', mode: body.mode, unattended: body.unattended, new_client: false, ended: 0 })
        return null
      },
      { userId: who.userId, name: 'person_sources.add' },
    )
    if (taken) throw changedMeanwhile(await this.shown(who.orgId, taken))
  }

  private async change(who: Who, before: SourceRow, body: { mode: 'all' | store.KeptMode; unattended: boolean; client?: PersonSourceClient | undefined }): Promise<void> {
    const { mode } = body
    const settled = mode !== 'all' && body.client ? await this.settled(await this.placeFor(who.orgId, before), body.client) : null
    const done = await this.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        const now = await store.findSource(tx, before.id, 'change')
        if (now?.version !== before.version) return 'changed' as const
        if (mode !== 'all' && !settled && mode === now.mode && body.unattended === now.unattended) return null
        // one sign-in for all again, or another client: what people have there is of no use any more
        const taken = mode === 'all' || settled ? await this.takeAll(tx, now) : null
        if (mode === 'all') await store.deleteSource(tx, now.id)
        else {
          await store.changeSource(tx, now.id, { mode, unattended: body.unattended, by: who.userId, at: new Date(this.deps.now()) })
          if (settled) await store.setClient(tx, now.id, settled.client && (await this.sealClient(tx, now.id, settled.client)), settled.way)
        }
        await this.record(tx, who, 'person_source.mode_changed', now.id, {
          kind: now.kind, host: hostOf(now.address), mode_was: now.mode, mode, unattended: mode !== 'all' && body.unattended, new_client: settled !== null, ended: taken?.people ?? 0,
        })
        return taken ? { taken: { orgId: who.orgId, source: now, secrets: taken.secrets } } : null
      },
      { userId: who.userId, name: 'person_sources.change' },
    )
    if (done === 'changed') throw changedMeanwhile(await this.shown(who.orgId, before.id))
    if (done) this.giveAllBack([done.taken])
  }

  /** What a workspace says of the source now: a new client can come with other pages. */
  private async placeFor(orgId: string, source: SourceRow): Promise<Pick<store.PlaceRow, 'kind' | 'address' | 'way'>> {
    const place = await this.deps.db.withOrg(orgId, (tx) => store.placeAt(tx, source.kind, source.address), { name: 'person_sources.place_at' })
    if (!place) throw new ApiError('conflict', 'No workspace has this source any more.', { details: { reason: 'no_workspace' } })
    return place
  }

  // ── a person's own ─────────────────────────────────────────────────────────

  async orgsOf(userId: string): Promise<string[]> {
    const rows = await this.deps.db.withUser(userId, (tx) => tx.named('person_sources.orgs')<{ id: string }>`select org_id as id from memberships where user_id = ${userId}`, { name: 'person_sources.orgs' })
    return rows.map((r) => r.id)
  }

  /** In every organisation of the person, by name. */
  async mine(userId: string, { q, source: id, limit, cursor }: { q?: string | undefined; source?: string | undefined; limit: number; cursor?: string | undefined }, isOutside: (orgId: string) => boolean = () => false): Promise<MySourceList> {
    const after = partsOfCursor(cursor, 2)
    const all: store.MineRow[] = []
    for (const orgId of await this.orgsOf(userId)) if (this.enabled(orgId) && !isOutside(orgId)) all.push(...(await this.deps.db.withOrg(orgId, (tx) => store.mySources(tx, userId, { q, id }), { userId, name: 'person_sources.mine' })))
    const keyOf = (s: store.MineRow): [string, string] => [s.name.toLowerCase(), s.id]
    const isBefore = (a: readonly string[], b: readonly string[]) => a[0]! < b[0]! || (a[0] === b[0] && a[1]! < b[1]!)
    all.sort((a, b) => (isBefore(keyOf(a), keyOf(b)) ? -1 : 1))
    const from = after ? all.filter((s) => isBefore(after, keyOf(s))) : all
    const items = from.slice(0, limit)
    const last = items.at(-1)
    return { items: items.map(mineJson), nextCursor: from.length > limit && last ? cursorOf(keyOf(last)) : null, total: all.length }
  }

  /** The source, if this person may sign in to it. */
  async mineOrNull(tx: OrgTx, userId: string, sourceId: string): Promise<SourceRow | null> {
    if (!this.enabled(tx.orgId)) return null
    const [mine] = await store.mySources(tx, userId, { id: sourceId })
    return mine ? store.findSource(tx, sourceId) : null
  }

  private async mineAs(who: Who, sourceId: string): Promise<MySource> {
    const [row] = await this.deps.db.withOrg(who.orgId, (tx) => store.mySources(tx, who.userId, { id: sourceId }), { userId: who.userId, name: 'person_sources.mine_one' })
    if (!row) throw new ApiError('not_found')
    return mineJson(row)
  }

  async beginFor(who: Who, sourceId: string, key: Record<string, string> | undefined, isGood: (source: SourceRow, secret: Secret) => Promise<boolean>): Promise<BeginSourceSignInResult> {
    const source = await this.deps.db.withOrg(who.orgId, (tx) => this.mineOrNull(tx, who.userId, sourceId), { userId: who.userId, name: 'person_sources.begin_look' })
    if (!source) throw new ApiError('not_found')
    try {
      if (source.way.by === 'page') {
        if (key) throw invalid('key', 'is only for a source with a key; here one signs in on a page', 'not_a_key')
        return { url: await begin(this, who, source) }
      }
      const names = partsOf(source.way.place)
      for (const name of names) if (!key?.[name]) throw invalid(`key.${name}`, 'is missing', 'missing')
      for (const name of Object.keys(key ?? {})) if (!names.includes(name)) throw invalid(`key.${name}`, 'is no part of this key', 'unknown')
      // it goes into a header or an address: what cannot stand there is a slip of the hand
      for (const [name, value] of Object.entries(key!)) if (source.way.place.at !== 'basic' && !/^[\x20-\x7e]+$/.test(value)) throw invalid(`key.${name}`, 'has a character that no key has', 'characters')
      if (!(await isGood(source, { by: 'key', parts: key! }))) throw invalid(names.length === 1 ? `key.${names[0]}` : 'key', 'The source does not take this key.', 'refused')
      await keepKey(this, who, source, key!, source.way.place.at === 'basic' ? (key![names[0]!] ?? null) : null)
      return { done: await this.mineAs(who, sourceId) }
    } catch (err) {
      if (!(err instanceof ConnectionProblem)) throw err
      if (err.code === 'unreachable' || err.code === 'address_unknown') throw new ApiError('unavailable', 'The source does not answer now. Try again in a minute.', { details: { reason: 'source_away' }, headers: { 'Retry-After': '30' } })
      throw new ApiError('conflict', 'Signing in does not work with the settings of this source. An Owner or Admin has to look at them.', { details: { reason: err.code } })
    }
  }

  finish(userId: string | null, query: SourceCallbackQuery & { iss?: string | undefined }, meta: Meta): Promise<SignInEnd> {
    return finish(this, userId, query, meta)
  }

  async endMine(who: Who, sourceId: string): Promise<MySource> {
    const before = await this.mineAs(who, sourceId)
    await this.endOf(who, sourceId, who.userId, 'person')
    // one of a workspace that they are not in any more is gone with it
    return this.mineAs(who, sourceId).catch((err: unknown) => {
      if (!(err instanceof ApiError)) throw err
      return { ...before, mine: signInJson(null) }
    })
  }

  // ── ending ─────────────────────────────────────────────────────────────────

  /** One person's, or everybody's (`userId` null). How many there were. */
  async endOf(who: Who, sourceId: string, userId: string | null, reason: GoneReason): Promise<number> {
    const done = await this.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        const source = await store.findSource(tx, sourceId)
        if (!source) throw new ApiError('not_found')
        const taken = await this.takeAll(tx, source, userId)
        if (taken.people > 0) await this.record(tx, who, 'person_source.signed_out', sourceId, { kind: source.kind, reason, people: taken.people, ...(userId ? { user_id: userId } : {}) })
        return { source, ...taken }
      },
      { userId: who.userId, name: 'person_sources.end' },
    )
    this.giveAllBack([{ orgId: who.orgId, source: done.source, secrets: done.secrets }])
    return done.people
  }

  /** Deletes the rows, and says what there is to give back. A sign-in that is under way ends too. */
  private async takeAll(tx: OrgTx, source: SourceRow, userId: string | null = null): Promise<{ people: number; secrets: Secret[] }> {
    const rows = await store.takeSignIns(tx, { sourceId: source.id, userId })
    return { people: rows.length, secrets: await this.opened(tx, rows) }
  }

  private async opened(tx: OrgTx, rows: ReadonlyArray<{ id: string; sealed: Uint8Array | null }>): Promise<Secret[]> {
    const out: Secret[] = []
    for (const row of rows) {
      if (!row.sealed) continue
      // one that cannot be read any more is deleted all the same
      const secret = await openSecret(tx, this, row.id, row.sealed).catch(() => null)
      if (secret) out.push(secret)
    }
    return out
  }

  /** Everything of a person (`userId` null: of everybody) in the organisation, without audit rows: the caller writes them. */
  async takeEverywhere(tx: OrgTx, userId: string | null): Promise<Array<Taken & { people: number }>> {
    const rows = await store.takeSignIns(tx, { sourceId: null, userId })
    const out: Array<Taken & { people: number }> = []
    for (const sourceId of new Set(rows.map((r) => r.sourceId))) {
      const source = await store.findSource(tx, sourceId)
      const theirs = rows.filter((r) => r.sourceId === sourceId)
      if (source) out.push({ orgId: tx.orgId, source, people: theirs.length, secrets: await this.opened(tx, theirs) })
    }
    return out
  }

  /** The person was disabled: in all their organisations. */
  async endEverywhere(userId: string): Promise<void> {
    for (const orgId of await this.orgsOf(userId)) {
      const taken = await this.deps.db.withOrg(
        orgId,
        async (tx) => {
          const taken = await this.takeEverywhere(tx, userId)
          for (const { source } of taken) await this.record(tx, { orgId, userId: null, meta: null }, 'person_source.signed_out', source.id, { kind: source.kind, reason: 'disabled', people: 1, user_id: userId })
          return taken
        },
        { userId, name: 'person_sources.disabled' },
      )
      this.giveAllBack(taken)
    }
  }

  private readonly atSources = new Set<Promise<void>>()

  /** After the transaction, a few at a time. */
  giveAllBack(taken: readonly Taken[]): void {
    const left = taken.flatMap(({ orgId, source, secrets }) => (source.way.by === 'page' ? secrets.map((secret) => ({ orgId, source, secret })) : []))
    const some = async () => {
      for (let one = left.pop(); one; one = left.pop()) {
        const { orgId, source, secret } = one
        try {
          await handBack(source.way, await this.clientOf(orgId, source), [secret], this.oauthRules(source.way))
        } catch (err) {
          this.deps.logger.warn('A sign-in was not given back at its source', { event: 'person_sources.not_given_back', org_id: orgId, source_id: source.id, reason: err instanceof Error ? err.name : 'error' })
        }
      }
    }
    for (let i = 0; i < Math.min(4, left.length); i++) {
      const done: Promise<void> = some().finally(() => this.atSources.delete(done))
      this.atSources.add(done)
    }
  }

  /** Until the sources were told what was still under way (tests, and the end of the process). */
  async told(): Promise<void> {
    while (this.atSources.size > 0) await Promise.all(this.atSources)
  }

  // ── a workspace's runner ───────────────────────────────────────────────────

  /** What the workspace has, as its runner says. What cannot be signed in to from here is left out. */
  async reported(tx: OrgTx, workspaceId: string, sources: readonly ReportedSource[]): Promise<void> {
    const places = sources.flatMap((s) => {
      const address = sourceAddress(s.kind, s.address, this.deps.rules.isDevelopment)
      return address ? [reported(s, address)] : []
    })
    await store.storePlaces(tx, workspaceId, places)
  }

  /** What holds for its sources. Null: the switch is off, and there is nothing. */
  async forRunner(tx: OrgTx, workspaceId: string): Promise<RunnerPersonSources | null> {
    if (!this.enabled(tx.orgId)) return null
    const here = await store.sourcesHere(tx, workspaceId)
    return {
      version: store.versionOf(here),
      sources: here.map(({ slug, id, kind, address, name, mode, unattended, isKey }) => ({ slug, id, kind, address, name, mode, unattended, isKey })),
      page: `${this.deps.publicUrl}${SIGN_INS_PAGE}`,
    }
  }

  /** Whether the person of a turn is signed in at these sources of the workspace. */
  async statesFor(tx: OrgTx, workspaceId: string, asked: PersonSourceFor, ids: readonly string[]): Promise<RunnerPersonSourceStates> {
    const person = await whoseSignIn(tx, workspaceId, asked, new Date(this.deps.now()))
    if (!person) return { person: null, states: [] }
    const here = (await store.sourcesHere(tx, workspaceId)).filter((s) => ids.includes(s.id) && ('person' in asked || s.unattended))
    const known = new Map((await store.signInsOf(tx, person)).map((s) => [s.sourceId, s]))
    const states = [...new Set(here.map((s) => s.id))].map((id) => {
      const signIn = known.get(id)
      return { id, state: !signIn ? ('needed' as const) : signIn.ended ? ('ended' as const) : ('signed_in' as const), signIn: signIn && !signIn.ended ? signIn.id : null }
    })
    const name = 'work' in asked ? await store.nameOf(tx, person) : null
    return { person, ...(name ? { name } : {}), states }
  }
}

const reported = (source: ReportedSource, address: string): store.PlaceRow => ({
  slug: source.slug,
  kind: source.kind,
  address,
  name: source.name,
  way: { way: source.way, ...(source.test ? { test: source.test } : {}), shown: expectedWay(source.kind, address, source.way) },
})

const hostOf = (address: string): string => new URL(address).host.slice(0, 300)

export function signInJson(row: store.SignInShown | null): PersonSignIn {
  if (!row) return { state: 'none', account: null, signedInAt: null, until: null, endedAt: null, lastUsedAt: null }
  return {
    state: row.endedAt ? 'ended' : 'signed_in',
    account: row.account,
    signedInAt: row.signedInAt.toISOString(),
    until: row.renews || row.endedAt ? null : (row.expiresAt?.toISOString() ?? null),
    endedAt: row.endedAt?.toISOString() ?? null,
    lastUsedAt: row.usedAt?.toISOString() ?? null,
  }
}

const mineJson = (row: store.MineRow): MySource => ({
  org: { id: row.orgId, name: row.orgName, slug: row.orgSlug },
  id: row.id,
  kind: row.kind,
  name: row.name,
  host: hostOf(row.address),
  mode: row.mode,
  signIn: shownWay(row.way),
  mine: signInJson(row.signIn),
})

const sourceJson = (row: store.ListedSource): PersonSource => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  address: row.address,
  mode: row.mode,
  unattended: row.unattended,
  signIn: shownWay(row.way),
  people: { signedIn: row.signedIn, ended: row.ended },
  workspaces: row.workspaces,
  by: row.by ? { id: row.by, name: row.byName ?? '' } : null,
  at: row.at.toISOString(),
  version: row.version,
})
