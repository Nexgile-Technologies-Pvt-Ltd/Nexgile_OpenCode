/**
 * WEB-03's sign-in journeys on the local stack, in Chromium, Firefox and WebKit: an organisation
 * page signed out goes to sign-in and back; each sign-in error code has its message; `returnTo` of
 * another site lands on the start page; `reauth_required` signs in again and comes back; a failing
 * `GET /api/v1/me` shows the error screen, never the sign-in page; the account page's sessions;
 * sign-out across tabs; the session ending mid-use; no session secret in browser storage; the CSRF
 * header on every unsafe call. `@perf`: from the provider's press back to the signed-in Agents home within 3 s, on
 * the built app in Chromium (CI's built-app step).
 *
 * Tests that sign out or end sessions use a new person each (`new-<hex>@example.test`), never a
 * seeded one, whose cached session other tests share.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { atProvider, pressOnProvider, signInAs } from './support/people.ts'
import { isDevelopmentVersion } from './support/perf.ts'
import { browserStorageText, en, expectCsrfOnEveryCall, recordUnsafeApiCalls, sessionSecrets } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'

const SIGN_IN_ERRORS = ['state_invalid', 'binding_mismatch', 'token_invalid', 'denied', 'provider_error', 'provider_unavailable', 'account_exists', 'user_disabled', 'domain_not_allowed'] as const
const newEmail = () => `new-${randomBytes(4).toString('hex')}@example.test`
const onWeb = (url: URL) => url.origin === new URL(stack.web).origin

/**
 * On the development provider's page, signs in as a seeded person (their button) or anyone (the
 * email field); resolves with the time of the press.
 */
async function chooseOnProvider(page: Page, email: string, seeded: boolean): Promise<number> {
  await atProvider(page)
  if (seeded) return pressOnProvider(page, page.getByRole('button', { name: new RegExp(email.replace(/[.@]/g, '\\$&')) }))
  await page.getByLabel('Someone else:').fill(email)
  return pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
}

/**
 * Signed out, the owner opens Acme Dev's Agents home, goes to sign-in, chooses themselves on the provider and comes
 * back to that page with the switcher; resolves with the switcher and the time from the provider's press to it.
 */
async function signInFromOrgPage(page: Page): Promise<{ switcher: Locator; ms: number }> {
  await page.goto('/o/acme-dev/agents')
  await expect(page).toHaveURL(`${stack.web}/sign-in?returnTo=%2Fo%2Facme-dev%2Fagents`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.signIn.title') })).toBeVisible()

  await page.getByRole('button', { name: en('web.signIn.continue') }).click()
  const started = await chooseOnProvider(page, 'owner@acme.test', true)
  await expect(page).toHaveURL(`${stack.web}/o/acme-dev/agents`)
  const switcher = page.getByRole('button', { name: /^Organisation: Acme Dev, Owner$/ })
  await expect(switcher).toBeVisible()
  return { switcher, ms: Date.now() - started }
}

test('signed out, an organisation page goes to sign-in with its returnTo, and the provider brings the person back with the switcher', async ({ page }, testInfo) => {
  const { switcher, ms } = await signInFromOrgPage(page)
  // Logged in every browser; its 3 s budget is the @perf test's below, on the built app
  console.log(`[web-03] provider choice to the signed-in Agents home (${testInfo.project.name}): ${ms} ms`)
  await expect(switcher).toContainText('Acme Dev · Owner')
  await expect(switcher).toHaveAttribute('aria-expanded', 'false')

  // Nothing of the session is in browser storage: no session id, no CSRF token
  const { sessionId, csrfToken } = await sessionSecrets(page.request)
  const stored = await browserStorageText(page)
  expect(stored).not.toContain(sessionId)
  expect(stored).not.toContain(csrfToken)
  expect(stored).not.toContain('nexgile.web.pendingInvitation')
  await expectNoSeriousViolations(page)
})

// The budget is the built app's (the production bundle people get): CI runs @perf against `cloud:dev --web=dist` in
// Chromium, not on the stack jobs' Vite development server, whose unbundled modules the sign-in's way back loads one by
// one (CI's WebKit took 3,094 ms there, twice); on a development server (Vite's client script in the page) it skips
test('@perf from the provider back to the signed-in Agents home within 3 s', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  await page.goto('/sign-in')
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  const { ms } = await signInFromOrgPage(page)
  console.log(`[web-03] provider choice to the signed-in Agents home, built app: ${ms} ms`)
  expect(ms, 'from the provider back to the Agents home').toBeLessThan(3_000)
})

test('each sign-in error code shows its own message with the buttons again; any other code the generic one', async ({ page }) => {
  const shown = new Set<string>()
  for (const code of [...SIGN_IN_ERRORS, 'something_else']) {
    await page.goto(`/sign-in?error=${code}`)
    const text = en(code === 'something_else' ? 'web.signIn.error.unknown' : `web.signIn.error.${code}`)
    await expect(page.getByRole('alert')).toHaveText(text)
    await expect(page.getByRole('button', { name: en('web.signIn.continue') })).toBeVisible()
    shown.add(text)
  }
  expect(shown.size).toBe(SIGN_IN_ERRORS.length + 1)
  await page.goto('/sign-in?error=denied')
  await expect(page.getByRole('alert')).toBeVisible()
  await expectNoSeriousViolations(page)
})

for (const returnTo of ['//evil.example', 'https://evil.example']) {
  test(`returnTo=${returnTo} lands on the web app's start page after sign-in`, async ({ page }) => {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(returnTo)}`)
    // The page sends `/` to the server's sign-in start
    const start = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/auth/sign-in')
    await page.getByRole('button', { name: en('web.signIn.continue') }).click()
    expect(new URL((await start).url()).searchParams.get('returnTo')).toBe('/')
    await chooseOnProvider(page, 'editor@acme.test', true)
    await expect(page).toHaveURL(url => onWeb(url) && url.pathname.startsWith('/o/'))
    // The code of Home has loaded: leaving before it does is an uncaught import error in WebKit and Firefox
    await expect(page.locator('[data-home-box]')).toBeVisible({ timeout: 60_000 })

    // And the server itself sends the unsafe value to `/`. The three redirects are followed with the
    // page's own cookies rather than by one navigation: in WebKit a navigation that leaves the app's
    // opener policy (Cross-Origin-Opener-Policy, WEB-10), passes the provider on 127.0.0.1 and comes back
    // to it swaps processes twice, and Playwright's WebKit then ends the test with a bare "Assertion
    // error". The click-through above makes the same trip in two navigations, which it handles.
    const hop = async (url: string) => {
      const response = await page.request.get(url, { maxRedirects: 0 })
      expect(response.status(), url).toBe(302)
      return new URL(response.headers()['location']!, url).toString()
    }
    const authorize = await hop(new URL(`/api/v1/auth/sign-in?loginHint=editor%40acme.test&returnTo=${encodeURIComponent(returnTo)}`, stack.web).toString())
    const callback = await hop(authorize)
    expect(new URL(callback).pathname).toBe('/api/v1/auth/callback')
    const callbackResponse = await page.request.get(callback, { maxRedirects: 0 })
    expect(callbackResponse.status()).toBe(302)
    expect(callbackResponse.headers()['location']).toBe('/')
    await page.goto('/')
    await expect(page).toHaveURL(url => onWeb(url) && url.pathname.startsWith('/o/'))
  })
}

test('a call that answers 401 reauth_required sends the tab to its signInUrl, and the person is back on the same page', async ({ page, signInNew, consoleGuard }) => {
  const email = newEmail()
  await signInNew(page, email, '/account')
  await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()
  // The page's own list first, so the one refused answer below goes to the reloaded page
  await expect(page.locator('[data-sessions] li')).not.toHaveCount(0)
  consoleGuard.allow(/status of 401/)

  await page.route('**/api/v1/me/sessions', route => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_reauth', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2Faccount' } } }),
  }), { times: 1 })
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: en('web.signIn.reauthRequired') })).toBeVisible()
  await chooseOnProvider(page, email, false)
  await expect(page).toHaveURL(`${stack.web}/account`)
  await expect(page.locator('[data-sessions] li')).not.toHaveCount(0)
  await expect(page.locator('[data-reauth-notice]')).toHaveCount(0)
})

test('reauth_required for somebody who signed in by a code: our own page asks for a new one, though they are signed in, and brings them back', async ({ page, signInNew, consoleGuard }) => {
  const email = newEmail()
  await signInNew(page, email, '/account')
  await expect(page.locator('[data-sessions] li')).not.toHaveCount(0)
  consoleGuard.allow(/status of 401/)

  await page.route('**/api/v1/me/sessions', route => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_reauth_code', details: { signInUrl: '/sign-in?returnTo=%2F&again=1' } } }),
  }), { times: 1 })
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: en('web.signIn.reauthRequired') })).toBeVisible()
  await expect(page).toHaveURL(url => onWeb(url) && url.pathname === '/sign-in' && url.searchParams.get('returnTo') === '/account')
  await expect(page.getByText(en('web.signIn.again'))).toBeVisible()
  await expect(page.getByLabel(en('web.signIn.email.label'))).toBeVisible()
})

test('signing in again by email: the form has the person\'s address, and no way through the account server, which would refuse it', async ({ page, signInNew }) => {
  const email = newEmail()
  await signInNew(page, email, '/account')
  // where a 401 reauth_required sends somebody whose session was made by a code
  await page.goto('/sign-in?returnTo=%2Faccount&again=1')
  await expect(page.getByText(en('web.signIn.again'))).toBeVisible()
  const field = page.locator('[data-sign-in-email] input')
  await expect(field).toHaveValue(email)
  await expect(page.getByRole('button', { name: en('web.signIn.continue') })).toHaveCount(0)
  await expectNoSeriousViolations(page)
  // the address can still be typed anew, also from an empty field
  await field.fill('')
  await expect(field).toHaveValue('')
})

test('a name saved on the account page shows at once, and the page says that it is saved', async ({ page, signInNew }) => {
  await signInNew(page, newEmail(), '/account')
  await page.getByLabel(en('web.account.name.label')).fill('张敏 Zhang Min')
  await page.getByRole('button', { name: en('web.account.name.save') }).click()
  await expect(page.getByText(en('web.account.name.saved'))).toBeVisible()
  await expect(page.locator('dd').getByText('张敏 Zhang Min', { exact: true })).toBeVisible()
})

test('GET /api/v1/me failing (503, then the network) shows the error screen with Retry, never the sign-in page; Retry then reaches the page', async ({ page, signInAs, consoleGuard }) => {
  await signInAs(page, 'member@acme.test')
  consoleGuard.allow(/status of 503|net::ERR_FAILED|Load failed|NetworkError|Failed to fetch/)
  const unavailable = JSON.stringify({ error: { code: 'unavailable', message: 'The service is unavailable.', requestId: 'req_e2e_503' } })
  await page.route('**/api/v1/me', route => route.fulfill({ status: 503, contentType: 'application/json', body: unavailable }))
  await page.goto('/account')
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.connectionFailed') })).toBeVisible()
  await expect(page.getByText(en('web.shell.sessionFailedWithId', { requestId: 'req_e2e_503' }))).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}/account`)

  await page.unroute('**/api/v1/me')
  await page.route('**/api/v1/me', route => route.abort('failed'))
  await page.getByRole('button', { name: en('web.shell.retry') }).click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.connectionFailed') })).toBeVisible()
  await expect(page.getByText(en('web.shell.sessionFailed'), { exact: true })).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}/account`)

  await page.unroute('**/api/v1/me')
  await page.getByRole('button', { name: en('web.shell.retry') }).click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}/account`)
})

test('/account lists the sessions of two browsers; signing out one and then all others ends them; every unsafe call carries the CSRF token', async ({ page, browser, signInNew }) => {
  const email = newEmail()
  const calls = recordUnsafeApiCalls(page.context())
  await signInNew(page, email, '/account')
  const second = await (await browser.newContext()).newPage()
  const third = await (await browser.newContext()).newPage()
  await signInNew(second, email, '/account')
  await signInNew(third, email, '/account')

  await page.reload()
  const rows = page.locator('[data-sessions] li')
  await expect(rows).toHaveCount(3)
  await expect(page.locator('[data-sessions] li[data-current="true"]')).toHaveCount(1)
  await expect(page.locator('[data-sessions] li[data-current="true"]')).toContainText(en('web.account.sessions.thisSession'))
  await expect(page.getByRole('button', { name: en('web.account.sessions.revoke') })).toHaveCount(2)
  await expect(page.getByText(en('web.account.profile.verified'), { exact: true })).toBeVisible()
  await expect(page.locator('[data-account-email]')).toHaveText(email)

  // One other session: the third browser's (the most recently used other row is its)
  const thirdId = (await (await third.request.get('/api/v1/me')).json() as { session: { id: string } }).session.id
  await page.locator(`[data-session-id="${thirdId}"]`).getByRole('button', { name: en('web.account.sessions.revoke') }).click()
  await expect(page.getByRole('status').filter({ hasText: en('web.account.sessions.revokedOne') })).toBeVisible()
  await expect(rows).toHaveCount(2)
  await third.goto('/account')
  await expect(third).toHaveURL(`${stack.web}/sign-in?returnTo=%2Faccount`)

  // All others, after the confirmation; without it the button that asked has the focus again
  const others = page.getByRole('button', { name: en('web.account.sessions.revokeOthers') })
  await others.click()
  await expect(page.getByRole('group').getByText(en('web.account.sessions.confirmOthers'))).toBeVisible()
  await expect(page.getByRole('button', { name: en('web.account.sessions.confirmOthersAction') })).toBeFocused()
  await page.getByRole('group').getByRole('button', { name: en('web.account.sessions.cancel') }).click()
  await expect(others).toBeFocused()
  await others.click()
  await page.getByRole('button', { name: en('web.account.sessions.confirmOthersAction') }).click()
  await expect(page.getByRole('status').filter({ hasText: en('web.account.sessions.revokedOthers_one', { count: 1 }) })).toBeVisible()
  await expect(others).toBeFocused()
  await expect(rows).toHaveCount(1)
  // the page that lies open there hears of it by itself: its line of live updates ends, and the next one is refused
  await expect(second).toHaveURL(`${stack.web}/sign-in?returnTo=%2Faccount`, { timeout: 30_000 })
  await expect(second.getByRole('heading', { level: 1, name: en('web.signIn.title') })).toBeVisible()

  await expectCsrfOnEveryCall(calls, page.request, call => call.url.endsWith('/api/v1/me/sessions/revoke-others'))
  expect(calls.map(c => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
    `DELETE /api/v1/me/sessions/${thirdId}`,
    'POST /api/v1/me/sessions/revoke-others',
  ])
  await expectNoSeriousViolations(page)
  await second.context().close()
  await third.context().close()
})

test('sign out in one tab sends a second tab of the same browser to sign-in within 2 seconds; GET /api/v1/me then answers 401', async ({ page, signInNew }) => {
  const calls = recordUnsafeApiCalls(page.context())
  await signInNew(page, newEmail(), '/account')
  const other = await page.context().newPage()
  await other.goto('/welcome')
  await expect(other.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.create.heading'))

  await page.getByRole('button', { name: en('web.signOut.action'), exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}/sign-in`)
  const signedOutAt = Date.now()
  await expect(other).toHaveURL(`${stack.web}/sign-in?returnTo=%2Fwelcome`, { timeout: 2_000 })
  expect(Date.now() - signedOutAt).toBeLessThan(2_000)
  expect((await page.request.get('/api/v1/me', { failOnStatusCode: false })).status()).toBe(401)
  // The sign-out carried the CSRF token; the session is gone, so its replay is refused as unauthenticated or CSRF
  await expect.poll(() => calls.map(c => [new URL(c.url).pathname, !!c.csrf])).toEqual([['/api/v1/auth/sign-out', true]])
})

test('a sign-out that the platform cannot do yet: the page says so, nobody gets in meanwhile, and it is done as soon as the platform can', async ({ page, signInNew, consoleGuard }) => {
  consoleGuard.allow(/status of (401|503)/)
  const mine = newEmail()
  await signInNew(page, mine, '/account')
  let isDown = true
  await page.context().route('**/api/v1/auth/sign-out', (route) => (isDown ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'made up', requestId: 'made-up' } }) }) : route.fallback()))
  await page.getByRole('button', { name: en('web.signOut.action'), exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}/sign-in`)
  await expect(page.getByText(en('web.signIn.notSignedOut'))).toBeVisible()

  // The next person at this computer opens the app
  const next = await page.context().newPage()
  await next.goto('/account')
  await expect(next.getByRole('button', { name: en('web.shell.retry'), exact: true })).toBeVisible()
  await expect(next.getByText(mine)).toHaveCount(0)
  await next.close()

  isDown = false
  await expect(page.getByText(en('web.signIn.signedOutLate'))).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(en('web.signIn.notSignedOut'))).toHaveCount(0)
  expect((await page.request.get('/api/v1/me', { failOnStatusCode: false })).status()).toBe(401)

  // Whoever signs in anew is not signed out by it
  await signInNew(page, mine, '/account')
  await page.reload()
  await expect(page.getByText(mine).first()).toBeVisible()
})

test('a computer that others use: the chats that are only in this browser go with the sign-out that says so, and a plain one keeps them', async ({ page, signInNew }) => {
  const mine = newEmail()
  await signInNew(page, mine, '/account')
  const person = ((await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } }).user.id
  const chats = (write: readonly string[] = []) => page.evaluate((owners) => new Promise<string[]>((done, fail) => {
    const open = indexedDB.open('nexgile-cowork', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('threads')
    open.onerror = () => fail(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('threads', 'readwrite')
      for (const owner of owners) tx.objectStore('threads').put({ id: 'one', title: 'A chat' }, [owner, 'one'])
      const all = tx.objectStore('threads').getAllKeys()
      tx.oncomplete = () => { open.result.close(); done(all.result.map((key) => (key as string[])[0]!)) }
    }
  }), write)
  const withChats = page.getByRole('button', { name: en('web.signOut.chats.action'), exact: true })
  await expect(page.getByRole('button', { name: en('web.signOut.action'), exact: true })).toBeVisible()
  await expect(withChats).toHaveCount(0)

  const others = '00000000-0000-4000-8000-000000000001/acme'
  await chats([`${person}/acme`, others])
  await page.reload()
  await expect(withChats).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: en('web.signOut.action'), exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}/sign-in`)
  expect(await chats()).toHaveLength(2)

  await signInAs(page, mine, '/account', { fresh: true })
  await withChats.click()
  await expect(page).toHaveURL(`${stack.web}/sign-in`)
  expect(await chats()).toEqual([others])
})

test('nobody signed out, and the next morning somebody else signs in: nothing that the first person left without their name on it is there', async ({ page, signInNew }) => {
  await signInNew(page, newEmail(), '/account')
  await page.evaluate(() => {
    localStorage.setItem('nexgile-project-drafts', JSON.stringify({ x: { name: 'A plan that nobody knows of' } }))
    localStorage.setItem('craft-workspace-url-acme', '?session=1')
  })
  // the session ends with no page open that could hear of it
  await page.goto('about:blank')
  await page.context().clearCookies()
  await signInNew(page, newEmail(), '/account')
  expect(await page.evaluate(() => ['nexgile-project-drafts', 'craft-workspace-url-acme'].map((name) => localStorage.getItem(name)))).toEqual([null, null])
})

test('somebody else signs in in another tab: the pages of the person before become theirs at once, and nothing that is pressed on one that did not hear of it is done in their name', async ({ page, signInNew, consoleGuard }) => {
  const [before, after] = [newEmail(), newEmail()]
  await signInNew(page, before, '/account')
  // a tab that hears nothing of the others: the CSRF token alone has to tell the two people apart
  const deaf = await page.context().newPage()
  await deaf.addInitScript(() => { delete (window as { BroadcastChannel?: unknown }).BroadcastChannel })
  await deaf.goto('/account')
  const nameOn = (one: Page) => one.getByLabel(en('web.account.name.label'))
  await nameOn(deaf).fill('Written by the first person')
  const other = await page.context().newPage()
  await signInNew(other, after, '/account')
  const theirs = await nameOn(other).inputValue()
  await expect(page.getByText(after, { exact: true })).toBeVisible()
  await expect(page.getByText(before, { exact: true })).toHaveCount(0)

  await expect(deaf.getByText(before, { exact: true })).toBeVisible()
  consoleGuard.allow(/status of 403/)
  await deaf.getByRole('button', { name: en('web.account.name.save') }).click()
  await expect(deaf.getByText(after, { exact: true })).toBeVisible()
  await other.reload()
  await expect(nameOn(other)).toHaveValue(theirs)
})

test('the session ending mid-use: after the cookies are cleared, a 401 lands on sign-in with returnTo, no error and no request loop', async ({ page, signInNew, consoleGuard }) => {
  await signInNew(page, newEmail(), '/account')
  await expect(page.locator('[data-sessions] li')).toHaveCount(1)
  consoleGuard.allow(/status of 40[13]/)
  let unauthorizedAt = 0
  const meCallsAfter: number[] = []
  page.on('response', response => {
    if (response.status() === 401 && unauthorizedAt === 0) unauthorizedAt = Date.now()
  })
  page.on('request', request => {
    if (unauthorizedAt && new URL(request.url()).pathname === '/api/v1/me') meCallsAfter.push(Date.now())
  })

  await page.context().clearCookies()
  await page.getByRole('button', { name: en('web.account.sessions.revokeOthers') }).click()
  await page.getByRole('button', { name: en('web.account.sessions.confirmOthersAction') }).click()
  await expect(page).toHaveURL(`${stack.web}/sign-in?returnTo=%2Faccount`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.signIn.title') })).toBeVisible()
  await holds(() => meCallsAfter.length <= 1, true, 2_000, 'at most one GET /api/v1/me after the 401')
  await expect(page.getByRole('alert')).toHaveCount(0)
})
