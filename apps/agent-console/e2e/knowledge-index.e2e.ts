/** The page "Where the index of a knowledge base lies" (KBS-7, #2000): it is tested before it is kept, people and agents search in it from then on, and nothing is lost on the way back. */
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { type GivenBase, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { CROWDED_AREA, fieldOf, type GivenIndex, INDEX_AREA, KEY, OWN_INDEX_AREA, testedWell, typeIndex, unfold, WAITING_AREA } from './support/indexes.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const link = (page: Page, name: string | RegExp) => main(page).getByRole('link', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const alert = (page: Page) => main(page).getByRole('alert')
const fieldFor = (page: Page, ours: string) => fieldOf(page, `Field in the index for “${ours}”`)
const row = (page: Page, ours: string) => main(page).getByRole('row').filter({ has: page.getByLabel(`Field in the index for “${ours}”`, { exact: true }) })
const usedNow = (page: Page) => main(page).getByRole('region', { name: /Used now$/ })
const hears = (page: Page, words: string) => expect(page.getByRole('status').filter({ hasText: words })).toHaveCount(1)

interface Who {
  area?: string
  name?: string
  roles?: string[]
  groups?: string[]
}
/** Somebody in front of a page of an area, an administrator who is in the group of the index if nothing else is said. */
async function open(bench: Bench, context: BrowserContext, path: string, { area = INDEX_AREA, name = 'Adam Admin', roles = ['administrator'], groups = ['staff'] }: Who = {}) {
  await bench.signInAs(context, name, { [area]: roles }, { groups })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
/** The form for the index of a base of its own. */
async function form(bench: Bench, context: BrowserContext, { store = 'qdrant', index, area = INDEX_AREA, ...more }: Omit<GivenBase, 'area'> & { area?: string; store?: string; index?: object } = {}) {
  const base = await madeBase(bench, { title: 'Help desk', ...more, area })
  const given = (await bench.tell('index', index ?? {})) as GivenIndex
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=${store}`, { area })
  await expect(button(page, 'Test it')).toBeVisible()
  const get = async (path: string) => (await page.request.get(`${bench.address}/api/v1/areas/${area}/${path}`)).json()
  return { page, base, given, get, at: `${bench.address}/areas/${area}/knowledge-bases/${base}`, now: async () => (await get(`knowledge-bases/${base}/index`)).now }
}
async function tests(page: Page): Promise<void> {
  await settled(page)
  await button(page, 'Test it').click()
}
async function keep(page: Page, { reason = 'The help desk works with it', opener = 'Keep it' } = {}): Promise<void> {
  await settled(page)
  await button(page, opener).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
}
async function searches(page: Page, question: string): Promise<void> {
  await fieldOf(page, 'Question').fill(question)
  await button(page, 'Search').click()
}

test('an index of the company is tested, its fields are matched, and people find what is in it from then on, until it is taken away', async ({ context, bench }) => {
  const base = await madeBase(bench, { area: INDEX_AREA, title: 'Help desk' })
  const given = (await bench.tell('index')) as GivenIndex
  const page = await open(bench, context, `knowledge-bases/${base}/sources`)
  await expect(main(page).getByText('Database of this Runtime')).toBeVisible()
  await link(page, 'Connect an index of your company').click()
  await expect(main(page)).toContainText('Choose the system in which your company keeps its index.')
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Where the index of a knowledge base lies')
  // the first ones, and the others behind one card. None is left out
  const stores = main(page).getByRole('navigation', { name: 'Stores' })
  await expect(stores).toContainText('PostgreSQL of the Runtime')
  await expect(main(page).locator('[data-store]')).toHaveCount(6)
  await expectAccessible(page)
  await stores.getByRole('button', { name: /^11 more/ }).click()
  await expect(main(page).locator('[data-store]')).toHaveCount(17)
  // the keyboard goes on with the first one that has come
  await expect(main(page).locator('[data-store]').nth(6).getByRole('link')).toBeFocused()
  await stores.getByRole('link', { name: /Qdrant/ }).click()
  await expect(page).toHaveURL(/index\?store=qdrant$/)
  await typeIndex(page, given)
  await tests(page)
  await testedWell(page)
  await expect(main(page).getByText(/6 parts, 3 test questions found something$/)).toBeVisible()
  for (const [ours, field, found] of [['Text', 'content', 'Text'], ['Vector', '', '256 numbers, fits'], ['Title', 'title', 'Text'], ['Address of the source', 'url', 'Text'], ['Who may see it', 'groups', 'List of texts'], ['Date', 'changed', 'Date']] as const) {
    if (field) await expect(fieldFor(page, ours)).toHaveValue(field)
    await expect(row(page, ours)).toContainText(found)
  }
  await expect(main(page)).toContainText('Somebody who works here has the one name that stands in the parts that were read.')
  await expectAccessible(page)
  await keep(page)
  await hears(page, 'It is saved, and holds within five seconds.')
  await expect(usedNow(page)).toContainText(given.index)
  // the secret stands nowhere any more
  await expect(fieldOf(page, KEY)).toHaveCount(0)
  await expectAccessible(page)

  await link(page, 'Help desk').click()
  await expect(main(page)).toContainText(`Qdrant, ${given.index}`)
  await page.getByRole('navigation', { name: 'Parts of the knowledge base' }).getByRole('link', { name: 'Test a search' }).click()
  await searches(page, 'How much is the refund for a night?')
  const first = main(page).locator('[data-part]').first()
  await expect(first).toContainText('The refund is 80 euros for a night.')
  await expect(main(page)).toContainText(`In Qdrant, ${given.index}`)
  await expectAccessible(page)
  // the store is away: the page says that it is the store, and what it said
  await bench.tell('indexes', { fault: { fault: 'unavailable', times: 1000, path: given.index } })
  await searches(page, 'How long is the holiday?')
  await expect(alert(page)).toContainText('The index of your company does not answer now. Try again in a moment', { timeout: 30_000 })
  await expect(alert(page)).toContainText('Qdrant is away (HTTP 503).')
  await bench.tell('indexes', { settle: true })
  // somebody who is not in the group finds nothing in it
  const other = await context.browser()!.newContext()
  const grace = await open(bench, other, `knowledge-bases/${base}/test`, { name: 'Grace Other', groups: ['another-group'] })
  await searches(grace, 'How much is the refund for a night?')
  await expect(main(grace)).toContainText('Nothing was found.')
  await other.close()

  await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/index`)
  await settled(page)
  await button(page, 'Take the index away').click()
  await expect(dialog(page)).toContainText('The index of your company stays as it is.')
  await dialog(page).getByLabel(REASON).fill('Another one comes')
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await hears(page, 'The index was taken away. The knowledge base is searched in the database of the Runtime.')
  await expect(usedNow(page)).toHaveCount(0)
  expect((await bench.tell('indexes', {})).names).toContain(given.index)
})

test('without a field for the rights it is kept only after an administrator has said why everybody may see all of it', async ({ context, bench }) => {
  const { page, base, given, get } = await form(bench, context, { index: { groups: null } })
  await typeIndex(page, given)
  await tests(page)
  await testedWell(page)
  await expect(row(page, 'Who may see it')).toContainText('Not there: everybody sees everything')
  await settled(page)
  await button(page, 'Keep it').click()
  await expect(dialog(page)).toHaveCount(0)
  const tick = main(page).getByRole('checkbox', { name: 'Everybody who may search in this knowledge base may see all of it' })
  await expect(tick).toBeFocused()
  await expect(main(page)).toContainText('Choose a field for “Who may see it”, or confirm this.')
  await expectAccessible(page)
  await page.keyboard.press('Space')
  const why = fieldOf(page, 'Why that is right')
  await why.fill('Because')
  await button(page, 'Keep it').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).toContainText('Write a longer reason.')
  await expect(why).toBeFocused()
  await why.fill('Only the public price lists stand in it')
  // what the reason says changes nothing about the test, so nobody tests it again
  await testedWell(page)
  await keep(page)
  await hears(page, 'It is saved, and holds within five seconds.')
  expect((await get(`knowledge-bases/${base}/index`)).now.settings.open_to_all).toEqual({ reason: 'Only the public price lists stand in it' })
  // anybody who may search there finds all of it
  const other = await context.browser()!.newContext()
  const grace = await open(bench, other, `knowledge-bases/${base}/test`, { name: 'Grace Other', groups: ['another-group'] })
  await searches(grace, 'How much is the refund for a night?')
  await expect(main(grace).locator('[data-part]').first()).toContainText('80 euros')
  await other.close()
  // and another reason holds at once, without a test
  await page.reload()
  await fieldOf(page, 'Why that is right').fill('Only the public price lists, the shop shows them too')
  await keep(page, { opener: 'Save', reason: 'Said better' })
  await hears(page, 'It is saved, and holds within five seconds.')
  expect((await get(`knowledge-bases/${base}/index`)).now.settings.open_to_all.reason).toContain('the shop')
})

test('what does not fit is said at its place, and nothing is kept that a test has not seen', async ({ context, bench }) => {
  const { page, given, now } = await form(bench, context)
  const other = (await bench.tell('index', { size: 128, groups: ['payroll-4711'] })) as GivenIndex
  // nothing is written yet: what is missing, and the first of it has the keyboard
  await settled(page)
  await button(page, 'Test it').click()
  await expect(fieldOf(page, 'Address')).toBeFocused()
  await expect(main(page).getByText('This is missing.')).toHaveCount(3)
  await expectAccessible(page)
  await typeIndex(page, { ...given, key: 'another-key' })
  await tests(page)
  await expect(alert(page)).toContainText('The system did not let the Runtime sign in.')
  await expect(button(page, 'Keep it')).toHaveAttribute('aria-disabled', 'true')
  await fieldOf(page, KEY).fill(given.key)
  await fieldOf(page, 'Index').fill('nobody-knows-it')
  await tests(page)
  await expect(alert(page)).toContainText('There is no index with this name.')
  // the vectors of another model, and groups that nobody here has
  await fieldOf(page, 'Index').fill(other.index)
  await tests(page)
  await expect(row(page, 'Vector')).toContainText('128 numbers, and the model gives 256')
  await expect(alert(page)).toContainText('A field does not fit.')
  await expect(main(page)).toContainText('Nobody who works here has the one name that stands in the parts that were read. They would find nothing.')
  await expectAccessible(page)
  // a field that is not there, written by hand
  await fieldOf(page, 'Index').fill(given.index)
  // whoever chooses has the keyboard there; Playwright would leave it in the field "Index", and then it stays there as with somebody who types on
  await fieldFor(page, 'Title').focus()
  await fieldFor(page, 'Title').selectOption({ label: 'Write another name' })
  await expect(fieldFor(page, 'Title')).toBeFocused()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('headline')
  await tests(page)
  await expect(row(page, 'Title')).toContainText('The index has no such field')
  await fieldFor(page, 'Title').fill('title')
  await tests(page)
  await testedWell(page)
  await expect(button(page, 'Keep it')).not.toHaveAttribute('aria-disabled', 'true')
  // one more change, and the test says nothing about it any more
  await fieldOf(page, 'Index').fill(`${given.index}x`)
  await expect(main(page)).toContainText('You have changed something since the test. Test it again before you keep it.')
  await expect(button(page, 'Keep it')).toHaveAttribute('aria-disabled', 'true')
  await fieldOf(page, 'Index').fill(given.index)
  await testedWell(page)
  expect(await now()).toBeNull()
})

test('the Runtime makes a mistake, the line breaks, the store has too much to do, and the sign-in ends: what was typed stays, and nothing is asked twice', async ({ context, bench }) => {
  const { page, base, given, now } = await form(bench, context)
  const isTest = `**/knowledge-bases/${base}/index/test`
  await typeIndex(page, given)
  const everythingStands = async () => {
    await expect(fieldOf(page, 'Address')).toHaveValue(given.url)
    await expect(fieldOf(page, 'Index')).toHaveValue(given.index)
    await expect(fieldOf(page, KEY)).toHaveValue(given.key)
    await expect(button(page, 'Keep it')).toHaveAttribute('aria-disabled', 'true')
  }
  await page.route(isTest, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } }))
  await tests(page)
  await expect(alert(page)).toContainText('r-42')
  await everythingStands()
  await page.unroute(isTest)

  await page.route(isTest, (route) => route.abort())
  await button(page, 'Test it').click()
  await expect(alert(page)).toContainText('No answer came. A test changes nothing, so test it again.')
  await everythingStands()
  await page.unroute(isTest)

  const signIn = await signInEnds(page)
  await button(page, 'Test it').click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await page.keyboard.press('Escape')
  await everythingStands()

  // 429, and half an answer: the Runtime asks a few times and then says it
  for (const [fault, says] of [['too_many', 'The system has too much to do just now.'], ['lost_page', 'The test went wrong.']] as const) {
    await bench.tell('indexes', { fault: { fault, times: 50, path: given.index } })
    await button(page, 'Test it').click()
    await expect(alert(page)).toContainText(says, { timeout: 30_000 })
    await everythingStands()
    await bench.tell('indexes', { settle: true })
  }

  // five seconds, and an impatient person
  let sent = 0
  await page.route(isTest, async (route) => {
    sent++
    await new Promise((done) => setTimeout(done, 5000))
    await route.continue()
  })
  await button(page, 'Test it').dblclick()
  await hears(page, 'The Runtime asks Qdrant.')
  await expect(button(page, 'Test it')).toBeDisabled()
  await expectAccessible(page)
  await testedWell(page)
  expect(sent).toBe(1)
  await button(page, 'Keep it').click()
  await dialog(page).getByLabel(REASON).fill('The help desk works with it')
  let kept = 0
  await page.route(`**/knowledge-bases/${base}/index`, async (route) => {
    if (route.request().method() !== 'GET') kept++
    await new Promise((done) => setTimeout(done, 1000))
    await route.continue()
  })
  await dialog(page).getByRole('button', { name: 'Save now' }).dblclick()
  await expect(usedNow(page)).toContainText(given.index)
  expect([kept, (await now()).settings.index]).toEqual([1, given.index])
})

test('two administrators at the same base: the second one is told, nothing is overwritten, and what they typed is there', async ({ context, bench }) => {
  const { page, base, given, now } = await form(bench, context)
  const another = (await bench.tell('index')) as GivenIndex
  const second = await context.browser()!.newContext()
  const max = await open(bench, second, `knowledge-bases/${base}/index?store=qdrant`, { name: 'Max Meier' })
  for (const [one, its] of [[page, given], [max, another]] as const) {
    await typeIndex(one, its)
    await tests(one)
    await testedWell(one)
  }
  await keep(page)
  await expect(usedNow(page)).toContainText(given.index)
  await keep(max)
  await hears(max, 'The question is closed, because the page has changed in the meantime.')
  await expect(dialog(max)).toHaveCount(0)
  expect((await now()).settings.index).toBe(given.index)
  // the page shows what holds, and theirs as a change that is not saved
  await expect(usedNow(max)).toContainText(given.index)
  await expect(fieldOf(max, 'Index')).toHaveValue(another.index)
  await expect(main(max)).toContainText('You have changed this connection. It is not saved yet.')
  await expectAccessible(max)
  await second.close()
})

test('whoever would see other parts after a change needs a second administrator, and until then the old index is searched', async ({ context, bench }) => {
  const { page, base, given, now } = await form(bench, context, { area: WAITING_AREA, index: { groups: null } })
  const another = (await bench.tell('index', { groups: null, parts: 2 })) as GivenIndex
  await typeIndex(page, given)
  await tests(page)
  await testedWell(page)
  await main(page).getByRole('checkbox', { name: /^Everybody who may search/ }).check()
  await fieldOf(page, 'Why that is right').fill('Only the public price lists stand in it')
  await keep(page)
  await expect(usedNow(page)).toContainText(given.index)
  await fieldOf(page, 'Index').fill(another.index)
  // it signs in with the secret that is kept
  await tests(page)
  await testedWell(page)
  await settled(page)
  await button(page, 'Save').click()
  await expect(dialog(page)).toContainText('Another administrator has to agree first, because other people could see other parts then.')
  await dialog(page).getByLabel(REASON).fill('The new price lists')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await hears(page, 'It waits for another administrator. Nothing has changed yet.')
  await expect(main(page)).toContainText('Until then the knowledge base is searched where it was before.')
  await expect(usedNow(page)).toContainText(given.index)
  await expect(button(page, 'Take the index away')).toHaveAttribute('aria-disabled', 'true')
  await expectAccessible(page)
  expect((await now()).settings.index).toBe(given.index)

  const second = await context.browser()!.newContext()
  const max = await open(bench, second, 'changes', { area: WAITING_AREA, name: 'Max Meier' })
  await settled(max)
  await main(max).getByRole('region', { name: 'Waits for another administrator' }).getByRole('button', { name: 'Agree' }).click()
  await dialog(max).getByRole('button', { name: 'Agree now' }).click()
  await expect.poll(async () => (await now()).settings.index).toBe(another.index)
  await second.close()
  await page.reload()
  await expect(usedNow(page)).toContainText(another.index)
  // the way back needs nobody else: afterwards nobody sees more than before
  await settled(page)
  await button(page, 'Take the index away').click()
  await dialog(page).getByLabel(REASON).fill('No price lists any more')
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(usedNow(page)).toHaveCount(0)
})

const ownOnes = async (bench: Bench): Promise<string[]> => ((await bench.tell('indexes', {})).names as string[]).filter((name) => name.startsWith('nexgile-'))

test('a base with documents gets an index of its own there: it fills while people go on searching, and goes with everything in it', async ({ context, bench }) => {
  const { page, base, given, now, at } = await form(bench, context, { area: OWN_INDEX_AREA, changes: [[rule('late'), rule('broken', 40)]] })
  const before = await ownOnes(bench)
  // nobody would find the documents in an index of somebody else, so there is nothing to choose
  await expect(main(page)).toContainText('This knowledge base has 2 documents or sources here')
  await expect(main(page).getByRole('radio')).toHaveCount(0)
  await expect(fieldOf(page, 'Index')).toHaveCount(0)
  await typeIndex(page, given, { isOurs: true })
  await tests(page)
  await expect(main(page).getByText(/^A small index was made, written, searched and deleted again in [\d,]+ ms\./)).toBeVisible()
  // the test leaves nothing behind
  expect(await ownOnes(bench)).toEqual(before)
  await expectAccessible(page)
  await keep(page)
  await expect(usedNow(page)).toContainText('The documents lie in the Runtime, and their vectors are also in an index that the Runtime has made there.')
  await expect(usedNow(page)).toContainText('Searches ask it: 2 documents, 2 parts.', { timeout: 30_000 })
  expect((await ownOnes(bench)).length).toBe(before.length + 1)
  await expectAccessible(page)

  await page.goto(`${at}/sources`)
  await expect(main(page)).toContainText('The documents and their words stay here. Only their vectors are in the index below, too.')
  await page.goto(`${at}/test`)
  await searches(page, 'What happens when an order is late?')
  await expect(main(page).locator('[data-part]').first()).toContainText('An order that comes late')

  // the store is away: nothing is changed, and a person can say that the index stays there
  await page.goto(`${at}/index`)
  await settled(page)
  await bench.tell('indexes', { fault: { fault: 'unavailable', times: 1000, path: 'nexgile-' } })
  await button(page, 'Take the index away').click()
  await expect(dialog(page)).toContainText('The index that the Runtime has made is deleted there, with everything in it.')
  await dialog(page).getByLabel(REASON).fill('We go back')
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('The system does not answer, so the index of this knowledge base could not be deleted there. Nothing was changed.', { timeout: 60_000 })
  await expectAccessible(page)
  expect((await now()).settings.use).toBe('write')
  await dialog(page).getByRole('checkbox', { name: 'Take it away all the same, and leave the index there' }).check()
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await hears(page, 'The index was taken away. The knowledge base is searched in the database of the Runtime.')
  await bench.tell('indexes', { settle: true })
  expect((await ownOnes(bench)).length).toBe(before.length + 1)

  // and once more, the usual way back
  await main(page).getByRole('button', { name: /^11 more/ }).click()
  await main(page).getByRole('link', { name: /Qdrant/ }).click()
  await typeIndex(page, given, { isOurs: true })
  await tests(page)
  await testedWell(page)
  await keep(page, { reason: 'Once more' })
  await expect(usedNow(page)).toContainText('Searches ask it: 2 documents, 2 parts.', { timeout: 30_000 })
  await settled(page)
  await button(page, 'Take the index away').click()
  await dialog(page).getByLabel(REASON).fill('We go back for good')
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(usedNow(page)).toHaveCount(0)
  // it had gone on with the one that stood there still
  expect(await ownOnes(bench)).toEqual(before)
  await page.goto(`${at}/test`)
  await searches(page, 'What happens when an order is late?')
  await expect(main(page).locator('[data-part]').first()).toContainText('An order that comes late')
})

test('a store of AWS begins with the name of its service, and one that nobody has tried with an account says so', async ({ context, bench }) => {
  const base = await madeBase(bench, { area: INDEX_AREA, title: 'Help desk' })
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=opensearch`, { area: INDEX_AREA })
  const sentence = main(page).getByText('So far this was tried with a made-up service')
  await expect(main(page).getByLabel('Service', { exact: true })).toHaveValue('es')
  await expect(main(page)).toContainText('For OpenSearch Serverless it is aoss.')
  await expect(sentence).toHaveCount(0)
  for (const [store, service] of [['neptune', 'neptune-db'], ['neptune-analytics', 'neptune-graph']] as const) {
    await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/index?store=${store}`)
    await expect(main(page).getByLabel('Service', { exact: true })).toHaveValue(service)
    await expect(sentence).toBeVisible()
  }
  await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/index?store=azure-ai-search`)
  await expect(sentence).toBeVisible()
  await expectAccessible(page)
})

test('a base with documents and a system into which the Runtime cannot write: the page says so and offers no form', async ({ context, bench }) => {
  const base = await madeBase(bench, { area: OWN_INDEX_AREA, title: 'Help desk', changes: [[rule('late')]] })
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=neptune`, { area: OWN_INDEX_AREA })
  await expect(main(page)).toContainText('the Runtime cannot write their vectors into')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await expect(button(page, 'Test it')).toHaveCount(0)
  await expectAccessible(page)
})

test('who sees what: only administrators see and change the index, others see where it is searched, and other areas find nothing', async ({ context, bench }) => {
  const { page, base, given, at } = await form(bench, context, { searchers: ['support', 'operator', 'auditor', 'approver'] })
  await typeIndex(page, given)
  await tests(page)
  await testedWell(page)
  await keep(page)
  await expect(usedNow(page)).toContainText(given.index)
  const route = `${bench.address}/api/v1/areas/${INDEX_AREA}/knowledge-bases/${base}/index`
  const headers = { origin: new URL(bench.address).origin }
  const settings = { use: 'read', store: 'qdrant', url: given.url, sign_in: 'key', index: given.index, tls: 'off' }
  const allOf = async (): Promise<number[]> => [
    (await context.request.get(route)).status(),
    (await context.request.post(`${route}/test`, { headers, data: { settings, secret: { key: given.key }, replaces: null } })).status(),
    (await context.request.post(`${route}/there`, { headers, data: { settings, secret: { key: given.key }, replaces: null } })).status(),
    (await context.request.put(route, { headers, data: { settings: { ...settings, fields: { text: 'content', rights: 'groups' }, rights: 'groups' }, secret: { key: given.key }, replaces: null, reason: 'I want to' } })).status(),
    (await context.request.post(`${route}/take-away`, { headers, data: { replaces: null, reason: 'I want to', leave: false } })).status(),
  ]
  for (const role of ['auditor', 'operator', 'approver', 'support']) {
    await bench.signInAs(context, `Some ${role}`, { [INDEX_AREA]: [role] }, { groups: ['staff'] })
    expect([role, ...(await allOf())]).toEqual([role, 403, 403, 403, 403, 403])
    await page.goto(`${at}/index`)
    await expect(main(page)).toBeVisible()
    await expect(main(page)).not.toContainText(given.url)
    await expect(button(page, 'Take the index away')).toHaveCount(0)
    await expect(main(page).getByRole('textbox')).toHaveCount(0)
    await expectAccessible(page)
    // where it is searched is no secret for whoever may search there
    await page.goto(`${at}/test`)
    await searches(page, 'How much is the refund for a night?')
    await expect(main(page).locator('[data-part]').first()).toContainText('80 euros')
  }
  await bench.signInAs(context, 'Grace Other', { finance: ['administrator'] })
  expect(await allOf()).toEqual([404, 404, 404, 404, 404])
})

test('where only the settings file has connections, the page shows the index of the file and says who changes it', async ({ context, bench }) => {
  await bench.asWritten('bindery')
  await bench.tell('base', { area: 'bindery', id: 'handbook', title: 'Handbook', changes: [], searchers: ['support'] })
  const page = await open(bench, context, 'knowledge-bases/handbook/index', { area: 'bindery' })
  await expect(usedNow(page)).toContainText('Qdrant, handbook-v3')
  await expect(main(page)).toContainText('https://vectors.example.com')
  await expect(main(page)).toContainText('It stands in the settings file of the Runtime.')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await expect(button(page, 'Take the index away')).toHaveCount(0)
  await expectAccessible(page)
  // and one without an index
  const other = await madeBase(bench, { area: 'bindery', title: 'Empty one' })
  await page.goto(`${bench.address}/areas/bindery/knowledge-bases/${other}/index`)
  await expect(main(page)).toContainText('so no page connects an index.')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  // a base that is not there
  await page.goto(`${bench.address}/areas/bindery/knowledge-bases/nobody/index`)
  await expect(alert(page)).toBeVisible()
})

test('an index with 1,000 more fields and a name as long as they get: each field can be chosen, and the page is there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  const title = `Hilfe für <b>alle</b> 🏥 مساعدة ${'Donaudampfschifffahrt'.repeat(7)}`.slice(0, 200)
  const { page, given, at } = await form(bench, context, { area: CROWDED_AREA, title, index: { moreFields: 1_000, name: `-<b>für</b>-🏥-مساعدة-${'long'.repeat(40)}` } })
  const shown = inItsPlace(title)
  await expect(link(page, `← ${shown}`).or(link(page, shown))).toBeVisible()
  await typeIndex(page, given)
  await tests(page)
  await testedWell(page)
  // those whose kind fits come first, and none is left out
  const options = await fieldFor(page, 'Title').locator('option').allTextContents()
  expect(options.length).toBeGreaterThan(1_000)
  expect(options).toContain('custom_1000')
  await fieldFor(page, 'Title').selectOption('custom_0500')
  await expect(main(page)).toContainText('You have changed something since the test.')
  await fieldFor(page, 'Title').selectOption('title')
  await testedWell(page)
  await fits(page)
  await keep(page)
  await expect(usedNow(page)).toContainText(given.index)
  await expectAccessible(page)
  for (const width of [1440, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    for (const path of ['index', 'sources', 'test', '']) {
      await page.goto(`${at}/${path}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      if (path !== 'test') await expect(main(page)).toContainText(given.index.slice(0, 30))
      await fits(page)
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(`${at}/sources`)
    const see = link(page, 'See the index')
    await expect(see).toBeVisible()
    took.push(
      await see.evaluate(async (one: HTMLElement) => {
        const began = performance.now()
        const next = () => new Promise((done) => requestAnimationFrame(done))
        one.click()
        while (document.querySelectorAll('main [data-ours] select, main [data-ours] input').length < 6) await next()
        return performance.now() - began
      }),
    )
  }
  took.sort((a, b) => a - b)
  console.log(`p95 of the page of an index: ${Math.round(took[18]!)} ms`)
  expect(took[18]).toBeLessThan(1000)
})

test('with the keyboard alone, and what was typed stays while the person looks at another system or page, but not after a reload', async ({ context, bench }) => {
  const { page, base, given, now } = await form(bench, context)
  const type = async (label: string, words: string): Promise<void> => {
    for (let step = 0; step < 40; step++) {
      if (await fieldOf(page, label).evaluate((one) => one === document.activeElement)) return page.keyboard.type(words)
      await page.keyboard.press('Tab')
    }
    throw new Error(`nobody comes to ${label} with the keyboard`)
  }
  const goTo = async (name: string): Promise<void> => {
    for (let step = 0; step < 60; step++) {
      if (await page.evaluate((words) => document.activeElement?.textContent?.trim() === words, name)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`nobody comes to ${name} with the keyboard`)
  }
  await main(page).getByRole('radio').first().focus()
  await type('Address', given.url)
  await type(KEY, given.key)
  await type('Index', given.index)
  // another system, and back: its secret stays too, because nobody has left the page
  await page.getByRole('navigation', { name: 'Stores' }).getByRole('link', { name: /Weaviate/ }).click()
  await expect(fieldOf(page, 'Address')).toHaveValue('')
  await page.goBack()
  await expect(fieldOf(page, 'Address')).toHaveValue(given.url)
  await expect(fieldOf(page, KEY)).toHaveValue(given.key)
  // another page, and back: the secret is gone
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview' }).click()
  await page.goBack()
  await expect(fieldOf(page, 'Index')).toHaveValue(given.index)
  await expect(fieldOf(page, KEY)).toHaveValue('')
  await fieldOf(page, 'Index').focus()
  await main(page).getByRole('radio').first().focus()
  await type(KEY, given.key)
  await unfold(page, async (fold) => {
    await fold.focus()
    await page.keyboard.press('Enter')
  })
  await fieldOf(page, 'Encryption').focus()
  await page.keyboard.press('ArrowDown')
  if ((await fieldOf(page, 'Encryption').inputValue()) !== 'off') await fieldOf(page, 'Encryption').selectOption('off')
  await settled(page)
  await goTo('Test it')
  await page.keyboard.press('Enter')
  await testedWell(page)
  await expect(button(page, 'Test it')).toBeFocused()
  await goTo('Keep it')
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('The help desk works with it')
  await page.keyboard.press('Tab')
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON')
  for (let step = 0; step < 5 && !(await page.evaluate(() => document.activeElement?.textContent === 'Save now')); step++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(usedNow(page)).toContainText(given.index)
  expect((await now()).settings.index).toBe(given.index)
  // the keyboard is on the page still
  expect(await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true)
  // a reload in the middle of a change: nothing was saved, and the page shows what holds
  await fieldOf(page, 'Index').fill('something-else')
  await page.reload()
  await expect(fieldOf(page, 'Index')).toHaveValue(given.index)
  expect((await page.request.get(`${bench.address}/api/v1/areas/${INDEX_AREA}/knowledge-bases/${base}/index`)).ok()).toBe(true)
})

for (const [width, height] of [[1440, 900], [1280, 800], [640, 450], [390, 844], [320, 568]] as const) {
  test(`dark, in German, ${width} pixels wide: nothing is cut, for each system and each way to sign in`, async ({ browser, bench }) => {
    test.slow()
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', locale: 'de-DE', ...(width < 500 && { hasTouch: true, isMobile: true }) })
    const base = await madeBase(bench, { area: INDEX_AREA, title: 'Kundendienst' })
    const given = (await bench.tell('index', { groups: null })) as GivenIndex
    const page = await open(bench, context, `knowledge-bases/${base}/index`)
    await expect(main(page)).toContainText('Wählen Sie')
    await fits(page)
    const all = main(page).getByRole('button', { name: /weitere/ })
    if (width >= 768) await all.click()
    await fits(page)
    const stores: string[] = width >= 768 ? await main(page).locator('[data-store]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.store!)) : await main(page).getByRole('combobox').first().locator('option:not([value=""])').evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value))
    expect(stores).toHaveLength(17)
    for (const store of stores) {
      await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/index?store=${store}`)
      await expect(button(page, 'Testen').or(button(page, 'Ansehen'))).toBeVisible()
      await unfold(page)
      const way = main(page).getByLabel('Wie sie sich anmeldet', { exact: true })
      for (const one of await way.locator('option').evaluateAll((all) => all.map((option) => (option as HTMLOptionElement).value))) {
        await way.selectOption(one)
        await unfold(page)
        await fits(page)
        expect(await main(page).evaluate((node) => [...node.querySelectorAll('label, p, summary, h2, th, td')].filter((inner) => inner.scrollWidth > inner.clientWidth + 1 && getComputedStyle(inner).display !== 'inline' && !inner.classList.contains('sr-only')).map((inner) => inner.textContent))).toEqual([])
      }
      await expectAccessible(page)
    }
    await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/index?store=qdrant`)
    await fieldOf(page, 'Adresse').fill(given.url)
    await fieldOf(page, 'Schlüssel, wird nie wieder gezeigt').fill('falsch')
    await fieldOf(page, 'Index').fill(given.index)
    await unfold(page)
    await fieldOf(page, 'Verschlüsselung').selectOption({ value: 'off' })
    await settled(page)
    await button(page, 'Testen').click()
    await expect(alert(page)).toContainText('Das System')
    await fits(page)
    await expectAccessible(page)
    await fieldOf(page, 'Schlüssel, wird nie wieder gezeigt').fill(given.key)
    await button(page, 'Testen').click()
    await expect(main(page).getByRole('table', { name: 'Welches Feld welches ist' })).toContainText('256 Zahlen, passt')
    await fits(page)
    await expectAccessible(page)
    // every button and every field can be hit with a thumb
    if (width < 500) expect(await main(page).locator('button, select, input:not([type=checkbox]):not([type=radio])').evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().height < 44).map((one) => one.outerHTML.slice(0, 120)))).toEqual([])
    await context.close()
  })
}

test('in an area without the part, no page and no route says anything of an index of the company', async ({ context, bench }) => {
  await bench.asWritten('parchment')
  const area = 'parchment'
  const base = await madeBase(bench, { area, title: 'Help desk' })
  const page = await open(bench, context, `knowledge-bases/${base}/sources`, { area })
  await expect(link(page, 'Add a source').first()).toBeVisible()
  await expect(main(page).getByText('Where the index is kept')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${area}/knowledge-bases/${base}/index?store=qdrant`)
  // the base is there, only this page of it is not
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('There is no such page')
  await expect(button(page, 'Test it')).toHaveCount(0)
  expect((await page.request.get(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}/index`)).status()).toBe(404)
})
