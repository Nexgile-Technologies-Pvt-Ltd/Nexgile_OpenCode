/** "Check everything" of a database, an index, a model and a service that looks at texts (RDY-4, docs/agents/check-a-connection.md), against made-up ones and a real PostgreSQL. */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { endProof, lastProof, PROVED, type Proved } from './support/checks.ts'
import { heardOn, listen } from './support/heard.ts'
import { looksRight } from './support/looks-right.ts'
import { walkTo } from './support/walk.ts'

const FOR_WORK = 'pyxis'
const [SHOP, HANDBOOKS, MODEL, SAFETY]: Proved[] = [['database', 'shop'], ['index', 'handbooks'], ['model', 'main'], ['cloud-check', 'content-safety']]

const main = (page: Page): Locator => page.getByRole('main')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const results = (page: Page): Locator => main(page).locator('[data-result]')
const result = (page: Page, name: string): Locator => main(page).locator(`[data-result="${name}"]`)
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const again = (page: Page): Locator => button(page, 'Check once more')
const pathOf = ([kind, name]: Proved, area = PROVED): string => `/areas/${area}/checks-of-everything/${kind}/${name}`
const title = (page: Page): Locator => page.getByRole('heading', { name: 'Check everything', level: 1 })

async function open(page: Page, bench: Bench, context: BrowserContext, one: Proved, { area = PROVED, name = 'Ada Admin' } = {}): Promise<void> {
  await bench.signInAs(context, name, { [area]: ['administrator'] })
  // another test may have left one at work
  if (area === PROVED) await endProof(bench, context, one)
  await page.goto(`${bench.address}${pathOf(one, area)}`)
  await expect(title(page)).toBeVisible()
}
/** The form of a new check, whether there was one before or not: another test may have had this one. */
async function toForm(page: Page): Promise<void> {
  await expect(again(page).or(button(page, 'Begin'))).toBeVisible()
  if (await again(page).isVisible()) await again(page).click()
  await expect(button(page, 'Begin')).toBeVisible()
}
const begin = (page: Page): Promise<void> => button(page, 'Begin').click()
const isOver = (page: Page, timeout = 90_000): Promise<void> => expect(again(page)).toBeVisible({ timeout })
async function saved(page: Page): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Save the report').click()])
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') }
}

test.beforeEach(async ({ bench }) => {
  await bench.tell('wholeProofs', { model: null, storeIsAway: null, isStoreSignInOver: false })
  await bench.tell('clouds', { status: null })
})

test('a model: from the list to its page, asked step by step, with our count of the tokens beside the invoice, in both languages', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [PROVED]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${PROVED}/checks-of-everything`)
  await expect(title(page)).toBeVisible()
  const list = main(page).locator('[data-proof]')
  // databases first, then the indexes, the models and the services, each by its name
  await expect(list.first()).toHaveAttribute('data-proof', 'database shop')
  await expect(main(page).locator('[data-proof="index handbooks"]')).toContainText('Qdrant')
  await looksRight(page)
  await main(page).locator('[data-proof="model main"]').getByRole('link').click()
  await expect(title(page)).toBeFocused()
  await expect(main(page)).toContainText('It gets made-up texts, and nothing of the company.')
  // no page of the navigation: it belongs to the connections
  await expect(page.getByRole('navigation', { name: 'Pages' }).locator('[aria-current=page]')).toHaveText('Connections')
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Check everything' })).toHaveCount(0)
  await toForm(page)
  await looksRight(page)
  await begin(page)
  await isOver(page)
  await expect(result(page, 'answer')).toContainText('works')
  await expect(result(page, 'picture')).toContainText('works')
  await expect(result(page, 'tokens')).toContainText(/ours [\d,]+, invoice [\d,]+/)
  await expect(result(page, 'too_long')).toContainText('not tried')
  await expect(main(page).getByRole('list', { name: 'How many of each' })).toContainText(/works \d/)
  await expect(main(page)).toContainText(/Checked on \d+ \w+ \d{4}|Tried on \d+ \w+ \d{4}/)
  await looksRight(page)

  const report = await saved(page)
  expect(report.name).toMatch(/^nexgile-check-anthropic-\d{4}-\d\d-\d\d\.md$/)
  for (const word of ['127.0.0.1', 'acme', 'Ada', PROVED]) expect(report.text).not.toContain(word)
  await expect(main(page)).toContainText('The browser has the file.')

  // what costs more is asked only when somebody says so
  await toForm(page)
  await main(page).getByRole('checkbox', { name: 'Also ask what costs more' }).check()
  await begin(page)
  await expect(result(page, 'too_long')).toContainText('works', { timeout: 90_000 })
  await isOver(page)
  await german(page)
  await expect(page.getByRole('heading', { name: 'Alles prüfen', level: 1 })).toBeVisible()
  await expect(result(page, 'tokens')).toContainText(/unsere [\d.]+, Rechnung [\d.]+/)
  await looksRight(page)

  // its day stands in the list, and beside the model itself
  await page.goto(`${bench.address}/areas/${PROVED}/checks-of-everything`)
  await expect(main(page).locator('[data-proof="model main"]')).toContainText(/\d{4}/)
  await page.goto(`${bench.address}/areas/${PROVED}/models`)
  await expect(main(page).getByRole('link', { name: 'Alles prüfen: good-model' })).toHaveAttribute('href', `/agents${pathOf(MODEL)}`)
  await looksRight(page)
})

test('an index: made only after its place is typed, filled with 10,000 parts, searched and taken away again', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [PROVED]: ['administrator'] })
  await endProof(bench, context, HANDBOOKS)
  // the page of the connection leads to it, and shows what came of the last one
  await page.goto(`${bench.address}/areas/${PROVED}/connections/all/handbooks`)
  const card = main(page).getByRole('region', { name: 'Check of everything' })
  await expect(card).toBeVisible()
  await looksRight(page)
  await card.getByRole('link').click()
  await expect(title(page)).toBeFocused()
  await toForm(page)
  const makes = main(page).getByRole('radio', { name: 'Make an index of its own' })
  await makes.check()
  const place = main(page).getByRole('textbox', { name: /^Address of the store/ })
  await begin(page)
  await expect(place).toBeFocused()
  await looksRight(page)
  await place.fill('another-place.test')
  await begin(page)
  await expect(place).toHaveAccessibleDescription(/That is not the address of this store\./)
  await expect(place).toBeFocused()
  await expect(place).toHaveValue('another-place.test')
  const { can } = await (await context.request.get(`${bench.address}/api/v1${pathOf(HANDBOOKS)}`)).json()
  await expect(main(page)).toContainText(can.place)
  await place.fill(can.place)
  await place.press('Enter')
  await isOver(page)
  await expect(result(page, 'many')).toContainText('10,000 parts')
  await expect(result(page, 'drop')).toContainText('works')
  await expect(results(page).filter({ hasText: 'not as it should be' })).toHaveCount(0)
  expect((await bench.tell('indexesThere', {})).there).toEqual([])
  expect((await saved(page)).text).not.toContain(can.place)
  await looksRight(page)
  await page.goto(`${bench.address}/areas/${PROVED}/connections/all/handbooks`)
  await expect(card.getByRole('list', { name: 'How many of each' })).toContainText(/works \d+/)
  await looksRight(page)
})

test('a database: read as it is, and with the tables that its administrator has made with the script of the page', async ({ page, context, bench }) => {
  await open(page, bench, context, SHOP)
  await toForm(page)
  await begin(page)
  await isOver(page)
  await expect(result(page, 'schema')).toContainText('not tried')
  await looksRight(page)

  await toForm(page)
  await main(page).getByRole('checkbox', { name: 'Also try with tables of the check' }).check()
  const { can } = await (await context.request.get(`${bench.address}/api/v1${pathOf(SHOP)}`)).json()
  await expect(main(page).getByRole('group', { name: /script/i }).first()).toContainText(can.script.schema)
  await looksRight(page)
  const schema = main(page).getByRole('textbox', { name: /^Name of the schema/ })
  await expect(schema).toHaveValue(can.script.schema)
  await schema.fill('Not a schema')
  await begin(page)
  await expect(schema).toBeFocused()
  await expect(schema).toHaveAccessibleDescription(/begins with a small letter/)
  await looksRight(page)
  await bench.tell('runInDatabase', { statements: can.script.make })
  await schema.fill(can.script.schema)
  await begin(page)
  await isOver(page)
  await expect(result(page, 'rows')).toContainText('100,000 rows')
  await expect(result(page, 'row_rights')).toContainText('works')
  await expect(results(page).filter({ hasText: /not tried|not as it should be/ })).toHaveCount(0)
  await looksRight(page)
  await german(page)
  await expect(result(page, 'rows')).toContainText('100.000 Zeilen')
  await looksRight(page)
  await bench.tell('runInDatabase', { statements: can.script.drop })
})

test('what is not as it should be stands first: a model that does not answer the question, and one that does not let us in', async ({ page, context, bench }) => {
  await listen(context)
  await open(page, bench, context, MODEL)
  await bench.tell('wholeProofs', { model: 'nonsense' })
  await toForm(page)
  await begin(page)
  await isOver(page)
  await expect(results(page).first()).toContainText('not as it should be')
  await expect(main(page)).toContainText(/\d+ (is|are) not as (it|they) should be|not as it should be \d+/)
  await expect.poll(async () => (await heardOn(page)).filter(({ text }) => /are not as they should be/.test(text)).length).toBeGreaterThan(0)
  await looksRight(page)
  await bench.tell('wholeProofs', { model: 'unknown_key' })
  await toForm(page)
  await begin(page)
  await isOver(page)
  await expect(results(page).filter({ hasText: 'works' })).toHaveCount(0)
  await looksRight(page)
  await german(page)
  await looksRight(page)
})

test('the sign-in to the store ends in the middle: the page names what is left, and takes it away with one press when it can', async ({ page, context, bench }) => {
  await open(page, bench, context, HANDBOOKS)
  await toForm(page)
  await main(page).getByRole('radio', { name: 'Make an index of its own' }).check()
  const { can } = await (await context.request.get(`${bench.address}/api/v1${pathOf(HANDBOOKS)}`)).json()
  await main(page).getByRole('textbox', { name: /^Address of the store/ }).fill(can.place)
  await begin(page)
  await expect.poll(async () => (await bench.tell('indexesThere', {})).there.length, { timeout: 30_000, intervals: [30] }).toBeGreaterThan(0)
  await bench.tell('wholeProofs', { isStoreSignInOver: true })
  const left = main(page).getByRole('region', { name: /left over there$/ })
  await expect(left.getByRole('listitem').first()).toContainText(/nexgile/, { timeout: 90_000 })
  await expect(button(page, 'Try again')).toBeVisible({ timeout: 90_000 })
  await looksRight(page)
  // whoever deletes it by hand has its name in the report too, which the check has made up, and nothing of where it is
  const report = (await saved(page)).text
  expect(report).toContain((await left.getByRole('listitem').first().textContent())!.trim())
  expect(report).not.toContain(can.place)
  await bench.tell('wholeProofs', { isStoreSignInOver: false })
  await button(page, 'Try again').click()
  await expect(left).toHaveCount(0, { timeout: 60_000 })
  expect((await bench.tell('indexesThere', {})).there).toEqual([])
  await looksRight(page)
})

test('Stop ends it after the question that is on its way, also from another tab and after a reload', async ({ page, context, bench }) => {
  await open(page, bench, context, SAFETY)
  await bench.tell('clouds', { status: null, slowMs: 600 })
  await toForm(page)
  await begin(page)
  await expect(main(page).getByRole('heading', { name: 'The check is at work' })).toBeVisible()
  await expect(main(page)).toContainText(/Now: /)
  await expect(results(page).first()).toBeVisible({ timeout: 30_000 })
  await looksRight(page)
  await page.reload()
  await expect(button(page, 'Stop')).toBeVisible()
  const second = await context.newPage()
  await second.goto(`${bench.address}${pathOf(SAFETY)}`)
  await button(second, 'Stop').click()
  await isOver(page)
  await expect(main(page)).toContainText('Somebody stopped the check.')
  await expect(results(page).filter({ hasText: 'the check was stopped before' })).not.toHaveCount(0)
  await looksRight(page)
  await second.close()
  // and once more, to its end: each rule is found, and what is harmless passes
  await bench.tell('clouds', { status: null })
  await toForm(page)
  await begin(page)
  await isOver(page)
  await expect(result(page, 'finds hate')).toContainText('works')
  await expect(result(page, 'lets_through hate')).toContainText('works')
  await page.goto(`${bench.address}/areas/${PROVED}/checks-of-everything`)
  await expect(main(page).locator('[data-proof="cloud-check content-safety"]')).toContainText(/\d{4}/)
})

test('two people begin at the same moment: one check, which both of them see', async ({ page, context, browser, bench }) => {
  const other = await browser.newContext()
  const theirs = await other.newPage()
  await open(page, bench, context, SAFETY)
  await open(theirs, bench, other, SAFETY, { name: 'Bo Second' })
  await bench.tell('clouds', { status: null, slowMs: 300 })
  for (const one of [page, theirs]) await toForm(one)
  await Promise.all([begin(page), begin(theirs)])
  for (const one of [page, theirs]) await expect(main(one).getByRole('heading', { name: 'The check is at work' })).toBeVisible()
  await bench.tell('clouds', { status: null })
  for (const one of [page, theirs]) await isOver(one)
  const [mine, yours] = await Promise.all([page, theirs].map((one) => main(one).getByText(/^Begun by /).textContent()))
  expect(mine).toBe(yours)
  await other.close()
})

test('Back and Forward go through the list and the pages, and what was typed in a form that nobody has sent is not sent', async ({ page, context, bench }) => {
  await open(page, bench, context, MODEL)
  const before = await lastProof(bench, context, MODEL)
  await main(page).getByRole('link', { name: 'Models' }).click()
  await expect(main(page).locator('[data-proof]').first()).toBeVisible()
  await main(page).locator('[data-proof="index library"]').getByRole('link').click()
  await expect(main(page)).toContainText('It never writes to an index that is in use.')
  await toForm(page)
  await expect(main(page).getByRole('radio', { name: 'Make an index of its own' })).toBeDisabled()
  await page.goBack()
  await expect(main(page).locator('[data-proof]').first()).toBeVisible()
  await page.goBack()
  await expect(main(page)).toContainText('What this model really does')
  await page.goForward()
  await page.goForward()
  await expect(main(page)).toContainText('It never writes to an index that is in use.')
  expect(await lastProof(bench, context, MODEL)).toEqual(before)
  // the index of the company is not there yet, and the check says so instead of an error
  await toForm(page)
  await begin(page)
  await isOver(page)
  await expect(results(page).first()).toContainText('refused')
  await looksRight(page)
})

test('in an area for real work a check only reads, and the page says why', async ({ page, context, bench }) => {
  await open(page, bench, context, HANDBOOKS, { area: FOR_WORK })
  await toForm(page)
  const makes = main(page).getByRole('radio', { name: 'Make an index of its own' })
  await expect(makes).toBeDisabled()
  await expect(makes).toHaveAccessibleDescription('Not in this area, because it is there for real work. In an area for tests, a check can do it.')
  await looksRight(page)
  await begin(page)
  await isOver(page)
  await expect(result(page, 'make')).toContainText('not tried')
  expect((await bench.tell('indexesThere', {})).there).toEqual([])
})

test('what a system calls its own things is shown as it is: long, with <b>, from right to left, and with signs that nobody sees', async ({ page, context, bench }) => {
  const strange = `<b>Größe</b> 🧾 فاتورة \u202Egnp.exe ${'Donaudampfschifffahrt'.repeat(8)}`.slice(0, 200)
  await open(page, bench, context, SAFETY)
  await toForm(page)
  await begin(page)
  await isOver(page)
  await page.route(`**/api/v1${pathOf(SAFETY)}`, async (route) => {
    const answer = await route.fetch()
    const look = await answer.json()
    const { results: all } = look.last.now
    const about = all.findIndex((one: { about: string | null }) => one.about !== null)
    const [first, second] = [0, 1, 2].filter((at) => at !== about) as [number, number]
    all[about] = { ...all[about], about: strange }
    all[first] = { ...all[first], state: 'refused', why: 'away', because: strange }
    all[second] = { ...all[second], state: 'differs', differs: [{ what: 'value', at: strange, ours: 'a text', theirs: strange }] }
    look.last.left = [strange]
    await route.fulfill({ response: answer, json: look })
  })
  await page.reload()
  await expect(main(page).getByRole('region', { name: /left over there$/ })).toContainText('<b>Größe</b> 🧾 فاتورة')
  await expect(results(page).filter({ hasText: '<b>Größe</b>' })).toHaveCount(3)
  // a sign that turns the letters round is written out, so that nobody reads another name
  expect(await main(page).textContent()).not.toContain('\u202E')
  await looksRight(page)
  await german(page)
  await looksRight(page)
})

test('the sign-in ends while somebody types the place of the store: nothing begins, and after signing in again it is still there', async ({ page, context, bench }) => {
  await open(page, bench, context, HANDBOOKS)
  await toForm(page)
  await main(page).getByRole('radio', { name: 'Make an index of its own' }).check()
  const place = main(page).getByRole('textbox', { name: /^Address of the store/ })
  const { can } = await (await context.request.get(`${bench.address}/api/v1${pathOf(HANDBOOKS)}`)).json()
  await place.fill(can.place)
  const before = await lastProof(bench, context, HANDBOOKS)
  const cookies = await context.cookies()
  await context.clearCookies()
  await begin(page)
  await expect(main(page).getByRole('alert')).toContainText(/[Ss]ign/)
  await expect(place).toHaveValue(can.place)
  await looksRight(page)
  await context.addCookies(cookies)
  expect((await lastProof(bench, context, HANDBOOKS))?.id).toBe(before?.id)
  await begin(page)
  await isOver(page)
  await expect(page.getByRole('heading', { name: 'Qdrant · handbooks' })).toBeVisible()
})

test('nobody but an administrator of the area has it, whatever their address says, and what is not there has a page that says so', async ({ page, context, bench }) => {
  const asked = async (one: Proved): Promise<number> => (await context.request.get(`${bench.address}/api/v1${pathOf(one)}`)).status()
  for (const [person, role] of [['Eddie Editor', 'builder'], ['Olaf Operator', 'operator'], ['Aki Auditor', 'auditor'], ['Pia Approver', 'approver'], ['Clara Clerk', 'clerk']] as const) {
    await bench.signInAs(context, person, { [PROVED]: [role] })
    await page.goto(`${bench.address}${pathOf(SHOP)}`)
    // with every part on, the clerk works on the pages for employees, which know nothing of this page
    const isAtWork = ALL_ON && role === 'clerk'
    await expect(page.getByRole('heading', { name: isAtWork ? 'There is no such page' : 'Your role does not show this page' })).toBeVisible()
    expect(await asked(SHOP)).toBe(403)
  }
  await looksRight(page)
  await bench.signInAs(context, 'Grace Globex', { [FOR_WORK]: ['administrator'] })
  await page.goto(`${bench.address}${pathOf(SHOP)}`)
  await expect(page.getByRole('heading', { name: 'There is no such area, or you have no role in it' })).toBeVisible()
  expect(await asked(SHOP)).toBe(404)
  await bench.signInAs(context, 'Ada Admin', { [PROVED]: ['administrator'] })
  await page.goto(`${bench.address}${pathOf(['database', 'not-there'])}`)
  await expect(main(page)).toContainText('The area has nothing with this name that can be checked.')
  await looksRight(page)
  for (const wrong of ['moon/shop', 'database', 'database/shop/more']) {
    await page.goto(`${bench.address}/areas/${PROVED}/checks-of-everything/${wrong}`)
    await expect(page.getByRole('heading', { name: 'There is no such page' })).toBeVisible()
  }
})

test('with the keyboard alone on a phone: an index of its own is made, and the results are read', async ({ page, context, bench }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await open(page, bench, context, HANDBOOKS)
  const { can } = await (await context.request.get(`${bench.address}/api/v1${pathOf(HANDBOOKS)}`)).json()
  await expect(again(page).or(button(page, 'Begin'))).toBeVisible()
  if (await again(page).isVisible()) {
    await walkTo(page, again(page))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Begin a check' })).toBeFocused()
  }
  await walkTo(page, main(page).getByRole('radio', { name: 'Only read' }))
  await page.keyboard.press('ArrowDown')
  await expect(main(page).getByRole('radio', { name: 'Make an index of its own' })).toBeFocused()
  await walkTo(page, main(page).getByRole('textbox', { name: /^Address of the store/ }))
  await page.keyboard.type(can.place)
  await page.keyboard.press('Enter')
  await isOver(page)
  await expect(page.getByRole('heading', { name: 'Qdrant · handbooks' })).toBeFocused()
  await looksRight(page)
})

test('the first page of an area asks the Runtime each thing once, however many of its parts show it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { brickworks: ['administrator'] })
  const asked: string[] = []
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url())
    // with its query: the numbers of the runs are asked for this time and for the one before
    if (pathname.includes('/api/v1/areas/')) asked.push(pathname.split('/api/v1/areas/brickworks')[1]! + search)
  })
  await page.goto(`${bench.address}/areas/brickworks`)
  // several parts of the page show whether the databases were checked, and there are a thousand of them
  await expect.poll(() => asked).toContain('/checks-of-everything')
  await page.waitForLoadState('networkidle')
  expect(asked.toSorted()).toEqual([...new Set(asked)].toSorted())
})

test('with a thousand databases the list is there at once, and finds one by a word', { tag: '@speed' }, async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { brickworks: ['administrator'] })
  const took: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto(`${bench.address}/areas/brickworks`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.goto(`${bench.address}/areas/brickworks/checks-of-everything`, { waitUntil: 'commit' })
    const begun = performance.now()
    // looks at each picture that the browser draws. An expectation would look every half a second only, and count that too
    await page.waitForFunction(() => document.querySelector('main [data-proof]')?.checkVisibility())
    took.push(performance.now() - begun)
  }
  const p95 = took.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${Math.round(p95)} ms` })
  expect(p95).toBeLessThan(1_000)
  await expect(main(page).locator('[data-proof]')).toHaveCount(50)
  await looksRight(page)
  await main(page).getByRole('searchbox').fill('sales-777')
  await expect(main(page).locator('[data-proof]')).toHaveCount(1)
  await looksRight(page)
})
