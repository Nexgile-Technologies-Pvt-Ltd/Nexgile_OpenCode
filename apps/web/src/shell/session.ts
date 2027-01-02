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
 *   spec edits for the first, to send once they sign in again, and `kept-typing.ts` what stands unsent
 *   in the fields of the page. A tab that signs in says `{ type: 'signed-in', person }`: the others, which wait
 *   on the sign-in page, read the session and go back to where they were. One that still shows the pages of another
 *   person is loaded anew at once, with what that person did not send kept for them: its cookie is the new person's
 *   already, and what somebody presses there would be done in the wrong name. A signed-in route then goes to
 *   `/sign-in?returnTo=<its path and query>` (`SignedInRoute.tsx`); a public page stays where it is.
 * - A 401 `reauth_required` keeps the session: the tab shows `web.signIn.reauthRequired`, then goes
 *   to the answer's sign-in address. A 403 `sso_required` (PLT-18) does the same with
 *   `web.signIn.ssoRequired`, through the organisation's own identity provider, back to the page.
 * - A 403 `legal_not_accepted` (OPS-14: the person has not accepted the current terms, acceptable use policy and
 *   privacy notice, at their first sign-in or after a version that asks for it) on `me.get` or on any other call is
 *   state `legal`: signed in, and every page that needs the session shows the acceptance screen
 *   (`legal/AcceptScreen.tsx`) until the person accepts, which reads the session again.
 * - Any other failure of the first `me.get` is state `error` (the error screen with Retry, never the
 *   sign-in page); a failed refresh of a signed-in tab keeps what it had. The tab asks again by itself
 *   while that screen shows (after `ERROR_RETRY_MS`, then twice as long each time, at most
 *   `ERROR_RETRY_MAX_MS`; at once when it becomes visible or the network is back), and the screen stays
 *   as it is until an answer comes: a page opened during a restart of the service opens after it.
 * - `refreshEverywhere` says `{ type: 'changed', person }` after a change that every tab shows (the language, EVR-5): the
 *   others read the session too, one in the background when it is looked at.
 * - Every way a signed-in tab's session ends (its own sign-out, another tab's, a 401) removes the
 *   workspace data the browser holds (`clearWorkspaceDataFromBrowser`, WEB-10 step 11); a sign-out
 *   waits for it before it leaves the page.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { Me, PlatformClient } from '@nexgile/platform-client'
import { leavePageOnPurpose } from '@nexgile/app-ui/shared/page-leave'
import { navigateShell } from './router'
import { flagsStore, type FlagsStore } from './flags'
import { keepTyping, returnComments } from './kept-typing'
import { keepWords } from './new-build'
import { noteRefusal } from './address-refusals'
import { requestIdOf, statusOf } from './errors'
import { noteKeyRefusal } from './key-refusals'
import { platform, setAddressRefusedHandler, setLegalNotAcceptedHandler, setOrgSuspendedHandler, setOwnKeyRefusedHandler, setSamePersonHandler, setSsoRequiredHandler, setUnauthorizedHandler } from './platform'
import { switcherOrg } from './org-switch'
import { bySlug } from './slug-of-today'
import { rememberReauth } from './reauth-back'
import { keepHash } from './kept-hash'
import { owedSignOut, type OwedSignOut } from './owed-sign-out'
import { currentReturnTo, reauthBackTo, signInPathFor, ssoBackTo } from './return-to'
import { clearWorkspaceDataFromBrowser, forgetChats, keepOnlyFor } from '../security/clear-browser-data'

export type Membership = Me['memberships'][number]

export interface ShellSession {
  user: Me['user']
  memberships: Me['memberships']
  currentOrgId: string | null
  /** SWI-2: one of the people who run the product, whom the settings of the installation name. */
  operates?: true
  /** CTL-10: an installation for one organisation: nobody creates another one or a personal space. */
  isSingleOrg?: true
  /** EVR-5: the languages that count for them; absent: everything is in English. */
  languages?: Me['languages']
}

/** `legal`: signed in, but the legal documents must be accepted first (OPS-14). */
export type SessionState = 'loading' | 'signed-out' | 'signed-in' | 'legal' | 'error'

export interface SessionSnapshot {
  /** `idle` until a page first asks for the session. */
  state: SessionState | 'idle'
  session?: ShellSession
  /** The failure of the first `me.get` (state `error`). */
  error?: unknown
  /** Signed out because the session ended by itself, while somebody worked in this tab: the sign-in page says so. */
  ended?: boolean
  /** The person has pressed "Sign out", and the platform could not do it yet: the sign-in page says so (`owed-sign-out.ts`). */
  owesSignOut?: boolean
  /** That sign-out is done now. */
  signedOutLate?: boolean
  /** Set while the tab waits to sign in again (`reauth_required`, or `sso_required` with `sso`). */
  reauth?: { signInUrl: string; sso?: boolean }
}

/** The message every tab of the browser gets when one of them is signed out. */
export const SESSION_CHANNEL = 'nexgile-session'
export const SIGNED_OUT_MESSAGE = { type: 'signed-out' } as const
/** The same for a session the platform ended (a 401): every tab signs out alike (see the file comment). */
export const SESSION_ENDED_MESSAGE = { type: 'signed-out', ended: true } as const
/** A tab has a session: one that was signed out reads it, so that a person with five tabs signs in once. */
export const SIGNED_IN = 'signed-in'
/** `person`: whose it is, for the tabs that still show the pages of another one. */
export const signedInMessage = (person: string) => ({ type: SIGNED_IN, person })
/** Something that every tab of the person shows has changed: each one reads the session again. */
export const CHANGED = 'changed'

/** A refresh on `visibilitychange` happens when the last answer is older than this. */
export const REFRESH_AFTER_MS = 5 * 60_000
/** State `error`: the tab asks again after this long, then twice as long each time, up to the maximum. */
export const ERROR_RETRY_MS = 5_000
export const ERROR_RETRY_MAX_MS = 60_000
/** The wait after the `failures`-th failure in a row (from 0). `random`, 0 to 1: tabs that lost the service together do not all ask again together. */
export const retryWaitMs = (failures: number, random = Math.random()): number => Math.min(ERROR_RETRY_MAX_MS, ERROR_RETRY_MS * 2 ** failures) * (1 + random / 2)
/** How long a sign-out waits before each further try, while the platform does not answer. After these the sign-in page goes on with it. */
export const SIGN_OUT_RETRY_MS: readonly number[] = [300, 1_000]
/** How long the reauth notice shows before the tab goes to sign in. */
export const REAUTH_NOTICE_MS = 1_500

interface ChannelLike {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  close?(): void
}

export interface SessionStoreDeps {
  client: Pick<PlatformClient, 'call' | 'setCsrfToken'>
  flags?: Pick<FlagsStore, 'setSession'>
  channel?: ChannelLike | null
  now?: () => number
  /** `location.assign` (tests record it). */
  assign?: (url: string) => void
  setTimeout?: (fn: () => void, ms: number) => unknown
  /** The tab is in the background: it does not ask again until it is looked at. */
  hidden?: () => boolean
  /** 0 to 1, so tabs that lost the service together do not all ask again together (default: `Math.random`). */
  random?: () => number
  /** Logs a refresh that failed while signed in (kept, not shown). */
  warn?: (message: string, error: unknown) => void
  /** Removes the workspace data this browser holds when a session ends (default: WEB-10's). */
  /** `signsOut`: the person signs out. Otherwise the session ended by itself, and what they did not save is kept for them. */
  clearBrowserData?: (signsOut: boolean) => Promise<unknown>
  /** Deletes the chats of this person that are in this browser only. */
  forgetChats?: (person: string) => Promise<unknown>
  /** What another person left in this browser without a name on it goes, before a page can show it. */
  keepOnlyFor?: (person: string) => void
  /** What somebody wrote and did not send (`kept-typing.ts`): kept when the session ends by itself or the page is left for a new sign-in, and given back to the same person. */
  unsent?: { keep(userId: string): void; giveBack(userId: string): void }
  /** The session that is still to end (default: this browser's). */
  owed?: OwedSignOut
  /** The page the tab shows, for a `reauth_required` that names none (default: the address bar's path and query). */
  pagePath?: () => string
  /** Keeps the page the person comes back to after signing in again (default: this tab's `sessionStorage`). */
  rememberReauth?: (page: string) => void
}

export interface SigningOut {
  /** A path of this origin to go to. */
  next?: string
  /** Others use this computer: the person's chats that are in this browser only go too. */
  forgetsChats?: boolean
}

export class SessionStore {
  private snap: SessionSnapshot = { state: 'idle' }
  private readonly listeners = new Set<() => void>()
  private loadedAt = 0
  private sequence = 0
  /** The newest `me.get`. */
  private latest: Promise<void> | undefined
  private first: Promise<void> | null = null
  /** On its way, until somebody is signed in again. */
  private signingOut: Promise<void> | null = null
  /** Failures in a row that show the error screen. */
  private failures = 0
  /** Whose session it was before this tab was signed out. */
  private person: string | null = null
  /** The id of the session that the last `me.get` was of. */
  private sessionId: string | null = null
  /** The page is on its way to be loaded anew for somebody else. */
  private isLeaving = false
  /** The last clearing of browser data, which a sign-out waits for. */
  private clearing: Promise<unknown> = Promise.resolve()
  private readonly owed: OwedSignOut
  private readonly now: () => number
  private readonly assign: (url: string) => void
  private readonly later: (fn: () => void, ms: number) => unknown

  constructor(private readonly deps: SessionStoreDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.owed = deps.owed ?? owedSignOut
    // The app's own page load: the terminal does not ask "Leave site?" for it (page-leave.ts)
    this.assign = deps.assign ?? (url => leavePageOnPurpose(() => window.location.assign(url)))
    this.later = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
    deps.channel?.addEventListener('message', event => {
      const { type, ended, person } = (event.data ?? {}) as { type?: unknown; ended?: unknown; person?: unknown }
      if (type === SIGNED_OUT_MESSAGE.type) this.clear(false, false, ended !== true)
      else if (type === CHANGED) {
        if (this.snap.session?.user.id !== person) return
        // One that nobody looks at asks when it is looked at
        if (this.deps.hidden?.()) this.loadedAt = 0
        else void this.refresh()
      }
      else if (type !== SIGNED_IN) return
      else if (this.snap.state === 'signed-out') void this.refresh()
      else if (this.snap.session && typeof person === 'string') this.isSamePerson({ user: { id: person } })
    })
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): SessionSnapshot => this.snap

  private set(next: SessionSnapshot): void {
    if (next.state === 'signed-in' && this.snap.state !== 'signed-in') this.signingOut = null
    this.snap = next
    for (const listener of [...this.listeners]) listener()
  }

  /** Starts the first `me.get` once; later calls wait for it. */
  ensureLoaded(): Promise<void> {
    if (!this.first) this.first = this.refresh()
    return this.first
  }

  /** `me.get` now; only the latest call's answer is kept, and whoever waits for an older one waits for it: the session is new after this. */
  readonly refresh = (): Promise<void> => {
    if (this.snap.state === 'idle' || this.snap.state === 'error') this.set({ state: 'loading' })
    return this.load()
  }

  /** After a change that every tab of this person shows, such as their language (EVR-5): `me.get` here and in the others. */
  readonly refreshEverywhere = (): Promise<void> => {
    if (this.snap.session) this.post({ type: CHANGED, person: this.snap.session.user.id })
    return this.refresh()
  }

  /**
   * An organisation tells its pages that somebody left it, and they ask at the same moment as the page of the person who leaves. That page goes
   * on to "/" when its own question is answered: with the old session it would lead back to the organisation.
   */
  private load(): Promise<void> {
    const mine: Promise<void> = this.read().then(() => (this.latest === mine ? undefined : this.latest))
    this.latest = mine
    return mine
  }

  private async read(): Promise<void> {
    const mine = ++this.sequence
    try {
      const me = await this.deps.client.call('me.get', {})
      if (mine !== this.sequence) return
      if (await this.paysSignOut(me)) return
      if (mine !== this.sequence) return
      if (!this.isSamePerson(me)) return
      this.person = me.user.id
      this.sessionId = me.session?.id ?? null
      this.deps.client.setCsrfToken(me.csrfToken)
      this.deps.flags?.setSession(me)
      this.loadedAt = this.now()
      this.failures = 0
      if (this.snap.state !== 'signed-in') {
        ;(this.deps.keepOnlyFor ?? keepOnlyFor)(me.user.id)
        this.deps.unsent?.giveBack(me.user.id)
        this.post(signedInMessage(me.user.id))
      }
      const currentOrgId = this.ownOrg(me.memberships) ?? me.currentOrgId
      this.set({ state: 'signed-in', session: { user: me.user, memberships: me.memberships, currentOrgId, ...(me.operates && { operates: true as const }), ...(me.isSingleOrg && { isSingleOrg: true as const }), ...(me.languages && { languages: me.languages }) }, ...(this.snap.reauth ? { reauth: this.snap.reauth } : {}) })
    } catch (error) {
      if (mine !== this.sequence) return
      const code = (error as { code?: unknown } | null)?.code
      // A 401 was handled by `unauthorized` (signed out); a reauth notice keeps the page as it is
      if (code === 'unauthenticated' || code === 'reauth_required') {
        if (this.snap.state === 'loading' || this.snap.state === 'error') this.set({ state: 'signed-out' })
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
      // An attempt of the tab's own leaves the screen as it is: nothing is announced again
      const owesSignOut = this.owed.read() !== null
      if (this.snap.state !== 'error' || (this.snap.owesSignOut ?? false) !== owesSignOut) this.set({ state: 'error', error, ...(owesSignOut && { owesSignOut }) })
      this.askAgainLater()
    }
  }

  /**
   * The person has signed out of this session before, and the platform could not end it then. It ends now, and nothing of it is shown. Throws while
   * the platform still cannot: the tab asks again by itself (`askAgainLater`). Somebody has signed in anew since when it is another session.
   */
  private async paysSignOut(me: Me): Promise<boolean> {
    // one that is on its way in this tab has its own tries
    const owed = this.signingOut ? null : this.owed.read()
    if (owed === null) return false
    if (owed !== me.session?.id) {
      this.owed.write(null)
      return false
    }
    this.deps.client.setCsrfToken(me.csrfToken)
    const ended = await this.endsSession()
    if (!ended) throw new Error('The session goes on: the platform did not end it')
    this.owed.write(null)
    this.clear(true, true)
    this.set({ state: 'signed-out', signedOutLate: true })
    if (ended.endSessionUrl) this.assign(ended.endSessionUrl)
    return true
  }

  /** Ends the session on the platform, with further tries while it does not answer. Null: the session goes on. */
  private async endsSession(): Promise<{ endSessionUrl: string | null } | null> {
    let hasNewToken = false
    for (let tryNo = 0; ; tryNo++) {
      try {
        const { endSessionUrl } = await this.deps.client.call('auth.signOut', {})
        return { endSessionUrl: endSessionUrl && /^https?:\/\//i.test(endSessionUrl) ? endSessionUrl : null }
      } catch (error) {
        const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown }
        if (code === 'unauthenticated') return { endSessionUrl: null }
        const wait = SIGN_OUT_RETRY_MS[tryNo]
        if (wait === undefined) return null
        if (code === 'csrf_invalid' && this.snap.state === 'legal' && !hasNewToken) {
          hasNewToken = true
          const again = await this.deps.client.call('legal.required', {}).catch(() => null)
          if (again) this.deps.client.setCsrfToken(again.csrfToken)
        } else if (typeof status === 'number' && status >= 400 && status < 500) return null
        else await new Promise<void>((done) => void this.later(done, wait))
      }
    }
  }

  /**
   * Whether an answer of `me.get` is still that of the person whose page this is. Somebody else has signed in otherwise: nothing that the
   * page still knows of the person before them may reach them, so it is loaded anew. What that person did not send is kept for them, as when
   * their session ends by itself.
   */
  readonly isSamePerson = (me: unknown): boolean => {
    const id = (me as { user?: { id?: unknown } } | null)?.user?.id
    if (this.person === null || this.person === id) return true
    if (this.isLeaving) return false
    this.isLeaving = true
    if (this.snap.session) {
      this.keepUnsent()
      this.clearing = this.clearBrowserData(false)
    }
    void this.clearing.finally(() => this.assign(this.page()))
    return false
  }

  /**
   * The organisation that this tab was at and whose page it still shows. The server knows one current organisation for the session, the one
   * that was opened last: in another tab, too. This tab goes on with its own; else its bell would name what the other organisation sent, and
   * `OrgRoute` would take the page away, with what somebody is writing, to switch back.
   */
  private ownOrg(memberships: Me['memberships']): string | undefined {
    const was = this.snap.session?.currentOrgId
    if (!was || switcherOrg(memberships, null, this.page().split(/[?#]/)[0]!)?.orgId !== was) return undefined
    return was
  }

  private askAgainLater(): void {
    const after = this.sequence
    this.later(() => {
      // a sign-out that is owed does not wait for somebody to look
      if (this.sequence === after && (this.snap.owesSignOut || !(this.deps.hidden?.() ?? false))) this.askAgain()
    }, retryWaitMs(this.failures++, (this.deps.random ?? Math.random)()))
  }

  /** While the error screen shows: `me.get` once more, without a change of the screen. */
  readonly askAgain = (): void => {
    if (this.snap.state === 'error') void this.load()
  }

  /** `visibilitychange` to visible: a refresh when the last answer is older than 5 minutes, or when there was none. */
  onVisible(): void {
    this.askAgain()
    if (this.snap.state !== 'signed-in') return
    if (this.now() - this.loadedAt > REFRESH_AFTER_MS) void this.refresh()
  }

  /** What a 401 does (installed as the platform client's handler). */
  readonly unauthorized = (reauthUrl: string | null): void => {
    if (reauthUrl) {
      if (this.snap.reauth) return
      // Back to this page afterwards (WEB-15's API tokens tab): the server cannot tell which page asked
      const target = reauthBackTo(reauthUrl, this.page())
      this.keepUnsent()
      this.keepPlace()
      // The action was refused: back on the page, the notice says that it is still to do (`reauth-back.ts`)
      ;(this.deps.rememberReauth ?? rememberReauth)(new URLSearchParams(target.split('?')[1]).get('returnTo') ?? '/')
      this.set({ ...this.snap, reauth: { signInUrl: target } })
      this.later(() => this.assign(target), REAUTH_NOTICE_MS)
      return
    }
    this.owed.write(null)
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
    const target = ssoBackTo(signInUrl, this.page())
    this.keepUnsent()
    this.keepPlace()
    this.set({ ...this.snap, reauth: { signInUrl: target, sso: true } })
    this.later(() => this.assign(target), REAUTH_NOTICE_MS)
  }

  /**
   * Forgets the session; tells the other tabs when this one was signed in and `broadcast` is set.
   * The browser's workspace data goes when this tab was signed in, or always on a sign-out
   * (`browserData`); a tab that never had a session (the development runner's) keeps its own.
   */
  private clear(broadcast: boolean, browserData = false, signsOut = browserData): void {
    // A person on the acceptance screen is signed in
    const wasSignedIn = this.snap.state === 'signed-in' || this.snap.state === 'legal'
    const ended = wasSignedIn && !signsOut
    if (ended) this.keepUnsent()
    if (wasSignedIn || browserData) this.clearing = this.clearBrowserData(signsOut)
    this.sequence += 1
    this.deps.client.setCsrfToken(null)
    this.deps.flags?.setSession(null)
    if (this.snap.state !== 'signed-out' || this.snap.session) this.set({ state: 'signed-out', ...(ended ? { ended } : {}) })
    // The first load is over: a page that asks again sees signed-out without a request
    this.first = Promise.resolve()
    // `browserData` is the person's own sign-out
    if (broadcast && wasSignedIn) this.post(browserData ? SIGNED_OUT_MESSAGE : SESSION_ENDED_MESSAGE)
  }

  private page(): string {
    return this.deps.pagePath ? this.deps.pagePath() : typeof window === 'undefined' ? '/' : currentReturnTo()
  }

  private post(message: object): void {
    try {
      this.deps.channel?.postMessage(message)
    } catch {
      // A closed channel: the other tabs find out at their next request
    }
  }

  /** The place in the document that the address names, which `returnTo` never has (`kept-hash.ts`). */
  private keepPlace(): void {
    if (typeof window !== 'undefined' && window.location) keepHash(this.page(), window.location.hash)
  }

  private keepUnsent(): void {
    const { session } = this.snap
    if (!session) return
    try {
      this.deps.unsent?.keep(session.user.id)
    } catch {
      // The sign-in goes first: the words are lost with the page
    }
  }

  /**
   * Signs out (step 11): `auth.signOut`, then every tab is told, then the provider's sign-out page
   * when it has one, else `/sign-in`. A failed call still clears the tab and goes to `/sign-in`, and is not forgotten
   * there: the session goes on until the platform has ended it (`paysSignOut`).
   * `next` (a path of this origin) replaces both: the invitation's "Use another account" goes
   * straight to the sign-in page or the account chooser (`otherAccountUrl`).
   * On the acceptance screen the client may have no CSRF token yet, or the documents that bring it did not load, and
   * `me.get`, where it would fetch one, answers 403 there: they are asked again, so the session really ends.
   * Whoever presses twice signs out once (#2215): the second answer would be a 401 and lead to `/sign-in`, before the provider's page has
   * ended the session there, and the next person at this computer would be let in without a password.
   */
  signOut(options: SigningOut = {}): Promise<void> {
    return this.signingOut ??= this.signOutOnce(options)
  }

  private async signOutOnce(options: SigningOut): Promise<void> {
    const person = this.snap.session?.user.id
    // Until the platform has ended the session: a page that is closed now, or opened by the next person, goes on with it
    if (this.snap.state !== 'legal' && this.sessionId !== null) this.owed.write(this.sessionId)
    const ended = await this.endsSession()
    if (ended) this.owed.write(null)
    if (this.snap.state === 'signed-in' || this.snap.state === 'legal') this.clear(true, true)
    else this.clear(false, true)
    // Leaving the page could stop the clearing half-way
    await this.clearing
    if (options.forgetsChats && person !== undefined) await (this.deps.forgetChats ?? forgetChats)(person).catch(() => undefined)
    if (options.next && options.next.startsWith('/') && !options.next.startsWith('//')) this.assign(options.next)
    else this.assign(ended?.endSessionUrl ?? '/sign-in')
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

  private clearBrowserData(signsOut: boolean): Promise<unknown> {
    try {
      return (this.deps.clearBrowserData?.(signsOut) ?? clearWorkspaceDataFromBrowser(signsOut ? {} : { drafts: null, keepsUnsent: true })).catch(() => undefined)
    } catch {
      return Promise.resolve()
    }
  }

  /**
   * Makes `orgId` the session's current organisation, then reads the session again. The service only remembers by it where the person was last, and every page asks for
   * its organisation by name. So where the service answers and cannot write it down, because its database can only be read for example, this tab goes there all the same.
   */
  async setCurrentOrg(orgId: string): Promise<void> {
    try {
      await this.deps.client.call('me.currentOrg.set', { body: { orgId } })
    } catch (error) {
      const { session } = this.snap
      if (!session || (statusOf(error) ?? 0) < 500 || requestIdOf(error) === undefined) throw error
      this.deps.warn?.('[session] PUT /api/v1/me/current-org failed; only this tab knows where it is', error)
      this.set({ ...this.snap, session: { ...session, currentOrgId: orgId } })
      return
    }
    await this.refresh()
  }

  /** The person's membership of the organisation with this slug, if any. */
  orgBySlug(slug: string): Membership | undefined {
    return bySlug(this.snap.session?.memberships, slug)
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
  flags: flagsStore,
  channel: typeof window === 'undefined' ? null : openChannel(),
  warn: (message, error) => console.warn(message, error),
  unsent: {
    keep: (userId) => {
      keepWords()
      keepTyping(userId, currentReturnTo())
    },
    giveBack: returnComments,
  },
  hidden: () => document.visibilityState === 'hidden',
})
setUnauthorizedHandler(sessionStore.unauthorized)
// PLT-18: a 403 sso_required signs the tab in through the organisation's identity provider
setSsoRequiredHandler(sessionStore.ssoRequired)
// OPS-13: a 403 org_suspended reads the session again, so `OrgRoute` shows the suspension page
setOrgSuspendedHandler(() => void sessionStore.refresh())
// OPS-14: a 403 legal_not_accepted shows the acceptance screen
setLegalNotAcceptedHandler(sessionStore.legalNotAccepted)
// CTL-4: a 403 address_refused puts the page that says so in the place of the organisation's
setAddressRefusedHandler((details, url) => noteRefusal(details, url, sessionStore.snapshot().session?.memberships ?? [], window.location.pathname))
// CTL-9: a 403 own_key_refused puts the page that says so there
setOwnKeyRefusedHandler((details, url) => noteKeyRefusal(details, url, sessionStore.snapshot().session?.memberships ?? [], window.location.pathname))
// A fresh CSRF token of somebody else: what this page was asked to do is not theirs
setSamePersonHandler(sessionStore.isSamePerson)
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sessionStore.onVisible()
  })
  window.addEventListener('online', sessionStore.askAgain)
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
  return current ?? [...pool].sort((a, b) => a.name.localeCompare(b.name, shownLocale()) || a.slug.localeCompare(b.slug, shownLocale()))[0]!
}

/** The first page of an organisation: what waits for the person, and the box to start something new. */
export function orgHomePath(slug: string): string {
  return `/o/${encodeURIComponent(slug)}/home`
}

/**
 * Where `/` goes: the first page of the home organisation. RootRedirect handles somebody without an organisation and
 * without anything shared with them.
 */
export function homePathFor(session: ShellSession): string {
  const org = homeOrgFor(session)
  // A personal account can supply its display name later from Account.
  if (!org || (!org.personal && !session.user.displayName?.trim())) return '/welcome'
  return orgHomePath(org.slug)
}

/** Sends the tab to `/sign-in?returnTo=<path>` when it is signed out (WEB-04 and later pages). */
export function requireSignedIn(path: string): void {
  if (sessionStore.snapshot().state === 'signed-out') navigateShell(signInPathFor(path), { replace: true })
}

/** The person's membership of the organisation with this slug, if any. */
export function orgBySlug(slug: string): Membership | undefined {
  return sessionStore.orgBySlug(slug)
}
