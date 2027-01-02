/** The catalogue of the models (MDL-4, #2032): beside the roles, as a list to filter, up to four beside each other, and one with everything that is known of it. */
import type { BrowserContext, Page } from '@playwright/test'
import type { Answer } from '../src/api/client.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { seen } from './support/opens-in.ts'
import { settled } from './support/settled.ts'
import { STUDIO, studioToTry } from './support/studio-to-try.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** The rows of the list of all models. */
const rows = (page: Page) => main(page).getByRole('table', { name: 'Choose a model' }).getByRole('row').filter({ has: page.getByRole('rowheader') })
const rowOf = (page: Page, model: string, provider = '') => rows(page).filter({ has: page.getByRole('link', { name: model, exact: true }) }).filter({ hasText: provider })
const names = (page: Page) => rows(page).getByRole('link')
const card = (page: Page) => main(page).getByRole('region', { name: 'Choose a model' })
const role = (page: Page, name = 'main') => main(page).getByRole('region', { name: `Role “${name}”`, exact: true })
const LARGE = 'azure/large'
const [MEDIUM, SMALL, OWN] = ['in-our-network/medium', 'in-our-network/small', 'in-our-network/own-70b']
const compare = (...places: string[]): string => `/choose/compare?${new URLSearchParams(places.map((place) => ['with', place])).toString()}`
const one = (place: string): string => `/choose/one?${new URLSearchParams({ model: place }).toString()}`

interface Way {
  name?: string
  roles?: string[]
  path?: string
  /** What they are in other areas. */
  elsewhere?: Record<string, string[]>
}
async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'], path = '/choose', elsewhere = {} }: Way = {}) {
  await bench.signInAs(context, name, { ...elsewhere, [area]: roles })
  const page = await context.newPage()
  const go = async (to: string): Promise<void> => {
    await page.goto(`${bench.address}/areas/${area}/models${to}`)
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  }
  await go(path)
  const api = (method: string, of: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  const known = async (model: string, connection = 'in-our-network') => (await (await api('GET', 'models/catalogue')).json()).models.find((one: { model: string; connection: string }) => one.model === model && one.connection === connection)
  return { page, go, api, known }
}
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/catalogue-${name}.png`, fullPage: true })
}

test('somebody looks for a model with tools and pictures under a price, compares two, tries both and chooses one, with the keyboard alone', async ({ context, bench }) => {
  await bench.tell('testedBookings', { area: 'marquee', models: ['large', 'medium'], cases: 150, wrong: 3, talks: true })
  await studioToTry(bench, context, 'marquee', [{ id: 'maquette', name: 'Maquette' }])
  const { page, api } = await open(bench, context, 'marquee', { path: '', elsewhere: { maquette: ['administrator'] } })
  // as in the target picture: what it costs, how much it reads, and the tests of this area
  await expect(card(page).getByRole('columnheader')).toHaveText(['Model', 'Per million, in / out', 'Reads at once', 'Your tests'])
  await expect(card(page).getByRole('row', { name: /^large/ }).first()).toContainText('3.00 / 15.00')
  await expect(card(page).getByRole('row', { name: /^own-70b/ })).toContainText('Not run')
  await expect(card(page).getByRole('row', { name: /^large/ }).getByRole('rowheader')).toHaveText([/azure/, /bedrock/])
  await card(page).getByRole('combobox', { name: 'What the model has to do' }).selectOption('Pictures')
  await expect(card(page).getByRole('row', { name: /^own-70b/ })).toHaveCount(0)
  await picture(page, 'beside')
  await expectAccessible(page)
  await card(page).getByRole('link', { name: /^All \d+ models/ }).press('Enter')

  await expect(main(page).getByRole('heading', { level: 1, name: 'Choose a model' })).toBeFocused()
  // what they had asked for beside the roles is asked here too
  await expect(main(page).getByRole('checkbox', { name: 'Pictures' })).toBeChecked()
  await main(page).getByRole('checkbox', { name: 'Tool use' }).press('Space')
  await main(page).getByRole('textbox', { name: /^Costs at most/ }).fill('3')
  await main(page).getByRole('combobox', { name: 'Provider' }).selectOption({ label: 'in-our-network (eu, no-training)' })
  await page.keyboard.press('Tab')
  await main(page).getByRole('textbox', { name: /^Costs at most/ }).press('Enter')
  await expect(names(page)).toHaveText(['medium'])
  await main(page).getByRole('combobox', { name: 'Provider' }).selectOption('All providers')
  await main(page).getByRole('button', { name: 'Show', exact: true }).press('Enter')
  await expect(names(page).nth(1)).toHaveText('medium')
  await expect(rowOf(page, 'medium')).toContainText('98%147 of 150 right')
  await expectAccessible(page)

  await main(page).getByRole('checkbox', { name: 'Compare large' }).first().press('Space')
  await main(page).getByRole('checkbox', { name: 'Compare medium' }).press('Space')
  await main(page).getByRole('link', { name: 'Compare', exact: true }).press('Enter')
  await expect(main(page).getByRole('heading', { level: 1, name: 'Compare models' })).toBeFocused()
  const table = main(page).getByRole('table')
  await expect(table.getByRole('columnheader')).toHaveText(['What is compared', 'large', 'medium'])
  await expect(table.getByRole('row', { name: /^Price per million/ }).getByRole('cell')).toHaveText([/3\.00 \/ 15\.00$/, /1\.00 \/ 5\.00$/])
  await expect(table.getByRole('row', { name: /^Your tests: Bookings/ }).getByRole('cell')).toHaveText([/98% 147 of 150 right\s*USD\s0\.01 a case · 1\.3\ss a case/, /98%/])
  await expectAccessible(page)

  // Studio names its models by the roles of the area for tests, so the second one needs one there
  const tries = main(page).getByRole('region', { name: 'Try it' })
  await expect(tries.getByRole('listitem')).toHaveText(['large: has the role “main” in “Maquette”', 'medium: has no role in “Maquette” yet'])
  // the only one of the package to which people write
  await expect(tries.getByRole('combobox', { name: 'Which agent answers' }).getByRole('option')).toHaveText(['Answers questions, Bookings'])
  await tries.getByRole('button', { name: 'Give it a role there' }).press('Enter')
  await expect(dialog(page)).toContainText('“medium” gets the role “try-medium”.')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('I want to compare them')
  await dialog(page).getByRole('button', { name: 'Give the roles' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The roles are there. Studio hears of them within a minute.')
  await expect(tries.getByRole('listitem').nth(1)).toHaveText('medium: has the role “try-medium” in “Maquette”')
  await expect(tries.getByRole('heading', { name: 'Try it' })).toBeFocused()
  const chat = tries.getByRole('link', { name: 'Open the chat with 2 models in Studio' })
  await expect(chat).toHaveAttribute('href', `${STUDIO}/try-models?runtime=made-up-runtime&package=bookings&agent=advisor&area=maquette&models=main%2Ctry-medium`)
  await expect(chat).toHaveAttribute('target', '_blank')
  const there = (await (await context.request.get(`${bench.address}/api/v1/areas/maquette/models`)).json()).roles.find((one: { role: string }) => one.role === 'try-medium')
  expect(there.models[0].price).toMatchObject({ input: '1.00', output: '5.00', from: 'settings' })
  expect(there.setting.value).toMatchObject({ connection: 'in-our-network', model: 'medium', contextTokens: 200_000, sees: true })
  await picture(page, 'compared')

  await table.getByRole('button', { name: 'Choose medium' }).press('Enter')
  // the window stands in the cell of its button, but its lines are its own: they begin at the left, and none goes on behind its right side
  expect(await dialog(page).evaluate((window) => [getComputedStyle(window).textAlign, [...window.querySelectorAll('*')].filter((one) => one.scrollWidth > one.clientWidth && getComputedStyle(one).overflowX === 'auto').length])).toEqual(['start', 0])
  await dialog(page).getByRole('combobox', { name: 'Role' }).selectOption({ label: 'main, now “large”' })
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Take it over' }).press('Enter')
  // at the role, with the change that nobody has saved yet
  await expect(main(page).getByRole('heading', { level: 2, name: 'Role “main”' })).toBeFocused()
  await hears(page, '“medium” stands in the role “main” now. Nothing holds before you save it.')
  await expect(role(page)).toContainText('You have changed this role. It is not saved yet.')
  await expect(role(page).getByRole('listitem').first()).toContainText('medium')
  await expect(role(page).getByRole('listitem').first()).toContainText('USD 1.00 in, 5.00 out')
  await role(page).getByRole('button', { name: 'Save' }).press('Enter')
  await dialog(page).getByLabel(REASON).fill('Your tests: as good, and a third of the price')
  await dialog(page).getByRole('button', { name: 'Save now' }).press('Enter')
  await hears(page, 'Saved.')
  expect((await (await api('GET', 'models')).json()).roles.find((one: { role: string }) => one.role === 'main').models.map(({ model }: { model: string }) => model)).toEqual(['medium', 'large'])
})

test('the same with other values, in German: a model that ends soon, two of the same name, one without a price, and a name that is as long as it can be', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  const { page, go, known } = await open(bench, context, 'awning', { path: '', name: 'Hanna Höhne' })
  // above the roles, because its agents stand still from that day on
  const ending = main(page).getByText('„old“ endet am 31.01.2027').locator('..')
  await expect(ending).toContainText('Danach antwortet es niemandem mehr.')
  await expect(ending).toContainText('main')
  await expect(ending).toContainText('„x-2“')
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Anderes Modell wählen für „old“' }).click()
  await expect(main(page).getByRole('heading', { level: 1, name: 'Modell wählen' })).toBeVisible()
  await go('/choose')
  const list = main(page).getByRole('table', { name: 'Modell wählen' }).getByRole('row')
  await expect(list.filter({ hasText: 'x-2' }).filter({ hasText: '0,25 / 1,25' })).toContainText('in-our-network')
  await expect(list.filter({ hasText: 'x-2' }).filter({ hasText: '0,30 / 1,30' })).toContainText('letters')
  await expect(list.filter({ hasText: 'own-13b' })).toContainText('Kein Preis')
  await expect(list.filter({ hasText: 'old' }).first()).toContainText('Endet am 31.01.2027')
  // no test has run here yet: the page says how to get one, and no share stands there
  await expect(main(page)).toContainText('Mit keinem dieser Modelle ist bisher ein Test gelaufen')
  await expect(list.filter({ hasText: /\d\s?%/ })).toHaveCount(0)
  // as somebody writes a price in German
  await main(page).getByRole('textbox', { name: /^Kostet höchstens/ }).fill('0,25')
  await main(page).getByRole('combobox', { name: 'Anbieter' }).selectOption({ label: 'in-our-network (eu, no-training)' })
  await main(page).getByRole('button', { name: 'Anzeigen', exact: true }).click()
  await expect(list.filter({ hasText: 'x-2' })).toHaveCount(1)
  // nobody knows what it costs, so it may fit
  await expect(main(page)).toContainText('weiteres Modell passt vielleicht')
  await main(page).getByRole('button', { name: 'Auch diese zeigen' }).click()
  await expect(list.filter({ hasText: 'own-13b' })).toHaveCount(1)
  await go(compare('in-our-network/x-2', 'letters/x-2'))
  await expect(main(page).getByRole('columnheader')).toHaveText([/./, 'x-2 (in-our-network)', 'x-2 (letters)'])
  await go(one((await known('own-13b')).connection + '/own-13b'))
  await expect(main(page)).toContainText('Kein Preis')
  await expectAccessible(page)
  await context.close()
})

test('a name of 200 characters is shown as it was typed, on wide screens, on phones and at 200 %, in light and dark', async ({ context, bench }) => {
  const { page, go, api } = await open(bench, context, 'awning')
  const long = (await (await api('GET', 'models/catalogue')).json()).models.find(({ model }: { model: string }) => model.startsWith('Größe')).model as string
  expect(long.length).toBeGreaterThan(180)
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    for (const path of ['', '/choose?search=fett', compare('in-our-network/x-2', `in-our-network/${long}`, 'letters/x-2', 'in-our-network/old'), one(`in-our-network/${long}`)]) {
      await go(path)
      await expect(main(page).getByRole('table').or(main(page).getByRole('heading', { name: 'What this area has written down' })).first()).toBeVisible()
      for (const width of [1440, 1280, 720, 390, 320]) {
        await page.setViewportSize({ width, height: 900 })
        expect([theme, path.slice(0, 20), width, await wide(page)]).toEqual([theme, path.slice(0, 20), width, 0])
        // each one that can be pressed is as large as a finger, or stands in a sentence
        if (width === 390) await expectAccessible(page)
      }
      await page.setViewportSize({ width: 1280, height: 900 })
    }
  }
  await expect(page.getByText(long).first()).toBeVisible()
  expect(await page.locator('main b').count()).toBe(0)
})

test('a thousand models: the page stands there within a second, and one of them is found', { tag: '@speed' }, async ({ context, bench }) => {
  const { page, go } = await open(bench, context, 'emporium')
  await expect(main(page)).toContainText(/1,\d{3} models/)
  await expect(rows(page)).toHaveCount(50)
  const times: number[] = []
  for (let i = 0; i < 20; i += 1) {
    const began = Date.now()
    await page.reload()
    await seen(rows(page).nth(49))
    times.push(Date.now() - began)
  }
  const p95 = times.sort((a, b) => a - b)[18]!
  console.log(`1,000 models: ${times[10]} ms in the middle, ${p95} ms at p95`)
  expect(p95).toBeLessThan(Number(process.env.NEXGILE_E2E_SLOWER ?? 1) * 1_000)
  await main(page).getByRole('button', { name: 'Show 50 more' }).click()
  await expect(rows(page)).toHaveCount(100)
  // whoever looks at one of them and goes back finds as many, and stands where they stood; so does whoever loads the page again there
  const one = rows(page).nth(80).getByRole('link').first()
  await one.click()
  await expect(rows(page)).toHaveCount(0)
  await page.goBack()
  await expect(rows(page)).toHaveCount(100)
  await expect(one).toBeInViewport()
  await expect(one).toBeFocused()
  await page.reload()
  await expect(rows(page)).toHaveCount(100)
  await main(page).getByRole('searchbox', { name: 'Name, provider, label or role' }).fill('number-0777')
  await main(page).getByRole('button', { name: 'Show', exact: true }).click()
  await expect(names(page)).toHaveText(['number-0777'])
  await go('/choose?sort=price&reads=150000')
  await expect(main(page).getByRole('textbox', { name: /^Reads at least/ })).toHaveValue('150000')
  expect((await rows(page).first().innerText()).includes('0.00 / 0.00')).toBe(true)
})

test('what the organisation does not allow is shown as that, and nobody can choose it, not at the route either', async ({ context, bench }) => {
  await bench.tell('rules', { number: 1, isTaken: true, rules: { models: { names: ['large', 'medium', 'small'] } } })
  try {
    const { page, go, api } = await open(bench, context, 'trellis')
    await expect(rowOf(page, 'own-70b')).toContainText('Not allowed')
    await expect(rowOf(page, 'own-70b').getByRole('button')).toHaveCount(0)
    await expect(rowOf(page, 'small').getByRole('button', { name: 'Choose small' })).toBeVisible()
    await go(one(OWN))
    await expect(main(page)).toContainText('The rules of the organization do not allow this model, so nobody can choose it.')
    await expect(main(page).getByRole('button', { name: 'Choose' })).toHaveCount(0)
    await expectAccessible(page)
    const { setting } = (await (await api('GET', 'models')).json()).roles.find((each: { role: string }) => each.role === 'main')
    const answer = await api('PUT', 'settings/models.main', { value: { connection: 'in-our-network', model: 'own-70b' }, replaces: setting.change?.number ?? null, reason: 'Around the page' })
    expect([answer.status(), await answer.text()]).toEqual([400, expect.stringContaining('is not allowed by the rules of the organisation')])
  } finally {
    await bench.tell('endRules')
  }
})

test('each one sees what the role may: whoever only looks chooses nothing, and who is of another area hears of none', async ({ context, bench, browser }) => {
  for (const role of ['operator', 'auditor', 'builder']) {
    const { page, go } = await open(bench, context, 'trellis', { name: `Olga ${role}`, roles: [role] })
    await expect(rowOf(page, 'medium')).toContainText('1.00 / 5.00')
    await expect(main(page).getByRole('button', { name: /^Choose / })).toHaveCount(0)
    await expect(main(page).getByRole('button', { name: 'Add a model' })).toHaveCount(0)
    await go(one(LARGE))
    await expect(main(page).getByRole('button', { name: /^(Choose|Change|Write down)/ })).toHaveCount(0)
    // beside each other: no empty row for what they cannot do
    await go(compare(LARGE, MEDIUM, SMALL))
    await expect(main(page).getByRole('table').getByRole('row', { name: /^Choose/ })).toHaveCount(0)
    await main(page).getByRole('link', { name: 'Without large' }).click()
    await expect(main(page).getByRole('table').getByRole('columnheader')).toHaveCount(3)
    await expect(main(page).getByRole('link', { name: /^Without/ })).toHaveCount(0)
    await page.close()
  }
  const approver = await open(bench, context, 'trellis', { name: 'Ali Approver', roles: ['approver'] })
  await expect(main(approver.page)).toContainText('The page “Models” is for people with the role “Builder”, “Operator”, “Auditor”, or “Administrator”')
  expect((await approver.api('GET', 'models/catalogue')).status()).toBe(403)
  const other = await browser.newContext()
  await bench.signInAs(other, 'Grace Globex Owner', { awning: ['administrator'] })
  for (const path of ['models/catalogue', 'models/try']) {
    const answer = await other.request.get(`${bench.address}/api/v1/areas/trellis/${path}`)
    expect([path, answer.status(), (await answer.text()).toLowerCase().includes('trellis')]).toEqual([path, 404, false])
  }
  await other.close()
})

test('a model that another one replaced is still there, and whoever goes back to it gets its price back too', async ({ context, bench }) => {
  const { page, go, known } = await open(bench, context, 'gazebo')
  const take = async (model: string, reason: string): Promise<void> => {
    await go(one(`in-our-network/${model}`))
    await main(page).getByRole('button', { name: `Choose ${model}` }).click()
    await dialog(page).getByRole('combobox', { name: 'Role' }).selectOption('main')
    await dialog(page).getByRole('button', { name: 'Take it over' }).click()
    await expect(role(page).getByRole('listitem').first()).toContainText(model)
    await role(page).getByRole('button', { name: 'Save' }).click()
    await dialog(page).getByLabel(REASON).fill(reason)
    await dialog(page).getByRole('button', { name: 'Save now' }).click()
    await hears(page, 'Saved.')
  }
  await take('medium', 'Costs half')
  await go('/choose')
  await expect(rowOf(page, 'by-contract')).toContainText('Was in use: main')
  await expect(rowOf(page, 'by-contract')).toContainText('2.20 / 9.90')
  await expectAccessible(page)
  await go(compare('in-our-network/by-contract', MEDIUM))
  await expect(main(page).getByRole('row', { name: /^Works in/ }).getByRole('cell')).toHaveText([/No role\. Before: main$/, /main/])
  await take('by-contract', 'It was better')
  expect(await known('by-contract')).toMatchObject({ usedIn: [{ role: 'main', price: { input: '2.20', output: '9.90', from: 'settings' } }], reads: 64_000, before: null })
})

test('two people write down something about one model: the second one is told, and nothing is overwritten in silence', async ({ context, bench, browser }) => {
  const [first, theirs] = [await open(bench, context, 'pergola', { path: one(SMALL) }), await browser.newContext()]
  const second = await open(bench, theirs, 'pergola', { name: 'Olivia Owner', path: one(SMALL) })
  const [said, saidToo] = [first, second].map(({ page }) => main(page).getByRole('region', { name: 'What this area has written down' })) as [ReturnType<typeof main>, ReturnType<typeof main>]
  const fill = async (page: Page, region: ReturnType<typeof main>, price: string): Promise<void> => {
    await region.getByRole('button', { name: 'Change', exact: true }).click()
    await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill(price)
    await dialog(page).getByLabel(REASON).fill(`Our contract says ${price}`)
  }
  await fill(first.page, said, '0,20')
  await fill(second.page, saidToo, '0.30')
  await dialog(first.page).getByRole('button', { name: 'Save' }).click()
  // in this area a second administrator agrees to it
  await hears(first.page, 'It waits for another administrator')
  await expect(said).toContainText('A change of it waits for another administrator.')
  expect((await first.known('small')).price).toMatchObject({ input: '0.10' })
  await dialog(second.page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(second.page).getByRole('alert').first()).toBeVisible()
  await expect(dialog(second.page).getByRole('textbox', { name: 'What it reads' })).toHaveValue('0.30')
  expect((await first.known('small')).facts.waits).toMatchObject({ by: { name: 'Adam Admin' } })
  await theirs.close()
})

test('where the settings file keeps it, nobody writes anything down, and the page says why', async ({ context, bench }) => {
  const { page, go, api } = await open(bench, context, 'portcullis')
  await expect(rowOf(page, 'medium')).toContainText('1.00 / 5.00')
  await expect(main(page).getByRole('button', { name: 'Add a model' })).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: /^Choose / })).toHaveCount(0)
  await go(one(MEDIUM))
  await expect(main(page).getByRole('button', { name: /^(Change|Forget it|Choose|Write down)/ })).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'What this area has written down' })).toContainText('The settings file says it.')
  for (const name of ['modelFacts.around', 'models.main']) {
    const answer = await api('PUT', `settings/${name}`, { value: { connection: 'in-our-network', model: 'medium' }, replaces: null, reason: 'Around the page' })
    expect([name, answer.status() >= 400]).toEqual([name, true])
  }
})

test('no model, exactly one, and no report: the page says what to do first, and never 0 %', async ({ context, bench }) => {
  let keep = 0
  await context.route('**/api/v1/areas/trellis/models/catalogue', async (route) => {
    const answer = await route.fetch()
    const all = await answer.json()
    await route.fulfill({ response: answer, json: { ...all, reports: 0, agents: [], connections: keep === 0 ? [] : all.connections, models: all.models.slice(0, keep).map((each: object) => ({ ...each, results: [], headline: null })) } })
  })
  const { page, go } = await open(bench, context, 'trellis')
  await expect(main(page)).toContainText('There is no model yet. Add a provider first.')
  await expect(main(page).getByRole('table')).toHaveCount(0)
  await expectAccessible(page)
  keep = 1
  await go('/choose')
  await expect(rows(page)).toHaveCount(1)
  await expect(main(page)).toContainText('1 model')
  await expect(main(page)).toContainText('No test has run with any of these models yet')
  await expect(rows(page).first()).toContainText('Not run')
  await expect(main(page)).not.toContainText('0%')
  await main(page).getByRole('checkbox', { name: /^Compare / }).check()
  // one alone stands beside nothing
  await expect(main(page).getByRole('link', { name: 'Compare', exact: true })).toHaveCount(0)
  await go(compare(LARGE, 'gone/model'))
  await expect(main(page)).toContainText('One model of this address is not here any more.')
})

test('when nobody can try it, the page says what is missing: a Studio, its orders, an area for tests, or an agent to which people write', async ({ context, bench }) => {
  const tries = (page: Page) => main(page).getByRole('region', { name: 'Try it' })
  const { page, go } = await open(bench, context, 'marquee', { path: compare(LARGE, MEDIUM) })
  // the Studio of this Runtime sends it no tries
  await expect(tries(page)).toContainText('This Runtime takes no tries from Studio.')
  for (const [whyNot, says] of [['none', 'This Runtime has no Studio, and the chat is there.'], ['not_connected', 'is not connected to its Studio yet'], ['not_taken', 'adds “try” to its orders in the settings file']] as const) {
    await studioToTry(bench, context, 'marquee', [], whyNot)
    await go(compare(LARGE, MEDIUM))
    await expect(tries(page)).toContainText(says)
  }
  await studioToTry(bench, context, 'marquee', [])
  await go(compare(LARGE, MEDIUM))
  await expect(tries(page)).toContainText('needs an area for tests in which conversations are switched on, and you have a role in none.')

  await studioToTry(bench, context, 'marquee', [{ id: 'marquee', name: 'Marquee' }])
  const talking = new Set<string>()
  await context.route('**/api/v1/areas/marquee/models/catalogue', async (route) => {
    const answer = await route.fetch()
    const agents = ['Answers questions', 'Books refunds'].map((title) => ({ package: 'bookings', packageTitle: 'Bookings', id: title, title, role: 'main', labels: [], tools: false, talks: talking.has(title) }))
    await route.fulfill({ response: answer, json: { ...((await answer.json()) as Answer<'models.catalogue'>), agents } })
  })
  await go(compare(LARGE, MEDIUM))
  await expect(tries(page)).toContainText('The chat needs an agent to which people write, and in this area there is none.')
  await expect(tries(page).getByRole('link')).toHaveCount(0)
  await expectAccessible(page)
  talking.add('Books refunds')
  await go(compare(LARGE, MEDIUM))
  await expect(tries(page).getByRole('combobox', { name: 'Which agent answers' }).getByRole('option')).toHaveText(['Books refunds, Bookings'])
})

test('tests that somebody started from the page stand beside the others, by agent; those of which only the sum is known never say that an agent was not tested', async ({ context, bench }) => {
  const at = '2026-12-29T04:31:33.000Z'
  const numbers = { tests: 6, right: 6, runs: 18, costUsd: 0.0021, ms: 5600 }
  const [reader, writer] = [{ id: 'reader', title: 'Reads letters' }, { id: 'writer', title: 'Answers letters' }]
  const result = { version: null, role: 'main', as: 'role', at, package: 'letters', title: 'Letters', release: null, releaseVersion: '1.2.0', isActive: false }
  const said: Record<string, object[]> = {
    large: [{ ...result, numbers, agents: [{ ...reader, numbers: { ...numbers, tests: 4, right: 3 } }, { ...writer, numbers: { ...numbers, tests: 2, right: 2 } }] }],
    medium: [{ ...result, numbers: { ...numbers, runs: null, costUsd: null, ms: null }, agents: [] }],
    small: [{ ...result, numbers, agents: [{ ...reader, numbers }] }],
  }
  await context.route('**/api/v1/areas/marquee/models/catalogue', async (route) => {
    const answer = await route.fetch()
    const all = (await answer.json()) as Answer<'models.catalogue'>
    await route.fulfill({ response: answer, json: { ...all, models: all.models.map((one) => ({ ...one, results: said[one.model] ?? [] })) } })
  })
  const { page } = await open(bench, context, 'marquee', { path: compare(LARGE, MEDIUM, SMALL) })
  const cells = (name: RegExp) => main(page).getByRole('table').getByRole('row', { name }).getByRole('cell')
  await expect(cells(/^Your tests: Letters/)).toHaveText([/100% 6 of 6 right\s*USD\s0\.0021 a case/, /100% 6 of 6 right$/, /100%/])
  await expect(cells(/^Reads letters/)).toHaveText([/75% 3 of 4 right/, /Not known$/, /100%/])
  await expect(cells(/^Answers letters/)).toHaveText([/100% 2 of 2 right/, /Not known$/, /Not run$/])
  await expectAccessible(page)
})

test('a slow answer, none at all, and one that fails: the page waits, says so, and one press tries it again', async ({ context, bench }) => {
  let how: 'slow' | 'gone' | 500 | 'well' = 'slow'
  await context.route('**/api/v1/areas/trellis/models/catalogue', async (route) => {
    if (how === 'gone') return route.abort()
    if (how === 500) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke', requestId: 'made-up' } } })
    if (how === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.fallback()
  })
  const { page, go } = await open(bench, context, 'trellis', { path: '/choose?search=medium' })
  await expect(main(page).getByRole('table')).toHaveCount(0)
  await expect(main(page)).toContainText('Loading…')
  await expect(rows(page)).toHaveCount(1, { timeout: 10_000 })
  // while the line is gone the page asks again by itself, as every page of the Console
  how = 'gone'
  await go('/choose?search=medium')
  await expect(main(page)).toContainText('Nothing came yet. It goes on when the Runtime answers.', { timeout: 15_000 })
  await expectAccessible(page)
  how = 'well'
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })
  how = 500
  await go('/choose?search=medium')
  const again = main(page).getByRole('button', { name: 'Try again' })
  await expect(again).toBeVisible({ timeout: 15_000 })
  await expectAccessible(page)
  how = 'well'
  await again.press('Enter')
  // what was asked is still there
  await expect(rows(page)).toHaveCount(1)
  await expect(main(page).getByRole('searchbox')).toHaveValue('medium')
})

test('back, forward and a reload keep what was asked and what was chosen, and two tabs show the same', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'trellis')
  await main(page).getByRole('searchbox').fill('large')
  await page.keyboard.press('Enter')
  const count = await rows(page).count()
  await main(page).getByRole('checkbox', { name: 'Compare large' }).first().check()
  await main(page).getByRole('searchbox').fill('small')
  await page.keyboard.press('Enter')
  await expect(names(page).first()).toHaveText('small')
  await expect(main(page).getByRole('region', { name: 'Compare models' })).toContainText('large')
  await page.goBack()
  await expect(rows(page)).toHaveCount(count)
  await expect(main(page).getByRole('searchbox')).toHaveValue('large')
  await page.goForward()
  await expect(names(page).first()).toHaveText('small')
  await page.reload()
  await expect(names(page).first()).toHaveText('small')
  await expect(main(page).getByRole('region', { name: 'Compare models' })).toContainText('large')
  const other = await context.newPage()
  await other.goto(page.url())
  await expect(names(other).first()).toHaveText('small')
  // five are too many
  await page.goto(page.url().replace(/\?.*/, ''))
  await expect(rows(page).first()).toBeVisible()
  for (let i = 0; i < 4; i += 1) await main(page).getByRole('checkbox', { name: /^Compare / }).nth(i).check()
  await expect(main(page).getByRole('checkbox', { name: /^Compare / }).nth(4)).toBeDisabled()
})
