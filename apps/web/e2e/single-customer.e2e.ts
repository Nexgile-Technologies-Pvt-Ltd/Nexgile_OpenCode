/**
 * CTL-10: an installation for one customer, set up from nothing (support/own-installation.ts). Its first Owner comes in with the link that the installation
 * made for them, once; everybody else comes in by an invitation; and nobody makes a second organisation or finds a page that speaks of an account of ours.
 */
import { randomBytes } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { hasBuiltWebApp, startInstallation, type OwnInstallation } from './support/own-installation.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

test.skip(() => !!STAGING_DIR(), 'it makes an installation of its own')
test.skip(() => !hasBuiltWebApp(), 'it serves the built web app (bun run web:build)')
test.describe.configure({ mode: 'serial', timeout: 240_000 })

let own: OwnInstallation
test.beforeAll(async () => {
  test.setTimeout(240_000)
  own = await startInstallation()
})
test.afterAll(async () => { await own?.stop() })

const run = randomBytes(3).toString('hex')
const OWNER = `first.owner.${run}@acme-works.test`
const MEMBER = `second.person.${run}@acme-works.test`
const SLUG = `acme-works-${run}`
const button = (page: Page, key: Parameters<typeof en>[0]) => page.getByRole('button', { name: en(key), exact: true })
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const somebody = async (browser: Browser) => (await browser.newContext({ baseURL: own.url, viewport: { width: 1280, height: 800 } })).newPage()
/** At the sign-in service of the company. */
const signInThere = async (page: Page, email: string) => {
  await expect(page).toHaveURL((url) => url.origin === new URL(stack.oidc).origin)
  await page.getByLabel('Someone else:').fill(email)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL((url) => url.origin === own.url)
}
const acceptLegal = async (page: Page) => {
  await page.getByRole('checkbox', { name: en('web.legal.accept.checkbox') }).check()
  await button(page, 'web.legal.accept.submit').click()
}
const makeLink = async (email: string) => {
  const made = await own.admin('installation', 'first-owner', '--name', 'Acme Works', '--slug', SLUG, '--email', email, '--operator', 'installer@acme-works.test')
  expect(made.code, made.out).toBe(0)
  return { said: made.out, link: made.out.split('\n').find((line) => line.startsWith('http'))?.trim() ?? '' }
}
let used = ''

test('nobody signs up: the page offers the account of the company alone, and somebody who was not invited hears whom to ask', async ({ browser }) => {
  const page = await somebody(browser)
  await page.goto('/')
  await expect(button(page, 'web.oneOrg.continue')).toBeVisible()
  await expect(page.getByText(/Nexgile account/)).toHaveCount(0)
  await expect(page.getByRole('link', { name: /sign up|create an account/i })).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, '1-sign-in')
  await page.goto('/sign-up')
  await expect(page).toHaveURL((url) => url.pathname === '/sign-in')
  await button(page, 'web.oneOrg.continue').click()
  await signInThere(page, `stranger.${run}@acme-works.test`)
  await expect(page.getByText(en('web.oneOrg.notInvited'))).toBeVisible()
  await shot(page, '2-not-invited')
  await page.context().close()
})

test('the first Owner opens the link, makes the organisation and is its Owner; the link opens nothing any more', async ({ browser }) => {
  const first = await makeLink(OWNER)
  const { link } = await makeLink(OWNER)
  expect(link).toMatch(new RegExp(`^${own.url}/invite#token=[\\w-]{43}$`))

  const page = await somebody(browser)
  await page.goto(first.link)
  await expect(page.getByText(en('web.invite.noLongerValid'))).toBeVisible()
  await page.goto('about:blank')

  await page.goto(link)
  await expect(page.getByRole('heading', { level: 1, name: en('web.invite.first.from', { org: 'Acme Works' }) })).toBeVisible()
  await expect(page.getByText(en('web.invite.first.signIn'))).toBeVisible()
  expect(page.url()).not.toContain('token=')
  await expectNoSeriousViolations(page)
  await shot(page, '3-link')
  await button(page, 'web.invite.signIn').click()
  await button(page, 'web.oneOrg.continue').click()
  await signInThere(page, OWNER)
  await acceptLegal(page)

  await expect(page.getByRole('heading', { level: 1, name: en('web.invite.first.heading', { name: 'Acme Works' }) })).toBeVisible()
  await expect(page.getByText(en('web.invite.first.once'))).toBeVisible()
  await expect(page.locator('[data-invitation-inviter]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, '4-first-owner')
  const name = page.getByLabel(en('web.welcome.name.label'))
  if (await name.isVisible()) await name.fill('Olivia Owner')
  await button(page, 'web.invite.first.accept').click()
  await expect(page).toHaveURL((url) => url.pathname.startsWith(`/o/${SLUG}`), { timeout: 30_000 })
  used = link

  await page.locator('[data-org-switcher]').click()
  await expect(page.getByRole('menuitemradio', { name: /Acme Works/ })).toBeVisible()
  await expect(page.getByText(en('web.orgs.switcher.create'))).toHaveCount(0)
  await expect(page.getByText(en('web.orgs.switcher.startPersonal'))).toHaveCount(0)
  await shot(page, '5-inside')
  await page.keyboard.press('Escape')

  await page.goto('/orgs/new')
  await expect(page.getByText(en('web.company.single.line'))).toBeVisible()
  await page.goto('/account')
  await expect(page.locator('[data-account-email]')).toHaveText(OWNER)
  await expect(page.getByText(/your Nexgile account, your name/i)).toHaveCount(0)

  const later = await somebody(browser)
  await later.goto(used)
  await expect(later.getByText(en('web.invite.noLongerValid'))).toBeVisible()
  await later.context().close()
  const again = await makeLink(OWNER)
  expect([again.link, again.said.trim()]).toEqual(['', `this installation has its organisation already: ${SLUG}; nothing was changed`])

  // everybody else: by an invitation, which says nothing of a space of their own
  await page.goto(`/o/${SLUG}/settings/members`)
  const me = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string; memberships: Array<{ orgId: string }> }
  const invited = await page.request.post(`/api/v1/orgs/${me.memberships[0]!.orgId}/invitations`, { headers: { 'x-csrf-token': me.csrfToken, origin: own.url }, data: { email: MEMBER, role: 'editor' } })
  expect(invited.status(), await invited.text()).toBe(201)
  const url = ((await invited.json()) as { acceptUrl: string }).acceptUrl
  await page.context().close()

  const second = await somebody(browser)
  await second.goto(url)
  await button(second, 'web.invite.signIn').click()
  await button(second, 'web.oneOrg.continue').click()
  await signInThere(second, MEMBER)
  await acceptLegal(second)
  await expect(second.getByText(en('web.oneOrg.belongs', { name: 'Acme Works' }))).toBeVisible()
  await shot(second, '6-invited')
  const theirName = second.getByLabel(en('web.welcome.name.label'))
  if (await theirName.isVisible()) await theirName.fill('Eddie Editor')
  await button(second, 'web.invite.accept').click()
  await expect(second).toHaveURL((to) => to.pathname.startsWith(`/o/${SLUG}`), { timeout: 30_000 })
  await second.context().close()
})
