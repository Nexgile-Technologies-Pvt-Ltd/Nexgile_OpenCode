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
 * two work side by side, so nobody is locked out meanwhile.
 *
 * Each test has its own organisation and domain; the fixture deletes the organisation and with it the domain and the
 * provider. Plans and the `.test` resolver are the local stack's: the case skips on staging.
 */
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

test.describe('single sign-on (PLT-18)', () => {
  test.beforeEach(() => {
    test.skip(!!STAGING_DIR(), "the test plans, the development sign-in as an organisation's provider and the .test resolver are the local stack's")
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

    // The domain: add, then Verify
    await page.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
    await page.locator('[data-sso-domain-add]').click()
    const domainRow = page.locator(`[data-sso-domain="${domain}"]`)
    await expect(domainRow).toHaveAttribute('data-state', 'pending')
    await expect(domainRow.locator('[data-sso-copy="record-name"] code')).toHaveText(`_nexgile-verification.${domain}`)
    await domainRow.getByRole('button', { name: en('web.sso.domains.verify') }).click()
    await expect(domainRow).toHaveAttribute('data-state', 'verified')
    await expect(domainRow.getByText(en('web.sso.domains.result.found'))).toBeVisible()

    // The provider: the development sign-in, as an OpenID Connect provider
    await page.locator('[data-sso-provider-new]').click()
    await page.getByLabel(en('web.sso.providers.form.displayName'), { exact: true }).fill('Development sign-in')
    await page.getByLabel(en('web.sso.providers.form.issuer'), { exact: true }).fill(stack.oidc)
    await page.getByLabel(en('web.sso.providers.form.clientId'), { exact: true }).fill('nexgile-web-dev')
    await page.getByLabel(en('web.sso.providers.form.clientSecret'), { exact: true }).fill('dev-only')
    await page.locator('[data-sso-provider-create]').click()
    const providerRow = page.locator('[data-sso-provider]')
    await expect(providerRow).toHaveAttribute('data-state', 'draft')
    await expect(providerRow.locator('[data-sso-copy="redirect-uri"] code')).toHaveText(`${stack.web}/api/v1/auth/sso/oidc/callback`)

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
})
