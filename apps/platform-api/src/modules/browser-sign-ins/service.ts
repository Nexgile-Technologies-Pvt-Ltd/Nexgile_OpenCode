/**
 * SHW-9 (#2347): sign-ins of the browser at a test environment that hold for the whole organisation (docs/cloud/browser-sign-ins.md).
 *
 * - **Shared by a person.** The browser of a workspace brings the cookies of an environment as an offer (`offered`), and it holds for nobody until
 *   the Owner or Admin who pressed the button shares it here, as themselves (`share`). A runner alone can share nothing.
 * - **For one environment.** A runner gets it for the same name and the same address, and for nothing else (`open`). An address whose host a project
 *   file marks as production has none, whatever another project file calls it.
 * - **Made new by itself.** With a test account, one runner at a time gets the turn to sign in again (`open`, `renewed`); after a try that did not
 *   work the next one waits, and after three nobody tries before a person asks for it (`renew`).
 * - **Ended** (`end`): its cookies and its test account are deleted here at once, and each runner that holds it hears of it with its next heartbeat.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  BROWSER_SIGN_INS_LIMITS,
  type BrowserSignIn,
  type BrowserSignInEnd,
  type BrowserSignInList,
  type BrowserSignInOffer,
  type BrowserSignInStop,
  type BrowserSignInUse,
  browserAddress,
  type ShareBrowserSignInBody,
} from '@nexgile/platform-client'
import {
  RUNNER_BROWSER_SIGN_INS_LIMITS,
  type RunnerSharedAccountRequest,
  type RunnerSignInAnswer,
  type RunnerSignInKept,
  type RunnerSignInOffer,
  type RunnerSignInOffered,
  type RunnerSignInOpen,
  type RunnerSharedTestAccount,
  type RunnerSignInRenewed,
  type RunnerTestAccount,
} from '@nexgile/platform-client/internal'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { peopleWho, standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { FlagService } from '../../flags/flags.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { placeFor } from '../runners/access.ts'
import * as store from './store.ts'
import type { ListedSignIn, Place, SignInRow } from './store.ts'

export const BROWSER_SIGN_INS_FLAG = 'cloud.org_sign_ins' as const
/** The labels of the sealed columns, whose id is the row's. */
export const SIGN_IN_STATE_LABEL = 'browser-sign-in'
export const SIGN_IN_ACCOUNT_LABEL = 'browser-sign-in-account'
const OFFER_STATE_LABEL = 'browser-sign-in-offer'
const OFFER_ACCOUNTS_LABEL = 'browser-sign-in-offer-accounts'

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
/** After a try to sign in again that did not work, nobody tries before so long. */
const NEXT_TRY_MS = 15 * 60_000
/** After so many in a row nobody tries before a person asks for it. */
const TRIES = 3
/** An environment that does not take a sign-in which was made so shortly before takes it only from where it was made. */
const FRESH_MS = 10 * 60_000

export interface BrowserSignInsDeps {
  db: Db
  auditSink: AuditSink
  flags: Pick<FlagService, 'isEnabled'>
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  logger: Logger
  now(): number
  notifier: Pick<Notifier, 'notify'>
}

export interface Meta {
  requestId: string | null
  ip: string | null
  userAgent: string | null
}
export interface Who {
  orgId: string
  userId: string
  meta: Meta | null
}
/** The runner that asks: the workspace whose project file it is, also on the machine of a thread. */
export interface AtWork {
  orgId: string
  workspaceId: string
}

type Verb = 'browser_sign_in.shared' | 'browser_sign_in.renewed' | 'browser_sign_in.renew_asked' | 'browser_sign_in.ended'

const invalid = (path: string, message: string, reason: string) => new ApiError('validation_failed', undefined, { details: [{ path, message, reason }] })
const changedMeanwhile = (signIn: BrowserSignIn | null) =>
  new ApiError('conflict', 'Somebody else changed this sign-in meanwhile. Look at it again.', { details: { reason: 'changed_meanwhile', signIn } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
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

export class BrowserSignIns {
  constructor(readonly deps: BrowserSignInsDeps) {}

  enabled(orgId: string): boolean {
    return this.deps.flags.isEnabled(BROWSER_SIGN_INS_FLAG, { orgId })
  }

  private async record<V extends Verb>(tx: OrgTx, who: { orgId: string; userId: string | null; meta: Meta | null }, action: V, id: string, details: AuditDetailsOf<V>): Promise<void> {
    await this.deps.auditSink.record(
      {
        action,
        orgId: who.orgId,
        actor: who.userId ? { type: 'user', id: who.userId } : { type: 'system', id: null },
        target: { type: 'browser_sign_in', id },
        outcome: 'success',
        // the log holds short words: a longer address stands at the sign-in
        details: { ...details, address: details.address.slice(0, 200) } as never,
        requestId: who.meta?.requestId ?? null,
        ip: who.meta?.ip ?? null,
        userAgent: who.meta?.userAgent ?? null,
      },
      tx,
    )
  }

  private seal = async (tx: OrgTx, label: string, id: string, value: string): Promise<Uint8Array> => packEncrypted(await this.deps.encryptForOrg(tx, { label, id }, value))
  private open_ = async (tx: OrgTx, label: string, id: string, sealed: Uint8Array): Promise<string> =>
    new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label, id }, unpackEncrypted(new Uint8Array(sealed))))

  // ── for administrators ─────────────────────────────────────────────────────

  async list(tx: OrgTx, { q, limit, cursor }: { q?: string | undefined; limit: number; cursor?: string | undefined }): Promise<BrowserSignInList> {
    const after = partsOfCursor(cursor, 3)
    if (after && !/^[01]$/.test(after[0]!)) throw invalid('cursor', 'is not a cursor of this list', 'cursor')
    const now = this.deps.now()
    const { rows, total } = await store.listSignIns(tx, { q, limit: limit + 1, after: after && [after[0]!, after[1]!, after[2]!], weekAgo: new Date(now - WEEK_MS) })
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    return {
      items: items.map((row) => signInJson(row, now)),
      nextCursor: rows.length > limit && last ? cursorOf([String(last.rank), last.address, last.id]) : null,
      total,
      production: after ? [] : (await store.listProduction(tx, q, 100)).rows,
    }
  }

  async uses(tx: OrgTx, id: string, { limit, cursor }: { limit: number; cursor?: string | undefined }): Promise<{ items: BrowserSignInUse[]; nextCursor: string | null; total: number }> {
    if (!(await store.findSignIn(tx, id))) throw new ApiError('not_found')
    const after = partsOfCursor(cursor, 2)
    if (after && !isMoment(after[0])) throw invalid('cursor', 'is not a cursor of this list', 'cursor')
    const { rows, total } = await store.listUses(tx, id, { limit: limit + 1, after: after && [after[0]!, after[1]!], weekAgo: new Date(this.deps.now() - WEEK_MS) })
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    return {
      items: items.map((u) => ({ workspace: u.workspaceId && u.name !== null ? { id: u.workspaceId, name: u.name } : null, at: u.at.toISOString(), week: u.week, times: u.times })),
      nextCursor: rows.length > limit && last?.workspaceId ? cursorOf([last.at.toISOString(), last.workspaceId]) : null,
      total,
    }
  }

  private async shown(tx: OrgTx, id: string): Promise<BrowserSignIn | null> {
    const now = this.deps.now()
    const row = await store.listedSignIn(tx, id, new Date(now - WEEK_MS))
    return row && signInJson(row, now)
  }

  /** What the person is about to share, from the browser where they pressed the button. */
  async offer(tx: OrgTx, userId: string, offerId: string): Promise<BrowserSignInOffer> {
    const offer = await store.findOffer(tx, offerId, userId, new Date(this.deps.now()))
    if (!offer) throw new ApiError('not_found')
    const there = await store.signInAt(tx, offer)
    const current = there && !there.endedAt ? await this.shown(tx, there.id) : null
    return {
      id: offer.id,
      environment: offer.environment,
      address: offer.address,
      kind: offer.kind,
      sites: offer.sites,
      workspace: { id: offer.workspaceId, name: offer.workspaceName },
      accounts: offer.accounts.map((name) => ({ name, usual: name === offer.usual })),
      replaces: current && { version: current.version, at: current.at, by: current.by },
      until: offer.expiresAt.toISOString(),
    }
  }

  async share(tx: OrgTx, who: Who, body: ShareBrowserSignInBody): Promise<BrowserSignIn> {
    const now = new Date(this.deps.now())
    const offer = await store.findOffer(tx, body.offerId, who.userId, now, 'change')
    if (!offer) throw new ApiError('not_found', 'This is over. Press "For the whole organisation" in the browser of the workspace again.')
    if (body.account !== null && !offer.accounts.includes(body.account)) throw invalid('account', 'is no test account of this environment that the workspace has a password for', 'unknown')
    await store.lockPlace(tx, offer)
    if (await store.isProduction(tx, offer.address)) throw new ApiError('conflict', 'A project file marks this address as production: a sign-in there is never kept.', { details: { reason: 'production' } })
    const there = await store.signInAt(tx, offer, 'change')
    const current = there && !there.endedAt ? there : null
    if ((current?.version ?? null) !== body.replaces) throw changedMeanwhile(there && (await this.shown(tx, there.id)))
    if (!there && (await store.countSignIns(tx)) >= BROWSER_SIGN_INS_LIMITS.perOrganisation) {
      const max = BROWSER_SIGN_INS_LIMITS.perOrganisation
      throw new ApiError('conflict', `An organisation has at most ${max} sign-ins of the browser. End one that nobody uses first.`, { details: { reason: 'too_many', max } })
    }
    const id = there?.id ?? Bun.randomUUIDv7()
    const accounts = JSON.parse(await this.open_(tx, OFFER_ACCOUNTS_LABEL, offer.id, offer.accountsSealed)) as RunnerTestAccount[]
    const account = accounts.find((a) => a.name === body.account) ?? null
    await store.putSignIn(tx, {
      id,
      environment: offer.environment,
      address: offer.address,
      kind: offer.kind,
      sites: offer.sites,
      state: await this.seal(tx, SIGN_IN_STATE_LABEL, id, await this.open_(tx, OFFER_STATE_LABEL, offer.id, offer.state)),
      account: account?.name ?? null,
      accountSealed: account && (await this.seal(tx, SIGN_IN_ACCOUNT_LABEL, id, JSON.stringify(account))),
      days: body.days,
      by: who.userId,
      at: now,
      expiresAt: new Date(now.getTime() + body.days * DAY_MS),
    })
    await store.deleteOffer(tx, offer.id)
    await this.record(tx, who, 'browser_sign_in.shared', id, { environment: offer.environment, address: offer.address, workspace_id: offer.workspaceId, days: body.days, account: account?.name ?? null, again: current !== null })
    return (await this.shown(tx, id))!
  }

  /** A new one instead of what is there: the next workspace that opens the environment signs in again with the test account. */
  async renew(tx: OrgTx, who: Who, id: string, version: number): Promise<BrowserSignIn> {
    const row = await this.locked(tx, id)
    if (row.version !== version) throw changedMeanwhile(await this.shown(tx, id))
    if (row.endedAt || !row.account) throw new ApiError('conflict', 'Only a sign-in with a test account is made new by itself. Sign in to the environment in a workspace and share it again.', { details: { reason: 'no_account' } })
    const now = new Date(this.deps.now())
    await store.takeCookiesOut(tx, id, now, true)
    await this.record(tx, who, 'browser_sign_in.renew_asked', id, { environment: row.environment, address: row.address })
    return (await this.shown(tx, id))!
  }

  /** One that ended already is left as it is. */
  async end(tx: OrgTx, who: Who, id: string): Promise<BrowserSignIn> {
    const row = await this.locked(tx, id)
    if (!row.endedAt) await this.over(tx, { ...who }, row, 'person')
    return (await this.shown(tx, id))!
  }

  private async locked(tx: OrgTx, id: string): Promise<SignInRow> {
    const seen = await store.findSignIn(tx, id)
    if (!seen) throw new ApiError('not_found')
    await store.lockPlace(tx, seen)
    const row = await store.findSignIn(tx, id, 'change')
    if (!row) throw new ApiError('not_found')
    return row
  }

  private async over(tx: OrgTx, who: { orgId: string; userId: string | null; meta: Meta | null }, row: Pick<SignInRow, 'id' | 'environment' | 'address'>, reason: BrowserSignInEnd): Promise<void> {
    if (await store.endSignIn(tx, row.id, { reason, by: who.userId, at: new Date(this.deps.now()) })) {
      await this.record(tx, who, 'browser_sign_in.ended', row.id, { environment: row.environment, address: row.address, reason })
    }
  }

  // ── for runners ────────────────────────────────────────────────────────────

  /** Another word whenever something changed; null: it is switched off, and no runner asks. */
  async forRunner(tx: OrgTx): Promise<string | null> {
    return this.enabled(tx.orgId) ? store.versionOf(tx) : null
  }

  /** What an administrator is about to share. Not one, or somebody who may not work there: refused, and nothing is kept. */
  async offered(tx: OrgTx, at: AtWork, body: RunnerSignInOffer): Promise<RunnerSignInOffered> {
    const place = await this.placeOf(tx, at, body)
    const member = await standingIn(tx, body.person)
    if (!member || !memberAllows(member, 'org.update') || (await placeFor(tx, at.workspaceId, body.person)) === null) {
      throw new ApiError('forbidden', 'Only an Owner or Admin of the organisation can keep a sign-in for all of it.')
    }
    if (!place) throw new ApiError('conflict', 'This address is marked as production, or is on the workspace itself: a sign-in there is never kept for the organisation.', { details: { reason: 'not_for_all' } })
    const id = Bun.randomUUIDv7()
    const expiresAt = new Date(this.deps.now() + BROWSER_SIGN_INS_LIMITS.offerMinutes * 60_000)
    const accounts = [...new Map(body.accounts.map((a) => [a.name, a])).values()]
    await store.putOffer(tx, {
      id,
      workspaceId: at.workspaceId,
      userId: body.person,
      ...place,
      kind: body.kind,
      sites: body.sites,
      state: await this.seal(tx, OFFER_STATE_LABEL, id, body.state),
      accounts: accounts.map((a) => a.name),
      usual: accounts.some((a) => a.name === body.account) ? body.account : null,
      accountsSealed: await this.seal(tx, OFFER_ACCOUNTS_LABEL, id, JSON.stringify(accounts)),
      expiresAt,
    })
    return { id, until: expiresAt.toISOString() }
  }

  /** The environment as both sides write it; null: none can be kept for it. What the project file marks as production is written down first. */
  private async placeOf(tx: OrgTx, at: AtWork, { environment, address, production }: Pick<RunnerSignInOpen, 'environment' | 'address' | 'production'>): Promise<Place | null> {
    const marked = production.flatMap((p) => {
      const address = browserAddress(p.address)
      return address ? [{ environment: p.environment, address }] : []
    })
    const unique = [...new Map(marked.map((p) => [`${p.environment} ${p.address}`, p])).values()].sort((a, b) => (`${a.environment} ${a.address}` < `${b.environment} ${b.address}` ? -1 : 1))
    const own = browserAddress(address)
    await store.keepProduction(tx, at.workspaceId, unique, own, new Date(this.deps.now()))
    for (const row of await store.nowProduction(tx, unique)) await this.over(tx, { orgId: at.orgId, userId: null, meta: null }, row, 'production')
    return own && !(await store.isProduction(tx, own)) ? { environment, address: own } : null
  }

  /** A browser opens an environment. */
  async open(tx: OrgTx, at: AtWork, body: RunnerSignInOpen): Promise<RunnerSignInAnswer> {
    const place = await this.placeOf(tx, at, body)
    if (!place || !(await store.signInAt(tx, place))) return { is: 'none' }
    await store.lockPlace(tx, place)
    const row = await store.signInAt(tx, place, 'change')
    if (!row) return { is: 'none' }
    const held = { id: row.id, version: row.version }
    // one that somebody ended is as if it never was; a browser that still had it hears that
    if (row.endedAt) return body.refused?.id === row.id ? { is: 'over', ...held, why: 'ended', account: null } : { is: 'none' }
    const now = this.deps.now()
    const isRefused = body.refused?.id === row.id && body.refused.version === row.version
    if (row.state && row.expiresAt.getTime() > now && !isRefused) return this.handOver(tx, at, row)
    if (isRefused && row.state && row.expiresAt.getTime() > now && (row.tied || now - (row.renewedAt ?? row.savedAt).getTime() < FRESH_MS)) {
      // it was good a moment ago where it was made: this environment looks at the address too. The others keep it
      await store.ties(tx, row.id)
      return { is: 'over', ...held, why: 'alone', account: await this.accountOf(tx, row) }
    }
    if (!row.account) {
      await this.over(tx, { orgId: at.orgId, userId: null, meta: null }, row, isRefused ? 'site' : 'time')
      if (isRefused) await this.needsPerson(tx, row, 'refused')
      return { is: 'over', ...held, why: 'ended', account: null }
    }
    // its cookies are of no use any more, to nobody
    if (row.state) {
      await store.takeCookiesOut(tx, row.id, new Date(now), false)
      held.version += 1
    }
    return this.turnOf(tx, at, { ...row, state: null, version: held.version, turn: row.state ? null : row.turn, turnUntil: row.state ? null : row.turnUntil }, body.renews)
  }

  private async handOver(tx: OrgTx, at: AtWork, row: SignInRow): Promise<RunnerSignInAnswer> {
    const state = await this.open_(tx, SIGN_IN_STATE_LABEL, row.id, row.state!)
    await store.used(tx, { id: Bun.randomUUIDv7(), signInId: row.id, workspaceId: at.workspaceId, at: new Date(this.deps.now()) })
    return { is: 'there', id: row.id, version: row.version, state, savedAt: (row.renewedAt ?? row.savedAt).toISOString(), endsAt: row.expiresAt.toISOString(), account: row.account }
  }

  private async turnOf(tx: OrgTx, at: AtWork, row: SignInRow, renews: boolean): Promise<RunnerSignInAnswer> {
    const held = { id: row.id, version: row.version }
    const now = this.deps.now()
    if (row.renewFails >= TRIES || (row.renewFailedAt && row.renewFailedAt.getTime() + NEXT_TRY_MS > now)) return { is: 'over', ...held, why: 'failed', account: null }
    const left = row.turnUntil ? row.turnUntil.getTime() - now : 0
    if (left > 0) return { is: 'wait', ...held, seconds: Math.max(1, Math.min(RUNNER_BROWSER_SIGN_INS_LIMITS.turnSeconds, Math.ceil(left / 1000))) }
    if (!renews) return { is: 'over', ...held, why: 'failed', account: null }
    const turn = crypto.randomUUID()
    await store.giveTurn(tx, row.id, { turn, until: new Date(now + RUNNER_BROWSER_SIGN_INS_LIMITS.turnSeconds * 1000), workspaceId: at.workspaceId })
    return { is: 'turn', ...held, turn, account: (await this.accountOf(tx, row))! }
  }

  /** The workspaces open this environment signed out from now on: the Owners and Admins hear of it, once for each version of the sign-in. */
  private async needsPerson(tx: OrgTx, row: Pick<SignInRow, 'id' | 'version'> & Place, why: BrowserSignInStop): Promise<void> {
    await this.deps.notifier.notify(tx, {
      type: 'browser.sign_in_stopped',
      orgId: tx.orgId,
      recipients: await peopleWho(tx, 'org.update'),
      payload: { signInId: row.id, name: new URL(row.address).host, environment: row.environment, why },
      dedupeKey: `browser-sign-in-stopped:${row.id}:${row.version}`,
    })
  }

  private accountOf = async (tx: OrgTx, row: SignInRow): Promise<RunnerSharedTestAccount | null> =>
    row.accountSealed && {
      ...(JSON.parse(await this.open_(tx, SIGN_IN_ACCOUNT_LABEL, row.id, row.accountSealed)) as RunnerTestAccount),
      sites: [...new Set([new URL(row.address).hostname, ...row.sites])],
    }

  /** How signing in again went. A turn that is over, or was taken back, changes nothing. */
  async renewed(tx: OrgTx, at: AtWork, body: RunnerSignInRenewed): Promise<RunnerSignInKept> {
    const seen = await store.findSignIn(tx, body.id)
    if (!seen) return { version: null, endsAt: null }
    await store.lockPlace(tx, seen)
    const row = await store.findSignIn(tx, body.id, 'change')
    if (!row || row.endedAt || row.turn !== body.turn || row.turnWorkspace !== at.workspaceId) return { version: null, endsAt: null }
    const now = new Date(this.deps.now())
    const place = { environment: row.environment, address: row.address }
    const expiresAt = new Date(now.getTime() + row.days * DAY_MS)
    if (body.result.is === 'done') {
      const state = await this.seal(tx, SIGN_IN_STATE_LABEL, row.id, body.result.state)
      await store.renewed(tx, row.id, { state, at: now, expiresAt })
      await store.used(tx, { id: Bun.randomUUIDv7(), signInId: row.id, workspaceId: at.workspaceId, at: now })
      await this.record(tx, { orgId: at.orgId, userId: null, meta: null }, 'browser_sign_in.renewed', row.id, { ...place, workspace_id: at.workspaceId, account: row.account! })
    } else {
      await store.notRenewed(tx, row.id, body.result.why, now)
      if (row.renewFails + 1 === TRIES) await this.needsPerson(tx, row, body.result.why)
      this.deps.logger.info('A sign-in of the browser was not made new', { event: 'browser_sign_ins.not_renewed', org_id: at.orgId, workspace_id: at.workspaceId, reason: body.result.why, tries: row.renewFails + 1 })
    }
    return { version: row.version + 1, endsAt: body.result.is === 'done' ? expiresAt.toISOString() : null }
  }

  /** The values of the shared test account, for a workspace that has none of its own. */
  async account(tx: OrgTx, at: AtWork, body: RunnerSharedAccountRequest): Promise<RunnerSharedTestAccount | null> {
    const place = await this.placeOf(tx, at, body)
    const row = place && (await store.signInAt(tx, place))
    return row && !row.endedAt && row.account === body.account ? this.accountOf(tx, row) : null
  }

  held = (tx: OrgTx, ids: readonly string[]): Promise<string[]> => store.endedOf(tx, ids)

  // ── what ends by itself ────────────────────────────────────────────────────

  /** A person leaves: a sign-in that is their own, and not one of a test account, ends. How many there were. */
  async personLeaves(tx: OrgTx, userId: string): Promise<number> {
    const rows = await store.ownOf(tx, userId)
    for (const row of rows) await this.over(tx, { orgId: tx.orgId, userId: null, meta: null }, row, 'left')
    return rows.length
  }

  /** Somebody was disabled, in each organisation where they are. */
  async personDisabled(userId: string): Promise<void> {
    const orgs = await this.deps.db.withUser(userId, (tx) => tx.named('browser_sign_ins.orgs')<{ id: string }>`select org_id as id from memberships where user_id = ${userId}`, { name: 'browser_sign_ins.orgs' })
    for (const { id } of orgs) await this.deps.db.withOrg(id, (tx) => this.personLeaves(tx, userId), { userId, name: 'browser_sign_ins.disabled' })
  }

  async timeIsOver(tx: OrgTx, id: string): Promise<void> {
    const row = await store.findSignIn(tx, id)
    if (!row || row.endedAt || row.account || row.expiresAt.getTime() > this.deps.now()) return
    await this.over(tx, { orgId: tx.orgId, userId: null, meta: null }, row, 'time')
  }
}

function stateOf(row: ListedSignIn, now: number): BrowserSignIn['state'] {
  if (row.endedAt) return 'ended'
  if (row.hasState && row.expiresAt.getTime() > now) return 'works'
  return row.account ? 'renews' : 'ended'
}

function signInJson(row: ListedSignIn, now: number): BrowserSignIn {
  const person = (id: string | null, name: string | null) => (id && name !== null ? { id, name } : null)
  const state = stateOf(row, now)
  return {
    id: row.id,
    environment: row.environment,
    address: row.address,
    kind: row.kind,
    state,
    account: row.account,
    by: person(row.savedBy, row.byName),
    at: row.savedAt.toISOString(),
    renewedAt: row.renewedAt?.toISOString() ?? null,
    endsAt: row.expiresAt.toISOString(),
    ended: state === 'ended' ? { at: (row.endedAt ?? row.expiresAt).toISOString(), why: row.endReason ?? 'time', by: person(row.endedBy, row.endedByName) } : null,
    problem: row.renewProblem && row.renewFailedAt ? { at: row.renewFailedAt.toISOString(), why: row.renewProblem, stopped: row.renewFails >= TRIES } : null,
    used: {
      last: row.lastAt && { at: row.lastAt.toISOString(), workspace: row.lastWorkspace && row.lastWorkspaceName !== null ? { id: row.lastWorkspace, name: row.lastWorkspaceName } : null },
      week: row.week,
      workspaces: row.workspaces,
    },
    version: row.version,
  }
}
