/** How each place in a document system says what is new there, what came in, and what an administrator can do when no notices arrive (KNW-7, #2161), on the tab "Sources". */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { DOCUMENT_AREA, documentBase, madeDrive, madeLibrary, only } from './support/documents.ts'
import { fits } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const news = (page: Page): Locator => main(page).locator('[data-news]')
const cardOf = (page: Page, system: string): Locator => news(page).filter({ has: page.getByRole('heading', { name: new RegExp(`^${system} · `) }) })
const state = (card: Locator): Locator => card.locator('[data-state]')
const cameIn = (card: Locator): Locator => card.locator('[data-came-in]')
const said = (page: Page, text: string): Locator => page.getByRole('status').filter({ hasText: text })
const pathOf = (bench: Bench, base: string, rest = 'sources'): string => `${bench.address}/areas/${DOCUMENT_AREA}/knowledge-bases/${base}/${rest}`
const as = (bench: Bench, context: BrowserContext, name: string, roles: string[], email: string) => bench.signInAs(context, name, { [DOCUMENT_AREA]: roles }, { email })
const asAdministrator = (bench: Bench, context: BrowserContext, email = 'admin@acme.test') => as(bench, context, 'Adam Admin', ['administrator', 'support'], email)
const newMail = (who: string): string => `${who}-${crypto.randomUUID().slice(0, 8)}@acme.test`
/** A reading is begun half a minute after the first notice, so that many of them make one. */
const SOON = { timeout: 90_000, intervals: [500] }
/** Nobody can reach the Runtime from there, while `act` runs. Every test of this file has the systems for itself. */
async function whileClosed(bench: Bench, system: 'google' | 'sharepoint', act: () => Promise<void>): Promise<void> {
  await bench.tell('documents', { command: 'notices', system, closed: true })
  try {
    await act()
  } finally {
    await bench.tell('documents', { command: 'notices', system, closed: false })
  }
}
/** Google takes the question at once, and then its first word never comes. Two minutes later the page says so. */
const hasNoWord = (page: Page, bench: Bench): Promise<void> =>
  expect(async () => {
    await bench.tell('noticesWaited', { area: DOCUMENT_AREA })
    await expect(state(cardOf(page, 'Google Drive'))).toHaveText('No notices', { timeout: 3_000 })
  }).toPass(SOON)
const inBothThemes = async (page: Page): Promise<void> => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

test('three places say how each of them tells what is new: SharePoint sends notices, Google cannot reach us, and Confluence is asked every 5 minutes', async ({ page, context, browser, bench }) => {
  test.setTimeout(240_000)
  const [adam, mia] = [newMail('adam'), newMail('mia')]
  await asAdministrator(bench, context, adam)
  const base = await documentBase(bench, context, { searchers: ['support'] })
  const library = await madeLibrary(bench, { 'Rules/Returns 2027.md': '# Returns 2027\n\nA return is paid back up to 100 euros.\n', 'Contracts/Rent.md': '# Rent\n\nThe office is rented until 2031.\n' }, { readers: [adam, mia] })
  const drive = await madeDrive(bench, { 'Price list.md': '# Price list\n\nThe Aero 13 costs 1,490 euros.\n' })
  const { id } = await base.add('company-sharepoint', ['IT Service', library.name])
  await whileClosed(bench, 'google', async () => {
    await base.add('company-drive', [drive])
    await base.add('company-wiki', ['IT help'])
    await page.goto(pathOf(bench, base.id))

    // the one whose notices arrive
    const sharePoint = cardOf(page, 'SharePoint')
    await expect(main(page).getByRole('heading', { name: 'What is new there' })).toBeVisible()
    await expect(state(sharePoint)).toHaveText('Notices arrive', SOON)
    await expect(sharePoint).toContainText(/Last notice\s*none yet/)
    await expect(sharePoint).toContainText(/Ends\s*renewed by itself on \d/)
    await expect(sharePoint).toContainText(/Look without a notice\s*every hour/i)
    await expect(sharePoint).toContainText(/Rights\s*taken over, no change yet/)
    await expect(sharePoint).toContainText('Nothing yet. What is changed there stands here as soon as it can be found.')
    await expect(sharePoint.getByRole('button')).toHaveCount(0)

    // the one that cannot reach us
    const google = cardOf(page, 'Google Drive')
    await hasNoWord(page, bench)
    await expect(google).toContainText('Google cannot reach this Runtime from the internet. So we ask for changes every 5 minutes.')
    await expect(google).toContainText(/Open one address\s*http:\/\/127\.0\.0\.1:\d+\/agents\/api\/v1\/notices\/drive/)
    await expect(google).toContainText(/Only from\s*Google, with a proof in each notice/)
    await expect(google.getByRole('link', { name: 'Read the guide' })).toHaveAttribute('href', /document-systems\.md#within-minutes$/)

    // the one that sends none
    const confluence = cardOf(page, 'Confluence')
    await expect(state(confluence)).toHaveText('Every 5 minutes')
    await expect(confluence).toContainText('Its interface has a list of changes.')
    await expect(confluence.getByRole('button')).toHaveCount(0)

    // a document is changed there, and somebody loses the right to a folder
    await library.change('Rules/Returns 2027.md', { content: '# Returns 2027\n\nA return is paid back up to 130 euros.\n' })
    await expect(cameIn(sharePoint).filter({ hasText: '“Returns 2027” was changed' })).toHaveCount(1, SOON)
    await expect(sharePoint).toContainText(/Last notice\s*(\d+ (seconds?|minutes?) ago|now)/)
    await expect(cameIn(sharePoint).first()).toContainText(/\d{2}:\d{2}/)
    await expect(cameIn(sharePoint).first()).toContainText(/\d+\ss$/)
    await library.change('Contracts', { grants: only(adam) })
    await expect(cameIn(sharePoint).filter({ hasText: 'Other people may read 1 document now' })).toHaveCount(1, SOON)
    // what is different is found from here, also when the next reading has found nothing; other rights make no version
    const different = cameIn(sharePoint).getByRole('link')
    await expect(different).toHaveText('What is different in version 4') // each of the three places has brought one before
    await expect(different).toHaveAttribute('href', /\/versions\?from=3&to=4$/)
    await expect(sharePoint).toContainText(/Rights\s*taken over, last change \d{2}:\d{2}/)

    // what the page looks like beside the picture of the issue
    await page.setViewportSize({ width: 1440, height: 1100 })
    await inBothThemes(page)
    // in WebKit, Playwright puts a style on the page for each picture, and the page refuses it
    if (test.info().project.name !== 'webkit') await test.info().attach('three places', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    const [first, second, third] = await Promise.all([sharePoint, google, confluence].map(async (card) => (await card.boundingBox())!))
    expect(second!.x).toBeGreaterThan(first!.x + first!.width)
    expect(third!.x).toBe(second!.x)
    expect(third!.y).toBeGreaterThan(second!.y)
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await fits(page)
      await expectAccessible(page)
    }
  })

  // whoever lost it finds nothing of the folder, a minute after, without anybody who read the source again
  const other = await browser.newContext()
  await as(bench, other, 'Mia Member', ['support'], mia)
  const hers = await other.newPage()
  await hers.goto(pathOf(bench, base.id, 'test'))
  const ask = async (question: string): Promise<void> => {
    await main(hers).getByLabel('Question').fill(question)
    await main(hers).getByRole('button', { name: 'Search' }).click()
  }
  await ask('How much is paid back for a return?')
  await expect(main(hers)).toContainText('130 euros')
  await ask('Until when is the office rented?')
  await expect(main(hers)).not.toContainText('2031')
  // she may not change the base, so she hears nothing of its sources, neither on the page nor from its route
  await hers.goto(pathOf(bench, base.id))
  await expect(main(hers)).toContainText('The sources are for whoever brings documents into this knowledge base')
  await expect(news(hers)).toHaveCount(0)
  const api = `${bench.address}/api/v1/areas/${DOCUMENT_AREA}/knowledge-bases/${base.id}/sources/${id}`
  expect((await other.request.get(`${api}/news`)).status()).toBe(403)
  expect((await other.request.post(`${api}/notices`, { headers: { origin: new URL(bench.address).origin } })).status()).toBe(403)
  await other.close()
})

test('"Try again" asks once more with the keyboard alone, and the page says what happens then', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await asAdministrator(bench, context)
  const base = await documentBase(bench, context)
  const drive = await madeDrive(bench, { 'Price list.md': '# Price list\n\nThe Aero 13 costs 1,490 euros.\n' })
  const google = cardOf(page, 'Google Drive')
  const again = google.getByRole('button', { name: `Try again: ${drive}` })
  await whileClosed(bench, 'google', async () => {
    await base.add('company-drive', [drive])
    await page.goto(pathOf(bench, base.id))
    await expect(state(google)).toHaveText('Asked for notices')
    await expect(google).toContainText('Google Drive is asked to tell this Runtime when something is changed there. Until notices arrive, we ask for changes every 5 minutes.')
    await expect(again).toHaveAttribute('aria-disabled', 'true')
    await hasNoWord(page, bench)
    // it is still closed: the page says the same again. The keyboard is above the button, which goes as soon as notices arrive
    const heading = google.getByRole('heading', { level: 4 })
    await again.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(said(page, 'Google Drive is asked for notices again.')).toHaveCount(1)
    await expect(heading).toBeFocused()
    await expect(state(google)).toHaveText('Asked for notices')
    await hasNoWord(page, bench)
    await expect(google).toContainText('Google cannot reach this Runtime from the internet.')
    await expect(heading).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(again).toBeFocused()
  })
  await page.keyboard.press('Enter')
  await expect(state(google)).toHaveText('Notices arrive', SOON)
  await expect(again).toHaveCount(0)
  await expect(google.getByRole('heading', { level: 4 })).toBeFocused()

  // the same on the page of the source, in another tab, and after the page is loaded anew
  const tab = await context.newPage()
  await tab.goto(page.url())
  await expect(state(cardOf(tab, 'Google Drive'))).toHaveText('Notices arrive')
  await main(tab).getByRole('link', { name: /^Settings/ }).click()
  await expect(state(news(tab))).toHaveText('Notices arrive')
  await expect(news(tab).getByRole('heading', { name: 'What is new there' })).toBeVisible()
  await tab.reload()
  await expect(state(news(tab))).toHaveText('Notices arrive')
  await inBothThemes(tab)
})

test('while the Runtime does not answer, "Try again" says so and can be pressed once more', async ({ page, context, bench }) => {
  await asAdministrator(bench, context)
  const base = await documentBase(bench, context)
  const drive = await madeDrive(bench, { 'Price list.md': '# Price list\n\nThe Aero 13 costs 1,490 euros.\n' })
  await whileClosed(bench, 'google', async () => {
    await base.add('company-drive', [drive])
    await page.goto(pathOf(bench, base.id))
    const google = cardOf(page, 'Google Drive')
    await hasNoWord(page, bench)
    const again = google.getByRole('button', { name: `Try again: ${drive}` })
    let asked = 0
    await page.route('**/sources/*/notices', async (route) => (++asked === 1 ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"unexpected","message":"Something went wrong."}}' }) : route.continue()))
    await again.click()
    await expect(google.getByRole('alert')).toHaveCount(1)
    await expect(state(google)).toHaveText('No notices')
    await expectAccessible(page)
    await again.click()
    await expect(said(page, 'Google Drive is asked for notices again.')).toHaveCount(1)
    await expect(google.getByRole('alert')).toHaveCount(0)
    expect(asked).toBe(2)
    // what came in cannot be asked for: one sentence, and the rest of the page stays
    await page.route('**/sources/*/news**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"unexpected","message":"Something went wrong."}}' }))
    await main(page).getByRole('link', { name: /^Settings/ }).click()
    await expect(state(news(page))).toBeVisible()
    await expect(news(page).getByRole('button', { name: 'Try again', exact: true })).toBeVisible()
    await expect(main(page).locator('[data-page]')).toHaveCount(1)
    await page.unroute('**/sources/*/news**')
    await news(page).getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(news(page)).toContainText('Nothing yet.')
  })
})

test('somebody turns it off when a place is added and on again in its settings, and the page says what that means', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await asAdministrator(bench, context)
  const base = await documentBase(bench, context)
  const library = await madeLibrary(bench, { 'Rules.md': '# Rules\n\nA return is paid back up to 100 euros.\n' })
  await page.goto(pathOf(bench, base.id, 'sources/new'))
  const atOnce = main(page).getByRole('checkbox', { name: 'Take over changes within minutes' }).filter({ visible: true })
  // a website sends no notices, so nobody is asked about them
  await expect(atOnce).toHaveCount(0)
  await main(page).getByRole('radio', { name: /^Confluence/ }).check()
  await expect(atOnce).toBeChecked()
  await expect(atOnce).toHaveAccessibleDescription(/^Confluence is asked every 5 minutes what is new\..*tried with a made-up service, and not with a real account\.$/)
  await main(page).getByRole('radio', { name: /^SharePoint/ }).check()
  await expect(atOnce).toHaveAccessibleDescription(/^SharePoint tells this Runtime when something is changed there, or is asked every 5 minutes what is new\./)
  const tree = main(page).getByRole('tree')
  await tree.getByRole('treeitem', { name: 'IT Service' }).last().locator('[data-door]').click()
  await tree.getByRole('treeitem', { name: library.name }).click()
  await atOnce.focus()
  await page.keyboard.press('Space')
  await expect(atOnce).not.toBeChecked()
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Add and read it' }).click()
  const card = cardOf(page, 'SharePoint')
  await expect(state(card)).toHaveText('Only when it is read')
  await expect(card).toContainText('Nobody asks between two readings. The settings of this source say so.')
  await expect(cameIn(card)).toHaveCount(0)
  const [{ id, atOnce: kept }] = (await base.get('/sources')).sources
  expect(kept).toBe(false)
  await base.isRead(id)

  await main(page).getByRole('link', { name: /^Settings/ }).click()
  await expect(state(news(page))).toHaveText('Only when it is read')
  await expect(atOnce).not.toBeChecked()
  await atOnce.check()
  await main(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(said(page, 'saved')).toHaveCount(1)
  await expect(state(news(page))).toHaveText('Notices arrive', SOON)
  // whoever reads it only by hand hears of nothing in between
  await main(page).getByLabel('Read again').filter({ visible: true }).selectOption({ label: 'Only when somebody asks' })
  await expect(atOnce).toHaveAccessibleDescription('This works only for a source that is read by itself.')
  await main(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(news(page)).toContainText('This source is read only when somebody asks for it, so nobody asks what is new.', SOON)
  await expect(state(news(page))).toHaveText('Only when it is read')
})

test('long and strange names stay whole, also on a phone, in German and in the dark', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await asAdministrator(bench, context)
  const base = await documentBase(bench, context)
  const strange = `Rückgabe 2027 🧾 قواعد ${'Donaudampfschifffahrtsgesellschaft '.repeat(4)}`.trim()
  const title = `<b>${strange}</b>`
  const library = await madeLibrary(bench, { [`${strange}.md`]: '# Rules\n\nA return is paid back up to 100 euros.\n' })
  await base.add('company-sharepoint', ['IT Service', library.name], { title })
  await page.goto(pathOf(bench, base.id))
  const card = news(page)
  await expect(state(card)).toHaveText('Notices arrive', SOON)
  await library.change(`${strange}.md`, { content: '# Rules\n\nA return is paid back up to 130 euros.\n' })
  await expect(cameIn(card)).toHaveCount(1, SOON)
  await expect(cameIn(card)).toContainText(strange)
  await expect(card.getByRole('heading', { level: 4 })).toContainText(title)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(state(card)).toHaveText('Meldungen kommen an')
  await expect(card).toContainText('Was hereinkam')
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await inBothThemes(page)
  }
})

test('with 1,000 changes that came in, the page of the source is there within a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await asAdministrator(bench, context)
  const base = await documentBase(bench, context)
  const library = await madeLibrary(bench, { 'Rules.md': '# Rules\n\nA return is paid back up to 100 euros.\n' })
  const { id } = await base.add('company-sharepoint', ['IT Service', library.name])
  await page.goto(pathOf(bench, base.id))
  await expect(state(news(page))).toHaveText('Notices arrive', SOON)
  await library.change('Rules.md', { content: '# Rules\n\nA return is paid back up to 130 euros.\n' })
  await expect(cameIn(news(page))).toHaveCount(1, SOON)
  await base.isRead(id)
  expect(await bench.tell('longNews', { area: DOCUMENT_AREA, source: id, count: 1_000 })).toEqual({ readings: 1_000 })
  const times: Record<string, number[]> = { 'the cards': [], 'the page of the source': [] }
  for (let i = 0; i < 20; i++) {
    let begin = performance.now()
    await page.goto(pathOf(bench, base.id))
    await expect(cameIn(news(page))).toHaveCount(3)
    times['the cards']!.push(performance.now() - begin)
    begin = performance.now()
    await main(page).getByRole('link', { name: /^Settings/ }).click()
    await expect(cameIn(news(page))).toHaveCount(20)
    times['the page of the source']!.push(performance.now() - begin)
  }
  for (const [what, took] of Object.entries(times)) {
    took.sort((a, b) => a - b)
    console.log(`${what} with 1,000 changes: p50 ${Math.round(took[9]!)} ms, p95 ${Math.round(took[18]!)} ms`)
    expect(took[18]).toBeLessThan(1_000)
  }
})
