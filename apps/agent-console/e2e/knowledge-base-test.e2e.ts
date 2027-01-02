/**
 * Testing a search and measuring it (KBS-5, #1998), on the pages of a knowledge base: what an agent finds and why, which part is right, other settings beside those of the
 * base, and the questions whose answer is known. What happens when the answer to a button goes wrong is in `buttons.e2e.ts`.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expectAccessible } from './support/axe.ts'
import { expectNeverBehindTheBar } from './support/bars.ts'
import { BASE_AREA, type GivenBase, type GivenText, madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name, exact: true })
const part = (page: Page, number: number): Locator => main(page).locator('[data-part]').nth(number - 1)
/** This one has a model for the meaning, and none that sorts. */
const MEANING_AREA = 'papyrus'

const RULES: GivenText[] = [
  { key: 'travel/cancel', title: 'Cancelling a trip', text: '# Cancelling a trip\n\nWhoever cancels a trip more than ten days before it begins gets the whole price back. Later it is half of it.', changedOn: '2026-11-03T09:00:00Z' },
  { key: 'travel/hotel', title: 'Hotels', text: '# Hotels\n\nA hotel may cost up to 120 euros a night. In a city with a fair it may cost 180 euros.' },
  { key: 'travel/train', title: 'Trains', text: '# Trains\n\nA person takes the train when the way is shorter than 500 kilometres. The first class is for ways of more than three hours.' },
]

interface Asked extends GivenBase {
  roles?: string[]
  path?: string
}
async function testOf(bench: Bench, context: BrowserContext, page: Page, { roles = ['administrator', 'support'], path = '/test', ...base }: Asked = {}) {
  const area = base.area ?? BASE_AREA
  const id = await madeBase(bench, { changes: [RULES], ...base })
  const me = await bench.signInAs(context, 'Ada Admin', { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}/knowledge-bases/${id}`
  const origin = new URL(bench.address).origin
  const get = async (more = ''): Promise<any> => (await page.request.get(api + more)).json()
  const send = async (method: string, more: string, data: object | string = {}): Promise<any> => {
    const answer = await page.request.fetch(api + more, { method, headers: { origin }, data })
    if (!answer.ok()) throw new Error(`${more}: ${answer.status()} ${await answer.text()}`)
    return answer.json()
  }
  const at = `${bench.address}/areas/${area}/knowledge-bases/${id}`
  await page.goto(at + path)
  const search = async (question: string): Promise<void> => {
    await main(page).getByLabel('Question', { exact: true }).fill(question)
    await button(page, 'Search').click()
  }
  return { id, me, at, api, get, send, search }
}

test('a search shows each part with its place, its score and why it is there, and one press keeps the question with its answer', async ({ page, context, bench, browserName }) => {
  const { search, get } = await testOf(bench, context, page, { area: MEANING_AREA })
  await expect(main(page)).toContainText('Ask as a person would ask an agent.')
  // nothing is asked without a question, and the keyboard goes there
  await button(page, 'Search').click()
  await expect(main(page)).toContainText('Write a question first.')
  await expect(main(page).getByLabel('Question', { exact: true })).toBeFocused()

  await search('How much may a hotel cost?')
  await expect(main(page)).toContainText(/Found in \d+ ms:/)
  await expect(part(page, 1)).toContainText('1. Hotels')
  await expect(part(page, 1)).toContainText('A hotel may cost up to 120 euros a night.')
  await expect(part(page, 1)).toContainText('Why: by meaning, by words: hotel, cost')
  await expect(part(page, 1)).toContainText(/Score [01]\.\d\d/)
  await expect(part(page, 1)).toContainText(/Version 1 of \d+ \w+ 20\d\d/)
  // as many by the meaning, by the words and by both as there are parts
  const counted = await main(page).getByText(/^by (meaning|words|both) \d+$/).allInnerTexts()
  expect(counted.reduce((sum, text) => sum + Number(/\d+$/.exec(text)![0]), 0)).toBe(await main(page).locator('[data-part]').count())
  // what was asked stands in no address and nowhere in the browser
  expect(page.url()).not.toContain('hotel')
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]))).not.toContain('hotel')

  const right = part(page, 1).getByRole('button', { name: 'Right one' })
  await right.click()
  await expect(right).toHaveAttribute('aria-pressed', 'true')
  await expect(main(page)).toContainText('1 question')
  const { questions } = await get('/questions')
  expect(questions).toMatchObject([{ question: 'How much may a hotel cost?', state: 'known', from: 'search', marks: [{ name: 'travel/hotel', isRight: true, text: 'A hotel may cost up to 120 euros a night. In a city with a fair it may cost 180 euros.' }] }])
  // the mark is seen and read with a contrast theme of the system too
  if (browserName !== 'webkit') {
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ forcedColors: 'active', colorScheme })
      expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
    }
    await page.emulateMedia({ forcedColors: null, colorScheme: null })
  }
  // the other one takes its place, and the same press again takes it back
  const wrong = part(page, 1).getByRole('button', { name: 'Wrong one' })
  await wrong.click()
  await expect(wrong).toHaveAttribute('aria-pressed', 'true')
  await expect(right).toHaveAttribute('aria-pressed', 'false')
  await wrong.click()
  await expect(wrong).toHaveAttribute('aria-pressed', 'false')
  await expect(main(page)).toContainText('There is none yet.')
  expect((await get('/questions')).questions).toEqual([])

  // somebody looks at the document and comes back to what they have found
  await right.click()
  await expect(right).toHaveAttribute('aria-pressed', 'true')
  await part(page, 1).getByRole('link', { name: 'Hotels' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Hotels' })).toBeVisible()
  await page.goBack()
  await expect(part(page, 1)).toContainText('1. Hotels')
  await expect(right).toHaveAttribute('aria-pressed', 'true')
  await expect(main(page).getByLabel('Question', { exact: true })).toHaveValue('How much may a hotel cost?')
  // and whoever loads the page anew finds a mark at the same question again
  await page.reload()
  await expect(main(page).getByLabel('Question', { exact: true })).toHaveValue('')
  await search('  how much MAY a hotel  cost? ')
  await expect(right).toHaveAttribute('aria-pressed', 'true')
})

test('what lies under the lowest score is said, and shown to whoever asks for it', async ({ page, context, bench }) => {
  const { search, send, get } = await testOf(bench, context, page, { area: MEANING_AREA })
  const slider = main(page).getByLabel(/^Lowest score/)
  await slider.fill('0.4')
  await expect(main(page)).toContainText('The search here uses what you have written.')
  await search('How much may a hotel cost?')
  const { parts } = await send('POST', '/search', { question: 'How much may a hotel cost?' })
  const below = parts.filter(({ score }: { score: number }) => score < 0.4).length
  expect(below).toBeGreaterThan(0)
  await expect(main(page)).toContainText(below === 1 ? '1 more part lies under the limit of 0.40 and is not given to the agent.' : `${below} more parts lie under the limit of 0.40 and are not given to the agent.`)
  await expect(main(page).locator('[data-part]')).toHaveCount(parts.length - below)
  await button(page, /^Show (it|them)$/).click()
  await expect(main(page).locator('[data-part]')).toHaveCount(parts.length)
  await button(page, 'Hide').click()
  await expect(main(page).locator('[data-part]')).toHaveCount(parts.length - below)
  // it was only tried: agents search as before
  expect((await get('/settings')).settings.least).toBe(0)
})

test('the bar for what somebody has changed stays at the top, and lies over nothing that the keyboard comes to', async ({ page, context, bench }) => {
  await testOf(bench, context, page, { area: MEANING_AREA })
  const slider = main(page).getByLabel(/^Lowest score/)
  await slider.fill('0.4')
  await expect(page.locator('[data-kept-bar]')).toContainText('The search here uses what you have written.')
  await expectNeverBehindTheBar(page, slider)
})

test('nothing is found, the version is empty, and a question without a word', async ({ page, context, bench }) => {
  const { search } = await testOf(bench, context, page)
  await search('Zyzzyva')
  await expect(main(page)).toContainText('Nothing was found.')
  // no lowest score holds here, so nobody can lower it
  await expect(main(page)).toContainText('An agent gets no part for this question and says so. Ask in other words, or look whether a document about it is there.')
  await search('?!')
  await expect(main(page)).toContainText('Nothing was found.')
  // a letter more than the Runtime takes cannot be written
  await main(page).getByLabel('Question', { exact: true }).fill('x'.repeat(1_200))
  expect((await main(page).getByLabel('Question', { exact: true }).inputValue()).length).toBe(1_000)
  await testOf(bench, context, page, { changes: [] })
  await search('Hotel')
  await expect(main(page)).toContainText('There is no document in it yet.')
})

test('after another setting or another person the page says that the list is the one from before, and asks again with one press', async ({ page, context, bench }) => {
  const { search } = await testOf(bench, context, page, { area: MEANING_AREA })
  const old = 'This is what was found before.'
  await search('When do I get the whole price back?')
  await expect(main(page)).toContainText('by meaning')
  await expect(main(page)).not.toContainText(old)
  const count = await main(page).locator('[data-part]').count()
  await main(page).getByLabel('Parts for the agent').fill('1')
  await expect(main(page)).toContainText(old)
  // somebody writes the next question meanwhile, and gets the answer to the one that is shown
  await main(page).getByLabel('Question', { exact: true }).fill('something else')
  await button(page, 'Search again').click()
  await expect(main(page).locator('[data-part]')).toHaveCount(1)
  expect(count).toBeGreaterThan(1)
  await expect(main(page)).toContainText('Cancelling a trip')
  await expect(main(page)).not.toContainText(old)
  // back to what the base does itself
  await main(page).getByLabel('Parts for the agent').fill('5')
  await expect(main(page)).toContainText(old)
  await main(page).getByLabel('Parts for the agent').fill('1')
  await expect(main(page)).not.toContainText(old)
  await main(page).getByLabel('Search as').selectOption('nobody')
  await expect(main(page)).toContainText(old)
  await button(page, 'Search again').click()
  await expect(main(page)).not.toContainText(old)
})

test('other settings are tried beside those of the base: the table counts both, and what somebody keeps answers from then on', async ({ page, context, bench }) => {
  const { send, get } = await testOf(bench, context, page, { area: MEANING_AREA, path: '/how' })
  for (const [question, document] of [['How much may a hotel cost?', 'travel/hotel'], ['When do I get the whole price back?', 'travel/cancel'], ['first class', 'travel/train']]) await send('POST', '/questions', { question, right: [{ document }] })
  await main(page).getByRole('link', { name: 'Test a search' }).click()
  await expect(main(page)).toContainText('3 questions')
  await button(page, 'Run them').click()
  const own = main(page).locator('[data-way=own]')
  await expect(own).toContainText('In use')
  await expect(main(page)).toContainText('run on version 1')
  // the numbers are those of the Runtime
  const { newest } = await get('/measured')
  expect(newest.ways).toHaveLength(3)
  for (const { tries, numbers } of newest.ways) {
    const row = tries === null ? own : main(page).locator('[data-way=by]', { hasText: tries.by === 'words' ? 'By words only' : 'By meaning only' })
    await expect(row).toContainText(`${numbers.among} of 3`)
    await expect(row).toContainText(`${numbers.first} of 3`)
  }

  await main(page).getByLabel('Parts for the agent').fill('1')
  await main(page).getByLabel('When parts are alike').selectOption({ label: 'Not twice the same' })
  await button(page, 'Run again').click()
  const tried = main(page).locator('[data-way="alike limit"], [data-way="limit alike"]')
  await expect(tried).toContainText('Parts for the agent: 1')
  await expect(tried).toContainText('When parts are alike: Not twice the same')
  expect((await get('/measured')).compared).toHaveLength(3)
  // the base still has its own
  expect((await get('/settings')).settings).toMatchObject({ limit: 5, alike: 'keep' })

  // into the fields with one press, and from there into the base
  await page.reload()
  await expect(main(page).getByLabel('Parts for the agent')).toHaveValue('5')
  await tried.getByRole('button', { name: 'Try these settings' }).click()
  await expect(main(page).getByLabel('Parts for the agent')).toHaveValue('1')
  await button(page, 'Keep these settings').click()
  const [now, wanted] = [newest.ways[0].numbers.among, (await get('/measured')).newest.ways.find(({ tries }: { tries: { limit?: number } | null }) => tries?.limit === 1).numbers.among]
  await expect(dialog(page)).toContainText(`Measured on version 1: with them, ${wanted} of 3 known questions find their right part among the first 5. With the settings of now it is ${now}.`)
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).toContainText('version 2')
  await expect(main(page)).toContainText('Now version 2 answers. It is measured by itself in about a minute.')
  await expect(own).toContainText('In use then')
  expect((await get('/settings')).settings).toMatchObject({ limit: 1, alike: 'once' })
  await main(page).locator('[data-way=by]').first().getByRole('button', { name: 'Compare no more' }).click()
  await expect(main(page).getByRole('button', { name: 'Compare no more' })).toHaveCount(2)
})

test('settings that find less are named as worse before somebody keeps them, and settings that nobody has measured are named too', async ({ page, context, bench }) => {
  const { send, get } = await testOf(bench, context, page, { path: '/how' })
  const keep = async (): Promise<void> => button(page, 'Keep these settings').click()
  const leave = async (): Promise<void> => dialog(page).getByRole('button', { name: 'Go back' }).click()
  // without a known question there is nothing to say
  await main(page).getByLabel('Parts for the agent').fill('1')
  await keep()
  await expect(dialog(page)).toContainText('They hold at once')
  await expect(dialog(page)).not.toContainText('easured')
  await leave()
  for (const [question, document] of [['hotel euros', 'travel/hotel'], ['hotel euros, and first class', 'travel/train']]) await send('POST', '/questions', { question, right: [{ document }] })
  await page.goto(page.url().replace(/how$/, 'test'))
  await button(page, 'Run them').click()
  await expect(main(page).locator('[data-way=own]')).toContainText('2 of 2')
  // nobody has measured this one yet
  await main(page).getByLabel('Parts for the agent').fill('1')
  await keep()
  await expect(dialog(page)).toContainText('Nobody has measured them yet.')
  await expectAccessible(page)
  await leave()
  await button(page, 'Run again').click()
  await expect(main(page).locator('[data-way=limit]')).toContainText('1 of 2')
  await keep()
  await expect(dialog(page)).toContainText('The search gets worse with them')
  await expect(dialog(page)).toContainText('Measured on version 1: with them, 1 of 2 known questions find their right part among the first 5. With the settings of now it is 2.')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await leave()
  expect((await get('/settings')).settings.limit).toBe(5)
  // the page of the settings says the same
  await page.goto(page.url().replace(/test$/, 'how'))
  await main(page).getByLabel('Parts for the agent').fill('1')
  await keep()
  await expect(dialog(page)).toContainText('The search gets worse with them')
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await get('/settings')).settings.limit).toBe(1)
})

test('a change makes the search worse: the owner sees which questions it has lost, on every tab', async ({ page, context, bench }) => {
  const { at, send } = await testOf(bench, context, page, { path: '' })
  for (const [question, document] of [['hotel euros', 'travel/hotel'], ['first class train', 'travel/train']]) await send('POST', '/questions', { question, right: [{ document }] })
  const measured = async (): Promise<number> => {
    const { number } = await send('POST', '/measurements')
    await expect.poll(async () => (await (await page.request.get(`${at.replace('/areas/', '/api/v1/areas/')}/measurements/${number}`)).json()).measurement.state).toBe('done')
    return number
  }
  await measured()
  await expect(main(page)).not.toContainText('the search is worse')
  // what the hotel costs stands now in ten other documents, and in its own one no more
  await send('POST', '/changes', { put: [{ name: 'travel/hotel', text: '# Hotels\n\nAsk the office.' }, ...Array.from({ length: 10 }, (_, i) => ({ name: `price-${i}`, text: `# Price ${i}\n\nThe hotel number ${i} takes ${100 + i} euros, the hotel says.` }))] })
  const number = await measured()
  await page.reload()
  await expect(main(page)).toContainText('Since version 2 the search is worse')
  await expect(main(page)).toContainText('1 question does not find its right part among the first 5 any more.')
  await main(page).getByRole('link', { name: 'Test a search' }).click()
  await expect(main(page).getByText('Since version 2 the search is worse')).toHaveCount(1)
  await main(page).getByRole('link', { name: 'Which ones?' }).click()
  await expect(page).toHaveURL(`${at}/test/${number}?only=lost`)
  await expect(main(page).locator('[data-question]')).toHaveCount(1)
  await expect(main(page).locator('[data-question]')).toContainText('hotel euros')
  await expect(main(page).locator('[data-question]')).toContainText('Not found')
  await expect(main(page)).toContainText(`Compared with measurement ${number - 1}: 1 lost, 0 won.`)
  // the whole one, and what each question has found
  await main(page).getByLabel('Which questions').selectOption('All')
  await button(page, 'Search').click()
  await expect(main(page).locator('[data-question]')).toHaveCount(2)
  await main(page).locator('[data-question]', { hasText: 'first class train' }).getByText('What it found').click()
  await expect(main(page).locator('[data-question]', { hasText: 'first class train' })).toContainText(/Trains part 1, score [01]\.\d\d Right one/)
  const saved = page.waitForEvent('download')
  await main(page).getByRole('link', { name: 'Save as a table' }).click()
  const file = await (await saved).createReadStream()
  let text = ''
  for await (const chunk of file) text += chunk
  expect(text).toContain('hotel euros')
  await main(page).getByRole('link', { name: `Measurement ${number - 1}, version 1` }).click()
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(`Measurement ${number - 1}, version 1`)
  await expect(main(page).locator('[data-question]')).toHaveCount(2)
})

test('questions are written by hand, changed and deleted, and what cannot be is said beside its field', async ({ page, context, bench }) => {
  const { get } = await testOf(bench, context, page, { path: '/test/questions' })
  await expect(main(page)).toContainText('There is no known question yet.')
  const [question, place, text] = [dialog(page).getByRole('textbox', { name: 'Question' }), dialog(page).getByLabel('Document', { exact: true }), dialog(page).getByLabel('Text of the part with the answer')]
  const keep = dialog(page).getByRole('button', { name: 'Keep the question' })
  await button(page, 'Add a question').click()
  await keep.click()
  await expect(dialog(page)).toContainText('Write a question first.')
  await expect(question).toBeFocused()
  await question.fill('What may a hotel cost?')
  await text.fill('up to 120 euros a night')
  await keep.click()
  await expect(dialog(page)).toContainText('Say in which document this text stands.')
  await expect(place).toBeFocused()
  await place.fill('travel/nowhere')
  await keep.click()
  await expect(dialog(page)).toContainText('There is no such document, or this text does not stand in it, or you may not read it.')
  // by its title as well as by its name
  await place.fill('Hotels')
  await dialog(page).getByRole('button', { name: 'Another place' }).click()
  await expect(place.nth(1)).toBeFocused()
  await place.nth(1).fill('travel/train')
  await keep.click()
  await expect(dialog(page)).toHaveCount(0)
  const first = main(page).locator('[data-question]')
  await expect(first).toContainText('What may a hotel cost?')
  await expect(first).toContainText('Any part of this document')
  expect((await get('/questions')).questions).toMatchObject([{ from: 'hand', marks: [{ name: 'travel/hotel', isRight: true, text: expect.stringContaining('120 euros') }, { name: 'travel/train', text: null }] }])

  // the same one in other letters is no second one: it gets the new place beside its own
  await button(page, 'Add a question').click()
  await question.fill('  what may a HOTEL cost? ')
  await place.fill('Cancelling a trip')
  await keep.click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(first).toContainText('Cancelling a trip')
  await expect(first).toHaveCount(1)
  // and a question cannot become another one that is there
  await button(page, 'Add a question').click()
  await question.fill('How long is the way?')
  await keep.click()
  await expect(first).toHaveCount(2)
  await expect(first.first()).toContainText('Nobody has said yet where the answer stands, so it is not counted.')
  await first.first().getByRole('button', { name: 'Change' }).click()
  await question.fill('What may a hotel cost?')
  await keep.click()
  await expect(dialog(page)).toContainText('This question is there already.')
  await page.keyboard.press('Escape')
  await first.first().getByRole('button', { name: 'Delete' }).click()
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect(first).toHaveCount(1)

  await first.getByRole('button', { name: 'Change' }).click()
  await expect(question).toHaveValue('What may a hotel cost?')
  await expect(place.first()).toHaveValue('travel/hotel')
  await question.fill('What may a room cost?')
  await dialog(page).getByRole('button', { name: 'Take out place 3' }).click()
  await dialog(page).getByRole('button', { name: 'Take out place 2' }).click()
  await keep.click()
  await expect(first).toContainText('What may a room cost?')
  await expect(first).not.toContainText('Any part of this document')
  expect((await get('/questions')).questions[0].marks).toHaveLength(1)

  await first.getByRole('button', { name: 'Delete' }).click()
  await expect(dialog(page)).toContainText('What may a room cost?')
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect(first).toHaveCount(0)
  await expect(main(page)).toContainText('There is no known question yet.')
})

test('two people change the same question: the second one reads what the first one has made of it, and nothing is lost without a word', async ({ page, context, bench }) => {
  const { get, send } = await testOf(bench, context, page, { path: '/test/questions' })
  const { id } = await send('POST', '/questions', { question: 'What may a hotel cost?', right: [{ document: 'travel/hotel' }] })
  await page.reload()
  const first = main(page).locator('[data-question]')
  const [question, place, keep] = [dialog(page).getByRole('textbox', { name: 'Question' }), dialog(page).getByLabel('Document', { exact: true }), dialog(page).getByRole('button', { name: 'Keep the question' })]
  await first.getByRole('button', { name: 'Change' }).click()
  await question.fill('What may a room cost?')
  await place.fill('travel/train')
  const theirs = await send('PATCH', `/questions/${id}`, { question: 'What may a night cost?', right: [{ document: 'travel/hotel' }, { document: 'travel/cancel' }] })
  await keep.click()
  await expect(dialog(page).getByRole('alert')).toContainText('Somebody else has changed this question while you had it open. Keep yours once more, and it takes the place of this one:')
  await expect(dialog(page).getByRole('alert')).toContainText('What may a night cost?')
  await expect(dialog(page).getByRole('alert')).toContainText('The answer stands in Hotels or Cancelling a trip.')
  await expect(question).toHaveValue('What may a room cost?')
  expect((await get('/questions')).questions).toMatchObject([{ question: 'What may a night cost?', changedAt: theirs.changedAt }])
  await expectAccessible(page)
  // and once more before the second press: again nothing is written over that this person has not read
  await send('PATCH', `/questions/${id}`, { question: 'What may one night cost?' })
  await keep.click()
  await expect(dialog(page).getByRole('alert')).toContainText('What may one night cost?')
  await keep.click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await get('/questions')).questions).toMatchObject([{ question: 'What may a room cost?', marks: [{ name: 'travel/train' }] }])
})

test('a table of questions says first what would come and which rows have a mistake, and comes out again as it went in', async ({ page, context, bench }) => {
  const { get } = await testOf(bench, context, page, { path: '/test/questions' })
  const field = main(page).locator('input[type=file]')
  const table = (name: string, text: string | Buffer) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })
  await field.setInputFiles(table('notes.csv', 'a,b\n1,2\n'))
  await expect(main(page)).toContainText('This is not such a table.')
  await expect(button(page, /^Bring \d/)).toHaveCount(0)
  const rows = ['question;document;text;right or wrong', 'What may a hotel cost?;travel/hotel;120 euros a night;right', '"Is there a ""fair"" price?";Hotels;;', ';travel/hotel;;', 'Where is it?;nowhere;;', 'Was kostet <b>das</b> 🧾?;travel/train;not there;', 'Which class?;travel/train;;maybe']
  await field.setInputFiles(table('questions <1>.csv', `\uFEFF${rows.join('\r\n')}\r\n`))
  await expect(main(page)).toContainText('2 questions would come. Nothing is kept yet.')
  await expect(main(page)).toContainText('4 rows stay out')
  await expect(main(page)).toContainText('Row 4: there is no question in it.')
  await expect(main(page)).toContainText('Row 5: there is no document “nowhere” in this knowledge base.')
  await expect(main(page)).toContainText('Row 6: the text does not stand in “travel/train”, or you may not read it.')
  await expect(main(page)).toContainText('Row 7: the column “right or wrong” may say only one of the two.')
  expect((await get('/questions')).count).toBe(0)
  await button(page, 'Bring 2 questions').click()
  await expect(main(page)).toContainText('2 questions are there and count from the next measurement on.')
  await expect(main(page).locator('[data-question]')).toHaveCount(2)
  await expect(main(page)).toContainText('Is there a "fair" price?')
  await button(page, 'Done').click()
  await expect(main(page)).not.toContainText('rows stay out')

  const saved = page.waitForEvent('download')
  await main(page).getByRole('link', { name: 'Save as a table' }).click()
  const chunks: Buffer[] = []
  for await (const chunk of await (await saved).createReadStream()) chunks.push(chunk as Buffer)
  // the same table into another base: nothing is lost on the way, and none comes twice
  await testOf(bench, context, page, { path: '/test/questions' })
  for (const _ of [1, 2]) {
    await field.setInputFiles(table('again.csv', Buffer.concat(chunks)))
    await button(page, 'Bring 2 questions').click()
    await button(page, 'Done').click()
    await expect(main(page).locator('[data-question]')).toHaveCount(2)
  }
  await expect(main(page)).toContainText('120 euros a night')
  await field.setInputFiles({ name: 'large.csv', mimeType: 'text/csv', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 97) })
  await expect(main(page)).toContainText('The file is larger than 5 MB.')
})

test('a thousand questions: page by page, a search, and the measurement with all of them', { tag: '@speed' }, async ({ page, context, bench }) => {
  const { send, at } = await testOf(bench, context, page)
  const rows = Array.from({ length: 1_000 }, (_, i) => `"What about hotel number ${i + 1}?",travel/hotel`)
  await send('POST', '/questions/file', `question,document\n${rows.join('\n')}\n`)
  const began = Date.now()
  await page.goto(`${at}/test/questions`)
  await expect(main(page).locator('[data-question]')).toHaveCount(50)
  expect(Date.now() - began).toBeLessThan(3_000)
  await expect(button(page, /^Known \(1,?000\)$/)).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Next questions').click()
  await expect(main(page)).toContainText('What about hotel number 950?')
  await expect(main(page).locator('[data-question]')).toHaveCount(50)
  await button(page, 'To the newest').click()
  await main(page).getByLabel('Words of the question').fill('number 777?')
  await button(page, 'Search').click()
  await expect(main(page).locator('[data-question]')).toHaveCount(1)
  await expect(main(page)).toContainText('1 question fits.')
  await main(page).getByLabel('Words of the question').fill('nothing like it')
  await button(page, 'Search').click()
  await expect(main(page)).toContainText('No question fits.')
})

test('somebody searches as another person, and the ones who may not do so see no such list', async ({ page, context, bench, browser }) => {
  const secret: GivenText = { key: 'secret', title: 'The hotel of the board', text: '# The hotel of the board\n\nThe board sleeps in the hotel at the lake.', readers: ['role:board'] }
  const name = `Bea ${crypto.randomUUID().slice(0, 8)}`
  const { id, search } = await testOf(bench, context, page, { changes: [[...RULES, secret]], roles: ['administrator'], owner: 'librarian' })
  const other = await browser.newContext()
  await bench.signInAs(other, name, { [BASE_AREA]: ['support', 'board'] })
  await page.reload()
  const whom = main(page).getByLabel('Search as')
  // an administrator who is no searcher begins with what everybody may find
  await expect(whom).toHaveValue('nobody')
  await search('hotel')
  await expect(part(page, 1)).toContainText('Hotels')
  await expect(main(page)).not.toContainText('at the lake')
  const find = main(page).getByLabel('Find a person')
  if (await find.count()) await find.fill(name)
  await whom.selectOption({ label: name })
  await button(page, 'Search').click()
  await expect(main(page)).toContainText('The board sleeps in the hotel at the lake.')

  const theirs = await other.newPage()
  await theirs.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}/test`)
  await expect(theirs.getByRole('main').getByLabel('Search as').getByRole('option')).toHaveText(['Myself', 'An agent without a person'])
  // whoever only searches says nothing about what is right, and sees no settings and no questions
  await theirs.getByRole('main').getByLabel('Question', { exact: true }).fill('hotel')
  await theirs.getByRole('main').getByRole('button', { name: 'Search' }).click()
  await expect(theirs.getByRole('main')).toContainText('at the lake')
  await expect(theirs.getByRole('main').getByRole('button')).toHaveText(['Search'])
  await expect(theirs.getByRole('main')).not.toContainText('Questions with a known answer')
  await theirs.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}/test/questions`)
  await expect(theirs.getByRole('main')).toContainText('Known questions and measurements are for whoever may change this knowledge base.')
  await other.close()
})

test('from a run somebody asks once more what it has asked, in the version of then', async ({ page, context, bench }) => {
  const { id, me, send } = await testOf(bench, context, page, { roles: ['administrator', 'support', 'operator'] })
  const run = await bench.tell('searchingRun', { area: BASE_AREA, base: id, question: 'What may a hotel cost?', person: me.id })
  await send('POST', '/changes', { put: [{ name: 'travel/hotel', text: '# Hotels\n\nA hotel may cost 95 euros.' }] })
  await page.goto(`${bench.address}/areas/${BASE_AREA}/runs/${run.id}`)
  await main(page).getByRole('link', { name: 'What did it find?' }).click()
  await expect(main(page)).toContainText('What a run has asked')
  await expect(main(page)).toContainText('It is searched again in version 1, which answered then.')
  await expect(main(page).getByLabel('Question', { exact: true })).toHaveValue('What may a hotel cost?')
  await expect(part(page, 1)).toContainText('up to 120 euros a night')
  await expect(main(page)).toContainText('In version 1')
  expect(page.url()).not.toContain('hotel')
  await button(page, 'Search in the version of today').click()
  await expect(part(page, 1)).toContainText('A hotel may cost 95 euros.')
  await expect(main(page)).not.toContainText('What a run has asked')
  await page.goBack()
  await expect(page.getByRole('link', { name: 'What did it find?' })).toBeVisible()
  // where somebody may not search, nothing leads there
  await bench.signInAs(context, 'Oscar Operator', { [BASE_AREA]: ['operator'] })
  await page.reload()
  await expect(main(page)).toContainText('Look into the handbook')
  await expect(page.getByRole('link', { name: 'What did it find?' })).toHaveCount(0)
})

test('a model writes drafts of questions, and none of them counts before a person has said so', async ({ page, context, bench }) => {
  const { get, send } = await testOf(bench, context, page, { area: MEANING_AREA, path: '/test/questions' })
  const want = async (count: string): Promise<void> => {
    await button(page, 'Let a model write drafts').click()
    await dialog(page).getByLabel('How many questions').fill(count)
    await dialog(page).getByRole('button', { name: 'Write drafts' }).click()
  }
  for (const count of ['0', '101', 'ten', '']) {
    await want(count)
    await expect(dialog(page)).toContainText('Write a whole number from 1 to 100.')
    await page.keyboard.press('Escape')
  }
  await want('20')
  // there are three documents with one part each, so there are no more than three
  await expect(main(page)).toContainText('The model has written 3 questions. There are no more parts from which a question can be made.')
  await button(page, 'Drafts of a model (3)').click()
  const drafts = main(page).locator('[data-question]')
  await expect(drafts).toHaveCount(3)
  await expect(main(page)).toContainText('Look at 3 drafts')
  expect((await get('/questions?limit=1')).counts).toMatchObject({ known: 0, marked: 0, drafts: 3 })

  const hotels = drafts.filter({ hasText: 'What does “Hotels” say about it?' })
  await expect(hotels).toContainText('A hotel may cost up to 120 euros a night.')
  await expect(hotels).toContainText('Written by a model for Ada Admin')
  await hotels.getByRole('button', { name: 'Right, use it' }).click()
  await expect(drafts).toHaveCount(2)
  await drafts.filter({ hasText: 'Trains' }).getByRole('button', { name: 'Throw away' }).click()
  await expect(drafts).toHaveCount(1)
  // nobody approves words that they have not read: another person has written others since then
  const { questions: [waits] } = await get('/questions?state=draft')
  await send('PATCH', `/questions/${waits.id}`, { question: 'When does it cost nothing?' })
  await drafts.getByRole('button', { name: 'Right, use it' }).click()
  await expect(main(page).getByRole('alert')).toContainText('Somebody else was faster. Look at what holds now, and then do it again.')
  await expect(drafts).toContainText('When does it cost nothing?')
  expect((await get('/questions?limit=1')).counts).toMatchObject({ known: 1, drafts: 1 })
  // one that is nearly right is changed first, and stays a draft until it is approved
  await drafts.getByRole('button', { name: 'Change' }).click()
  await dialog(page).getByRole('textbox', { name: 'Question' }).fill('When do I get all my money back?')
  // the list comes a second later than the answer: nobody can press a button beside the old words meanwhile, and be told that somebody else was faster
  const isList = (url: URL): boolean => url.pathname.endsWith('/questions') && url.searchParams.get('state') === 'draft'
  await page.route(isList, async (route) => {
    await new Promise((later) => setTimeout(later, 1_000))
    await route.continue()
  })
  await dialog(page).getByRole('button', { name: 'Keep the question' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(drafts.getByRole('heading')).toHaveText('When do I get all my money back?', { timeout: 1 })
  // the page asks for the list once more a second after a change, and that question may be on its way
  await page.unrouteAll({ behavior: 'wait' })
  await drafts.getByRole('button', { name: 'Right, use it' }).click()
  await expect(main(page)).toContainText('No draft waits.')
  await button(page, 'Known (2)').click()
  await expect(drafts).toHaveCount(2)
  expect((await get('/questions?limit=1')).counts).toMatchObject({ known: 2, marked: 2, drafts: 0 })

  // what is under way is stopped, and what is there goes at once
  await bench.tell('holdMeaning', { writesMs: 1_500 })
  await testOf(bench, context, page, { area: MEANING_AREA, path: '/test/questions' })
  await want('3')
  await expect(main(page)).toContainText('A model writes questions: 0 of 3')
  await expect(button(page, 'Let a model write drafts')).toHaveCount(0)
  await expect(main(page)).toContainText(/A model writes questions: [12] of 3/)
  await button(page, 'Stop').click()
  await expect(main(page)).toContainText(/The model has written [12] questions?\. Somebody stopped it\./)
  await bench.tell('holdMeaning', { writesMs: 0 })
  await want('3')
  await expect(button(page, 'Drafts of a model (3)')).toBeVisible()
  await button(page, 'Drafts of a model (3)').click()
  await button(page, 'Throw away all drafts').click()
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect(main(page)).toContainText('No draft waits.')
})

test('a draft of an answer goes into the search, and the page says what an area lacks', async ({ page, context, bench }) => {
  const { search } = await testOf(bench, context, page, { area: MEANING_AREA })
  await main(page).getByLabel('Ask with a drafted answer').check()
  await search('How much may a hotel cost?')
  await main(page).getByText('Searched with this draft of an answer').click()
  await expect(main(page)).toContainText('A hotel costs at most 120 euros a night.')
  await expect(main(page)).toContainText('no agent sees it')
  await bench.tell('holdMeaning', { isHeld: true })
  await search('How much may a hotel in a city cost?')
  await expect(main(page)).toContainText('The model for the meaning gave no answer, so only the words were compared.')
  await expect(part(page, 1)).toContainText('Hotels')
  await expect(main(page).getByText(/^by meaning/)).toHaveCount(0)
  await bench.tell('holdMeaning', { isHeld: false })
})

test('a document whose meaning is still being worked out is found by its words, and the page and the measurement say so', async ({ page, context, bench }) => {
  const { search, send } = await testOf(bench, context, page, { area: MEANING_AREA })
  const waits = 'The meaning of 1 document is still being worked out. Until then it is found by its words only.'
  await search('How much may a hotel cost?')
  await expect(part(page, 1)).toContainText('Hotels')
  await expect(main(page)).not.toContainText(waits)
  await part(page, 1).getByRole('button', { name: 'Right one' }).click()
  await bench.tell('holdMeaning', { isHeld: true })
  await send('POST', '/changes', { put: [{ name: 'travel/inn', text: '# Inns\n\nAn inn costs less than a hotel, and may cost 60 euros a night.' }] })
  // the model remembers this question, and has not read the new document
  await search('How much may a hotel cost?')
  await expect(main(page)).toContainText(waits)
  await expect(main(page).locator('[data-part]').filter({ hasText: 'Inns' })).toContainText('Why: by words: hotel')
  await expectAccessible(page)
  await button(page, 'Run them').click()
  await expect(main(page)).toContainText('For 1 question a model gave no answer or had not read all documents yet, so it can do better later. Run it again then.')
  await main(page).getByLabel('Way', { exact: true }).selectOption('words')
  await button(page, 'Search').click()
  await expect(main(page)).not.toContainText(waits)
  await bench.tell('holdMeaning', { isHeld: false })
  await main(page).getByLabel('Way', { exact: true }).selectOption('both')
  await expect(async () => {
    await button(page, 'Search').click()
    await expect(main(page).locator('[data-part]').filter({ hasText: 'Inns' })).toContainText('by meaning', { timeout: 1_000 })
  }).toPass()
  await expect(main(page)).not.toContainText(waits)
})

test('with words alone the page says why a lower score can stand higher', async ({ page, context, bench }) => {
  const { search } = await testOf(bench, context, page)
  const why = 'So a lower score can stand higher.'
  await search('hotel night trip')
  await expect(part(page, 2)).toBeVisible()
  // the order is that of the Runtime, whatever the scores are
  await page.route('**/search', async (route) => {
    const answer = await route.fetch()
    const found = await answer.json()
    await route.fulfill({ response: answer, json: { ...found, parts: found.parts.map((one: object, place: number) => ({ ...one, score: (place + 1) / 10 })) } })
  })
  await search('hotel night trip price')
  await expect(part(page, 1)).toContainText('Score 0.10')
  await expect(main(page)).toContainText(why)
})

test('a name without a space, letters from right to left and marks of a page: shown as they were typed, and nothing goes over the edge of a small phone', async ({ page, context, bench }) => {
  const title = `<b>Übergrößen</b> 🚲 שלום ${'Donaudampfschifffahrtsgesellschaft'.repeat(5)}`.slice(0, 200)
  const question = `<img src=x> 🚲 مرحبا ${'Rechtsschutzversicherungsgesellschaften'.repeat(8)} kostet?`
  const { at, send, search } = await testOf(bench, context, page, { title, changes: [[{ key: `rules/${'x'.repeat(150)}`, title, text: `# ${title}\n\n<script>x</script> ${'ü'.repeat(300)} kostet 5 €` }]] })
  await page.setViewportSize({ width: 320, height: 700 })
  await send('POST', '/questions', { question, right: [{ document: `rules/${'x'.repeat(150)}` }] })
  await send('POST', '/measurements')
  const fits = async (): Promise<void> => {
    await expect(main(page)).toContainText(title)
    await expect(main(page).locator('b, img, script')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  }
  await search('kostet')
  await expect(part(page, 1)).toContainText(title)
  await fits()
  for (const place of ['/test/questions', '/test/1']) {
    await page.goto(at + place)
    await expect(main(page)).toContainText(question)
    await settled(page)
    await fits()
  }
})

test('with the keyboard alone: a question, what is right, and the measurement', async ({ page, context, bench }) => {
  await testOf(bench, context, page)
  const onto = (field: Locator) => walkTo(page, field)
  await onto(main(page).getByLabel('Question', { exact: true }))
  await page.keyboard.type('hotel euros')
  await page.keyboard.press('Enter')
  // the results come after the field, and the settings after them
  await onto(part(page, 1).getByRole('link', { name: 'Hotels' }))
  await onto(part(page, 1).getByRole('button', { name: 'Right one' }))
  await page.keyboard.press('Space')
  await expect(part(page, 1).getByRole('button', { name: 'Right one' })).toHaveAttribute('aria-pressed', 'true')
  await expect(part(page, 1).getByRole('button', { name: 'Right one' })).toBeFocused()
  await onto(button(page, 'Run them'))
  await page.keyboard.press('Enter')
  await expect(main(page).locator('[data-way=own]')).toContainText('1 of 1')
  // what was pressed went away for a moment, and the keyboard is still there
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  await onto(main(page).getByRole('link', { name: 'Each question' }))
  await page.keyboard.press('Enter')
  await expect(main(page).locator('[data-question]')).toContainText('Place 1')
})

const LONG = 'Regeln für <b>Hotels</b> 🏨 مرحبا '.repeat(7).slice(0, 190)
const LOOKS: Record<string, { path: string; open?(page: Page): Promise<unknown> }> = {
  'a search and what it has found': {
    path: '/test',
    async open(page) {
      await main(page).getByLabel(/^Lowest score/).fill('0.4')
      await main(page).getByLabel('Question', { exact: true }).fill('How much may a hotel cost?')
      await button(page, 'Search').click()
      await button(page, /^Show (it|them)$/).click()
      await part(page, 1).getByRole('button', { name: 'Right one' }).click()
      await part(page, 2).getByRole('button', { name: 'Wrong one' }).click()
      await expect(part(page, 2).getByRole('button', { name: 'Wrong one' })).toHaveAttribute('aria-pressed', 'true')
    },
  },
  'the known questions, and the form for one': {
    path: '/test/questions',
    async open(page) {
      await settled(page)
      await button(page, 'Change').first().click()
      await dialog(page).getByRole('button', { name: 'Another place' }).click()
    },
  },
  'the drafts of a model, and the wish for more': { path: '/test/questions?state=draft', open: (page) => button(page, 'Let a model write drafts').click() },
  'a measurement, and what a question has found': { path: '/test/NUMBER', open: (page) => main(page).getByText('What it found').first().click() },
}
for (const [name, { path, open }] of Object.entries(LOOKS)) {
  test(`${name}: good to read in the light and in the dark, on a phone, at two hundred percent and in German`, async ({ page, context, bench }) => {
    test.slow()
    const changes = [[...RULES, { ...RULES[1]!, key: LONG, title: LONG, text: `# ${LONG}\n\n${'A hotel may cost up to 120 euros a night. '.repeat(20)}` }]]
    const { at, send, get } = await testOf(bench, context, page, { area: MEANING_AREA, path: '', title: LONG, changes })
    await send('POST', '/questions', { question: LONG, right: [{ document: LONG, text: 'up to 120 euros a night' }] })
    await send('POST', '/questions', { question: 'When do I get the whole price back?', right: [{ document: 'travel/cancel' }] })
    await send('POST', '/questions', { question: 'Nobody has said where it stands', right: [] })
    await send('POST', '/questions/drafting', { count: 4 })
    const { number } = await send('POST', '/measurements', { compare: { limit: 1, meaning: 0.9, alike: 'once', least: 0.4 } })
    await expect.poll(async () => (await get(`/measurements/${number}`)).measurement.state).toBe('done')
    await expect.poll(async () => (await get('/questions')).drafting.endedAt).not.toBeNull()
    await page.goto(at + path.replace('NUMBER', String(number)))
    await expect(main(page)).toContainText('Test a search')
    await page.waitForLoadState('networkidle')
    const look = async (): Promise<void> => {
      await page.setViewportSize({ width: 1280, height: 800 })
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectAccessible(page)
        if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name.slice(0, 12)}-${colorScheme}-${await dialog(page).count()}.png`, fullPage: true })
      }
      for (const width of [1440, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 700 })
        await fits(page)
        if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name.slice(0, 12)}-${width}-${await dialog(page).count()}.png`, fullPage: true })
      }
    }
    await look()
    // no text of the page is left in English
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    expect(await main(page).innerText()).not.toMatch(/\b(questions?|known|answers?|search|settings|documents?|measured|right|wrong|found|place)\b(?! (?:it stands|the whole|may|do))/i)
    await fits(page)
    await page.getByRole('combobox', { name: 'Sprache' }).selectOption('en')
    if (!open) return
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page)
    await look()
  })
}
