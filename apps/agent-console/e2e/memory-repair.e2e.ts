/** What the nightly look has found in the memory of an area (REM-3, #2167): the card on the first page, the list by what it is, and what an operator does about each with one press. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const AREA = 'darning'
const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
/** The page takes no press within 0.7 s after a line has gone, because that one was meant for what stood there before. */
const settled = (page: Page) => page.waitForTimeout(750)
const card = (page: Page) => main(page).getByRole('region', { name: 'To repair' })
const what = (page: Page, name: string) => main(page).getByRole('navigation', { name: 'What was found' }).getByRole('link', { name: new RegExp(`^${name}`) })
const lines = (page: Page): Locator => main(page).locator('[data-finding]')
const line = (page: Page, text: string): Locator => lines(page).filter({ hasText: text })
const tab = (page: Page) => page.getByRole('link', { name: /^To repair/ }).and(page.locator('nav a')).first()

async function open(bench: Bench, context: BrowserContext, { path = 'memory/repair', area = AREA, roles = ['operator'], name = 'Olga' }: { path?: string; area?: string; roles?: string[]; name?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
/** What a program knows about a customer of its own, in this order. A program has an owner, so nothing is wrong with where it comes from. */
async function known(bench: Bench, texts: readonly string[], kind = 'agreement'): Promise<string> {
  const customer = unique('C')
  await bench.tell('sentByProgram', { area: AREA, entries: texts.map((text) => ({ owner: { customer }, text, kind })) })
  return customer
}
/** The page of what is known about this customer. */
const pathOf = async (page: Page, bench: Bench, customer: string): Promise<string> => `memory/${(await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/memory?search=${customer}`)).json()).memories[0].id}`
/** Two in the same words, and two that cannot both be true. */
const PAIRS = ['Wants mails.', 'wants mails', 'Pays within 30 days.', 'Pays within 45 days.']

test.beforeEach(({ bench }) => bench.tell('forgotten'))

test('an operator goes from the card to each list, and joins, chooses, deletes and keeps with the keyboard alone', async ({ context, bench }) => {
  await listen(context)
  const customer = await known(bench, PAIRS)
  await bench.tell('leftBehind', { value: unique('C'), texts: ['Asked for the old catalogue.', 'Has two offices.'], days: 40 })
  const email = `${unique('liam')}@acme.test`
  await bench.tell('left', { email })
  await bench.tell('leftBehind', { field: 'employee_email', value: email, texts: ['Works from home on Fridays.'] })
  expect(await bench.tell('lookedAtMemory')).toEqual({ same: 1, against: 1, old: 2, no_source: 3, left: 1 })

  const page = await open(bench, context, { path: 'memory' })
  await expect(tab(page)).toHaveText('To repair 8')
  await expect(card(page).getByRole('listitem')).toHaveText([/Say the same\s*1\s*Join/, /Contradict\s*1\s*Choose one/, /Old, never read\s*2\s*Delete/, /Nobody keeps it up to date\s*3\s*Look/, /Person has left\s*1\s*Look/])
  await expect(card(page)).toContainText(/Looked at every night, last on /)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await card(page).getByRole('link', { name: 'Join' }).focus()
  await page.keyboard.press('Enter')

  // the two stand beside each other, and the person says which one stays
  await expect(page).toHaveURL(/memory\/repair\?what=same$/)
  await expect(what(page, 'Say the same')).toHaveAttribute('aria-current', 'true')
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toContainText(customer)
  await expect(lines(page)).toContainText('Their words say so.')
  const stays = lines(page).getByRole('radiogroup', { name: 'Which one stays?' }).getByRole('radio')
  await expect(stays).toHaveCount(2)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const second = lines(page).getByRole('radio', { name: 'This one stays' }).and(page.locator('input:not(:checked)'))
  const chosen = (await lines(page).locator('div:has(> div input:not(:checked))').last().innerText()).includes('Wants mails.') ? 'Wants mails.' : 'wants mails'
  await second.focus()
  await page.keyboard.press('Space')
  await lines(page).getByRole('button', { name: 'Join' }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'Joined. One entry stays, and the other one is deleted.')
  await expect(lines(page)).toHaveCount(0)
  await expect(main(page)).toContainText('Nothing of this kind has to be repaired.')
  expect(await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true)
  await expect(tab(page)).toHaveText('To repair 7')

  await what(page, 'Contradict').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/what=against$/)
  await settled(page)
  const right = lines(page).locator('div:has(> div button)').filter({ hasText: 'Pays within 45 days.' }).last().getByRole('button', { name: 'This one is right' })
  await right.focus()
  await page.keyboard.press('Enter')
  await hears(page, 'The one that is right stays, and the other one is deleted.')
  await expect(lines(page)).toHaveCount(0)

  // of the old ones one goes and one stays, and the keyboard is on the one that is left
  await what(page, 'Old, never read').click()
  await expect(main(page)).toContainText('No agent has ever read these entries, and nobody has written them for 30 days or longer.')
  await expect(lines(page)).toHaveCount(2)
  await settled(page)
  await line(page, 'Asked for the old catalogue.').getByRole('button', { name: 'Delete', exact: true }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'The entry is deleted.')
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toBeFocused()
  await settled(page)
  await lines(page).getByRole('button', { name: 'Keep it' }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'It stays as it is, and the next nights do not show it again.')
  await expect(lines(page)).toHaveCount(0)

  await what(page, 'Person has left').click()
  await expect(line(page, 'Works from home on Fridays.')).toBeVisible()
  await expect(main(page)).toContainText('These entries are about people who have left: their account is closed, or an administrator has said so under “People and keys”.')
  await expectAccessible(page)
  // the way back is the way there
  await page.goBack()
  await expect(what(page, 'Old, never read')).toHaveAttribute('aria-current', 'true')

  // what was decided holds, also when somebody looks again
  expect(await bench.tell('lookedAtMemory')).toEqual({ same: 0, against: 0, old: 0, no_source: 2, left: 1 })
  await page.goto(`${bench.address}/areas/${AREA}/${await pathOf(page, bench, customer)}`)
  await expect(main(page)).toContainText('Pays within 45 days.')
  await expect(main(page).getByText(chosen, { exact: true })).toBeVisible()
  for (const gone of [chosen === 'Wants mails.' ? 'wants mails' : 'Wants mails.', 'Pays within 30 days.']) await expect(main(page).getByText(gone, { exact: true })).toHaveCount(0)
})

test('somebody does not wait for the night: what is found appears by itself, also what a model has said, and both can stay', async ({ context, bench }) => {
  await listen(context)
  const page = await open(bench, context)
  await expect(main(page)).toContainText('Nothing of this kind has to be repaired.')
  await expect(tab(page)).toHaveText('To repair')
  await expectAccessible(page)
  await known(bench, ['Every invoice goes to the office in Bern.', 'The invoice always goes to the office in Bern.'])
  await settled(page)
  await main(page).getByRole('button', { name: 'Look now' }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'The Runtime begins to look.')
  await expect(lines(page)).toHaveCount(1, { timeout: 15_000 })
  await expect(lines(page)).toContainText('A model says so.')
  await expect(main(page).getByRole('button', { name: 'Look now' })).toBeEnabled()
  await hears(page, 'The Runtime has looked at everything.')
  await expect(tab(page)).toHaveText('To repair 1')

  await lines(page).getByRole('button', { name: 'Keep both' }).click()
  await expect(lines(page)).toHaveCount(0)
  expect((await bench.tell('lookedAtMemory')).same).toBe(0)
})

test('a look that is not over yet, or that waits for its model, shows what it has found by then', async ({ context, bench }) => {
  const page = await open(bench, context)
  await expect(main(page)).toContainText('Nothing of this kind has to be repaired.')
  // the look has not come to its end: the page goes on hearing of the one before
  let before: string | null | undefined
  await page.route(/\/memory-health$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const answer = await route.fetch()
    const said = await answer.json()
    before ??= said.lookedAt
    await route.fulfill({ response: answer, json: { ...said, lookedAt: before } })
  })
  await known(bench, ['Wants mails.', 'wants mails'])
  await settled(page)
  await main(page).getByRole('button', { name: 'Look now' }).click()
  await expect(tab(page)).toHaveText('To repair 1', { timeout: 15_000 })
  await expect(lines(page)).toHaveCount(1)
})

test('many are deleted together with a reason, and what has to stay for a legal case stays and says so', async ({ context, bench }) => {
  await bench.tell('leftBehind', { value: unique('C'), texts: ['Had a fax once.', 'Had a shop in Ulm.'], days: 50 })
  const held = await bench.tell('leftBehind', { value: unique('C'), texts: ['Was at court in May.'], days: 50 })
  const page = await open(bench, context, { path: `memory/${held.id}` })
  await main(page).getByRole('button', { name: 'Keep for a legal case' }).click()
  await page.getByRole('dialog').getByLabel('Why?').fill('The case at court.')
  await settled(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Keep it' }).click()
  await expect(main(page)).toContainText('This has to stay for a legal case.')
  await bench.tell('lookedAtMemory')

  await page.goto(`${bench.address}/areas/${AREA}/memory/repair?what=old`)
  await expect(lines(page)).toHaveCount(3)
  await expect(line(page, 'Was at court in May.').getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  await expect(line(page, 'Was at court in May.').getByRole('button', { name: 'Keep it' })).toBeVisible()
  await main(page).getByRole('button', { name: 'Delete all of them' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete every old entry that no agent has read?' })
  await expect(dialog).toContainText('Every entry of this list goes, also those on its other pages.')
  await expectAccessible(page)
  await settled(page)
  // without a reason nothing goes
  await dialog.getByRole('button', { name: 'Delete them' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Why?').fill('Nobody needs them.')
  await dialog.getByRole('button', { name: 'Delete them' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toContainText('Was at court in May.')
  await expect(main(page).getByRole('button', { name: 'Delete all of them' })).toHaveCount(0)
})

test('two entries that have to stay for a legal case are not joined, and can both stay', async ({ context, bench }) => {
  const customer = await known(bench, ['Wants letters.', 'wants letters'])
  await bench.tell('lookedAtMemory')
  const page = await open(bench, context, { path: 'memory' })
  await page.goto(`${bench.address}/areas/${AREA}/${await pathOf(page, bench, customer)}`)
  await main(page).getByRole('button', { name: 'Keep for a legal case' }).click()
  await page.getByRole('dialog').getByLabel('Why?').fill('The case at court.')
  await settled(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Keep it' }).click()
  await expect(main(page)).toContainText('This has to stay for a legal case.')
  await page.goto(`${bench.address}/areas/${AREA}/memory/repair?what=same`)
  // both stand in the memory that has to stay
  await expect(lines(page).getByText('The other one has to stay for a legal case, so it cannot be deleted for this one.')).toHaveCount(2)
  await expect(lines(page).getByRole('button', { name: 'Join' })).toHaveCount(0)
  await expect(lines(page).getByRole('button', { name: 'Keep both' })).toBeVisible()
  await expectAccessible(page)
})

test('two people at once: the slower one reads that it is answered, and nothing goes twice', async ({ context, bench, browser }) => {
  const customer = await known(bench, PAIRS)
  await bench.tell('lookedAtMemory')
  const page = await open(bench, context, { path: 'memory/repair?what=same' })
  const others = await browser.newContext()
  const other = await open(bench, others, { path: 'memory/repair?what=same', name: 'Otto' })
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(other)).toHaveCount(1)
  await settled(page)
  await lines(other).getByRole('button', { name: 'Join' }).click()
  await expect(lines(other)).toHaveCount(0)
  await lines(page).getByRole('button', { name: 'Keep both' }).click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'Somebody else has answered this in the meantime' })).toBeVisible()
  await expect(lines(page)).toHaveCount(0)
  const { entries } = await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/${await pathOf(page, bench, customer)}`)).json()
  expect(entries).toHaveLength(3)
  await others.close()
})

test('an auditor reads all of it and changes nothing, and of a kind for operators there is not even a number', async ({ context, bench }) => {
  await known(bench, PAIRS)
  await known(bench, ['Has 2 years of warranty.', 'has 2 years of warranty'], 'warranty')
  await bench.tell('lookedAtMemory')
  const page = await open(bench, context, { path: 'memory', roles: ['auditor'], name: 'Eve' })
  await expect(tab(page)).toHaveText('To repair 2')
  await expect(card(page).getByRole('link')).toHaveText(['Look', 'Look'])
  await card(page).getByRole('link').first().click()
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toContainText('Wants mails.')
  await expect(main(page)).not.toContainText('warranty')
  await expect(main(page).getByRole('button', { name: /Join|Keep|Delete|Look now/ })).toHaveCount(0)
  await expect(main(page).getByRole('radio')).toHaveCount(0)
  await expectAccessible(page)
})

test('the model does not answer: the page says when it is asked again, and whoever does not wait presses once', async ({ context, bench }) => {
  await listen(context)
  await bench.tell('lookedAtMemory')
  const until = Date.now() + 16 * 60_000
  await bench.tell('lookRests', { until: new Date(until).toISOString() })
  await known(bench, ['Wants mails.', 'wants mails'])
  const page = await open(bench, context)
  // by the clock of the area, not by that of the browser
  await expect(main(page)).toContainText(`The look rests, because the model does not answer. It is asked again at ${new Date(until).toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })}.`)
  await expectAccessible(page)
  await settled(page)
  await main(page).getByRole('button', { name: 'Look now' }).click()
  await hears(page, 'The Runtime begins to look.')
  await expect(lines(page)).toHaveCount(1, { timeout: 15_000 })
  await hears(page, 'The Runtime has looked at everything.')
  await expect(main(page)).toContainText('Looked at every night, last on')
})

test('where nobody looks, the page says how to have it; and what a model has not said yet is told with the reason', async ({ context, bench }) => {
  const page = await open(bench, context, { area: 'bare-shelf' })
  await expect(main(page)).toContainText('Nobody looks at what is remembered here: the settings of this area have switched it off (memory.health).')
  await expect(main(page).getByRole('button', { name: 'Look now' })).toHaveCount(0)
  await expectAccessible(page)
  await bench.signInAs(context, 'Olga', { [AREA]: ['operator'] })
  for (const [why, says] of [['no_money', 'What a night may cost was used up. The next night goes on with them.'], ['away', 'The model did not answer in the last night. The next one asks it again.'], ['no_model', 'The settings of this area name no model that could say it.'], ['no_price', 'The model was not asked, because the settings do not say what it costs.'], [null, 'The next look asks a model.']] as const) {
    await page.route('**/memory-health', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), undecided: 3, why } }))
    await page.goto(`${bench.address}/areas/${AREA}/memory/repair`)
    await expect(main(page)).toContainText(`3 more pairs of entries look alike, and nobody has said yet whether they say the same. ${says}`)
    await page.unroute('**/memory-health')
  }
  // what the look could not compare yet stands on both pages, so nobody takes "nothing" for the whole truth
  await page.route('**/memory-health', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), notRead: 1240, isLooking: false, lookedAt: new Date(Date.now() - 60_000).toISOString() } }))
  for (const path of ['memory/repair', 'memory']) {
    await page.goto(`${bench.address}/areas/${AREA}/${path}`)
    await expect(main(page)).toContainText('1,240 entries were not compared yet, because the model that compares meanings has not read them so far. The next look goes on with them.')
    await expectAccessible(page)
  }
})

test('long texts, other scripts and code are shown as they are, in German, on a phone and at 200 %', async ({ context, bench }) => {
  const long = `Rechnungen gehen ${'immer '.repeat(28)}an das Büro in Bern.`
  await known(bench, [long, long.toLowerCase(), 'يفضل البريد الإلكتروني <b>دائما</b> 🙂', 'يفضل البريد الإلكتروني <b>دائما</b> 🙂!', 'Pays within 30 days.', 'Pays within 45 days.'])
  await bench.tell('lookedAtMemory')
  const page = await open(bench, context, { path: 'memory' })
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const zuPflegen = main(page).getByRole('region', { name: 'Zu reparieren' })
  await expect(zuPflegen).toContainText('Sagen dasselbe')
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
  }
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/${AREA}/memory/repair?what=same`)
  await expect(lines(page)).toHaveCount(2)
  await expect(main(page).getByText('<b>دائما</b>').first()).toBeVisible()
  await expect(lines(page).first().getByRole('button', { name: 'Zusammenlegen' })).toBeVisible()
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.goto(`${bench.address}/areas/${AREA}/memory/repair?what=against`)
  await expect(lines(page).getByRole('button', { name: 'Dieser stimmt' })).toHaveCount(2)
  await fits(page)
  // an address that nobody has ever had shows the first list in which there is something
  await page.goto(`${bench.address}/areas/${AREA}/memory/repair?what=%3Cb%3E`)
  await expect(lines(page)).toHaveCount(2)
})

test('a thousand findings: the page and the next one within a second', { tag: '@speed' }, async ({ context, bench }) => {
  await bench.tell('grown', { area: AREA, count: 1000 })
  expect(await bench.tell('lookedAtMemory')).toMatchObject({ no_source: 1000 })
  const page = await open(bench, context, { path: 'memory/repair?what=no_source' })
  await expect(lines(page)).toHaveCount(20)
  await expect(what(page, 'Nobody keeps it up to date')).toContainText('1,000')
  await settled(page)
  const took: number[] = []
  for (let n = 0; n < 5; n++) {
    const first = await lines(page).first().getAttribute('data-finding')
    const begun = performance.now()
    await main(page).getByRole('button', { name: 'The next ones' }).click()
    await expect(page.locator(`[data-finding="${first}"]`)).toHaveCount(0)
    await expect(lines(page)).toHaveCount(20)
    took.push(performance.now() - begun)
  }
  expect(Math.max(...took)).toBeLessThan(1000)
  const begun = performance.now()
  await page.goto(`${bench.address}/areas/${AREA}/memory`)
  await expect(card(page)).toContainText('1,000')
  expect(performance.now() - begun).toBeLessThan(2000)
})
