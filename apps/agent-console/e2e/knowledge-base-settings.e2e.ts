/** How a knowledge base searches (KBS-4, #1997), on its page: what is wrong is said before it is sent, what is new answers in one step, and nobody loses the changes of another person. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { BASE_AREA, type GivenBase, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
/** This one has a model for the meaning. */
const MEANING_AREA = 'papyrus'

interface Asked extends GivenBase {
  roles?: string[]
}

async function settingsOf(bench: Bench, context: BrowserContext, page: Page, { roles = ['administrator', 'support'], ...base }: Asked = {}) {
  const area = base.area ?? BASE_AREA
  const id = await madeBase(bench, { changes: [[rule('late')]], ...base })
  await bench.signInAs(context, 'Ada Admin', { [area]: roles })
  await page.goto(`${bench.address}/areas/${area}/knowledge-bases/${id}/how`)
  await expect(main(page)).toContainText('These settings hold for every agent')
  const api = `${bench.address}/api/v1/areas/${area}/knowledge-bases/${id}`
  const origin = new URL(bench.address).origin
  const settings = async (): Promise<any> => (await page.request.get(`${api}/settings`)).json()
  const search = async (question: string, more: object = {}): Promise<string[]> => {
    const answer = await page.request.post(`${api}/search`, { headers: { origin }, data: { question, ...more } })
    if (!answer.ok()) throw new Error(await answer.text())
    return (await answer.json()).parts.map(({ document }: { document: { name: string } }) => document.name)
  }
  /** Somebody else, in another window. */
  const others = async (change: object): Promise<void> => {
    const { seen } = await settings()
    const answer = await page.request.patch(`${api}/settings`, { headers: { origin }, data: { ...change, seen } })
    if (!answer.ok()) throw new Error(await answer.text())
  }
  const keep = async (): Promise<void> => {
    await main(page).getByRole('button', { name: 'Keep these settings' }).click()
    await dialog(page).getByRole('button', { name: 'Keep them' }).click()
    await expect(dialog(page)).toHaveCount(0)
  }
  return { id, api, settings, search, others, keep }
}

test('what cannot be is said beside its field before anything is sent, and the keyboard goes to the first of them', async ({ page, context, bench }) => {
  const { settings } = await settingsOf(bench, context, page)
  const keep = main(page).getByRole('button', { name: 'Keep these settings' })
  const [limit, length, shared] = [main(page).getByLabel('Parts for the agent'), main(page).getByLabel('Characters of a part'), main(page).getByLabel('Characters that two parts share')]
  // nothing is different yet, so there is nothing to keep
  await expect(keep).toHaveCount(0)
  for (const parts of ['0', '1000', '-3', '1.5', 'ten', '']) {
    await limit.fill(parts)
    await keep.click()
    await expect(main(page)).toContainText('Write a whole number from 1 to 50.')
    await expect(limit).toBeFocused()
  }
  await limit.fill('8')
  // two parts cannot share more than they have
  await length.fill('400')
  await shared.fill('900')
  await keep.click()
  await expect(main(page)).toContainText('Write a whole number that is at most half of the characters of a part.')
  await expect(shared).toBeFocused()
  await length.fill('100')
  await keep.click()
  await expect(main(page)).toContainText('Write a whole number from 200 to 4,000.')
  await expect(length).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
  // a score of 1 would find nothing, so there is none
  await main(page).getByRole('slider', { name: /^Lowest score/ }).focus()
  await page.keyboard.press('End')
  await expect(main(page)).toContainText('Lowest score: 0.95')
  await main(page).getByRole('button', { name: 'Undo' }).click()
  await expect(keep).toHaveCount(0)
  expect((await settings()).settings).toMatchObject({ limit: 5, least: 0 })
})

test('conditions: a document without the field goes, unless somebody says that it stays, and a search holds to it', async ({ page, context, bench }) => {
  const of = (key: string, fields?: Record<string, string[]>) => ({ ...rule(key), ...(fields && { fields }) })
  const { search, settings, keep } = await settingsOf(bench, context, page, { changes: [[of('one', { country: ['DE'] }), of('two', { country: ['AT', 'DE'] }), of('three', { country: ['FR'] }), of('four'), of('five')]] })
  const all = ['five', 'four', 'one', 'three', 'two']
  const found = async (): Promise<string[]> => [...new Set(await search('order late refunded', { limit: 50 }))].toSorted()
  expect(await found()).toEqual(all)
  await main(page).getByRole('button', { name: 'Add a condition' }).click()
  const condition = main(page).locator('[data-condition="0"]')
  await expect(condition.getByLabel('Field', { exact: true })).toBeFocused()
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await expect(main(page)).toContainText('Condition 1 needs the name of a field, which begins with a letter.')
  await condition.getByLabel('Field', { exact: true }).fill('country')
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await expect(main(page)).toContainText('Condition 1 needs 1 to 50 values of at most 200 characters.')
  await condition.getByRole('combobox').selectOption({ label: 'is one of' })
  await condition.getByLabel('Values, with commas between them').fill('DE, CH')
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await expect(dialog(page)).toContainText('Only documents with: country is one of DE or CH (now all documents)')
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await found()).toEqual(['one', 'two'])
  await condition.getByRole('checkbox', { name: 'Also documents without this field' }).check()
  await keep()
  expect(await found()).toEqual(['five', 'four', 'one', 'two'])
  // a try with other settings finds something else, and changes nothing
  expect([...new Set(await search('order late refunded', { tries: { where: [{ field: 'country', is: 'equals', values: ['FR'] }] } }))].toSorted()).toEqual(['three'])
  expect(await found()).toEqual(['five', 'four', 'one', 'two'])
  await condition.getByRole('button', { name: 'Take out condition 1' }).click()
  await keep()
  expect(await found()).toEqual(all)
  expect((await settings()).settings.where).toEqual([])
})

test('whoever goes on right after saving keeps what they write, also when the page hears only then what holds', async ({ page, context, bench }) => {
  const { settings, others, keep } = await settingsOf(bench, context, page)
  const [limit, length] = [main(page).getByLabel('Parts for the agent'), main(page).getByLabel('Characters of a part', { exact: true })]
  await limit.fill('15')
  let letThrough = (): void => {}
  const held = new Promise<void>((done) => (letThrough = done))
  await page.route(/\/settings$/, async (route) => {
    if (route.request().method() === 'GET') await held
    await route.continue()
  })
  await keep()
  await length.fill('900')
  // somebody else was there in the same moment: what this person has not touched since is as it holds now
  await others({ alike: 'once' })
  letThrough()
  await expect(main(page).getByLabel('When parts are alike')).toHaveValue('once')
  await expect(length).toHaveValue('900')
  await expect(limit).toHaveValue('15')
  await keep()
  // another length reads the document again, and until then the one before holds
  const holds = await settings()
  expect(holds.rebuild?.settings ?? holds.settings).toMatchObject({ limit: 15, alike: 'once', length: 900 })
})

test('somebody else changes the settings meanwhile: the page says what, and only what this person has changed is sent', async ({ page, context, bench }) => {
  const { settings, others, keep } = await settingsOf(bench, context, page)
  await main(page).getByLabel('Parts for the agent').fill('15')
  await others({ alike: 'once' })
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toContainText('Somebody else was faster.')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(main(page)).toContainText('Somebody else has changed these settings meanwhile')
  await expect(main(page)).toContainText('Other than when you began: When parts are alike.')
  await expect(main(page).getByLabel('Parts for the agent')).toHaveValue('15')
  await keep()
  expect((await settings()).settings).toMatchObject({ limit: 15, alike: 'once' })
  await expect(main(page).getByLabel('When parts are alike')).toHaveValue('once')
  await expect(main(page)).not.toContainText('Somebody else has changed')
})

test('a version that changed how the base is searched says which settings, with what held before', async ({ page, context, bench }) => {
  const { others } = await settingsOf(bench, context, page)
  await others({ meaning: 0.3, limit: 8 })
  await main(page).getByRole('link', { name: 'Versions', exact: true }).click()
  await main(page).getByRole('link', { name: 'What is different in version 2' }).click()
  await expect(main(page)).toContainText('No document is different.')
  await expect(main(page).locator('[data-settings] li')).toHaveText(['Weight of the meaning: 0.3 instead of 0.6', 'Parts for the agent: 8 instead of 5'])
  // the other way round, and beside nothing
  await main(page).getByRole('combobox', { name: /^From/ }).selectOption({ label: 'Version 2' })
  await main(page).getByRole('combobox', { name: /^To/ }).selectOption({ label: 'Version 1' })
  await expect(main(page).locator('[data-settings] li').first()).toHaveText('Weight of the meaning: 0.6 instead of 0.3')
  await main(page).getByRole('combobox', { name: /^From/ }).selectOption({ value: '0' })
  await expect(main(page).locator('[data-what=added]')).toHaveCount(1)
  await expect(main(page).locator('[data-settings]')).toHaveCount(0)
})

test('a new length reads all documents again: everybody finds what they found until it is done, and then the new parts answer', async ({ page, context, bench }) => {
  const long = Array.from({ length: 40 }, (_, i) => `Rule ${i + 1}: an order that comes late is refunded with ${i + 1} percent.`).join('\n\n')
  const { settings, search, api } = await settingsOf(bench, context, page, { area: MEANING_AREA, changes: [[{ ...rule('late'), text: long }]] })
  const parts = async (): Promise<number> => (await (await page.request.get(api)).json()).parts
  const before = await parts()
  await bench.tell('holdMeaning', { isHeld: true })
  try {
    await main(page).getByLabel('Characters of a part').fill('300')
    await main(page).getByLabel('Characters that two parts share').fill('40')
    await main(page).getByRole('button', { name: 'Keep these settings' }).click()
    await expect(dialog(page)).toContainText('All documents are read again')
    await dialog(page).getByRole('button', { name: 'Keep them' }).click()
    await expect(main(page)).toContainText('All documents are being read again')
    await expect(main(page)).toContainText('For parts of 300 characters, of which two share 40.')
    await expect(main(page).getByRole('progressbar')).toBeVisible()
    expect(await parts()).toBe(before)
    expect((await settings()).settings.length).not.toBe(300)
    // a colleague who opens the page now sees it too
    await page.reload()
    await expect(main(page)).toContainText('All documents are being read again')
  } finally {
    await bench.tell('holdMeaning', { isHeld: false })
  }
  await expect(main(page).getByRole('progressbar')).toHaveCount(0, { timeout: 60_000 })
  await expect(main(page).getByLabel('Characters of a part')).toHaveValue('300')
  expect(await parts()).toBeGreaterThan(before)
  expect(await search('late refunded')).toContain('late')
})

/** Its title stands nowhere else, so the model has to work out its meaning: that of a document which is somewhere in the area already is copied. */
const late = () => ({ ...rule('late'), title: `Rule for late ${crypto.randomUUID()}` })

test('documents that an older version has read are counted, and one press has them read again beside the ones that answer', async ({ page, context, bench }) => {
  const { id, settings, search, api } = await settingsOf(bench, context, page, { area: MEANING_AREA, changes: [[late(), rule('lost')]] })
  await expect(main(page)).not.toContainText('read by an older version')
  await bench.tell('readBefore', { area: MEANING_AREA, base: id, others: ['late'] })
  // the first page of the base says it, and leads there
  await page.goto(`${bench.address}/areas/${MEANING_AREA}/knowledge-bases/${id}`)
  await expect(main(page)).toContainText('2 documents were read by an older version')
  await main(page).getByRole('link', { name: 'Have them read again' }).click()
  await expect(main(page)).toContainText('each part of a long table names its columns now')
  // looking at it and going back changes nothing
  const press = main(page).getByRole('button', { name: 'Read them again' })
  await press.click()
  await expect(dialog(page)).toContainText('this costs money')
  await expect(dialog(page)).toContainText('a new version of the knowledge base')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  expect(await settings()).toMatchObject({ rebuild: null, readBefore: 2 })

  await bench.tell('holdMeaning', { isHeld: true })
  try {
    await press.click()
    await dialog(page).getByRole('button', { name: 'Read them again' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(main(page).getByRole('progressbar', { name: 'Older documents are being read again' })).toBeVisible()
    await expect(main(page)).toContainText('Until it is done, everybody finds what they found before.')
    // a colleague who opens the page now sees it too, and nobody can press a second time
    await page.reload()
    await expect(main(page).getByRole('progressbar', { name: 'Older documents are being read again' })).toBeVisible()
    await expect(press).toHaveCount(0)
    expect(await (await page.request.get(api)).json()).toMatchObject({ latest: 1, inUse: 1 })
  } finally {
    await bench.tell('holdMeaning', { isHeld: false })
  }
  await expect(main(page)).toContainText('The older documents are read again. Those with other parts are a new version now.', { timeout: 60_000 })
  await expect(main(page)).not.toContainText('were read by an older version')
  expect(await (await page.request.get(api)).json()).toMatchObject({ latest: 2, inUse: 2, readBefore: 0 })
  expect(await search('late')).toContain('late')
  await main(page).getByRole('link', { name: 'Versions' }).click()
  await expect(main(page)).toContainText('Older documents read again, 1 with other parts')
})

test('when every file gives what it gave before, the page says so and there is no new version', async ({ page, context, bench }) => {
  const { id, api } = await settingsOf(bench, context, page)
  await bench.tell('readBefore', { area: BASE_AREA, base: id })
  await page.reload()
  await expect(main(page)).toContainText('1 document was read by an older version')
  await main(page).getByRole('button', { name: 'Read them again' }).click()
  // this area has no model for the meaning, so there is nothing to pay
  await expect(dialog(page)).toContainText('Each file is read once more in the background.')
  await expect(dialog(page)).not.toContainText('costs money')
  await dialog(page).getByRole('button', { name: 'Read them again' }).click()
  await expect(main(page)).toContainText('all of them have the same parts as before')
  expect(await (await page.request.get(api)).json()).toMatchObject({ latest: 1, readBefore: 0 })
})

test('reading older documents again can be given up, and whoever only searches does not hear of them', async ({ page, context, bench }) => {
  const { id, settings } = await settingsOf(bench, context, page, { area: MEANING_AREA, searchers: ['support'], changes: [[late()]] })
  await bench.tell('holdMeaning', { isHeld: true })
  try {
    await bench.tell('readBefore', { area: MEANING_AREA, base: id, others: ['late'] })
    await page.reload()
    await main(page).getByRole('button', { name: 'Read them again' }).click()
    await dialog(page).getByRole('button', { name: 'Read them again' }).click()
    await expect(main(page).getByRole('progressbar', { name: 'Older documents are being read again' })).toBeVisible()
    await main(page).getByRole('button', { name: 'Give it up' }).click()
    await expect(dialog(page)).toContainText('Stop reading them again')
    await dialog(page).getByRole('button', { name: 'Give it up' }).click()
    await expect(main(page).getByRole('progressbar')).toHaveCount(0)
    await expect(main(page)).toContainText('1 document was read by an older version')
    expect(await settings()).toMatchObject({ rebuild: null, readBefore: 1 })
  } finally {
    await bench.tell('holdMeaning', { isHeld: false })
  }
  await bench.signInAs(context, 'Sven Searcher', { [MEANING_AREA]: ['support'] })
  await page.goto(`${bench.address}/areas/${MEANING_AREA}/knowledge-bases/${id}/how`)
  await expect(main(page)).toContainText('Way')
  await expect(main(page)).not.toContainText('older version')
})

test('where the owner approves, new settings wait, and the old ones answer until then', async ({ page, context, bench }) => {
  const { settings, api } = await settingsOf(bench, context, page, { owner: 'librarian', needsApproval: true })
  await main(page).getByLabel('Parts for the agent').fill('3')
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await expect(dialog(page)).toContainText('They are a new version of the knowledge base, which waits until the owner has approved it.')
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).toContainText('Version 2 waits for librarian')
  expect(await (await page.request.get(api)).json()).toMatchObject({ latest: 2, inUse: 0 })
  await expect(main(page).getByLabel('Parts for the agent')).toHaveValue('3')
  expect((await settings()).settings.limit).toBe(3)
})

test('what an area lacks is said beside the setting: no model for the meaning, none that sorts, none that may write drafts', async ({ page, context, bench }) => {
  await settingsOf(bench, context, page)
  await expect(main(page)).toContainText('This area has no model for the meaning, so only the words are compared.')
  await main(page).getByLabel('Way').selectOption('words')
  await expect(main(page)).not.toContainText('This area has no model for the meaning')
  await expect(main(page).getByRole('slider', { name: /^Weight of the meaning/ })).toHaveCount(0)
  await main(page).getByRole('switch', { name: 'Ask with a drafted answer' }).click()
  await main(page).getByLabel('At most for drafts in a day, in US dollars').fill('0')
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await expect(main(page)).toContainText('Write an amount from 0.01 to 1,000.')
  await main(page).getByLabel('At most for drafts in a day, in US dollars').fill('1.000')
  await main(page).getByRole('button', { name: 'Keep these settings' }).click()
  await expect(main(page)).toContainText('This can be read in two ways.')
})
