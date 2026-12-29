/**
 * Handing one step of an organisation's setup to a colleague who is no member (docs/cloud/setup.md), in a browser: the owner
 * enters an address on the Setup page, the colleague gets one email, signs in with that address, gets the page of the step
 * and nothing else of the organisation, and loses it when the owner takes it back. Another account that opens the link is
 * asked to change to the right one, and a member whose role is too low for a step gets it beside what their role gives. Two
 * colleagues have one step at once; one says that they are done, with a note, and gets 7 more days when it was too early.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { SETUP_HANDOVER_DAYS } from '@nexgile/platform-client'
import { platformScript } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { localStack, NEEDS_LOCAL_STACK, waitForMail } from './support/notifications.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const PENDING_KEY = 'nexgile.web.pendingSetupStep'

const colleague = () => `it-${randomBytes(4).toString('hex')}@example.test`

/** The owner hands `step` over on the Setup page; the link that is shown once. */
async function handOver(page: Page, step: 'signIn' | 'git' | 'limits', email: string): Promise<string> {
  await page.locator(`[data-setup-step="${step}"] [data-hand-over]`).click()
  const field = page.getByLabel(en('web.setup.panel.email'))
  await expect(field).toBeFocused()
  await field.fill(email)
  await page.getByRole('button', { name: en('web.setup.panel.send'), exact: true }).click()
  await expect(page.locator('[data-hand-over-sent]')).toBeVisible()
  const link = await page.locator('[data-setup-link]').inputValue()
  expect(link).toMatch(new RegExp(`^${stack.web}/setup-step#token=[A-Za-z0-9_-]{43}$`))
  return link
}

/** Signs in with a code by email, from the sign-in page `page` is on, and accepts the legal documents. */
async function signInWithCode(page: Page, email: string): Promise<void> {
  await page.getByLabel(en('web.signIn.email.labelInvited')).fill(email)
  await page.getByRole('button', { name: en('web.signIn.email.continue'), exact: true }).click()
  await expect(page.locator('[data-sign-in-code]')).toBeVisible()
  const code = /\b(\d{4}[ -]?\d{4}|\d{6,8})\b/.exec((await waitForMail(email, /code/i)).Text)?.[1]
  await page.locator('[data-sign-in-code] input').fill(code!)
  await page.locator('[data-sign-in-code] button[type="submit"]').click()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: en('web.legal.accept.submit') }).click()
}

test.beforeEach(() => {
  test.skip(!localStack(), NEEDS_LOCAL_STACK)
})

test('the Git host goes to a colleague outside: one email, a sign-in, the page of the step alone, and nothing after it was taken back', async ({ page, browser, org }) => {
  const email = colleague()
  await page.goto(`/o/${org.slug}/settings/setup`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.setup.heading', { org: org.name }) })).toBeVisible()
  // an address that is none is said at the field, and nothing is sent
  await page.locator('[data-setup-step="git"] [data-hand-over]').click()
  await page.getByLabel(en('web.setup.panel.email')).fill('nobody')
  await page.getByRole('button', { name: en('web.setup.panel.send'), exact: true }).click()
  await expect(page.getByText(en('web.settings.members.emailInvalid'))).toBeVisible()
  await expect(page.locator('[data-hand-over-preview]')).toContainText(org.name)
  await expectNoSeriousViolations(page)

  await handOver(page, 'git', email)
  const row = page.locator('[data-setup-step="git"]')
  await expect(row.locator('[data-handover="sent"]')).toContainText(email)
  await expectNoSeriousViolations(page)

  // The email's own link, in a browser where nobody is signed in: through the sign-in and straight to the step
  const mail = await waitForMail(email, /Git/)
  expect(mail.Subject).toContain('Olivia Owner')
  expect(mail.Subject).toContain(org.name)
  const link = /https?:\/\/\S+\/setup-step#token=[A-Za-z0-9_-]{43}/.exec(mail.Text)?.[0]
  const context = await browser.newContext()
  const theirs = await context.newPage()
  const asked: string[] = []
  theirs.on('request', request => asked.push(request.url()))
  await theirs.goto(link!)
  await expect(theirs).toHaveURL(`${stack.web}/sign-in?returnTo=%2Fsetup-step`)
  await expect(theirs.locator('[data-sent-by]')).toHaveText(en('web.setupStep.from', { name: 'Olivia Owner', org: org.name }))
  await expect(theirs.getByText(en('web.setupStep.opens'))).toBeVisible()
  await signInWithCode(theirs, email)
  await expect(theirs).toHaveURL(`${stack.web}/o/${org.slug}/settings/git`)
  const banner = theirs.locator('[data-handed-step="git"]')
  await expect(banner).toContainText('Olivia Owner')
  await expect(banner).toContainText(org.name)
  await expect(theirs.getByRole('button', { name: en('cloud.github.connect') })).toBeVisible()
  await expect(theirs.getByRole('navigation', { name: en('web.settings.navLabel') })).toHaveCount(0)
  await expectNoSeriousViolations(theirs)
  const token = link!.split('token=')[1]!
  for (const url of asked) expect(url.split('#')[0], 'an address without the token').not.toContain(token)
  expect(await theirs.evaluate(key => sessionStorage.getItem(key), PENDING_KEY)).toBeNull()

  // Nothing else of the organisation: not another page of the settings, not its products, not its data
  for (const path of ['settings/members', 'settings/sso', 'settings/ai', 'home', 'specs']) {
    await theirs.goto(`/o/${org.slug}/${path}`)
    await expect(theirs.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
  }
  expect((await theirs.request.get(`${stack.web}/api/v1/orgs/${org.id}/members`)).status()).toBe(404)
  // The owner sees that they are on it, and nobody new among the members
  await page.reload()
  await expect(row.locator('[data-handover="opened"]')).toContainText(email)
  expect(((await (await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/members`)).json()) as { items: unknown[] }).items).toHaveLength(1)

  // Taken back: the page is gone for them, and the link says so
  await row.locator('[data-take-back]').click()
  await expect(page.getByRole('dialog')).toContainText(email)
  await expectNoSeriousViolations(page)
  await page.getByRole('dialog').getByRole('button', { name: en('web.setup.takeBack.confirm') }).click()
  await expect(row.locator('[data-handover]')).toHaveCount(0)
  await theirs.goto(`/o/${org.slug}/settings/git`)
  await expect(theirs.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
  await theirs.goto(link!)
  await expect(theirs.getByRole('alert')).toHaveText(en('web.setupStep.noLongerValid'))
  await context.close()
})

test('the company sign-in: a colleague confirms the domain, connects the provider and tests it; turning it on stays with the owner', async ({ page, browser, org, signInAs, signInNew }) => {
  await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
  await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
  const email = colleague()
  // a sign-in of their own: handing this step over asks for one within 5 minutes
  await signInAs(page, org.owner.email, `/o/${org.slug}/settings/setup`, { fresh: true })
  const link = await handOver(page, 'signIn', email)

  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInNew(theirs, email, '/account')
  await theirs.goto(link)
  // signed in already: the page says who asks and for what, and waits
  await expect(theirs.getByRole('heading', { level: 1 })).toContainText(org.name)
  await expectNoSeriousViolations(theirs)
  await theirs.locator('[data-setup-step-open]').click()
  await expect(theirs).toHaveURL(`${stack.web}/o/${org.slug}/settings/sso`)
  await expect(theirs.locator('[data-handed-step="sign_in"]')).toBeVisible()

  const domain = `hand-${randomBytes(4).toString('hex')}.test`
  await theirs.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
  await theirs.locator('[data-sso-domain-add]').click()
  const row = theirs.locator(`[data-sso-domain="${domain}"]`)
  await expect(row.locator('[data-sso-copy="record-name"] code')).toHaveText(`_nexgile-verification.${domain}`)
  await row.getByRole('button', { name: en('web.sso.domains.verify') }).click()
  await expect(row).toHaveAttribute('data-state', 'verified')

  await theirs.locator('[data-sso-provider-new]').click()
  await theirs.getByLabel(en('web.sso.providers.form.displayName'), { exact: true }).fill('Development sign-in')
  await theirs.getByLabel(en('web.sso.providers.form.issuer'), { exact: true }).fill(stack.oidc)
  await theirs.getByLabel(en('web.sso.providers.form.clientId'), { exact: true }).fill('nexgile-web-dev')
  await theirs.getByLabel(en('web.sso.providers.form.clientSecret'), { exact: true }).fill('dev-only')
  await theirs.locator('[data-sso-provider-create]').click()
  const provider = theirs.locator('[data-sso-provider]')
  await expect(provider).toHaveAttribute('data-state', 'draft')
  await provider.getByRole('button', { name: en('web.sso.providers.action.test') }).click()
  await expect(theirs).toHaveURL(url => url.pathname === `/o/${org.slug}/settings/sso` && url.searchParams.get('test') === 'succeeded', { timeout: 20_000 })
  await expect(provider).toHaveAttribute('data-state', 'tested')
  await expect(theirs.getByText(en('web.setupStep.signIn.done'))).toBeVisible()
  await expectNoSeriousViolations(theirs)
  // the owner's part is not offered, and refused when asked for all the same
  await expect(provider.getByRole('button', { name: en('web.sso.providers.action.activate') })).toHaveCount(0)
  await expect(provider.getByRole('button', { name: en('web.sso.providers.action.remove') })).toHaveCount(0)

  // The owner finds it tested, and turns it on
  await page.goto(`/o/${org.slug}/settings/sso`)
  await page.locator('[data-sso-provider]').getByRole('button', { name: en('web.sso.providers.action.activate') }).click()
  await expect(page.locator('[data-sso-provider]')).toHaveAttribute('data-state', 'active')
  await page.goto(`/o/${org.slug}/settings/setup`)
  await expect(page.locator('[data-setup-step="signIn"]')).toHaveAttribute('data-done', /./)
  await context.close()
})

test('a link opened with another account asks for the right one; a member with a role too low gets the step beside their own pages', async ({ page, browser, org, addMember, signInAs, signInNew }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await page.goto(`/o/${org.slug}/settings/setup`)
  const link = await handOver(page, 'limits', 'viewer@acme.test')

  const context = await browser.newContext()
  const other = await context.newPage()
  await signInNew(other, colleague(), '/account')
  await other.goto(link)
  await expect(other.getByText(en('web.setupStep.wrongEmail'))).toBeVisible()
  await expect(other.locator('[data-setup-step-open]')).toHaveCount(0)
  await expect(other.getByRole('button', { name: en('web.invite.useAnotherAccount') })).toBeVisible()
  await expectNoSeriousViolations(other)

  const theirs = await context.newPage()
  await signInAs(theirs, 'viewer@acme.test', `/o/${org.slug}/settings/ai`)
  await expect(theirs.locator('[data-handed-step]')).toHaveCount(0)
  await theirs.goto(link)
  await theirs.locator('[data-setup-step-open]').click()
  await expect(theirs).toHaveURL(`${stack.web}/o/${org.slug}/settings/ai`)
  await expect(theirs.locator('[data-handed-step="limits"]')).toBeVisible()
  // the defaults are right for them: one press keeps them, and the step is done
  await theirs.getByRole('button', { name: en('web.settings.ai.keepDefaults') }).click()
  await expect(theirs.getByText(en('web.settings.ai.policySaved'))).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-setup-step="limits"]')).toHaveAttribute('data-done', /./)
  await context.close()
})

test('the step is done while its link is still on the page: the page says so by itself, and does not ask for a colleague again', async ({ page, org, fakeGithub }) => {
  await page.goto(`/o/${org.slug}/settings/setup`)
  await handOver(page, 'git', colleague())
  const panel = page.locator('[data-hand-over-sent]')
  await expect(panel.locator('[data-hand-over-done]')).toHaveCount(0)
  await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  await expect(panel.locator('[data-hand-over-done]')).toHaveText(en('web.setup.sent.done'), { timeout: 15_000 })
  await expect(panel.getByRole('heading')).toHaveText(en('web.setup.sent.doneTitle', { step: en('web.home.setup.git.name') }))
  await expect(panel.locator('[data-setup-link]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: en('web.settings.members.done'), exact: true }).click()
  await expect(panel).toHaveCount(0)
  // one is handed over: the page asks for no other one by itself, and each step still has its button (QAL-1)
  await expect(page.locator('[data-hand-over-panel]')).toHaveCount(0)
  await expect(page.locator('[data-setup-step="git"] a').first()).toBeFocused()
  // the colleague's line says that nothing waits for them, and the link can still be taken back
  const line = page.locator('[data-setup-step="git"] [data-handover="sent"]')
  await expect(line).toContainText(/^The step is done\. The link of .+ still works until /)
  await expect(line.getByRole('button')).toHaveText([en('web.setup.takeBack.action')])
  await expectNoSeriousViolations(page)
  await page.locator('[data-setup-step="limits"] [data-hand-over]').click()
  await expect(page.locator('[data-hand-over-panel="limits"]')).toHaveCount(1)
})

test('two colleagues have one step; one is done, too early, and gets 7 more days; the owner reads the note', async ({ page, browser, org, signInNew }, testInfo) => {
  const [dns, identity] = [colleague(), colleague()]
  await page.goto(`/o/${org.slug}/settings/setup`)
  const row = page.locator('[data-setup-step="git"]')
  const first = await handOver(page, 'git', dns)
  await page.getByRole('button', { name: en('web.settings.members.done'), exact: true }).click()
  await expect(row.locator('[data-hand-over]')).toHaveText(en('web.setup.addColleague'))
  await expect(page.locator('[data-hand-over-panel]')).toHaveCount(0)
  await handOver(page, 'git', identity)
  await expect(row.locator('[data-handover="sent"]')).toHaveCount(2)

  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInNew(theirs, dns, '/account')
  await theirs.goto(first)
  await theirs.locator('[data-setup-step-open]').click()
  await expect(theirs.locator('[data-handed-step="git"]')).toBeVisible()
  await expectNoSeriousViolations(theirs)
  await theirs.screenshot({ path: testInfo.outputPath('colleague-step.png') })

  // done, with a note: the step closes, and the page says so
  await theirs.locator('[data-step-done]').click()
  const dialog = theirs.getByRole('dialog')
  await expect(dialog).toContainText('Olivia Owner')
  await dialog.getByLabel(en('web.setupStep.finish.note')).fill('The staging host is still missing.')
  await expectNoSeriousViolations(theirs)
  await theirs.screenshot({ path: testInfo.outputPath('colleague-done.png') })
  await dialog.getByRole('button', { name: en('web.setupStep.finish.confirm') }).click()
  await expect(theirs.locator('[data-step-finished]')).toHaveText(en('web.setupStep.finished.title'))
  await expectNoSeriousViolations(theirs)
  await theirs.screenshot({ path: testInfo.outputPath('colleague-thanked.png') })
  await theirs.goto(`/o/${org.slug}/settings/git`)
  await expect(theirs.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()

  // the owner hears it, opens Setup from the notice, and reads what they wrote; the other colleague goes on
  await page.goto('/inbox')
  // it opens on the organisation that the person used last, and another test of the same person can run at the same time
  await page.locator('select[data-inbox-org]').selectOption(org.id)
  await page.getByText(en('web.notifications.types.setup.handover_finished.title')).first().click()
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/setup`)
  const done = row.locator('[data-handover="finished"]')
  await expect(done).toContainText(dns)
  await expect(done).toContainText('The staging host is still missing.')
  await expect(row.locator('[data-handover="sent"]')).toContainText(identity)
  await expectNoSeriousViolations(page)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: testInfo.outputPath(`setup-${width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // too early: 7 more days, with a new link by email; what they had is theirs again
  await done.locator('[data-extend]').click()
  await expect(page.getByRole('dialog')).toContainText(dns)
  await expectNoSeriousViolations(page)
  await page.getByRole('dialog').getByRole('button', { name: en('web.setup.extend.action_other', { count: SETUP_HANDOVER_DAYS }) }).click()
  await expect(page.locator('[data-hand-over-sent]')).toContainText(dns)
  expect(await page.locator('[data-setup-link]').inputValue()).not.toBe(first)
  await expect(row.locator('[data-handover="opened"]')).toContainText(dns)
  await theirs.goto(`/o/${org.slug}/settings/git`)
  await expect(theirs.locator('[data-handed-step="git"]')).toBeVisible()
  await context.close()
})
