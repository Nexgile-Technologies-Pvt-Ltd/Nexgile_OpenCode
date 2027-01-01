/** Who reads the pages of an area that are pictures (BLD-4), what that sends away and costs, one made-up page as a trial, and the measurement of how well it goes. */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const AZURE = 'Azure Document Intelligence'
const OWN = 'The own reader on this machine'
const REASON = 'The scans of the suppliers have notes by hand.'
const ALL_RIGHT = { pieces: 'drawn' }

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam', path = 'page-reading' } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  await listen(context)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
const main = (page: Page): Locator => page.getByRole('main')
const who = (page: Page): Locator => main(page).getByRole('region', { name: 'How much, and by whom' })
const well = (page: Page): Locator => main(page).getByRole('region', { name: 'How well it reads' })
const readers = (page: Page): Locator => main(page).getByRole('region', { name: 'Who could read them' })
const reader = (page: Page, name: string): Locator => readers(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })
const dialog = (page: Page): Locator => page.getByRole('dialog')
const hears = (page: Page, text: string | RegExp) => expect.poll(async () => (await heardOn(page)).map((one) => one.text).join('\n')).toMatch(typeof text === 'string' ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : text)
const says = (bench: Bench, area: string, there: object | null) => bench.tell('pageReader', { area, says: there })
const leave = (page: Page): Locator => dialog(page).locator('[data-leaves]')
const send = (page: Page, name: string | RegExp) => dialog(page).getByRole('button', { name }).click()

/** Past the page, as a program would: the made-up service is connected, and its key lies in the area. */
async function connected(bench: Bench, context: BrowserContext, area: string, more: object = {}): Promise<void> {
  const { address, key } = await bench.tell('pageService', {})
  const [from, headers] = [`${bench.address}/api/v1/areas/${area}`, { origin: new URL(bench.address).origin }]
  await context.request.post(`${from}/secrets`, { headers, data: { name: 'scan-key', value: key, reason: REASON } })
  const { settings } = await (await context.request.get(`${from}/settings`)).json()
  const now = settings.find((one: { name: string }) => one.name === 'pageServices.azure-document-intelligence')
  const value = { address, signIn: 'key', key: { named: 'scan-key' }, extras: [], priceOf1000: '10.00', pagesLeaveTheNetwork: true, ...more }
  const put = await context.request.put(`${from}/settings/pageServices.azure-document-intelligence`, { headers, data: { value, replaces: now?.change?.number ?? null, reason: REASON } })
  expect(put.status(), await put.text()).toBe(200)
}

test('an administrator sees who reads the pages, tries the reader with one made-up page, and measures it; whoever comes back sees how well it reads', async ({ context, bench }) => {
  await says(bench, 'copier', { pieces: 'drawn' })
  const page = await open(bench, context, 'copier', { path: 'files' })
  await main(page).getByRole('link', { name: 'How pages of scans and photos are read' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'How pages are read' })).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Files', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(who(page)).toContainText('Text. Only the words of a page are read, as before.')
  await expect(who(page)).toContainText('Everything is looked for on 100 pages of a file.')
  // it costs nothing here, so the page speaks of no money
  await expect(who(page)).not.toContainText('USD')
  await expect(reader(page, OWN)).toContainText('Reads now')
  await expect(reader(page, OWN)).toContainText('The pages stay on this machine. They cost nothing.')
  await expect(reader(page, AZURE)).toContainText('A service of Microsoft for scans, with an account of your company.')
  await expect(well(page)).toContainText('Nobody has measured it for this reader yet.')
  await expectAccessible(page)

  await settled(page)
  await reader(page, OWN).getByRole('button', { name: `Try it with a made-up page: ${OWN}` }).click()
  await expect(reader(page, OWN)).toContainText(/Found on the made-up page: Handwriting \d+ of \d+, .*Tables.*\. It took [\d.]+ seconds and cost USD\s0\.00\./)
  await hears(page, 'Found on the made-up page: ')
  await says(bench, 'copier', { why: 'later' })
  await reader(page, OWN).getByRole('button', { name: /^Try it/ }).click()
  await expect(reader(page, OWN).getByRole('alert').first()).toContainText('The reader does not answer now')

  // a measurement of twenty pages: how far it is, and what came of it
  await says(bench, 'copier', null)
  await well(page).getByRole('button', { name: 'Measure it' }).click()
  await expect(dialog(page)).toContainText('No page of yours is among them.')
  await expect(dialog(page)).toContainText('It costs nothing, and no page leaves your network.')
  await dialog(page).getByRole('radio', { name: '20', exact: true }).check()
  await expectAccessible(page)
  await settled(page)
  await send(page, 'Begin')
  await expect(well(page)).toContainText('0 of 20 pages are read')
  await expect(well(page).getByRole('progressbar', { name: 'How well it reads' })).toHaveAttribute('aria-valuetext', '0 of 20 pages are read')
  await expect(well(page).getByRole('button', { name: /^Measure it/ })).toHaveCount(0)
  await hears(page, 'The measurement has begun. It goes on when you leave this page.')
  await says(bench, 'copier', { pieces: 'drawn' })
  await expect(well(page)).toContainText('20 made-up pages with right answers', { timeout: 30_000 })
  const row = (name: string) => well(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${name}`) }) })
  await expect(row('Handwriting')).toContainText('100%')
  await expect(row('Tables')).toContainText(/\d+ of \d+ fields/)
  await expect(row('Made-up words on empty and dirty pages')).toContainText('0')
  await expect(well(page).getByRole('button', { name: 'Measure it again' })).toBeVisible()
  await expectAccessible(page)
})

test('a reader that is chosen and can not read does not say that it reads now', async ({ context, bench }) => {
  await context.route('**/api/v1/areas/copier/page-reading', async (route) => {
    const answer = await route.fetch()
    const now = await answer.json()
    await route.fulfill({ response: answer, json: { ...now, choices: now.choices.map((one: { by: string }) => (one.by === now.setting.by ? { ...one, why: 'no_folder' } : one)) } })
  })
  const page = await open(bench, context, 'copier')
  await expect(reader(page, OWN)).toContainText('the models for it are not installed on this machine')
  await expect(readers(page)).not.toContainText('Reads now')
  await expect(reader(page, OWN).getByRole('button')).toHaveCount(0)
})

test('another administrator sees a measurement go on and ends it, and only one goes on at a time', async ({ context, browser, bench }) => {
  await says(bench, 'plotter', null)
  const page = await open(bench, context, 'plotter')
  const other = await browser.newContext()
  const theirs = await open(bench, other, 'plotter', { name: 'Max' })
  await well(page).getByRole('button', { name: 'Measure it' }).click()
  await well(theirs).getByRole('button', { name: 'Measure it' }).click()
  await settled(page)
  await send(page, 'Begin')
  await expect(well(page)).toContainText('0 of 200 pages are read')
  await settled(theirs)
  await send(theirs, 'Begin')
  await expect(dialog(theirs)).toContainText('Somebody else has begun a measurement in this area just now.')
  await leave(theirs).click()
  await expect(well(theirs)).toContainText('0 of 200 pages are read')
  await settled(theirs)
  await well(theirs).getByRole('button', { name: 'Stop measuring' }).click()
  await expect(well(theirs)).toContainText('Nobody has measured it for this reader yet.')
  await hears(theirs, 'The measurement is stopped.')
  await well(theirs).getByText('1 other measurement').click()
  await expect(well(theirs)).toContainText(/, begun by Adam/)
  await expect(well(theirs)).toContainText('0 of 200 pages were read.')
  await expectAccessible(theirs)
  // the page of the one who began it finds out by itself
  await expect(well(page)).toContainText('1 other measurement', { timeout: 15_000 })
  await other.close()
})

test('a service of another company is tried before it is connected, connected with a yes, chosen by two people, and taken away', async ({ context, browser, bench }) => {
  // what the service does not know, such as a stamp, the own reader looks for
  await says(bench, 'teleprinter', { pieces: 'drawn' })
  const { address } = await bench.tell('pageService', { says: { lines: [[{ text: '3', at: [0.1, 0.3, 0.02, 0.02], sure: 0.95, isHand: true }, { text: 'boxes', at: [0.13, 0.3, 0.05, 0.02], sure: 0.95, isHand: true }]] } })
  const page = await open(bench, context, 'teleprinter')
  const { key } = await bench.tell('pageService', {})
  await context.request.post(`${bench.address}/api/v1/areas/teleprinter/secrets`, { headers: { origin: new URL(bench.address).origin }, data: { name: 'scan-key', title: 'Key for scans', value: key, reason: REASON } })
  await reader(page, AZURE).getByRole('button', { name: `Connect: ${AZURE}` }).click()
  // nothing filled in: each field says what is missing, and nothing is sent
  await settled(page)
  await send(page, 'Connect it')
  await expect(dialog(page)).toContainText('Write the address of the service.')
  await expect(dialog(page)).toContainText('Choose where the key is.')
  await expect(dialog(page)).toContainText('Write an amount, such as 5.')
  await expect(dialog(page)).toContainText('Without this yes the service cannot be connected.')
  await expect(dialog(page).getByLabel('Address', { exact: true })).toBeFocused()
  await expectAccessible(page)

  await dialog(page).getByLabel('Address', { exact: true }).fill(address)
  await dialog(page).getByLabel('Key', { exact: true }).selectOption({ label: 'Secret of the area: Key for scans' })
  await dialog(page).getByLabel('Price of 1,000 pages').fill('10')
  await dialog(page).getByRole('button', { name: /^Try it with a made-up page/ }).click()
  await expect(dialog(page)).toContainText(/Found on the made-up page: Handwriting \d of \d.* cost USD\s0\.01\./)
  await dialog(page).getByRole('checkbox', { name: /^Pages with all that is on them may leave our network/ }).check()
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await send(page, 'Connect it')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The service is connected. It reads nothing until somebody chooses it as the reader.')
  await expect(reader(page, AZURE)).toContainText(`The pages go to ${new URL(address).host}. A page costs USD 0.01 at most.`)
  await expect(reader(page, AZURE)).toContainText('Its key is the secret “scan-key” of the area')
  expect(await main(page).innerText()).not.toContain(key)

  // as the reader of the area: the pages go somewhere else, so a second administrator agrees
  await who(page).getByRole('button', { name: 'Change' }).click()
  await dialog(page).getByRole('radio', { name: 'By itself' }).check()
  await expect(dialog(page).getByLabel('At most a day')).toHaveCount(0)
  await dialog(page).getByLabel('Who reads the pages').selectOption({ label: AZURE })
  await dialog(page).getByLabel('At most a day').fill('nothing')
  await settled(page)
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await send(page, 'Save')
  await expect(dialog(page).getByLabel('At most a day')).toBeFocused()
  await expectAccessible(page)
  await dialog(page).getByLabel('At most a day').fill('7.50')
  await send(page, 'Save')
  await expect(who(page)).toContainText('Adam has proposed a change that another administrator has to agree to.')
  await expect(reader(page, OWN)).toContainText('Reads now')

  const other = await browser.newContext()
  const theirs = await open(bench, other, 'teleprinter', { name: 'Max' })
  await who(theirs).getByRole('link', { name: 'See the changes' }).click()
  await expect(main(theirs)).toContainText('Handwriting, formulas, charts and stamps in scans: how much is read')
  const { proposals } = await (await other.request.get(`${bench.address}/api/v1/areas/teleprinter/settings/proposals`)).json()
  const agreed = await other.request.post(`${bench.address}/api/v1/areas/teleprinter/settings/proposals/${proposals[0].id}/approve`, { headers: { origin: new URL(bench.address).origin }, data: { digest: proposals[0].digest } })
  expect(agreed.status()).toBe(200)
  await page.reload()
  await expect(reader(page, AZURE)).toContainText('Reads now')
  await expect(who(page)).toContainText('By itself.')
  await expect(who(page)).toContainText('USD 7.50 a day and USD 2.00 for one file.')
  await expect(who(page)).toContainText('Only pages whose words the rules of the area have checked.')
  // whoever reads now is not taken away under it
  await expect(reader(page, AZURE).getByRole('button', { name: /^Take it away/ })).toHaveCount(0)

  // back to this machine, which needs nobody else, and the service goes
  await who(page).getByRole('button', { name: 'Change' }).click()
  await dialog(page).getByLabel('Who reads the pages').selectOption({ label: OWN })
  await settled(page)
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await send(page, 'Save')
  await expect(reader(page, OWN)).toContainText('Reads now')
  await settled(page)
  await reader(page, AZURE).getByRole('button', { name: `Take it away: ${AZURE}` }).click()
  await settled(page)
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await send(page, 'Take it away')
  await expect(reader(page, AZURE).getByRole('button', { name: `Connect: ${AZURE}` })).toBeVisible()
  await expect(reader(page, AZURE)).not.toContainText('The pages go to')
  await other.close()
})

test('a builder and an auditor see it and change nothing, and the page of a file shows how well its reader reads', async ({ context, browser, bench }) => {
  await says(bench, 'facsimile', { pieces: 'drawn', sure: { handwriting: 61 } })
  const admin = await browser.newContext()
  const page = await open(bench, admin, 'facsimile')
  await well(page).getByRole('button', { name: 'Measure it' }).click()
  await dialog(page).getByRole('radio', { name: '20', exact: true }).check()
  await settled(page)
  await send(page, 'Begin')
  await expect(well(page)).toContainText('20 made-up pages with right answers', { timeout: 30_000 })
  await admin.close()

  const seen = await open(bench, context, 'facsimile', { name: 'Aude', roles: ['auditor'] })
  await expect(well(seen)).toContainText('20 made-up pages with right answers')
  await expect(main(seen).getByRole('button', { name: /^(Change|Measure|Try|Connect)/ })).toHaveCount(0)
  await expectAccessible(seen)
  const made = await bench.tell('files', { area: 'facsimile', caseKey: 'letter-321', files: [{ name: 'delivery-note.pdf', isDrawn: true, pages: { real: [2] }, everything: { 2: { pieces: 'drawn' } } }] })
  await seen.setViewportSize({ width: 1440, height: 900 })
  await seen.goto(`${bench.address}/areas/facsimile/file/${made.files[0]}/2`)
  const card = main(seen).getByRole('region', { name: 'How well it reads' })
  await expect(card).toContainText('20 made-up pages with right answers')
  await expect(card.getByRole('row').filter({ hasText: 'Handwriting' })).toContainText('100%')
  await expectAccessible(seen)
  const found = (await main(seen).getByRole('region', { name: 'What was found' }).boundingBox())!
  expect((await card.boundingBox())!.x).toBeGreaterThan(found.x + found.width)
  await card.getByRole('link', { name: 'How pages are read' }).click()
  await expect(seen.getByRole('heading', { level: 1, name: 'How pages are read' })).toBeVisible()
  await main(seen).getByRole('link', { name: 'Files', exact: true }).click()
  await expect(seen.getByRole('heading', { level: 1, name: 'Files' })).toBeVisible()

  // whoever works on the runs sees the numbers beside a file, and not the page of the settings
  const operator = await browser.newContext()
  const nobody = await open(bench, operator, 'facsimile', { name: 'Nina', roles: ['facsimile-lead'] })
  await expect(main(nobody)).not.toContainText('How much, and by whom')
  await operator.close()
})

test('on a phone in German, in the dark and at twice the size: nothing moves sideways, and a thumb hits every button', async ({ browser, bench }) => {
  const admin = await browser.newContext()
  await bench.signInAs(admin, 'Adam', { facsimile: ['administrator'] })
  await connected(bench, admin, 'facsimile')
  await admin.close()
  for (const [width, height, colorScheme] of [[390, 740, 'light'], [320, 740, 'dark'], [640, 450, 'light']] as const) {
    const context = await phone(browser, { viewport: { width, height }, colorScheme, locale: 'de-DE' })
    const page = await open(bench, context, 'facsimile')
    await expect(page.getByRole('heading', { level: 1, name: 'Wie Seiten gelesen werden' })).toBeVisible()
    await expect(main(page).getByRole('region', { name: 'Wer sie lesen könnte' })).toContainText('Eine Seite kostet höchstens')
    await fits(page)
    await expectAccessible(page)
    for (const button of await main(page).getByRole('button').all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThan(THUMB)
    for (const name of [/^Ändern$/, /^Verbindung ändern/, /^Messen/]) {
      await main(page).getByRole('button', { name }).first().tap()
      await expect(dialog(page)).toBeVisible()
      await fits(page)
      await expectAccessible(page)
      await page.waitForTimeout(800)
      await leave(page).tap()
      await expect(dialog(page)).toHaveCount(0)
    }
    await context.close()
  }
})
const phone = (browser: Browser, options: object): Promise<BrowserContext> => browser.newContext({ hasTouch: true, isMobile: true, ...options })

test('with the keyboard alone, and what somebody has written stays when the sign-in ends or no answer comes', async ({ context, bench }) => {
  const page = await open(bench, context, 'facsimile')
  await who(page).getByRole('button', { name: 'Change' }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByLabel('Pages of one file').fill('250')
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await page.keyboard.press('Escape')
  await expect(who(page).getByRole('button', { name: 'Change' })).toBeFocused()
  await page.waitForTimeout(800)
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByLabel('Pages of one file')).toHaveValue('250')
  await dialog(page).getByLabel('Pages of one file').fill('2000')
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await page.waitForTimeout(800)
  await send(page, 'Save')
  await expect(dialog(page)).toContainText('Write a whole number from 1 to 1,000.')
  await dialog(page).getByLabel('Pages of one file').fill('250')
  const signedIn = await signInEnds(page)
  await send(page, 'Save')
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signedIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden()
  // it is saved with the first press after that, or by the page itself
  await expect(async () => {
    if (await dialog(page).isVisible()) await send(page, 'Save')
    await expect(dialog(page)).toHaveCount(0, { timeout: 1_000 })
  }).toPass()
  await expect(who(page)).toContainText('Everything is looked for on 250 pages of a file.')
})
