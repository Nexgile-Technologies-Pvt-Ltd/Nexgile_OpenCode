/**
 * Sign-ins of a test environment that hold for the whole organisation, in the browsers of one workspace (SHW-9, #2347;
 * docs/cloud/browser-sign-ins.md). The platform keeps them (`SharedSignInsPlatform`, the runner's connection to it), here they are used:
 *
 * - **Handed over.** The first time that a browser opens an environment of the approved project file it gets the organisation's sign-in, when the
 *   workspace has none of its own. Only the browser "main": one with a name of its own is there to be somebody else.
 * - **Refused.** A page that asks for a sign-in all the same is looked at after each load. A newer sign-in is taken, or this runner signs in again
 *   with the shared test account, when the platform gives it the turn, and the page is opened again. That is done a few times and no more, and the
 *   agent hears each time in words what happened.
 * - **Ended.** Its cookies and the storage of its sites go out of each browser that has them, also out of a profile on disk and out of a page that
 *   is parked.
 *
 * Whoever signs in here themselves, or signs out, is left alone from then on: it is their browser. While a person has the browser nothing is done.
 * Cookies and storage are never in a log, a result or a file of this class; their values are hidden in what the agent reads.
 */
import type { BrowserContext, Cookie, Page } from 'playwright-core'
import { fillName, type BrowserEnvironment, type ParsedBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { cookieBelongsToEnvironment, environmentForUrl } from '@nexgile/shared/config/browser-test-accounts'
import { DEFAULT_BROWSER_SESSION } from '@nexgile/shared/protocol'
import type { TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import type { BrowserHostLog } from './log'
import type { StorageState } from './profiles'
import { asksToSignIn, isSignInAddress, isSignOutAddress, signInByItself, type SignInProblem, type SignInResult } from './sign-in-form'
import { exportSignIn, restoreStorageScript, savedCookies, savedOrigins, type SavedSignInState, type SignInBrowser } from './sign-ins'

/** An environment as the platform knows it: by its name and its address, with what the same file marks as production. */
export interface SharedPlace {
  environment: string
  address: string
  kind: 'local' | 'dev' | 'staging' | 'preview'
  production: Array<{ environment: string; address: string }>
}
export interface SharedTestAccount {
  name: string
  user: string
  password: string
  authenticator?: string | undefined
}
/** The one that an administrator shared, with the hosts where its password may be typed: a project file that names more sites gets it nowhere else. */
export interface SharedAccountAt extends SharedTestAccount {
  sites: string[]
}
interface Version {
  id: string
  version: number
}
export type SharedAnswer =
  | { is: 'none' }
  | ({ is: 'there'; state: string; savedAt: string; endsAt: string; account: string | null } & Version)
  | ({ is: 'turn'; turn: string; account: SharedAccountAt } & Version)
  | ({ is: 'wait'; seconds: number } & Version)
  | ({ is: 'over'; why: 'ended' | 'failed' | 'alone'; account: SharedAccountAt | null } & Version)

/** What a browser of this workspace holds, without any value: enough to take it out again, also after the runner started anew. */
export interface HeldSignIn extends Version {
  /** The member whose profile has it; null: the one of the workspace. */
  profile: string | null
  environment: string
  url: string
  sites: string[]
}

export interface SharedSignInsPlatform {
  /** Whether the organisation has it switched on, as far as this runner knows. */
  isOn(): boolean
  /** The address as the platform writes it; null: none is kept for it. */
  addressOf(url: string | undefined): string | null
  /** Null: the platform did not answer. */
  open(asked: SharedPlace & { refused: Version | null; renews: boolean }): Promise<SharedAnswer | null>
  renewed(result: { id: string; turn: string; result: { is: 'done'; state: string } | { is: 'failed'; why: SignInProblem } }): Promise<{ version: number | null; endsAt: string | null } | null>
  account(asked: SharedPlace & { account: string }): Promise<SharedAccountAt | null>
  offer(asked: SharedPlace & { person: string; sites: string[]; state: string; accounts: SharedTestAccount[]; account: string | null }): Promise<{ id: string; until: string } | { refused: string }>
  /** What the profiles on disk hold, kept over a restart. */
  held: { list(): readonly HeldSignIn[]; put(held: HeldSignIn): void; drop(profile: string | null, id: string): void }
}

export interface SharedSignInsHost {
  now(): number
  sleep(ms: number): Promise<void>
  log: BrowserHostLog
  project(browser: SignInBrowser): TypedSecretsProject | null
  /** The member whose profile it saves; undefined: it saves none. */
  profileOf(browser: SignInBrowser): string | null | undefined
  context(browser: SignInBrowser): BrowserContext | null
  page(browser: SignInBrowser): Page | null
  /** A page beside the one that people see, in the same browser and under the same rules. Null: the browser is closed. */
  openAside(browser: SignInBrowser): Promise<Page | null>
  /** What the page now shown was asked for as, how, and whether somebody gave the address (`typed`) or the page before it. */
  arrived(browser: SignInBrowser): { url: string; method: string; typed: boolean } | null
  /** Whether a person has the browser now. */
  isWithPerson(browser: SignInBrowser): boolean
  /** Whether the agent answers pages itself, or took the network away: what the browser shows then says nothing about the environment. */
  isMadeUp(browser: SignInBrowser): boolean
  refusal(browser: SignInBrowser): string | undefined
  /** Whether the workspace's own sign-in is in use there. */
  hasOwn(browser: SignInBrowser, environment: string): boolean
  /** The agent is typing a password of its own. */
  isSigningIn(browser: SignInBrowser): boolean
  changed(browser: SignInBrowser): void
  noteStep(browser: SignInBrowser, text: string): void
  /** From now on `value` is shown as `[name]`. */
  hide(value: string, name: string): void
  browsers(): Iterable<SignInBrowser>
  /** The cookies and the storage of a browser that is parked and has no profile on disk. */
  parked(browser: SignInBrowser): StorageState | undefined
  setParked(browser: SignInBrowser, state: StorageState): void
  /** Changes the profile of a member on disk, when there is one. */
  changeProfile(profile: string | null, change: (state: StorageState) => StorageState): void
  /** Writes the profile of an open browser now. */
  saveProfile(browser: SignInBrowser): Promise<void>
}

interface Holds extends Version {
  environment: BrowserEnvironment
  savedAt: number
  /** Null: not known, because this workspace signed in for itself. */
  endsAt: number | null
  /** Takes the script that writes the storage of its sites out again. */
  script: { dispose(): Promise<void> } | null
}
interface InEnvironment {
  /** The first look, before the browser opened it. */
  asked: boolean
  holds: Holds | null
  /** Somebody signed in or out here themselves. */
  own: boolean
  /** A person who has the browser saw the form, and then a page behind it. */
  form: 'seen' | 'passed' | null
  /** When the browser was signed in by itself. */
  at: number[]
  /** The last one that the environment did not take from this browser: it is not brought here again. */
  bad: Version | null
  /** When signing in again did not work from here. */
  failedAt: number | null
  told: Set<string>
  /** When the platform had none. */
  noneAt: number | null
  /** The last page that did not ask for a sign-in. */
  lastGood: string | null
}
interface Found {
  project: TypedSecretsProject
  environment: BrowserEnvironment
  place: SharedPlace
}
interface InBrowser {
  environments: Map<string, InEnvironment>
  /** A page came that nobody has looked at. */
  look: boolean
  running: Promise<void> | null
  /** What the agent does not know yet. */
  notes: string[]
  timer: ReturnType<typeof setTimeout> | null
}

/** So often a browser is signed in by itself within `AGAIN_MS`. */
const TIMES = 3
const AGAIN_MS = 15 * 60_000
/** A runner that signs in again has so long, less than its turn on the platform. */
export const SIGN_IN_MS = 75_000
/** So long a browser waits while another workspace signs in. */
const WAITS_MS = 100_000
const ASKS_EVERY_MS = 3_000
/** So long a person waits for a first page, while another workspace signs in again. */
const PERSON_WAITS_MS = 20_000
/** So long after a page came it is looked at when no agent does it. */
const LOOKS_AFTER_MS = 900
const OPENS_MS = 30_000
/** A page that draws itself does so after it loaded. */
const DRAWN_AFTER_MS = 400
/** So long the answer that there is none holds for a browser that asks for each page. */
const NONE_FOR_MS = 60_000
export const NOT_TO_SHARE = 'This page is not on a test environment whose sign-in can be shared with the organisation.'
/** A value of a cookie or of a site's storage that is long enough to be a key is hidden in what the agent reads. */
const HIDES_FROM = 16
const HIDES_AT_MOST = 200

const day = (at: number): string => new Date(at).toISOString().slice(0, 10)
const WHY: Record<SignInProblem, string> = {
  no_form: 'no fields for it were found on the page',
  not_let_in: 'the environment did not let the test account in',
  asks_more: 'the environment asks for something else than the password and the code of a test account, or it asks at an address that nobody shared the account for',
  not_open: 'the environment did not open',
}

const CARE = 'Do not sign out there: that would sign out every workspace that uses it. To be somebody else, use a browser session with a name of its own.'
const WHAT = 'Sign in with a test account of the project if there is one. Otherwise tell the person that an Owner or Admin has to sign in and share it again (Settings, Browser sign-ins).'
const LOOK_AGAIN = ', and the page was opened again. Look at the page again before you go on'
/** What the agent hears, each once. */
const WORDS = {
  there: (name: string, on: string) => `This browser opened with your organisation's sign-in for the ${name} environment, made on ${on}, so the site should already know you. ${CARE}`,
  newer: (name: string) => `The ${name} environment had ended the sign-in that this browser had. Your organisation has a newer one: the browser has it now${LOOK_AGAIN}. ${CARE}`,
  renewed: (name: string, account: string, late: boolean) => `The ${name} environment had ended your organisation's sign-in. The browser signed in again by itself with the shared test account "${account}"${late ? LOOK_AGAIN : ''}. ${CARE}`,
  alone: (name: string, account: string, late: boolean) => `The ${name} environment takes a sign-in only from where it was made, so your organisation's did not work here. The browser signed in for this workspace alone, with the shared test account "${account}"${late ? LOOK_AGAIN : ''}.`,
  waits: (name: string) => `Your organisation's sign-in for the ${name} environment ended, and another workspace has been signing in again for a while. Try again in a minute, or sign in with a test account of the project.`,
  tied: (name: string) => `The ${name} environment takes a sign-in only from where it was made, so your organisation's does not work in this workspace. ${WHAT}`,
  over: (name: string) => `Your organisation's sign-in for the ${name} environment does not work any more, and nothing signs in again by itself. ${WHAT}`,
  failed: (name: string, why: string | null) => `Your organisation's sign-in for the ${name} environment ended, and signing in again by itself did not work${why ? `: ${why}` : ' the last time'}. It is not tried again now. ${WHAT}`,
  often: (name: string) => `The ${name} environment ended the sign-in several times in a few minutes, so the browser does not sign in again by itself now. ${WHAT}`,
  ended: (name: string) => `Your organisation's sign-in for the ${name} environment was ended, so this browser is signed out there. ${WHAT}`,
}

/** The cookies that a sign-in of `environment` may hold: none that the file's production environments would get too. */
export function onlyOf(environment: BrowserEnvironment, parsed: Pick<ParsedBrowserProjectFile, 'environments'>, cookies: readonly Cookie[]): Cookie[] {
  const production = parsed.environments.filter((e) => e.kind === 'production')
  return cookies.filter((cookie) => !!cookie.domain && cookieBelongsToEnvironment(environment, cookie.domain) && !production.some((p) => cookieBelongsToEnvironment(p, cookie.domain)))
}

/** The strings in a value that could be a key, also those inside of JSON. */
function* keysIn(value: string): Generator<string> {
  const plain = value.trim()
  if (plain.startsWith('{') || plain.startsWith('[')) {
    try {
      const inside: unknown[] = [JSON.parse(plain)]
      while (inside.length > 0) {
        const next = inside.pop()
        if (typeof next === 'string') yield* keysIn(next)
        else if (next && typeof next === 'object') inside.push(...Object.values(next))
      }
      return
    } catch {
      // no JSON
    }
  }
  if (plain.length >= HIDES_FROM && plain.length <= 8_192 && !/\s/.test(plain)) yield plain
}

export function hiddenValuesOf(state: SavedSignInState): string[] {
  const values = new Set<string>()
  for (const value of [...state.cookies.map((c) => c.value), ...state.origins.flatMap((o) => o.localStorage.map((item) => item.value))]) {
    for (const key of keysIn(value)) {
      values.add(key)
      if (values.size === HIDES_AT_MOST) return [...values]
    }
  }
  return [...values]
}

/** A profile without what belongs to the environment. */
export function withoutEnvironment(state: StorageState, environment: Pick<BrowserEnvironment, 'url' | 'sites'>): StorageState {
  const one = asEnvironment(environment)
  return {
    cookies: state.cookies.filter((cookie) => !cookieBelongsToEnvironment(one, cookie.domain)),
    origins: state.origins.filter((entry) => !belongs(one, entry.origin)),
  }
}
const belongs = (environment: BrowserEnvironment, url: string): boolean => environmentForUrl({ environments: [environment] } as unknown as ParsedBrowserProjectFile, url) !== null
const asEnvironment = (e: Pick<BrowserEnvironment, 'url' | 'sites'>): BrowserEnvironment => ({ name: 'e', kind: 'dev', groups: [], block: [], accounts: {}, whileAway: false, ...e }) as BrowserEnvironment

export class SharedSignIns {
  private readonly states = new Map<string, InBrowser>()

  constructor(private readonly host: SharedSignInsHost, private readonly platform: SharedSignInsPlatform) {}

  private stateOf(browser: SignInBrowser): InBrowser {
    let state = this.states.get(browser.id)
    if (!state) this.states.set(browser.id, (state = { environments: new Map(), look: false, running: null, notes: [], timer: null }))
    return state
  }
  private inEnvironment(browser: SignInBrowser, name: string): InEnvironment {
    const { environments } = this.stateOf(browser)
    let one = environments.get(name)
    if (!one) environments.set(name, (one = { asked: false, holds: null, own: false, form: null, at: [], bad: null, failedAt: null, told: new Set(), noneAt: null, lastGood: null }))
    return one
  }

  /** The environment of `url`, when a sign-in of the organisation may be used there by this browser. */
  private placeOf(browser: SignInBrowser, url: string): Found | null {
    return browser.browserSession === DEFAULT_BROWSER_SESSION ? this.environmentOf(browser, url) : null
  }
  private environmentOf(browser: SignInBrowser, url: string): Found | null {
    if (!this.platform.isOn()) return null
    const project = this.host.project(browser)
    // a test run of a case and a try-out sign in as somebody, or as nobody, on purpose
    if (!project?.approved || project.tryOut || project.project) return null
    const environment = environmentAt(project.parsed, url)
    if (!environment || environment.kind === 'production') return null
    const address = this.platform.addressOf(environment.url)
    if (!address) return null
    return { project, environment, place: { environment: environment.name, address, kind: environment.kind, production: productionOf(project.parsed) } }
  }

  /** Whether the sign-in of the page shown now can be shared (the panel's bar). */
  isPossible(browser: SignInBrowser): boolean {
    return this.placeOf(browser, browser.url) !== null
  }
  /** The organisation's sign-in that the page shown now is open with. */
  shown(browser: SignInBrowser): { savedAt: number; endsAt: number | null } | undefined {
    const place = this.states.has(browser.id) ? this.placeOf(browser, browser.url) : null
    const holds = place && this.stateOf(browser).environments.get(place.environment.name)?.holds
    return holds ? { savedAt: holds.savedAt, endsAt: holds.endsAt } : undefined
  }

  // -- Handing over ---------------------------------------------------------

  /** Before the browser opens `url` for the first time. Notes for the agent. */
  async before(browser: SignInBrowser, url: string): Promise<string[]> {
    const found = this.placeOf(browser, url)
    if (!found) return []
    const { environment, place } = found
    const here = this.inEnvironment(browser, environment.name)
    if (here.asked || here.own || this.host.hasOwn(browser, environment.name) || this.host.isMadeUp(browser)) return []
    const refusal = this.host.refusal(browser)
    if (refusal) return []
    const context = this.host.context(browser)
    if (!context) return []
    here.asked = true
    const profile = this.host.profileOf(browser)
    const kept = profile === undefined ? undefined : this.platform.held.list().find((h) => h.profile === profile && h.environment === environment.name)
    try {
      // cookies of a sign-in that somebody made here: the page says whether they still hold
      if (!kept && onlyOf(environment, found.project.parsed, await context.cookies()).length > 0) return []
      const first = { refused: null, kept: kept ?? null, from: [url, environment.url ?? url], isFirst: true as const }
      if (!this.host.isWithPerson(browser)) return await this.getsOne(browser, found, first)
      // a page never changes under the hands of a person: whether the site still takes it is seen before they open it. The agent hears of it later
      this.stateOf(browser).notes.push(...await this.getsOne(browser, found, { ...first, again: () => this.rootAsks(browser, environment), waits: PERSON_WAITS_MS }))
      return []
    } catch (error) {
      this.failed(browser, place, error)
      return []
    }
  }

  private failed(browser: SignInBrowser, place: Pick<SharedPlace, 'environment'>, error: unknown): void {
    this.host.log.warn(`browser.shared_sign_in failed env=${place.environment} instance=${browser.id}: ${error instanceof Error ? error.name : 'error'}`)
  }

  /**
   * Asks the platform until the browser is signed in or nobody can do it. `kept`: what the profile has from before. `again`: opens the page
   * once more and says whether it still asks for a sign-in. `isFirst`: the browser did not open the environment yet.
   */
  private async getsOne(
    browser: SignInBrowser,
    { project, environment, place }: Found,
    o: { refused: Version | null; kept: Version | null; from: string[]; again: () => Promise<boolean>; isFirst?: undefined } | { refused: null; kept: Version | null; from: string[]; again?: () => Promise<boolean>; isFirst: true; waits?: number },
  ): Promise<string[]> {
    const here = this.inEnvironment(browser, environment.name)
    let { refused, kept } = o
    const waitsUntil = this.host.now() + (o.isFirst && o.waits ? o.waits : WAITS_MS)
    const isLate = !o.isFirst
    if (refused) here.bad = refused
    const say = (key: string, text: string, step: string): string[] => {
      if (here.told.has(key)) return []
      here.told.add(key)
      this.host.noteStep(browser, step)
      return [text]
    }
    const often = () => say('often', WORDS.often(environment.name), `The sign-in for ${environment.name} was refused again`)
    for (;;) {
      if (here.own) return []
      const mayTry = here.at.filter((at) => at > this.host.now() - AGAIN_MS).length < TIMES
      const answer = await this.platform.open({ ...place, refused, renews: mayTry })
      const context = this.host.context(browser)
      if (!answer || !context) return []
      if (answer.is === 'wait') {
        if (this.host.now() >= waitsUntil) return say(`wait ${answer.id}`, WORDS.waits(environment.name), `Another workspace signs in to ${environment.name} again`)
        await this.host.sleep(Math.min(ASKS_EVERY_MS, answer.seconds * 1000))
        continue
      }
      if (answer.is === 'none' || answer.is === 'over') {
        if (here.holds || kept) await this.takeOut(browser, environment, here)
        this.forgets(browser, environment.name, here)
        if (answer.is === 'none') {
          here.noneAt = this.host.now()
          return []
        }
        if (answer.why === 'ended') return say(`over ${answer.id} ${answer.version}`, WORDS.over(environment.name), `The organisation's sign-in for ${environment.name} is over`)
        const { account } = answer
        if (answer.why === 'alone' && !account) return say(`tied ${answer.id} ${answer.version}`, WORDS.tied(environment.name), `The organisation's sign-in for ${environment.name} does not work from here`)
        // what went wrong here was said then
        if (here.failedAt !== null && this.host.now() - here.failedAt < AGAIN_MS) return []
        if (account && mayTry) {
          here.at.push(this.host.now())
          const result = await this.signsIn(browser, environment, account, o.from)
          if (result.is === 'done') {
            await this.holds(browser, environment, here, { id: answer.id, version: answer.version, savedAt: this.host.now(), endsAt: null, script: null })
            here.failedAt = null
            if (!o.isFirst) await o.again()
            return say(`alone ${answer.id}`, WORDS.alone(environment.name, account.name, isLate), `Signed in to ${environment.name} with the organisation's test account, for this workspace alone`)
          }
          here.failedAt = this.host.now()
          return say(`failed ${answer.id} ${answer.version}`, WORDS.failed(environment.name, WHY[result.why]), `Signing in to ${environment.name} again did not work: ${WHY[result.why]}`)
        }
        if (!mayTry) return often()
        return say(`over ${answer.id} ${answer.version}`, WORDS.failed(environment.name, null), `Signing in to ${environment.name} again did not work the last time`)
      }
      if (!mayTry) return often()
      if (answer.is === 'turn') {
        here.at.push(this.host.now())
        await this.takeOut(browser, environment, here)
        const result = await this.signsIn(browser, environment, answer.account, o.from)
        const now = this.host.context(browser)
        if (!now) return [] // the browser is gone: the turn ends by itself, and another one gets it
        const state = result.is === 'done' ? await this.stateIn(now, environment, project.parsed) : null
        if (result.is === 'failed' || !state) {
          const why = result.is === 'failed' ? result.why : 'not_let_in'
          here.failedAt = this.host.now()
          await this.platform.renewed({ id: answer.id, turn: answer.turn, result: { is: 'failed', why } })
          this.host.log.info(`browser.shared_sign_in not_renewed env=${environment.name} reason=${why} instance=${browser.id}`)
          return say(`failed ${answer.id} ${answer.version}`, WORDS.failed(environment.name, WHY[why]), `Signing in to ${environment.name} again did not work: ${WHY[why]}`)
        }
        here.failedAt = null
        const said = await this.platform.renewed({ id: answer.id, turn: answer.turn, result: { is: 'done', state: JSON.stringify(state) } })
        const version = said?.version ?? answer.version + 1
        await this.holds(browser, environment, here, { id: answer.id, version, savedAt: this.host.now(), endsAt: said?.endsAt ? Date.parse(said.endsAt) : null, script: null })
        this.hide(environment.name, state)
        this.host.log.info(`browser.shared_sign_in renewed env=${environment.name} kept=${said?.version != null} instance=${browser.id}`)
        if (!o.isFirst) await o.again()
        return say(`renewed ${answer.id} ${version}`, WORDS.renewed(environment.name, answer.account.name, isLate), `Signed in to ${environment.name} again with the organisation's test account ${answer.account.name}`)
      }
      // there
      const same = kept !== null && kept.id === answer.id && kept.version === answer.version
      const held = { id: answer.id, version: answer.version, savedAt: Date.parse(answer.savedAt), endsAt: Date.parse(answer.endsAt) }
      const state = JSON.parse(answer.state) as SavedSignInState
      this.hide(environment.name, state)
      if (same) {
        // the profile has it already, perhaps with cookies that the site changed since
        await this.holds(browser, environment, here, { ...held, script: null })
        if (o.again && (await o.again())) {
          here.bad = refused = { id: answer.id, version: answer.version }
          kept = null
          continue
        }
        return say(`there ${answer.id} ${answer.version}`, WORDS.there(environment.name, day(held.savedAt)), `Opened with the organisation's sign-in for ${environment.name}`)
      }
      if (here.holds || kept || !o.isFirst) await this.takeOut(browser, environment, here)
      if (!o.isFirst) here.at.push(this.host.now())
      const cookies = onlyOf(environment, project.parsed, savedCookies(state))
      if (cookies.length > 0) await context.addCookies(cookies)
      const origins = savedOrigins(state).filter((entry) => environmentForUrl(project.parsed, entry.origin)?.name === environment.name)
      const script = origins.length > 0 ? await context.addInitScript({ content: restoreStorageScript(origins) }) : null
      await this.holds(browser, environment, here, { ...held, script })
      this.host.log.info(`browser.shared_sign_in opened env=${environment.name} cookies=${cookies.length} origins=${origins.length} instance=${browser.id}`)
      if (!o.again) return say(`there ${answer.id} ${answer.version}`, WORDS.there(environment.name, day(held.savedAt)), `Opened with the organisation's sign-in for ${environment.name}`)
      if (!(await o.again())) {
        return o.isFirst
          ? say(`there ${answer.id} ${answer.version}`, WORDS.there(environment.name, day(held.savedAt)), `Opened with the organisation's sign-in for ${environment.name}`)
          : say(`newer ${answer.id} ${answer.version}`, WORDS.newer(environment.name), `Opened again with the organisation's newer sign-in for ${environment.name}`)
      }
      here.bad = refused = { id: answer.id, version: answer.version }
      kept = null
    }
  }

  /** Signs in on a page beside the one that people see. */
  private async signsIn(browser: SignInBrowser, environment: BrowserEnvironment, account: SharedAccountAt, from: readonly string[]): Promise<SignInResult> {
    this.host.hide(account.password, fillName(environment.name, account.name, 'password'))
    if (account.authenticator) this.host.hide(account.authenticator, fillName(environment.name, account.name, 'authenticator'))
    const page = await this.host.openAside(browser)
    if (!page) return { is: 'failed', why: 'not_open' }
    try {
      return await signInByItself({ page, from, mayTypeAt: (url) => mayTypeAt(url, environment, account), values: account, now: this.host.now, sleep: this.host.sleep, within: SIGN_IN_MS })
    } finally {
      await page.close().catch(() => {})
    }
  }

  private async stateIn(context: BrowserContext, environment: BrowserEnvironment, parsed: ParsedBrowserProjectFile): Promise<SavedSignInState | null> {
    const state = await exportSignIn(context, environment, parsed)
    const own = { ...state, cookies: onlyOf(environment, parsed, state.cookies) }
    return own.cookies.length === 0 && own.origins.length === 0 ? null : own
  }

  private hide(environment: string, state: SavedSignInState): void {
    const name = `${fillName(environment, '', 'password').replace(/_PASSWORD$/, '')}_SIGN_IN`
    for (const value of hiddenValuesOf(state)) this.host.hide(value, name)
  }

  private async holds(browser: SignInBrowser, environment: BrowserEnvironment, here: InEnvironment, held: Omit<Holds, 'environment'>): Promise<void> {
    this.forgets(browser, environment.name, here)
    here.holds = { ...held, environment }
    const profile = this.host.profileOf(browser)
    if (profile !== undefined) this.platform.held.put({ id: held.id, version: held.version, profile, environment: environment.name, url: environment.url ?? '', sites: environment.sites })
    this.host.changed(browser)
  }

  /** The browser has none any more; what it had is out already, or is somebody's own. */
  private forgets(browser: SignInBrowser, name: string, here: InEnvironment): void {
    const profile = this.host.profileOf(browser)
    if (profile !== undefined) for (const kept of this.platform.held.list()) if (kept.profile === profile && kept.environment === name) this.platform.held.drop(profile, kept.id)
    if (!here.holds) return
    void here.holds.script?.dispose().catch(() => {})
    here.holds = null
    this.host.changed(browser)
  }

  /** The environment's cookies and the storage of its sites, out of an open browser. */
  private async takeOut(browser: SignInBrowser, environment: BrowserEnvironment, here: InEnvironment): Promise<void> {
    await here.holds?.script?.dispose().catch(() => {})
    if (here.holds) here.holds.script = null
    const context = this.host.context(browser)
    if (!context) {
      const parked = this.host.parked(browser)
      if (parked) this.host.setParked(browser, withoutEnvironment(parked, environment))
      return
    }
    const parsed = this.host.project(browser)?.parsed ?? { environments: [] }
    for (const { name, domain, path } of onlyOf(environment, parsed, await context.cookies())) await context.clearCookies({ name, domain, path })
    const page = this.host.page(browser)
    if (!page) return
    const state = await context.storageState().catch(() => null)
    const origins = (state?.origins ?? []).map((entry) => entry.origin).filter((origin) => belongs(environment, origin))
    if (origins.length === 0) return
    const cdp = await context.newCDPSession(page)
    try {
      for (const origin of origins) await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb,cache_storage' })
    } finally {
      await cdp.detach().catch(() => {})
    }
  }

  // -- After a page came ----------------------------------------------------

  /** A page committed. It is looked at by the call of the agent that is under way, or a moment later. */
  pageCommitted(browser: SignInBrowser): void {
    if (!this.placeOf(browser, browser.url)) {
      const state = this.states.get(browser.id)
      if (state) state.look = false
      return
    }
    const state = this.stateOf(browser)
    state.look = true
    if (state.timer) clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      state.timer = null
      void this.looked(browser)
    }, LOOKS_AFTER_MS)
    state.timer.unref?.()
  }

  /** What a page sends: whoever signs out does it on purpose, and stays signed out. */
  pageAsked(browser: SignInBrowser, request: { url: string; method: string; navigates: boolean }): void {
    const state = this.states.get(browser.id)
    if (!state || (request.method === 'GET' && !request.navigates) || !isSignOutAddress(request.url)) return
    const name = this.placeOf(browser, request.url)?.environment.name
    const here = name === undefined ? undefined : state.environments.get(name)
    if (here?.holds) this.itself(browser, name!, here)
  }

  /** Somebody signed in with a password of their own, or gave the browser back after they did: from now on it is their sign-in. */
  signedInItself(browser: SignInBrowser, environment: string): void {
    if (!this.platform.isOn() || browser.browserSession !== DEFAULT_BROWSER_SESSION) return
    this.itself(browser, environment, this.inEnvironment(browser, environment))
  }
  handedBack(browser: SignInBrowser): void {
    const place = this.placeOf(browser, browser.url)
    const here = place && this.states.get(browser.id)?.environments.get(place.environment.name)
    if (here?.form === 'passed') this.itself(browser, place!.environment.name, here)
  }
  private itself(browser: SignInBrowser, name: string, here: InEnvironment): void {
    here.own = true
    here.form = null
    this.forgets(browser, name, here)
  }

  /** Looks at the page that came last, and signs in again when it asks for it. What the agent should know since the last time. */
  async after(browser: SignInBrowser): Promise<string[]> {
    await this.looked(browser)
    return this.states.get(browser.id)?.notes.splice(0) ?? []
  }

  private async looked(browser: SignInBrowser): Promise<void> {
    const state = this.states.get(browser.id)
    if (!state) return
    if (state.running) return state.running
    if (!state.look) return
    state.look = false
    state.running = this.looks(browser, state)
      .catch((error: unknown) => this.failed(browser, { environment: '-' }, error))
      .finally(() => { state.running = null })
    return state.running
  }

  private async looks(browser: SignInBrowser, state: InBrowser): Promise<void> {
    const found = this.placeOf(browser, browser.url)
    const page = found && this.host.page(browser)
    if (!found || !page) return
    const { environment } = found
    if (this.host.isMadeUp(browser)) return
    const here = this.inEnvironment(browser, environment.name)
    const shown = browser.url
    const asks = await asksToSignIn(page)
    if (asks === 'no') {
      here.lastGood = shown
      if (here.form !== 'seen') return
      if (this.host.isWithPerson(browser)) here.form = 'passed'
      else this.itself(browser, environment.name, here) // they gave it back a moment before the page was looked at
      return
    }
    if (this.host.isWithPerson(browser)) {
      here.form = 'seen'
      return
    }
    here.form = null
    if (here.own || this.host.isSigningIn(browser) || this.host.refusal(browser)) return
    if (!here.holds && here.noneAt !== null && this.host.now() - here.noneAt < NONE_FOR_MS) return
    const arrived = this.host.arrived(browser)
    const isForm = arrived !== null && isSignInAddress(arrived.url)
    // whoever opens the form by its address wants to see the form
    if (isForm && arrived.typed) return
    const wasSent = arrived !== null && !isForm && isSignInAddress(shown)
    if (!wasSent && !isSamePage(arrived?.url ?? shown, environment.url) && !(await this.rootAsks(browser, environment))) return
    const root = environment.url ?? shown
    const goes = arrived && arrived.method === 'GET' && !isForm && !isSignOutAddress(arrived.url) ? arrived.url : null
    const again = async (): Promise<boolean> => {
      const open = this.host.page(browser)
      // somebody signed out, or took the browser over, in the meantime: it stays as they have it
      if (!open || here.own || this.host.isWithPerson(browser)) return false
      if (goes) await open.goto(goes, { waitUntil: 'load', timeout: OPENS_MS }).catch(() => {})
      else {
        // the page before it, with what was typed there
        await open.goBack({ waitUntil: 'load', timeout: OPENS_MS }).catch(() => {})
        if ((await asksToSignIn(open)) !== 'no') await open.goto(here.lastGood ?? root, { waitUntil: 'load', timeout: OPENS_MS }).catch(() => {})
      }
      await this.host.sleep(DRAWN_AFTER_MS)
      return (await asksToSignIn(open)) !== 'no'
    }
    const refused = here.holds ? { id: here.holds.id, version: here.holds.version } : here.bad
    state.notes.push(...await this.getsOne(browser, found, { refused, kept: null, from: [...new Set([goes ?? here.lastGood ?? root, root])], again }))
  }

  /** Whether the environment itself asks: a page may want a password although it knows who is there. */
  private async rootAsks(browser: SignInBrowser, environment: BrowserEnvironment): Promise<boolean> {
    const page = environment.url ? await this.host.openAside(browser) : null
    if (!page) return false
    try {
      await page.goto(environment.url!, { waitUntil: 'load', timeout: OPENS_MS })
      await this.host.sleep(DRAWN_AFTER_MS)
      return (await asksToSignIn(page)) !== 'no'
    } catch {
      return false
    } finally {
      await page.close().catch(() => {})
    }
  }

  // -- Sharing, and what ends -----------------------------------------------

  /** An Owner or Admin wants to share the sign-in of the page shown now: it goes to the platform, where they say for how long. */
  async offer(browser: SignInBrowser, person: string, accounts: { all: SharedTestAccount[]; used: string | null }): Promise<{ ok: boolean; offer?: { id: string; until: string }; error?: string }> {
    const found = this.placeOf(browser, browser.url)
    const context = this.host.context(browser)
    if (!found || !context) return { ok: false, error: NOT_TO_SHARE }
    const { environment, place, project } = found
    const state = await this.stateIn(context, environment, project.parsed)
    if (!state) return { ok: false, error: `The browser holds no sign-in for ${environment.name} that could be shared.` }
    const said = await this.platform.offer({ ...place, person, sites: sitesOf(state), state: JSON.stringify(state), accounts: accounts.all, account: accounts.used })
    if ('refused' in said) return { ok: false, error: said.refused }
    this.host.log.info(`browser.shared_sign_in offered env=${environment.name} cookies=${state.cookies.length} origins=${state.origins.length} instance=${browser.id}`)
    return { ok: true, offer: { id: said.id, until: said.until } }
  }

  /** The shared test account, for a name that the workspace has no value for. */
  async account(browser: SignInBrowser, environment: BrowserEnvironment, account: string, pageUrl: string): Promise<SharedTestAccount | null> {
    // also where the browser session has a name of its own: whoever is somebody else there types a name
    const found = environment.url ? this.environmentOf(browser, environment.url) : null
    if (found?.environment.name !== environment.name) return null
    const theirs = await this.platform.account({ ...found.place, account })
    return theirs && mayTypeAt(pageUrl, environment, theirs) ? theirs : null
  }

  /** The ones that browsers of this workspace have now, open, parked or on disk. */
  ids(): string[] {
    const ids = new Set(this.platform.held.list().map((held) => held.id))
    for (const state of this.states.values()) for (const here of state.environments.values()) if (here.holds) ids.add(here.holds.id)
    return [...ids]
  }

  /** Somebody ended them: they go out of every browser now. */
  async ended(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return
    const gone = new Set(ids)
    const kept = this.platform.held.list().filter((held) => gone.has(held.id))
    const saves: SignInBrowser[] = []
    for (const browser of this.host.browsers()) {
      const profile = this.host.profileOf(browser)
      const state = this.states.get(browser.id)
      const names = new Set([...(state?.environments ?? [])].flatMap(([name, here]) => (here.holds && gone.has(here.holds.id) ? [name] : [])))
      // another browser of the same profile brought it there
      if (profile !== undefined) for (const held of kept) if (held.profile === profile && !state?.environments.get(held.environment)?.own) names.add(held.environment)
      for (const name of names) {
        const here = this.inEnvironment(browser, name)
        const held = kept.find((k) => k.environment === name)
        const environment = here.holds?.environment ?? (held && asEnvironment(held))
        if (!environment) continue
        const had = here.holds !== null
        await this.takeOut(browser, environment, here).catch((error: unknown) => this.failed(browser, { environment: name }, error))
        this.forgets(browser, name, here)
        if (had) {
          this.host.noteStep(browser, `The organisation's sign-in for ${name} was ended`)
          this.stateOf(browser).notes.push(WORDS.ended(name))
          this.host.log.info(`browser.shared_sign_in ended env=${name} instance=${browser.id}`)
        }
      }
      if (names.size > 0 && profile !== undefined) saves.push(browser)
    }
    for (const held of kept) {
      this.host.changeProfile(held.profile, (state) => withoutEnvironment(state, held))
      this.platform.held.drop(held.profile, held.id)
    }
    // one that was being written while its cookies went out may have come after that
    for (const browser of saves) await this.host.saveProfile(browser)
  }

  /** A closed browser forgets what it held; its profile keeps it. */
  drop(browserId: string): void {
    const state = this.states.get(browserId)
    if (state?.timer) clearTimeout(state.timer)
    this.states.delete(browserId)
  }
}

/** Where the password of a shared account may be typed: on the hosts that whoever shared it signed in at, and not without encryption beside the address itself. */
export function mayTypeAt(url: string, environment: Pick<BrowserEnvironment, 'url'>, { sites }: Pick<SharedAccountAt, 'sites'>): boolean {
  try {
    const { protocol, origin, hostname } = new URL(url)
    return sites.includes(hostname) && (protocol === 'https:' || (environment.url !== undefined && origin === new URL(environment.url).origin))
  } catch {
    return false
  }
}

/** The environment of a page. Where several of the file are on one host, the one whose path the page is below; none when that says nothing. */
export function environmentAt(parsed: ParsedBrowserProjectFile, url: string): BrowserEnvironment | null {
  const all = parsed.environments.filter((one) => belongs(one, url))
  if (all.length < 2) return all[0] ?? null
  const below = (one: BrowserEnvironment): number => {
    try {
      const [page, own] = [new URL(url), new URL(one.url ?? '')]
      const path = own.pathname.replace(/\/+$/, '')
      return page.origin === own.origin && (page.pathname === path || page.pathname.startsWith(`${path}/`)) ? path.length : -1
    } catch {
      return -1
    }
  }
  const best = Math.max(...all.map(below))
  const one = all.filter((each) => below(each) === best)
  return best >= 0 && one.length === 1 ? one[0]! : null
}

const productionOf = (parsed: ParsedBrowserProjectFile): SharedPlace['production'] => parsed.environments.flatMap((e) => (e.kind === 'production' && e.url ? [{ environment: e.name, address: e.url }] : []))
function isSamePage(a: string, b: string | undefined): boolean {
  const plain = (url: string) => { const u = new URL(url); return `${u.origin}${u.pathname.replace(/\/+$/, '')}` }
  try {
    return b !== undefined && plain(a) === plain(b)
  } catch {
    return false
  }
}
export const sitesOf = (state: SavedSignInState): string[] => [...new Set(state.cookies.map((cookie) => cookie.domain.replace(/^\./, '')).filter(Boolean))].slice(0, 20)
