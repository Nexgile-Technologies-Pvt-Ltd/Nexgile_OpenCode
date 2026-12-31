/**
 * Several knowledge bases that are searched as one (KNW-8), on the page "Test a search" of all of them: which were asked for a question and why, what they gave in one
 * order, and how often the known questions reach the right one. What happens when the answer to a button goes wrong is in `buttons.e2e.ts`.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, type GivenBase, madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name, exact: true })
const part = (page: Page, number: number): Locator => main(page).locator('[data-part]').nth(number - 1)
const card = (page: Page, name: string): Locator => main(page).getByRole('region', { name })
/** This one has a model for the meaning. */
const MEANING_AREA = 'papyrus'

const THINGS = ['lanterns', 'parking', 'travel', 'meals', 'badges', 'shops'] as const
type Thing = (typeof THINGS)[number]
const titleOf = (thing: string): string => `About ${thing}`
const OPENING = '# Opening\n\nThe house opens at seven and closes at nine in the evening.'

interface Made extends GivenBase {
  things?: readonly Thing[]
  roles?: string[]
  /** Other settings of one of them. */
  of?: Partial<Record<Thing, GivenBase>>
}
/** So many bases with one label, each about one thing, and somebody who may do everything in them. */
async function groupOf(bench: Bench, context: BrowserContext, page: Page, { things = THINGS, roles = ['administrator', 'support'], area = MEANING_AREA, of = {}, ...all }: Made = {}) {
  const label = `group-${crypto.randomUUID().slice(0, 8)}`
  const ids = Object.fromEntries(await Promise.all(things.map(async (thing) => [thing, await madeBase(bench, {
    area, labels: [label], title: titleOf(thing), about: `What holds for ${thing}.`, changes: [[{ key: thing, title: `Rule for ${thing}`, text: `# ${thing}\n\nWhoever is responsible for ${thing} answers within two days.` }]], ...all, ...of[thing],
  })] as const))) as Record<Thing, string>
  const me = await bench.signInAs(context, 'Ada Admin', { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}`
  const origin = new URL(bench.address).origin
  const get = async (more: string): Promise<any> => (await page.request.get(`${api}/${more}`)).json()
  const send = async (method: string, more: string, data: object = {}): Promise<any> => {
    const answer = await page.request.fetch(`${api}/${more}`, { method, headers: { origin }, data })
    if (!answer.ok()) throw new Error(`${more}: ${answer.status()} ${await answer.text()}`)
    return answer.json()
  }
  const at = `${bench.address}/areas/${area}/knowledge-bases`
  const search = async (question: string): Promise<void> => {
    await main(page).getByLabel('Question', { exact: true }).fill(question)
    await button(page, 'Search').click()
  }
  const isKnown = (thing: Thing, question: string) => send('POST', `knowledge-bases/${ids[thing]}/questions`, { question, right: [{ document: thing }] })
  return { label, ids, me, at, api, get, send, search, isKnown }
}
const pills = (page: Page, list: 'Asked' | 'Not asked'): Locator => main(page).getByRole('list', { name: list, exact: true }).getByRole('listitem')

test('from one label: which ones were asked and why, one order, the measurement, and a description that is repaired', async ({ page, context, bench }) => {
  test.slow()
  const { label, ids, at, get, search, isKnown } = await groupOf(bench, context, page)
  await isKnown('lanterns', 'Who answers for lanterns?')
  await isKnown('meals', 'Who answers for meals?')
  // nothing that the base of the shops says about itself has these words, and two others say them
  await isKnown('shops', 'Do lanterns and parking, travel or meals and badges close at noon?')

  // from the list of all of them, by the label
  await page.goto(at)
  await main(page).getByLabel('Label').selectOption(label)
  await expect(main(page).getByRole('row')).toHaveCount(THINGS.length + 1)
  await expect(page).toHaveURL(new RegExp(`label=${label}`))
  await main(page).getByRole('link', { name: 'Test a search' }).click()
  await main(page).getByLabel('Search in').selectOption({ label: `Label “${label}”: 6 knowledge bases` })
  await expect(page).toHaveURL(new RegExp(`/knowledge-bases/_test\\?label=${label}$`))

  // nothing is asked without a question, and the keyboard goes there
  await button(page, 'Search').click()
  await expect(main(page)).toContainText('Write a question first.')
  await expect(main(page).getByLabel('Question', { exact: true })).toBeFocused()

  await search('Who answers for lanterns?')
  await expect(pills(page, 'Asked')).toHaveCount(4)
  await expect(pills(page, 'Not asked')).toHaveCount(2)
  await expect(pills(page, 'Asked').first()).toHaveText(/^About lanterns · [01]\.\d\d$/)
  await expect(main(page)).toContainText('Chosen by what each knowledge base says about itself')
  await expect(part(page, 1)).toContainText('1. Rule for lanterns')
  await expect(part(page, 1)).toContainText('About lanterns')
  await expect(main(page)).toContainText(/\d of \d parts, one order, in [\d,]+ ms/)
  // what was asked stands in no address
  expect(page.url()).not.toContain('answers')
  await main(page).getByText('What each knowledge base gave').click()
  const each = main(page).getByRole('table', { name: 'What each knowledge base gave' }).locator('[data-asked]')
  await expect(each).toHaveCount(6)
  await expect(each.first()).toContainText('1 part')
  await expect(each.last()).toContainText('not asked')

  // three known questions, one of which goes elsewhere
  const right = card(page, 'The right base was asked')
  await expect(right).toContainText('3 questions')
  await right.getByRole('button', { name: 'Run them' }).click()
  await expect(right).toContainText('In 2 of 3 questions.')
  await right.getByRole('link', { name: 'Which question went elsewhere' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'The right base was asked' })).toBeVisible()
  const rows = main(page).locator('[data-question]')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('close at noon?')
  await expect(rows).toContainText('Not found')
  await expect(rows).toContainText('Place 1')
  const measured = page.url()

  // the way from there to its description, and what somebody adds counts at once
  await rows.getByRole('link', { name: 'About shops' }).click()
  await button(page, 'Change').first().click()
  await dialog(page).getByLabel('Questions that it answers').fill('Do lanterns and parking, travel or meals and badges close at noon?')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).toContainText('close at noon?')
  await page.goto(`${at}/_test?label=${label}`)
  await right.getByRole('button', { name: 'Run again' }).click()
  await expect(right).toContainText('In 3 of 3 questions.')
  // the one of before stays as it was
  await page.goto(measured)
  await expect(main(page)).toContainText('In 2 of 3 questions.')
  await main(page).getByLabel('Which questions').selectOption('All')
  await button(page, 'Search').click()
  await expect(rows).toHaveCount(3)
  await page.goBack()
  await expect(rows).toHaveCount(1)
  expect((await get(`knowledge-bases/${ids.shops}`)).examples).toEqual(['Do lanterns and parking, travel or meals and badges close at noon?'])
})

test('the same text in two of them stands there once with both names, and what is right is kept in the base that gave it', async ({ page, context, bench }) => {
  const opening = [{ key: 'opening', title: 'Opening', text: OPENING }]
  const { label, ids, at, get, search } = await groupOf(bench, context, page, { things: ['shops', 'meals'], of: { shops: { changes: [opening] }, meals: { changes: [opening] } } })
  await page.goto(`${at}/_test?label=${label}`)
  await search('When does the house open?')
  await expect(main(page).locator('[data-part]')).toHaveCount(1)
  for (const title of ['About shops', 'About meals']) await expect(part(page, 1)).toContainText(title)
  await expect(main(page)).toContainText('Up to 4 knowledge bases are simply all asked.')
  await expect(pills(page, 'Asked')).toHaveText(['About meals', 'About shops'])
  const right = part(page, 1).getByRole('button', { name: 'Right one' })
  await right.click()
  await expect(right).toHaveAttribute('aria-pressed', 'true')
  await expect(card(page, 'The right base was asked')).toContainText('1 question')
  const kept = await Promise.all([ids.shops, ids.meals].map(async (id) => (await get(`knowledge-bases/${id}/questions`)).count as number))
  expect(kept.toSorted()).toEqual([0, 1])
  // somebody goes to the document and comes back to what they have found
  await part(page, 1).getByRole('link', { name: 'Opening' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Opening' })).toBeVisible()
  await page.goBack()
  await expect(right).toHaveAttribute('aria-pressed', 'true')
  await right.click()
  await expect(card(page, 'The right base was asked')).toContainText('None of these knowledge bases has a question with a known answer yet.')
})

test('a base that is not for somebody is neither searched nor named, and whoever tests for another person hears which one is closed to them', async ({ page, context, bench, browser }) => {
  const name = `Bea ${crypto.randomUUID().slice(0, 8)}`
  const { label, ids, at, search } = await groupOf(bench, context, page, { things: ['shops', 'meals', 'badges'], of: { badges: { searchers: ['board'] } }, roles: ['administrator', 'support', 'board'] })
  const other = await browser.newContext()
  await bench.signInAs(other, name, { [MEANING_AREA]: ['support'] })
  const theirs = await other.newPage()
  /** Anywhere but in the list to choose from: it also has the bases of other tests, which have the same names. */
  const isNamed = () => theirs.getByRole('main').evaluate((main) => [...main.querySelectorAll('section, li, p, h2, h3')].some((one) => !one.querySelector('select') && one.textContent!.includes('badges')))
  await theirs.goto(`${at}/_test?label=${label}`)
  await expect(theirs.getByRole('main').getByLabel('Search in')).toHaveValue(`#${label}`)
  await expect(theirs.getByRole('main').getByLabel('Search in').locator('option:checked')).toHaveText(`Label “${label}”: 2 knowledge bases`)
  await theirs.getByRole('main').getByLabel('Question', { exact: true }).fill('Who is responsible?')
  await theirs.getByRole('main').getByRole('button', { name: 'Search' }).click()
  await expect(pills(theirs, 'Asked')).toHaveText(['About meals', 'About shops'])
  await expect(theirs.locator(`option[value*="${ids.badges}"]`)).toHaveCount(0)
  expect(await isNamed()).toBe(false)
  await expect(theirs.getByRole('main')).toContainText('The people who change the documents of all these knowledge bases see here how often the right one is asked.')
  await expect(theirs.getByRole('main').getByRole('button')).toHaveText(['Search'])
  // named in the address, it is not there either
  await theirs.goto(`${at}/_test?bases=${ids.badges},${ids.meals}`)
  await theirs.getByRole('main').getByLabel('Question', { exact: true }).fill('Who is responsible?')
  await theirs.getByRole('main').getByRole('button', { name: 'Search' }).click()
  await expect(pills(theirs, 'Asked')).toHaveText(['About meals'])
  expect(await isNamed()).toBe(false)
  await other.close()

  await page.goto(`${at}/_test?label=${label}`)
  await search('Who is responsible?')
  await expect(pills(page, 'Asked')).toHaveCount(3)
  const find = main(page).getByLabel('Find a person')
  if (await find.count()) await find.fill(name)
  await main(page).getByLabel('Search as').selectOption({ label: name })
  await expect(main(page)).toContainText('You have changed who searches since then.')
  await button(page, 'Search').click()
  await expect(pills(page, 'Not asked')).toHaveText(['About badges · may not be searched'])
  await expect(main(page)).not.toContainText('responsible for badges')
})

test('from a run somebody asks once more what it has asked in several bases, in the versions of then', async ({ page, context, bench }) => {
  const { label, ids, me, at, send } = await groupOf(bench, context, page, { area: BASE_AREA, things: ['shops', 'meals'], roles: ['administrator', 'support', 'operator'] })
  const run = await bench.tell('searchingRun', { area: BASE_AREA, group: { label }, question: 'Who is responsible for shops?', person: me.id })
  await send('POST', `knowledge-bases/${ids.shops}/changes`, { put: [{ name: 'shops', text: '# shops\n\nNobody is responsible for shops any more.' }] })
  await page.goto(`${bench.address}/areas/${BASE_AREA}/runs/${run.id}`)
  await main(page).getByRole('link', { name: 'What did it find?' }).click()
  await expect(main(page)).toContainText('What a run has asked')
  await expect(main(page).getByLabel('Question', { exact: true })).toHaveValue('Who is responsible for shops?')
  await expect(main(page).getByLabel('Search in')).toHaveValue(`#${label}`)
  await expect(part(page, 1)).toContainText('answers within two days')
  await expect(main(page)).not.toContainText('Nobody is responsible')
  expect(page.url()).not.toContain('responsible')
  await main(page).getByRole('button', { name: /of today$/ }).click()
  await expect(main(page)).toContainText('Nobody is responsible for shops any more.')
  await expect(main(page)).not.toContainText('What a run has asked')
  expect(page.url()).toBe(`${at}/_test?label=${label}`)
})

test('a label and example questions are written with a new base, what cannot be is said beside the field, and the base is in the group', async ({ page, context, bench }) => {
  const { label, at, get } = await groupOf(bench, context, page, { things: ['shops'] })
  await page.goto(at)
  await button(page, /New knowledge base/).click()
  const title = `Prices ${crypto.randomUUID().slice(0, 8)}`
  await dialog(page).getByLabel('Name', { exact: true }).fill(title)
  await dialog(page).getByLabel('Owner', { exact: true }).selectOption('administrator')
  await dialog(page).getByText(/^More/).first().click()
  const labels = dialog(page).getByRole('textbox', { name: 'Labels' })
  await labels.fill(`${label}, Not a label!`)
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(labels).toHaveAttribute('aria-invalid', 'true')
  await expect(labels).toBeFocused()
  await labels.fill(`${label}, prices`)
  await dialog(page).getByLabel('Questions that it answers').fill('What does a lamp cost?\n\nHow much is a chair?')
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  const { groups } = await get('knowledge-groups')
  expect(groups.find((group: any) => group.label === label).bases).toHaveLength(2)
  await main(page).getByRole('link', { name: 'Who may', exact: true }).click()
  await expect(main(page)).toContainText('How much is a chair?')
  // its label leads to the search in all that have it. Nothing is in this one yet, and the page says so
  await main(page).getByRole('link', { name: label }).click()
  await main(page).getByLabel('Question', { exact: true }).fill('Who answers for shops?')
  await button(page, 'Search').click()
  await expect(pills(page, 'Asked')).toHaveText(['About shops'])
  await expect(pills(page, 'Not asked')).toHaveText([`${title} · empty`])
})

test('where no model compares the meaning, all are asked, and the page says why', async ({ page, context, bench }) => {
  const { label, at, search } = await groupOf(bench, context, page, { area: BASE_AREA })
  await page.goto(`${at}/_test?label=${label}`)
  await expect(card(page, 'How they are chosen')).toContainText('so all are asked, up to 20 at once.')
  await search('Who answers for lanterns?')
  await expect(pills(page, 'Asked')).toHaveCount(6)
  await expect(main(page)).toContainText('This area has no model that can choose, so all were asked, up to 20 at once.')
  await expect(part(page, 1)).toContainText('Rule for lanterns')
})

test('with the keyboard alone: the group, a question, what is right, and the measurement', async ({ page, context, bench }) => {
  const { label, at, isKnown } = await groupOf(bench, context, page, { things: ['shops', 'meals'] })
  await isKnown('shops', 'Who answers for shops?')
  await page.goto(`${at}/_test?label=${label}`)
  await settled(page)
  const go = (to: Locator) => walkTo(page, to)
  await go(main(page).getByLabel('Search in'))
  await go(main(page).getByLabel('Question', { exact: true }))
  await page.keyboard.type('Who answers for meals?')
  await page.keyboard.press('Enter')
  await expect(part(page, 1)).toContainText('Rule for meals')
  await go(part(page, 1).getByRole('button', { name: 'Right one' }))
  await page.keyboard.press('Space')
  await expect(part(page, 1).getByRole('button', { name: 'Right one' })).toHaveAttribute('aria-pressed', 'true')
  await go(button(page, 'Run them'))
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('In 2 of 2 questions.')
})

const LONG = `Regeln-für-${'Rückerstattungen'.repeat(6)} <b>&amp;</b>`
const LOOKS: Record<string, (page: Page) => Promise<void>> = {
  async 'the page with what was found'(page) {
    await main(page).getByLabel('Question', { exact: true }).fill('Who answers for lanterns?')
    await button(page, 'Search').click()
    await expect(part(page, 1)).toBeVisible()
    await main(page).getByText('What each knowledge base gave').click()
  },
  async 'the dialog that says who chooses'(page) {
    await card(page, 'How they are chosen').getByRole('button', { name: 'Change' }).click()
    await dialog(page).getByRole('radio', { name: /^By a model/ }).check()
    await dialog(page).getByLabel('US dollars a day at most').fill('much')
    await dialog(page).getByRole('button', { name: 'Save' }).click()
    await expect(dialog(page).getByLabel('US dollars a day at most')).toBeFocused()
  },
  async 'the questions of a measurement'(page) {
    await main(page).getByRole('link', { name: /^(Which question|Each question)/ }).click()
    await expect(main(page).locator('[data-question]')).toHaveCount(1)
  },
}
for (const [name, open] of Object.entries(LOOKS)) {
  test(`${name}: good to read in the light and in the dark, on a phone, at two hundred percent and in German`, async ({ page, context, bench, browserName }) => {
    test.slow()
    const { label, at, isKnown } = await groupOf(bench, context, page, { of: { shops: { title: LONG } } })
    await isKnown('shops', 'Do lanterns and parking, travel or meals and badges close at noon?')
    await page.goto(`${at}/_test?label=${label}`)
    await button(page, 'Run them').click()
    await expect(main(page)).toContainText('In 0 of 1 question.')
    await open(page)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
    if (browserName !== 'webkit') {
      await page.emulateMedia({ forcedColors: 'active' })
      expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
      await page.emulateMedia({ forcedColors: null, colorScheme: null })
    }
    for (const width of [1440, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name.slice(0, 12)}-${width}.png`, fullPage: true })
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    if (await dialog(page).count()) await page.keyboard.press('Escape')
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    expect(await main(page).innerText()).not.toMatch(/\b(questions?|asked|search|knowledge|chosen|right|wrong|found|gave|part)\b/i)
    await fits(page)
  })
}
