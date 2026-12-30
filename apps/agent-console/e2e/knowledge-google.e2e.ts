/** An index of the company at Google on the page "Where the index of a knowledge base lies" (KNW-1, #2155): look which ones are there, choose one, see what is in it, and search in it. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type GivenBase, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { type AtGoogle, type Corpora, fieldOf, INDEX_AREA, KEY_FILE, testedWell, typeProject, unfold } from './support/indexes.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name, exact: typeof name === 'string' })
const dialog = (page: Page) => page.getByRole('dialog')
const alert = (page: Page) => main(page).getByRole('alert')
const seen = (page: Page) => main(page).locator('[data-seen]')
const usedNow = (page: Page) => main(page).getByRole('region', { name: /Used now$/ })

async function open(bench: Bench, context: BrowserContext, path: string, { name = 'Adam Admin', roles = ['administrator'], groups = ['staff'] }: { name?: string; roles?: string[]; groups?: string[] } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [INDEX_AREA]: roles }, { groups })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${INDEX_AREA}/${path}`)
  return page
}
async function form(bench: Bench, context: BrowserContext, asked: object = {}, changes: GivenBase['changes'] = []) {
  const base = await madeBase(bench, { title: 'Help desk', area: INDEX_AREA, changes })
  const given = (await bench.tell('google', asked)) as AtGoogle
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=vertex-ai-search`)
  await expect(button(page, changes.length > 0 ? 'Test it' : 'Look at it')).toBeVisible()
  return { page, base, given, at: `${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}` }
}
async function keep(page: Page): Promise<void> {
  await settled(page)
  await button(page, 'Keep it').click()
  await dialog(page).getByLabel(REASON).fill('The help centre knows more')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
}
async function searches(page: Page, question: string): Promise<void> {
  await fieldOf(page, 'Question').fill(question)
  await button(page, 'Search').click()
}

test('somebody looks which data stores are there, sees examples of one before it is connected, and people find in it only what they may see', async ({ context, bench }) => {
  const { page, base, given, at } = await form(bench, context)
  await expect(main(page)).toContainText('It shows which ones are there. Nothing is changed, and nothing is connected yet.')
  // it takes the whole question, so nobody asks for a model
  await expect(fieldOf(page, 'Model that made the vectors')).toHaveCount(0)
  await typeProject(page, given)
  await settled(page)
  await button(page, 'Look at it').click()
  const there = main(page).getByRole('region', { name: /are there$/ })
  await expect(there.getByRole('button', { name: new RegExp(`^Handbook ${given.stores.files} Document`) })).toBeVisible()
  await expect(there).toContainText('Website')
  await expect(there).toContainText('Row of a table')
  await expectAccessible(page)
  // nothing was chosen, so nothing was tested
  await expect(seen(page)).toHaveCount(0)
  await there.getByRole('button', { name: /^Handbook/ }).click()
  await testedWell(page)
  await expect(fieldOf(page, 'Data store')).toHaveValue(given.stores.files)
  await expect(there.getByRole('button', { name: /^Handbook/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(seen(page)).toContainText(`${given.stores.files} · 6 documents, 6 parts`)
  await expect(seen(page).getByRole('table', { name: 'Examples of what is in it' })).toContainText('Refunds.pdf, Page 1')
  await expect(seen(page)).toContainText('Its own ranking: yes')
  await expect(seen(page)).toContainText('Rights by person: on our side')
  // the title of a part that this person may not see is not among the examples
  await expect(seen(page)).not.toContainText('Refunds of large groups')
  await seen(page).getByText('What works differently here').click()
  await expect(seen(page)).toContainText('It orders what it finds by the words and by the meaning together.')
  await expect(main(page).getByRole('row').filter({ hasText: 'Vector' })).toContainText('Not needed: the system compares meanings itself')
  await expect(fieldOf(page, 'Field in the index for “Text”')).toHaveValue('(text)')
  await expect(fieldOf(page, 'Field in the index for “Text”').locator('option:checked')).toHaveText('Text of the document')
  await expect(fieldOf(page, 'Field in the index for “Who may see it”')).toHaveValue('groups')
  await expectAccessible(page)
  await keep(page)
  await expect(usedNow(page)).toContainText(`Vertex AI Search, ${given.stores.files}`)
  // the key stands nowhere any more
  expect(await page.content()).not.toContain('PRIVATE KEY')
  await expectAccessible(page)

  await page.goto(`${at}/test`)
  await searches(page, 'How much is the refund for a night?')
  const first = main(page).locator('[data-part]').first()
  await expect(first).toContainText('The refund is 80 euros for a night.')
  await expect(first).toContainText('Page 1')
  await searches(page, 'What is the refund of a large group?')
  await expect(main(page).locator('[data-part]').first()).toBeVisible()
  await expect(main(page)).not.toContainText('900 euros')
  // somebody of the legal desk finds that part, and none of the others
  const other = await context.browser()!.newContext()
  const legal = await open(bench, other, `knowledge-bases/${base}/test`, { name: 'Leah Legal', groups: ['legal'] })
  await searches(legal, 'What is the refund of a large group?')
  await expect(main(legal).locator('[data-part]')).toHaveCount(1)
  await expect(main(legal).locator('[data-part]')).toContainText('900 euros')
  await other.close()
})

test('a website, a table, and documents of which each person sees their own: each says what it is and who holds the rights', async ({ context, bench }) => {
  const { page, given } = await form(bench, context, { see: { 'adam.admin@acme.test': ['The budget of the next year is 40,000 euros.'] } })
  await typeProject(page, given)
  await fieldOf(page, 'Data store').fill(given.stores.website)
  await settled(page)
  // whoever knows the name tests it at once
  await button(page, 'Test it').click()
  await testedWell(page)
  await expect(seen(page).getByRole('table')).toContainText('Website')
  await expect(seen(page)).toContainText('Rights by person: none')
  await seen(page).getByText('What works differently here').click()
  await expect(seen(page)).toContainText('A single place of a document cannot be opened again later.')
  await expect(main(page).getByRole('checkbox', { name: /^Everybody who may search/ })).toBeVisible()

  await fieldOf(page, 'Data store').fill(given.stores.table)
  await expect(main(page)).toContainText('You have changed something since the test.')
  await button(page, 'Test it').click()
  await testedWell(page)
  await expect(seen(page)).toContainText('3 documents, 3 parts')

  // one that shows each person something else says so, and offers to be asked like that
  await fieldOf(page, 'Data store').fill(given.stores.personal)
  await button(page, 'Test it').click()
  await expect(alert(page)).toContainText('The index shows each person only what they may see there.')
  const tick = main(page).getByRole('checkbox', { name: 'Ask it in the name of each person' })
  await expect(tick).toBeVisible()
  await expectAccessible(page)
  await tick.check()
  // nobody opens it to all, and no field of it holds the rights
  await expect(main(page).getByText('Without a field for the rights')).toHaveCount(0)
  await expect(fieldOf(page, 'Field in the index for “Who may see it”')).toHaveCount(0)
})

test('a corpus of the RAG Engine has a number and a name, says what works differently, and gives each person what is theirs', async ({ context, bench }) => {
  const base = await madeBase(bench, { title: 'Help desk', area: INDEX_AREA })
  const given = (await bench.tell('corpora', {})) as Corpora
  const page = await open(bench, context, `knowledge-bases/${base}/index`)
  // both stores of Google stand first
  await expect(main(page).getByRole('link', { name: /RAG Engine/ })).toContainText('Google')
  await main(page).getByRole('link', { name: /RAG Engine/ }).click()
  await expect(fieldOf(page, 'Region').locator('option')).not.toContainText(['global'])
  await typeProject(page, given)
  await settled(page)
  await button(page, 'Look at it').click()
  const there = main(page).getByRole('region', { name: /are there$/ })
  await there.getByRole('button', { name: new RegExp(`^Handbook .*${given.stores.handbook}`) }).click()
  await testedWell(page)
  await expect(fieldOf(page, 'Corpus')).toHaveValue(given.stores.handbook)
  await expect(seen(page)).toContainText(`${given.stores.handbook} · 6 documents`)
  await expect(seen(page).getByRole('table', { name: 'Examples of what is in it' })).toContainText('.pdf')
  await expect(seen(page)).not.toContainText('Refunds of large groups')
  await expect(seen(page)).toContainText('Rights by person: on our side')
  await seen(page).getByText('What works differently here').click()
  await expect(seen(page)).toContainText('It compares only what is meant, with a model of its own, and looks for no words.')
  await expect(fieldOf(page, 'Field in the index for “Who may see it”')).toHaveValue('groups')
  await expectAccessible(page)
  await keep(page)
  await expect(usedNow(page)).toContainText(`RAG Engine, ${given.stores.handbook}`)
  expect(await page.content()).not.toContain('PRIVATE KEY')

  await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/test`)
  await searches(page, 'How much is the refund for a night?')
  await expect(main(page).locator('[data-part]').first()).toContainText('The refund is 80 euros for a night.')
  await expect(main(page)).not.toContainText('900 euros')
  const other = await context.browser()!.newContext()
  const legal = await open(bench, other, `knowledge-bases/${base}/test`, { name: 'Leah Legal', groups: ['legal'] })
  await searches(legal, 'What is the refund of a large group?')
  await expect(main(legal).locator('[data-part]')).toHaveCount(1)
  await expect(main(legal).locator('[data-part]')).toContainText('900 euros')
  await other.close()
})

test('a base with documents keeps its vectors there, and their texts only after somebody has said why and somebody else has agreed', async ({ context, bench }) => {
  const { page, base, given, at } = await form(bench, context, {}, [[rule('late'), rule('broken', 40)]])
  const ours = async () => ((await bench.tell('google', { ours: true })) as Array<{ name: string; rows: number; texts: number }>).filter(({ name }) => name.includes(base))
  await expect(main(page)).toContainText('This knowledge base has 2 documents or sources here')
  await expect(fieldOf(page, 'Data store')).toHaveCount(0)
  const tick = main(page).getByRole('checkbox', { name: 'The texts of the documents may lie there, too' })
  await expect(tick).not.toBeChecked()
  await typeProject(page, given)
  // with texts, a reason has to stand there before it is kept
  await tick.check()
  await expect(fieldOf(page, 'Why that is right')).toBeVisible()
  await expectAccessible(page)
  await tick.uncheck()
  await settled(page)
  await button(page, 'Test it').click()
  await testedWell(page)
  await tick.check()
  await expect(main(page)).toContainText('You have changed something since the test.')
  await tick.uncheck()
  await keep(page)
  await expect(usedNow(page)).toContainText('The documents lie in the Runtime, and their vectors are also in an index that the Runtime has made there.')
  await expect(usedNow(page)).toContainText('Searches ask it: 2 documents, 2 parts.', { timeout: 30_000 })
  expect(await ours()).toMatchObject([{ rows: 2, texts: 0 }])
  const [first] = await ours()

  // it signs in with the key that is kept
  await tick.check()
  await button(page, 'Test it').click()
  await testedWell(page)
  await settled(page)
  await button(page, 'Save').click()
  await expect(fieldOf(page, 'Why that is right')).toBeFocused()
  await expect(main(page)).toContainText('Write a longer reason.')
  await fieldOf(page, 'Why that is right').fill('Our model makes long vectors')
  await settled(page)
  await button(page, 'Save').click()
  await expect(dialog(page)).toContainText('Another administrator has to agree first, because the texts of the documents would lie there, too.')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('Our model makes long vectors')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await ours()).toEqual([first!])

  const other = await context.browser()!.newContext()
  const second = await open(bench, other, 'changes', { name: 'Anna Admin' })
  await settled(second)
  await main(second).getByRole('region', { name: 'Waits for another administrator' }).getByRole('button', { name: 'Agree' }).click()
  await dialog(second).getByRole('button', { name: 'Agree now' }).click()
  await second.goto(`${at}/index`)
  await expect(usedNow(second)).toContainText('Their vectors and their texts are also in an index that the Runtime has made there.')
  await expect.poll(ours, { timeout: 30_000 }).toMatchObject([{ rows: 2, texts: 2 }])
  expect((await ours())[0]!.name).not.toBe(first!.name)
  await other.close()
  await page.goto(`${at}/sources`)
  await expect(main(page)).toContainText('Their vectors and their texts are in the index below, too.')
  await page.goto(`${at}/test`)
  await searches(page, 'What happens when an order is late?')
  await expect(main(page).locator('[data-part]').first()).toContainText('An order that comes late')

  // all is written, and Google needs its hours until a search finds it
  await page.route(`**/api/v1/areas/${INDEX_AREA}/knowledge-bases/${base}/index`, async (route) => {
    const answer = await route.fetch()
    const said = await answer.json()
    await route.fulfill({ response: answer, json: { ...said, own: { ...said.own, state: 'settles', waiting: 0 } } })
  })
  await page.goto(`${at}/index`)
  await expect(usedNow(page)).toContainText('The system needs some time until a search finds it, sometimes hours.')
  await expect(usedNow(page).getByRole('alert')).toHaveCount(0)
})

test('what Google refuses is said in the language of the person, and a region that it does not offer cannot be chosen', async ({ context, bench }) => {
  const { page, given } = await form(bench, context)
  await expect(fieldOf(page, 'Region').locator('option')).toContainText(['eu', 'global', 'us'].map((one) => new RegExp(`${one}|`)))
  expect(await fieldOf(page, 'Region').locator('option:not([value=""])').allTextContents()).toEqual(['global', 'eu', 'us'])
  // nothing is written yet: what is missing, and the first of it has the keyboard
  await settled(page)
  await button(page, 'Look at it').click()
  await expect(fieldOf(page, 'Project')).toBeFocused()
  await typeProject(page, given)
  await fieldOf(page, KEY_FILE).fill('{"type":"something-else"}')
  await button(page, 'Look at it').click()
  await expect(main(page)).toContainText('the key file of a service account')
  await expect(fieldOf(page, 'Project')).toHaveValue(given.project)
  await fieldOf(page, KEY_FILE).fill(given.keyFile)
  await fieldOf(page, 'Project').fill('somebody-elses')
  await button(page, 'Look at it').click()
  await expect(alert(page)).toContainText('The account may not do what is needed there.')
  await expect(alert(page)).toContainText('Discovery Engine Viewer')
  await expectAccessible(page)
  await fieldOf(page, 'Project').fill(given.project)
  await bench.tell('google', { fault: { fault: 'unavailable', times: 1000 } })
  await button(page, 'Look at it').click()
  await expect(alert(page)).toContainText('The system cannot be reached.', { timeout: 30_000 })
  await bench.tell('google', { settle: true })
  // another region has none, and the list of before is gone
  await button(page, 'Look at it').click()
  await expect(main(page).getByRole('region', { name: /there$/ })).toBeVisible()
  await fieldOf(page, 'Region').selectOption('global')
  await expect(main(page).getByRole('region', { name: /there$/ })).toHaveCount(0)
  await button(page, 'Look at it').click()
  await expect(main(page)).toContainText('There is none in this project and region that the account may see.')
})

test('99 data stores can be searched, and the page fits on a phone, in German and dark', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'de-DE', hasTouch: true, isMobile: true })
  const base = await madeBase(bench, { title: 'Kundendienst', area: INDEX_AREA })
  const given = (await bench.tell('google', { more: 99 })) as AtGoogle
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=vertex-ai-search`)
  await fieldOf(page, 'Projekt').fill(given.project)
  await fieldOf(page, 'Region').selectOption('us')
  await main(page).locator('[data-field="way"] select').selectOption('key')
  await fieldOf(page, 'Schlüsseldatei des Dienstkontos, wird nie wieder gezeigt').fill(given.keyFile)
  await unfold(page)
  await fieldOf(page, 'Adresse eines privaten Wegs').fill(given.url)
  await fieldOf(page, 'Verschlüsselung').selectOption({ value: 'off' })
  await settled(page)
  await button(page, 'Ansehen').click()
  const there = main(page).getByRole('region', { name: '99 sind da' })
  await expect(there.getByRole('button')).toHaveCount(99)
  await there.getByRole('searchbox').fill('department 42')
  await expect(there.getByRole('button')).toHaveCount(1)
  await there.getByRole('searchbox').fill('nobody')
  await expect(there).toContainText('Keiner hat das im Namen.')
  await fits(page)
  await expectAccessible(page)
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await fits(page)
  }
  await fieldOf(page, 'Region').selectOption('eu')
  await button(page, 'Ansehen').click()
  await main(page).getByRole('region', { name: /sind da$/ }).getByRole('button', { name: new RegExp(given.stores.files) }).click()
  await expect(seen(page)).toContainText('6 Dokumente, 6 Abschnitte')
  await expect(seen(page)).toContainText('Refunds.pdf, Seite 1')
  await expect(seen(page)).toContainText('Eigene Rangfolge: ja')
  await fits(page)
  await expectAccessible(page)
  // every button and every field can be hit with a thumb
  expect(await main(page).locator('button, select, input:not([type=checkbox]):not([type=radio])').evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().height < 44).map((one) => one.outerHTML.slice(0, 120)))).toEqual([])
  await context.close()
})
