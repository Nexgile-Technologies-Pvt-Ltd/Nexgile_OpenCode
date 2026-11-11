/**
 * Test accounts and saved sign-ins of the built-in browser (BRW-12, issue #138).
 *
 * - The agent types a test account's NAME (`STAGING_ADMIN_PASSWORD`) with `type` or `fill`; here it
 *   becomes the value, read from where the approved `.nexgile/browser.json` says, and only on that
 *   environment's pages. Every value typed this way is scrubbed from what the agent is shown.
 * - A sign-in that went through (a password typed by name, then a page without a password field;
 *   or the user's own, after a takeover) is offered to be kept: "Remember this sign-in for
 *   {environment}?" Save / Replace / Not now. Saved, it is the environment's cookies and site
 *   storage in the OS keychain for 30 days; the next browser session on that environment opens
 *   with it, and Forget removes it. Nothing is ever kept for production.
 */

import type { IpcMainEvent } from 'electron'
import type { BrowserSignInInfo } from '@nexgile/shared/protocol'
import { browserProjectApprovalState, readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import type { BrowserEnvironment, ParsedBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import {
  forgetBrowserSignIn,
  getBrowserSignInState,
  listBrowserSignIns,
  saveBrowserSignIn,
} from '@nexgile/shared/config/browser-credentials'
import {
  cookieBelongsToEnvironment,
  environmentForUrl,
  findFillTarget,
  redactFilledValues,
  resolveFillValue,
  testAccountsNote,
  unapprovedAccountsNote,
} from '@nexgile/shared/config/browser-test-accounts'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export const SIGN_IN_CHANNELS = {
  RESTORE_STORAGE: 'browser-page:restore-storage',
} as const

export type BrowserSignInAction = 'save' | 'dismiss' | 'forget'

interface SignInRecord {
  environment: string
  kind: BrowserEnvironment['kind']
  offer: boolean
  dismissed: boolean
  saved?: { savedAt: number; expiresAt: number }
  restored?: { savedAt: number }
}

interface SignInState {
  /** Passwords `seed`/`generate` made for this browser session. */
  generated: Map<string, string>
  /** A password was typed by name: a page without a password field next means the sign-in went through. */
  attempt: boolean
  /** The test-account names were told to the agent. */
  accountsNoted: boolean
  /** Environments whose saved sign-in this browser session already looked for. */
  checked: Set<string>
  /** The sign-in of each environment the session was on. */
  signIns: Map<string, SignInRecord>
  /** The environment of the page shown now. */
  currentEnvironment: string | null
  /** Site storage of a restored sign-in, handed to the page preload of each origin once. */
  pendingStorage: Map<string, Record<string, string>>
  checkTimer: ReturnType<typeof setTimeout> | null
}

const states = new WeakMap<BrowserInstance, SignInState>()

function stateOf(instance: BrowserInstance): SignInState {
  let state = states.get(instance)
  if (!state) {
    state = { generated: new Map(), attempt: false, accountsNoted: false, checked: new Set(), signIns: new Map(), currentEnvironment: null, pendingStorage: new Map(), checkTimer: null }
    states.set(instance, state)
  }
  return state
}

/** Every value typed by name in this app run, by value → name, for scrubbing results. */
const filledValues = new Map<string, string>()
const FILLED_VALUES_MAX = 500

function rememberFilled(value: string, name: string): void {
  filledValues.delete(value)
  filledValues.set(value, name)
  while (filledValues.size > FILLED_VALUES_MAX) filledValues.delete(filledValues.keys().next().value!)
}

/** Text with every value typed by name replaced by `[NAME]`. */
export function redactBrowserSecrets(text: string): string {
  return redactFilledValues(text, filledValues)
}

export function resetBrowserSecretsForTests(): void {
  filledValues.clear()
}

interface ProjectRead {
  folder: string
  parsed: ParsedBrowserProjectFile
  approved: boolean
}

function projectOf(manager: BrowserPaneManager, instance: BrowserInstance): ProjectRead | null {
  const folder = manager.projectFolderFor(instance)
  if (!folder) return null
  try {
    const read = readBrowserProjectFile(folder)
    if (!read.exists) return null
    return { folder: read.folder, parsed: read.parsed, approved: browserProjectApprovalState(read) === 'trusted' }
  } catch {
    return null
  }
}

function pageUrlOf(instance: BrowserInstance): string {
  try {
    return instance.pageView.webContents.getURL() || instance.currentUrl
  } catch {
    return instance.currentUrl
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

/**
 * The text `type` or `fill` sends: a test account's value when the agent typed its name, the text
 * itself otherwise. Errors never carry a value.
 */
export async function resolveTypedText(this: BrowserPaneManager, instance: BrowserInstance, text: string): Promise<string> {
  const project = projectOf(this, instance)
  if (!project) return text
  let target
  try {
    target = findFillTarget(project.parsed, text)
  } catch (error) {
    if (project.approved) throw error
    return text
  }
  if (!target) return text
  if (!project.approved) {
    throw new Error(`${target.name} is a test account of this project's .nexgile/browser.json, which the user has not approved (or which changed since they did). Nothing was typed. The user approves it in Settings > Browser.`)
  }
  const pageUrl = pageUrlOf(instance)
  const environment = environmentForUrl(project.parsed, pageUrl)
  if (environment?.name !== target.environment.name) {
    throw new Error(`${target.name} is for the ${target.environment.name} environment${target.environment.url ? ` (${target.environment.url})` : ''}, and this page (${originOf(pageUrl) || 'no page'}) is not on it. Nothing was typed.`)
  }
  const state = stateOf(instance)
  const value = await resolveFillValue(target, { folder: project.folder, parsed: project.parsed, generated: state.generated })
  // A plain email or user name is not a secret: the agent may see it (to check "Signed in as …")
  if (target.ref.kind !== 'literal') rememberFilled(value, target.name)
  if (target.field === 'password') state.attempt = true
  mainLog.info(`[browser-pane] typed test account ${target.name} id=${instance.id}`)
  return value
}

/** Cookies and site storage restored for the browser session, from the saved sign-in. */
async function applySavedState(instance: BrowserInstance, saved: unknown): Promise<number> {
  const state = saved as { cookies?: Electron.Cookie[]; origins?: Array<{ origin: string; items: Record<string, string> }> } | null
  const ses = instance.pageView.webContents.session
  let restored = 0
  for (const cookie of state?.cookies ?? []) {
    const host = (cookie.domain ?? '').replace(/^\./, '')
    if (!host || !cookie.name) continue
    try {
      await ses.cookies.set({
        url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path ?? '/'}`,
        name: cookie.name,
        value: cookie.value,
        ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
        path: cookie.path ?? '/',
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        ...(cookie.expirationDate ? { expirationDate: cookie.expirationDate } : {}),
        ...(cookie.sameSite && cookie.sameSite !== 'unspecified' ? { sameSite: cookie.sameSite } : {}),
      })
      restored += 1
    } catch (error) {
      mainLog.warn(`[browser-pane] could not restore cookie ${cookie.name} for ${host}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const pending = stateOf(instance).pendingStorage
  for (const entry of state?.origins ?? []) {
    if (entry && typeof entry.origin === 'string' && entry.items && typeof entry.items === 'object') pending.set(entry.origin, entry.items)
  }
  return restored
}

/**
 * Before the browser opens `url`: the agent's first navigation learns the project's test-account
 * names, and a page of an environment with a saved sign-in opens with it. Returns notes for the agent.
 */
export async function prepareNavigation(this: BrowserPaneManager, instance: BrowserInstance, url: string): Promise<string[]> {
  const notes: string[] = []
  const project = projectOf(this, instance)
  if (!project) return notes
  const state = stateOf(instance)
  if (!state.accountsNoted) {
    state.accountsNoted = true
    const note = project.approved ? testAccountsNote(project.parsed) : unapprovedAccountsNote(project.parsed)
    if (note) notes.push(note)
  }
  if (!project.approved) return notes
  const environment = environmentForUrl(project.parsed, url)
  if (!environment || environment.kind === 'production' || state.checked.has(environment.name)) return notes
  state.checked.add(environment.name)
  try {
    const saved = (await listBrowserSignIns(project.folder)).find(s => s.environment === environment.name && s.session === instance.browserSession)
    if (!saved) return notes
    const data = await getBrowserSignInState(project.folder, environment.name, instance.browserSession)
    if (!data) return notes
    const cookies = await applySavedState(instance, data)
    state.signIns.set(environment.name, {
      environment: environment.name,
      kind: environment.kind,
      offer: false,
      dismissed: false,
      saved: { savedAt: saved.savedAt, expiresAt: saved.expiresAt },
      restored: { savedAt: saved.savedAt },
    })
    notes.push(`This browser session opened with the sign-in the user saved for the ${environment.name} environment on ${day(saved.savedAt)}, so the site should already know them. If it asks you to sign in anyway, that saved sign-in no longer works: sign in as usual, and the user is offered to save the new one.`)
    this.noteStep(instance, `Opened with the sign-in saved for ${environment.name} on ${day(saved.savedAt)}`)
    mainLog.info(`[browser-pane] restored sign-in env=${environment.name} session=${instance.browserSession} cookies=${cookies} id=${instance.id}`)
    this.emitStateChange(instance)
  } catch (error) {
    mainLog.warn(`[browser-pane] could not restore the sign-in for ${environment.name}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return notes
}

/** The page's site storage of a restored sign-in, once, for the page preload (before the page runs). */
export function handleRestoreStorage(this: BrowserPaneManager, event: IpcMainEvent, payload: unknown): void {
  const instance = this.findInstanceByPageWebContentsId(event.sender.id)
  const origin = payload && typeof (payload as { origin?: unknown }).origin === 'string' ? (payload as { origin: string }).origin : ''
  const state = instance ? states.get(instance) : undefined
  const items = state?.pendingStorage.get(origin) ?? null
  if (items) state!.pendingStorage.delete(origin)
  event.returnValue = items
}

/** Whether the page shows a password field (so a sign-in has not gone through). */
async function showsPasswordField(instance: BrowserInstance): Promise<boolean | null> {
  try {
    return await instance.pageView.webContents.executeJavaScript(
      `Array.from(document.querySelectorAll('input[type=password]')).some(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' })`,
      false,
    ) === true
  } catch {
    return null
  }
}

/** Offer to keep the sign-in of the page's environment. While one is saved, only for a new sign-in. */
function offerSignIn(manager: BrowserPaneManager, instance: BrowserInstance, signedIn: boolean): void {
  const state = stateOf(instance)
  const record = state.currentEnvironment ? state.signIns.get(state.currentEnvironment) : undefined
  if (!record || record.kind === 'production' || record.dismissed || record.offer || (record.saved && !signedIn)) return
  record.offer = true
  mainLog.info(`[browser-pane] offering to keep the sign-in env=${record.environment} id=${instance.id}`)
  manager.emitStateChange(instance)
}

/** A page committed: know its environment (and its saved sign-in), and see whether a sign-in went through. */
export function notePageCommitted(this: BrowserPaneManager, instance: BrowserInstance): void {
  const state = states.get(instance)
  const project = projectOf(this, instance)
  if (!project?.approved) {
    if (state) state.currentEnvironment = null
    return
  }
  const s = stateOf(instance)
  const environment = environmentForUrl(project.parsed, pageUrlOf(instance))
  const previous = s.currentEnvironment
  s.currentEnvironment = environment && environment.kind !== 'production' ? environment.name : null
  if (environment && environment.kind !== 'production' && !s.signIns.has(environment.name)) {
    const record: SignInRecord = { environment: environment.name, kind: environment.kind, offer: false, dismissed: false }
    s.signIns.set(environment.name, record)
    void listBrowserSignIns(project.folder).then((list) => {
      const saved = list.find(x => x.environment === environment.name && x.session === instance.browserSession)
      if (saved && !record.saved) {
        record.saved = { savedAt: saved.savedAt, expiresAt: saved.expiresAt }
        this.emitStateChange(instance)
      }
    }, () => {})
  }
  if (previous !== s.currentEnvironment) this.emitStateChange(instance)
  if (s.attempt && s.currentEnvironment) {
    if (s.checkTimer) clearTimeout(s.checkTimer)
    s.checkTimer = setTimeout(() => {
      s.checkTimer = null
      void showsPasswordField(instance).then((shows) => {
        if (shows !== false || !s.attempt) return
        s.attempt = false
        offerSignIn(this, instance, true)
      })
    }, 600)
  }
}

/** The user handed the session back after a takeover: they may have signed in. */
export function noteHandedBack(this: BrowserPaneManager, instance: BrowserInstance): void {
  const state = states.get(instance)
  if (!state?.currentEnvironment) return
  void showsPasswordField(instance).then((shows) => {
    if (shows === false) offerSignIn(this, instance, false)
  })
}

/** The sign-in bar's state for the page shown now. */
export function signInInfo(instance: BrowserInstance): BrowserSignInInfo | undefined {
  const state = states.get(instance)
  const record = state?.currentEnvironment ? state.signIns.get(state.currentEnvironment) : undefined
  if (!record || (!record.offer && !record.saved)) return undefined
  return {
    environment: record.environment,
    kind: record.kind,
    session: instance.browserSession,
    offer: record.offer,
    ...(record.saved ? { saved: { ...record.saved } } : {}),
    ...(record.restored ? { restored: { ...record.restored } } : {}),
  }
}

/** The environment's cookies and the page's site storage, as a saved sign-in keeps them. */
async function exportState(instance: BrowserInstance, environment: BrowserEnvironment, parsed: ParsedBrowserProjectFile) {
  const wc = instance.pageView.webContents
  const all = await wc.session.cookies.get({})
  const cookies = all.filter(cookie => !!cookie.domain && cookieBelongsToEnvironment(environment, cookie.domain))
  const origins: Array<{ origin: string; items: Record<string, string> }> = []
  const url = pageUrlOf(instance)
  if (environmentForUrl(parsed, url)?.name === environment.name) {
    try {
      const entries = JSON.parse(await wc.executeJavaScript('JSON.stringify(Object.entries(window.localStorage))', false) as string) as Array<[string, string]>
      if (entries.length > 0) origins.push({ origin: new URL(url).origin, items: Object.fromEntries(entries) })
    } catch {
      // a page without storage
    }
  }
  return { cookies, origins }
}

/** Save, Not now or Forget, from the Browser panel's sign-in bar. */
export async function signInAction(this: BrowserPaneManager, id: string, action: BrowserSignInAction): Promise<{ ok: boolean; error?: string }> {
  const instance = this.instances.get(id)
  const state = instance ? states.get(instance) : undefined
  const record = state?.currentEnvironment ? state.signIns.get(state.currentEnvironment) : undefined
  if (!instance || !state || !record) return { ok: false, error: 'This page is not on an environment of the project.' }
  const project = projectOf(this, instance)
  if (!project?.approved) return { ok: false, error: 'The project\'s .nexgile/browser.json is not approved.' }

  if (action === 'dismiss') {
    record.offer = false
    record.dismissed = true
    this.emitStateChange(instance)
    return { ok: true }
  }

  if (action === 'forget') {
    await forgetBrowserSignIn(project.folder, record.environment, instance.browserSession)
    delete record.saved
    delete record.restored
    record.offer = false
    this.noteStep(instance, `Forgot the sign-in saved for ${record.environment}`)
    this.emitStateChange(instance)
    return { ok: true }
  }

  const environment = project.parsed.environments.find(e => e.name === record.environment)
  if (!environment) return { ok: false, error: `The ${record.environment} environment is no longer in .nexgile/browser.json.` }
  if (environment.kind === 'production') return { ok: false, error: `A production environment's sign-in is never saved: signing in to ${environment.name} stays your decision each time.` }
  const data = await exportState(instance, environment, project.parsed)
  if (data.cookies.length === 0 && data.origins.length === 0) return { ok: false, error: `The browser holds no sign-in for ${environment.name} to save.` }
  const saved = await saveBrowserSignIn({
    folder: project.folder,
    environment: environment.name,
    kind: environment.kind,
    session: instance.browserSession,
    cookies: data.cookies.length,
    sites: [...new Set(data.cookies.map(cookie => (cookie.domain ?? '').replace(/^\./, '')).filter(Boolean))],
    state: data,
  })
  record.saved = { savedAt: saved.savedAt, expiresAt: saved.expiresAt }
  delete record.restored
  record.offer = false
  this.noteStep(instance, `Saved the sign-in for ${environment.name}`)
  mainLog.info(`[browser-pane] saved sign-in env=${environment.name} session=${instance.browserSession} cookies=${data.cookies.length} id=${instance.id}`)
  this.emitStateChange(instance)
  return { ok: true }
}

/** A closed browser forgets what it held (the saved sign-in stays in the keychain). */
export function dropSignInState(instance: BrowserInstance): void {
  const state = states.get(instance)
  if (state?.checkTimer) clearTimeout(state.checkTimer)
  states.delete(instance)
}
