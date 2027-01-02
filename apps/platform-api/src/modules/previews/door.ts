/**
 * The way to an app that runs in a workspace (SHW-1, docs/cloud/previews.md): `https://<name>.<preview domain>` leads here, and from here to the port the
 * app listens on, over the workspace's runner. The workspace has no address of its own that a browser reaches.
 *
 * - **Who comes in:** a person with a session at the platform who may open this preview. Somebody without a pass for this address is sent to the web
 *   app's page `/previews/<name>`, on our own domain, which asks them to sign in and gives them a code that works once, for a minute. The code becomes a
 *   cookie of this one address. It holds as long as the person's session, their place in the organisation, the preview and the switch: each is asked
 *   again within `KNOWN_MS`, and for what stays open every `RECHECK_MS`. When somebody ends or changes a preview, every copy of the platform hears of it
 *   at once (`changed`).
 * - **With the password** (SHW-2): an address that is shared with everybody lets in whoever gave its password to the web app's page. They are nobody
 *   here: no name, no session, no comment. Their pass goes with the password and with the preview.
 * - **The visitor's bar** (SHW-2) stands on each page that a person opens: `bar.ts`. What they write goes through an address of its own: `comments.ts`.
 * - **What a stranger learns:** nothing. Without a pass every name gets the same answer, also one that no preview has.
 * - **What the app learns:** what the visitor sent, without the pass, their network address or anything of the servers between (`headers.ts`).
 * - **A person's own editor** (SHW-6) has an address of the kind `editor`: only that person opens it, in a frame of our web app or in a tab. `frame.ts`.
 * - **What another page can do:** nothing. A request that a page of another address sent with this browser's pass is refused; only following a link is
 *   let through (`isFromElsewhere`).
 *
 * Nothing of a request is written down but its count, its size and how it ended.
 */
import { randomUUID } from 'node:crypto'
import {
  isPreviewCallProblem, PREVIEW_CALL_BRANCH_HEADER, PREVIEW_CALL_COMMIT_HEADER, PREVIEW_CALL_FROM_APP, PREVIEW_CALL_MAX_LIFETIME_SECONDS, PREVIEW_CALL_PREFIX, PREVIEW_CALL_RESULT_HEADER, PREVIEW_CALL_TOKEN_TYP,
  type PreviewCallClaims, type PreviewCallProblem,
} from '@nexgile/platform-client/internal'
import { asOneRequest, isDbUnavailable } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { showsEdgeSecret } from '../../http/middleware/edge-secret.ts'
import { NOT_REACHED_HEADER } from '../own-machines/loopback.ts'
import { WORKSPACE_ACCESS_CHANNEL } from '../runners/access.ts'
import { caFileReader } from '../runners/tls-ca-file.ts'
import { WorkspaceUnavailableError } from '../runners/errors.ts'
import type { RunningRunner } from '../runners/index.ts'
import { proxyTo } from '../runners/provider.ts'
import { type CameFrom, comesFrom, fromRequest } from '../address-lists/came-from.ts'
import { readCookie } from '../identity/cookie.ts'
import { nextIdleExpiry, type SessionTimes, sessionState, shouldTouch } from '../identity/session-expiry.ts'
import { knownLanguage, languageToWrite, type Speaks, type StoredLanguages } from '../../languages/index.ts'
import { askWhole, BAR_SCRIPT, barScriptAnswer, barWords, headersWithBar, isDocument, newNonce, pageWithBar, takesBar } from './bar.ts'
import { PreviewComments } from './comments.ts'
import { editorHeaders, FRAME_SCRIPT, framedPage, frameScriptAnswer, isFramed } from './frame.ts'
import { isFromElsewhere, toApp, toVisitor } from './headers.ts'
import { Places, PREVIEW_BYTES, PREVIEW_LOOK_UPS, PREVIEW_REQUESTS, SharedCount } from './limits.ts'
import { createPreviewMetrics, type PreviewKind, type PreviewMetrics, type PreviewResult } from './metrics.ts'
import { doorPage, type DoorPage, isPage, pagesIn } from './pages.ts'
import { endPreview, hashOfPass, newPass, PREVIEW_PATHS } from './service.ts'
import { COMMENT_HOST, previewNameOf, previewOrigin, type PreviewsConfig } from './settings.ts'
import { type AppPlace, insertGuestPass, insertPass, PREVIEW_CHANGED_CHANNEL, type PreviewRow, type PreviewSort, readGuestPass, readPass, readVisit, takeCode, takeGuestCode } from './store.ts'
import { Starting } from './starting.ts'
import { signVisitor, VISITOR_TOKEN_SECONDS } from './visitor-token.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'
import { bestLanguage } from '@nexgile/shared/i18n/app-languages'
import { type AppLanguageCode, mayThere, type PersonPlace, type WebEditorStatus, writeAddress } from '@nexgile/platform-client'

/** So long an answer about a pass, and about where the app is, is taken as it was. */
export const KNOWN_MS = 5_000
const MOST_KNOWN = 10_000
/** How long a visitor waits for connections of the database in all, before the page says that it does not go now. */
export const COME_IN_MS = 10_000
/** What stays open is asked about again this often. */
export const RECHECK_MS = 10_000
/** An answer of the app begins within this time. */
export const ANSWER_MS = 120_000
/** Bytes are counted in steps, so that a stream of small pieces costs nothing. */
const COUNT_STEP = 1024 * 1024
/** The host that the visitor asked for, from the edge in front of us; believed only when only the edge can reach us (`PLATFORM_EDGE_SECRET`). */
export const PREVIEW_HOST_HEADER = 'x-nexgile-preview-host'

/** Who may start the app of an address again: whoever may use what runs in the workspace. */
const startsApps = (place: PersonPlace | null): boolean => mayThere(place, 'cowork.browser.use')

export interface Visitor {
  orgId: string
  preview: PreviewRow
  /** Null: somebody who came with the password. */
  person: { id: string; name: string } | null
  /** What they are in the workspace; null for a guest and for somebody who only has the address. */
  place: PersonPlace | null
  /** Where the app runs. */
  app: AppPlace
  /** Null: nobody knows their name any more. */
  ownerName: string | null
  /** Null: a guest has no account that could say it. */
  languages: StoredLanguages | null
  /** The language in which the organisation begins for whoever chose none. */
  standard: AppLanguageCode | null
  session: (Pick<SessionTimes, 'lastSeenAt' | 'absoluteExpiresAt'> & { id: string; provider: string | null }) | null
}

export interface DoorMeta {
  requestId: string
  clientIp: string
  /** The connection may stay without a byte for so many seconds; 0: as long as it likes. */
  allowSilence(seconds: number): void
}

export interface DoorOf {
  deps: Pick<AppDeps, 'addressLists' | 'auditSink' | 'authorizer' | 'config' | 'db' | 'keys' | 'logger' | 'now' | 'rateLimitStore' | 'runnerCalls' | 'runners'> & { metrics: Pick<AppDeps['metrics'], 'registry'> }
  previews: PreviewsConfig
  isOn(orgId: string, kind: PreviewSort): boolean
  /** Whether the app speaks other languages for somebody (EVR-5). */
  speaks: Speaks
  /** The editor behind an address of the kind `editor` (SHW-6, modules/web-editor). */
  editors: {
    /** Starts the person's own one, and says how far it is; null: the runner did not say. */
    start(of: { orgId: string; workspaceId: string; userId: string }): Promise<WebEditorStatus | null>
    /** The person may not have it any more. */
    end(of: { orgId: string; workspaceId: string; userId: string }): Promise<void>
  }
  /** Tests do not wait so long. */
  recheckMs?: number
  answerMs?: number
  places?: Places
}

/** Where an app is, and what opens the way. */
export interface Way {
  /** `https://…:port`, without a slash at the end. */
  base: string
  token: string
}

/** The state of the code that an app shows. */
interface Code {
  branch: string | null
  commit: string | null
}

const decoded = (text: string): string | null => {
  try {
    return decodeURIComponent(text).slice(0, 300)
  } catch {
    return null
  }
}

/** Answers without a page of ours. */
const plain = (status: number, code: string, message: string): Response => Response.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } })
const redirect = (to: string, headers: Record<string, string> = {}): Response => new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers } })

/** A service worker of the app, in the browser of a person who may not see it any more, is replaced by one that goes away. */
const GOODBYE_WORKER = "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>e.waitUntil(self.registration.unregister()));"

/** What is known of a pass counts for the address it was shown from. */
const keyOf = (name: string, pass: string, { address }: CameFrom): string => `${name}:${pass}:${address ? writeAddress(address) : ''}`

export class PreviewsDoor {
  readonly metrics: PreviewMetrics
  private readonly known = new Map<string, { at: number; visitor: Promise<Visitor | null>; previewId?: string; workspaceId?: string }>()
  private readonly ways = new Map<string, { at: number; to: string; way: Promise<Way | null> }>()
  private readonly names = new Map<string, { until: number; token: Promise<string> }>()
  readonly places: Places
  private readonly comments: PreviewComments
  /** The branch and the commit that each app showed last. */
  private readonly shown = new Map<string, Code>()
  private readonly cookie: string
  private readonly requests: SharedCount
  private readonly bytes: SharedCount
  private readonly tlsCa: () => string | null
  private readonly starting: Starting
  /** What to do when a preview changed, by its id: what is open looks again. */
  private readonly watching = new Map<string, { workspaceId: string; looks: Set<() => void> }>()
  private subscription: Promise<Array<{ unlisten(): Promise<void> }> | null> | null = null

  constructor(readonly o: DoorOf) {
    const { deps, previews } = o
    this.metrics = createPreviewMetrics(deps.metrics.registry)
    this.cookie = `${previews.address.protocol === 'https:' ? '__Host-' : ''}nexgile_preview`
    this.places = o.places ?? new Places()
    this.starting = new Starting(deps)
    this.comments = new PreviewComments(this)
    this.requests = new SharedCount('previews:requests', deps.rateLimitStore, deps.now, PREVIEW_REQUESTS)
    this.bytes = new SharedCount('previews:bytes', deps.rateLimitStore, deps.now, PREVIEW_BYTES)
    this.tlsCa = caFileReader(deps.config.runners.tlsCaFile, () => new Error('RUNNER_TLS_CA_FILE cannot be read'))
  }

  /** Hears of changes that other copies of the platform make. Without it they hold a few seconds later (`KNOWN_MS`, `RECHECK_MS`). */
  listen(): Promise<unknown> {
    const { db, logger } = this.o.deps
    const onListen = () => this.known.clear()
    this.subscription ??= Promise.all([
      db.listen(PREVIEW_CHANGED_CHANNEL, (id) => this.changed(id), { onListen }),
      db.listen(WORKSPACE_ACCESS_CHANNEL, (payload) => this.placeChanged(payload), { onListen }),
    ]).catch((err: unknown) => {
      logger.warn('The door of the previews cannot listen for changes; it asks again instead', { event: 'preview_listen_failed', err })
      return null
    })
    return this.subscription
  }

  async close(): Promise<void> {
    await Promise.all(((await this.subscription) ?? []).map((one) => one.unlisten().catch(() => {})))
  }

  /** Somebody ended or changed it: nothing that is known of it counts any more, and what is open is looked at now. */
  changed(id: string): void {
    this.ways.delete(id)
    for (const [key, { previewId }] of this.known) if (previewId === undefined || previewId === id) this.known.delete(key)
    for (const look of [...(this.watching.get(id)?.looks ?? [])]) look()
  }

  /** Somebody's place in a workspace was given, changed or taken away: what is known of whoever visits its previews counts no more, and what is open there is looked at now. */
  private placeChanged(payload: string): void {
    let workspaceId: unknown
    try {
      workspaceId = (JSON.parse(payload) as { workspace_id?: unknown }).workspace_id
    } catch {
      return
    }
    for (const [key, { workspaceId: of }] of this.known) if (of === undefined || of === workspaceId) this.known.delete(key)
    for (const { workspaceId: of, looks } of [...this.watching.values()]) if (of === workspaceId) for (const look of [...looks]) look()
  }

  /** Calls `look` every few seconds, when the preview changed, and when somebody's place in its workspace did; what it gives back ends that. */
  watch({ id, workspaceId }: Pick<PreviewRow, 'id' | 'workspaceId'>, look: () => void): () => void {
    const mine = this.watching.get(id) ?? { workspaceId, looks: new Set() }
    this.watching.set(id, mine)
    mine.looks.add(look)
    const timer = setInterval(look, this.recheckMs)
    return () => {
      clearInterval(timer)
      mine.looks.delete(look)
      if (mine.looks.size === 0 && this.watching.get(id) === mine) this.watching.delete(id)
    }
  }

  /** A page of ours, or its code for a script that asked. In a frame, whoever has no pass gets the same for every name. */
  private page(request: Request, page: DoorPage, visitor?: Pick<Visitor, 'preview'>): Response {
    return isFramed(request) && (visitor === undefined || visitor.preview.kind === 'web_editor') ? framedPage(page, this.o.deps.config.publicOrigin) : doorPage(request, page)
  }

  /** In which language the door speaks to a visitor. Who has no account is asked in the language of their browser. */
  languageOf(request: Pick<Request, 'headers'>, visitor?: Visitor): AppLanguageCode {
    const browser = () => bestLanguage((request.headers.get('accept-language') ?? '').slice(0, 500).split(',').map((one) => one.split(';')[0]!.trim()))
    return languageToWrite(this.o.speaks, { ...(visitor && { orgId: visitor.orgId, userId: visitor.person?.id ?? null }) }, visitor?.languages ?? { language: null, browser_language: browser() }, visitor?.standard ?? null)
  }

  private pages = (request: Pick<Request, 'headers'>, visitor?: Visitor) => pagesIn(this.languageOf(request, visitor))

  get passCookie(): string {
    return this.cookie
  }

  get recheckMs(): number {
    return this.o.recheckMs ?? RECHECK_MS
  }

  /** The name of the preview a request is for; null: it is for another host. An empty text: no preview can have it. */
  nameOf(request: Pick<Request, 'headers' | 'url'>): string | null {
    const { config } = this.o.deps
    const told = showsEdgeSecret(request, config.edgeSecrets) ? request.headers.get(PREVIEW_HOST_HEADER) : null
    return previewNameOf(this.o.previews, told ?? request.headers.get('host') ?? new URL(request.url).host)
  }

  async answer(request: Request, name: string, meta: DoorMeta): Promise<Response> {
    const url = new URL(request.url)
    try {
      if (name === COMMENT_HOST) return await this.comments.answer(request, url, meta)
      if (url.pathname.startsWith(`${PREVIEW_PATHS}/`) || url.pathname === PREVIEW_PATHS) return await this.own(request, url, name, meta)
      const came = await asOneRequest(COME_IN_MS, () => this.comeIn(request, url, name, meta, 'http'))
      if (came instanceof Response) return came
      return await this.pass(request, url, came.visitor, came.pass, meta)
    } catch (err) {
      return this.notNow(request, 'http', err, meta)
    }
  }

  /** Without the database nobody can know who may come in, so nobody does. */
  notNow(request: Request, kind: PreviewKind, err: unknown, meta: Pick<DoorMeta, 'requestId'>): Response {
    if (!isDbUnavailable(err)) throw err
    this.metrics.requests.inc({ kind, result: 'not_now' })
    this.o.deps.logger.warn('A preview could not be opened without the database', { event: 'preview_no_database', request_id: meta.requestId, reason: err.reason, query: err.queryName })
    return this.page(request, this.pages(request).notNow())
  }

  // ── who it is ──────────────────────────────────────────────────────────────

  /** From where somebody comes; an organisation may have a list of its addresses (CTL-4). */
  from(request: Request, meta: Pick<DoorMeta, 'clientIp'>): CameFrom {
    return fromRequest(request, meta.clientIp, this.o.deps.config.trustProxyHops)
  }

  /** The visitor, when this request goes on to the app; else the answer it gets here. */
  async comeIn(request: Request, url: URL, name: string, meta: DoorMeta, kind: PreviewKind): Promise<Response | { visitor: Visitor; pass: string; from: CameFrom }> {
    const { deps } = this.o
    const refused = (result: PreviewResult, answer: Response): Response => {
      this.metrics.requests.inc({ kind, result })
      return answer
    }
    if (name === '') return refused('signed_out', this.signIn(request, url, name))
    // Our web app shows a person's own editor in a frame; whether this name is one, nobody knows before the pass
    const isElsewhere = isFromElsewhere(request, previewOrigin(this.o.previews, name))
    if (isElsewhere && (!isFramed(request) || request.headers.has('origin'))) return refused('elsewhere', this.page(request, this.pages(request).elsewhere()))
    const pass = readCookie(request.headers.get('cookie'), this.cookie)
    const from = this.from(request, meta)
    if (pass === null || !this.isKnown(name, pass, from)) {
      const wait = await this.lookUps(meta)
      if (wait !== null) return refused('limit', this.page(request, this.pages(request).tooMany(wait)))
    }
    const visitor = pass === null ? null : await this.visitor(name, pass, from)
    if (!visitor || pass === null) return refused('signed_out', this.signIn(request, url, name))
    if (isElsewhere && visitor.preview.kind !== 'web_editor') return refused('elsewhere', this.page(request, this.pages(request, visitor).elsewhere(), visitor))
    const wait = await this.requests.take(visitor.preview.id, 1)
    if (wait !== null) return refused('limit', this.page(request, this.pages(request, visitor).tooMany(wait), visitor))
    const full = await this.bytes.take(visitor.preview.id, 0)
    if (full !== null) return refused('limit', this.page(request, this.pages(request, visitor).usedUp(full), visitor))
    await this.touch(visitor).catch((err) => deps.logger.warn('The use of a session was not written down', { event: 'preview_touch_failed', err }))
    return { visitor, pass, from }
  }

  /** Counted by network address: whoever is not known yet. Null: go on. */
  async lookUps(meta: DoorMeta): Promise<number | null> {
    const { allowed, resetAt } = await this.o.deps.rateLimitStore.hit(`previews:ip:${networkOf(meta.clientIp)}`, PREVIEW_LOOK_UPS.limit, PREVIEW_LOOK_UPS.windowSeconds)
    return allowed ? null : Math.max(1, Math.ceil((resetAt - this.o.deps.now()) / 1000))
  }

  private isKnown(name: string, pass: string, from: CameFrom): boolean {
    const before = this.known.get(keyOf(name, pass, from))
    const at = this.o.deps.now()
    return before !== undefined && at - before.at < KNOWN_MS && at >= before.at
  }

  /** Null: this pass opens nothing (any more), or nothing from there. */
  async visitor(name: string, pass: string, from: CameFrom): Promise<Visitor | null> {
    const key = keyOf(name, pass, from)
    let found = this.isKnown(name, pass, from) ? this.known.get(key)! : undefined
    if (!found) {
      if (this.known.size >= MOST_KNOWN) this.known.clear()
      const visitor = this.lookUp(name, hashOfPass(pass), from)
      const mine: { at: number; visitor: Promise<Visitor | null>; previewId?: string; workspaceId?: string } = found = { at: this.o.deps.now(), visitor }
      this.known.set(key, mine)
      // Only a good answer is kept
      visitor.then((one) => { if (one) [mine.previewId, mine.workspaceId] = [one.preview.id, one.preview.workspaceId]; else if (this.known.get(key) === mine) this.known.delete(key) }, () => { if (this.known.get(key) === mine) this.known.delete(key) })
    }
    const visitor = await found.visitor
    return visitor && this.o.isOn(visitor.orgId, visitor.preview.kind) && !this.isOutside(visitor, from) ? visitor : null
  }

  /** The list of addresses may have changed since the visitor was looked up, and a guest is nobody whom `authorize()` knows. */
  private isOutside({ orgId, person, session }: Visitor, from: CameFrom): boolean {
    const { addressLists } = this.o.deps
    if (!person || !session) return addressLists.strangerOutside(from, orgId)
    return addressLists.outside(comesFrom({ kind: 'user', userId: person.id, sessionId: session.id, identityProviderId: session.provider }, from), orgId)
  }

  /** The same for somebody who shows only the hash of their pass, asked anew. */
  async visitorOfHash(name: string, hash: Uint8Array, from: CameFrom): Promise<Visitor | null> {
    const visitor = await this.lookUp(name, hash, from)
    return visitor && !this.isOutside(visitor, from) ? visitor : null
  }

  private async lookUp(name: string, hash: Uint8Array, from: CameFrom): Promise<Visitor | null> {
    const { deps, isOn } = this.o
    const at = deps.now()
    const { row, guest } = await deps.db.system('previews.door', async (tx) => {
      const row = await readPass(tx, name, hash, new Date(at))
      return { row, guest: row ? null : await readGuestPass(tx, name, hash, new Date(at)) }
    }, { name: 'previews.pass' })
    if (guest) return this.lookUpGuest(guest, at)
    if (!row || sessionState(row, at) !== 'active' || !isOn(row.orgId, row.kind)) return null
    const person = comesFrom({ kind: 'user', userId: row.userId, sessionId: row.sessionId, identityProviderId: row.provider } as const, from)
    const answer = await deps.authorizer.inOrg(person, 'workspace.list', { orgId: row.orgId }, async ({ tx, standing }) => {
      const visit = await readVisit(tx, row.previewId, { userId: row.userId, who: standing }, new Date(at))
      if (visit?.gone && visit.preview.endedAt === null) await endPreview(deps.auditSink, tx, visit.preview.id, new Date(at), visit.gone, { actor: { type: 'system', id: 'previews.door' } })
      return visit
    }, { name: 'previews.door' })
    if (answer.allowed && answer.value?.gone && answer.value.preview.kind === 'web_editor' && answer.value.preview.endedAt === null) {
      this.o.editors.end({ orgId: row.orgId, workspaceId: answer.value.preview.workspaceId, userId: row.userId }).catch((err: unknown) => deps.logger.warn('An editor of somebody who may not have it any more was not ended', { event: 'web_editor_not_ended', org_id: row.orgId, err }))
    }
    if (!answer.allowed || !answer.value?.mayOpen) return null
    const { preview, place, app, ownerName, standard } = answer.value
    const { lastSeenAt, absoluteExpiresAt } = row
    return { orgId: row.orgId, preview, person: { id: row.userId, name: row.name?.trim().slice(0, 200) || 'Somebody' }, place, app, ownerName: ownerName?.trim() || null, languages: { language: row.language, browser_language: row.browser_language }, standard: knownLanguage(standard), session: { id: row.sessionId, provider: row.provider, lastSeenAt, absoluteExpiresAt } }
  }

  private async lookUpGuest({ orgId, previewId }: { orgId: string; previewId: string }, at: number): Promise<Visitor | null> {
    const { deps, isOn } = this.o
    if (!isOn(orgId, 'app')) return null
    const visit = await deps.db.withOrg(orgId, (tx) => readVisit(tx, previewId, null, new Date(at)), { name: 'previews.door_guest' })
    if (!visit?.mayOpen) return null
    return { orgId, preview: visit.preview, person: null, place: null, app: visit.app, ownerName: visit.ownerName?.trim() || null, languages: null, standard: knownLanguage(visit.standard), session: null }
  }

  /** Whoever works with a preview works with the platform: their session does not end meanwhile. */
  private async touch({ session, person }: Visitor): Promise<void> {
    if (!session || !person) return
    const { deps } = this.o
    const at = deps.now()
    if (!shouldTouch(session.lastSeenAt, at)) return
    session.lastSeenAt = new Date(at)
    const idle = nextIdleExpiry(deps.config.identity, session.absoluteExpiresAt, at)
    await deps.db.withUser(person.id, (tx) => tx.named('previews.touch')`update user_sessions set last_seen_at = ${session.lastSeenAt}, idle_expires_at = ${idle} where id = ${session.id} and revoked_at is null`, { name: 'previews.touch' })
  }

  /** The same for every name. A person is sent to sign in; a page that asks for data hears that it cannot. */
  private signIn(request: Request, url: URL, name: string): Response {
    if (request.headers.get('service-worker') === 'script') return new Response(GOODBYE_WORKER, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } })
    if (isFramed(request)) return this.page(request, this.pages(request).signedOut())
    if (!isPage(request)) return plain(401, 'not_signed_in', 'Open this preview again to sign in.')
    const to = `${url.pathname}${url.search}`
    return redirect(`${this.o.deps.config.publicOrigin}/previews/${name || 'none'}${to === '/' || to.length > 2_000 ? '' : `?${new URLSearchParams({ to })}`}`)
  }

  // ── our own paths ──────────────────────────────────────────────────────────

  private async own(request: Request, url: URL, name: string, meta: DoorMeta): Promise<Response> {
    this.metrics.requests.inc({ kind: 'http', result: 'own' })
    const { deps } = this.o
    if (request.method === 'GET' && url.pathname === BAR_SCRIPT) return barScriptAnswer()
    if (request.method === 'GET' && url.pathname === FRAME_SCRIPT) return frameScriptAnswer(deps.config.publicOrigin)
    if (request.method === 'GET' && url.pathname === `${PREVIEW_PATHS}/live` && name !== '') return this.live(request, name, meta)
    const wait = await this.lookUps(meta)
    if (wait !== null) return this.page(request, this.pages(request).tooMany(wait))
    if (request.method === 'GET' && url.pathname === `${PREVIEW_PATHS}/comment` && name !== '') return this.commentFrame(request, url, name, meta)
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (url.pathname === `${PREVIEW_PATHS}/enter` && request.method === 'GET' && name !== '') return this.enter(request, url, name, meta)
      if (url.pathname === `${PREVIEW_PATHS}/entered` && name !== '') {
        const pass = readCookie(request.headers.get('cookie'), this.cookie)
        // The code is used up, so without the cookie this would go round for ever
        return pass === null ? this.page(request, this.pages(request).noCookies()) : redirect(pathIn(url.searchParams.get('to')))
      }
      if (url.pathname === `${PREVIEW_PATHS}/keys.json`) return Response.json(await deps.keys.signing.jwks(), { headers: { 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } })
    }
    if (request.method === 'POST' && url.pathname === `${PREVIEW_PATHS}/again` && name !== '') return this.startAgain(request, url, name, meta)
    return plain(404, 'not_found', 'There is nothing here.')
  }

  /**
   * What the bar asks every few seconds: what the app shows now, and whether this visitor may still see it. It wakes nothing, and a page that somebody
   * left open does not keep their session alive.
   */
  private async live(request: Request, name: string, meta: DoorMeta): Promise<Response> {
    const say = (status: number, body: object): Response => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } })
    const pass = isFromElsewhere(request, previewOrigin(this.o.previews, name)) ? null : readCookie(request.headers.get('cookie'), this.cookie)
    if (pass === null) return say(401, { nexgile: 'over' })
    const from = this.from(request, meta)
    if (!this.known.has(keyOf(name, pass, from)) && (await this.lookUps(meta)) !== null) return say(429, { nexgile: 'later' })
    const visitor = await this.visitor(name, pass, from)
    if (!visitor) return say(401, { nexgile: 'over' })
    return say(200, { nexgile: 'open', ...(this.shown.get(visitor.preview.id) ?? { branch: null, commit: null }), until: visitor.preview.expiresAt.toISOString() })
  }

  /** The way to the frame in which this visitor writes. Only a frame gets it: a script of the app would see where it leads. */
  private async commentFrame(request: Request, url: URL, name: string, meta: DoorMeta): Promise<Response> {
    const isOurFrame = request.headers.get('sec-fetch-dest') === 'iframe' && request.headers.get('sec-fetch-site') === 'same-origin'
    const pass = readCookie(request.headers.get('cookie'), this.cookie)
    const visitor = isOurFrame && pass !== null ? await this.visitor(name, pass, this.from(request, meta)) : null
    return visitor && pass !== null ? this.comments.enter(request, url, name, hashOfPass(pass), visitor) : plain(isOurFrame ? 401 : 403, isOurFrame ? 'not_signed_in' : 'forbidden', 'This cannot be opened by itself.')
  }

  /** A code for a pass. */
  private async enter(request: Request, url: URL, name: string, meta: DoorMeta): Promise<Response> {
    const { deps } = this.o
    const at = new Date(deps.now())
    const code = url.searchParams.get('code') ?? ''
    const before = readCookie(request.headers.get('cookie'), this.cookie)
    const next = newPass()
    const used = await deps.db.system('previews.door', async (tx) => {
      const row = await takeCode(tx, name, hashOfPass(code), at)
      if (!row) {
        const guest = await takeGuestCode(tx, name, hashOfPass(code), at)
        if (!guest) return null
        await insertGuestPass(tx, guest.orgId, { previewId: guest.previewId, hash: hashOfPass(next), kind: 'pass', at, expiresAt: guest.expiresAt })
        // Nobody knows whether it is the same person, except that this browser was here with the password before
        return { expiresAt: guest.expiresAt, kind: 'app' as const, isSamePerson: before !== null && (await readGuestPass(tx, name, hashOfPass(before), at)) !== null }
      }
      await insertPass(tx, row.orgId, { previewId: row.previewId, hash: hashOfPass(next), kind: 'pass', userId: row.userId, sessionId: row.sessionId, at, expiresAt: row.expiresAt })
      const last = before === null ? null : await readPass(tx, name, hashOfPass(before), at)
      return { expiresAt: row.expiresAt, kind: row.kind, isSamePerson: last?.userId === row.userId }
    }, { name: 'previews.enter' })
    const to = pathIn(url.searchParams.get('to'))
    // Used before, such as after "Back": whoever has a pass goes on with it, everybody else asks for a new code
    if (!used) {
      if (before !== null && (await this.visitor(name, before, this.from(request, meta)))) return redirect(to)
      return isFramed(request) ? this.page(request, this.pages(request).signedOut()) : redirect(`${deps.config.publicOrigin}/previews/${name}${to === '/' ? '' : `?${new URLSearchParams({ to })}`}`)
    }
    const headers = new Headers({ location: `${PREVIEW_PATHS}/entered?${new URLSearchParams({ to })}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    headers.append('set-cookie', this.cookieLine(this.cookie, next, (used.expiresAt.getTime() - at.getTime()) / 1000, used.kind === 'web_editor' && isFramed(request)))
    // An editor's address is one person's from its first day: what is kept there, such as which files are open, is theirs
    if (!used.isSamePerson && used.kind !== 'web_editor') {
      // Somebody else may have used the app in this browser: what it kept of them goes
      headers.set('clear-site-data', '"storage"')
      for (const theirs of namesOfCookies(request.headers.get('cookie'))) if (theirs !== this.cookie) headers.append('set-cookie', this.cookieLine(theirs, '', 0))
    }
    return new Response(null, { status: 303, headers })
  }

  /** `isInFrame`: it counts in frames of our web app alone. A browser takes that only as `Secure`, which `http://…localhost` is to it. */
  private cookieLine = (name: string, value: string, seconds: number, isInFrame = false): string =>
    [`${name}=${value}`, 'Path=/', `Max-Age=${Math.floor(seconds)}`, 'HttpOnly', ...(isInFrame ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax', ...(this.o.previews.address.protocol === 'https:' ? ['Secure'] : [])])].join('; ')

  // ── the way to the app ─────────────────────────────────────────────────────

  /** Null: the workspace does not run. `fresh`: do not believe what is known. */
  async wayTo({ orgId, preview, app }: Visitor, fresh = false): Promise<Way | null> {
    const at = this.o.deps.now()
    const before = this.ways.get(preview.id)
    if (!fresh && before?.to === app.workspaceId && at - before.at < KNOWN_MS && at >= before.at) return before.way
    if (this.ways.size >= MOST_KNOWN) this.ways.clear()
    const mine = { at, to: app.workspaceId, way: this.lookForWay(orgId, preview, app.workspaceId) }
    this.ways.set(preview.id, mine)
    const forget = () => { if (this.ways.get(preview.id) === mine) this.ways.delete(preview.id) }
    mine.way.then((way) => way ?? forget(), forget)
    return mine.way
  }

  private async lookForWay(orgId: string, preview: PreviewRow, workspaceId: string): Promise<Way | null> {
    const { deps } = this.o
    const running = await deps.runners.runningEndpoint(orgId, workspaceId)
    if (!running) return null
    return { base: baseOf(running), token: await this.callToken(orgId, preview, workspaceId, running) }
  }

  private callToken(orgId: string, preview: PreviewRow, workspaceId: string, running: RunningRunner): Promise<string> {
    const { deps } = this.o
    const iat = Math.floor(deps.keys.runnerClock.now() / 1000)
    const claims: PreviewCallClaims = {
      iss: deps.config.publicOrigin, aud: `nexgile-runner:${workspaceId}`, sub: preview.id, org: orgId, ws: workspaceId, rid: running.runnerInstanceId, scope: 'preview',
      port: preview.port, owner: preview.appOwner, ...(preview.sessionId !== null && { chat: preview.sessionId }), ...(preview.kind === 'web_editor' && preview.createdBy !== null && { person: preview.createdBy }), jti: randomUUID(), iat, exp: iat + PREVIEW_CALL_MAX_LIFETIME_SECONDS,
    }
    return deps.keys.signing.sign(claims, { typ: PREVIEW_CALL_TOKEN_TYP, maxLifetimeSeconds: PREVIEW_CALL_MAX_LIFETIME_SECONDS })
  }

  /** The visitor's name for an app that may know it. */
  private visitorName(preview: PreviewRow, person: NonNullable<Visitor['person']>): Promise<string> {
    const key = `${preview.id}:${person.id}`
    const at = this.o.deps.now()
    let known = this.names.get(key)
    if (!known || known.until <= at) {
      if (this.names.size >= MOST_KNOWN) this.names.clear()
      const token = signVisitor(this.o.deps.keys.signing, { issuer: this.o.deps.config.publicOrigin, origin: previewOrigin(this.o.previews, preview.name), previewId: preview.id, person })
      this.names.set(key, known = { until: at + (VISITOR_TOKEN_SECONDS / 2) * 1000, token })
      token.catch(() => this.names.delete(key))
    }
    return known.token
  }

  async headersFor(request: Request, visitor: Visitor, way: Way, kind: PreviewKind): Promise<Headers> {
    const { preview, person } = visitor
    return toApp(request.headers, { origin: previewOrigin(this.o.previews, preview.name), port: preview.port, passCookie: this.cookie, token: way.token, ...(preview.namesVisitors && person !== null && { visitor: await this.visitorName(preview, person) }) }, kind)
  }

  /** What Bun's own `fetch` and `WebSocket` need to reach a runner. */
  connectOptions(base: string): { tls?: { ca: string; rejectUnauthorized: true }; proxy?: string } {
    const ca = base.startsWith('https:') ? this.tlsCa() : null
    return { ...(ca !== null && { tls: { ca, rejectUnauthorized: true as const } }), ...proxyTo(base, this.o.deps.config.runners.dialProxy) }
  }

  /** Notes that something is open now; what it gives back says that it is over. */
  isOpen(kind: PreviewKind, place: () => void): () => void {
    this.metrics.open.inc({ kind })
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      this.metrics.open.dec({ kind })
      place()
    }
  }

  /** Null: counted. Else the preview sent all that it may today. */
  countBytes(previewId: string, bytes: number, direction: 'up' | 'down'): Promise<number | null> {
    this.metrics.bytes.inc({ direction }, bytes)
    return this.bytes.take(previewId, bytes)
  }

  private async pass(request: Request, url: URL, visitor: Visitor, pass: string, meta: DoorMeta): Promise<Response> {
    const { preview } = visitor
    const done = (result: PreviewResult, answer: Response): Response => {
      this.metrics.requests.inc({ kind: 'http', result })
      return answer
    }
    if (!/^[A-Z]{1,20}$/.test(request.method) || ['CONNECT', 'TRACE', 'TRACK'].includes(request.method)) return done('own', plain(405, 'method_not_allowed', 'This cannot be asked here.'))
    const from = this.from(request, meta)
    const started = performance.now()
    const place = this.places.take(preview.id) ?? (await this.places.wait(preview.id, request.signal))
    if (!place) return done('busy', this.page(request, this.pages(request, visitor).busy(), visitor))
    const giveBack = this.isOpen('http', place)
    const ending = new AbortController()
    const late = setTimeout(() => ending.abort(new Error('late')), this.o.answerMs ?? ANSWER_MS)
    meta.allowSilence(Math.min(255, Math.ceil(ANSWER_MS / 1000) + 10))
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    const isEditor = preview.kind === 'web_editor'
    const isWhole = !isEditor && isDocument(request)
    const up = isRead || request.body === null ? undefined : this.counted(request.body, preview.id, 'up', () => {})
    let answer: Response | null = null
    let way: Way | null
    try {
      way = await this.wayTo(visitor)
      for (let round = 0; way !== null; round++) {
        try {
          const headers = await this.headersFor(request, visitor, way, 'http')
          if (isWhole) askWhole(headers)
          answer = await fetch(`${way.base}${PREVIEW_CALL_PREFIX}${url.pathname}${url.search}`, {
            method: request.method, headers, body: up, redirect: 'manual', decompress: false,
            signal: AbortSignal.any([request.signal, ending.signal]),
            // On a connection that was used before, a request can go wrong after the app got it. What changes something is never sent twice.
            keepalive: isRead, ...this.connectOptions(way.base),
          } as RequestInit)
          if (answer.headers.has(NOT_REACHED_HEADER) && !answer.headers.has(PREVIEW_CALL_RESULT_HEADER)) throw new Error("the customer's machine with this workspace is away, or its runner is")
          break
        } catch (err) {
          if (request.signal.aborted || ending.signal.aborted || round > 0 || !isRead) throw err
          // The workspace may have started anew somewhere else
          way = await this.wayTo(visitor, true)
        }
      }
    } catch (err) {
      giveBack()
      if (request.signal.aborted) return done('cancelled', new Response(null, { status: 499 }))
      if (isDbUnavailable(err)) throw err
      this.ways.delete(preview.id)
      this.o.deps.logger.info('An app behind a preview address could not be reached', { event: 'preview_no_connection', preview_id: preview.id, org_id: visitor.orgId, workspace_id: preview.workspaceId, late: ending.signal.aborted, err: ending.signal.aborted ? undefined : err })
      return done('no_answer', this.page(request, ending.signal.aborted ? this.pages(request, visitor).noAnswer(preview.port) : this.pages(request, visitor).noConnection(), visitor))
    } finally {
      clearTimeout(late)
    }
    if (!answer || way === null) {
      giveBack()
      // Stopped, or deleted, a moment ago: what is known of it is from before
      this.forget(preview)
      const still = await this.visitor(preview.name, pass, from)
      return still ? done('asleep', await this.asleep(request, still, meta)) : done('signed_out', this.signIn(request, url, preview.name))
    }
    const result = answer.headers.get(PREVIEW_CALL_RESULT_HEADER)
    if (result !== PREVIEW_CALL_FROM_APP) {
      giveBack()
      await answer.body?.cancel().catch(() => {})
      return this.problem(request, url, visitor, isPreviewCallProblem(result) ? result : 'no_answer', done, meta)
    }
    this.metrics.seconds.observe({}, (performance.now() - started) / 1000)
    const origin = previewOrigin(this.o.previews, preview.name)
    const headers = toVisitor(answer.headers, { origin, port: preview.port, passCookie: this.cookie })
    if (isEditor) editorHeaders(headers, { origin, app: this.o.deps.config.publicOrigin })
    const code = this.showsNow(preview.id, answer.headers)
    const bar = isWhole && answer.body !== null && takesBar(answer) ? { nonce: newNonce(), origin, frame: visitor.person !== null && preview.sessionId !== null ? this.comments.origin : null } : null
    if (bar) headersWithBar(headers, bar)
    if (!answer.body || request.method === 'HEAD') {
      giveBack()
      return done('app', new Response(null, { status: answer.status, headers }))
    }
    // The app decides how long it takes between two pieces, and the runner ends what is silent for ten minutes
    meta.allowSilence(0)
    const unwatch = this.watch(preview, () => {
      this.visitor(preview.name, pass, from).then((still) => { if (!still) ending.abort(new Error('ended')) }, () => {})
    })
    const over = () => {
      unwatch()
      giveBack()
    }
    const body = this.counted(answer.body, preview.id, 'down', over)
    if (!bar) return done('app', new Response(body, { status: answer.status, headers }))
    const about = {
      maker: preview.createdByName?.trim().slice(0, 200) || visitor.ownerName, ...code, until: preview.expiresAt.toISOString(), gone: `${this.o.deps.config.publicOrigin}/previews/${preview.name}`,
      comments: bar.frame === null ? null : { origin: bar.frame }, ...barWords(this.languageOf(request, visitor)),
    }
    return done('app', new Response(pageWithBar(body, about, bar), { status: answer.status, headers }))
  }

  /** The branch and the commit as the runner told them with an answer; without them, what is known from before. */
  private showsNow(previewId: string, headers: Headers): Code {
    const commit = headers.get(PREVIEW_CALL_COMMIT_HEADER)
    if (commit === null || !/^[0-9a-f]{40,64}$/.test(commit)) return this.shown.get(previewId) ?? { branch: null, commit: null }
    const said = headers.get(PREVIEW_CALL_BRANCH_HEADER)
    const now: Code = { branch: said === null ? null : decoded(said), commit }
    if (this.shown.size >= MOST_KNOWN) this.shown.clear()
    this.shown.set(previewId, now)
    return now
  }

  /** The same bytes, counted. When there may be no more of them today, it breaks off. */
  private counted(body: ReadableStream<Uint8Array>, previewId: string, direction: 'up' | 'down', over: () => void): ReadableStream<Uint8Array> {
    const reader = body.getReader()
    let waiting = 0
    const count = (): Promise<number | null> => {
      const bytes = waiting
      waiting = 0
      return bytes === 0 ? Promise.resolve(null) : this.countBytes(previewId, bytes, direction)
    }
    const end = () => {
      count().catch(() => {})
      over()
    }
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const { done, value } = await reader.read()
          if (done) {
            end()
            controller.close()
            return
          }
          waiting += value.byteLength
          if (waiting >= COUNT_STEP && (await count()) !== null) throw new Error('This preview sent as much as it may in one day')
          controller.enqueue(value)
        } catch (err) {
          end()
          reader.cancel(err).catch(() => {})
          controller.error(err)
        }
      },
      cancel: async (reason) => {
        end()
        await reader.cancel(reason).catch(() => {})
      },
    })
  }

  // ── when the app is not there ──────────────────────────────────────────────

  private async problem(request: Request, url: URL, visitor: Visitor, why: PreviewCallProblem, done: (result: PreviewResult, answer: Response) => Response, meta: DoorMeta): Promise<Response> {
    const { deps } = this.o
    const { preview } = visitor
    if (why === 'busy') return done('busy', this.page(request, this.pages(request, visitor).busy(), visitor))
    if (why === 'no_answer') return done('no_answer', this.page(request, this.pages(request, visitor).noAnswer(preview.port), visitor))
    if (preview.kind === 'web_editor' && why === 'no_listener') return done('no_listener', this.page(request, isPage(request) || isFramed(request) ? await this.editorStarts(request, visitor) : this.pages(request, visitor).editorStarts(null), visitor))
    if (why === 'no_listener') return done('no_listener', this.page(request, isPage(request) ? await this.startOf(request, visitor, pathIn(`${url.pathname}${url.search}`)) : await this.nothingThere(request, visitor)))
    if (why === 'thread_ended') {
      await deps.db.withOrg(visitor.orgId, (tx) => endPreview(deps.auditSink, tx, preview.id, new Date(deps.now()), 'chat_deleted', { actor: { type: 'system', id: 'previews.door' }, requestId: meta.requestId }), { name: 'previews.door_end' })
      this.forget(preview)
      return done('ended', this.signIn(request, url, preview.name))
    }
    // `off`: the runner heard of the switch first. `refused`: it does not know the key yet, or it is another one, or the time in the token was wrong (LST-4).
    this.ways.delete(preview.id)
    if (why === 'refused') await deps.keys.runnerClock.look()
    deps.logger.warn("A runner refused the previews door's token", { event: 'preview_refused', preview_id: preview.id, org_id: visitor.orgId, workspace_id: preview.workspaceId, reason: why })
    return done('no_answer', this.page(request, this.pages(request, visitor).noConnection(), visitor))
  }

  /** Somebody came to look, and the app does not run: it is started as it was before, and the page says how far it is. */
  private async startOf(request: Request, visitor: Visitor, to: string): Promise<DoorPage> {
    const { preview, place, app, ownerName, orgId } = visitor
    const pages = this.pages(request, visitor)
    const said = await this.starting.ask(orgId, preview, app.workspaceId)
    if (said === null || said.state === 'unknown') return this.nothingThere(request, visitor)
    if (said.state === 'gone') return pages.threadClosed(ownerName)
    if (said.state === 'running') return pages.appStarts({ seconds: 1, own: null })
    const own = place === null ? null : { command: said.command, output: said.output }
    if (said.state === 'starting') return pages.appStarts({ seconds: Math.max(1, Math.round((this.o.deps.now() - said.startedAt) / 1000)), own })
    return pages.appFailed({ why: said.why, exitCode: said.exitCode, port: preview.port, askName: ownerName, own: own && { ...own, to: startsApps(place) ? to : null } })
  }

  /** The same for a person's own editor: whoever opens it again after it ended gets it again, with what they had. */
  private async editorStarts(request: Request, visitor: Visitor): Promise<DoorPage> {
    const { orgId, preview, person } = visitor
    const pages = this.pages(request, visitor)
    const said = person === null ? null : await this.o.editors.start({ orgId, workspaceId: preview.workspaceId, userId: person.id })
    if (said === null) return pages.noConnection()
    return said.phase === 'failed' ? pages.editorFailed(said.problem ?? 'not_started') : pages.editorStarts(said.phase === 'fetching' ? said.percent : null)
  }

  /** **Start it again** on the page of an app that failed: for those who may change the workspace. */
  private async startAgain(request: Request, url: URL, name: string, meta: DoorMeta): Promise<Response> {
    const pass = readCookie(request.headers.get('cookie'), this.cookie)
    const visitor = pass === null || isFromElsewhere(request, previewOrigin(this.o.previews, name)) ? null : await this.visitor(name, pass, this.from(request, meta))
    if (!visitor || visitor.preview.kind === 'web_editor' || !startsApps(visitor.place)) return plain(403, 'forbidden', "Only the workspace's owner and its editors start an app again.")
    await this.starting.ask(visitor.orgId, visitor.preview, visitor.app.workspaceId, true)
    return redirect(pathIn(url.searchParams.get('to')))
  }

  private async nothingThere(request: Request, visitor: Visitor): Promise<DoorPage> {
    const { orgId, preview, place, ownerName } = visitor
    const { deps } = this.o
    const start = startsApps(place)
    const [org] = start ? await deps.db.withOrg(orgId, (tx) => tx.named('previews.org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`, { name: 'previews.org_slug' }) : []
    return this.pages(request, visitor).nothingThere(preview.port, { start, command: preview.command, workspaceUrl: `${deps.config.publicOrigin}/o/${org?.slug ?? ''}/agents/w/${preview.workspaceId}`, askName: ownerName })
  }

  /**
   * The workspace does not run. It wakes up for everybody who may open the preview, when they came to look: a page that asks again by itself, or its
   * pictures and data, wake nothing, so that a tab somebody forgot costs no money.
   */
  private async asleep(request: Request, visitor: Visitor, meta: DoorMeta): Promise<Response> {
    const { deps } = this.o
    const { preview, app, orgId, person } = visitor
    if (app.isWanted && app.state !== 'failed') return this.page(request, this.pages(request, visitor).starts(), visitor)
    const isOwnWill = request.headers.get('sec-fetch-user') === '?1' || (request.headers.get('sec-fetch-site') ?? 'none') !== 'same-origin'
    if (!isPage(request) || !isOwnWill) return this.page(request, this.pages(request, visitor).sleeps(`${previewOrigin(this.o.previews, preview.name)}/`), visitor)
    try {
      await deps.runners.wake(orgId, app.workspaceId, 'connect', { actor: person ? { type: 'user', id: person.id } : { type: 'system', id: 'previews.door' } })
    } catch (err) {
      if (!(err instanceof WorkspaceUnavailableError)) throw err
      deps.logger.info('A workspace was not woken for a preview', { event: 'preview_not_woken', preview_id: preview.id, org_id: orgId, workspace_id: app.workspaceId, request_id: meta.requestId, reason: err.reason })
      return this.page(request, this.pages(request, visitor).cannotWake(visitor.ownerName), visitor)
    }
    this.forget(preview)
    return this.page(request, this.pages(request, visitor).starts(), visitor)
  }

  /** What is known of it is asked again. */
  forget(preview: Pick<PreviewRow, 'id' | 'name'>): void {
    this.ways.delete(preview.id)
    for (const key of this.known.keys()) if (key.startsWith(`${preview.name}:`)) this.known.delete(key)
  }
}

/** The runner's WebSocket address is its HTTP address too. For a workspace on a customer's machine (MCH-9) the path before `/rpc` says which runner it is. */
export function baseOf({ endpoint }: Pick<RunningRunner, 'endpoint'>): string {
  const { origin, pathname } = new URL(endpoint.rpcUrl.replace(/^ws/, 'http'))
  return origin + pathname.replace(/\/(?:rpc)?$/, '')
}

const namesOfCookies = (header: string | null): string[] => [...new Set((header ?? '').split(';').map((one) => one.slice(0, Math.max(0, one.indexOf('='))).trim()).filter((name) => /^[A-Za-z0-9_.-]{1,100}$/.test(name)))]

/** A page of the app, and never another address. */
export function pathIn(to: string | null): string {
  if (to === null || !to.startsWith('/') || to.length > 8_000) return '/'
  const url = URL.parse(to, 'https://preview.invalid')
  if (url?.origin !== 'https://preview.invalid' || url.pathname.startsWith('//') || url.pathname === PREVIEW_PATHS || url.pathname.startsWith(`${PREVIEW_PATHS}/`)) return '/'
  return `${url.pathname}${url.search}${url.hash}`
}
