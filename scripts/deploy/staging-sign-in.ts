#!/usr/bin/env bun
/**
 * Signs staging's test people in (OPS-03 step 4.7). The development sign-in never runs in staging (PLT-03 step 12), so
 * every automated run against staging signs its people in through the real sign-in page of the account server's staging
 * client, with the passwords of the `staging` GitHub environment's secret `NEXGILE_STAGING_TEST_USERS`:
 *
 *   [{ "name": "specs-asha", "email": "specs-asha@<staff domain>", "password": "…" }, …]
 *
 * Each entry's `name` is the part of its email before `@`, because WEB-11's `signInAs` loads
 * `<dir>/<part of the email before @>.json` (apps/web/e2e/support/staging-state.ts) while this script writes
 * `<name>.json`; an entry where they differ is refused.
 *
 *   bun scripts/deploy/staging-sign-in.ts --base-url https://app.<staging domain> --out <dir>
 *       [--only specs-asha,specs-ben] [--github-env <file>] [--github-output <file>]
 *
 * It signs every entry in once (`docs-review` never: OPS-09's review needs a person who never signed in) and writes
 * each person's Playwright storage state, the web origin's cookies only, to `<dir>/<name>.json` (folder 0700, files
 * 0600). With `--github-env` it hands later steps `E2E_STORAGE_STATE_DIR` and, when the four `specs-*` people are
 * among them, `E2E_PHASE4_PEOPLE` (`{ "asha": "<email>", … }`, emails only) for SPC-18's `@phase4` run. The workflow
 * deletes the folder when the job ends and never uploads it.
 *
 * Without the secret it prints "waits for staging test accounts", writes `ready=false` and exits 0: the deploy records
 * the run as waiting, so promotion stays blocked. It never prints a password or a cookie value; under GitHub Actions
 * it masks each password first, and an error from the sign-in page has the email's password taken out before it is
 * shown.
 */
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { appendFileSync, chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export const USAGE = 'usage: bun scripts/deploy/staging-sign-in.ts --base-url <https://app.staging…> --out <dir> [--only <name,name>] [--github-env <file>] [--github-output <file>]'
export const WAITS = 'waits for staging test accounts (NEXGILE_STAGING_TEST_USERS in the staging GitHub environment, #580 A)'
/** OPS-09's docs review needs a person who has never signed in, so no run signs this entry in. */
export const NEVER_SIGNED_IN = new Set(['docs-review'])
/** SPC-18's journey: role → entry name (apps/web/e2e/specs/support/phase4-staging.ts PHASE4_STAGING_NAMES). */
export const PHASE4_NAMES = { asha: 'specs-asha', ben: 'specs-ben', chen: 'specs-chen', vik: 'specs-vik' } as const
const LOCAL_PART = /^[A-Za-z0-9._+-]{1,64}$/
const EMAIL = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9.-]{1,253}$/
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

export interface TestUser {
  name: string
  email: string
  password: string
}

export class SignInError extends Error {}

/** `NEXGILE_STAGING_TEST_USERS`, checked; an error names the entry by its position, never its password. */
export function parseTestUsers(raw: string): TestUser[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new SignInError('NEXGILE_STAGING_TEST_USERS is not JSON')
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw new SignInError('NEXGILE_STAGING_TEST_USERS must be a non-empty JSON list of { "name", "email", "password" }')
  const seen = new Set<string>()
  return parsed.map((entry, i) => {
    const where = `NEXGILE_STAGING_TEST_USERS entry ${i + 1}`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new SignInError(`${where} is not an object`)
    const { name, email, password } = entry as Record<string, unknown>
    const extra = Object.keys(entry).filter(k => !['name', 'email', 'password'].includes(k))
    if (extra.length) throw new SignInError(`${where} has keys other than name, email and password: ${extra.slice(0, 3).map(k => k.slice(0, 20)).join(', ')}`)
    if (typeof name !== 'string' || !LOCAL_PART.test(name) || name === '.' || name === '..') throw new SignInError(`${where}: "name" must be the part of the email before @ (letters, digits, . _ + -)`)
    if (typeof email !== 'string' || !EMAIL.test(email)) throw new SignInError(`${where} (${name}): "email" is not an email address`)
    if (email.slice(0, email.indexOf('@')) !== name) throw new SignInError(`${where} (${name}): "name" must equal the part of the email before @, because the web suite loads <part before @>.json`)
    if (typeof password !== 'string' || password.length === 0) throw new SignInError(`${where} (${name}): "password" is missing`)
    if (seen.has(name.toLowerCase())) throw new SignInError(`${where} (${name}): the name is listed twice`)
    seen.add(name.toLowerCase())
    return { name, email, password }
  })
}

/** An https origin, or http on this machine (the local stack): the cookies go there. */
export function checkBaseUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SignInError(`--base-url ${raw.slice(0, 80)} is not a URL`)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) throw new SignInError(`--base-url must be https (or http on this machine), not ${url.protocol}//${url.hostname}`)
  if (url.username || url.password) throw new SignInError('--base-url must not hold a user name or password')
  return new URL(url.origin)
}

/** `text` with every secret replaced and Playwright's call log (which can echo typed text) cut off. */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text.split(/\n\s*Call log:/)[0]!
  // longest first, so a password that holds another one is taken out whole
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) if (secret.length >= 1) out = out.split(secret).join('***')
  return out
}

export interface StoredCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

export interface StorageState {
  cookies: StoredCookie[]
  origins: []
}

/** The cookies the web origin gets (none of the account server's), as `readStagingCookies` reads them. */
export function webOriginCookies(cookies: readonly StoredCookie[], base: URL): StoredCookie[] {
  return cookies.filter(c => c.domain.replace(/^\./, '') === base.hostname)
}

const EMAIL_FIELD = 'input[type="email"]:visible, input[autocomplete="username"]:visible, input[autocomplete="email"]:visible, input[name="email"]:visible, input[name="username"]:visible, input[name="login"]:visible, input[name="login_hint"]:visible, input[id="username"]:visible'
const PASSWORD_FIELD = 'input[type="password"]:visible'

async function onOrigin(page: Page, origin: string, timeout: number): Promise<boolean> {
  return page.waitForURL(url => url.origin === origin, { timeout }).then(() => true, () => false)
}

/** Fills the account server's form: email, then password on the same page or the next (two-step pages). */
async function fillProviderForm(page: Page, user: Pick<TestUser, 'email' | 'password'>, base: URL): Promise<void> {
  await page.waitForLoadState('load')
  const email = page.locator(EMAIL_FIELD).first()
  await email.waitFor({ state: 'visible', timeout: 30_000 })
  await email.fill(user.email)
  const password = page.locator(PASSWORD_FIELD).first()
  if (!(await password.isVisible())) {
    await email.press('Enter')
    // a two-step page shows the password next; a provider that needs none (an existing session, the local stack's
    // development provider) sends the browser back at once
    const next = await Promise.race([
      password.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'password' as const, () => 'none' as const),
      onOrigin(page, base.origin, 30_000).then(back => (back ? ('back' as const) : ('none' as const))),
    ])
    if (next !== 'password') return
  }
  await password.fill(user.password)
  await password.press('Enter')
}

/** OPS-14: a person signed in for the first time accepts the legal documents before `/api/v1/me` answers. */
async function acceptLegalDocuments(context: BrowserContext, base: URL): Promise<void> {
  const required = await context.request.get(`${base.origin}/api/v1/legal/required`, { failOnStatusCode: false })
  if (required.status() !== 200) throw new SignInError(`GET /api/v1/legal/required answered ${required.status()}`)
  const body = (await required.json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
  if (body.required.length === 0) return
  const accepted = await context.request.post(`${base.origin}/api/v1/legal/accept`, {
    headers: { origin: base.origin, 'x-csrf-token': body.csrfToken },
    data: body.required.map(({ document, version }) => ({ document, version })),
    failOnStatusCode: false,
  })
  if (accepted.status() !== 200) throw new SignInError(`POST /api/v1/legal/accept answered ${accepted.status()}`)
}

/** Waits until `/api/v1/me` answers 200 for `email`, accepting the legal documents on the way. */
async function waitForSignedIn(context: BrowserContext, base: URL, email: string, timeout: number): Promise<void> {
  const deadline = Date.now() + timeout
  let last = 'no answer'
  for (let attempt = 0; ; attempt++) {
    const r = await context.request.get(`${base.origin}/api/v1/me`, { failOnStatusCode: false })
    if (r.status() === 200) {
      const me = (await r.json()) as { user?: { email?: string | null } }
      if ((me.user?.email ?? '').toLowerCase() === email.toLowerCase()) return
      last = 'signed in as someone else'
    } else if (r.status() === 403 && ((await r.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code === 'legal_not_accepted') {
      await acceptLegalDocuments(context, base)
      last = 'legal_not_accepted'
    } else {
      last = `status ${r.status()}`
    }
    if (Date.now() >= deadline) throw new SignInError(`GET /api/v1/me did not answer 200 within ${timeout / 1000} s (last: ${last})`)
    await new Promise(r2 => setTimeout(r2, [100, 250, 500, 1000][Math.min(attempt, 3)]))
  }
}

export interface SignInOptions {
  /** A browser to open the person's context in (else one is launched and closed). */
  browser?: Browser
  /** How long the whole sign-in may take. */
  timeoutMs?: number
}

/**
 * Signs one person in through the real sign-in page (`/api/v1/auth/sign-in`, then the account server's form) in a
 * fresh browser context, so the session is new (PLT-04's recent sign-in holds for 5 minutes), and returns the web
 * origin's storage state. Errors never carry the password.
 */
export async function signIn(baseUrl: string, user: Pick<TestUser, 'email' | 'password'>, options: SignInOptions = {}): Promise<StorageState> {
  const base = checkBaseUrl(baseUrl)
  const timeout = options.timeoutMs ?? 90_000
  const browser = options.browser ?? (await chromium.launch())
  const context = await browser.newContext({ baseURL: base.origin })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(timeout)
    await page.goto('/api/v1/auth/sign-in?returnTo=%2F')
    // the sign-in route sends the browser to the account server; an existing session could send it straight back
    const leftWeb = await page.waitForURL(url => url.origin !== base.origin, { timeout: 30_000 }).then(() => true, () => false)
    if (leftWeb) await fillProviderForm(page, user, base)
    if (!(await onOrigin(page, base.origin, timeout))) throw new SignInError(`the account server did not send the browser back to ${base.origin} within ${timeout / 1000} s (still on ${new URL(page.url()).origin}: a wrong password, a second factor or a changed page)`)
    await waitForSignedIn(context, base, user.email, 30_000)
    const cookies = webOriginCookies((await context.storageState()).cookies as StoredCookie[], base)
    if (cookies.length === 0) throw new SignInError(`signing in left no cookie of ${base.origin}`)
    return { cookies, origins: [] }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new SignInError(redact(message, [user.password]))
  } finally {
    await context.close()
    if (!options.browser) await browser.close()
  }
}

/** `E2E_PHASE4_PEOPLE` from the four `specs-*` entries, or null when one is missing. Emails only. */
export function phase4People(users: readonly TestUser[]): Record<keyof typeof PHASE4_NAMES, string> | null {
  const out: Partial<Record<keyof typeof PHASE4_NAMES, string>> = {}
  for (const [role, name] of Object.entries(PHASE4_NAMES) as [keyof typeof PHASE4_NAMES, string][]) {
    const user = users.find(u => u.name === name)
    if (!user) return null
    out[role] = user.email
  }
  return out as Record<keyof typeof PHASE4_NAMES, string>
}

export interface SignInArgs {
  baseUrl: string
  out: string
  only: string[] | null
  githubEnv: string | null
  githubOutput: string | null
}

export function parseSignInArgs(argv: readonly string[]): SignInArgs {
  const values = new Map<string, string>()
  const known = ['--base-url', '--out', '--only', '--github-env', '--github-output']
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!
    if (!known.includes(flag)) throw new SignInError(`unknown option ${flag.slice(0, 40)}`)
    const value = argv[i + 1]
    if (value === undefined) throw new SignInError(`${flag} needs a value`)
    values.set(flag, value)
  }
  const baseUrl = values.get('--base-url')
  const out = values.get('--out')
  if (!baseUrl) throw new SignInError('--base-url is required')
  if (!out) throw new SignInError('--out <dir> is required')
  const only = values.get('--only')
  return {
    baseUrl,
    out: isAbsolute(out) ? out : resolve(out),
    only: only ? only.split(',').map(s => s.trim()).filter(Boolean) : null,
    githubEnv: values.get('--github-env') ?? null,
    githubOutput: values.get('--github-output') ?? null,
  }
}

/** A GITHUB_ENV line; a value with a line break is written in the heredoc form. */
function envEntry(name: string, value: string): string {
  if (!/[\r\n]/.test(value)) return `${name}=${value}\n`
  return `${name}<<NEXGILE_EOF\n${value}\nNEXGILE_EOF\n`
}

export interface MainDeps {
  signIn: typeof signIn
  launch(): Promise<Browser>
  log(line: string): void
  error(line: string): void
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, deps?: Partial<MainDeps>): Promise<number> {
  const d: MainDeps = { signIn, launch: () => chromium.launch(), log: line => console.log(line), error: line => console.error(line), ...deps }
  let args: SignInArgs
  let base: URL
  try {
    args = parseSignInArgs(argv)
    base = checkBaseUrl(args.baseUrl)
  } catch (err) {
    d.error(`error: ${err instanceof Error ? err.message : String(err)}\n${USAGE}`)
    return 2
  }
  const ready = (value: boolean) => { if (args.githubOutput) appendFileSync(args.githubOutput, `ready=${value}\n`) }
  const raw = env.NEXGILE_STAGING_TEST_USERS?.trim()
  if (!raw) {
    d.log(`Signing staging's test people in ${WAITS}`)
    ready(false)
    return 0
  }
  let users: TestUser[]
  try {
    users = parseTestUsers(raw)
  } catch (err) {
    d.error(`error: ${err instanceof Error ? err.message : String(err)}`)
    ready(false)
    return 1
  }
  if (env.GITHUB_ACTIONS === 'true') for (const u of users) d.log(`::add-mask::${u.password}`)
  if (args.only) {
    const unknown = args.only.filter(n => !users.some(u => u.name === n))
    if (unknown.length) {
      d.error(`error: --only names entries that NEXGILE_STAGING_TEST_USERS does not have: ${unknown.map(n => n.slice(0, 40)).join(', ')}`)
      ready(false)
      return 2
    }
  }
  const chosen = users.filter(u => !NEVER_SIGNED_IN.has(u.name) && (!args.only || args.only.includes(u.name)))
  mkdirSync(args.out, { recursive: true, mode: 0o700 })
  chmodSync(args.out, 0o700)
  const browser = await d.launch()
  const failed: string[] = []
  try {
    for (const user of chosen) {
      const started = Date.now()
      try {
        const state = await d.signIn(base.origin, user, { browser })
        const file = join(args.out, `${user.name}.json`)
        writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 })
        chmodSync(file, 0o600)
        d.log(`${user.name}: signed in (${state.cookies.length} cookies of ${base.host} saved, ${Date.now() - started} ms)`)
      } catch (err) {
        failed.push(user.name)
        d.error(`${user.name}: not signed in: ${redact(err instanceof Error ? err.message : String(err), users.map(u => u.password))}`)
      }
    }
  } finally {
    await browser.close()
  }
  if (failed.length) {
    d.error(`error: ${failed.length} of ${chosen.length} people were not signed in (${failed.join(', ')})`)
    ready(false)
    return 1
  }
  if (args.githubEnv) {
    appendFileSync(args.githubEnv, envEntry('E2E_STORAGE_STATE_DIR', args.out))
    const people = phase4People(chosen)
    if (people) appendFileSync(args.githubEnv, envEntry('E2E_PHASE4_PEOPLE', JSON.stringify(people)))
  }
  d.log(`${chosen.length} people signed in; storage states in ${args.out}${NEVER_SIGNED_IN.size && users.some(u => NEVER_SIGNED_IN.has(u.name)) ? ' (docs-review left signed out for OPS-09)' : ''}`)
  ready(true)
  return 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))

