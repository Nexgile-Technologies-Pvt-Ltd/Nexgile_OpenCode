/**
 * Signing people in for the web suite (WEB-11 step 3), apart from the fixtures so the global
 * teardown can use it too: `signInAs`, `signInNew`, `signedInRequestContext`, and the run's list of
 * organisations. `fixtures.ts` describes how each works.
 */
import { expect, request as playwrightRequest, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gotoReady, rescueOwnWindow } from './load.ts'
import { newRequestContext } from './platform.ts'
import { stack } from './stack.ts'
import { readStagingCookies, type StoredCookie } from './staging-state.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
export const REPO_ROOT = join(here, '..', '..', '..', '..')
const AUTH_DIR = join(here, '..', '.auth')

/** Set in the runner by playwright.config.ts, so every worker of one run shares the cached sign-ins. */
export const RUN_ID = (): string => process.env.NEXGILE_E2E_RUN_ID ?? 'no-run-id'
export const STAGING_DIR = (): string | undefined => process.env.E2E_STORAGE_STATE_DIR || undefined

/** The development sign-in's address for a person (`loginHint`) and the page to land on. */
export function signInPath(email: string, returnTo = '/'): string {
  return `/api/v1/auth/sign-in?loginHint=${encodeURIComponent(email)}&returnTo=${encodeURIComponent(returnTo)}`
}

/**
 * OPS-14: accepts, in `request`'s cookies, the legal documents `GET /api/v1/legal/required` lists (the two calls of the
 * web app's acceptance screen, whose own test is legal.e2e.ts); answers whether there was anything to accept.
 */
export async function acceptLegalDocuments(request: APIRequestContext): Promise<boolean> {
  const r = await request.get(`${stack.web}/api/v1/legal/required`, { failOnStatusCode: false })
  if (r.status() !== 200) throw new Error(`GET /api/v1/legal/required answered ${r.status()}`)
  const body = (await r.json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
  if (body.required.length === 0) return false
  const accepted = await request.post(`${stack.web}/api/v1/legal/accept`, {
    headers: { origin: new URL(stack.web).origin, 'x-csrf-token': body.csrfToken },
    data: body.required.map(({ document, version }) => ({ document, version })),
    failOnStatusCode: false,
  })
  if (accepted.status() !== 200) throw new Error(`POST /api/v1/legal/accept answered ${accepted.status()}: ${(await accepted.text()).slice(0, 300)}`)
  return true
}

/**
 * `/api/v1/me` for `email` in `request`'s cookies, once it answers 200; `accepted` says whether the legal documents had
 * to be accepted first (403 `legal_not_accepted`, OPS-14), so a page that loaded meanwhile shows the acceptance screen.
 */
async function signedInMe(request: APIRequestContext, email: string, timeout = 15_000): Promise<{ me: { id: string; email: string }; accepted: boolean }> {
  const deadline = Date.now() + timeout
  const pauses = [100, 250, 500, 1000]
  let last = 'no answer'
  let accepted = false
  for (let attempt = 0; ; attempt++) {
    const r = await request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })
    if (r.status() === 200) {
      const body = (await r.json()) as { user: { id: string; email: string | null } }
      if ((body.user.email ?? '').toLowerCase() === email.toLowerCase()) return { me: { id: body.user.id, email: body.user.email! }, accepted }
      last = `signed in as ${body.user.email}`
    } else if (r.status() === 403 && ((await r.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code === 'legal_not_accepted') {
      accepted = (await acceptLegalDocuments(request)) || accepted
      last = 'legal_not_accepted'
    } else {
      last = `status ${r.status()}`
    }
    if (Date.now() >= deadline) throw new Error(`GET /api/v1/me never answered 200 for ${email} within ${timeout / 1000} s (last: ${last})`)
    await new Promise(resolve => setTimeout(resolve, pauses[Math.min(attempt, pauses.length - 1)]))
  }
}

/**
 * Waits until `/api/v1/me` answers 200 for `email` in `request`'s cookies, accepting the legal documents first when it
 * answers 403 `legal_not_accepted` (OPS-14: someone the run signs in for the first time).
 */
export async function waitForSignedIn(request: APIRequestContext, email: string, timeout = 15_000): Promise<{ id: string; email: string }> {
  return (await signedInMe(request, email, timeout)).me
}

interface CachedSignIn {
  runId: string
  email: string
  savedAt: string
  cookies: StoredCookie[]
}

/**
 * How long a sign-in serves the tests of a run. Sensitive actions ask for a recent one (`requireRecentAuth`: making the
 * key that signs releases, 15 minutes), so a run longer than that signs people in again before a test begins, instead
 * of failing its last tests with "Sign in again to continue".
 */
const SERVES_MS = 5 * 60_000

const cacheFile = (email: string) => join(AUTH_DIR, `${email.toLowerCase().replace(/[^a-z0-9@._+-]/g, '_')}.json`)

function readCache(email: string): StoredCookie[] | null {
  const file = cacheFile(email)
  if (!existsSync(file)) return null
  try {
    const cached = JSON.parse(readFileSync(file, 'utf8')) as CachedSignIn
    if (cached.runId !== RUN_ID() || !(Date.now() - Date.parse(cached.savedAt) < SERVES_MS)) return null
    return Array.isArray(cached.cookies) && cached.cookies.length > 0 ? cached.cookies : null
  } catch {
    return null
  }
}

function writeCache(email: string, cookies: StoredCookie[]): void {
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 })
  const file = cacheFile(email)
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  const entry: CachedSignIn = { runId: RUN_ID(), email, savedAt: new Date().toISOString(), cookies }
  writeFileSync(temp, JSON.stringify(entry, null, 2), { mode: 0o600 })
  renameSync(temp, file)
}

/** The web origin's cookies of a context (the session cookie; nothing of other sites). */
async function webCookies(page: Page): Promise<StoredCookie[]> {
  const host = new URL(stack.web).hostname
  return (await page.context().cookies(stack.web)).filter(c => c.domain.replace(/^\./, '') === host) as StoredCookie[]
}

export interface SignInOptions {
  /** A new session even when the run has one for this person (a test that signs out uses it). */
  fresh?: boolean
}

/**
 * Waits for the page the sign-in landed on to show its heading (a shell page has one `h1`) or Cowork's app, so
 * its lazily loaded code has arrived. A test that goes elsewhere at once would otherwise cancel that
 * import, which Firefox reports as an uncaught "error loading dynamically imported module". Pages
 * with no heading are left as they are after 15 seconds.
 */
async function landed(page: Page): Promise<void> {
  await page.locator('h1:visible, [data-workspace-app]:visible').first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
}

/**
 * `page.goto(url)`, then `landed`. A runner's Docker network that comes or goes on the machine cuts the load short
 * (`page.goto: net::ERR_NETWORK_CHANGED`, support/load.ts), which failed a Specs journey's sign-in while networks
 * changed every second or two: the page loads again then, at most twice.
 */
async function openLanded(page: Page, url: string): Promise<void> {
  await gotoReady(page, url, () => landed(page))
}

/** Leaves the page. One that was just signed out loads once more by itself; when that load comes into ours, we leave again, at most twice. */
async function leavePage(page: Page): Promise<void> {
  for (let left = 2; page.url() !== 'about:blank'; left--) {
    try {
      await page.goto('about:blank')
    } catch (error) {
      if (left === 0 || !(error instanceof Error && error.message.includes('interrupted by another navigation'))) throw error
    }
  }
}

/**
 * Signs `email` in on `page` (see the file header); resolves with their user id. "/" opens the organisation that the
 * person's session used last, which may be the one of another worker's test, about to be deleted, and `/account` reads
 * the switches of all their organisations: a test that only needs the person signed in asks for `/unsubscribe`.
 */
export async function signInAs(page: Page, email: string, returnTo = '/', options: SignInOptions = {}): Promise<{ id: string; email: string }> {
  // A second person's window is the test's own, and a runner's network cuts its loads short as well (load.ts)
  rescueOwnWindow(page)
  // Leave the page first: its polls (WEB-15's unread count) would otherwise run with the cookies swapped below
  // and the browser would log the 401 or 404 they get as errors (consoleGuard)
  await leavePage(page)
  const staging = STAGING_DIR()
  if (staging) {
    await page.context().addCookies(readStagingCookies(staging, email))
    const me = await waitForSignedIn(page.request, email)
    await openLanded(page, returnTo)
    return me
  }
  if (!options.fresh) {
    const cached = readCache(email)
    if (cached) {
      await page.context().addCookies(cached)
      const r = await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })
      const body = r.status() === 200 ? ((await r.json()) as { user: { id: string; email: string | null } }) : null
      if (body && (body.user.email ?? '').toLowerCase() === email.toLowerCase()) {
        await openLanded(page, returnTo)
        return { id: body.user.id, email: body.user.email! }
      }
      // The cached session ended (someone signed it out): sign in again below
    }
  }
  // Without the session in the browser: a sign-in that brings someone's session ends it (`replaced`, or `reauth` for
  // the same person), and that may be the run's cached session another test or worker is using
  await page.context().clearCookies()
  // A sign-in cut short by a runner's Docker network (`openLanded`) begins again: each one has a state of its own
  await gotoReady(page, signInPath(email, returnTo), async () => {})
  const { me, accepted } = await signedInMe(page.request, email)
  if (!options.fresh) writeCache(email, await webCookies(page))
  // Someone signed in for the first time landed on the acceptance screen: the page they asked for, now
  if (accepted) await openLanded(page, returnTo)
  else await landed(page)
  return me
}

/**
 * The sign-in ends while somebody works, and they meet it with their next press on `button`. A page that asks the service something by itself in
 * the same moment is at the sign-in before the press: the button is gone then, and what the person sees is the same.
 */
export async function signInEnds(page: Page, button: Locator): Promise<void> {
  await page.context().clearCookies()
  await Promise.all([page.waitForURL((url) => url.pathname === '/sign-in'), button.click({ timeout: 10_000 }).catch(() => undefined)])
}

const onProvider = (url: URL): boolean => url.origin === new URL(stack.oidc).origin

/** Waits for the provider's page (the web app or a test sent the tab there) and for it to load. */
export async function atProvider(page: Page, timeout = 15_000): Promise<void> {
  await expect(page).toHaveURL(onProvider, { timeout })
  await page.waitForLoadState('load')
}

/**
 * Presses a button of the provider's page that leaves it (a person's button, or Sign in). In
 * Firefox the first press after the web app sent the tab there sometimes reaches the page as a
 * mouseup alone, with no mousedown and so no click (about 1 run in 20; a second press goes): while
 * the tab is still on the provider's page, it presses again. Resolves with the time of the press
 * that went (for timings that start at the person's choice).
 */
export async function pressOnProvider(page: Page, button: Locator): Promise<number> {
  await atProvider(page)
  let pressed = Date.now()
  let presses = 0
  await expect(async () => {
    if (onProvider(new URL(page.url()))) {
      if (presses++ > 0) console.log(`[web-e2e] the provider's page is still open after press ${presses - 1}: pressing again`)
      pressed = Date.now()
      await button.click({ timeout: 5_000 })
    }
    await expect(page).not.toHaveURL(onProvider, { timeout: 3_000 })
  }).toPass({ timeout: 20_000 })
  return pressed
}

/**
 * Signs the same person in again, as the page asked because their sign-in was too old: `button` is theirs on the provider's page. A sign-in ends
 * the session that its browser brings along, and that is the run's cached one: another worker's test, signed in as the same person, was at the
 * sign-in in its middle. So the browser brings none here.
 */
export async function signInAgain(page: Page, button: Locator): Promise<void> {
  await atProvider(page)
  await page.context().clearCookies({ name: /nexgile_session$/ })
  await pressOnProvider(page, button)
}

/** Signs in someone who is not seeded, through the provider page's email field (PLT-03 step 12). */
export async function signInNew(page: Page, email: string, returnTo = '/'): Promise<{ id: string; email: string }> {
  if (STAGING_DIR()) throw new Error('signInNew is not available with E2E_STORAGE_STATE_DIR')
  // Without the session in the browser, as in signInAs: a page signed in from the run's cache (signInAs) that signs
  // someone new in would end that cached session (`replaced`), and another worker's test using it gets 401s
  await page.context().clearCookies()
  await page.goto(`/api/v1/auth/sign-in?returnTo=${encodeURIComponent(returnTo)}`)
  await atProvider(page)
  await page.getByLabel('Someone else:').fill(email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
  await expect(page).toHaveURL(url => url.origin === new URL(stack.web).origin, { timeout: 15_000 })
  const { me, accepted } = await signedInMe(page.request, email)
  // A new person lands on the acceptance screen (OPS-14): accepted above, so the page they asked for. That page is
  // left only once it shows (its h1): leaving it while its route's module still loads cancels the lazy import, React's
  // boundary logs the error object, and Firefox's console gives only "JSHandle@object", which no allowance can match
  if (accepted) {
    await landed(page)
    await page.goto(returnTo)
  }
  await landed(page)
  return me
}

/** A request context of its own with `email` signed in (the development sign-in follows its redirects). */
export async function signedInRequestContext(email: string): Promise<{ request: APIRequestContext; user: { id: string; email: string } }> {
  const request = await newRequestContext()
  const staging = STAGING_DIR()
  try {
    if (staging) {
      await request.dispose()
      const withCookies = await playwrightRequest.newContext({ baseURL: stack.web, storageState: { cookies: readStagingCookies(staging, email), origins: [] } })
      return { request: withCookies, user: await waitForSignedIn(withCookies, email) }
    }
    const r = await request.get(signInPath(email, '/'), { maxRedirects: 10, failOnStatusCode: false })
    if (r.status() >= 400) throw new Error(`signing ${email} in answered ${r.status()} at ${r.url()}`)
    return { request, user: await waitForSignedIn(request, email) }
  } catch (error) {
    await request.dispose().catch(() => {})
    throw error
  }
}

export interface RecordedOrg {
  id: string
  slug: string
  owner: string
}

/** The run's organisations, one JSON line each, so the global teardown checks every one is gone. */
export const runOrgsFile = (runId = RUN_ID()): string => join(AUTH_DIR, `orgs-${runId}.jsonl`)

export function recordOrg(org: { id: string; slug: string; owner: { email: string } }): void {
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 })
  appendFileSync(runOrgsFile(), `${JSON.stringify({ id: org.id, slug: org.slug, owner: org.owner.email })}\n`, { mode: 0o600 })
}

const goneOrgsFile = (): string => join(AUTH_DIR, `orgs-gone-${RUN_ID()}.jsonl`)

/** Written just before a test deletes an organisation, for the pages that other tests have open at that moment. */
export function recordGoneOrg(orgId: string): void {
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 })
  appendFileSync(goneOrgsFile(), `${JSON.stringify({ id: orgId, by: process.pid })}\n`, { mode: 0o600 })
}

/** The organisations that tests in other processes deleted. What this process deleted is not among them: its own pages must have left it. */
export function orgsGoneElsewhere(): ReadonlySet<string> {
  if (!existsSync(goneOrgsFile())) return new Set()
  const gone = readFileSync(goneOrgsFile(), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as { id: string; by: number })
  return new Set(gone.filter(({ by }) => by !== process.pid).map(({ id }) => id))
}

/** The organisations this run created (an empty list when it made none). */
export function readRunOrgs(runId = RUN_ID()): RecordedOrg[] {
  const file = runOrgsFile(runId)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as RecordedOrg)
}
