/**
 * The app store with every project in one list (LIB-4, `studio.gaps.lib`) on the local stack:
 *
 * - The 42 ready projects found by industry, by the area of work and in the words of people; what the search says when nothing fits, and when nothing has all of the words.
 * - The whole way with one of an industry: "claims" typed, looked inside, what to change read, used, one limit changed and saved.
 * - Each of the 24 can be looked at on a phone, with what a company changes first and links that lead to the file.
 * - What a viewer sees, a slow and a broken answer, a name of 200 signs, and the store as it was while the switch is off.
 */
import type { Page } from '@playwright/test'
import { INDUSTRIES, READY, summariesOfReady } from '@nexgile/agent-spec/app-store'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { slowAnswer } from './support/lost-answers.ts'
import { filesOf } from './support/releases.ts'
import { ALL_ON, expectNoSidewaysScroll, leaveStudio, noGaps, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

/** Without those that begin with another new part, whose switch is off here. */
const SHOWN = READY.filter(({ needs }) => ALL_ON || needs === undefined)
const INDUSTRY_READY = READY.filter(({ industry }) => industry !== undefined)

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const storePath = (org: StudioOrg, rest = '') => `/o/${org.slug}/studio/store${rest}`
const cards = (page: Page) => page.locator('[data-store-shelf="all"] [data-store-card]')
const card = (page: Page, id: string) => page.locator(`[data-store-shelf="all"] [data-store-card="${id}"]`)
const openStore = async (page: Page, org: StudioOrg, rest = '') => {
  await page.goto(storePath(org, rest))
  await expect(page.locator('[data-studio-store="all"][data-ready]')).toBeVisible()
}
const find = (page: Page) => page.locator('[data-find-store]')
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('whoever presses a project right after typing stays there, also when its page takes a moment to come', async ({ page, org }) => {
  await openStore(page, org)
  const look = card(page, 'leave-request').getByRole('link').first()
  // the page of the project is another file, and the line is slow. The search of the store would begin meanwhile
  await page.route(/\.(?:js|ts|tsx)(?:\?|$)/, async (route) => {
    await new Promise((done) => setTimeout(done, 700))
    await route.continue()
  })
  await look.focus()
  await find(page).evaluate((box: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'leave')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/studio\/store\/ready\/leave-request$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Leave request' })).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/\/studio\/store\/ready\/leave-request$/)
})

test('whoever types as soon as there is a search keeps their words: it does not stand there before the platform has said which store it is', async ({ page, org }) => {
  const switches = await slowAnswer(page, /\/orgs\/[^/]+\/flags$/, { method: 'GET' })
  await page.goto(storePath(org))
  await switches.reached
  await expect(page.getByRole('main').getByText(en('studio.store.loading'))).toBeAttached()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await switches.arrive()
  await page.getByRole('searchbox').pressSequentially('claims')
  await expect(page).toHaveURL(/search=claims/)
  await expect(page.getByRole('searchbox')).toHaveValue('claims')
  await expect(page.getByRole('searchbox')).toBeFocused()
})

test('"claims" is typed, a project is looked at, used, and its limit changed', async ({ page, org }) => {
  test.slow()
  await openStore(page, org)
  await expect(cards(page)).toHaveCount(SHOWN.length)
  await shot(page, 'store')
  await expectAccessible(page)

  // Only with the keyboard: the words, the first card, what is inside
  await find(page).focus()
  await page.keyboard.type('claims')
  await expect(page).toHaveURL(/\?search=claims$/)
  // Those that have the word in their title come before those that only speak of it
  await expect(cards(page).nth(1)).toHaveAttribute('data-store-card', 'incoming-claims')
  const first = card(page, 'incoming-claims')
  await expect(first).toContainText(en('studio.store.industry.insurance'))
  await expect(first.locator('[data-store-tests]')).toHaveAttribute('data-store-tests', String((await summariesOfReady())['incoming-claims'].holds.tests))
  await shot(page, 'claims')
  await first.getByRole('link', { name: `${en('studio.store.look')} Sort incoming claims`, exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Sort incoming claims' })).toBeFocused()

  // What a company changes first, and the way to the place of it
  const change = page.locator('[data-store-part="change"]')
  await expect(change.locator('[data-store-change]').first()).toBeVisible()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await shot(page, 'look')
  await expectAccessible(page)
  const link = change.locator('[data-store-change] a').first()
  const file = await change.locator('[data-store-change]').first().getAttribute('data-store-change')
  await link.click()
  await expect(page).toHaveURL(new RegExp(`file=${encodeURIComponent(file!).replaceAll('.', '\\.')}`))

  await page.locator('[data-store-use]').first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(en('studio.projects.title'))).toHaveValue('Sort incoming claims')
  await dialog.getByLabel(en('studio.projects.title')).fill('Claims at Acme')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Claims at Acme' })).toBeVisible()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('[data-package-findings]'), 'nothing to repair in a new project').toHaveCount(0)
  await shot(page, 'project')
  const id = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!
  const { files } = await filesOf(page.request, org, { id })
  expect(files.filter(({ path }) => path.startsWith('tests/')).length).toBeGreaterThanOrEqual(25)
})

test('"Use it" on the card opens the window at once, and Escape brings the focus back to it', async ({ page, org }) => {
  await openStore(page, org, '?industry=shop')
  const button = card(page, 'open-invoice').locator('[data-store-use]')
  await expect(button).toHaveAccessibleName(`${en('studio.store.use.button')} Remind of an open invoice`)
  await button.click()
  await expect(page.getByRole('dialog').getByLabel(en('studio.projects.title'))).toHaveValue('Remind of an open invoice')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button).toBeFocused()
})

test('industry, area, who made it and the words go together, stand in the address, and can be taken away', async ({ page, org }) => {
  test.slow()
  await openStore(page, org)
  const chip = (industry: string) => page.locator(`[data-store-industry-filter="${industry}"]`)
  for (const industry of INDUSTRIES) {
    await chip(industry).click()
    await expect(chip(industry)).toHaveAttribute('aria-pressed', 'true')
    await expect(cards(page)).toHaveCount(4)
    for (const { id, title } of INDUSTRY_READY.filter((one) => one.industry === industry)) await expect(card(page, id).locator('h3')).toHaveText(title)
  }
  await expect(page).toHaveURL(/\?industry=public-office$/)
  await expect(page.locator('[data-found]')).toHaveText(`4 of ${SHOWN.length} projects`)
  await page.reload()
  await expect(cards(page)).toHaveCount(4)
  await page.locator('[data-store-alone]').check()
  const summaries = await summariesOfReady()
  await expect(cards(page)).toHaveCount(INDUSTRY_READY.filter(({ id, industry }) => industry === 'public-office' && summaries[id].needs.connections.length === 0).length)
  await page.locator('[data-store-from]').selectOption('own')
  await expect(page.locator('[data-found-none]')).toContainText(en('studio.store.shelf.nonePutIn'))
  await expectNoSeriousViolations(page)
  await page.locator('[data-found-none]').getByRole('button', { name: en('studio.store.find.clear') }).click()
  await expect(cards(page)).toHaveCount(SHOWN.length)
  await expect(page).toHaveURL(new RegExp(`${storePath(org)}$`))

  // No project has all of these words: the nearest ones, and that is said
  await find(page).fill('claims of our rocket')
  await expect(page.locator('[data-store-near]')).toBeVisible()
  await expect(card(page, 'incoming-claims')).toBeVisible()
  await find(page).fill('zebra')
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await shot(page, 'none')
  await find(page).fill('claims')
  await card(page, 'incoming-claims').locator('[data-store-look-inside]').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sort incoming claims' })).toBeVisible()
  await page.goBack()
  await expect(find(page), 'Back leads to the same search').toHaveValue('claims')
  await expect(card(page, 'incoming-claims')).toBeVisible()
})

test('each project of an industry on a phone: what is inside, and what to change', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 320, height: 640 })
  await openStore(page, org)
  await expectNoSidewaysScroll(page, 'the store at 320 px')
  await expectAccessible(page)
  await shot(page, 'phone-store')
  for (const { id, title } of INDUSTRY_READY) {
    await page.goto(storePath(org, `/ready/${id}`))
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
    await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
    expect(await page.locator('[data-store-change]').count(), id).toBeGreaterThanOrEqual(3)
    await expectNoSidewaysScroll(page, `${id} at 320 px`)
  }
  await expectAccessible(page)
  await shot(page, 'phone-look')
})

test('a viewer looks and uses nothing', async ({ org, addMember, browser }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test')
    await openStore(theirs, org)
    await expect(cards(theirs)).toHaveCount(SHOWN.length)
    await expect(theirs.locator('[data-store-use]')).toHaveCount(0)
    await card(theirs, 'new-customer').locator('[data-store-look-inside]').click()
    await expect(theirs.getByRole('heading', { level: 1, name: 'Welcome a new customer' })).toBeVisible()
    await expect(theirs.locator('[data-store-part="change"]')).toBeVisible()
    await expect(theirs.locator('[data-store-use]')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('the store answers late, or not: the ready projects are there, and "Retry" brings the others', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/500/)
  let isBroken = true
  await page.route('**/api/v1/orgs/*/studio/store', async (route) => (isBroken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r"}}' }) : route.continue()))
  await page.goto(storePath(org))
  const problem = page.locator('[data-studio-problem]')
  await expect(problem).toBeVisible()
  await expect(cards(page)).toHaveCount(SHOWN.length)
  await expectNoSeriousViolations(page)
  isBroken = false
  await problem.getByRole('button', { name: en('common.retry') }).click()
  await expect(problem).toHaveCount(0)
  await expect(page.locator('[data-studio-store="all"][data-ready]')).toBeVisible()
})

test('while the switch is off the store is as it was, and an address of a project for one industry leads nowhere', async ({ page, org }) => {
  await setGaps(page.request, org, 'lib', false)
  await noGaps(page.request, org)
  await page.goto(storePath(org))
  await expect(page.locator('[data-studio-store][data-ready]')).toBeVisible()
  await expect(page.locator('[data-studio-store="all"]')).toHaveCount(0)
  await expect(page.locator('[data-store-shelf="ready"] [data-store-card]')).toHaveCount(READY.filter(({ industry, needs }) => industry === undefined && needs === undefined).length)
  await page.goto(storePath(org, '/ready/incoming-claims'))
  await expect(page.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
  const made = platformClient(page.request).call('studio.store.use', { params: { orgId: org.id }, body: { from: { ready: 'incoming-claims' }, title: 'Claims' } })
  await expect(made).rejects.toMatchObject({ status: 404 })
})
