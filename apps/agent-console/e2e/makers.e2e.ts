/** The page "Add a provider" (BLD-1, #2200): the makers of models that are ready to choose, with nothing but a key. */
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const part = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const models = (page: Page) => part(page, 'Its models')
const row = (page: Page, model: string) => models(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name: model }) })
const card = (page: Page, name: string) => main(page).getByRole('list', { name: 'Makers of models' }).getByRole('button', { name })
/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    // 640: as a window of 1280 at a zoom of 200 %
    for (const width of [1440, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      if (width === 1440 || width === 320) await expectAccessible(page)
    }
  }
  await page.setViewportSize(before)
}
async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'], at = 'models/add' }: { name?: string; roles?: string[]; at?: string } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${at}`)
  const api = (method: string, path: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  return { page, id, api }
}
const connections = async (api: Awaited<ReturnType<typeof open>>['api']): Promise<any[]> => (await (await api('GET', 'models')).json()).connections

test('Groq with nothing but a key: it says what it can, gives its models, passes the test, and one of them comes into a role', async ({ context, bench }) => {
  await listen(context)
  const { key } = await bench.tell('maker', { maker: 'groq' })
  const { page, api } = await open(bench, context, 'minting', { at: 'models' })
  await main(page).getByRole('link', { name: '+ Add a provider' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Add a provider' })).toBeFocused()
  await expect(main(page).getByRole('list', { name: 'Makers of models' }).getByRole('listitem')).toHaveCount(8)
  await card(page, 'Groq').click()
  await expect(card(page, 'Groq')).toHaveAttribute('aria-pressed', 'true')
  const form = part(page, 'Groq')
  await expect(form.getByLabel('Address')).toHaveValue('https://api.groq.com/openai/v1')
  await expect(form.getByRole('link', { name: 'where do I find it?' })).toHaveAttribute('href', 'https://console.groq.com/keys')
  const can = form.getByRole('table', { name: 'What it can' })
  await expect(can).toContainText('Into: the United States and other countries.')
  await expect(can.getByRole('link', { name: 'what the maker says' })).toHaveCount(3)
  await expect(can).toContainText('read on 31 Dec 2026')
  await expect(form).toContainText('So far this was tried with a made-up copy of this maker')

  // without a key nothing is asked, and the keyboard goes to it
  await form.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(form.getByLabel('Key', { exact: true })).toBeFocused()
  await expect(form).toContainText('This is missing.')
  await form.getByLabel('Key', { exact: true }).fill(key)
  await form.getByRole('button', { name: 'Test', exact: true }).press('Enter')
  // the cheapest one that calls tools answers for all of them
  await expect(row(page, 'openai/gpt-oss-20b')).toContainText('4 of 5: no picture')
  await expect(models(page)).toContainText('sizes and prices from ours of 31 Dec 2026')
  await expect(row(page, 'openai/gpt-oss-120b')).toContainText('131,072')
  await expect(row(page, 'openai/gpt-oss-120b').getByRole('button', { name: 'Test openai/gpt-oss-120b' })).toBeVisible()
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text).join(' ')).toContain('The test of openai/gpt-oss-20b is over: 4 of 5.')
  await looksRight(page)

  await form.getByRole('button', { name: 'Add this provider' }).click()
  await expect(dialog(page).getByLabel('Name', { exact: true })).toHaveValue('groq')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('We have a contract with them')
  await dialog(page).getByRole('button', { name: 'Add it' }).click()
  // the page of its models has what was tested before it was saved
  await expect(page.getByRole('heading', { level: 1, name: 'Models of groq' })).toBeFocused()
  await expect(row(page, 'openai/gpt-oss-20b')).toContainText('4 of 5: no picture')
  expect((await connections(api)).find(({ name }) => name === 'groq')).toMatchObject({ kind: 'openai-compatible', at: 'api.groq.com', key: 'kept', change: { reason: 'We have a contract with them' } })
  await settled(page)
  await looksRight(page)
  // the answer gets lost, and what was there stays
  await page.route('**/models/connections/groq/look', (route) => route.abort(), { times: 1 })
  await models(page).getByRole('button', { name: 'Ask for the list again' }).click()
  await expect(models(page).getByRole('alert')).toContainText('No answer came.')
  await expect(row(page, 'openai/gpt-oss-20b')).toContainText('4 of 5: no picture')
  await models(page).getByRole('button', { name: 'Ask for the list again' }).click()
  await expect(models(page).getByRole('alert')).toHaveCount(0)

  await row(page, 'openai/gpt-oss-20b').getByRole('button', { name: 'Choose openai/gpt-oss-20b' }).click()
  await dialog(page).getByLabel('Role').selectOption('main')
  await dialog(page).getByRole('radio', { name: /^It steps in/ }).check()
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeVisible()
  await expect(part(page, 'Role “main”')).toContainText('openai/gpt-oss-20b')
  // the key is in no address and in no text of the page
  expect(page.url()).not.toContain(key)
  expect(await page.content()).not.toContain(key)
})

test('what the organisation does not allow is said before anybody types a key, and the routes refuse it too', async ({ context, bench }) => {
  const { key } = await bench.tell('maker', { maker: 'deepseek' })
  const { page, api } = await open(bench, context, 'minting', { at: 'models/add' })
  await bench.tell('rules', { number: 21, isTaken: true, rules: { models: { notFrom: ['groq'], notIn: ['china'] } } })
  try {
    await page.reload()
    await expect(card(page, 'Groq')).toContainText('Not allowed here')
    await expect(card(page, 'DeepSeek')).toContainText('Not allowed here')
    await expect(card(page, 'xAI')).not.toContainText('Not allowed here')
    await card(page, 'DeepSeek').click()
    const form = part(page, 'DeepSeek')
    await expect(form).toContainText('Your organization does not allow DeepSeek at this address. Do not enter a key.')
    await expect(form).toContainText('China')
    await expect(form.getByLabel('Key', { exact: true })).toHaveCount(0)
    await expect(form.getByRole('button', { name: 'Test', exact: true })).toHaveCount(0)
    await expect(form).not.toContainText('real account')
    await expect(models(page)).toHaveCount(0)
    await looksRight(page)
    const value = { kind: 'openai-compatible', maker: 'deepseek', address: 'https://api.deepseek.com', key: 'stored' }
    const looked = await api('POST', 'models/look', { name: 'deep', value, keys: { key } })
    expect(await looked.json()).toMatchObject({ state: 'not_allowed', models: [] })
    const tried = await api('POST', 'models/try-unsaved', { name: 'deep', value, keys: { key }, chosen: { model: 'deepseek-v4-flash' } })
    expect(await tried.json()).toMatchObject({ state: 'not_allowed', lines: [] })
    const saved = await api('PUT', 'models/connections/deep', { value, keys: { key }, replaces: null, reason: 'All the same' })
    expect(saved.ok()).toBe(false)
    // the same models at an address that is allowed: another maker is as before
    await card(page, 'xAI').click()
    await expect(part(page, 'xAI').getByLabel('Key', { exact: true })).toBeVisible()
  } finally {
    await bench.tell('endRules')
  }
  await expect(async () => {
    await page.reload()
    await expect(main(page)).not.toContainText('Not allowed here', { timeout: 1000 })
  }).toPass()
})

test('a wrong key, a maker that answers with an error, and a line that breaks: one sentence, and what was typed is still there', async ({ context, bench }) => {
  const { key } = await bench.tell('maker', { maker: 'xai' })
  const { page, api } = await open(bench, context, 'assaying', { at: 'models/add?maker=xai' })
  const form = part(page, 'xAI')
  const keyField = form.getByLabel('Key', { exact: true })
  const testNow = form.getByRole('button', { name: 'Test', exact: true })
  await keyField.fill('sk-of-somebody-else-1234567890')
  await testNow.click()
  await expect(form.getByRole('alert')).toContainText(/key|sign/i)
  await expect(keyField).toHaveValue('sk-of-somebody-else-1234567890')
  await expect(main(page)).not.toContainText('sk-of-somebody-else')
  await looksRight(page)

  await keyField.fill(key)
  await expect(form.getByRole('alert')).toHaveCount(0)
  const look = '**/api/v1/areas/assaying/models/look'
  await page.route(look, (route) => route.abort(), { times: 1 })
  await testNow.click()
  await expect(form.getByRole('alert')).toContainText('No answer came. Nothing was saved. Press the button again: that does no harm.')
  await page.route(look, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'r-1' } } }), { times: 1 })
  await testNow.click()
  await expect(form.getByRole('alert')).not.toContainText('No answer came.')
  await expect(form.getByRole('alert')).not.toBeEmpty()
  await expect(keyField).toHaveValue(key)

  // slow: a waiting state, and a second press does nothing
  let asked = 0
  await page.route(look, async (route) => {
    asked += 1
    await new Promise((done) => setTimeout(done, 1500))
    await route.fallback()
  })
  await testNow.press('Enter')
  await expect(models(page)).toContainText('Asks xAI which models it has.')
  await expect(models(page)).toHaveAttribute('aria-busy', 'true')
  await expect(testNow).toBeDisabled()
  await expect(models(page).getByRole('row')).not.toHaveCount(0)
  expect(asked).toBe(1)
  // the answer of one test gets lost, and the same press once more does it
  const name = (await bench.tell('maker', { maker: 'xai' })).models[0]!
  await expect(models(page)).not.toContainText('Is being tested')
  await page.route('**/api/v1/areas/assaying/models/try-unsaved', (route) => route.abort(), { times: 1 })
  await row(page, name).getByRole('button').first().click()
  await expect(row(page, name)).toContainText('No answer came.')
  await row(page, name).getByRole('button', { name: `Test again: ${name}` }).press('Enter')
  await expect(row(page, name)).toContainText(/\d of 5/)
  // nothing of all this was saved
  expect((await connections(api)).filter(({ at }) => at === 'api.grok.com')).toEqual([])
})

test('a maker without a list, and a model with a slash that somebody types', async ({ context, bench }) => {
  const { key, models: names } = await bench.tell('maker', { maker: 'together', list: { status: 404 } })
  try {
    const { page } = await open(bench, context, 'assaying', { at: 'models/add?maker=together' })
    const form = part(page, 'Together')
    await expect(form.getByRole('radio', { name: 'Together' })).toBeChecked()
    await form.getByLabel('Key', { exact: true }).fill(key)
    await form.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(models(page)).toContainText('gives no list at this address')
    await expect(models(page).getByRole('row').nth(1)).toBeVisible()
    const odd = `${names[0]!.split('/')[0]}/Ünïcode-<b>${'x'.repeat(170)}</b>-نموذج-🧾`
    await models(page).getByLabel('Another model, by its name').fill(odd)
    await page.keyboard.press('Enter')
    await expect(models(page)).toContainText(odd)
    await models(page).getByRole('button', { name: `Test ${inItsPlace(odd)}` }).click()
    await expect(models(page)).toContainText(/does not exist|not know|no model/i)
    await looksRight(page)
  } finally {
    await bench.tell('maker', { maker: 'together', list: {} })
  }
})

test('a maker with more than a thousand models: under a second, with a search', { tag: '@speed' }, async ({ context, bench }) => {
  const { key } = await bench.tell('maker', { maker: 'openrouter', list: { more: 1000 } })
  try {
    const { page } = await open(bench, context, 'assaying', { at: 'models/add?maker=openrouter' })
    const form = part(page, 'OpenRouter')
    await form.getByLabel('Key', { exact: true }).fill(key)
    let answered = 0
    page.on('response', (response) => void (response.url().endsWith('/models/look') && (answered = Date.now())))
    await form.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(models(page).getByRole('row')).toHaveCount(21)
    expect(Date.now() - answered).toBeLessThan(1000)
    const search = models(page).getByLabel('Search the models')
    await search.fill('no-such-model-at-all')
    await expect(models(page)).toContainText('0 models')
    await expect(models(page)).toContainText('No model has this name.')
    await search.fill('')
    await models(page).getByRole('button', { name: /^Show/ }).click()
    await expect(models(page).getByRole('row')).toHaveCount(41)
    await looksRight(page)
  } finally {
    await bench.tell('maker', { maker: 'openrouter', list: {} })
  }
})

test('who may add a maker, asked of the page and of its routes', async ({ browser, bench }) => {
  const { key } = await bench.tell('maker', { maker: 'groq' })
  const value = { kind: 'openai-compatible', maker: 'groq', address: 'https://api.groq.com/openai/v1', key: 'stored' }
  const body = { name: 'groq-x', value, keys: { key } }
  for (const [roles, status] of [[['operator'], 403], [['builder'], 403], [['auditor'], 403], [['approver'], 403], [[], 404]] as const) {
    const context = await browser.newContext()
    const { page, api } = await open(bench, context, 'assaying', { name: 'Olivia Owner', roles: [...roles] })
    for (const [path, data] of [['models/look', body], ['models/try-unsaved', { ...body, chosen: { model: 'openai/gpt-oss-20b' } }], ['models/connections/own/look', {}]] as const)
      expect((await api('POST', path, data)).status(), `${roles[0]} ${path}`).toBe(status)
    if (status === 403 && roles[0] !== 'approver') await expect(main(page)).toContainText('Only an administrator of this area adds a provider.')
    await expect(main(page).getByLabel('Key', { exact: true })).toHaveCount(0)
    await context.close()
  }
})

test('two people have to agree: it waits, and nobody can use it before', async ({ context, bench }) => {
  const { key } = await bench.tell('maker', { maker: 'mistral' })
  const { page, api } = await open(bench, context, 'crucible', { at: 'models/add?maker=openai' })
  // the focus stays on the way that was chosen, also when the form is another one
  await part(page, 'OpenAI').getByRole('radio', { name: 'OpenAI' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(part(page, 'Mistral').getByRole('radio', { name: 'Mistral' })).toBeFocused()
  await part(page, 'Mistral').getByLabel('Key', { exact: true }).fill(key)
  await part(page, 'Mistral').getByRole('button', { name: 'Add this provider' }).click()
  const name = `mistral-${crypto.randomUUID().slice(0, 8)}`
  await expect(dialog(page)).toContainText('No model of it has passed a test yet.')
  await dialog(page).getByLabel('Name', { exact: true }).fill(name)
  await dialog(page).getByLabel(REASON).fill('Four eyes')
  await dialog(page).getByRole('button', { name: 'Add it' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeFocused()
  await expect(main(page)).toContainText(`“${name}” waits for another administrator.`)
  await expect(main(page)).toContainText('Adam Admin: Four eyes')
  expect((await connections(api)).find((one) => one.name === name)).toBeUndefined()
})

test('in German and with the keyboard alone, and another key makes the answers of the first one go away', async ({ context, bench }) => {
  const { key } = await bench.tell('maker', { maker: 'google-gemini' })
  const { page } = await open(bench, context, 'assaying')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const cards = main(page).getByRole('list').first()
  await cards.getByRole('button', { name: /^Google Gemini/ }).press('Enter')
  const form = main(page).getByRole('region', { name: 'Google Gemini' })
  await expect(form).toContainText('Was er kann')
  await form.locator('input[type=password]').fill(key)
  await form.getByRole('button', { name: 'Testen', exact: true }).press('Enter')
  await expect(main(page).getByText(/^5 von 5/)).toBeVisible()
  await looksRight(page)
  await form.locator('input[type=password]').press('End')
  await page.keyboard.type('x')
  await expect(main(page).getByText(/^5 von 5/)).toHaveCount(0)
})
