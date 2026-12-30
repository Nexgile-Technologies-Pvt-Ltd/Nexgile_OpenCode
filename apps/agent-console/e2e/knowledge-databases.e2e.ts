/** An index of a knowledge base in Neo4j, SingleStore or ArangoDB, and what each store can do, on the page "Where the index of a knowledge base lies" (KNW-2, #2156). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type GivenBase, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { type Database, fieldOf, IN_DATABASES, INDEX_AREA, type InDatabase, testedWell, typeDatabase } from './support/indexes.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name, exact: typeof name === 'string' })
const dialog = (page: Page) => page.getByRole('dialog')
const usedNow = (page: Page) => main(page).getByRole('region', { name: /Used now$/ })
const does = (page: Page) => main(page).locator('[data-does]').first()
const rows = (page: Page) => main(page).getByRole('table', { name: 'What each store can do' }).locator('tbody').getByRole('row')
/** What stands in the row of a store, without the names of the columns that a phone shows. */
const rowOf = async (page: Page, store: string): Promise<string[]> => (await main(page).locator(`[data-does="${store}"]`).getByRole('cell').allInnerTexts()).map((text) => text.replace(/^.*: /, ''))

async function open(bench: Bench, context: BrowserContext, path: string, { name = 'Adam Admin', roles = ['administrator'], groups = ['staff'] }: { name?: string; roles?: string[]; groups?: string[] } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [INDEX_AREA]: roles }, { groups })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${INDEX_AREA}/${path}`)
  return page
}
async function form(bench: Bench, context: BrowserContext, store: Database, changes: GivenBase['changes'] = []) {
  const base = await madeBase(bench, { title: 'Help desk', area: INDEX_AREA, changes })
  const given = (await bench.tell('database_index', { store })) as InDatabase
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=${store}`)
  await expect(button(page, 'Test it')).toBeVisible()
  return { page, base, given, at: `${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}` }
}
async function keep(page: Page, asked: RegExp): Promise<void> {
  await settled(page)
  await button(page, 'Keep it').click()
  await expect(dialog(page).getByRole('heading')).toHaveText(asked)
  await dialog(page).getByLabel(REASON).fill('The help desk works with it')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
}
async function searches(page: Page, question: string): Promise<void> {
  await fieldOf(page, 'Question').fill(question)
  await button(page, 'Search').click()
}
const parts = (page: Page) => main(page).locator('[data-part]')

for (const store of Object.keys(IN_DATABASES) as Database[]) {
  const [title] = IN_DATABASES[store]
  test(`${title}: an index that is there is tested and kept, and each person finds in it only what they may see`, async ({ context, bench }) => {
    const { page, base, given, at } = await form(bench, context, store)
    await typeDatabase(page, store, given)
    await settled(page)
    await button(page, 'Test it').click()
    await testedWell(page)
    for (const [ours, field] of [['Text', 'content'], ['Vector', 'content_vector'], ['Title', 'title'], ['Address of the source', 'url'], ['Who may see it', 'groups'], ['Date', 'changed']] as const) await expect(fieldOf(page, `Field in the index for “${ours}”`)).toHaveValue(field)
    await expect(main(page).locator('[data-ours="vector"]')).toContainText('256 numbers, fits')
    // the title of a part that this person may not see is not among the examples
    await expect(main(page).locator('[data-seen]')).toContainText('6 parts')
    await expect(main(page).locator('[data-seen]')).not.toContainText('Refunds of large groups')
    await fits(page)
    await expectAccessible(page)
    await keep(page, /^Search in this index of .+ from now on\?$/)
    await expect(usedNow(page)).toContainText(`${title}, ${given.index}`)
    // the password stands nowhere any more, and nobody compares stores when one is connected
    expect(await page.content()).not.toContain('made-up:password')
    await expect(main(page).getByRole('table', { name: 'What each store can do' })).toHaveCount(0)
    await expectAccessible(page)

    await page.goto(`${at}/test`)
    await searches(page, 'How much is the refund for a night?')
    await expect(parts(page).first()).toContainText('The refund is 80 euros for a night.')
    await searches(page, 'What is the refund of a large group?')
    await expect(parts(page).first()).toBeVisible()
    await expect(main(page)).not.toContainText('900 euros')
    const other = await context.browser()!.newContext()
    const legal = await open(bench, other, `knowledge-bases/${base}/test`, { name: 'Leah Legal', groups: ['legal'] })
    await searches(legal, 'What is the refund of a large group?')
    await expect(parts(legal)).toHaveCount(1)
    await expect(parts(legal)).toContainText('900 euros')
    await other.close()

    // the database is away: the page says that it is the index, and nothing is made up
    await bench.tell('database_index', { store, answers: false })
    await searches(page, 'How long is the holiday?')
    await expect(main(page).getByRole('alert')).toContainText('The index of your company does not answer now.', { timeout: 30_000 })
    await bench.tell('database_index', { store, answers: true })
    await searches(page, 'How long is the holiday of a person?')
    await expect(parts(page).first()).toBeVisible({ timeout: 30_000 })
  })

  test(`${title}: a base with documents gets an index of its own there, and goes back without it`, async ({ context, bench }) => {
    const { page, given, at } = await form(bench, context, store, [[rule('late'), rule('broken', 40)]])
    await expect(main(page)).toContainText('This knowledge base has 2 documents or sources here')
    await expect(main(page).getByRole('radio')).toHaveCount(0)
    // nothing is to be decided here, and the table is about an index that the Runtime makes
    await expect(main(page).locator('section[data-does]')).toHaveAttribute('data-does', 'write')
    await expect(button(page, 'Make a new one')).toHaveCount(0)
    await typeDatabase(page, store, given, { isOurs: true })
    await settled(page)
    await button(page, 'Test it').click()
    await expect(main(page).getByText(/^A small index was made, written, searched and deleted again in [\d,]+ ms\./)).toBeVisible({ timeout: 20_000 })
    await expectAccessible(page)
    await keep(page, /^Let the Runtime make an index in .+ for this knowledge base\?$/)
    await expect(usedNow(page)).toContainText('Searches ask it: 2 documents, 2 parts.', { timeout: 30_000 })
    await page.goto(`${at}/test`)
    await searches(page, 'What happens when an order is late?')
    await expect(parts(page).first()).toContainText('An order that comes late')
    // away: the base is searched in the database of the Runtime, and people notice nothing
    await bench.tell('database_index', { store, answers: false })
    await searches(page, 'What happens when an order comes too late?')
    await expect(parts(page).first()).toContainText('An order that comes late', { timeout: 30_000 })
    await bench.tell('database_index', { store, answers: true })

    await page.goto(`${at}/index`)
    await settled(page)
    await button(page, 'Take the index away').click()
    await dialog(page).getByLabel(REASON).fill('We go back')
    await dialog(page).getByRole('button', { name: 'Take it away' }).click()
    await expect(usedNow(page)).toHaveCount(0)
    await page.goto(`${at}/test`)
    await searches(page, 'What happens when an order is late?')
    await expect(parts(page).first()).toContainText('An order that comes late')
  })
}

test('what each store can do stands beside the form, for an index that is there and for a new one', async ({ context, bench }) => {
  const base = await madeBase(bench, { title: 'Help desk', area: INDEX_AREA })
  const page = await open(bench, context, `knowledge-bases/${base}/index`)
  await expect(rows(page)).toHaveCount(6)
  expect(await rows(page).getByRole('rowheader').allInnerTexts()).toEqual(['Vertex AI Search', 'RAG Engine', 'Neo4j', 'SingleStore', 'YugabyteDB', 'ArangoDB'])
  expect([await rowOf(page, 'neo4j'), await rowOf(page, 'rag-engine')]).toEqual([['there', 'there', 'there', 'there', 'there'], ['no', 'there', 'there', 'there', 'there']])
  await expect(does(page)).toContainText('“here” means: the store cannot do it, so the Runtime does it. Nothing gets lost without a word.')
  await expect(does(page)).toContainText('Whoever does it, the Runtime checks once more who may see what was found.')
  await expectAccessible(page)

  // whoever has decided chooses a store next, and what they decided goes along
  await button(page, 'Make a new one').click()
  await expect(main(page).locator('[data-store="vertex-ai-search"]').getByRole('link')).toBeFocused()
  expect([await rowOf(page, 'neo4j'), await rowOf(page, 'rag-engine')]).toEqual([['here', 'there', 'here', 'there', 'no gap'], ['here', 'there', 'here', 'here', 'no gap']])
  await main(page).locator('[data-store="neo4j"]').getByRole('link').click()
  const [thatIsThere, ours] = [main(page).getByRole('radio', { name: 'Search in an index that is there' }), main(page).getByRole('radio', { name: 'Keep our vectors there' })]
  await expect(ours).toBeChecked()
  await expect(does(page)).toContainText('With a new one that the Runtime makes')
  await expectAccessible(page)

  // beside the form the same button leads into it, and both always say the same
  await fieldOf(page, 'Machine').fill('graph.example.com')
  await button(page, 'Use an index that is there').click()
  await expect(thatIsThere).toBeFocused()
  await expect(thatIsThere).toBeChecked()
  await expect(does(page)).toContainText('With an index that is there already')
  await expect(fieldOf(page, 'Machine')).toHaveValue('graph.example.com')
  await expect(fieldOf(page, 'Label of the nodes')).toBeVisible()
  await ours.check()
  await expect(does(page)).toContainText('With a new one that the Runtime makes')
  await expect(fieldOf(page, 'Label of the nodes')).toHaveCount(0)

  // all of them, and the one that is chosen among the others
  await button(page, 'Show all 17 stores').click()
  await expect(rows(page)).toHaveCount(17)
  await expect(main(page).locator('[data-store]')).toHaveCount(17)
  expect([await rowOf(page, 'neptune'), await rowOf(page, 'pgvector')]).toEqual([['no', 'no', 'no', 'no', 'no'], ['here', 'there', 'here', 'there', 'no gap']])
  await expect(does(page)).toContainText('“no” means: nobody does it, or the Runtime makes no index in this store.')
  await expectAccessible(page)
})

test('a store that is only read offers no new one, and says it; one that stands behind the card has its row, too', async ({ context, bench }) => {
  const base = await madeBase(bench, { title: 'Help desk', area: INDEX_AREA })
  const page = await open(bench, context, `knowledge-bases/${base}/index?store=neptune`)
  await expect(rows(page)).toHaveCount(7)
  expect(await rowOf(page, 'neptune')).toEqual(['here', 'no', 'there', 'there', 'there'])
  await expect(does(page)).toContainText('The Runtime makes no index of its own in Neptune Database.')
  await expect(button(page, 'Make a new one')).toHaveCount(0)
  await button(page, 'Use an index that is there').click()
  // the first field of the form
  await expect(fieldOf(page, 'Address')).toBeFocused()
  await expectAccessible(page)
  // somebody who wanted a new one, and looks at a store that is only read, is told the truth about it
  await page.goto(`${bench.address}/areas/${INDEX_AREA}/knowledge-bases/${base}/index`)
  await button(page, 'Make a new one').click()
  await button(page, /^11 more/).click()
  await main(page).locator('[data-store="neptune"]').getByRole('link').click()
  await expect(does(page)).toContainText('With an index that is there already')
  await expect(main(page).getByText('Nothing is written into it.')).toBeVisible()
})

test('with the keyboard and on a phone: every store has its row, one below the other', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', locale: 'de-DE' })
  const base = await madeBase(bench, { title: 'Kundendienst', area: INDEX_AREA })
  const page = await open(bench, context, `knowledge-bases/${base}/index`)
  await expect(main(page).getByRole('heading', { name: 'Was jeder Speicher kann' })).toBeVisible()
  await fits(page)
  await main(page).getByRole('button', { name: 'Alle 17 Speicher zeigen' }).focus()
  await page.keyboard.press('Enter')
  await expect(main(page).locator('tr[data-does]')).toHaveCount(17)
  expect(await rowOf(page, 'qdrant')).toEqual(['hier', 'dort', 'dort', 'dort', 'dort'])
  await fits(page)
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Einen neuen anlegen' }).focus()
  await page.keyboard.press('Enter')
  await expect(main(page).getByRole('combobox', { name: 'Speicher' })).toBeFocused()
  await main(page).getByRole('combobox', { name: 'Speicher' }).selectOption('singlestore')
  await expect(main(page).getByRole('radio', { name: 'Unsere Vektoren dort ablegen' })).toBeChecked()
  await fits(page)
  await context.close()
})
