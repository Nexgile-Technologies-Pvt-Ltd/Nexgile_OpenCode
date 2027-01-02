/** The page "Models" (MDL-2, #2030): which model plays each role, which ones step in for it, how the last test of each ended, and with which values they work. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { seen } from './support/opens-in.ts'
import { become, studioOfModels } from './support/studio-of-models.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const role = (page: Page, name = 'main') => main(page).getByRole('region', { name: `Role “${name}”`, exact: true })
const rows = (card: Locator) => card.getByRole('list', { name: /^Models of the role/ }).locator(':scope > li')
const row = (page: Page, number: number, of = 'main') => rows(role(page, of)).nth(number - 1)
const handle = (page: Page, number: number) => row(page, number).getByRole('button')
const dialog = (page: Page) => page.getByRole('dialog')
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
/** The models of a role in their order: `large · azure`. */
const order = (page: Page, of = 'main') => rows(role(page, of)).locator('p:first-child').filter({ hasText: '·' }).filter({ has: page.locator('strong') })
const LIST = [/^large\s*·\s*azure/, /^large\s*·\s*bedrock/, /^medium\s*·\s*in-our-network/] as const

async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'] }: { name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/models`)
  const api = (method: string, path: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  const saved = async (of = 'main') => (await (await api('GET', 'models')).json()).roles.find((one: { role: string }) => one.role === of)
  return { page, id, api, saved }
}
async function save(page: Page, reason: string, of = 'main'): Promise<void> {
  await role(page, of).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('an administrator tests the models, puts them in another order and saves it, with the keyboard alone', async ({ context, bench }) => {
  await bench.tell('testedBookings', { area: 'forge', models: ['large'] })
  await bench.signInAs(context, 'Adam Admin', { forge: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/forge/overview`)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Models' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeFocused()
  await expect(order(page)).toHaveText([...LIST])
  await expect(role(page)).toContainText(/used by \d+ agents?/)
  await expect(row(page, 1)).toContainText('First')
  await expect(row(page, 1)).toContainText('USD 3.00 in, 15.00 out (settings file)')
  await expect(row(page, 2)).toContainText('1 is away or too slow')
  await expect(row(page, 3)).toContainText('1 and 2 are away')
  await expectAccessible(page)

  await role(page).getByRole('button', { name: 'Test all' }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'The tests are over: 3 of 3 are good.')
  await expect(role(page).getByText(/^\d+\.\d s, tools work/)).toHaveCount(3)
  await expect(role(page).getByRole('button', { name: 'Test all' })).toBeFocused()
  // the tests of a release say something about a model by its name, wherever it runs, and nothing about another one
  await expect(row(page, 2)).not.toContainText('Not for every agent')
  await row(page, 3).getByText('Not for every agent: 1 reason').click()
  await expect(row(page, 3)).toContainText('These releases have not passed their tests with it: bookings.')

  await handle(page, 3).focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Home')
  await expect(order(page)).toHaveText([LIST[2], LIST[0], LIST[1]])
  await expect(handle(page, 1)).toBeFocused()
  // only the last place, and not each one on the way
  await hears(page, 'You have changed this role. It is not saved yet.')
  await hears(page, 'medium is at place 1 of 3 now.')
  await expect(page.getByRole('status').first()).not.toContainText('at place 2')
  await page.keyboard.press('ArrowUp')
  await expect(handle(page, 1)).toBeFocused()
  // a test says something about the model and not about its place
  await expect(role(page).getByText(/^\d+\.\d s, tools work/)).toHaveCount(3)
  await expect(role(page)).toContainText('You have changed this role. It is not saved yet.')
  await role(page).getByRole('slider', { name: 'Temperature: 0.2' }).press('ArrowRight')
  await expect(role(page).getByRole('slider', { name: 'Temperature: 0.25' })).toBeFocused()
  // with another temperature nobody knows whether they work, and the page soon knows that they were tested with the one of before
  await expect(role(page).getByText('Tested before, perhaps with other values: does not step in')).toHaveCount(2)
  await expectAccessible(page)

  await role(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page).getByRole('listitem')).toContainText(['medium · in-our-network', 'large · azure', 'large · bedrock', 'It holds for new runs within five seconds.', 'large (azure) and large (bedrock) do not step in before their tests are good.', /The tests of \d+ agents? have to run again/])
  await expectAccessible(page)
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('The one in our network is <b>enough</b> 🙂')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'Saved.')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(role(page).getByText('It is not saved yet')).toHaveCount(0)
  await page.reload()
  await expect(order(page)).toHaveText([LIST[2], LIST[0], LIST[1]])
  await expect(role(page).getByRole('slider', { name: 'Temperature: 0.25' })).toBeVisible()

  // it is a setting like the others: with its reason in the list of changes, and a way back
  await page.goto(`${bench.address}/areas/forge/changes`)
  await expect(main(page)).toContainText('The one in our network is <b>enough</b> 🙂')
  await expect(main(page)).toContainText('medium, over the connection in-our-network, and 2 models that step in')
})

test('the details of a model: its place, when it steps in, its price, and out of the list', async ({ context, bench }) => {
  const { page, saved } = await open(bench, context, 'kiln')
  await handle(page, 3).click()
  await expect(dialog(page)).toContainText('Never because an answer is bad.')
  await expectAccessible(page)
  await dialog(page).getByRole('checkbox', { name: /^are away/ }).uncheck()
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('a lot')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toContainText('Choose at least one.')
  await expect(dialog(page)).toContainText('Write both prices, such as 2.50.')
  await dialog(page).getByRole('checkbox', { name: /^are at their limit/ }).check()
  // nobody guesses whether that is one and a half
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('1,500')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toContainText('This can be read in two ways. Write 1250 or 1.25, without a sign between the thousands.')
  // as somebody writes it in German
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill(' 0,5 ')
  await dialog(page).getByLabel('Place in the list').selectOption('2 of 3')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(order(page)).toHaveText([LIST[0], LIST[2], LIST[1]])
  await expect(handle(page, 2)).toBeFocused()
  await hears(page, 'Taken over. It is not saved yet.')
  await expect(row(page, 2)).toContainText('1 is at its limit')
  await expect(row(page, 2)).toContainText('USD 0.50 in, 5.00 out (not saved yet)')

  // Escape leaves everything as it was
  await handle(page, 1).click()
  await dialog(page).getByLabel('Place in the list').selectOption('3 of 3')
  await page.keyboard.press('Escape')
  await expect(order(page)).toHaveText([LIST[0], LIST[2], LIST[1]])
  await expect(handle(page, 1)).toBeFocused()

  await handle(page, 3).click()
  await dialog(page).getByRole('button', { name: 'Take it out of the list' }).click()
  await expect(order(page)).toHaveText([LIST[0], LIST[2]])
  await expect(handle(page, 2)).toBeFocused()

  const add = role(page).getByRole('button', { name: 'Add a model' })
  await add.click()
  await expect(dialog(page).getByRole('option', { name: /^azure: Azure, / })).toBeAttached()
  await dialog(page).getByRole('combobox', { name: 'Connection' }).selectOption({ label: await dialog(page).getByRole('option', { name: /^azure:/ }).innerText() })
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toContainText('Write the name of the model.')
  await dialog(page).getByLabel('Name of the model').fill('large')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toContainText('This model is in the list already.')
  await dialog(page).getByLabel('Name of the model').fill('small')
  await dialog(page).getByRole('button', { name: 'Take it over' }).press('Enter')
  await expect(row(page, 3)).toContainText('Not tested: does not step in')
  await expect(add).toBeFocused()
  await save(page, 'The new contract')
  await expect(page.getByText('It is not saved yet')).toHaveCount(0)
  // it is saved without a price, and the first one has one: then nobody could add up what the work costs
  await expect(row(page, 3)).toContainText('Has no price, and the first one has: does not step in')
  // a price that was changed has a day and a name, and the others are still those of the settings file
  await expect(row(page, 2)).toContainText(/USD\s0\.50\sin, 5\.00\sout \(changed by hand, \d{1,2} \w+ \d{4}\)/)
  await expect(row(page, 1)).toContainText('15.00 out (settings file)')
  await handle(page, 2).click()
  await expect(dialog(page)).toContainText(/Adam Admin saved this price on \d{1,2} \w+ \d{4} at \d\d:\d\d\./)
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('0.6')
  await expect(dialog(page)).not.toContainText('saved this price')
  await page.keyboard.press('Escape')
  expect((await saved()).setting.value).toMatchObject({ connection: 'azure', model: 'large', temperature: 0.2, next: [{ model: 'medium', when: ['limit'], prices: { input: '0.5', output: '5.00' } }, { connection: 'azure', model: 'small', when: ['away', 'slow', 'limit'] }] })

  // ten are the most
  for (let number = 4; number <= 10; number++) {
    await add.click()
    await dialog(page).getByLabel('Name of the model').fill(`more-${number}`)
    await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  }
  await expect(order(page)).toHaveCount(10)
  await expect(add).toHaveAttribute('aria-disabled', 'true')
  await expect(role(page)).toContainText('The list has 10 models, and that is the most.')
  await role(page).getByRole('button', { name: 'Throw the change away' }).click()
  await expect(order(page)).toHaveCount(3)
  await expect(role(page).getByRole('heading', { level: 2 })).toBeFocused()
})

test('the first model of a role has no price: the page says that no agent works with it, and a deployment that says which model it is has one', async ({ context, bench }) => {
  const { page, saved } = await open(bench, context, 'tinder')
  // each agent has a limit for its money
  await expect(row(page, 1)).toContainText('Has no price: no agent works with it')
  await expectAccessible(page)
  await role(page).getByRole('button', { name: 'Add a model' }).click()
  await dialog(page).getByRole('combobox', { name: 'Connection' }).selectOption({ label: await dialog(page).getByRole('option', { name: /^in-our-network:/ }).innerText() })
  // only a deployment has a name that the customer gives it
  await expect(dialog(page).getByLabel('Which model this deployment is')).toHaveCount(0)
  await dialog(page).getByLabel('Name of the model').fill('new-one')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await dialog(page).waitFor({ state: 'detached' })

  // the new one becomes the first: nobody can say yet whether the Runtime knows its price
  await handle(page, 2).press('ArrowUp')
  await expect(order(page)).toHaveText([/^new-one/, /^house-large/])
  await expect(row(page, 1)).not.toContainText('Has no price')
  await role(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('Whether the Runtime knows the price of “new-one” is seen by a test.')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  // the test shows it
  await role(page).getByRole('button', { name: 'Test all' }).click()
  await expect(row(page, 1)).toContainText('Has no price: no agent works with it')
  await role(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('No agent works with “new-one” as long as its price is not known')
  await page.keyboard.press('Escape')
  await handle(page, 1).click()
  await dialog(page).getByRole('button', { name: 'Take it out of the list' }).click()

  // the deployment gets the name that its vendor uses, and with it the price of the list
  await handle(page, 1).click()
  await dialog(page).getByLabel('Which model this deployment is').fill(' gpt-4o-mini ')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(row(page, 1)).not.toContainText('Has no price')
  await save(page, 'Its name at the vendor')
  await expect(row(page, 1)).toContainText(/USD\s\d[\d.]*\sin, \d[\d.]*\sout \(list of \d{1,2} \w+ \d{4}\)/)
  await expect(row(page, 1)).not.toContainText('Has no price')
  expect(await saved()).toMatchObject({ models: [{ model: 'house-large', knownAs: 'gpt-4o-mini', staysOut: null, price: { from: 'list' } }], setting: { value: { connection: 'azure', model: 'house-large', knownAs: 'gpt-4o-mini' } } })
  await expect(row(page, 1)).toContainText(/reads \d{1,3}(,\d{3})+ tokens at once/)
  // it is taken away as well, and a price that is written wins
  await handle(page, 1).click()
  await expect(dialog(page)).toContainText(/Empty: the list that comes with the Runtime says \d{1,3}(,\d{3})+ in and \d{1,3}(,\d{3})* out\./)
  await dialog(page).getByRole('textbox', { name: 'Reads at most' }).fill('a lot')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toContainText('Write a whole number of tokens, such as 200000, or nothing.')
  await dialog(page).getByRole('textbox', { name: 'Reads at most' }).fill('200')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toContainText('A model for agents reads at least 1,000.')
  await expectAccessible(page)
  await dialog(page).getByRole('textbox', { name: 'Reads at most' }).fill('32,000')
  await dialog(page).getByRole('textbox', { name: 'Writes at most, with what it thinks' }).fill(' 4000 ')
  await expect(dialog(page)).toContainText(/Empty: the list that comes with the Runtime, of \d{1,2} \w+ \d{4}, says \d[\d.]* in and \d[\d.]* out\./)
  await expect(dialog(page)).toContainText('In Azure, “Data Zone” and “Regional” cost 10 to 21 percent more')
  await dialog(page).getByLabel('Which model this deployment is').fill('')
  // under another name the list says something else, and nobody has asked it yet
  await expect(dialog(page)).not.toContainText('Empty: the list that comes with the Runtime, of')
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('0')
  await dialog(page).getByRole('textbox', { name: 'What it writes' }).fill('0')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await role(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).not.toContainText('price is')
  await dialog(page).getByLabel(REASON).fill('It costs nothing')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await saved()).toMatchObject({ models: [{ knownAs: null, staysOut: null, price: { input: '0', output: '0', from: 'settings' } }] })
  await expect(row(page, 1)).toContainText(/costs nothing \(changed by hand, /)
  await expect(row(page, 1)).toContainText('reads 32,000 tokens at once')
  expect(await saved()).toMatchObject({ models: [{ limits: { reads: 32_000, writes: 4_000, listed: null } }], setting: { value: { contextTokens: 32_000, maxOutputTokens: 4_000 } } })
})

test('a model is drawn to another place, and Escape puts it back', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'bellows')
  // all three rows are in the window: Firefox without one says of a pointer below the lower edge that it is above the upper one
  await page.setViewportSize({ width: 1280, height: 1100 })
  const middle = async (at: Locator) => {
    const { x, y, width, height } = (await at.boundingBox())!
    return [x + width / 2, y + height / 2] as const
  }
  const draw = async (from: number, to: number) => {
    await page.mouse.move(...(await middle(handle(page, from))))
    await page.mouse.down()
    const [x, y] = await middle(row(page, to))
    await page.mouse.move(x, y + (to > from ? 4 : -4), { steps: 6 })
  }
  await expect(order(page)).toHaveText([...LIST])
  await draw(1, 3)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(order(page)).toHaveText([...LIST])
  await expect(dialog(page)).toHaveCount(0)
  await draw(1, 3)
  await page.mouse.up()
  await expect(order(page)).toHaveText([LIST[1], LIST[2], LIST[0]])
  await expect(handle(page, 3)).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
  await draw(3, 1)
  await page.mouse.up()
  // as it was: there is nothing to save
  await expect(order(page)).toHaveText([...LIST])
  await expect(page.getByText('It is not saved yet')).toHaveCount(0)
})

/** Somebody in Los Angeles reads "05:15" and has to know whose clock it is (found on the walk of #1968). */
test('a model that is away says since when and when the next try is, by the clock of the area, and the page names that clock', async ({ browser, bench }) => {
  const context = await browser.newContext({ timezoneId: 'America/Los_Angeles' })
  await context.route(/\/api\/v1\/areas\/forge\/models$/, async (route) => {
    const response = await route.fetch()
    const said = await response.json()
    Object.assign(said.roles.find((one: { role: string }) => one.role === 'main').models[0], { away: { reason: 'away', since: '2026-12-28T23:15:00.000Z', nextTryAt: '2026-12-28T23:23:00.000Z' } })
    await route.fulfill({ response, json: said })
  })
  const { page } = await open(bench, context, 'forge', { name: 'Otto Operator', roles: ['operator'] })
  await expect(row(page, 1)).toContainText(/Away since (29 December 2026 at )?08:15\. The next try is at 08:23\./)
  await expect(row(page, 2)).not.toContainText('Away since')
  await expect(main(page)).toContainText('Days and times on this page are those of Asia/Tokyo, the time zone of this area.')
  await expectAccessible(page)
  await context.close()
})

test('two administrators change the same role: the second one is told, and nothing is overwritten in silence', async ({ context, browser, bench }) => {
  const { page } = await open(bench, context, 'press')
  await handle(page, 1).press('ArrowDown')
  const others = await browser.newContext()
  const other = await open(bench, others, 'press', { name: 'Berta Boss' })
  await role(other.page).getByLabel('How much it thinks').selectOption('High')
  await save(other.page, 'More care')

  // the first one has the dialog open, and has not heard of it yet
  await role(page).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill('Azure is slow')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toContainText('Berta Boss has changed this role in the meantime')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('Azure is slow')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(role(page)).toContainText('Reason: More care')
  await expect(role(page).getByLabel('How much it thinks')).toHaveValue('off')

  await role(page).getByRole('button', { name: 'Show what holds now' }).click()
  await expect(role(page).getByLabel('How much it thinks')).toHaveValue('high')
  await expect(order(page)).toHaveText([...LIST])
  await handle(page, 1).press('ArrowDown')
  await save(page, 'Azure is slow, and care stays')
  expect((await other.saved()).setting.value).toMatchObject({ connection: 'bedrock', thinking: 'high' })
  // the other page shows it by itself, because nobody works on it there
  await other.page.reload()
  await expect(order(other.page)).toHaveText([LIST[1], LIST[0], LIST[2]])
  await others.close()
})

test('what is not saved yet stays on another page of the Console, and the browser asks before it is lost', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'tongs')
  await handle(page, 1).press('ArrowDown')
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Changes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Changes' })).toBeFocused()
  await page.goBack()
  await expect(order(page)).toHaveText([LIST[1], LIST[0], LIST[2]])
  const asked = page.waitForEvent('dialog')
  const reload = page.reload().catch(() => null)
  const question = await asked
  expect(question.type()).toBe('beforeunload')
  await question.accept()
  await reload
  await expect(order(page)).toHaveText([...LIST])
})

test('each way in which a test can go wrong has its words, and a model that failed does not step in', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'tongs', { roles: ['operator'] })
  await bench.tell('models', { at: 'azure', plan: { kind: 'error', status: 401 } })
  await bench.tell('models', { at: 'bedrock', plan: { kind: 'text', text: ['ready'] } })
  await bench.tell('models', { at: 'in-our-network', plan: { kind: 'error', status: 404, code: 'model_not_found', message: 'No such model <b>x</b>' } })
  try {
    // whoever watches over the work tests them, and changes nothing
    await expect(handle(page, 1)).toHaveCount(0)
    await expect(role(page).getByRole('slider')).toHaveCount(0)
    await expect(role(page).getByRole('button', { name: 'Add a model' })).toHaveCount(0)
    await role(page).getByRole('button', { name: 'Test all' }).click()
    await hears(page, 'The tests are over: 0 of 3 are good.')
    await expect(row(page, 1)).toContainText('The vendor refuses the key.')
    await expect(row(page, 1)).not.toContainText('It does not step in')
    await expect(row(page, 2)).toContainText('It answered, and did not call the tool. It does not step in.')
    await expect(row(page, 3)).toContainText('The vendor has no such model. It does not step in.')
    await expectAccessible(page)
  } finally {
    for (const at of ['azure', 'bedrock', 'in-our-network']) await bench.tell('models', { at })
  }
})

test('a test says what a model can do, one line for each question, in both languages', async ({ context, bench }) => {
  const { page, saved } = await open(bench, context, 'tongs', { roles: ['operator'] })
  await bench.tell('models', { at: 'bedrock', plan: { kind: 'text', text: ['ready'] } })
  try {
    await role(page).getByRole('button', { name: 'Test all' }).click()
    await hears(page, 'The tests are over: 2 of 3 are good.')
    const can = (number: number) => row(page, number).getByRole('group').filter({ hasText: 'Can do' })
    // closed at first: the last column says the main thing already
    await expect(can(1).getByRole('listitem')).toHaveCount(0)
    await can(1).getByText('Can do 5 of 5').focus()
    await page.keyboard.press('Enter')
    await expect(can(1).getByRole('listitem')).toHaveText([/^Answers, \d+\.\d s$/, /^Calls tools, /, /^Answers in a shape, /, /^Sends its words while it writes them, /, /^Reads pictures, .*Agents show it no pictures yet/])
    await can(2).getByText('Can do 1 of 5').click()
    await expect(can(2).getByRole('listitem')).toHaveText([/^Answers, /, /^Does not call tools\. It answered, and did not call the tool/, /^Does not keep to a shape\. The answer was not one JSON value/, /^Sends all its words at once\. /, /^Does not read pictures\. It did not find the number/])
    await expectAccessible(page)
    expect((await saved()).models[0].test.lines).toHaveLength(5)
    await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
    await expect(page.getByText('Kann 1 von 5')).toBeVisible()
    await expect(page.getByText('Ruft keine Werkzeuge auf.')).toBeVisible()
    await expectAccessible(page)
  } finally {
    await bench.tell('models', { at: 'bedrock' })
  }
})

test('the models of a search are tested as well', async ({ context, bench }) => {
  const { page, saved } = await open(bench, context, 'papyrus', { roles: ['operator'] })
  const card = role(page, 'embedding')
  await card.getByRole('button', { name: 'Test' }).click()
  await hears(page, 'The test is over: 1 of 1 is good.')
  await expect(row(page, 1, 'embedding')).toContainText(/\d\.\d s, works/)
  await card.getByText('Can do 1 of 1').click()
  await expect(card.getByText(/^Makes vectors, /)).toContainText('It makes vectors of 256 numbers. A question and its answer in another language have the likeness')
  await expectAccessible(page)
  expect((await saved('embedding')).models[0].test).toMatchObject({ problem: null, lines: [{ question: 'vectors', state: 'yes' }] })
})

test('whether a model takes pictures is said of the model and not of its place', async ({ context, bench }) => {
  const { page, saved } = await open(bench, context, 'tinder')
  const { models: [{ model }] } = await saved()
  await role(page).getByRole('button', { name: 'Add a model' }).click()
  await dialog(page).getByRole('combobox', { name: 'Connection' }).selectOption({ label: await dialog(page).getByRole('option', { name: /^in-our-network:/ }).innerText() })
  await dialog(page).getByLabel('Name of the model').fill('that-sees')
  await dialog(page).getByRole('combobox', { name: 'Pictures' }).selectOption('It takes pictures')
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('1')
  await dialog(page).getByRole('textbox', { name: 'What it writes' }).fill('2')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  await handle(page, 2).press('ArrowUp')
  await expect(order(page)).toHaveText([/^that-sees/, new RegExp(`^${model}`)])
  await save(page, 'It reads letters')
  expect(await saved()).toMatchObject({ models: [{ model: 'that-sees', sees: { pictures: true, from: 'settings' } }, { model }], setting: { value: { model: 'that-sees', sees: true, next: [{ model }] } } })
  // it goes down, and takes its word along
  await handle(page, 1).press('ArrowDown')
  await save(page, 'The other one first')
  const { setting: { value } } = await saved()
  expect(value).toMatchObject({ model, next: [{ model: 'that-sees', sees: true }] })
  expect(value).not.toHaveProperty('sees')
  await handle(page, 2).click()
  await expect(dialog(page).getByRole('combobox', { name: 'Pictures' })).toHaveValue('yes')
  await dialog(page).getByRole('combobox', { name: 'Pictures' }).selectOption('As the list of models says')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await save(page, 'Nobody has to say it')
  expect((await saved()).setting.value.next[0]).not.toHaveProperty('sees')
})

/** A model that answers and calls no tool, at the first place of the list, tested and not saved yet. */
async function muteFirst(page: Page): Promise<void> {
  await role(page).getByRole('button', { name: 'Add a model' }).click()
  await dialog(page).getByRole('combobox', { name: 'Connection' }).selectOption({ label: await dialog(page).getByRole('option', { name: /^azure:/ }).innerText() })
  await dialog(page).getByLabel('Name of the model').fill('mute')
  await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('1')
  await dialog(page).getByRole('textbox', { name: 'What it writes' }).fill('2')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  await handle(page, 4).press('Home')
  await expect(order(page).first()).toHaveText(/^mute/)
  await role(page).getByRole('button', { name: 'Test all' }).click()
  await hears(page, 'The tests are over: 3 of 4 are good.')
}
const doubt = (page: Page) => dialog(page).getByRole('alert')
const KNOWN = 'I know this, and want the change all the same.'

test('a model that calls no tools gets the role of agents with tools only after “I know this”, and going back to it asks again', async ({ context, bench }) => {
  await bench.tell('models', { at: 'azure/mute', plan: { kind: 'text', text: ['ready'] } })
  await bench.tell('testedBookings', { area: 'whistle', models: ['large'] })
  const { page, saved } = await open(bench, context, 'whistle')
  await muteFirst(page)
  await role(page).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill('Cheaper')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(doubt(page)).toContainText('The model calls no tools, and agents with this role need them.')
  await expect(doubt(page)).toContainText(/"mute" on "azure" did not call the tool of its test on .* cannot do the work without calling them: .*"refund-booker" of bookings/)
  await expectAccessible(page)
  // pressing again without a word changes nothing
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(doubt(page)).toContainText('The model calls no tools')
  expect((await saved()).models[0].model).toBe('large')
  await dialog(page).getByLabel(KNOWN).focus()
  await page.keyboard.press('Space')
  await expect(dialog(page).getByLabel(KNOWN)).toBeChecked()
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'Saved.')
  expect((await saved()).models[0].model).toBe('mute')
  await row(page, 1).getByText(/^Not for every agent/).click()
  await expect(row(page, 1)).toContainText(/refund-booker \(bookings\).* have tools, and this model called none in its test\./)
  await expectAccessible(page)

  // it is taken off again, and whoever goes back to it reads the same
  const change = (await saved()).setting.change.number
  await handle(page, 1).press('End')
  await save(page, 'It could not work')
  await page.goto(`${bench.address}/areas/whistle/changes/${change}`)
  await main(page).getByRole('button', { name: 'Go back to this' }).click()
  await dialog(page).getByLabel(REASON).fill('Once more')
  await dialog(page).getByRole('button', { name: 'Take this value again' }).click()
  await expect(doubt(page)).toContainText('The model calls no tools')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect((await saved()).models[0].model).toBe('large')
})

test('where two people have to agree, the second one reads it too, in German', async ({ context, browser, bench }) => {
  await bench.tell('models', { at: 'azure/mute', plan: { kind: 'text', text: ['ready'] } })
  await bench.tell('testedBookings', { area: 'chime', models: ['large'] })
  const { page, saved } = await open(bench, context, 'chime')
  await muteFirst(page)
  await role(page).getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill('Cheaper')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await dialog(page).getByLabel(KNOWN).check()
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  const another = await browser.newContext()
  try {
    const second = await open(bench, another, 'chime', { name: 'Ada Second' })
    await second.page.goto(`${bench.address}/areas/chime/changes`)
    await second.page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
    await main(second.page).getByRole('button', { name: 'Zustimmen' }).click()
    await dialog(second.page).getByRole('button', { name: 'Jetzt zustimmen' }).click()
    await expect(doubt(second.page)).toContainText('Das Modell ruft keine Werkzeuge auf, und Agenten mit dieser Rolle brauchen sie.')
    await expectAccessible(second.page)
    expect((await saved()).models[0].model).toBe('large')
    await dialog(second.page).getByLabel('Ich weiß das und möchte die Änderung trotzdem.').check()
    await dialog(second.page).getByRole('button', { name: 'Jetzt zustimmen' }).click()
    await expect(dialog(second.page)).toHaveCount(0)
    expect((await saved()).models[0].model).toBe('mute')
  } finally {
    await another.close()
  }
})

const usedBy = (page: Page) => role(page).getByRole('region', { name: 'Used by' })

test('after a change of the model the page says whose tests have to run again, starts them, and says how they ended', async ({ context, browser, bench }) => {
  await bench.tell('testedBookings', { area: 'trivet', models: ['large'] })
  let me = { id: '', name: 'Adam Admin' }
  const studio = await studioOfModels(context, 'trivet', () => me)
  const { page, id } = await open(bench, context, 'trivet')
  me = { ...me, id }
  await expect(usedBy(page)).toContainText(/Bookings 1\.0\.\d+/)
  await expect(usedBy(page)).toContainText(/Tested on \d+ \w+ 20\d\d with this model and these values\./)
  await expect(usedBy(page).getByRole('button', { name: 'Run the tests again' })).toHaveCount(0)
  await usedBy(page).getByText('7 agents').click()
  await expect(usedBy(page).getByRole('listitem').filter({ hasText: /^Reader number/ })).toHaveCount(5)

  await role(page).getByRole('slider', { name: /^Temperature/ }).press('ArrowRight')
  await save(page, 'Warmer')
  await expect(usedBy(page)).toContainText('this model worked with other values.')
  await handle(page, 3).press('Home')
  await save(page, 'The cheap one first')
  await expect(usedBy(page)).toContainText(/Its tests have to run again: on .* they ran with large\./)
  await expect(usedBy(page)).toContainText('What is active now goes on working. The next release needs tests with the model that stands here.')
  await expectAccessible(page)

  // with the keyboard alone, and what is not saved is named
  await role(page).getByRole('slider', { name: /^Temperature/ }).press('ArrowRight')
  await usedBy(page).getByRole('button', { name: 'Run the tests again' }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Your changes on this page are not saved yet, so the tests run without them.')
  await expect(dialog(page)).toContainText('They run in the area for tests “Sandbox”.')
  await expect(dialog(page)).toContainText('which costs money')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(usedBy(page).getByRole('button', { name: 'Run the tests again' })).toBeFocused()
  expect(studio.asked).toEqual([])
  await role(page).getByRole('button', { name: 'Throw the change away' }).click()

  await usedBy(page).getByRole('button', { name: 'Run the tests again' }).press('Enter')
  await expect(dialog(page)).not.toContainText('are not saved yet')
  await dialog(page).getByRole('button', { name: 'Run the tests' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The tests are started.')
  await expect(usedBy(page).getByRole('heading', { name: 'Used by' })).toBeFocused()
  expect(studio.asked).toEqual([{ package: 'bookings', place: 'sandbox' }])
  await expect(usedBy(page)).toContainText(/Adam Admin started the tests on .*They begin in a moment\./)
  await expect(usedBy(page).getByRole('button', { name: 'Run the tests again' })).toHaveCount(0)

  // it comes to the page by itself, sooner than usual
  become(studio, { state: 'running' })
  await expect(usedBy(page)).toContainText('The tests run in “Sandbox”.', { timeout: 15_000 })
  become(studio, { state: 'passed', endedAt: new Date().toISOString(), version: '2.0.0', tests: 12, right: 12, asNow: true, sameFiles: false, older: false })
  await expect(usedBy(page)).toContainText('12 of 12 are right. They ran with version 2.0.0 of the project: release it in Studio, then make it active here.', { timeout: 15_000 })
  await expect(usedBy(page)).not.toContainText('have to run again')
  await expect(usedBy(page)).not.toContainText('The next release needs tests')
  await expect(usedBy(page).getByRole('button', { name: 'Run the tests again' })).toHaveCount(0)
  await expectAccessible(page)
  // nobody released them, and a later version became active in between: they say nothing about that one, and can run again
  become(studio, { version: '1.0.0', older: true })
  await page.reload()
  await expect(usedBy(page)).toContainText('with version 1.0.0 of the project, which is older than the active one.')
  await expect(usedBy(page)).toContainText('have to run again')
  await expect(usedBy(page).getByRole('button', { name: 'Run the tests again' })).toBeVisible()

  // another administrator of an area without tests, an auditor who only looks
  studio.last = null
  studio.tests = { studio: 'on', places: [] }
  await page.reload()
  await expect(usedBy(page)).toContainText('you need to be an operator or an administrator of an area for tests')
  await expect(usedBy(page).getByRole('button')).toHaveCount(0)
  const others = await browser.newContext()
  await studioOfModels(others, 'trivet', () => me)
  const auditor = await open(bench, others, 'trivet', { name: 'Olga', roles: ['auditor'] })
  await expect(usedBy(auditor.page)).toContainText('Its tests have to run again')
  await expect(usedBy(auditor.page).getByRole('button')).toHaveCount(0)
  expect((await auditor.api('POST', 'models/release-tests', { package: 'bookings', place: 'sandbox' })).status()).toBe(403)
  await others.close()
})

test.describe('the whole way: a new provider with a key, its test, the role “main”, and whose tests have to run again', () => {
  const provider = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
  for (const [area, name, model, price, says] of [
    ['gimlet', 'azure-new', 'large-2', ['4.25', '17'], /USD\s4\.25\sin, 17\.00\sout \(changed by hand, \d{1,2} \w+ \d{4}\)/],
    // a name as long as it may be, and a model that costs nothing
    ['burin', `eu-${'x'.repeat(56)}-1`, 'modèle-ø.v2:🧾', ['0', '0'], /costs nothing \(changed by hand, \d{1,2} \w+ \d{4}\)/],
  ] as const)
    test(`with “${model}”, by the keyboard alone and in a browser that knows nothing yet`, async ({ context, bench }) => {
      const { address, key } = await bench.tell('cloud')
      await bench.tell('testedBookings', { area, models: ['large'] })
      const answers: string[] = []
      const { page, saved } = await open(bench, context, area)
      page.on('response', async (response) => void (response.url().includes('/api/') && answers.push(await response.text().catch(() => ''))))
      await main(page).getByRole('link', { name: '+ Add a provider' }).press('Enter')
      await main(page).getByRole('button', { name: 'Fill it in by hand' }).press('Enter')
      await dialog(page).getByLabel('Name', { exact: true }).fill(name)
      await dialog(page).getByLabel('Address', { exact: true }).fill(address)
      await dialog(page).getByRole('radio', { name: 'Key', exact: true }).press('Space')
      await dialog(page).getByLabel('Key, never shown again').fill(key)
      await dialog(page).getByLabel('Model to test it with').fill(model)
      await dialog(page).getByLabel(REASON).fill('The new contract')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toHaveCount(0)
      await expect(provider(page, name)).toContainText(/1 deployment/)
      await hears(page, 'The test is over: 1 of 1 is good.')

      await role(page).getByRole('button', { name: 'Add a model' }).press('Enter')
      await dialog(page).getByRole('combobox', { name: 'Connection' }).selectOption({ label: await dialog(page).getByRole('option', { name: new RegExp(`^${name}:`) }).innerText() })
      await dialog(page).getByLabel('Name of the model').fill(model)
      await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill(price[0])
      await dialog(page).getByRole('textbox', { name: 'What it writes' }).fill(price[1])
      await dialog(page).getByRole('button', { name: 'Take it over' }).press('Enter')
      await expect(row(page, 4)).toContainText('(not saved yet)')
      await handle(page, 4).press('Home')
      await expect(handle(page, 1)).toBeFocused()
      // the provider was tested without the temperature of this role
      await expect(row(page, 1)).toContainText('Not tested')
      await role(page).getByRole('button', { name: 'Test all' }).press('Enter')
      await expect(row(page, 1)).toContainText('Can do 5 of 5', { timeout: 20_000 })
      await save(page, 'It is the first one now')
      await expect(row(page, 1)).toContainText(model)
      await expect(row(page, 1).getByText(says)).toBeVisible()
      await expect(usedBy(page)).toContainText(/Its tests have to run again: on .* they ran with large\./)
      expect((await saved()).models[0]).toMatchObject({ connection: name, model, staysOut: null, test: { problem: null } })
      // nowhere in what the page got does the key stand
      expect(answers.length).toBeGreaterThan(3)
      expect(answers.join('\n')).not.toContain(key)

      // another tab and a reload show the same
      const other = await context.newPage()
      await other.goto(page.url())
      await page.reload()
      for (const each of [page, other]) {
        await expect(row(each, 1)).toContainText(model)
        await expect(usedBy(each)).toContainText('Its tests have to run again')
        await fits(each)
      }
      await expectAccessible(page)
    })
})

test('where this Runtime runs no tests for Studio the page says so; and why the tests did not start, or did not run, has its words in German too', async ({ context, bench }) => {
  await bench.tell('testedBookings', { area: 'billet', models: ['large'] })
  const { page: real } = await open(bench, context, 'billet')
  await handle(real, 3).press('Home')
  await save(real, 'The cheap one first')
  // this Runtime takes no tests from Studio
  await expect(usedBy(real)).toContainText('they ran with large.')
  await expect(usedBy(real)).toContainText('This Runtime runs no tests for Studio. Start them in Studio, on another Runtime.')
  await expect(usedBy(real).getByRole('button')).toHaveCount(0)
  await expectAccessible(real)
  await real.close()

  const studio = await studioOfModels(context, 'billet', () => ({ id: 'somebody', name: 'Zoë 🧾 <b>' }))
  studio.tests.places.push({ id: 'second', name: `Zweiter ${'Donaudampfschifffahrt'.repeat(4)}` })
  const { page } = await open(bench, context, 'billet')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const block = role(page, 'main').or(main(page).getByRole('region', { name: 'Rolle „main“' })).getByRole('region', { name: 'Wer damit arbeitet' })
  await expect(block).toContainText('Die Tests müssen noch einmal laufen: Am')
  await block.getByRole('button', { name: 'Tests noch einmal laufen lassen' }).click()
  await dialog(page).getByRole('combobox', { name: 'In welchem Bereich für Tests' }).selectOption('second')
  for (const [reason, words] of [
    ['tests_running', 'Die Tests dieses Pakets laufen schon.'],
    ['package_unknown', 'Kein Projekt in Studio hat dieses Paket.'],
    ['no_place', 'Studio kann die Tests dort nicht ausführen.'],
    ['studio_away', 'Studio antwortet nicht.'],
    ['studio_too_old', 'Dieses Studio ist zu alt'],
  ] as const) {
    studio.refuses = { reason, message: 'The Runtime <b>belongs</b> to another unit.' }
    await dialog(page).getByRole('button', { name: 'Tests starten' }).click()
    await expect(dialog(page).getByRole('alert')).toContainText(words)
  }
  await fits(page)
  await expectAccessible(page)
  // the choice is still there
  studio.refuses = null
  await dialog(page).getByRole('button', { name: 'Tests starten' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(studio.asked.at(-1)).toEqual({ package: 'bookings', place: 'second' })
  become(studio, { state: 'not_run', endedAt: new Date().toISOString(), why: 'could_not_run', message: 'The login may not make a <b>database</b>.' })
  await page.reload()
  await expect(block).toContainText(/Die Tests vom .* sind nicht gelaufen\. The login may not make a <b>database<\/b>\./)
  await expect(block.getByText('The login may not')).toHaveAttribute('lang', 'en')
  become(studio, { state: 'failed', why: null, message: null, version: '2.0.0', tests: 12, right: 9, asNow: true, sameFiles: false, older: false })
  await page.reload()
  await expect(block).toContainText('9 von 12 sind richtig. Der Bericht in Studio sagt, warum.')
  await expect(block.getByRole('button', { name: 'Tests noch einmal laufen lassen' })).toBeVisible()

  // long names, a thousand packages, a phone
  const name = `Überweisungen <b>مراجعة</b> 🧾 ${'Donaudampfschifffahrt'.repeat(8)}`
  const agents = Array.from({ length: 40 }, (_, at) => ({ id: `agent-${at}`, title: `${at} ${name}` }))
  studio.usedBy = Array.from({ length: 1000 }, (_, at) => ({ package: `package-${at}`, title: `${at} ${name}`, version: `1.0.${at}-${'x'.repeat(100)}`, agents, moreAgents: true, tests: { at: new Date().toISOString(), again: at === 999 ? { why: 'other_model', was: name, message: null } : null, last: null } }))
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.reload()
    await expect(block.locator(':scope > ul > li')).toHaveCount(10)
    // what has to be done stands first
    await expect(block.locator(':scope > ul > li').first()).toContainText('999 Überweisungen <b>')
    await block.getByText('Mehr als 40 Agenten').first().click()
    await fits(page)
    await expectAccessible(page)
  }
  await block.getByRole('button', { name: '990 weitere zeigen' }).click()
  await expect(block.locator(':scope > ul > li')).toHaveCount(20)
})

test('who may see it and who may change it, asked of the page and of the routes', async ({ context, browser, bench }) => {
  await bench.asWritten('loom')
  const { page, api } = await open(bench, context, 'loom')
  // the area has the part "models" and not the part "settings"
  await expect(main(page)).toContainText('an administrator turns the part “Changing settings” on, on the page “New parts”.')
  await expect(main(page).getByRole('link', { name: 'New parts', exact: true })).toBeVisible()
  await expect(page.getByText('To change them here')).toHaveCount(1)
  await expect(handle(page, 1)).toHaveCount(0)
  await expect(role(page)).toContainText(/Temperature\s*0\.2/)
  await expectAccessible(page)
  expect((await api('PUT', 'settings/models.main', { value: {}, replaces: null, reason: 'x' })).status()).toBe(404)
  const test = { connection: 'azure', model: 'large', thinking: 'off', temperature: 0.2 }
  for (const [roles, sees, tests] of [[['auditor'], 200, 403], [['builder'], 200, 403], [['operator'], 200, 200], [['approver'], 403, 403]] as const) {
    const others = await browser.newContext()
    const { page, api } = await open(bench, others, 'loom', { name: `Somebody as ${roles[0]}`, roles: [...roles] })
    expect([roles[0], (await api('GET', 'models')).status(), (await api('POST', 'models/test', test)).status()]).toEqual([roles[0], sees, tests])
    await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Models' })).toHaveCount(sees === 200 ? 1 : 0)
    if (sees === 200) await expect(role(page).getByRole('button', { name: 'Test all' })).toHaveCount(tests === 200 ? 1 : 0)
    if (sees === 200) await expect(main(page)).not.toContainText('To change them here')
    await others.close()
  }
  // somebody of another area gets no hint that there is this one
  const strangers = await browser.newContext()
  const stranger = await open(bench, strangers, 'loom', { name: 'Gina Globex', roles: [] })
  expect([(await stranger.api('GET', 'models')).status(), (await stranger.api('POST', 'models/test', test)).status()]).toEqual([404, 404])
  await strangers.close()
})

test('a role that the settings file has locked, one that waits for a second administrator, and an area without any model', async ({ context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lathe: ['administrator'], mint: ['administrator'], spindle: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/lathe/models`)
  await expect(role(page)).toContainText('Fixed in the settings file. No page can change it.')
  await expect(handle(page, 1)).toHaveCount(0)

  await page.goto(`${bench.address}/areas/mint/models`)
  await handle(page, 1).press('ArrowDown')
  await save(page, 'For the next quarter')
  await hears(page, 'It waits for another administrator.')
  await expect(role(page)).toContainText('A change of Adam Admin waits for another administrator.')
  await expect(role(page)).toContainText('Reason: For the next quarter')
  // until then the old order holds, and nobody works on it
  await expect(order(page)).toHaveText([...LIST])
  await expect(handle(page, 1)).toHaveCount(0)
  await expectAccessible(page)
  await role(page).getByRole('link', { name: 'To the settings of the area' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Changes' })).toBeFocused()

  await page.goto(`${bench.address}/areas/spindle/models`)
  await expect(role(page)).toContainText('No model plays this role yet.')
  await expect(role(page).getByRole('button', { name: /^Test/ })).toHaveCount(0)
  await expectAccessible(page)
  await role(page).getByRole('button', { name: 'Add the first model' }).click()
  await dialog(page).getByRole('combobox', { name: 'Connection' }).selectOption({ label: await dialog(page).getByRole('option', { name: /^bedrock:/ }).innerText() })
  await dialog(page).getByLabel('Name of the model').fill('large')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await save(page, 'The first one')
  await expect(row(page, 1)).toContainText('First')
  await role(page).getByRole('button', { name: 'Test', exact: true }).click()
  await expect(row(page, 1)).toContainText('tools work')
})

test('a thousand roles: the page is there within a second, and one is found by the name of its model', { tag: '@speed' }, async ({ context, bench }) => {
  const { page } = await open(bench, context, 'hammer')
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto(`${bench.address}/areas/hammer/overview`)
    const link = page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Models' })
    await expect(main(page)).toContainText('What is looked for in texts')
    const began = performance.now()
    await link.click()
    await seen(order(page).first())
    times.push(performance.now() - began)
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${Math.round(p95)} ms` })
  expect(p95).toBeLessThan(1000)
  await expect(main(page).getByRole('region', { name: /^Role/ })).toHaveCount(20)
  await main(page).getByRole('button', { name: 'Show 980 more roles' }).waitFor()
  await main(page).getByRole('searchbox').fill('MEDIUM-777 role')
  await page.keyboard.press('Enter')
  await expect(role(page, 'role-0777')).toBeVisible()
  await expect(main(page).getByRole('region', { name: /^Role/ })).toHaveCount(1)
  await expect(page).toHaveURL(/search=MEDIUM-777\+role$/)
  await main(page).getByRole('searchbox').fill('nobody has this')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('No role, no model and no provider fits this search.')
})

test('light and dark, in both languages, on every width: nothing is wider than the page, and all of it can be read', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'forge')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByRole('heading', { level: 1, name: 'Modelle' })).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    // 640: as a window of 1280 at a zoom of 200 %
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      if (width === 1280 || width === 320) await expectAccessible(page)
    }
    await main(page).getByRole('button', { name: /Einzelheiten von/ }).first().click()
    await expect(dialog(page)).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  }
})
