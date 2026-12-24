/**
 * The tab's session state (WEB-03 step 1): who is signed in, their organisations and the session's
 * current organisation, from `GET /api/v1/me` (PLT-03, PLT-04).
 *
 * - `me.get` runs the first time a page needs the session (a signed-in route, an auth page, `/`),
 *   again when the tab becomes visible and the last answer is older than 5 minutes, and after every
 *   organisation change. Pages that do not need it (the development runner, the not-found page)
 *   send nothing. Its `csrfToken` goes to the platform client and nowhere else (memory only).
 * - A 401 (`platform.ts`) clears the state; when the tab was signed in it posts
 *   `{ type: 'signed-out', ended: true }` on `BroadcastChannel('nexgile-session')` (a sign-out
 *   posts `{ type: 'signed-out' }`), and every tab that gets either clears its own. `ended` tells a
 *   session the platform ended from one the person signed out of: SPC-03 keeps the person's unsent
 *   spec edits for the first, to send once they sign in again. A signed-in route then goes to
 *   `/sign-in?returnTo=<its path and query>` (`SignedInRoute.tsx`); a public page stays where it is.
 * - A 401 `reauth_required` keeps the session: the tab shows `web.signIn.reauthRequired`, then goes
 *   to the answer's sign-in address. A 403 `sso_required` (PLT-18) does the same with
 *   `web.signIn.ssoRequired`, through the organisation's own identity provider, back to the page.
 * - A 403 `legal_not_accepted` (OPS-14: the person has not accepted the current terms, acceptable use policy and
 *   privacy notice, at their first sign-in or after a version that asks for it) on `me.get` or on any other call is
 *   state `legal`: signed in, and every page that needs the session shows the acceptance screen
 *   (`legal/AcceptScreen.tsx`) until the person accepts, which reads the session again.
 * - Any other failure of the first `me.get` is state `error` (the error screen with Retry, never the
 *   sign-in page); a failed refresh of a signed-in tab keeps what it had.
 * - Every way a signed-in tab's session ends (its own sign-out, another tab's, a 401) removes the
 *   workspace data the browser holds (`clearWorkspaceDataFromBrowser`, WEB-10 step 11); a sign-out
 *   waits for it before it leaves the page.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { Me, PlatformClient } from '@nexgile/platform-client'
import { leavePageOnPurpose } from '@nexgile/app-ui/shared/page-leave'
import { navigateShell } from './router'
import { platform, setLegalNotAcceptedHandler, setOrgSuspendedHandler, setSsoRequiredHandler, setUnauthorizedHandler } from './platform'
import { currentReturnTo, reauthBackTo, signInPathFor, ssoBackTo } from './return-to'
import { clearWorkspaceDataFromBrowser } from '../security/clear-browser-data'

export type Membership = Me['memberships'][number]

export interface ShellSession {
  user: Me['user']
  memberships: Me['memberships']
  currentOrgId: string | null
}

/** `legal`: signed in, but the legal documents must be accepted first (OPS-14). */
export type SessionState = 'loading' | 'signed-out' | 'signed-in' | 'legal' | 'error'

export interface SessionSnapshot {
  /** `idle` until a page first asks for the session. */
  state: SessionState | 'idle'
  session?: ShellSession
  /** The failure of the first `me.get` (state `error`). */
  error?: unknown
  /** Set while the tab waits to sign in again (`reauth_required`, or `sso_required` with `sso`). */
  reauth?: { signInUrl: string; sso?: boolean }
}

/** The message every tab of the browser gets when one of them is signed out. */
export const SESSION_CHANNEL = 'nexgile-session'
export const SIGNED_OUT_MESSAGE = { type: 'signed-out' } as const
/** The same for a session the platform ended (a 401): every tab signs out alike (see the file comment). */
export const SESSION_ENDED_MESSAGE = { type: 'signed-out', ended: true } as const

/** A refresh on `visibilitychange` happens when the last answer is older than this. */
export const REFRESH_AFTER_MS = 5 * 60_000
/** How long the reauth notice shows before the tab goes to sign in. */
export const REAUTH_NOTICE_MS = 1_500

interface ChannelLike {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  close?(): void
}

export interface SessionStoreDeps {
  client: Pick<PlatformClient, 'call' | 'setCsrfToken'>
  channel?: ChannelLike | null
  now?: () => number
  /** `location.assign` (tests record it). */
  assign?: (url: string) => void
  setTimeout?: (fn: () => void, ms: number) => unknown
  /** Logs a refresh that failed while signed in (kept, not shown). */
  warn?: (message: string, error: unknown) => void
  /** Removes the workspace data this browser holds when a session ends (default: WEB-10's). */
  clearBrowserData?: () => Promise<unknown>
  /** The page the tab shows, for a `reauth_required` that names none (default: the address bar's path and query). */
  pagePath?: () => string
}

export class SessionStore {
  private snap: SessionSnapshot = { state: 'idle' }
  private readonly listeners = new Set<() => void>()
  private loadedAt = 0
  private sequence = 0
  private first: Promise<void> | null = null
  /** The last clearing of browser data, which a sign-out waits for. */
  private clearing: Promise<unknown> = Promise.resolve()
  private readonly now: () => number
  private readonly assign: (url: string) => void
  private readonly later: (fn: () => void, ms: number) => unknown

  constructor(private readonly deps: SessionStoreDeps) {
    this.now = deps.now ?? (() => Date.now())
    // The app's own page load: the terminal does not ask "Leave site?" for it (page-leave.ts)
    this.assign = deps.assign ?? (url => leavePageOnPurpose(() => window.location.assign(url)))
    this.later = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
    deps.channel?.addEventListener('message', event => {
      if ((event.data as { type?: unknown } | null)?.type === SIGNED_OUT_MESSAGE.type) this.clear(false)
    })
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): SessionSnapshot => this.snap

  private set(next: SessionSnapshot): void {
    this.snap = next
    for (const listener of [...this.listeners]) listener()
  }

  /** Starts the first `me.get` once; later calls wait for it. */
  ensureLoaded(): Promise<void> {
    if (!this.first) this.first = this.refresh()
    return this.first
  }

  /** `me.get` now; only the latest call's answer is kept. */
  readonly refresh = async (): Promise<void> => {
    const mine = ++this.sequence
    if (this.snap.state === 'idle' || this.snap.state === 'error') this.set({ state: 'loading' })
    try {
      const me = await this.deps.client.call('me.get', {})
      if (mine !== this.sequence) return
      this.deps.client.setCsrfToken(me.csrfToken)
      this.loadedAt = this.now()
      this.set({ state: 'signed-in', session: { user: me.user, memberships: me.memberships, currentOrgId: me.currentOrgId }, ...(this.snap.reauth ? { reauth: this.snap.reauth } : {}) })
    } catch (error) {
      if (mine !== this.sequence) return
      const code = (error as { code?: unknown } | null)?.code
      // A 401 was handled by `unauthorized` (signed out); a reauth notice keeps the page as it is
      if (code === 'unauthenticated' || code === 'reauth_required') {
        if (this.snap.state === 'loading') this.set({ state: 'signed-out' })
        return
      }
      if (code === 'legal_not_accepted') {
        this.legalNotAccepted()
        return
      }
      if (this.snap.state === 'signed-in') {
        this.deps.warn?.('[session] GET /api/v1/me failed; keeping the signed-in state', error)
        return
      }
      this.set({ state: 'error', error })
    }
  }

  /** `visibilitychange` to visible: a refresh when the last answer is older than 5 minutes. */
  onVisible(): void {
    if (this.snap.state !== 'signed-in') return
    if (this.now() - this.loadedAt > REFRESH_AFTER_MS) void this.refresh()
  }

  /** What a 401 does (installed as the platform client's handler). */
  readonly unauthorized = (reauthUrl: string | null): void => {
    if (reauthUrl) {
      if (this.snap.reauth) return
      // Back to this page afterwards (WEB-15's API tokens tab): the server cannot tell which page asked
      const target = reauthBackTo(reauthUrl, this.deps.pagePath ? this.deps.pagePath() : typeof window === 'undefined' ? '/' : currentReturnTo())
      this.set({ ...this.snap, reauth: { signInUrl: target } })
      this.later(() => this.assign(target), REAUTH_NOTICE_MS)
      return
    }
    this.clear(true)
  }

  /**
   * A 403 `legal_not_accepted` (OPS-14, installed as the platform client's handler, and from `me.get`): state `legal`,
   * which shows the acceptance screen instead of the pages that need the session. A signed-out tab stays signed out.
   */
  readonly legalNotAccepted = (): void => {
    if (this.snap.state === 'legal' || this.snap.state === 'signed-out') return
    this.set({ state: 'legal', ...(this.snap.reauth ? { reauth: this.snap.reauth } : {}) })
  }

  /** A 403 `sso_required` (PLT-18): the notice, then a sign-in through the organisation's provider, back to this page. */
  readonly ssoRequired = (signInUrl: string): void => {
    if (this.snap.reauth) return
    const target = ssoBackTo(signInUrl, this.deps.pagePath ? this.deps.pagePath() : typeof window === 'undefined' ? '/' : currentReturnTo())
    this.set({ ...this.snap, reauth: { signInUrl: target, sso: true } })
    this.later(() => this.assign(target), REAUTH_NOTICE_MS)
  }

  /**
   * Forgets the session; tells the other tabs when this one was signed in and `broadcast` is set.
   * The browser's workspace data goes when this tab was signed in, or always on a sign-out
   * (`browserData`); a tab that never had a session (the development runner's) keeps its own.
   */
  private clear(broadcast: boolean, browserData = false): void {
    // A person on the acceptance screen is signed in
    const wasSignedIn = this.snap.state === 'signed-in' || this.snap.state === 'legal'
    if (wasSignedIn || browserData) this.clearing = this.clearBrowserData()
    this.sequence += 1
    this.deps.client.setCsrfToken(null)
    if (this.snap.state !== 'signed-out' || this.snap.session) this.set({ state: 'signed-out' })
    // The first load is over: a page that asks again sees signed-out without a request
    this.first = Promise.resolve()
    if (broadcast && wasSignedIn) {
      try {
        // `browserData` is the person's own sign-out
        this.deps.channel?.postMessage(browserData ? SIGNED_OUT_MESSAGE : SESSION_ENDED_MESSAGE)
      } catch {
        // A closed channel: the other tabs find out at their next request
      }
    }
  }

  /**
   * Signs out (step 11): `auth.signOut`, then every tab is told, then the provider's sign-out page
   * when it has one, else `/sign-in`. A failed call still clears the tab and goes to `/sign-in`.
   * `next` (a path of this origin) replaces both: the invitation's "Use another account" goes
   * straight to the sign-in page or the account chooser (`otherAccountUrl`).
   */
  async signOut(options: { next?: string } = {}): Promise<void> {
    let endSessionUrl: string | null = null
    try {
      endSessionUrl = (await this.deps.client.call('auth.signOut', {})).endSessionUrl
    } catch {
      endSessionUrl = null
    }
    if (this.snap.state === 'signed-in' || this.snap.state === 'legal') this.clear(true, true)
    else this.clear(false, true)
    // Leaving the page could stop the clearing half-way
    await this.clearing
    if (options.next && options.next.startsWith('/') && !options.next.startsWith('//')) this.assign(options.next)
    else this.assign(endSessionUrl && /^https?:\/\//i.test(endSessionUrl) ? endSessionUrl : '/sign-in')
  }

  /**
   * The server already ended this session (OPS-07: the person deleted their account, and the answer cleared the
   * cookie): every tab is told, the browser's workspace data goes, then the tab goes to `next`, a path of this origin.
   * No sign-out call: there is no session left to end.
   */
  async ended(next: string): Promise<void> {
    this.clear(true, true)
    await this.clearing
    this.assign(next.startsWith('/') && !next.startsWith('//') ? next : '/sign-in')
  }

  private clearBrowserData(): Promise<unknown> {
    try {
      return (this.deps.clearBrowserData ?? clearWorkspaceDataFromBrowser)().catch(() => undefined)
    } catch {
      return Promise.resolve()
    }
  }

  /** Makes `orgId` the session's current organisation, then reads the session again. */
  async setCurrentOrg(orgId: string): Promise<void> {
    await this.deps.client.call('me.currentOrg.set', { body: { orgId } })
    await this.refresh()
  }

  /** The person's membership of the organisation with this slug, if any. */
  orgBySlug(slug: string): Membership | undefined {
    return this.snap.session?.memberships.find(m => m.slug === slug)
  }
}

function openChannel(): ChannelLike | null {
  try {
    return typeof BroadcastChannel === 'function' ? new BroadcastChannel(SESSION_CHANNEL) : null
  } catch {
    return null
  }
}

/** The tab's session. */
export const sessionStore = new SessionStore({
  client: platform,
  channel: typeof window === 'undefined' ? null : openChannel(),
  warn: (message, error) => console.warn(message, error),
})
setUnauthorizedHandler(sessionStore.unauthorized)
// PLT-18: a 403 sso_required signs the tab in through the organisation's identity provider
setSsoRequiredHandler(sessionStore.ssoRequired)
// OPS-13: a 403 org_suspended reads the session again, so `OrgRoute` shows the suspension page
setOrgSuspendedHandler(() => void sessionStore.refresh())
// OPS-14: a 403 legal_not_accepted shows the acceptance screen
setLegalNotAcceptedHandler(sessionStore.legalNotAccepted)
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sessionStore.onVisible()
  })
}

export interface UseSession {
  state: SessionState
  session?: ShellSession
  error?: unknown
  refresh(): Promise<void>
}

function view(snap: SessionSnapshot): UseSession {
  return { state: snap.state === 'idle' ? 'loading' : snap.state, session: snap.session, error: snap.error, refresh: sessionStore.refresh }
}

/** The session, loading it the first time a page asks (step 1). */
export function useSession(store: SessionStore = sessionStore): UseSession {
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    void store.ensureLoaded()
  }, [store])
  return view(snap)
}

/** The session as far as the tab knows it, without asking for it (the shell header). */
export function useKnownSession(store: SessionStore = sessionStore): SessionSnapshot {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
}

/**
 * The organisation `/` opens (step 3): the session's current one, else the first by name; none without an
 * organisation. OPS-13: a suspended organisation is home only when all of the person's are (its page says so).
 */
export function homeOrgFor(session: ShellSession): Membership | null {
  if (session.memberships.length === 0) return null
  const open = session.memberships.filter(m => !m.suspended)
  const pool = open.length > 0 ? open : session.memberships
  const current = pool.find(m => m.orgId === session.currentOrgId)
  return current ?? [...pool].sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug))[0]!
}

/** What `/` knows besides the session (ACC-1, `product-area.ts`): the last product used, and whether Specs is on. */
export interface HomeChoice {
  lastArea?: (orgId: string) => 'agents' | 'specs' | null
  specsOn?: (orgId: string) => boolean
}

/**
 * Where `/` sends a signed-in person (step 3): `/welcome` without an organisation or without a name (an identity
 * provider that sends none), which asks for it, else the home organisation's
 * (`homeOrgFor`) Agents home, or its Specs home when the person last used Specs there and `specs.enabled` is on
 * (ACC-1).
 */
export function homePathFor(session: ShellSession, home: HomeChoice = {}): string {
  const org = homeOrgFor(session)
  if (!org || !session.user.displayName?.trim()) return '/welcome'
  const area = home.lastArea?.(org.orgId) === 'specs' && (home.specsOn?.(org.orgId) ?? true) ? 'specs' : 'agents'
  return `/o/${encodeURIComponent(org.slug)}/${area}`
}

/** Sends the tab to `/sign-in?returnTo=<path>` when it is signed out (WEB-04 and later pages). */
export function requireSignedIn(path: string): void {
  if (sessionStore.snapshot().state === 'signed-out') navigateShell(signInPathFor(path), { replace: true })
}

/** The person's membership of the organisation with this slug, if any. */
export function orgBySlug(slug: string): Membership | undefined {
  return sessionStore.orgBySlug(slug)
}
