/**
 * Saved sign-ins of the runner's browsers (RUN-18 step 4, BRW-12 on desktop).
 *
 * - A sign-in that went through (a password typed by name, then a page of the environment without a
 *   password field; or a member's own, once they hand the browser back) is offered to be kept: the
 *   panel's "Remember this sign-in for {environment}?" Save / Not now (`browser-pane:sign-in`).
 * - Saved, it is the environment's cookies and site storage (Playwright's `storageState`, only what
 *   belongs to the environment) in RUN-04's credential store for 30 days, per workspace: every member's
 *   browsers share it, as the project file's test environments are shared. Nothing is ever kept for
 *   production, and only for an environment of the approved project file.
 * - It is handed only to a new browser session: its first navigation to the environment adds the
 *   cookies to the browser's context and the site storage before the site's own scripts run.
 */

import type { BrowserContext, Cookie } from 'playwright-core'
import type { BrowserEnvironment, ParsedBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import {
  forgetBrowserSignIn,
  getBrowserSignInState,
  listBrowserSignIns,
  saveBrowserSignIn,
  type BrowserSavedSignIn,
} from '@nexgile/shared/config/browser-credentials'
import { cookieBelongsToEnvironment, environmentForUrl, testAccountsNote, unapprovedAccountsNote } from '@nexgile/shared/config/browser-test-accounts'
import { projectTestAccountsNote, type TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import type { ForgottenSignIns } from '@nexgile/server-core/handlers/rpc/browser-settings'
import type { BrowserSignInInfo } from '@nexgile/shared/protocol'
import type { BrowserHostLog } from './log'
import type { BrowserMetrics } from './metrics'

export type BrowserSignInAction = 'save' | 'dismiss' | 'forget'

/** Where saved sign-ins live (the credential store; tests pass their own). */
export interface SignInStore {
  list(folder: string, now: number): Promise<BrowserSavedSignIn[]>
  state(folder: string, environment: string, session: string, now: number): Promise<unknown | null>
  save(input: Parameters<typeof saveBrowserSignIn>[0], now: number): Promise<BrowserSavedSignIn>
  forget(folder: string, environment: string, session: string): Promise<void>
}

export const STORED_SIGN_INS: SignInStore = {
  list: (folder, now) => listBrowserSignIns(folder, now),
  state: (folder, environment, session, now) => getBrowserSignInState(folder, environment, session, now),
  save: (input, now) => saveBrowserSignIn(input, now),
  forget: (folder, environment, session) => forgetBrowserSignIn(folder, environment, session),
}

/** The browser a sign-in is about: its id, its browser session's name and its page. */
export interface SignInBrowser {
  id: string
  browserSession: string
  /** The page's address now. */
  url: string
}

export interface SignInHost {
  now(): number
  log: BrowserHostLog
  metrics?: BrowserMetrics
  /** The `.nexgile/browser.json` that applies to the browser, with its approval. */
  project(browser: SignInBrowser): TypedSecretsProject | null
  /** The panel's state of the browser changed. */
  changed(browser: SignInBrowser): void
  noteStep(browser: SignInBrowser, text: string): void
  /** Whether the page shows a password field now (null: it could not tell). */
  showsPasswordField(browser: SignInBrowser): Promise<boolean | null>
  /** CTL-3: why whoever the browser works for has none of the saved sign-ins, or undefined. */
  refusal(browser: SignInBrowser): string | undefined
  /** The browser's context, while its page is open. */
  context(browser: SignInBrowser): BrowserContext | null
  /** A sign-in with a password that the agent typed went through (SHW-9). */
  signedIn?(browser: SignInBrowser, environment: string): void
  store?: SignInStore
  /** How long after a page commits it is looked at for a password field (default 600 ms, as on desktop). */
  checkDelayMs?: number
}

interface SignInRecord {
  environment: string
  kind: BrowserEnvironment['kind']
  offer: boolean
  dismissed: boolean
  saved?: { savedAt: number; expiresAt: number }
  restored?: { savedAt: number }
}

interface BrowserSignIns {
  /** A password was typed by name: a page without a password field next means the sign-in went through. */
  attempt: boolean
  /** The test account whose password it was, by environment: the last one that signed in. */
  accounts: Map<string, string>
  typedAs: string | null
  /** The test accounts were told to the agent. */
  accountsNoted: boolean
  /** Environments whose saved sign-in this browser session already looked for. */
  checked: Set<string>
  signIns: Map<string, SignInRecord>
  /** The environment of the page shown now (never a production one). */
  currentEnvironment: string | null
  checkTimer: ReturnType<typeof setTimeout> | null
}

/** What a saved sign-in holds here (Playwright's storage state, the environment's part). */
export interface SavedSignInState {
  format: 'playwright'
  cookies: Cookie[]
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>
}

/** The session-storage mark that a restored sign-in's site storage was written in this tab. */
export const RESTORED_STORAGE_MARK = '__nexgileSignInRestored'

export const NOT_ON_ENVIRONMENT = 'This page is not on an environment of the project.'
export const FILE_NOT_APPROVED = 'The project\'s .nexgile/browser.json is not approved.'
export const productionNeverSaved = (environment: string): string =>
  `A production environment's sign-in is never saved: signing in to ${environment} stays your decision each time.`
export const nothingToSave = (environment: string): string => `The browser holds no sign-in for ${environment} to save.`

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/** The script that writes a restored sign-in's site storage, once per tab, before the page's own scripts. */
export function restoreStorageScript(origins: SavedSignInState['origins']): string {
  const byOrigin = Object.fromEntries(origins.map(entry => [entry.origin, entry.localStorage.map(item => [item.name, item.value])]))
  return `(() => {
  try {
    const items = ${JSON.stringify(byOrigin)}[location.origin]
    if (!items || sessionStorage.getItem(${JSON.stringify(RESTORED_STORAGE_MARK)})) return
    sessionStorage.setItem(${JSON.stringify(RESTORED_STORAGE_MARK)}, '1')
    for (const [name, value] of items) localStorage.setItem(name, value)
  } catch {}
})()`
}

/** The cookies of a saved state that `addCookies` takes. */
export function savedCookies(state: unknown): Cookie[] {
  const cookies = (state as { cookies?: unknown } | null)?.cookies
  if (!Array.isArray(cookies)) return []
  return cookies.filter((cookie): cookie is Cookie => !!cookie && typeof cookie === 'object'
    && typeof (cookie as Cookie).name === 'string' && (cookie as Cookie).name.length > 0
    && typeof (cookie as Cookie).value === 'string'
    && typeof (cookie as Cookie).domain === 'string' && (cookie as Cookie).domain.length > 0
    && typeof (cookie as Cookie).path === 'string')
}

export function savedOrigins(state: unknown): SavedSignInState['origins'] {
  const origins = (state as { origins?: unknown } | null)?.origins
  if (!Array.isArray(origins)) return []
  return origins.flatMap((entry) => {
    const origin = (entry as { origin?: unknown } | null)?.origin
    const items = (entry as { localStorage?: unknown } | null)?.localStorage
    if (typeof origin !== 'string' || !originOf(origin) || !Array.isArray(items)) return []
    const localStorage = items.filter((item): item is { name: string; value: string } => !!item && typeof item.name === 'string' && typeof item.value === 'string')
    return localStorage.length > 0 ? [{ origin, localStorage }] : []
  })
}

/** Saved sign-ins of the runner's browsers. */
export class SignIns {
  private readonly states = new Map<string, BrowserSignIns>()
  private readonly store: SignInStore

  constructor(private readonly host: SignInHost) {
    this.store = host.store ?? STORED_SIGN_INS
  }

  private stateOf(browser: SignInBrowser): BrowserSignIns {
    let state = this.states.get(browser.id)
    if (!state) {
      state = { attempt: false, accounts: new Map(), typedAs: null, accountsNoted: false, checked: new Set(), signIns: new Map(), currentEnvironment: null, checkTimer: null }
      this.states.set(browser.id, state)
    }
    return state
  }

  private projectOf(browser: SignInBrowser): TypedSecretsProject | null {
    return this.host.project(browser)
  }

  /** A password was typed by name: the next page of the environment without a password field is a sign-in. */
  noteTypedPassword(browser: SignInBrowser, account: string | null = null): void {
    const state = this.stateOf(browser)
    state.attempt = true
    state.typedAs = account
  }
  /** Whether a password was typed and nobody knows yet whether the sign-in went through. */
  isSigningIn(browser: SignInBrowser): boolean {
    return this.states.get(browser.id)?.attempt ?? false
  }
  /** Whether the browser opened the environment with the workspace's own saved sign-in. */
  isRestored(browser: SignInBrowser, environment: string): boolean {
    return this.states.get(browser.id)?.signIns.get(environment)?.restored !== undefined
  }
  /** The test account that signed in there last. */
  accountOf(browser: SignInBrowser, environment: string): string | null {
    return this.states.get(browser.id)?.accounts.get(environment) ?? null
  }

  /**
   * Before the browser opens `url`: the first navigation tells the agent the project's test accounts,
   * and a page of an environment with a saved sign-in opens with it. Returns notes for the agent.
   */
  async prepareNavigation(browser: SignInBrowser, url: string): Promise<string[]> {
    const notes: string[] = []
    const project = this.projectOf(browser)
    if (!project) return notes
    const state = this.stateOf(browser)
    if (!state.accountsNoted) {
      state.accountsNoted = true
      // #793: a test run's session of the project's agent workspace hears what a project admin approved
      const note = project.project || project.tryOut ? projectTestAccountsNote(project) : project.approved ? testAccountsNote(project.parsed) : unapprovedAccountsNote(project.parsed)
      if (note && project.tryOut) notes.push(note)
      else if (note) notes.push(`${note}\nIn the cloud, a test account whose value is a \`secret:<key>\` can also be typed as that \`secret:<key>\`.`)
    }
    // CWK-4: whoever tries a change out starts signed out, and with nobody's sign-in
    if (!project.approved || project.tryOut) return notes
    const environment = environmentForUrl(project.parsed, url)
    if (!environment || environment.kind === 'production' || state.checked.has(environment.name)) return notes
    const context = this.host.context(browser)
    if (!context) return notes
    state.checked.add(environment.name)
    const now = this.host.now()
    try {
      const saved = (await this.store.list(project.folder, now)).find(s => s.environment === environment.name && s.session === browser.browserSession)
      if (!saved) return notes
      const refusal = this.host.refusal(browser)
      if (refusal) {
        // somebody else may write into the chat next: they are asked again
        state.checked.delete(environment.name)
        this.host.log.info(`browser.sign_in not_restored env=${environment.name} reason=no_right instance=${browser.id}`)
        return [...notes, `There is a sign-in saved for the ${environment.name} environment, and this browser opened without it. ${refusal}`]
      }
      const data = await this.store.state(project.folder, environment.name, browser.browserSession, now)
      if (!data) return notes
      const restored = await this.apply(context, environment, data)
      state.signIns.set(environment.name, {
        environment: environment.name,
        kind: environment.kind,
        offer: false,
        dismissed: false,
        saved: { savedAt: saved.savedAt, expiresAt: saved.expiresAt },
        restored: { savedAt: saved.savedAt },
      })
      this.host.metrics?.signInRestore('restored')
      notes.push(`This browser session opened with the sign-in saved for the ${environment.name} environment on ${day(saved.savedAt)}, so the site should already know you. If it asks you to sign in anyway, that saved sign-in no longer works: sign in as usual, and the members are offered to save the new one.`)
      this.host.noteStep(browser, `Opened with the sign-in saved for ${environment.name} on ${day(saved.savedAt)}`)
      this.host.log.info(`browser.sign_in restored env=${environment.name} session=${browser.browserSession} cookies=${restored.cookies} origins=${restored.origins} instance=${browser.id}`)
      this.host.changed(browser)
    } catch (error) {
      this.host.metrics?.signInRestore('failed')
      this.host.log.warn(`browser.sign_in restore_failed env=${environment.name} instance=${browser.id}: ${error instanceof Error ? error.message : String(error)}`)
    }
    return notes
  }

  /** The saved cookies (only the environment's) and site storage, into the browser's context. */
  private async apply(context: BrowserContext, environment: BrowserEnvironment, data: unknown): Promise<{ cookies: number; origins: number }> {
    const cookies = savedCookies(data).filter(cookie => cookieBelongsToEnvironment(environment, cookie.domain))
    if (cookies.length > 0) await context.addCookies(cookies)
    const origins = savedOrigins(data)
    if (origins.length > 0) await context.addInitScript({ content: restoreStorageScript(origins) })
    return { cookies: cookies.length, origins: origins.length }
  }

  /** A page committed: know its environment (and its saved sign-in), and see whether a sign-in went through. */
  pageCommitted(browser: SignInBrowser): void {
    const project = this.projectOf(browser)
    const existing = this.states.get(browser.id)
    if (!project?.approved || project.tryOut) {
      if (existing) existing.currentEnvironment = null
      return
    }
    const state = this.stateOf(browser)
    const environment = environmentForUrl(project.parsed, browser.url)
    const previous = state.currentEnvironment
    state.currentEnvironment = environment && environment.kind !== 'production' ? environment.name : null
    if (environment && environment.kind !== 'production' && !state.signIns.has(environment.name)) {
      const record: SignInRecord = { environment: environment.name, kind: environment.kind, offer: false, dismissed: false }
      state.signIns.set(environment.name, record)
      void this.store.list(project.folder, this.host.now()).then((list) => {
        const saved = list.find(s => s.environment === environment.name && s.session === browser.browserSession)
        if (saved && !record.saved) {
          record.saved = { savedAt: saved.savedAt, expiresAt: saved.expiresAt }
          this.host.changed(browser)
        }
      }, () => {})
    }
    if (previous !== state.currentEnvironment) this.host.changed(browser)
    if (state.attempt && state.currentEnvironment) {
      if (state.checkTimer) clearTimeout(state.checkTimer)
      state.checkTimer = setTimeout(() => {
        state.checkTimer = null
        void this.host.showsPasswordField(browser).then((shows) => {
          if (shows !== false || !state.attempt) return
          state.attempt = false
          if (state.currentEnvironment) {
            if (state.typedAs) state.accounts.set(state.currentEnvironment, state.typedAs)
            this.host.signedIn?.(browser, state.currentEnvironment)
          }
          this.offer(browser, true)
        })
      }, this.host.checkDelayMs ?? 600)
      state.checkTimer.unref?.()
    }
  }

  /** A member handed the browser back: they may have signed in. */
  handedBack(browser: SignInBrowser): void {
    if (!this.states.get(browser.id)?.currentEnvironment) return
    void this.host.showsPasswordField(browser).then((shows) => {
      if (shows === false) this.offer(browser, false)
    })
  }

  /** Offer to keep the sign-in of the page's environment. While one is saved, only for a new sign-in. */
  private offer(browser: SignInBrowser, signedIn: boolean): void {
    const state = this.states.get(browser.id)
    const record = state?.currentEnvironment ? state.signIns.get(state.currentEnvironment) : undefined
    if (!record || record.kind === 'production' || record.dismissed || record.offer || (record.saved && !signedIn)) return
    record.offer = true
    this.host.log.info(`browser.sign_in offered env=${record.environment} instance=${browser.id}`)
    this.host.changed(browser)
  }

  /** The panel's sign-in bar for the page shown now. */
  info(browser: SignInBrowser, shared?: { possible: boolean; forAll: { savedAt: number; endsAt: number | null } | undefined }): BrowserSignInInfo | undefined {
    const state = this.states.get(browser.id)
    const record = state?.currentEnvironment ? state.signIns.get(state.currentEnvironment) : undefined
    if (!record || (!record.offer && !record.saved && !shared?.forAll)) return undefined
    return {
      ...(shared?.possible && !shared.forAll ? { mayShare: true as const } : {}),
      ...(shared?.forAll ? { forAll: shared.forAll } : {}),
      environment: record.environment,
      kind: record.kind,
      session: browser.browserSession,
      offer: record.offer,
      ...(record.saved ? { saved: { ...record.saved } } : {}),
      ...(record.restored ? { restored: { ...record.restored } } : {}),
    }
  }

  /** Save, Not now or Forget, from the panel's sign-in bar. */
  async action(browser: SignInBrowser, action: BrowserSignInAction): Promise<{ ok: boolean; error?: string }> {
    const state = this.states.get(browser.id)
    const record = state?.currentEnvironment ? state.signIns.get(state.currentEnvironment) : undefined
    const project = this.projectOf(browser)
    if (!state || !record) {
      // A production page has no sign-in bar; asked anyway, the answer says why
      const environment = project?.approved ? environmentForUrl(project.parsed, browser.url) : null
      return { ok: false, error: environment?.kind === 'production' ? productionNeverSaved(environment.name) : NOT_ON_ENVIRONMENT }
    }
    if (!project?.approved) return { ok: false, error: FILE_NOT_APPROVED }

    if (action === 'dismiss') {
      record.offer = false
      record.dismissed = true
      this.host.changed(browser)
      return { ok: true }
    }

    if (action === 'forget') {
      await this.store.forget(project.folder, record.environment, browser.browserSession)
      delete record.saved
      delete record.restored
      record.offer = false
      this.host.noteStep(browser, `Forgot the sign-in saved for ${record.environment}`)
      this.host.log.info(`browser.sign_in forgotten env=${record.environment} instance=${browser.id}`)
      this.host.changed(browser)
      return { ok: true }
    }

    const environment = project.parsed.environments.find(e => e.name === record.environment)
    if (!environment) return { ok: false, error: `The ${record.environment} environment is no longer in .nexgile/browser.json.` }
    if (environment.kind === 'production') return { ok: false, error: productionNeverSaved(environment.name) }
    const context = this.host.context(browser)
    if (!context) return { ok: false, error: nothingToSave(environment.name) }
    const data = await exportSignIn(context, environment, project.parsed)
    if (data.cookies.length === 0 && data.origins.length === 0) return { ok: false, error: nothingToSave(environment.name) }
    const now = this.host.now()
    const saved = await this.store.save({
      folder: project.folder,
      environment: environment.name,
      kind: environment.kind,
      session: browser.browserSession,
      cookies: data.cookies.length,
      sites: [...new Set(data.cookies.map(cookie => cookie.domain.replace(/^\./, '')).filter(Boolean))],
      state: data,
    }, now)
    record.saved = { savedAt: saved.savedAt, expiresAt: saved.expiresAt }
    delete record.restored
    record.offer = false
    this.host.noteStep(browser, `Saved the sign-in for ${environment.name}`)
    this.host.log.info(`browser.sign_in saved env=${environment.name} session=${browser.browserSession} cookies=${data.cookies.length} origins=${data.origins.length} instance=${browser.id}`)
    this.host.changed(browser)
    return { ok: true }
  }

  /** Forgotten in Settings > Browser: a browser that still names the sign-in as saved stops doing so. */
  forgotten(browser: SignInBrowser, which: ForgottenSignIns): void {
    const state = this.states.get(browser.id)
    if (!state || (which.session !== undefined && which.session !== browser.browserSession)) return
    const held = [...state.signIns.values()].filter(record => record.saved && (which.environment === undefined || which.environment === record.environment))
    if (held.length === 0 || this.projectOf(browser)?.folder !== which.folder) return
    for (const record of held) {
      delete record.saved
      delete record.restored
    }
    this.host.changed(browser)
  }

  /** A closed browser forgets what it held (the saved sign-in stays in the store). */
  drop(browserId: string): void {
    const state = this.states.get(browserId)
    if (state?.checkTimer) clearTimeout(state.checkTimer)
    this.states.delete(browserId)
  }
}

/** The environment's cookies and site storage in the browser's context, as a saved sign-in keeps them. */
export async function exportSignIn(context: BrowserContext, environment: BrowserEnvironment, parsed: ParsedBrowserProjectFile): Promise<SavedSignInState> {
  const state = await context.storageState()
  const cookies = state.cookies.filter(cookie => !!cookie.domain && cookieBelongsToEnvironment(environment, cookie.domain))
  const origins = state.origins
    .filter(entry => environmentForUrl(parsed, entry.origin)?.name === environment.name && entry.localStorage.length > 0)
    .map(entry => ({ origin: entry.origin, localStorage: entry.localStorage.map(item => ({ name: item.name, value: item.value })) }))
  return { format: 'playwright', cookies, origins }
}
