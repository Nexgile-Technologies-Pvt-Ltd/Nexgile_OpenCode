/**
 * PLT-18's WEB-11 case: single sign-on from the settings page to a member sent to the provider.
 *
 * The organisation gets PLT-18's test plan (`sso-test`, `features.sso`). Its owner, on `/o/<slug>/settings/sso`, adds
 * a domain of its own under `.test` (the stack's `PLATFORM_SSO_DNS_RESOLVER=dev-test-tld` finds the record without
 * DNS) and verifies it, adds the development sign-in as an OpenID Connect provider, tests it (a sign-in by the
 * owner's email, back on the page with `?test=succeeded`), turns it on and turns on enforcement.
 *
 * A member with an address at that domain, signed in earlier through the default sign-in in a browser of their own,
 * then gets 403 `sso_required` on the organisation's routes; opening the organisation shows the notice and sends them
 * to the provider, and after signing in there the organisation opens. The owner's address is at another domain, so
 * the owner is not affected. On the sign-in page, "Continue with work email" with the member's address goes to the
 * organisation's provider too.
 *
 * A SAML provider that is on gets its next signing certificate on the same page, before the old one expires: the
 * two work side by side, so nobody is locked out meanwhile. An OpenID Connect provider gets its next client secret the same way: one that
 * does not work locks nobody out.
 *
 * A company's directory (docs/cloud/directory.md) is connected on the same page: with the address and the token shown there it adds people
 * and a group over SCIM, the group gets a role, and somebody it switches off is out at once.
 *
 * Each test has its own organisation and domain; the fixture deletes the organisation and with it the domain and the
 * provider. Plans and the `.test` resolver are the local stack's: the case skips on staging.
 */
import type { Locator, Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { createTestIdp, makeKeyPair, readAuthnRequest } from '../../platform-api/src/modules/sso/__tests__/saml-idp.ts'
import { platformScript } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { atProvider, pressOnProvider, STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

test.beforeAll(async () => {
  if (STAGING_DIR()) return
  // PLT-11's test plans with PLT-18's `sso-test`; upsert is idempotent, so every worker may run it
  await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
})

/** On the page: the domain is added, its record found (the stack's resolver answers for `.test`), and it is verified. */
async function verifyDomain(page: Page, domain: string): Promise<void> {
  await page.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
  await page.locator('[data-sso-domain-add]').click()
  const domainRow = page.locator(`[data-sso-domain="${domain}"]`)
  await expect(domainRow).toHaveAttribute('data-state', 'pending')
  await expect(domainRow.locator('[data-sso-copy="record-name"] code')).toHaveText(`_nexgile-verification.${domain}`)
  await domainRow.getByRole('button', { name: en('web.sso.domains.verify') }).click()
  await expect(domainRow).toHaveAttribute('data-state', 'verified')
  await expect(domainRow.getByText(en('web.sso.domains.result.found'))).toBeVisible()
}

/** On the page: the development sign-in, added as an OpenID Connect provider and not tested yet. */
async function addDevelopmentSignIn(page: Page): Promise<Locator> {
  await page.locator('[data-sso-provider-new]').click()
  await page.getByLabel(en('web.sso.providers.form.displayName'), { exact: true }).fill('Development sign-in')
  await page.getByLabel(en('web.sso.providers.form.issuer'), { exact: true }).fill(stack.oidc)
  await page.getByLabel(en('web.sso.providers.form.clientId'), { exact: true }).fill('nexgile-web-dev')
  await page.getByLabel(en('web.sso.providers.form.clientSecret'), { exact: true }).fill('dev-only')
  await page.locator('[data-sso-provider-create]').click()
  const providerRow = page.locator('[data-sso-provider]')
  await expect(providerRow).toHaveAttribute('data-state', 'draft')
  await expect(providerRow.locator('[data-sso-copy="redirect-uri"] code')).toHaveText(`${stack.web}/api/v1/auth/sso/oidc/callback`)
  return providerRow
}

test.describe('single sign-on (PLT-18)', () => {
  test.beforeEach(() => {
    test.skip(!!STAGING_DIR(), "the test plans, the development sign-in as an organisation's provider and the .test resolver are the local stack's")
  })

  test('a domain whose answer got lost stands on the list, which is where whoever presses again is sent to', async ({ page, org, signInAs, consoleGuard }) => {
    consoleGuard.allow(/status of 409|ERR_CONNECTION_RESET/)
    const domain = `sso-${randomBytes(4).toString('hex')}.test`
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
    await page.route(/\/api\/v1\/orgs\/[^/]+\/domains$/, async (route) => {
      await route.fetch()
      await route.abort('connectionreset')
    }, { times: 1 })
    const field = page.getByLabel(en('web.sso.domains.addLabel'), { exact: true })
    const form = page.locator('[data-sso-domain-form]')
    await field.fill(domain)
    await page.locator('[data-sso-domain-add]').click()
    await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
    await expect(page.locator(`[data-sso-domain="${domain}"]`)).toHaveAttribute('data-state', 'pending')
    await expect(field).toHaveValue(domain)
    await page.locator('[data-sso-domain-add]').click()
    await expect(form.getByRole('alert')).toContainText(en('web.sso.conflict.domain_exists'))
    await expect(page.locator('[data-sso-domain]')).toHaveCount(1)
  })

  test('an owner verifies a domain, adds, tests and turns on a provider, then enforcement; a member is sent to the provider', async ({ page, browser, org, addMember, signInAs }) => {
    const domain = `sso-${randomBytes(4).toString('hex')}.test`
    const memberEmail = `member@${domain}`
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])

    // The member joins and signs in through the default sign-in while the domain is not verified yet
    await addMember(org, memberEmail, 'editor')
    const memberContext = await browser.newContext()
    const memberPage = await memberContext.newPage()
    await signInAs(memberPage, memberEmail, `/o/${org.slug}/agents`)
    // Away from the organisation's pages while the owner sets up, so no poll of theirs is refused meanwhile
    await memberPage.goto('about:blank')

    // The owner: a sign-in of their own (the writes ask for one within 5 minutes)
    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.sso.title'))
    await expect(page.getByText(en('web.sso.domains.none'))).toBeVisible()

    await verifyDomain(page, domain)

    const providerRow = await addDevelopmentSignIn(page)

    // Test: the owner signs in at the provider (their email as its hint, so no page) and comes back here
    await providerRow.getByRole('button', { name: en('web.sso.providers.action.test') }).click()
    await expect(page).toHaveURL(url => url.pathname === `/o/${org.slug}/settings/sso` && url.searchParams.get('test') === 'succeeded', { timeout: 20_000 })
    await expect(providerRow).toHaveAttribute('data-state', 'tested')
    await expect(page.getByText(en('web.sso.testSucceeded')).first()).toBeVisible()
    await expect(providerRow.locator('[data-sso-test-attributes]')).toContainText(org.owner.email)

    // Turn the provider on, then enforcement (with its warning)
    await providerRow.getByRole('button', { name: en('web.sso.providers.action.activate') }).click()
    await expect(providerRow).toHaveAttribute('data-state', 'active')
    await expect(page.locator('[data-sso-break-glass]')).toHaveText(en('web.sso.enforcement.breakGlass'))

    // Roles from groups: a line per group, a group once, and what was saved is there after a reload
    const groups = page.locator('[data-sso-groups]')
    const names = groups.getByLabel(en('web.sso.groups.name'), { exact: true })
    const add = groups.locator('[data-sso-group-add]')
    const saveSettings = page.locator('[data-sso-settings-save]')
    await add.click()
    await expect(names).toBeFocused()
    await names.fill('nexgile-admins')
    await groups.getByLabel(en('web.sso.groups.roleOf', { group: 'nexgile-admins' })).selectOption('admin')
    await add.click()
    await names.nth(1).fill('nexgile-admins')
    await saveSettings.click()
    await expect(groups.getByText(en('web.sso.groups.fault.twice'))).toBeVisible()
    await expect(names.nth(1)).toBeFocused()
    await names.nth(1).fill('مشغلون ☎')
    await saveSettings.click()
    await expect(page.getByText(en('web.sso.saved'), { exact: true })).toBeVisible()
    await page.reload()
    await expect(names).toHaveCount(2)
    await expect(names.first()).toHaveValue('nexgile-admins')
    await expect(groups.getByLabel(en('web.sso.groups.roleOf', { group: 'nexgile-admins' }))).toHaveValue('admin')
    await expect(names.nth(1)).toHaveValue('مشغلون ☎')
    await expectNoSeriousViolations(page)
    await groups.getByRole('button', { name: en('web.sso.groups.remove', { group: 'مشغلون ☎' }) }).click()
    await saveSettings.click()
    await expect(page.getByText(en('web.sso.saved'), { exact: true })).toBeVisible()
    await expect(names).toHaveCount(1)

    await page.locator('[data-sso-enforce="on"]').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(en('web.sso.enforcement.confirmDescription', { name: 'Development sign-in' }))
    await dialog.getByRole('button', { name: en('web.sso.enforcement.turnOn') }).click()
    await expect(page.locator('[data-sso-enforcement="on"]')).toBeVisible()
    await expect(page.getByText(en('web.sso.enforcement.on', { name: 'Development sign-in' }))).toBeVisible()

    // The member's session from the default sign-in is refused on the organisation's routes, naming where to sign in
    const refused = await memberPage.request.get(`${stack.web}/api/v1/orgs/${org.id}`, { failOnStatusCode: false })
    expect(refused.status()).toBe(403)
    const body = (await refused.json()) as { error: { code: string; details?: { signInUrl?: string } } }
    expect(body.error.code).toBe('sso_required')
    expect(body.error.details?.signInUrl).toBe(`/api/v1/auth/sso/${org.slug}?returnTo=${encodeURIComponent(`/o/${org.slug}/agents`)}`)
    // The owner's address is at another domain: not affected
    expect((await page.request.get(`${stack.web}/api/v1/orgs/${org.id}`, { failOnStatusCode: false })).status()).toBe(200)

    // The member opens the organisation: the notice, then the provider; signed in there, the organisation opens
    await memberPage.goto(`/o/${org.slug}/agents`)
    await expect(memberPage.getByText(en('web.signIn.ssoRequired'))).toBeVisible()
    await atProvider(memberPage)
    await memberPage.getByLabel('Someone else:').fill(memberEmail)
    await pressOnProvider(memberPage, memberPage.getByRole('button', { name: 'Sign in', exact: true }))
    await expect(memberPage).toHaveURL(url => url.origin === stack.web && url.pathname === `/o/${org.slug}/agents`, { timeout: 20_000 })
    await expect(memberPage.getByRole('heading', { level: 1 })).toBeVisible()
    expect((await memberPage.request.get(`${stack.web}/api/v1/orgs/${org.id}`, { failOnStatusCode: false })).status()).toBe(200)
    await memberContext.close()

    // The sign-in page: the member's address goes to the organisation's provider. With sign-in by email on (the local
    // and CI stacks), its form asks discovery first (ADR 0013); without, "Continue with work email" does (#816)
    const freshContext = await browser.newContext()
    const freshPage = await freshContext.newPage()
    const methods = (await (await freshPage.request.get(`${stack.web}/api/v1/auth/methods`)).json()) as { email?: boolean }
    const form = methods.email
      ? { label: en('web.signIn.email.label'), button: en('web.signIn.email.continue') }
      : { label: en('web.signIn.workEmail.label'), button: en('web.signIn.workEmail.continue') }
    await freshPage.goto('/sign-in')
    await freshPage.getByLabel(form.label, { exact: true }).fill(memberEmail)
    // Discovery, then the sign-in start with the address as hint, which the server sends to the organisation's
    // provider (its callback is the single sign-on one); the tab leaves at once, so the requests are what is checked
    const discovered = freshPage.waitForResponse(r => r.url().endsWith('/api/v1/auth/sso/discover'))
    const atOrgProvider = freshPage.waitForRequest(r => {
      const url = new URL(r.url())
      return url.origin === stack.oidc && url.pathname === '/authorize' && url.searchParams.get('login_hint') === memberEmail
    })
    await freshPage.getByRole('button', { name: form.button, exact: true }).click()
    expect((await discovered).status()).toBe(200)
    expect(new URL((await atOrgProvider).url()).searchParams.get('redirect_uri')).toBe(`${stack.web}/api/v1/auth/sso/oidc/callback`)
    // The provider signs the hinted address in without its page; the organisation's sign-in lands on the app
    await expect(freshPage).toHaveURL(url => url.origin === stack.web && !url.pathname.startsWith('/sign-in'), { timeout: 20_000 })
    expect((await freshPage.request.get(`${stack.web}/api/v1/orgs/${org.id}`, { failOnStatusCode: false })).status()).toBe(200)
    await freshContext.close()

    await expectNoSeriousViolations(page)
  })

  test('a SAML provider takes its next certificate while it is on; metadata of another identity provider is refused', async ({ page, org, signInAs, consoleGuard, cspGuard, requestGuard }) => {
    // Firefox asks for the icon of the page that posts the answer on, and that page lets nothing be loaded
    const icon = `${stack.web}/favicon.ico`
    cspGuard.allow(`img-src ${icon}`)
    consoleGuard.allow(`blocked the loading of a resource (img-src) at ${icon} because`)
    // The two metadata that are refused
    consoleGuard.allow('the server responded with a status of 400')
    consoleGuard.allow('the server responded with a status of 409')
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
    const idp = createTestIdp()
    // The identity provider's page: signs the owner in at once
    requestGuard.allow(new URL(idp.ssoUrl).origin)
    await page.route(`${idp.ssoUrl}*`, route => {
      const asked = readAuthnRequest(route.request().url())
      const answer = idp.response({ entityId: asked.issuer, acsUrl: asked.acsUrl }, { inResponseTo: asked.id, attributes: { email: org.owner.email, name: 'Owner' } })
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><form method="post" action="${asked.acsUrl}"><input type="hidden" name="SAMLResponse" value="${answer}"><input type="hidden" name="RelayState" value="${asked.relayState ?? ''}"></form><script>document.forms[0].submit()</script>`,
      })
    })
    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })

    await page.locator('[data-sso-provider-new]').click()
    await page.getByRole('radio', { name: en('web.sso.providers.kind.saml') }).check()
    await page.getByLabel(en('web.sso.providers.form.displayName'), { exact: true }).fill('Company sign-in')
    const metadata = page.locator('[data-sso-metadata]')
    // What is wrong with the metadata is said, not only that something is
    await metadata.fill('<EntityDescriptor/>')
    await page.locator('[data-sso-provider-create]').click()
    await expect(page.getByText(en('web.sso.providers.refused.metadata'))).toBeVisible()
    await metadata.fill(idp.metadata())
    await page.locator('[data-sso-provider-create]').click()
    const row = page.locator('[data-sso-provider]')
    await expect(row).toHaveAttribute('data-state', 'draft')
    await row.getByRole('button', { name: en('web.sso.providers.action.test') }).click()
    await expect(row).toHaveAttribute('data-state', 'tested', { timeout: 20_000 })
    await row.getByRole('button', { name: en('web.sso.providers.action.activate') }).click()
    await expect(row).toHaveAttribute('data-state', 'active')
    await expect(row.getByText(en('web.sso.testSucceededOnly'))).toBeVisible()

    // What the administrator gives to the identity provider: the address of this service's own metadata answers without a
    // sign-in, and names the address the answers go to
    const shown = (name: string) => row.locator(`[data-sso-copy="${name}"] code`).innerText()
    const own = await page.context().request.get(await shown('metadata-url'))
    expect(own.status()).toBe(200)
    expect(own.headers()['content-type']).toContain('xml')
    expect(await own.text()).toContain(await shown('acs-url'))

    // The next certificate, alone in its metadata as most identity providers give it: beside the one in use, and the
    // provider stays on. Saved again, once the identity provider signs with it, it is the only one
    const next = makeKeyPair({ cn: 'next' })
    const certificates = row.getByText(/^Signing certificate/)
    await expect(certificates).toHaveCount(1)
    await row.getByRole('button', { name: en('web.sso.providers.action.metadata') }).click()
    await row.locator('[data-sso-metadata-save]').click()
    await expect(row.getByText(en('web.sso.providers.form.fault.samlMetadataXml'))).toBeVisible()
    await metadata.fill(createTestIdp({ entityId: 'https://elsewhere.test', keys: next }).metadata())
    await row.locator('[data-sso-metadata-save]').click()
    await expect(row.getByText(en('web.sso.conflict.metadata_active'))).toBeVisible()
    await expectNoSeriousViolations(page)
    for (const count of [2, 1]) {
      if (count === 1) await row.getByRole('button', { name: en('web.sso.providers.action.metadata') }).click()
      await metadata.fill(createTestIdp({ keys: next }).metadata())
      await row.locator('[data-sso-metadata-save]').click()
      await expect(certificates).toHaveCount(count)
      await expect(row).toHaveAttribute('data-state', 'active')
      await expect(page.locator('[data-sso-metadata-form]')).toHaveCount(0)
    }
  })

  test('a provider that is on takes its next client secret: a wrong one locks nobody out, and its last day stands on the page', async ({ page, browser, org, signInAs }) => {
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
    const domain = `next-${randomBytes(4).toString('hex')}.test`
    await verifyDomain(page, domain)
    const row = await addDevelopmentSignIn(page)
    const press = (name: string) => row.getByRole('button', { name: en(name), exact: true }).click()
    const tested = async (how: 'succeeded' | 'failed') => {
      await press('web.sso.providers.action.test')
      await expect(page).toHaveURL(url => url.searchParams.get('test') === how || url.pathname.endsWith('/settings/sso') && !url.search, { timeout: 20_000 })
      await expect(row.getByText(en(how === 'succeeded' ? 'web.sso.testSucceededOnly' : 'web.sso.testFailed.token_invalid'))).toBeVisible()
    }
    await press('web.sso.providers.action.test')
    await expect(row).toHaveAttribute('data-state', 'tested', { timeout: 20_000 })
    await press('web.sso.providers.action.activate')
    await expect(row).toHaveAttribute('data-state', 'active')

    const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
    const form = page.locator('[data-sso-secret-form]')
    const secret = form.getByLabel(en('web.sso.providers.secret.label'), { exact: true })
    const save = form.locator('[data-sso-secret-save]')
    const next = row.locator('[data-sso-secret-next]')
    await press('web.sso.providers.action.secret')
    // nothing entered, and a day that is over
    await save.click()
    await expect(form.getByText(en('web.sso.providers.secret.nothing'))).toBeVisible()
    await expect(secret).toBeFocused()
    await form.locator('[data-sso-secret-day]').fill(day(-1))
    await save.click()
    await expect(form.getByText(en('web.sso.providers.secret.over'))).toBeVisible()
    await expectNoSeriousViolations(page)
    // the ID of the secret instead of its value: the mistake that people make
    await secret.fill('7b1f0c52-not-the-value')
    await form.locator('[data-sso-secret-day]').fill(day(700))
    await save.click()
    await expect(next).toHaveAttribute('data-sso-secret-next', 'waits')
    await expect(row).toHaveAttribute('data-state', 'active')
    await tested('failed')
    await expect(next).toHaveAttribute('data-sso-secret-next', 'refused')
    await expectNoSeriousViolations(page)
    // everybody still gets in: somebody of the domain who has never been here, through this provider
    const other = await browser.newContext()
    const elsewhere = await other.newPage()
    await elsewhere.goto(`/api/v1/auth/sso/${org.slug}?returnTo=${encodeURIComponent('/account/profile')}`)
    await expect(elsewhere).toHaveURL(url => url.origin === new URL(stack.oidc).origin)
    await elsewhere.getByLabel('Someone else:').fill(`kim@${domain}`)
    await pressOnProvider(elsewhere, elsewhere.getByRole('button', { name: 'Sign in', exact: true }))
    await expect(elsewhere).toHaveURL(url => url.origin === new URL(stack.web).origin && !url.searchParams.has('error') && !url.pathname.startsWith('/sign-in'), { timeout: 20_000 })
    // signed in, and asked for the legal documents as everybody new is
    expect((await (await other.request.get('/api/v1/me')).json()).error).toMatchObject({ code: 'legal_not_accepted' })
    await other.close()

    await next.locator('[data-sso-secret-take-away]').click()
    await expect(next).toHaveCount(0)
    // the right one, whose last day is near: the page says so aloud
    await press('web.sso.providers.action.secret')
    await secret.fill('dev-only')
    await form.locator('[data-sso-secret-day]').fill(day(20))
    await save.click()
    await expect(next).toHaveAttribute('data-sso-secret-next', 'waits')
    await tested('succeeded')
    await expect(next).toHaveCount(0)
    await expect(row.locator('[data-sso-secret-ends]')).toHaveAttribute('data-sso-secret-ends', 'soon')
    // only the day, which the identity provider has put off
    await press('web.sso.providers.action.secret')
    await form.locator('[data-sso-secret-day]').fill(day(400))
    await save.click()
    await expect(row.locator('[data-sso-secret-ends]')).toHaveAttribute('data-sso-secret-ends', 'ends')
    await expect(next).toHaveCount(0)
  })

  test('the directory of a company adds people and gives roles by group, and whom it switches off is out at once', async ({ page, browser, request, org, addMember, signInAs }) => {
    const domain = `dir-${randomBytes(4).toString('hex')}.test`
    const [leaver, newcomer, forgotten] = [`lea.leaver@${domain}`, `nina.new@${domain}`, `fred.forgotten@${domain}`]
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
    await addMember(org, leaver, 'editor')
    await addMember(org, forgotten, 'viewer')
    const leaverContext = await browser.newContext()
    const leaverPage = await leaverContext.newPage()
    await signInAs(leaverPage, leaver, `/o/${org.slug}/home`)
    await leaverPage.goto('about:blank')

    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
    await verifyDomain(page, domain)
    const card = page.getByRole('region', { name: en('web.sso.directory.title') })
    await expect(card.getByText(en('web.sso.directory.none'))).toBeVisible()
    await expect(card.getByText(en('web.sso.directory.noProvider'))).toBeVisible()
    const providerRow = await addDevelopmentSignIn(page)
    await providerRow.getByRole('button', { name: en('web.sso.providers.action.test') }).click()
    await expect(providerRow).toHaveAttribute('data-state', 'tested', { timeout: 20_000 })
    await providerRow.getByRole('button', { name: en('web.sso.providers.action.activate') }).click()
    await expect(providerRow).toHaveAttribute('data-state', 'active')
    await expect(card.getByText(en('web.sso.directory.noProvider'))).toHaveCount(0)

    // The token, shown once and together with the address it goes with
    await card.locator('[data-directory-connect]').click()
    await page.getByLabel(en('web.sso.directory.tokenName'), { exact: true }).fill('Entra ID')
    await page.locator('[data-directory-token-create]').click()
    const reveal = page.getByRole('dialog')
    const token = await reveal.locator('[data-token-reveal-value]').inputValue()
    expect(token).toMatch(/^ngs_/)
    const address = await reveal.locator('[data-sso-copy="directory-address"] code').innerText()
    await expectNoSeriousViolations(page)
    await reveal.locator('[data-token-reveal-close]').click()
    await reveal.locator('[data-token-reveal-done]').click()
    await expect(card.locator('[data-directory-connection="quiet"]')).toBeVisible()

    // The directory: a member it knows from now on, somebody new, and a group with both
    const call = async (method: string, path: string, data?: unknown) => {
      const answer = await request.fetch(`${address}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' }, ...(data === undefined ? {} : { data }) })
      expect(answer.ok(), `${method} ${path} answered ${answer.status()}`).toBe(true)
      return answer.status() === 204 ? null : ((await answer.json()) as { id: string })
    }
    const add = (email: string, displayName: string) => call('POST', '/Users', { userName: email, displayName, active: true, emails: [{ value: email, type: 'work', primary: true }] })
    const [lea, nina] = [(await add(leaver, 'Lea Leaver'))!, (await add(newcomer, 'Nina New'))!]
    await call('POST', '/Groups', { displayName: 'Nexgile Admins', members: [{ value: lea.id }, { value: nina.id }] })

    // Somebody who comes back to the page sees it: who is a member, who is expected, and the group without a role
    await page.reload()
    await expect(card.locator('[data-directory-connection="calls"]')).toBeVisible()
    const tab = (state: string) => card.locator(`[data-directory-tab="${state}"]`)
    await expect(tab('member')).toHaveText(`${en('web.sso.directory.state.member')}1`)
    await expect(tab('member')).toHaveAttribute('aria-selected', 'true')
    const people = card.locator('[data-settings-table="directory-people"]')
    await expect(people.getByRole('row', { name: 'Lea Leaver' })).toContainText(en('web.orgs.role.editor'))
    await tab('waiting').click()
    await expect(people.getByRole('row', { name: 'Nina New' })).toContainText(newcomer)
    await people.getByRole('searchbox').fill('nobody')
    await expect(people.getByText(en('web.settings.table.noMatch'))).toBeVisible()
    await people.getByRole('searchbox').fill('nina')
    await expect(people.getByRole('row', { name: 'Nina New' })).toBeVisible()
    // A member whom the directory never sent would keep their access after leaving: the page says so, and who it is
    await card.locator('[data-directory-show-unknown]').click()
    await expect(tab('unknown')).toBeFocused()
    await expect(people.getByRole('row')).toHaveCount(2)
    await expect(people).toContainText(forgotten)
    const group = card.locator('[data-directory-group="Nexgile Admins"]')
    await expect(group).toContainText(en('web.sso.directory.groupNoRole'))
    await expectNoSeriousViolations(page)

    // The group is offered under "Roles from groups"; with a role, its member has it at once
    await page.locator('[data-sso-groups-offered="directory"]').getByRole('button', { name: 'Nexgile Admins' }).click()
    await page.locator('[data-sso-groups]').getByLabel(en('web.sso.groups.roleOf', { group: 'Nexgile Admins' })).selectOption('admin')
    await page.locator('[data-sso-settings-save]').click()
    await expect(group.locator('[data-role="admin"]')).toBeVisible()
    await page.reload()
    await expect(people.getByRole('row', { name: 'Lea Leaver' })).toContainText(en('web.orgs.role.admin'))

    // Lea leaves the company: the organisation does not open for her any more, and the page says where she stands
    const opens = async () => (await leaverPage.request.get(`${stack.web}/api/v1/orgs/${org.id}`, { failOnStatusCode: false })).status()
    expect(await opens()).toBe(200)
    await call('PATCH', `/Users/${lea.id}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] })
    expect(await opens()).not.toBe(200)
    await leaverContext.close()
    await page.reload()
    await expect(tab('off')).toHaveText(`${en('web.sso.directory.state.off')}1`)
    await expect(tab('member')).toHaveText(`${en('web.sso.directory.state.member')}0`)

    // Without its token the directory is cut off, which the page does not keep quiet about; disconnected, it is forgotten
    await card.getByRole('button', { name: en('web.sso.directory.removeTokenOf', { name: 'Entra ID' }) }).click()
    await page.getByRole('dialog').getByRole('button', { name: en('web.sso.directory.removeToken'), exact: true }).click()
    await expect(card.locator('[data-directory-connection="cut"]')).toBeVisible()
    await card.locator('[data-directory-disconnect]').click()
    await page.getByRole('dialog').getByRole('button', { name: en('web.sso.directory.disconnect'), exact: true }).click()
    await expect(card.getByText(en('web.sso.directory.none'))).toBeVisible()
  })
})
