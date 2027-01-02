/**
 * The wikis of repositories in Cowork (WIS-3, docs/cloud/repository-wiki.md) on the local stack, with a shop at the fake GitHub and the stack's made-up model:
 *
 * - The whole way: no wiki, it is written, its tree, its lines, the search, a link to a page and heading.
 * - A person changes a page, somebody else was faster, the code changes, both texts, "It is still right" and "Take the other text".
 * - The settings, what the file in the repository says, the money, the pull request.
 * - A Viewer sees and changes nothing. What is not there. An answer that is lost. No model. Stop.
 * - The switch: off, and turned off while the page is open. 390 and 320 px, axe in both themes, many repositories.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories } from './support/code-findings.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { connectShop, readWiki, setWikis, shareWikiModel, writeWiki, written } from './support/wikis.ts'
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

const WIDE = { width: 1440, height: 900 }
const words = (key: string, values?: Record<string, string | number>) => en(`web.wiki.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/wiki${rest}`
const tree = (page: Page) => page.locator('[data-wiki-tree]')
const inTree = (page: Page, title: string) => tree(page).getByRole('link', { name: title, exact: true })
const article = (page: Page) => page.locator('[data-wiki-page]')
const title = (page: Page, name: string) => article(page).getByRole('heading', { level: 1, name, exact: true })
const part = (page: Page, anchor: string) => page.locator(`[data-part="${anchor}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => page.locator('[data-save]')
const said = (page: Page) => page.locator('[data-said]')
const keeps = (page: Page) => page.locator('[data-wiki-keeps]')
const text = (page: Page) => page.locator('[data-wiki-edit] textarea')
async function open(page: Page, org: TestOrg, rest: string): Promise<void> {
  await page.goto(pathOf(org, `/${rest}`))
  await expect(page.locator('[data-one-wiki][data-ready]')).toBeVisible()
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
const PAYMENTS = 'src/checkout/payments.ts'

test('from nothing to a wiki whose sentences lead to their lines', async ({ page, org, fakeGithub }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-no-repository]')).toBeVisible()
  await inBothThemes(page)
  const shop = await connectShop(page.request, org, fakeGithub)
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-wikis]').click()
  await expect(page).toHaveTitle(new RegExp(`^${en('web.titles.wiki')}`))
  const entry = page.locator(`[data-wiki="${shop.id}"]`)
  await expect(entry).toHaveAttribute('data-state', 'none')
  await inBothThemes(page)
  await entry.getByRole('link').click()

  // without a model nothing can be written, and the page says who changes that
  await expect(page.locator('[data-problem="no_model"]')).toBeVisible()
  await expect(page.locator('[data-write]')).toHaveCount(0)
  await expect(page.locator('[data-ai-settings]')).toHaveAttribute('href', `/o/${org.slug}/settings/ai`)
  await inBothThemes(page)
  await shareWikiModel(org)
  await page.reload()
  await inBothThemes(page)
  await shot(page, 'first')
  await page.locator('[data-write]').click()
  await expect(page.locator('[data-run]')).toBeVisible()
  await expect(page.locator('[data-one-wiki][data-ready]')).toBeVisible({ timeout: 90_000 })
  await written(page.request, org, shop.id)
  await expect(page.locator('[data-run]')).toHaveCount(0, { timeout: 30_000 })

  // the first page, with the commit that it is right at
  const { pages, commit } = await readWiki(page.request, org, shop.id)
  await expect(tree(page).getByRole('link', { name: pages[0]!.title, exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-right-at]')).toHaveAttribute('data-right-at', commit!)
  await expect(page.locator('[data-right-at]')).toContainText(commit!.slice(0, 7))
  for (const one of pages) await expect(tree(page).locator(`[data-page="${one.slug}"]`)).toBeVisible()
  const lines = article(page).locator('a[data-lines]')
  await expect(lines.first()).toHaveAttribute('href', new RegExp(`/blob/${commit}/`))
  await inBothThemes(page)
  await shot(page, 'wiki')

  // another page by the tree: it has the focus, and the address and the title name it
  const other = pages.find(({ parent }) => parent !== null) ?? pages[1]!
  await inTree(page, other.title).click()
  await expect(title(page, other.title)).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`/wiki/${shop.id}/${encodeURIComponent(other.slug)}$`))
  await expect(page).toHaveTitle(new RegExp(`^${other.title}`))
  await inBothThemes(page)
  await shot(page, 'page')
  await page.goBack()
  await expect(title(page, pages[0]!.title)).toBeVisible()

  // words are found in every page, and lead to their heading
  await page.locator('[data-search-wiki]').fill('payments')
  const hit = page.locator('[data-hit]').first()
  await expect(hit.locator('mark').first()).toHaveText(/payments/i)
  await inBothThemes(page)
  await shot(page, 'search')
  await hit.click()
  await expect(page).toHaveURL(/#.+$/)
  const anchor = decodeURIComponent(new URL(page.url()).hash.slice(1))
  await expect(part(page, anchor).getByRole('heading', { level: 2 })).toBeFocused()
  // the same link leads there on a page that is opened with it
  await page.reload()
  await expect(part(page, anchor).getByRole('heading', { level: 2 })).toBeInViewport()
  await page.locator('[data-search-wiki]').fill('nothing has these words')
  await expect(tree(page).locator('p[role="status"]')).toHaveText(words('search.nothing'))
  await page.locator('[data-search-wiki]').fill('')
  await expect(inTree(page, pages[0]!.title)).toBeVisible()
  await page.locator('[data-all-wikis]').click()
  await expect(entry).toHaveAttribute('data-state', 'ready')
  await inBothThemes(page)
  await shot(page, 'list')
})

test('what a person wrote stays, and they answer when the code beside it changes', async ({ page, org, fakeGithub, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|409)/)
  await page.setViewportSize(WIDE)
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  const { pages: [first] } = await writeWiki(page.request, org, shop.id)
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', '/unsubscribe')
  await open(page, org, `${shop.id}/${first!.slug}`)
  await page.locator('[data-change]').click()
  await expect(text(page)).toBeFocused()
  await inBothThemes(page)
  await shot(page, 'change')

  // lines that are not there are named, and what was typed stays
  const mine = (n: number) => `\n\n## What I know\n\nA payment is asked for once. [[${PAYMENTS}:${n}-${n + 3}]]\n\n## What nobody knows\n\nWhy it is EUR. [[${PAYMENTS}:14]]\n`
  const before = await text(page).inputValue()
  await text(page).fill(before + mine(900))
  await save(page).click()
  await expect(page.locator('[data-refused]')).toHaveText(words('refused.linesMissing', { lines: `${PAYMENTS}:900-903` }))
  await expect(text(page)).toHaveValue(before + mine(900))
  // a page that was left gives the words back
  await page.reload()
  await page.locator('[data-change]').click()
  await expect(text(page)).toHaveValue(before + mine(900))
  await expect(page.locator('[data-forget]')).toBeVisible()

  // somebody else was faster: both texts are there, and nothing is written over by itself
  const admin = await signedInRequestContext(org.owner.email)
  const client = platformClient(admin.request)
  const at = { orgId: org.id, repositoryId: shop.id, page: first!.slug }
  const { page: now } = await client.call('wiki.page.get', { params: at })
  await client.call('wiki.page.put', { params: at, body: { expectedVersion: now.version, text: `${now.text}\n\n## From the owner\n\nAsk me.\n` } })
  await admin.request.dispose()
  await text(page).fill(before + mine(12))
  await save(page).click()
  await expect(page.locator('[data-newer]')).toContainText('From the owner')
  await expect(text(page)).toHaveValue(before + mine(12))
  await expect(save(page)).toHaveText(words('edit.saveOver'))
  await inBothThemes(page)
  await text(page).fill(`${before}\n\n## From the owner\n\nAsk me.${mine(12)}`)
  await save(page).click()
  await expect(said(page)).toHaveText(words('edit.saved'))
  await expect(part(page, 'what-i-know')).toHaveAttribute('data-by-hand', '')
  await expect(part(page, 'what-i-know')).toContainText('Eddie Editor')
  await expect(part(page, 'what-i-know').locator('a[data-lines]')).toHaveText('payments.ts:12–15')

  // the code changes: the words stay, and the page asks
  const code = (await fakeGithub.readFile(shop.fullName, PAYMENTS, 'main'))!
  await fakeGithub.pushCommit(shop.fullName, { [PAYMENTS]: code.replace("method: 'POST',", "method: 'PUT',").replace("currency: 'EUR'", 'currency: order.currency') }, 'Another currency')
  await fakeGithub.sendWebhook('push', undefined, { repo: shop.fullName })
  const owner = await signedInRequestContext(org.owner.email)
  const { run } = await writeWiki(owner.request, org, shop.id)
  await owner.request.dispose()
  expect(run?.kind).toBe('update')
  await page.reload()
  const look = page.locator('[data-look="what-i-know"]')
  await expect(look).toContainText(words('look.who', { name: 'Eddie Editor' }))
  await expect(part(page, 'what-i-know')).toContainText('A payment is asked for once')
  // the owner's words name no lines: they stand beside all the code of the page
  await expect(tree(page).locator(`[data-page="${first!.slug}"]`)).toContainText(words('tree.toLookAt_other', { number: 3 }))
  await inBothThemes(page)
  await look.scrollIntoViewIfNeeded()
  await shot(page, 'by-hand')
  await look.locator('[data-look-at-both]').click()
  await expect(dialog(page).locator('[data-both="person"]')).toContainText('A payment is asked for once')
  await expect(dialog(page).locator('[data-both="agent"] a[data-lines]').first()).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'both')
  await dialog(page).locator('[data-right]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(look).toHaveCount(0)
  await expect(said(page)).toHaveText(words('look.doneRight'))
  // the button is gone with its question, and the focus is not
  await expect.poll(() => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true)
  await expect(part(page, 'what-i-know')).toHaveAttribute('data-by-hand', '')

  const second = page.locator('[data-look="what-nobody-knows"]')
  await second.locator('[data-look-at-both]').click()
  await dialog(page).locator('[data-take]').click()
  await expect(said(page)).toHaveText(words('look.doneTake'))
  await expect(page.locator('[data-by-hand]', { hasText: 'Why it is EUR' })).toHaveCount(0)
  await expect(part(page, 'what-nobody-knows')).toContainText('payments.ts')
  await expect(second).toHaveCount(0)
})

test('the settings, what the file in the repository says, and the wiki as a pull request', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|409)/)
  await page.setViewportSize(WIDE)
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  await writeWiki(page.request, org, shop.id)
  await open(page, org, shop.id)
  await expect(inTree(page, 'A way through scripts')).toBeVisible()
  await page.locator('[data-wiki-settings]').click()
  await inBothThemes(page)
  await shot(page, 'settings')
  await dialog(page).locator('[data-money]').fill('a lot')
  await save(page).click()
  await expect(dialog(page)).toContainText(words('settings.moneyWrong', { min: '0.50', max: '10,000' }))
  await dialog(page).locator('[data-money]').fill('7,50')
  await dialog(page).locator('[data-audience]').fill('People who are new')
  await dialog(page).locator('[data-left-out]').fill('scripts/\n../secret')
  await dialog(page).locator('[data-pace]').selectOption('week')
  await save(page).click()
  await expect(dialog(page)).toContainText(words('refused.leftOut'))
  await dialog(page).locator('[data-left-out]').fill('scripts/')
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(keeps(page)).toContainText('People who are new')
  await expect(keeps(page)).toContainText('scripts/')
  await expect(keeps(page)).toContainText('7.50')
  // the pages are written without that folder within half a minute, and the page that is open shows it by itself
  await expect(inTree(page, 'A way through scripts')).toHaveCount(0, { timeout: 50_000 })
  await expect(article(page)).not.toContainText('seed.ts')
  // somebody else changes them while the dialog is open: it says so, and what was chosen stays
  await page.locator('[data-wiki-settings]').click()
  await dialog(page).locator('[data-audience]').fill('Auditors')
  const { settings, version } = await readWiki(page.request, org, shop.id)
  await platformClient(page.request).call('wiki.settings.put', { params: { orgId: org.id, repositoryId: shop.id }, body: { ...settings!, expectedVersion: version, isOn: false } })
  await save(page).click()
  await expect(dialog(page)).toContainText(words('refused.changed'))
  await expect(dialog(page).locator('[data-audience]')).toHaveValue('Auditors')
  await expect(dialog(page).locator('[data-switch="on"]')).not.toBeChecked()
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(keeps(page)).toHaveAttribute('data-wiki-keeps', 'off')
  await inBothThemes(page)

  // a file in the repository wins, and says so
  await fakeGithub.pushCommit(shop.fullName, { '.nexgile/wiki.yaml': 'audience: From the file\npagse: [overview]\n' }, 'Settings of the wiki')
  await writeWiki(page.request, org, shop.id)
  await page.reload()
  await expect(keeps(page)).toContainText('From the file')
  await expect(page.locator('[data-file-mistakes]')).toContainText('pagse')
  await page.locator('[data-wiki-settings]').click()
  await expect(dialog(page).locator('[data-audience]')).toBeDisabled()
  await expect(dialog(page)).toContainText(words('settings.byFile', { file: '.nexgile/wiki.yaml' }))
  await inBothThemes(page)
  await page.keyboard.press('Escape')

  // into the repository: asked first, and only one pull request
  await page.locator('[data-into-repository]').click()
  await inBothThemes(page)
  await dialog(page).getByRole('button', { name: words('pullRequest.make') }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 60_000 })
  await expect(page.locator('[data-pull-request="open"]')).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'pull-request')
  const open1 = (await fakeGithub.pullRequests(shop.fullName)).filter(({ state }) => state === 'open')
  expect(open1).toHaveLength(1)
  expect((await fakeGithub.pullRequestFiles(shop.fullName, open1[0]!.number)).map(({ filename }) => filename)).toContain('docs/wiki/README.md')

  // everything anew, and gone
  await page.locator('[data-write-again]').click()
  await inBothThemes(page)
  await dialog(page).getByRole('button', { name: words('write.again') }).click()
  await expect(dialog(page)).toHaveCount(0)
  await written(page.request, org, shop.id)
  await page.reload()
  await page.locator('[data-wiki-settings]').click()
  await dialog(page).locator('[data-delete-wiki]').click()
  await inBothThemes(page)
  await dialog(page).getByRole('button', { name: words('delete.button') }).click()
  await expect(page.locator('[data-no-pages]')).toBeVisible()

  await page.goto(pathOf(org))
  await page.locator('[data-wikis-settings]').click()
  await inBothThemes(page)
  await dialog(page).locator('[data-money]').fill('0')
  await save(page).click()
  await expect(dialog(page)).toContainText(words('settings.moneyWrong', { min: '0.50', max: '10,000' }))
  await dialog(page).locator('[data-money]').fill('55')
  await save(page).click()
  await expect(said(page)).toHaveText(words('settings.saved'))
  await page.locator('[data-wikis-settings]').click()
  await expect(dialog(page).locator('[data-money]')).toHaveValue('55')
})

test('a Viewer reads and changes nothing, and what is not there says so', async ({ page, org, fakeGithub, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (404|503)/)
  await page.setViewportSize(WIDE)
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  const { pages: [first, second] } = await writeWiki(page.request, org, shop.id)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await open(page, org, shop.id)
  await expect(title(page, first!.title)).toBeVisible()
  for (const name of ['change', 'wiki-settings', 'into-repository', 'write-again', 'write', 'stop']) await expect(page.locator(`[data-${name}]`)).toHaveCount(0)
  await inBothThemes(page)
  await page.goto(pathOf(org))
  await expect(page.locator(`[data-wiki="${shop.id}"]`)).toBeVisible()
  await expect(page.locator('[data-wikis-settings]')).toHaveCount(0)

  // a page, a wiki and an address that are not there
  await open(page, org, `${shop.id}/no-such-page`)
  await expect(page.locator('[data-page-gone]')).toBeVisible()
  await inBothThemes(page)
  await page.locator('[data-page-gone]').getByRole('link').click()
  await expect(title(page, first!.title)).toBeVisible()
  await page.goto(pathOf(org, `/${randomUUID()}`))
  await expect(page.locator('[data-wiki-gone]')).toBeVisible()
  await inBothThemes(page)
  await page.goto(pathOf(org, '/shop-demo'))
  await expect(page.getByText(words('gone.about'))).toBeVisible()

  // an answer that does not come: the page says so, and reads again
  await open(page, org, shop.id)
  await page.route('**/wiki/pages/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'away', requestId: 'made-up' } }) }))
  await inTree(page, second!.title).click()
  await expect(page.locator('[data-not-read]')).toBeVisible()
  await inBothThemes(page)
  await page.unroute('**/wiki/pages/**')
  await page.locator('[data-try-again]').click()
  await expect(title(page, second!.title)).toBeVisible()
})

test('on a phone the pages are folded above the text, and nothing is wider than the screen', async ({ page, org, fakeGithub }) => {
  test.slow()
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  const { pages } = await writeWiki(page.request, org, shop.id)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await open(page, org, shop.id)
    await expectNoSidewaysScroll(page, `the wiki at ${width} px`)
    await inBothThemes(page)
    await shot(page, `phone-${width}`)
    await page.locator('[data-show-pages]').click()
    await inTree(page, pages[1]!.title).click()
    await expect(title(page, pages[1]!.title)).toBeFocused()
    await expect(tree(page)).toBeHidden()
    await page.locator('[data-change]').click()
    await expectNoSidewaysScroll(page, `a page that is changed at ${width} px`)
    await page.locator('[data-cancel]').click()
    await page.goto(pathOf(org))
    await expect(page.locator(`[data-wiki="${shop.id}"]`)).toBeVisible()
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
  }
  // the keyboard alone
  await page.setViewportSize(WIDE)
  await open(page, org, shop.id)
  await page.locator('[data-search-wiki]').focus()
  await page.keyboard.type('checkout')
  await expect(page.locator('[data-hit]').first()).toBeVisible()
  await page.locator('[data-hit]').first().focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-part] h2:focus')).toHaveCount(1)
})

test('many repositories are read in parts and found by their name', async ({ page, org }) => {
  test.slow()
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  try {
    await page.setViewportSize(WIDE)
    await connectRepositories(page.request, org, Array.from({ length: 130 }, (_, n) => `service-${String(n).padStart(3, '0')}`))
    const begun = Date.now()
    await page.goto(pathOf(org))
    await expect(page.locator('[data-wikis="50"]')).toBeVisible()
    expect(Date.now() - begun).toBeLessThan(5000)
    await page.locator('[data-more]').click()
    await expect(page.locator('[data-wikis="100"]')).toBeVisible()
    await page.locator('[data-more]').click()
    await expect(page.locator('[data-wikis="130"]')).toBeVisible()
    await expect(page.locator('[data-more]')).toHaveCount(0)
    await page.locator('[data-find-wiki]').fill('service-07')
    await expect(page.locator('[data-wikis="10"]')).toBeVisible()
    await page.locator('[data-find-wiki]').fill('no such name')
    await expect(page.locator('[data-nothing-found]')).toBeVisible()
  } finally {
    await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
  }
})

test('with the switch off there is no page and no link, also when it is turned off while the page is open', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 403/)
  await page.setViewportSize(WIDE)
  await shareWikiModel(org)
  const shop = await connectShop(page.request, org, fakeGithub)
  const { pages: [first, second] } = await writeWiki(page.request, org, shop.id)
  await open(page, org, shop.id)
  await setWikis(page.request, org, false)
  await inTree(page, second!.title).click()
  await expect(page.locator('[data-wiki-area]')).toHaveCount(0, { timeout: 70_000 })
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-open-wikis]')).toHaveCount(0)
  await page.goto(pathOf(org, `/${shop.id}`))
  await expect(page.locator('[data-wiki-area]')).toHaveCount(0)
  // what was written is there again with the switch
  await setWikis(page.request, org, true)
  await open(page, org, shop.id)
  await expect(title(page, first!.title)).toBeVisible()
})
