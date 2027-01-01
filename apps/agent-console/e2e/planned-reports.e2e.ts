/** The reports of the use that go out by themselves (SEE-4, #2197), in the Console with the real Runtime: made, sent, changed and taken away, who sees what, and what is said when something does not work. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const card = (page: Page, name = 'Reports by themselves') => main(page).getByRole('region', { name, exact: true })
const form = (page: Page, name = 'A new report') => card(page).getByRole('region', { name, exact: true })
const row = (page: Page, report: string) => page.locator(`[data-report="${report}"]`)
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const REASON = 'Reason, for the record'

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', email = undefined as string | undefined, asked = '' } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles }, email ? { email } : {})
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/cost${asked}`)
  return {
    page, id,
    async api(method: string, of: string, data?: object): Promise<{ status: number; body: any }> {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
      return { status: answer.status(), body: await answer.json().catch(() => null) }
    },
  }
}
type Api = Awaited<ReturnType<typeof open>>['api']
const WEEK = { what: { time: 'last_week', by: 'cost_centre' }, each: 'monday', at: '07:00' }
const save = async (api: Api, report: string, value: object, replaces: number | null = null) =>
  expect((await api('PUT', `settings/reports.${report}`, { value, replaces, reason: 'For a test' })).status).toBe(200)
async function makeNew(page: Page): Promise<void> {
  await card(page).getByRole('button', { name: 'Report: make a new one' }).click()
  await expect(form(page).getByRole('heading', { level: 3 })).toBeFocused()
}
async function confirm(page: Page, button: string, now: string, reason = 'Finance asked for it'): Promise<void> {
  await settled(page)
  await card(page).getByRole('button', { name: button, exact: true }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await settled(page)
  await dialog(page).getByRole('button', { name: now }).click()
}
const keep = (page: Page) => confirm(page, 'Keep', 'Keep it now')

test('a report of the week goes to an administrator and an auditor each Monday: made, sent once now, sent on its day, changed and taken away', async ({ context, bench }) => {
  test.slow()
  const area = 'guilder'
  await bench.tell('bookings', { area })
  await bench.tell('book', { area })
  const auditor = await bench.tell('person', { name: 'Ada Auditor', email: 'ada-guilder@acme.test', roles: { [area]: ['auditor'] } })
  expect(auditor.id).toBeTruthy()
  const { page } = await open(bench, context, area, { email: 'adam-guilder@acme.test', asked: '?time=this_week&by=agent&then=workflow' })
  await expect(card(page)).toContainText('No report goes out by itself yet.')
  await expect(card(page)).toContainText('Only to people who may see it.')
  await expectAccessible(page)

  // it begins with what the page shows, of a week that is over
  await makeNew(page)
  for (const [name, option] of [['Time', 'Last week'], ['Beside it', 'the week before'], ['By', 'Agent'], ['Then by', 'Workflow'], ['The file', 'For Excel']] as const)
    await expect(form(page).getByLabel(name, { exact: true }).locator('option:checked')).toHaveText(option)
  await expect(form(page).getByLabel('Name', { exact: true })).toHaveAccessibleDescription('Left empty: Use by agent, then workflow')
  await expect(form(page)).toContainText(/The next time: .*07:00, by the clocks of Asia\/Tokyo\./)
  await form(page).getByLabel('Time', { exact: true }).selectOption({ label: 'This week' })
  await expect(form(page).getByLabel('Time', { exact: true })).toHaveAccessibleDescription(/next to nothing would stand in it/)
  await form(page).getByLabel('Time', { exact: true }).selectOption({ label: 'Last 7 days' })
  await expectAccessible(page)

  // nobody gets it: the form says so, and the dialog stays closed
  await form(page).getByRole('checkbox', { name: 'Administrator' }).uncheck()
  await form(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(form(page).getByRole('group', { name: 'Everybody with one of these roles' })).toContainText('Choose a role, or write an address below.')
  await expect(form(page).getByRole('checkbox', { name: 'Administrator' })).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
  await form(page).getByRole('checkbox', { name: 'Administrator' }).check()
  await form(page).getByLabel('And these people').fill('ada-guilder@acme.test')
  await form(page).getByLabel('Name', { exact: true }).fill('Use of the week')

  // now it goes to whoever presses alone
  await form(page).getByRole('button', { name: 'Send it now' }).click()
  await expect(form(page).getByText('It went to you, and to nobody else.')).toBeVisible()
  const { text } = await bench.tell('mail', { to: 'adam-guilder@acme.test', words: 'Use of the week' })
  expect(text).toContain('Every line of it is in the file for Excel.')
  expect(text).toContain('You have asked for this one yourself')
  expect((await bench.tell('mails', { to: 'ada-guilder@acme.test', words: 'Use of the week' })).texts).toHaveLength(0)

  await keep(page)
  await hears(page, /The report is kept\. It goes out for the first time on .*07:00\./)
  await expect(form(page)).toHaveCount(0)
  await expect(card(page).getByRole('heading', { level: 2 })).toBeFocused()
  const its = row(page, 'use-of-the-week')
  await expect(its).toContainText('Last 7 days, by agent, then workflow, beside the 7 days before')
  await expect(its).toContainText(/each Monday, 07:00.*next: .*07:00/)
  // both of them, and whoever administers every area since another test
  await expect(its).toContainText(/\d+ people, by email as Excel/)
  const count = Number(/(\d+) people, by email/.exec((await its.textContent())!)![1])
  expect(count).toBeGreaterThanOrEqual(2)
  await expectAccessible(page)

  // on its day it goes to both, once
  await bench.tell('reportGoes', { area, report: 'use-of-the-week' })
  await bench.tell('reportGoes', { area, report: 'use-of-the-week' })
  for (const [to, mails] of [['ada-guilder@acme.test', 1], ['adam-guilder@acme.test', 2]] as const) expect((await bench.tell('mails', { to, words: 'Use of the week' })).texts).toHaveLength(mails)
  await page.reload()
  await expect(its).toContainText(new RegExp(`The one of .*07:00 went to ${count} people\\.`))

  // a change has a reason too, and what nobody has kept is still there after another page
  await its.getByRole('button', { name: 'Use of the week' }).click()
  await form(page, 'Use of the week').getByRole('radio', { name: 'On the 1st of each month' }).check()
  await form(page, 'Use of the week').getByLabel('at', { exact: true }).fill('06:15')
  await expect(form(page, 'Use of the week')).toContainText('You have changed something here. It is not kept yet.')
  await main(page).getByRole('link', { name: 'The cost day by day' }).click()
  await page.goBack()
  await its.getByRole('button', { name: 'Use of the week' }).click()
  await expect(form(page, 'Use of the week').getByLabel('at', { exact: true })).toHaveValue('06:15')
  await keep(page)
  await expect(its).toContainText(/on the 1st, 06:15.*next: 1 .*06:15/)

  // and off, and away
  await its.getByRole('button', { name: 'Use of the week' }).click()
  await form(page, 'Use of the week').getByRole('switch', { name: 'It goes out' }).click()
  await keep(page)
  await hears(page, 'The report is kept. It is off, so nothing goes out.')
  await expect(its).toContainText('It is off.')
  await its.getByRole('button', { name: 'Use of the week' }).click()
  await confirm(page, 'Take the report away', 'Take it away now')
  await hears(page, 'The report is taken away.')
  await expect(its).toHaveCount(0)
  await expect(card(page)).toContainText('No report goes out by itself yet.')
})

test('a program gets a signed call, with a secret that is made here and shown once; when it does not answer well, the row and the page Problems say so', async ({ context, bench }) => {
  test.slow()
  const area = 'stiver'
  const { page, api } = await open(bench, context, area, { asked: '?time=last_month&by=cost_centre' })
  await makeNew(page)
  await form(page).getByRole('radio', { name: 'The address of a program' }).check()
  // a program gets every column and nothing beside them
  for (const name of ['Beside it', 'The file']) await expect(form(page).getByLabel(name, { exact: true })).toHaveCount(0)
  await form(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(form(page).getByLabel('Address', { exact: true })).toBeFocused()
  await expect(form(page).getByLabel('Secret that signs each call')).toHaveAccessibleDescription(/Choose the secret that signs the calls, or make one\./)
  await form(page).getByLabel('Address', { exact: true }).fill('https://stiver-finance.acme.test/use')
  await confirm(page, 'Make a new secret', 'Make it now')
  const made = form(page).getByRole('region', { name: 'The secret “reports”' })
  await expect(made.getByRole('heading')).toBeFocused()
  await expect(made).toContainText(/whsec_[\w+/]{43}=/)
  const value = (await made.locator('code').textContent())!
  await expectAccessible(page)
  await made.getByRole('button', { name: 'I have copied it' }).click()
  await expect(page.getByText(value)).toHaveCount(0)
  await expect(form(page).getByLabel('Secret that signs each call')).toHaveValue('reports')

  await form(page).getByRole('button', { name: 'Send it now' }).click()
  await expect(form(page).getByText('The program has taken it: 200')).toBeVisible()
  const got = async () => (await bench.tell('saidAt', { host: 'stiver-finance.acme.test' })).texts.map((text: string) => JSON.parse(text))
  expect(await got()).toMatchObject([{ type: 'usage.report', data: { area, by: 'cost_centre', isTest: true, currency: 'USD' } }])
  await keep(page)
  const its = row(page, 'use-by-cost-centre')
  await expect(its).toContainText('Last month, by cost centre')
  await expect(its).toContainText('a program at stiver-finance.acme.test')
  // no page and no answer has the secret
  expect(JSON.stringify([(await api('GET', 'usage/planned')).body, (await api('GET', 'settings')).body, (await api('GET', 'settings/changes')).body])).not.toContain(value)

  await bench.tell('programSays', { host: 'stiver-finance.acme.test', status: 404 })
  await its.getByRole('button', { name: 'Use by cost centre' }).click()
  await form(page, 'Use by cost centre').getByRole('button', { name: 'Send it now' }).click()
  await expect(form(page, 'Use by cost centre').getByRole('alert').filter({ hasText: 'It did not arrive.' })).toContainText('The other side answered 404.')
  await bench.tell('reportGoes', { area, report: 'use-by-cost-centre' })
  await page.reload()
  await expect(its).toContainText(/The one of .* did not arrive\./)
  await expect(its).toContainText('The other side answered 404.')
  await expectAccessible(page)
  await its.getByRole('link', { name: 'To the problems' }).click()
  await expect(main(page)).toContainText('A report of the use did not reach everybody')
})

test('what goes wrong: an address of somebody who may not see it, no answer, and another administrator who was faster', async ({ browser, context, bench }) => {
  test.slow()
  const area = 'denier'
  await bench.tell('person', { name: 'Bea Builder', email: 'bea-denier@acme.test', roles: { [area]: ['builder'] } })
  const { page, api } = await open(bench, context, area, { email: 'adam-denier@acme.test', asked: '?by=person' })
  await makeNew(page)
  const its = form(page)
  // what each person has used is for two roles
  await expect(its.getByRole('group', { name: 'Everybody with one of these roles' }).getByRole('checkbox')).toHaveCount(2)
  await its.getByLabel('And these people').fill('bea-denier@acme.test\nnobody-denier@acme.test')
  await keep(page)
  await expect(dialog(page)).toContainText('may not see what each person has used: only administrators and auditors may')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(its.getByLabel('And these people')).toHaveAccessibleDescription(/address/)
  await expect(its.getByLabel('And these people')).toHaveAttribute('aria-invalid', 'true')
  // by agent, the builder may see it. The other one has no role at all
  await its.getByLabel('By', { exact: true }).selectOption({ label: 'Agent' })
  await its.getByLabel('And these people').fill('bea-denier@acme.test')

  // the answer gets lost, and it was done: the page finds it out by itself
  let isLost = true
  await page.route('**/settings/reports.*', async (route) => {
    if (!isLost || route.request().method() !== 'PUT') return route.fallback()
    isLost = false
    await route.fetch()
    await route.abort()
  })
  await keep(page)
  await hears(page, /The report is kept\./)
  await expect(row(page, 'use-by-agent')).toHaveCount(1)
  expect((await api('GET', 'usage/planned')).body.reports).toHaveLength(1)

  // the Runtime is away for a test: nobody knows whether it arrived
  await row(page, 'use-by-agent').getByRole('button', { name: 'Use by agent' }).click()
  const mine = form(page, 'Use by agent')
  await page.route('**/usage/planned/*/send', (route) => route.abort())
  await mine.getByRole('button', { name: 'Send it now' }).click()
  await expect(mine.getByRole('alert').filter({ hasText: 'No answer came' })).toBeVisible()
  await expectAccessible(page)

  // somebody else changes the same report meanwhile
  await mine.getByLabel('at', { exact: true }).fill('09:00')
  const other = await open(bench, await browser.newContext(), area, { name: 'Olga Other' })
  const { change, rule } = (await other.api('GET', 'usage/planned')).body.reports[0]
  await settled(page)
  await mine.getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill('Later in the day')
  await save(other.api, 'use-by-agent', { ...rule, at: '05:00' }, change)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it now' }).click()
  await expect(dialog(page)).toContainText('Somebody else has changed it in the meantime.')
  await expect(dialog(page)).toContainText(/Olga Other has changed this report in the meantime/)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await mine.getByRole('button', { name: 'Show what holds now' }).click()
  await expect(mine.getByLabel('at', { exact: true })).toHaveValue('05:00')
})

test('where two people have to agree it waits, and nothing goes out before that', async ({ context, bench }) => {
  const area = 'dirham'
  const { page, api } = await open(bench, context, area, { email: 'adam-dirham@acme.test' })
  await makeNew(page)
  await settled(page)
  await form(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree before it holds.')
  await dialog(page).getByLabel(REASON).fill('Finance asked for it')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it now' }).click()
  await hears(page, 'It waits for another administrator. Nothing has changed yet.')
  await expect(card(page)).toContainText('1 new report waits for another administrator.')
  expect((await api('GET', 'usage/planned')).body.reports).toEqual([])
})

test('each role sees what it may: names for administrators and auditors, numbers for the others, and nobody changes what the settings file holds', async ({ browser, bench }) => {
  const area = 'mohur'
  await bench.tell('person', { name: 'Ada Auditor', email: 'ada-mohur@acme.test', roles: { [area]: ['auditor'] } })
  const as = async (role: string, of = area) => (await open(bench, await browser.newContext(), of, { roles: [role], name: `One ${role}` })).page
  const admin = await as('administrator')
  await expect(row(admin, 'week')).toContainText('Last week, by cost centre')
  await expect(row(admin, 'week')).toContainText('Auditor')
  await expect(card(admin)).toContainText('The settings file says which reports go out.')
  await expect(card(admin).getByRole('button')).toHaveCount(0)
  const operator = await as('operator')
  await expect(row(operator, 'week')).toContainText('1 person, by email as Excel')
  await expect(card(operator).getByRole('button')).toHaveCount(0)
  await expectAccessible(operator)
  // where there is none, whoever cannot make one does not see an empty card
  const builder = await as('builder', 'bezant')
  await expect(main(builder).getByRole('region', { name: 'For finance programs' })).toBeVisible()
  await expect(card(builder)).toHaveCount(0)
})

test('in German, on a telephone and a large screen, light and dark, with a long name', async ({ browser, bench }) => {
  test.slow()
  const area = 'guilder'
  for (const [width, height, scheme] of [[360, 740, 'dark'], [1440, 900, 'light']] as const) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'de-DE' })
    const { page, api } = await open(bench, context, area, { email: `adam-${width}@acme.test`, asked: '?by=cost_centre' })
    await save(api, `long-${width}`, { ...WEEK, title: 'Donaudampfschifffahrtsgesellschaftskostenstellenauswertung für die Geschäftsleitung', to: { by: 'email', roles: ['administrator'], people: [], as: 'csv', language: 'de' } })
    await page.reload()
    const its = card(page, 'Berichte, die von selbst kommen')
    await expect(its).toContainText('jeden Montag, 07:00')
    await expect(its).toContainText('per E-Mail als CSV')
    await row(page, `long-${width}`).getByRole('button', { name: /^Donaudampf/ }).click()
    await expect(its.getByRole('switch', { name: 'Er geht hinaus' })).toBeChecked()
    await its.getByText('Die üblichen Spalten').click()
    await fits(page)
    await expectAccessible(page)
    await context.close()
  }
})
