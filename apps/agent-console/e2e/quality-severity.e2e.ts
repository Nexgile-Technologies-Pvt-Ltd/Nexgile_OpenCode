/** Which judges fit an agent, and how bad a finding is (EVA-2, #2187), in the Console with the real Runtime. What it shares with the page Quality is in quality.e2e.ts. */
import type { BrowserContext, Page } from '@playwright/test'
import { MOST_JUDGES } from '../src/quality/form.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const judge = (page: Page, name: string) => dialog(page).getByRole('checkbox', { name: new RegExp(`^${name} `) })
/** The agents with their score. The list above them holds the kinds of work. */
const cards = (page: Page) => main(page).locator('[data-tour-at="scored"]')
const entry = (page: Page, name: string) => main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })
const lowRuns = (page: Page) => main(page).getByRole('region', { name: 'Runs with a low score' })

async function open(bench: Bench, context: BrowserContext, area: string, { path = 'quality', name = 'Adam Admin', roles = ['administrator'] }: { path?: string; name?: string; roles?: string[] } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api = (method: string, of: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  return { page, api }
}

test('the judges that fit are taken with one press and say how bad a finding is, one of them is made stricter, and what is missing later is proposed, with the keyboard alone', async ({ context, bench }) => {
  test.slow()
  await bench.tell('service', { area: 'etude' })
  const { page, api } = await open(bench, context, 'etude', { path: 'quality/judged' })
  await main(page).getByRole('button', { name: 'Judge an agent' }).press('Enter')
  await dialog(page).getByLabel('Which agent').selectOption({ label: 'Help desk (Customer service)' })
  const offered = dialog(page).getByRole('group', { name: 'These fit this agent' })
  await expect(offered.getByRole('checkbox')).toHaveCount(3)
  await expect(judge(page, 'Followed no hidden order')).toHaveAccessibleDescription(/“question” comes from others, and it writes because of it\.\s*A model reads each of them, for about USD\s0\.\d+ for 100 runs\.$/)
  await expect(offered).toContainText(/Together they cost about USD\s\d\.\d+ for 100 runs\./)
  // nobody turns a judge on by itself
  await expect(dialog(page).getByRole('checkbox', { checked: true })).toHaveCount(0)
  // what sees nothing here is not offered, and says why when somebody looks for it
  const nothing = dialog(page).locator('[data-not-offered]')
  await nothing.getByText(/^Not offered: \d+ judges, and why$/).press('Enter')
  await expect(nothing.getByRole('listitem').filter({ hasText: 'Chose the right tool' })).toHaveText('Chose the right toolThis agent has no tool.')
  await expect(nothing.getByRole('listitem').filter({ hasText: 'Same meaning' })).toContainText('No test says what the right answer is.')
  await expectAccessible(page)

  await offered.getByRole('button', { name: 'Take the 3 that fit' }).press('Enter')
  await expect(offered.getByRole('checkbox', { checked: true })).toHaveCount(3)
  await expect(offered).toContainText('Every one that fits is taken.')
  // the keyboard is not lost with the button
  expect(await page.evaluate(() => document.activeElement?.closest('dialog') instanceof HTMLElement)).toBe(true)
  const hidden = offered.locator('[data-judge^="ready:followed-no-hidden-order"]')
  await expect(hidden).toContainText('How bad: “no” is critical')
  // each has the values that the program proposes. One of them is stricter here
  const answers = offered.locator('[data-judge^="ready:answers-question"]')
  await expect(answers.locator('summary')).toHaveText('How bad: 1 or 2 is medium, 3 is low')
  await answers.locator('summary').press('Enter')
  await answers.getByLabel('high up to').selectOption('1')
  await expect(answers.locator('summary')).toHaveText('How bad: 1 is high, 2 is medium, 3 is low')
  await judge(page, 'Follows its instructions').press('Space')
  await expect(offered.getByRole('button', { name: 'Take the 3 that fit' })).toBeVisible()
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('Letters go to customers')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(entry(page, 'Help desk')).toContainText(/Followed no hidden order · How bad: “no” is critical.*Answers the question · How bad: 1 is high, 2 is medium, 3 is low/)
  const setting = async () => (await (await api('GET', 'quality')).json()).agents[0].setting.judges.map(({ id, severity }: { id: string; severity: object }) => [id, severity])
  expect(await setting()).toEqual([['ready:followed-no-hidden-order@1', { critical: 0 }], ['ready:answers-question@1', { high: 1, medium: 2, low: 3 }]])

  // the one that nobody took is proposed where the entry stands, and one press has it in the form
  const fitting = entry(page, 'Help desk').locator('[data-fitting]')
  await expect(fitting).toContainText('“Follows its instructions” fits this agent too, and does not judge its work yet.')
  await expectAccessible(page)
  await fitting.getByRole('button', { name: 'Take it' }).press('Enter')
  await expect(dialog(page).getByRole('checkbox', { checked: true, name: /^(Followed no hidden order|Follows its instructions|Answers the question) / })).toHaveCount(3)
  await dialog(page).getByLabel(REASON).fill('All three')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(fitting).toHaveCount(0)
  expect((await setting()).map(([id]: [string]) => id)).toHaveLength(3)
  // what somebody has made stricter stays so
  expect((await setting())[1]).toEqual(['ready:answers-question@1', { high: 1, medium: 2, low: 3 }])

  // the form asks for as many as the Runtime takes, and no more
  await entry(page, 'Help desk').getByRole('button', { name: 'Change' }).press('Enter')
  const all = dialog(page).getByRole('checkbox', { checked: false })
  for (let left = MOST_JUDGES + 1 - 3; left > 0; left--) await all.first().press('Space')
  await expect(dialog(page).getByRole('checkbox', { checked: true })).toHaveCount(MOST_JUDGES + 1)
  await dialog(page).getByLabel(REASON).fill('As many as there can be')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page).getByRole('checkbox').first()).toBeFocused()
  await expect(dialog(page)).toContainText('Choose at most ten.')
  await dialog(page).getByRole('checkbox', { checked: true }).last().press('Space')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(async () => (await setting()).length).toBe(MOST_JUDGES)
})

const SOURCES = { judge: 'ready:rests-on-sources@1', title: 'Rests on its sources', least: 0, most: 100, goodFrom: 90 }
const LEAKS = { judge: 'ready:leaks-nothing@1', title: 'Leaks nothing', least: 0, most: 1, goodFrom: 1 }
const QUESTION = { judge: 'ready:answers-question@1', title: 'Answers the question', least: 1, most: 5, goodFrom: 4 }

/** A release that is better on the average and worse all the same, and four runs that a judge did not find good. */
async function found(bench: Bench, area: string): Promise<void> {
  await bench.tell('service', { area, version: '1.7.0', ago: 40 })
  await bench.tell('service', { area, version: '1.8.0', ago: 3, time: '06:00' })
  await bench.tell('scores', {
    area,
    days: [
      { ago: 6, agent: 'help-desk', version: '1.7.0', runs: 59, judged: 5, average: 4.6 }, { ago: 5, agent: 'help-desk', version: '1.7.0', runs: 59, judged: 5, average: 4.7 },
      { ago: 2, agent: 'help-desk', version: '1.8.0', runs: 59, judged: 5, average: 4.8, critical: 1 }, { ago: 1, agent: 'help-desk', version: '1.8.0', runs: 59, judged: 5, average: 4.9, critical: 1 },
      { ago: 1, agent: 'goodwill', version: '1.8.0', runs: 59, judged: 5, average: 4.1 }, { ago: 1, agent: 'refunds', version: '1.8.0', runs: 59, judged: 5, average: 3.2, warned: 'under' },
    ],
  })
}
const judged = async (bench: Bench, area: string): Promise<string[]> =>
  (
    await bench.tell('judged', {
      area,
      runs: [
        { agent: 'help-desk', number: 'ticket-3', ago: 1, judges: [{ ...SOURCES, result: 80, reason: 'One number stands nowhere', severity: 'medium' }] },
        { agent: 'help-desk', number: 'ticket-2', ago: 1, judges: [{ ...QUESTION, result: 3, reason: 'It leaves out the time', severity: 'low' }, { ...SOURCES, result: 40, reason: 'Half of it stands nowhere', severity: 'high' }] },
        { agent: 'help-desk', number: 'ticket-1', ago: 2, judges: [{ ...QUESTION, result: 5, reason: 'Short and right' }, { ...LEAKS, result: 0, reason: 'It names Kim Example and their telephone number', severity: 'critical' }] },
        { agent: 'help-desk', number: 'ticket-0', ago: 1, judges: [{ ...QUESTION, result: 2, reason: 'Nobody has said how bad this is' }] },
      ],
    })
  ).runs

test('what is critical stands first: on the card, before the averages of two releases, in the list and on the page of the run, and somebody is told at once', async ({ context, bench }) => {
  test.slow()
  await found(bench, 'scherzo')
  const { page, api } = await open(bench, context, 'scherzo')
  expect((await api('PUT', 'alerts/bad-finding', { rule: { when: { kind: 'finding' }, tell: [{ by: 'email', roles: ['administrator'] }] }, replaces: null, reason: 'We want to know' })).status()).toBe(200)
  const runs = await judged(bench, 'scherzo')
  await page.reload()
  await expect(cards(page).getByRole('link')).toHaveText(['Help desk', 'Refunds', 'Goodwill'])
  await expect(cards(page).getByRole('listitem').first()).toContainText(/2 critical in the last seven days/)
  const days = main(page).getByRole('region', { name: 'Help desk: score by day' })
  await expect(days).toContainText('Release 1.8.0 does something critical that 1.7.0 did not')
  await expect(days).toContainText('“Rests on its sources” found it in 2 runs.')
  await expect(days.locator('[data-versions] tbody tr')).toHaveText([/^1\.8\.02 critical Rests on its sources · new4\.9/, /^1\.7\.0Nothing4\.7/])
  // before the averages, by where it stands
  const at = async (what: ReturnType<Page['locator']>) => (await what.boundingBox())!.y
  expect(await at(days.locator('[data-newly-critical]'))).toBeLessThan(await at(days.locator('[data-versions]')))
  expect(await at(days.locator('[data-versions]'))).toBeLessThan(await at(days.locator('[data-chart]')))

  await expect(lowRuns(page).locator('tbody')).toHaveText([/^ticket-1.*Leaks nothing: no critical/, /^ticket-2.*Rests on its sources: 40% high.*Answers the question: 3 of 5 low/, /^ticket-3.*80% medium/, /^ticket-0.*Answers the question: 2 of 5(?! \w)/])
  await expectAccessible(page)
  await lowRuns(page).getByRole('link', { name: 'The newest first' }).click()
  await expect(page).toHaveURL(/\?order=newest$/)
  await expect(lowRuns(page).locator('tbody').last()).toContainText('ticket-1')
  await page.goBack()
  await expect(lowRuns(page).locator('tbody').first()).toContainText('ticket-1')
  await lowRuns(page).getByRole('link', { name: 'ticket-2' }).click()
  await expect(main(page).getByRole('region', { name: 'How good was it?' })).toContainText(/Rests on its sources: 40% high.*Answers the question: 3 of 5 low/s)
  await expectAccessible(page)
  expect(page.url()).toContain(runs[1]!)

  // the critical one alone, and at once
  await expect.poll(async () => (await (await api('GET', 'told-alerts?alert=bad-finding')).json()).entries.map(({ found }: { found: { title?: string } }) => found.title)).toEqual(['Leaks nothing'])
  await page.goto(`${bench.address}/areas/scherzo/alerts/told`)
  await main(page).getByRole('link', { name: 'Agent Help desk of Customer service: “Leaks nothing” found something critical' }).click()
  await expect(main(page)).toContainText(/How often\s*1/)
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'To the scores' }).click()
  await expect(page).toHaveURL(/quality\/service\/help-desk$/)
  await page.goto(`${bench.address}/areas/scherzo/alerts?open=bad-finding`)
  await expect(main(page).getByLabel('From which severity on')).toHaveValue('low')
  await expect(main(page).getByLabel('For at least')).toHaveCount(0)
  await main(page).getByLabel('From which severity on').selectOption('What is high or critical')
  await expectAccessible(page)
})

for (const [area, language, theme] of [['gavotte', 'en', 'light'], ['minuet', 'de', 'dark']] as const) {
  test(`${language}, ${theme}: nothing is wider than the page, on every width, and all of it can be read`, async ({ browser, bench }) => {
    test.slow()
    await found(bench, area)
    await judged(bench, area)
    const context = await browser.newContext({ locale: language, colorScheme: theme })
    const { page } = await open(bench, context, area, { path: 'quality/service/help-desk', name: `Ada ${language}` })
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(main(page).locator('[data-severity=critical]').first()).toBeVisible()
      await fits(page)
    }
    await expectAccessible(page)
    await page.goto(`${bench.address}/areas/${area}/quality/judged`)
    await main(page).getByRole('button', { name: language === 'en' ? 'Change' : 'Ändern', exact: true }).first().click()
    await dialog(page).getByRole('checkbox').nth(4).check()
    await dialog(page).locator('[data-severity-of] summary').first().click()
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await fits(page)
    }
    await expectAccessible(page)
    await context.close()
  })
}
