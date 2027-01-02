/**
 * HND-06's WEB-11 case: an MCP client signs a person in through the consent page, then the person revokes it on
 * Connected apps (`/account/connected-apps`), in Chromium, Firefox and WebKit.
 *
 * The test plays the client: it registers through `POST /api/v1/oauth/register` with the redirect URI
 * `http://127.0.0.1:47231/cb` (no stack service listens there, and unlike port 9 it is not on the browsers' list of
 * refused ports, which Firefox and WebKit check before `page.route` sees the request), makes a PKCE pair, and opens the
 * authorize URL. The person (a fresh one each test, so Connected apps starts empty) signs in and sees the consent page:
 * the app's name, "This app registered itself", the host the answer goes to, the warning for an app on this computer,
 * their email and the scopes; Cancel comes before Allow in Tab order and everything about the app is read before the
 * buttons. Allow (or Allow read only) sends the tab to the redirect URI, which `page.route` catches to read `code`,
 * `state` and `iss` (the request guard allows that one address: sending the tab there is the point); the test exchanges
 * the code like the client would. On Connected apps the app is listed with what it can do; Revoke ends it, and the
 * client's next refresh is refused. The consent page, the error page and Connected apps pass
 * `expectNoSeriousViolations`.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { CLIENT_ORIGIN, consentPath, decide, exchange, ISSUER, opens, OUR_PROGRAM, pkce, REDIRECT, registerClient, token } from './support/oauth-client.ts'
import { en } from './support/session-checks.ts'

test.use({ orgOwner: freshOwner('oauth') })

/** A screenshot kept with the test's results (the issue's evidence). */
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

/** The consent page of a new client, for `email`; checks what it shows and its order. */
async function openConsent(page: Page, signInAs: (page: Page, email: string, returnTo?: string) => Promise<unknown>, email: string) {
  const client = await registerClient()
  const { verifier, challenge } = pkce()
  const state = randomBytes(12).toString('base64url')
  await signInAs(page, email, await consentPath(client, challenge, state))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.oauth.consent.title', { client: client.name }))
  await expect(page.locator('[data-oauth-client-verified]')).toHaveText(en('web.oauth.consent.unverified'))
  await expect(page.locator('[data-oauth-redirect-host]')).toHaveText(en('web.oauth.consent.redirectHost', { host: '127.0.0.1' }))
  await expect(page.getByText(en('web.oauth.consent.loopbackWarning'))).toBeVisible()
  await expect(page.locator('[data-oauth-email]')).toHaveText(en('web.oauth.consent.signedInAs', { email }))
  await expect(page.locator('[data-oauth-scope]')).toHaveText([en('web.oauth.scope.specsRead'), en('web.oauth.scope.specsWrite')])
  // Cancel, Allow read only, Allow: in that order in the page, so in Tab order; everything about the app comes first
  await expect(page.locator('[data-oauth-actions] button')).toHaveText([en('web.oauth.consent.cancel'), en('web.oauth.consent.allowReadOnly'), en('web.oauth.consent.allow')])
  const order = await page.evaluate(() => {
    const before = (a: Element | null, b: Element | null) => !!a && !!b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    const actions = document.querySelector('[data-oauth-actions]')
    return ['[data-oauth-client-name]', '[data-oauth-client-verified]', '[data-oauth-redirect-host]', '[data-oauth-scopes]'].map(s => before(document.querySelector(s), actions))
  })
  expect(order).toEqual([true, true, true, true])
  await page.locator('[data-oauth-cancel]').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-oauth-allow-read-only]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-oauth-allow]')).toBeFocused()
  return { client, verifier, state }
}

test('an MCP client registers, the person allows it on the consent page, sees it on Connected apps and revokes it', async ({ page, signInAs, org, requestGuard }) => {
  const email = org.owner.email
  const { client, verifier, state } = await openConsent(page, signInAs, email)
  await expectNoSeriousViolations(page)
  await shot(page, 'consent-registered-client')

  const back = await decide(page, requestGuard, '[data-oauth-allow]')
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT)
  expect(back.searchParams.get('code')).toMatch(/^ngac_[A-Za-z0-9_-]{43}$/)
  expect([back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual([state, ISSUER])

  const exchanged = await token({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, client_id: client.clientId, redirect_uri: REDIRECT, code_verifier: verifier })
  expect([exchanged.status, exchanged.body.token_type, exchanged.body.scope]).toEqual([200, 'Bearer', 'specs:read specs:write'])

  await page.goto('/account/connected-apps')
  await expect(page.getByRole('tab', { name: en('web.account.tabs.connectedApps') })).toHaveAttribute('aria-selected', 'true')
  const row = page.locator(`[data-connected-app="${client.clientId}"]`)
  await expect(row.locator('[data-connected-app-name]')).toHaveText(client.name)
  await expect(row.locator('[data-connected-app-origin]')).toHaveText(en('web.oauth.consent.unverified'))
  await expect(row.locator('[data-connected-app-scope]')).toHaveText([en('web.oauth.scope.specsRead'), en('web.oauth.scope.specsWrite')])
  await expectNoSeriousViolations(page)
  await shot(page, 'connected-apps')

  await row.getByRole('button', { name: en('web.oauth.connectedApps.revokeOf', { app: client.name }) }).click()
  const dialog = page.locator('dialog[data-settings-dialog="revoke-connected-app"]')
  await expect(dialog).toBeVisible()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="revoke-connected-app"]' })
  const revoked = page.waitForResponse(r => r.request().method() === 'DELETE' && /\/api\/v1\/me\/oauth-grants\//.test(r.url()))
  await dialog.locator('[data-connected-app-revoke-confirm]').click()
  expect((await revoked).status()).toBe(204)
  await expect(row).toHaveCount(0)
  await expect(page.locator('[data-connected-apps-empty]')).toHaveText(en('web.oauth.connectedApps.empty'))

  // The client's next request is refused: no cache of grants
  const again = await token({ grant_type: 'refresh_token', refresh_token: String(exchanged.body.refresh_token), client_id: client.clientId })
  expect([again.status, again.body.error]).toEqual([400, 'invalid_grant'])
})

test('Allow read only gives the client specs:read alone', async ({ page, signInAs, org, requestGuard }) => {
  const { client, verifier, state } = await openConsent(page, signInAs, org.owner.email)
  const back = await decide(page, requestGuard, '[data-oauth-allow-read-only]')
  expect([back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual([state, ISSUER])
  const exchanged = await token({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, client_id: client.clientId, redirect_uri: REDIRECT, code_verifier: verifier })
  expect([exchanged.status, exchanged.body.scope]).toEqual([200, 'specs:read'])
  await page.goto('/account/connected-apps')
  await expect(page.locator(`[data-connected-app="${client.clientId}"] [data-connected-app-scope]`)).toHaveText([en('web.oauth.scope.specsRead')])
})

test('nobody answers: the page and its buttons can be tried again; an answer that gets lost is said to be given already', async ({ page, signInAs, org, requestGuard, consoleGuard }) => {
  consoleGuard.allow(/ERR_CONNECTION_RESET/)
  const { challenge } = pkce()
  const notice = page.getByRole('alert')
  const allow = page.locator('[data-oauth-allow]')

  // The page itself cannot be read: no request is over because of that
  await page.route('**/api/v1/oauth/requests/*', route => route.abort('connectionreset'))
  await signInAs(page, org.owner.email, await consentPath(await registerClient(), challenge, 'one'))
  await expect(notice).toHaveText(en('cloud.common.offline'))
  await expectNoSeriousViolations(page)
  await page.unroute('**/api/v1/oauth/requests/*')
  await page.getByRole('button', { name: en('web.shell.retry') }).click()
  await expect(allow).toBeVisible()
  await expect(notice).toHaveCount(0)

  // The decision does not arrive: the same button, pressed again, is the decision
  await page.route('**/api/v1/oauth/requests/*/decision', route => route.abort('connectionreset'), { times: 1 })
  await allow.click()
  await expect(notice).toHaveText(en('cloud.common.offline'))
  await expectNoSeriousViolations(page)
  await shot(page, 'consent-not-reached')
  expect((await decide(page, requestGuard, '[data-oauth-allow]')).searchParams.get('code')).toBeTruthy()

  // It arrives and its answer does not: the code is gone with it, so the person begins in the app again
  await page.goto(await consentPath(await registerClient(), challenge, 'two'))
  await page.route('**/api/v1/oauth/requests/*/decision', async (route) => {
    await route.fetch()
    await route.abort('connectionreset')
  }, { times: 1 })
  await allow.click()
  await expect(notice).toHaveText(en('cloud.common.offline'))
  consoleGuard.allow(/status of 404/)
  await allow.click()
  await expect(notice).toHaveText(en('web.oauth.consent.gone'))
  await expect(page.locator('[data-oauth-again]')).toHaveCount(0)
})

test('our own program is asked about each time: whoever listens on this computer in its name gets nothing without a press', async ({ page, signInAs, org, requestGuard }) => {
  const first = await opens(page, signInAs, org.owner.email, 'specs:read specs:write', OUR_PROGRAM)
  await expect(page.locator('[data-oauth-client-verified]')).toHaveText(en('web.oauth.consent.verified'))
  await expect(page.getByText(en('web.oauth.consent.loopbackWarning'))).toBeVisible()
  await exchange(await decide(page, requestGuard, '[data-oauth-allow]'), first.tool, first.verifier)

  // All of it is allowed now. A page that a command of an agent opens says so, and waits
  const left: string[] = []
  page.on('request', request => { if (request.url().startsWith(CLIENT_ORIGIN)) left.push(request.url()) })
  const { challenge } = pkce()
  await page.goto(await consentPath(OUR_PROGRAM, challenge, 'another'))
  await expect(page.locator('[data-oauth-scope]')).toHaveText([en('web.oauth.scope.specsRead'), en('web.oauth.scope.specsWrite')].map(one => `${one} ${en('web.oauth.consent.alreadyAllowed')}`))
  await expect(page.locator('[data-oauth-allow]')).toBeEnabled()
  await shot(page, 'consent-own-program-again')
  const back = await decide(page, requestGuard, '[data-oauth-cancel]')
  expect([back.searchParams.get('error'), back.searchParams.get('code')]).toEqual(['access_denied', null])
  expect(left).toHaveLength(1)
})

test('a client that is not known here gets the error page, which sends nothing to the client', async ({ page }) => {
  const { challenge } = pkce()
  const q = new URLSearchParams({ response_type: 'code', client_id: 'ngc_noSuchClientAtAllHere', redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's' })
  let reached = false
  await page.route(`${CLIENT_ORIGIN}/**`, route => {
    reached = true
    return route.abort()
  })
  await page.goto(`/api/v1/oauth/authorize?${q}`)
  await expect(page).toHaveURL(/\/oauth\/error\?code=unknown_client$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.oauth.error.title'))
  await expect(page.getByText(en('web.oauth.error.unknownClient'))).toBeVisible()
  await expectNoSeriousViolations(page)
  expect(reached).toBe(false)
})
