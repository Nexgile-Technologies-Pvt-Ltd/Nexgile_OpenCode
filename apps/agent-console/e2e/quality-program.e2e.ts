/** A judge that is a program (EVA-5, #2190) in the Console, with the real Runtime and boxes that are processes of this machine. What every judge has is in quality.e2e.ts and quality-severity.e2e.ts. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const judge = (page: Page, name: string) => dialog(page).getByRole('checkbox', { name: new RegExp(`^${name} `) })
const entry = (page: Page, name: string) => main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })

async function open(bench: Bench, context: BrowserContext, area: string, { path = 'quality/judged', name = 'Adam Admin', roles = ['administrator'] }: { path?: string; name?: string; roles?: string[] } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api = (method: string, of: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  return { page, api }
}

test('its values are changed for one agent, it judges the runs of yesterday with them, and somebody reads why, with the keyboard alone', async ({ context, browser, bench }) => {
  test.slow()
  const area = 'berceuse'
  await bench.tell('allowCode', { area })
  await bench.tell('service', { area, hasProgram: true })
  await bench.tell('judged', { area, runs: ['a parcel', 'an invoice'].map((question, at) => ({ agent: 'help-desk', number: `case-${at + 1}`, question })) })
  const { page, api } = await open(bench, context, area)
  await main(page).getByRole('button', { name: 'Judge an agent' }).press('Enter')
  await dialog(page).getByLabel('Which agent').selectOption({ label: 'Help desk (Customer service)' })
  await expect(judge(page, 'Says enough')).toHaveAccessibleDescription('A program counts the letters, and looks for words that are never written. A program looks at it. It costs nothing.')
  await judge(page, 'Says enough').press('Space')
  const row = dialog(page).locator('[data-judge="judge:says-enough"]')
  const values = row.locator('[data-values-of] > summary')
  await expect(values).toHaveText('Own values: least 10, never rude, stupid, strict no, currency EUR')
  await page.keyboard.press('Tab')
  await expect(values).toBeFocused()
  await page.keyboard.press('Enter')
  // what the file has stands at each, and an empty field is as the file has it
  const field = (name: string) => row.getByLabel(name, { exact: true })
  const least = field('least')
  await expect(least).toHaveAccessibleDescription('The package has: 10.')
  await expect(field('never')).toHaveAccessibleDescription('The package has: rude, stupid. One in each line.')
  await expect(field('strict')).toHaveValue('')
  await page.keyboard.press('Tab')
  await expect(least).toBeFocused()

  // another kind of value than the file has is said at its field, and nothing is saved
  await least.fill('many')
  await dialog(page).getByLabel(REASON).fill('Letters of this desk are longer')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(least).toHaveAccessibleDescription(/^Write a value of the same kind as the package has: a whole number, a text, or one text in each line\./)
  await expect(least).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog(page)).toContainText('One of them has an own value that cannot be.')
  await expectAccessible(page)
  await least.fill('60')
  await field('never').fill('rude\nan <b>invoice</b>\ninvoice')
  await expect(values).toHaveText('Own values: least 60, never rude, an <b>invoice</b>, invoice, strict no, currency EUR')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(entry(page, 'Help desk')).toContainText('Own values here: least 60, never rude, an <b>invoice</b>, invoice')
  const saved = async () => (await (await api('GET', 'quality')).json()).agents[0].setting.judges[0]
  expect(await saved()).toMatchObject({ id: 'judge:says-enough', values: { least: 60, never: ['rude', 'an <b>invoice</b>', 'invoice'] }, program: { language: 'python', values: { least: 10, never: ['rude', 'stupid'], strict: false, currency: 'EUR' } } })

  // the form has them again, one of them goes back to what the file has, and the others stay
  await entry(page, 'Help desk').getByRole('button', { name: 'Change' }).press('Enter')
  await values.press('Enter')
  await expect(least).toHaveValue('60')
  await least.fill('')
  await dialog(page).getByLabel(REASON).fill('As in the package')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(async () => (await saved()).values).toEqual({ never: ['rude', 'an <b>invoice</b>', 'invoice'] })

  await bench.tell('judgeNow', { area })
  const theirs = await browser.newContext()
  const { page: olga } = await open(bench, theirs, area, { path: 'quality/service/help-desk', name: 'Olga Operator', roles: ['operator'] })
  const runs = main(olga).getByRole('region', { name: 'Runs with a low score' })
  await expect(runs.getByRole('row')).toHaveCount(2)
  await expect(runs).toContainText('It has the word “invoice”')
  await expect(runs).toContainText('Says enough: no')
  await expectAccessible(olga)
  // who may read it may not change it, not by the route either
  await olga.goto(`${bench.address}/areas/${area}/quality/judged`)
  await expect(entry(olga, 'Help desk')).toContainText('Own values here: never rude')
  await expect(main(olga).getByRole('button', { name: 'Change', exact: true })).toHaveCount(0)
  const put = await theirs.request.fetch(`${bench.address}/api/v1/areas/${area}/settings/quality.service-help-desk`, { method: 'PUT', headers: { origin: new URL(bench.address).origin }, data: { value: {}, replaces: null, reason: 'x' } })
  expect(put.status()).toBe(403)
  await theirs.close()
})

test('where no code may run the form says so before somebody chooses it, the day has no score, and the page leads to the box', async ({ context, bench }) => {
  test.slow()
  const area = 'barcarole'
  await bench.tell('service', { area, hasProgram: true })
  await bench.tell('judged', { area, runs: [{ agent: 'help-desk', number: 'case-1', question: 'a parcel' }] })
  const { page } = await open(bench, context, area)
  await main(page).getByRole('button', { name: 'Judge an agent' }).press('Enter')
  await dialog(page).getByLabel('Which agent').selectOption({ label: 'Help desk (Customer service)' })
  await expect(judge(page, 'Says enough')).toHaveAccessibleDescription(/It is a program, and none may run in this area yet\. An administrator allows it on the page “Sealed box”\. Until then it judges nothing\.$/)
  await judge(page, 'Says enough').press('Space')
  await dialog(page).getByLabel(REASON).fill('We get a box next week')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await bench.tell('judgeNow', { area })
  await page.goto(`${bench.address}/areas/${area}/quality/service/help-desk`)
  await expect(main(page)).toContainText('Not judged: the judge is a program, and it runs only in a sealed box. There is none here, or nobody has allowed code in this area.')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'To the sealed box' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Sealed box and computers' })).toBeFocused()
})

for (const [language, theme] of [['en', 'light'], ['de', 'dark']] as const) {
  test(`${language}, ${theme}: the values fit on every width, and all of it can be read`, async ({ browser, bench }) => {
    const area = 'humoresque'
    await bench.tell('service', { area, hasProgram: true, version: language === 'en' ? '1.7.0' : '1.7.1' })
    const context = await browser.newContext({ locale: language, colorScheme: theme })
    const { page } = await open(bench, context, area, { name: `Ada ${language}` })
    await main(page).getByRole('button', { name: language === 'en' ? 'Judge an agent' : 'Agenten beurteilen' }).click()
    await dialog(page).getByLabel(language === 'en' ? 'Which agent' : 'Welcher Agent').selectOption({ index: 1 })
    await dialog(page).locator('[data-judge="judge:says-enough"]').getByRole('checkbox').first().check()
    await dialog(page).locator('[data-values-of] summary').click()
    await dialog(page).getByLabel('never', { exact: true }).fill(`${'Donaudampfschifffahrtsgesellschaft'.repeat(4)}\n<b>x</b> 🙂`)
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await fits(page)
    }
    await expectAccessible(page)
    await context.close()
  })
}
