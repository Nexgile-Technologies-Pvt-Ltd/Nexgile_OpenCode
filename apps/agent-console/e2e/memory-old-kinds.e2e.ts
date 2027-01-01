/** Entries from before an area had kinds get one (REM-3, #2167): what it costs is said before, how far it is stands on the page Memory, and it waits for a person when it has to. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const AREA = 'labelling-room'
/** Its settings name no model. */
const BY_HAND = 'labelling-by-hand'
const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
/** A dialog takes no press within 0.7 s after it came. */
const settled = (page: Page) => page.waitForTimeout(750)
const card = (page: Page, name: RegExp | string = /have no kind|has no kind/): Locator => main(page).getByRole('region', { name })
const chip = (page: Page, name: RegExp): Locator => main(page).getByRole('navigation', { name: 'Kinds' }).getByRole('link', { name })
const dialog = (page: Page): Locator => page.getByRole('dialog')
const amount = (page: Page): Locator => page.getByLabel('At the most, in US dollars')
/** One of a word of the area, two that a model knows, and one that fits to none. */
const TEXTS = ['Has 2 years of warranty.', 'Pays within 45 days.', 'Likes tea.', 'ok']

async function open(bench: Bench, context: BrowserContext, { path = 'memory', area = AREA, roles = ['operator'], name = 'Olga' }: { path?: string; area?: string; roles?: string[]; name?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
const kept = (bench: Bench, texts: readonly string[] = TEXTS, area = AREA) => bench.tell('remembered', { area, value: unique('C'), texts, isOld: true })
async function begin(page: Page, usd: string | null = null): Promise<void> {
  await main(page).getByRole('button', { name: 'Give them a kind' }).click()
  if (usd !== null) await amount(page).fill(usd)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
}

test.beforeEach(async ({ bench }) => {
  await bench.tell('forgotten', { area: AREA })
  await bench.tell('forgotten', { area: BY_HAND })
  await bench.tell('holdMeaning', { isHeld: false })
})
test.afterEach(({ bench }) => bench.tell('holdMeaning', { isHeld: false }))

test('an operator reads what it costs, begins it with the keyboard alone, and the numbers of the kinds follow by themselves', async ({ context, bench }) => {
  await listen(context)
  await kept(bench)
  const page = await open(bench, context)
  await expect(card(page)).toContainText('4 entries have no kind')
  await expect(chip(page, /^Without a kind/)).toHaveText(/Without a kind\s*4$/)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await main(page).getByRole('button', { name: 'Give them a kind' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Give 4 entries a kind' })).toBeVisible()
  await expect(amount(page)).toBeFocused()
  await expect(amount(page)).toHaveValue('0.02')
  await expect(amount(page)).toHaveAccessibleDescription('For all of them it is USD 0.02 at the most. It never costs more than you write here. With 0 no model is asked.')
  await expect(dialog(page)).toContainText('An entry with a kind is only for those who may have entries of this kind.')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  // Escape changes nothing
  await page.keyboard.press('Escape')
  await expect(main(page).getByRole('button', { name: 'Give them a kind' })).toBeFocused()
  await page.keyboard.press('Enter')
  await settled(page)
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'It has begun. It goes on when you leave this page.')
  await expect(chip(page, /^Agreement/)).toHaveText(/Agreement\s*1$/)
  await expect(chip(page, /^Preference/)).toHaveText(/Preference\s*1$/)
  await expect(chip(page, /warranty/)).toHaveText(/1$/)
  await expect(chip(page, /^Without a kind/)).toHaveText(/Without a kind\s*1$/)
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(main(page).getByRole('row').filter({ hasText: 'Pays within 45 days.' })).toContainText('Agreement')
  await page.reload()
  await expect(chip(page, /^Agreement/)).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  // and the list of what was done says it
  await page.goto(`${bench.address}/areas/${AREA}/memory/activity`)
  await expect(main(page).getByRole('row').filter({ hasText: 'A word of the area or a model has said what they are.' })).toContainText('3')
})

test('an amount that is none is said beside the field; with 0 no model is asked, and the others can still get one', async ({ context, bench }) => {
  await kept(bench)
  const page = await open(bench, context)
  for (const wrong of ['', 'five', '-1', '1001', '1e3']) {
    if ((await dialog(page).count()) === 0) await begin(page, wrong)
    else {
      await amount(page).fill(wrong)
      await dialog(page).getByRole('button', { name: 'Begin' }).click()
    }
    await expect(dialog(page).getByRole('alert').filter({ hasText: 'Write an amount from 0 to USD 1,000.00, such as 2.50.' })).toBeVisible()
    await expect(amount(page)).toHaveAttribute('aria-invalid', 'true')
  }
  // fifteen hundred to one person, and one and a half to another
  await amount(page).fill('1.500')
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'This can be read in two ways.' })).toBeVisible()
  await expectAccessible(page)
  await amount(page).fill('0')
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  await expect(card(page)).toContainText('3 entries have no kind')
  await expect(card(page)).toContainText('The words of the area have said it for 1 entry. No model was asked.')
  await begin(page, '0,5')
  await expect(chip(page, /^Agreement/)).toHaveText(/1$/)
  await expect(card(page)).toHaveCount(0)
})

test('while it is under way the page says how far it is, and a person ends it', async ({ context, bench }) => {
  await listen(context)
  await bench.tell('holdMeaning', { writesMs: 4_000 })
  await kept(bench)
  const page = await open(bench, context)
  await begin(page)
  const open_ = card(page, 'Entries get a kind')
  await expect(open_).toContainText('1 of 4 entries are looked at.')
  await expect(open_.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
  await expect(open_).toContainText('Kinds by a word: 1. By a model: 0. No kind fits: 0.')
  await expect(open_).toContainText('of USD 0.02 at the most, with what is set aside for the answers that are still to come.')
  await expectAccessible(page)
  await open_.getByRole('button', { name: 'End it' }).click()
  await hears(page, 'It has ended. The kinds that were said stay.')
  await expect(card(page)).toContainText('3 entries have no kind')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(chip(page, /warranty/)).toHaveText(/1$/)
  // what the model still says is thrown away
  await page.waitForTimeout(4_500)
  await page.reload()
  await expect(card(page)).toContainText('3 entries have no kind')
})

test('the model does not answer: the page says when it is asked again', async ({ context, bench }) => {
  await kept(bench)
  const page = await open(bench, context)
  await begin(page, '0')
  await expect(card(page)).toContainText('3 entries have no kind')
  const until = Date.now() + 16 * 60_000
  await bench.tell('kindsRest', { until: new Date(until).toISOString() })
  await page.reload()
  const rests = card(page, 'Entries get a kind')
  // by the clock of the area, not by that of the browser
  await expect(rests).toContainText(`The model does not answer. It is asked again at ${new Date(until).toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })}.`)
  await expect(rests).toContainText('It has cost USD 0.004 of USD 0.02 at the most.')
  await expectAccessible(page)
  await settled(page)
  await rests.getByRole('button', { name: 'End it' }).click()
  await expect(card(page)).toContainText('3 entries have no kind')
})

test('somebody has stopped the area: the page says that the work waits for this', async ({ context, bench }) => {
  await kept(bench)
  const page = await open(bench, context)
  const stops = `${bench.address}/api/v1/areas/${AREA}/stops`
  const headers = { origin: new URL(bench.address).origin }
  const made = await page.request.post(stops, { headers, data: { covers: 'area', form: 'pause', reason: 'A test' } })
  expect(await made.text()).toContain('stopId')
  const { stop } = (await made.json()) as { stop: { stopId: string } }
  try {
    await begin(page, '1')
    const waits = card(page, 'Entries get a kind')
    await expect(waits).toContainText('This waits, because this area is stopped. It goes on when somebody lifts that.')
    await expect(waits).toContainText('0 of 4 entries are looked at.')
    await expectAccessible(page)
    await settled(page)
    await waits.getByRole('button', { name: 'End it' }).click()
    await expect(card(page)).toContainText('4 entries have no kind')
  } finally {
    await page.request.delete(`${stops}/${stop.stopId}`, { headers, data: { reason: 'The test is over' } })
  }
})

test('it waits when the money is used up, and goes on for more; with another reason it goes on as it was', async ({ context, bench }) => {
  await listen(context)
  await kept(bench)
  const page = await open(bench, context)
  await begin(page, '0')
  await expect(card(page)).toContainText('3 entries have no kind')
  await bench.tell('kindsWait', { why: 'no_money' })
  await page.reload()
  const waits = card(page, 'Entries get a kind: this waits for a person')
  await expect(waits).toContainText('What it may cost is used up. It goes on when you allow more.')
  await expect(waits).toContainText('It has cost USD 0.004 of USD 0.005 at the most.')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const more = waits.getByLabel('At the most in all, in US dollars')
  await expect(more).toHaveValue('0.03')
  await more.fill('0.005')
  await waits.getByRole('button', { name: 'Go on' }).click()
  await expect(waits.getByRole('alert')).toHaveText('Write more than USD 0.005, and at the most USD 1,000.00.')
  await more.fill('0.2')
  await waits.getByRole('button', { name: 'Go on' }).click()
  await hears(page, 'It goes on.')
  await expect(chip(page, /^Agreement/)).toHaveText(/1$/)
  await expect(waits).toHaveCount(0)

  await kept(bench, ['Pays at once.'])
  for (const [why, text] of [['away', 'The model has not answered several times in a row.'], ['no_model', 'The settings of this area name no model. When they do, it can go on.'], ['no_price', 'Nobody knows what the model costs. When its price stands in the settings, it can go on.']] as const) {
    await bench.tell('kindsWait', { why, mostUsd: '1' })
    await page.reload()
    await expect(waits).toContainText(text)
    await expect(more).toHaveCount(0)
  }
  await waits.getByRole('button', { name: 'Go on' }).click()
  await expect(chip(page, /^Agreement/)).toHaveText(/2$/)
})

test('without a model only the words of the area say it, and the dialog says so', async ({ context, bench }) => {
  await kept(bench, TEXTS, BY_HAND)
  const page = await open(bench, context, { area: BY_HAND })
  await main(page).getByRole('button', { name: 'Give them a kind' }).click()
  await expect(dialog(page)).toContainText('The settings of this area name no model, so only its words say it.')
  await expect(amount(page)).toHaveCount(0)
  await expectAccessible(page)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  await expect(card(page)).toContainText('3 entries have no kind')
  await expect(chip(page, /warranty/)).toHaveText(/1$/)
  // this area has none of the usual kinds, and the example for a program names one that it has
  await expect(main(page).getByRole('group', { name: 'How a program written in Python remembers something' })).toContainText('kind="warranty"')
})

test('two people at the same time: the second one reads that somebody was faster, and an auditor sees it and changes nothing', async ({ context, bench, browser }) => {
  await listen(context)
  await kept(bench)
  const page = await open(bench, context)
  await main(page).getByRole('button', { name: 'Give them a kind' }).click()
  await settled(page)
  const others = await browser.newContext()
  const auditor = await open(bench, others, { roles: ['auditor'], name: 'Eve' })
  await expect(card(auditor)).toContainText('4 entries have no kind')
  await expect(main(auditor).getByRole('button', { name: 'Give them a kind' })).toHaveCount(0)
  await expectAccessible(auditor)
  const second = await open(bench, await browser.newContext(), { name: 'Omar' })
  await begin(second, '0')
  await expect(card(second)).toContainText('3 entries have no kind')
  await begin(second)
  await expect(card(second)).toHaveCount(0)
  // the first one still has the dialog open. There is nothing left to do, and the page says so
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The question is closed, because the page has changed in the meantime.')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(chip(page, /^Agreement/)).toHaveText(/1$/)
  await others.close()
})

test('in German, on a phone and at 200 %', async ({ bench, browser }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  await kept(bench, [...TEXTS, 'Zahlt mit Karte. '.repeat(20), 'يفضل البريد <b>دائما</b> 🙂'])
  const page = await open(bench, context)
  const ohne = card(page, '6 Einträge haben keine Art')
  await expect(ohne).toBeVisible()
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
  }
  await ohne.getByRole('button', { name: 'Eine Art geben' }).click()
  await expect(page.getByLabel('Höchstens, in US-Dollar')).toHaveValue('0,02')
  await fits(page)
  await expectAccessible(page)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Beginnen' }).click()
  await expect(ohne).toHaveCount(0)
  await bench.tell('kindsWait', { why: 'no_money' })
  await page.reload()
  await expect(card(page, 'Einträge bekommen eine Art: das wartet auf einen Menschen')).toBeVisible()
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
  }
  await expectAccessible(page)
  await context.close()
})
