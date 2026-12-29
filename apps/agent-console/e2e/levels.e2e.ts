/** Easy requests of a role at a cheaper model, on the page "Models" and in the story of a run (MDL-3, #2031). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const card = (page: Page, title = 'Easy requests go to a cheaper model') => main(page).getByRole('region', { name: new RegExp(`^${title}`) })
const toggle = (page: Page) => card(page).getByRole('switch')
const dialog = (page: Page) => page.getByRole('dialog')
const cells = (page: Page) => card(page).getByRole('table').getByRole('row')
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const SMALL = { connection: 'in-our-network', model: 'small', prices: { input: '0.10', output: '0.40' } }
/** As it is kept: the places of the prices for long questions are there too. */
const KEPT = { ...SMALL, prices: { ...SMALL.prices, above: [] } }

async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'], isOpen = true }: { name?: string; roles?: string[]; isOpen?: boolean } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  const api = (method: string, path: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  const saved = async () => (await (await api('GET', 'models')).json()).roles.find((one: { role: string }) => one.role === 'main')
  /** The levels as somebody else saves them. */
  const set = async (levels: object | undefined, reason = 'Before the test') => {
    const { levels: _, ...rest } = (await saved()).setting.value
    await bench.tell('settings', { area, by: id, changes: [{ name: 'models.main', value: { ...rest, ...(levels && { levels }) }, reason }] })
  }
  if (isOpen) await page.goto(`${bench.address}/areas/${area}/models`)
  return { page, id, api, saved, set }
}
async function save(page: Page, reason: string): Promise<void> {
  await card(page).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('from nothing to a saving, with the keyboard alone: switch it on, name the model, save, and read what the tests say', async ({ context, bench }) => {
  await bench.tell('testedBookings', { area: 'sieve', models: ['large'] })
  const { page, saved } = await open(bench, context, 'sieve')
  await expect(toggle(page)).not.toBeChecked()
  await expect(card(page)).toContainText('so does everything on which a decision rests')
  await expectAccessible(page)
  await toggle(page).focus()
  await page.keyboard.press('Space')
  await expect(card(page).getByLabel('Easy', { exact: true })).toHaveValue('')
  // nothing is chosen, so there is nothing to save
  await expect(card(page).getByRole('button', { name: 'Save' })).toHaveCount(0)

  await card(page).getByRole('button', { name: 'Another model' }).press('Enter')
  await dialog(page).getByLabel('Connection').selectOption('azure')
  await dialog(page).getByLabel('Name of the model').fill('large')
  await dialog(page).getByRole('button', { name: 'Take it over' }).press('Enter')
  await expect(dialog(page)).toContainText('It is the model for everything else already.')
  await expectAccessible(page)
  await dialog(page).getByLabel('Connection').selectOption('in-our-network')
  await dialog(page).getByLabel('Name of the model').fill('small')
  await dialog(page).getByLabel('What it reads').fill('0,10')
  await dialog(page).getByLabel('What it writes').fill('0.40')
  await dialog(page).getByRole('button', { name: 'Take it over' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: 'Another model' })).toBeFocused()
  await expect(toggle(page)).toBeChecked()
  await expect(card(page)).toContainText('Until the tests of a package have run with them, all of its requests go to “large”.')
  await hears(page, 'You have changed this role. It is not saved yet.')

  await card(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page)).toContainText('All requests go to “large” until the tests of a package have run with both models.')
  await dialog(page).getByLabel(REASON).fill('Most questions are easy')
  await dialog(page).getByRole('button', { name: 'Save now' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'Saved.')
  expect((await saved()).setting.value.levels).toMatchObject({ on: true, easy: KEPT, sureFrom: 0.8, mayFall: 1 })
  await expect(card(page)).toContainText('All requests still go to “large”')
  await expect(card(page)).toContainText(/bookings 1\.0\.\d+: Its tests have not run with these models yet\./)
  await expect(card(page).getByRole('table')).toHaveCount(0)

  // whoever builds the package lets its tests run with both, and releases it again
  await bench.tell('testedBookings', { area: 'sieve', models: ['large'], cases: 150, wrong: 2, costUsd: '0.031', levels: { easy: 'small', wrong: 3, costUsd: '0.013' } })
  await bench.tell('levelsOfMonth', { area: 'sieve', easy: 8_200, normal: 3_100, usd: 23.4, normalUsd: 236, decidesUsd: 1.2 })
  await page.reload()
  await expect(cells(page)).toHaveText([/^Tests\s*large only\s*With two models$/, /^Right answers.*148 of 150.*147 of 150$/, /^Cost of a case.*USD\s0\.031.*USD\s0\.013$/, /^Time of a case.*1\.3 s.*0\.9 s$/])
  await expect(card(page)).toContainText('In the tests, the model for easy requests did 300 of 440 steps.')
  await expect(card(page)).toContainText('Works for: bookings.')
  await expect(card(page)).toContainText('Saved USD 211 this month')
  await expect(card(page)).toContainText('This month, the model for easy requests did 8,200 of 11,300 steps. That cost USD 24.60. With “large”, the same work costs USD 236.00. USD 1.20 of the cost went to saying how hard a request is.')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
})

test('what a person changes afterwards: how sure, how much may be lost, hard requests, single agents, off, and forgotten', async ({ context, bench }) => {
  await bench.tell('testedBookings', { area: 'riddle', models: ['large'], cases: 100, levels: { easy: 'small', wrong: 2 } })
  const { page, saved, set } = await open(bench, context, 'riddle', { isOpen: false })
  await set({ easy: SMALL })
  await page.goto(`${bench.address}/areas/riddle/models`)
  // two of a hundred are lost, and one is allowed
  await expect(card(page)).toContainText('With the other model, it gave more than 1 percent fewer right answers.')
  await card(page).getByText('Hard requests, how much may be lost, and for which agents').click()
  const lost = card(page).getByRole('spinbutton', { name: /^So many percent/ })
  await lost.fill('2')
  await lost.press('Enter')
  // the tests are there already, so they need not run again
  await expect(card(page)).not.toContainText('These models are new together')
  await card(page).getByLabel('refund-booker').check()
  await save(page, 'Two are fine, and money is not')
  expect((await saved()).setting.value.levels).toMatchObject({ easy: KEPT, mayFall: 2, notFor: ['refund-booker'] })
  await expect(card(page)).toContainText('Works for: bookings.')

  // surer than in the tests is fine. Less sure is not
  const sure = card(page).getByLabel('Sure enough from')
  await sure.fill('0.95')
  await sure.press('Enter')
  await expect(card(page)).not.toContainText('These models are new together')
  await sure.fill('0.3')
  await sure.press('Enter')
  await expect(sure).toHaveValue('0.95')
  await sure.fill('0.6')
  await sure.press('Enter')
  await expect(card(page)).toContainText('These models are new together')
  await save(page, 'Try with less')
  await expect(card(page)).toContainText('In its tests, the model had to be surer than here.')

  const more = card(page).getByText('Hard requests, how much may be lost, and for which agents')
  if (!(await card(page).getByLabel('Hard', { exact: true }).isVisible())) await more.click()
  await card(page).getByLabel('Hard', { exact: true }).selectOption({ label: 'large · bedrock' })
  await sure.fill('0.8')
  await sure.press('Enter')
  await save(page, 'Hard ones to another cloud')
  await expect(card(page)).toContainText('Its tests ran with other models or other values.')
  await expect(card(page).getByRole('columnheader').last()).toHaveText('With all models')

  await toggle(page).uncheck()
  await save(page, 'Off for now')
  expect((await saved()).setting.value.levels).toMatchObject({ on: false, easy: KEPT })
  await expect(toggle(page)).not.toBeChecked()
  // the models stay for the next tests, until somebody forgets them
  if (!(await card(page).getByRole('button', { name: 'Forget these models' }).isVisible())) await more.click()
  await card(page).getByRole('button', { name: 'Forget these models' }).click()
  await save(page, 'Never mind')
  expect((await saved()).levels).toBeNull()
  await expect(card(page)).toContainText('The Runtime looks at each request first')
})

test('the model for everything else is the first one of the role: another one there is another one in the list', async ({ context, bench }) => {
  const { page, saved, set } = await open(bench, context, 'grader', { isOpen: false })
  await set({ easy: SMALL })
  await page.goto(`${bench.address}/areas/grader/models`)
  await expect(card(page).getByLabel('Everything else')).toHaveValue('["azure","large"]')
  await card(page).getByLabel('Everything else').selectOption({ label: 'large · bedrock' })
  const role = main(page).getByRole('region', { name: 'Role “main”', exact: true })
  await expect(role.getByRole('list', { name: /^Models of the role/ }).getByRole('listitem').first()).toContainText('bedrock')
  // more than the levels is changed, so it is saved with the role
  await expect(card(page).getByRole('button', { name: 'Save' })).toHaveCount(0)
  await expect(role.getByRole('button', { name: 'Save' })).toBeVisible()
  await role.getByRole('button', { name: 'Throw the change away' }).click()
  await expect(card(page).getByLabel('Everything else')).toHaveValue('["azure","large"]')

  // what is not saved stays on another page
  await toggle(page).uncheck()
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Changes' }).click()
  await page.goBack()
  await expect(toggle(page)).not.toBeChecked()
  await expect(card(page)).toContainText('It is not saved yet')

  // somebody else was faster: they are named, and nothing is overwritten in silence
  await set({ easy: SMALL, sureFrom: 0.9 }, 'More care')
  await card(page).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill('It is wrong too often')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toContainText('Adam Admin has changed this role in the meantime')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('It is wrong too often')
  await page.keyboard.press('Escape')
  await card(page).getByRole('button', { name: 'Show what holds now' }).click()
  await expect(card(page).getByLabel('Sure enough from')).toHaveValue('0.90')
  expect((await saved()).setting.value.levels).toMatchObject({ easy: KEPT, sureFrom: 0.9 })

  // the server does not answer: one sentence, and what was typed is still there
  await toggle(page).uncheck()
  await page.route('**/settings/models.main', (route) => route.fulfill({ status: 500, json: {} }))
  await card(page).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill('Off')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page).getByRole('alert').first()).not.toBeEmpty()
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('Off')
  await page.unroute('**/settings/models.main')
  await dialog(page).getByRole('button', { name: 'Save now' }).dblclick()
  await expect(dialog(page)).toHaveCount(0)
  expect((await saved()).setting.value.levels.on).toBe(false)
})

test('who sees it and who changes it, asked of the page and of the routes', async ({ context, browser, bench }) => {
  // the settings file alone says it here
  const { page, api } = await open(bench, context, 'colander')
  await expect(card(page)).toContainText('switched on')
  await expect(toggle(page)).toHaveCount(0)
  await expect(card(page)).toContainText(/Easy\s*small/)
  await expect(card(page)).toContainText(/Sure enough from\s*0\.8/)
  await expect(card(page)).toContainText('No active package has an agent with this role yet.')
  await expectAccessible(page)
  expect((await api('PUT', 'settings/models.main', { value: {}, replaces: null, reason: 'x' })).status()).toBe(404)
  for (const [roles, sees] of [[['auditor'], true], [['builder'], true], [['operator'], true], [['approver'], false], [['employee'], false]] as const) {
    const others = await browser.newContext()
    const { page, api } = await open(bench, others, 'winnow', { name: `Somebody as ${roles[0]}`, roles: [...roles] })
    expect([roles[0], (await api('GET', 'models')).status(), (await api('PUT', 'settings/models.main', { value: {}, replaces: null, reason: 'x' })).status()]).toEqual([roles[0], sees ? 200 : 403, 403])
    if (sees) await expect(card(page)).toContainText('switched on')
    await expect(page.getByRole('switch')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Another model' })).toHaveCount(0)
    await others.close()
  }
  const strangers = await browser.newContext()
  const stranger = await open(bench, strangers, 'winnow', { name: 'Gina Globex', roles: [] })
  const [here, nowhere] = await Promise.all([stranger.api('GET', 'models'), strangers.request.get(`${bench.address}/api/v1/areas/there-is-none/models`)])
  expect([here.status(), nowhere.status()]).toEqual([404, 404])
  await strangers.close()
})

test('why no request goes there, a name of 200 characters, German, and phones of 390 and 320 px', async ({ context, bench }) => {
  const strange = `<b>Größe</b> 🧾 نموذج ${'Donaudampfschifffahrt'.repeat(8)}`.slice(0, 200)
  await bench.tell('testedBookings', { area: 'sorter', models: ['large'], cases: 20, levels: { easy: 'small' } })
  const { page, id, set } = await open(bench, context, 'sorter', { isOpen: false })
  const free = { connection: 'in-our-network', model: strange }
  await set({ easy: free })
  await page.goto(`${bench.address}/areas/sorter/models`)
  await expect(card(page).getByRole('alert').or(card(page).getByText('has no price, so nobody could say what it saves.')).first()).toBeVisible()
  await expect(card(page)).toContainText(strange)
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await expectAccessible(page)
  await page.setViewportSize({ width: 390, height: 844 })
  // a finger hits every button and every field
  for (const control of await card(page).locator('button, select, input:not([type=checkbox])').all()) if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(36)
  await page.getByLabel('Language').selectOption('de').catch(async () => page.getByRole('combobox').first().selectOption('de'))
  await expect(card(page, 'Einfache Anfragen gehen an ein günstigeres Modell')).toContainText('hat keinen Preis, also könnte niemand sagen, was es spart.')
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
  await expectAccessible(page)
  expect(id).not.toBe('')
})

test('a run says who answered and why: an easy question at the cheaper model, and a wish to change something at the other one', async ({ context, bench }) => {
  await bench.tell('testedBookings', { area: 'winnow', models: ['large'], cases: 20, levels: { easy: 'small' } })
  const { page, api } = await open(bench, context, 'winnow', { roles: ['administrator', 'operator'] })
  const run = async (invoiceId: string): Promise<string> => {
    const answer = await api('POST', 'workflows/mail/runs', { package: 'bookings', input: { invoiceId, amount: '10.00' } })
    expect([200, 201]).toContain(answer.status())
    return (await answer.json()).runId
  }
  await bench.tell('models', { at: 'in-our-network/small', plan: { kind: 'text', text: ['{"booked":false}'] } })
  await bench.tell('models', { at: 'azure/large', plan: { kind: 'text', text: ['{"booked":true}'] } })
  try {
    await page.goto(`${bench.address}/areas/winnow/runs/${await run('EASY-1')}`)
    await expect(main(page)).toContainText('works with the model for easy requests, because one fact is asked for (92% sure).')
    await main(page).getByRole('link', { name: 'Everything' }).click()
    await expect(main(page)).toContainText('The model small, which is there for easy requests, answered.')
    await expect(main(page)).toContainText('The model small said how hard the request is.')
    await expectAccessible(page)
    await bench.tell('models', { at: 'levels', plan: { kind: 'text', text: ['{"kind":"conflict","sure":95}'] } })
    await page.goto(`${bench.address}/areas/winnow/runs/${await run('HARD-1')}`)
    await expect(main(page)).toContainText('works with the model of its role, because it is a complaint, or things contradict each other.')
    await bench.tell('models', { at: 'levels', plan: { kind: 'error', status: 503 } })
    await page.goto(`${bench.address}/areas/winnow/runs/${await run('AWAY-1')}`)
    await expect(main(page)).toContainText('works with the model of its role, because the small model could not say how hard the request is.')
  } finally {
    for (const at of ['in-our-network/small', 'azure/large', 'levels']) await bench.tell('models', { at })
  }
})
