/**
 * What goes wrong and what is unusual in the wikis of repositories (WIS-3), on the local stack:
 *
 * - Names of 200 signs, other scripts, `<b>`; two tabs, Back and Forward, a press twice; 200 % zoom.
 * - The whole way with the keyboard: from the list to a page, a change, "Save", Escape.
 * - Answers that take long, a save that is lost, a sign-in that ends while somebody types.
 * - A personal space: nothing speaks of an organisation, an owner or colleagues.
 * - 1,000 repositories: the list and a wiki stand within a second.
 */
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { connectRepositories } from './support/code-findings.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { connectShop, readWiki, setWikis, shareWikiModel, writeWiki } from './support/wikis.ts'
import { takeModelBack } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setWikis(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setWikis(page.request, org, false)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.wiki.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/wiki${rest}`
const inTree = (page: Page, title: string) => page.locator('[data-wiki-tree]').getByRole('link', { name: title, exact: true })
const heading = (page: Page, name: string) => page.locator('[data-wiki-page]').getByRole('heading', { level: 1, name, exact: true })
const text = (page: Page) => page.locator('[data-wiki-edit] textarea')
const save = (page: Page) => page.locator('[data-save]')
const said = (page: Page) => page.locator('[data-said]')
async function open(page: Page, org: TestOrg, rest: string): Promise<void> {
  await page.goto(pathOf(org, `/${rest}`))
  await expect(page.locator('[data-one-wiki][data-ready]')).toBeVisible()
}
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}

const LONG = `Prüfung der Zahlung 🧾 دفع الطلب <b>fett</b> ${'Donaudampfschifffahrtsgesellschaft'.repeat(3)}`.padEnd(200, ' x').slice(0, 200).trim()

test('long names and other scripts, two tabs, Back and Forward, a press twice, and 200 % zoom', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  await fakeGithub.pushCommit(shop.fullName, { '.nexgile/wiki.yaml': `pages:\n  - overview\n  - setup\n  - title: ${JSON.stringify(LONG)}\n    files: [src/checkout/payments.ts]\n` }, 'Pages of our own')
  const { pages } = await writeWiki(page.request, org, shop.id)
  const own = pages.find((one) => one.title === LONG)!
  expect(own).toBeDefined()

  await open(page, org, shop.id)
  await inTree(page, LONG).click()
  await expect(heading(page, LONG)).toBeFocused()
  await expect(page.locator('[data-wiki-area] b')).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'a name of 200 signs')
  await shot(page, 'long-name')
  // what a person writes with such a heading
  await page.locator('[data-change]').click()
  const before = await text(page).inputValue()
  await text(page).fill(`${before}\n\n## ${LONG}\n\n<b>Nobody</b> & دفع \`<i>\` [here](javascript:alert(1))\n`)
  await save(page).dblclick()
  await expect(said(page)).toHaveText(words('edit.saved'))
  await expect(page.getByRole('heading', { level: 2, name: LONG })).toBeVisible()
  await expect(page.locator('[data-wiki-page]')).toContainText('<b>Nobody</b> & دفع <i>')
  await expect(page.locator('[data-wiki-page] :is(b, i, a[href^="javascript"])')).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'a heading of 200 signs')
  // pressed twice, and changed once
  expect((await platformClient(page.request).call('wiki.page.get', { params: { orgId: org.id, repositoryId: shop.id, page: own.slug } })).page.text.split(`## ${LONG}`)).toHaveLength(2)

  // Back and Forward go from page to page, and the focus goes with them
  await inTree(page, pages[1]!.title).click()
  await expect(heading(page, pages[1]!.title)).toBeFocused()
  await page.goBack()
  await expect(heading(page, LONG)).toBeVisible()
  await page.goForward()
  await expect(heading(page, pages[1]!.title)).toBeVisible()
  await page.reload()
  await expect(heading(page, pages[1]!.title)).toBeVisible()

  // 200 % of 1280 pixels
  await page.setViewportSize({ width: 640, height: 400 })
  await open(page, org, `${shop.id}/${own.slug}`)
  await expect(heading(page, LONG)).toBeVisible()
  await expectNoSidewaysScroll(page, 'a page at 200 %')
  await page.locator('[data-change]').click()
  await expectNoSidewaysScroll(page, 'a change at 200 %')
  await page.locator('[data-cancel]').click()

  // two tabs: a run that one of them begins is seen in the other, and both press "Write it again" at once
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org, shop.id)
  const other = await page.context().newPage()
  await other.setViewportSize({ width: 1440, height: 900 })
  await open(other, org, shop.id)
  for (const tab of [page, other]) await tab.locator('[data-write-again]').click()
  await Promise.all([page, other].map((tab) => tab.getByRole('dialog').getByRole('button', { name: words('write.again'), exact: true }).click()))
  await expect.poll(async () => { const { run } = await readWiki(page.request, org, shop.id); return run!.kind === 'all' && run!.endedAt !== null }, { timeout: 60_000 }).toBe(true)
  for (const tab of [page, other]) await expect(tab.locator('[data-run]')).toHaveCount(0, { timeout: 60_000 })
  await expect(page.locator('[data-wiki-tree] a[data-page]')).toHaveCount(pages.length)
  await other.close()
})

test('the whole way with the keyboard alone', async ({ page, org, fakeGithub }) => {
  test.slow()
  await page.setViewportSize({ width: 1280, height: 800 })
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  const { pages } = await writeWiki(page.request, org, shop.id)
  await page.goto(pathOf(org))
  await expect(page.locator(`[data-wiki="${shop.id}"]`)).toBeVisible()
  /** Presses Tab until the focus is there; every stop on the way must be visible. */
  const tabTo = async (where: string) => {
    for (let n = 0; n < 80; n++) {
      if (await page.evaluate((query) => document.activeElement?.matches(query) ?? false, where)) return
      await page.keyboard.press('Tab')
      const isSeen = await page.evaluate(() => { const on = document.activeElement; if (!on || on === document.body) return true; const { width, height } = on.getBoundingClientRect(); return width > 0 && height > 0 })
      expect(isSeen, 'the focus is on something that can be seen').toBe(true)
    }
    throw new Error(`Tab does not reach ${where}`)
  }
  await page.locator('[data-find-wiki]').focus()
  await tabTo(`[data-wiki="${shop.id}"] a`)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-one-wiki][data-ready]')).toBeVisible()
  await tabTo(`[data-wiki-tree] [data-page="${pages[1]!.slug}"] a, [data-wiki-tree] a[data-page="${pages[1]!.slug}"]`)
  await page.keyboard.press('Enter')
  await expect(heading(page, pages[1]!.title)).toBeFocused()
  await tabTo('[data-change]')
  await page.keyboard.press('Enter')
  await expect(text(page)).toBeFocused()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\n\n## By keyboard\n\nWritten without a mouse.')
  await tabTo('[data-save]')
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(words('edit.saved'))
  await expect(page.getByRole('heading', { level: 2, name: 'By keyboard' })).toBeVisible()
  // the focus is not lost with the button that is gone
  await expect(heading(page, pages[1]!.title)).toBeFocused()
  await tabTo('[data-change]')
  await page.keyboard.press('Enter')
  await expect(text(page)).toBeFocused()
  await tabTo('[data-cancel]')
  await page.keyboard.press('Enter')
  await expect(heading(page, pages[1]!.title)).toBeFocused()
  await tabTo('[data-wiki-settings]')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-wiki-settings]').first()).toBeFocused()
})

test('answers that take long, a save that is lost, and a sign-in that ends while somebody types', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403|500)|Failed to load resource|net::ERR/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  const { pages } = await writeWiki(page.request, org, shop.id)
  const [first] = pages

  // every answer about the wiki takes a while: something says that it is read
  await page.route('**/wiki/**', async (route) => { await new Promise((done) => setTimeout(done, 3_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org, `/${shop.id}`))
  await expect(page.locator('[data-wiki-area]').getByRole('status').or(page.locator('[data-wiki-area] [aria-busy="true"]')).first()).toBeVisible()
  await expect(heading(page, first!.title)).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/wiki/**')
  // the text of a page comes before the wiki around it: the part that the address names still has the focus and stands in sight
  const fit = pages.find(({ slug }) => slug === 'how-the-parts-fit')!
  await page.route('**/wiki', async (route) => { await new Promise((done) => setTimeout(done, 2_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org, `/${shop.id}/${fit.slug}#payments`))
  const payments = page.locator('[data-part="payments"]').getByRole('heading', { level: 2 })
  await expect(payments).toBeFocused({ timeout: 20_000 })
  await expect(payments).toBeInViewport()
  await page.unroute('**/wiki')
  await page.goto(pathOf(org, `/${shop.id}`))
  await expect(heading(page, first!.title)).toBeVisible()

  await page.locator('[data-change]').click()
  const before = await text(page).inputValue()
  const mine = `${before}\n\n## Not lost\n\nThese words stay.\n`
  await text(page).fill(mine)
  // the server falls, then the line is gone
  for (const answer of ['falls', 'gone'] as const) {
    await page.route('**/wiki/pages/**', (route) => (route.request().method() !== 'PUT' ? route.continue() : answer === 'gone' ? route.abort('connectionfailed') : route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'It fell.', requestId: 'made-up' } }) })))
    await save(page).click()
    await expect(page.locator('[data-sonner-toast]').last()).toContainText(answer === 'gone' ? en('cloud.common.offline') : en('web.common.unexpected'))
    await expect(text(page)).toHaveValue(mine)
    await expect(save(page)).toBeEnabled()
    await page.unroute('**/wiki/pages/**')
  }
  // the sign-in ends: nothing is saved, and after signing in again the words are there
  await page.context().clearCookies()
  await save(page).click()
  await expect(page).not.toHaveURL(new RegExp(`/agents/wiki/${shop.id}(?:/|$)`), { timeout: 30_000 })
  await signInAs(page, org.owner.email, '/unsubscribe')
  await open(page, org, `${shop.id}/${first!.slug}`)
  await expect(page.getByRole('heading', { level: 2, name: 'Not lost' })).toHaveCount(0)
  await page.locator('[data-change]').click()
  await expect(text(page)).toHaveValue(mine)
  await save(page).click()
  await expect(said(page)).toHaveText(words('edit.saved'))
  await expect(page.getByRole('heading', { level: 2, name: 'Not lost' })).toBeVisible()
})

test('a personal space: one person has the whole of it, and no word is about an organisation', async ({ org, browser, fakeGithub }) => {
  test.slow()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  await setWikis(page.request, space, true)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('[data-wiki-area], [role="dialog"]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague/i)
    await shareWikiModel(space)
    const shop = await connectShop(page.request, space, fakeGithub)
    await page.goto(pathOf(space))
    await expect(page.locator(`[data-wiki="${shop.id}"]`)).toBeVisible()
    await speaksOfNoOrganisation('the list')
    await page.locator('[data-wikis-settings]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await speaksOfNoOrganisation('the settings of all wikis')
    await page.keyboard.press('Escape')
    await page.locator(`[data-wiki="${shop.id}"] a`).first().click()
    await page.locator('[data-write]').first().click()
    await expect(page.locator('[data-wiki-page]')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('[data-run]')).toHaveCount(0, { timeout: 60_000 })
    await speaksOfNoOrganisation('a page')
    await page.locator('[data-wiki-settings]').first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await speaksOfNoOrganisation('the settings of a wiki')
    await shot(page, 'personal-space')
    await page.keyboard.press('Escape')
    // it goes with its rows, so that the next run begins with none
    await platformClient(page.request).call('wiki.delete', { params: { orgId: space.id, repositoryId: shop.id } })
  } finally {
    await takeModelBack(space)
    await setWikis(page.request, space, false)
    await context.close()
  }
})

test('@speed with 1,000 repositories the list and a wiki stand within a second', async ({ page, org, fakeGithub }) => {
  test.setTimeout(600_000)
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await shareWikiModel(org)
    const shop = await connectShop(page.request, org, fakeGithub)
    const { pages: [first] } = await writeWiki(page.request, org, shop.id)
    await connectRepositories(page.request, org, Array.from({ length: 999 }, (_, n) => `service-${String(n).padStart(4, '0')}`))
    const times: Record<'list' | 'wiki' | 'find', number[]> = { list: [], wiki: [], find: [] }
    const since = async (kind: keyof typeof times, what: () => Promise<void>) => { const begun = performance.now(); await what(); times[kind].push(performance.now() - begun) }
    await page.goto(pathOf(org))
    await expect(page.locator('[data-wikis="50"]')).toBeVisible()
    for (let n = 0; n < 20; n++) {
      await since('wiki', async () => { await page.locator(`[data-wiki="${shop.id}"] a`).first().click(); await expect(heading(page, first!.title)).toBeVisible() })
      await since('list', async () => { await page.locator('[data-all-wikis]').click(); await expect(page.locator('[data-wikis="50"]')).toBeVisible() })
      await since('find', async () => { await page.locator('[data-find-wiki]').fill(`service-0${String(n).padStart(2, '0')}`); await expect(page.locator('[data-wikis="10"]')).toBeVisible() })
      await page.locator('[data-find-wiki]').fill('')
      await expect(page.locator('[data-wikis="50"]')).toBeVisible()
    }
    const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, Math.round(all.sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!)]))
    test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
    console.log('p95 in ms', JSON.stringify(p95))
    if (await budgetCounts(page)) for (const ms of Object.values(p95)) expect(ms).toBeLessThan(1_000)
  } finally {
    await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
  }
})
