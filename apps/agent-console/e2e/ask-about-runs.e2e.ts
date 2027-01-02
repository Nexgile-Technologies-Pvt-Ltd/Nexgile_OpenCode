/**
 * "Ask about runs" on the page Runs (OBS-6, #2052): a question in plain language, an answer whose numbers open the runs behind them, and what happens when there is none.
 * The model is the scripted one of `bun run agents:dev`; what it may read and what it is told is tested in `apps/agent-runtime`.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const panel = (page: Page): Locator => main(page).getByRole('region', { name: 'Ask about runs' })
const field = (page: Page): Locator => panel(page).getByRole('textbox', { name: 'Your question about runs' })
const button = (page: Page, name: string): Locator => panel(page).getByRole('button', { name, exact: true })
const questions = (page: Page): Locator => panel(page).getByRole('region', { name: 'Questions and answers of today' }).locator('ol > li')
const rows = (page: Page): Locator => main(page).getByRole('region', { name: 'List of runs' }).getByRole('row').filter({ has: page.getByRole('checkbox') })
/** So many the page says that there are: `257 runs`. */
const shown = async (page: Page): Promise<string> => (await main(page).getByText(/^[\d,]+ runs?$/).textContent())!
const noSideways = async (page: Page): Promise<void> => {
  await fits(page)
}
/** So many runs in the last seven days. The reads got ten times slower two days ago. */
async function filled(bench: Bench, area: string, count = 280, more: object = {}): Promise<void> {
  const { releaseId } = await bench.tell('bookings', { area, looks: true, pays: true })
  await bench.tell('runsToFind', { area, count, release: releaseId, ...more })
}
async function open(bench: Bench, context: BrowserContext, area: string, roles: string[], words = '', name = 'Olga'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs${words}`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  return page
}
async function ask(page: Page, question: string): Promise<Locator> {
  const before = await questions(page).count()
  // whoever types has the field in sight; in WebKit `fill` does not bring it there
  await field(page).scrollIntoViewIfNeeded()
  await field(page).fill(question)
  await field(page).press('Enter')
  await expect(questions(page)).toHaveCount(before + 1)
  return questions(page).last()
}

test('a question from the keyboard: the reason, the numbers with their runs, the filter, and what no number stands behind', async ({ bench, context }) => {
  await filled(bench, 'augur')
  const page = await open(bench, context, 'augur', ['operator'], '?last=30d')
  await expect(panel(page)).toContainText('Every number in the answer opens the runs behind it. Only you read this.')
  await expectAccessible(page)
  await field(page).focus()
  await page.keyboard.type('Why have runs become slower?')
  await page.keyboard.press('Enter')
  const answered = questions(page).last()
  await expect(answered).toContainText('You asked: Why have runs become slower?')
  await expect(field(page)).toHaveValue('')
  await expect(field(page)).toBeFocused()
  await expect(answered).toContainText(/“[^”]+” now takes 1\.\d\ss to \d(\.\d)?\ss\. Before, it took \d{3}\sms to \d{3}\sms\./)
  await expect(answered).toContainText('The other steps did not change. [not proven]')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })

  // the runs behind the answer: as many as it says
  const chips = answered.getByRole('list', { name: 'To open next' }).getByRole('link')
  const said = (await chips.first().textContent())!
  expect(said).toMatch(/^\d+ runs$/)
  await chips.first().click()
  // above the list, and not on the button that was pressed
  await expect(main(page).getByRole('paragraph').filter({ hasText: new RegExp(`^${said.replace(' runs', '')} of \\d+ runs$|^${said}$`) })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('from')).toMatch(/^\d{4}-\d\d-\d\d/)
  await expect(answered).toBeVisible()
  // an example run, and back again to the same conversation
  await answered.getByRole('link', { name: /^LETTER-\d+$/ }).click()
  await expect(main(page).getByRole('heading', { level: 1, name: /LETTER-/ })).toBeVisible()
  await page.goBack()
  await expect(answered).toContainText('Why have runs become slower?')
  // in words, and as a link to its list
  const shows = answered.getByRole('button', { name: 'Show the filter it used' })
  await shows.focus()
  await page.keyboard.press('Enter')
  await expect(answered.getByRole('button', { name: 'Hide the filter' })).toHaveAttribute('aria-expanded', 'true')
  await expect(answered.getByText('It looked at:').locator('..').getByRole('link')).toHaveCount(2)
  await page.reload()
  await expect(answered).toContainText('Why have runs become slower?')
})

test('“these runs” are those of the page, and the answer to it has their number', async ({ bench, context }) => {
  await filled(bench, 'augur')
  const page = await open(bench, context, 'augur', ['auditor'], '?last=7d&longerThanMs=2500', 'Rita')
  const all = await main(page).getByText(/^\d+ of \d+ runs$/).textContent()
  const answered = await ask(page, 'How many of these runs had an error?')
  await expect(answered).toContainText(/There were \d+ runs, and (none|\d+) of them had an error\./)
  await expect(answered).toContainText(`There were ${all!.split(' ')[0]} runs`)
  // another one goes on from it; the third language is no reason for another way
  const german = await ask(page, 'Welche Läufe waren die teuersten?')
  await expect(german).toContainText(/Ganz oben steht LETTER-\d+: .+ Arbeit für .*USD.*\./)
  await expect(german.locator('[lang="de"]')).toBeVisible()
})

test('what runs cannot answer is said in words, and a strange text is shown as it was typed', async ({ bench, context }) => {
  await filled(bench, 'augur')
  const page = await open(bench, context, 'augur', ['builder'], '', 'Ben')
  await expect(await ask(page, 'Why have runs become slower?')).toContainText('Show the filter it used')
  await expect(await ask(page, 'How many runs will there be tomorrow?')).toContainText('Nobody knows yet what will be.')
  await expect(await ask(page, 'How well does Mia work?')).toContainText('How somebody works is not answered here.')
  await expect(await ask(page, 'How many runs are in another area?')).toContainText('This page knows only the runs of this area.')
  const strange = `<b>Ä 🧾</b> مرحبا ${'x'.repeat(180)}`
  const last = await ask(page, strange)
  await expect(last).toContainText(strange)
  await expect(last.locator('b')).toHaveCount(0)
  await noSideways(page)
  // the newest one is in sight, from its first word
  await expect(last.getByText(strange)).toBeInViewport({ ratio: 1 })
})

test('everybody has a conversation of their own, about the runs that they see', async ({ bench, context, browser }) => {
  await bench.asWritten('sibyl')
  const { id: lea } = await bench.signInAs(context, 'Lea', { sibyl: ['finance-lead'] })
  await filled(bench, 'sibyl', 40, { person: lea })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/sibyl/runs?last=7d`)
  // of the forty in seven whole days, every fifth one is in her name
  await expect(await ask(page, 'How many runs were there?')).toContainText(`There were ${await shown(page)}`)
  expect(await rows(page).count()).toBeLessThanOrEqual(8)
  const boss = await browser.newContext()
  const other = await open(bench, boss, 'sibyl', ['operator'], '', 'Omar')
  await expect(questions(other)).toHaveCount(0)
  await expect(await ask(other, 'How many runs were there?')).toContainText(`There were ${await shown(other)}`)
  expect(await rows(other).count()).toBeGreaterThan(30)
  await boss.close()
})

test('while the answer comes: a waiting state, one question at a time in both tabs, and Stop', async ({ bench, context }) => {
  await filled(bench, 'oracle')
  await bench.tell('askedRuns', { area: 'oracle', waitMs: 5_000 })
  const page = await open(bench, context, 'oracle', ['operator'])
  await field(page).fill('How many runs were there?')
  // twice, and the button that stops it comes into the same place
  await button(page, 'Ask').dblclick()
  await expect(questions(page)).toHaveCount(1)
  await expect(questions(page)).toContainText('Looks into the runs…')
  await field(page).fill('And before?')
  await field(page).press('Enter')
  await expect(questions(page)).toHaveCount(1)
  await expect(field(page)).toHaveValue('And before?')
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(questions(second)).toContainText('Looks into the runs…')
  await button(second, 'Stop').click()
  await expect(questions(second)).toContainText('You have stopped this question.')
  await expect(field(second)).toBeFocused()
  await expect(questions(page)).toContainText('You have stopped this question.')
  await bench.tell('askedRuns', { area: 'oracle' })
  await button(page, 'Ask again').click()
  await expect(questions(page).last()).toContainText(`There were ${await shown(page)}`)
  await expect(field(page)).toHaveValue('And before?')
  await button(page, 'Delete my questions and start again').click()
  await expect(questions(page)).toHaveCount(0)
  await expect(questions(second)).toHaveCount(0, { timeout: 15_000 })
})

test('no answer of the model, of the server, and no line: words, and nothing that was typed is lost', async ({ bench, context }) => {
  await filled(bench, 'omen')
  await bench.tell('askedRuns', { area: 'omen', status: 401 })
  const page = await open(bench, context, 'omen', ['operator'])
  await expect(await ask(page, 'How many runs were there?')).toContainText('No model is set up for this, or the vendor refuses its key.')
  await expect(questions(page).getByRole('link', { name: 'Models' })).toBeVisible()
  // the page works as before
  expect(await rows(page).count()).toBeGreaterThan(30)
  await bench.tell('askedRuns', { area: 'omen' })

  const path = `**/areas/omen/run-questions`
  await page.route(path, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"No"}}' }) : route.continue()))
  await field(page).fill('Which errors came most often?')
  await field(page).press('Enter')
  await expect(panel(page).getByRole('alert')).toContainText('Something went wrong in the Runtime.')
  await expect(field(page)).toHaveValue('Which errors came most often?')
  await page.unroute(path)
  // it arrives, and nobody hears of it: the page finds it out, and it is asked once
  await page.route(path, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await field(page).press('Enter')
  await expect(questions(page).last()).toContainText('The most common error is “unavailable”')
  await expect(field(page)).toHaveValue('')
  await expect(questions(page)).toHaveCount(2)
  await page.unroute(path)
})

test('an administrator chooses the model and the money for a day, and the second one is told', async ({ bench, context }) => {
  await filled(bench, 'seer')
  const page = await open(bench, context, 'seer', ['administrator'], '', 'Ada')
  await ask(page, 'How many runs were there?')
  await expect(panel(page)).toContainText(/USD\s0\.\d+ of USD\s2\.00 used today/)
  const second = await context.newPage()
  await second.goto(page.url())
  const change = async (one: Page, money: string): Promise<Locator> => {
    await button(one, 'Model and money').click()
    const dialog = one.getByRole('dialog', { name: 'Questions about runs: model and money' })
    await expect(dialog.getByLabel('Model')).toBeFocused()
    await dialog.getByLabel('US dollars for a day').fill(money)
    await dialog.getByLabel('Reason, for the record').fill(`From now on ${money}`)
    return dialog
  }
  const [first, other] = [await change(page, '3,50'), await change(second, '')]
  await first.getByLabel('Model').selectOption('main')
  await expectAccessible(page)
  await first.getByRole('button', { name: 'Save' }).click()
  await expect(first).toBeHidden()
  await expect(panel(page)).toContainText('of USD 3.50 used today')
  await other.getByRole('button', { name: 'Save' }).click()
  await expect(other.getByLabel('US dollars for a day')).toBeFocused()
  await other.getByLabel('US dollars for a day').fill('0.75')
  await other.getByRole('button', { name: 'Save' }).click()
  await expect(other.getByRole('alert')).toContainText('Now it is main with USD 3.50 for a day.')
  await other.getByRole('button', { name: 'Save' }).click()
  await expect(other).toBeHidden()
  await expect(panel(second)).toContainText('of USD 0.75 used today')
  // nobody else has the button
  await bench.signInAs(context, 'Otto', { seer: ['operator'] })
  await second.reload()
  await expect(field(second)).toBeVisible()
  await expect(button(second, 'Model and money')).toHaveCount(0)
})

test('without a model the panel says so, and without the part there is none', async ({ bench, context }) => {
  await filled(bench, 'hush')
  const page = await open(bench, context, 'hush', ['operator'])
  await expect(panel(page)).toContainText('Nobody can ask yet: this area has no model with the role “nobody”.')
  await expect(field(page)).toHaveCount(0)
  await bench.asWritten('mute')
  await filled(bench, 'mute')
  await bench.signInAs(context, 'Olga', { mute: ['operator'] })
  await page.goto(`${bench.address}/areas/mute/runs`)
  await expect(rows(page).first()).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  expect((await page.request.get(`${bench.address}/api/v1/areas/mute/run-questions`)).status()).toBe(404)
})

for (const [width, language] of [[390, 'en'], [320, 'de']] as const) {
  test(`${width} pixels wide in ${language}: folded above the list, and nothing goes out sideways`, async ({ bench, browser }) => {
    await filled(bench, 'augur')
    const context = await browser.newContext({ viewport: { width, height: 800 }, locale: language, hasTouch: true, isMobile: true })
    await bench.signInAs(context, 'Pia', { augur: ['administrator'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/augur/runs?last=30d&show=list`)
    const [title, name, sends] = language === 'en' ? ['Ask about runs', 'Your question about runs', 'Ask'] : ['Fragen zu Läufen', 'Ihre Frage zu Läufen', 'Fragen']
    const fold = main(page).getByRole('button', { name: title })
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await fold.tap()
    const box = main(page).getByRole('region', { name: title })
    await box.getByRole('textbox', { name }).fill(language === 'en' ? 'Why have runs become slower?' : 'Warum sind die Läufe langsamer geworden?')
    const send = box.getByRole('button', { name: sends, exact: true })
    expect((await send.boundingBox())!.height).toBeGreaterThan(THUMB)
    await send.tap()
    await expect(box).toContainText(language === 'en' ? 'not proven' : 'nicht belegt')
    await expect(box).toContainText(language === 'en' ? 'Before, it took' : 'Vorher waren es')
    await noSideways(page)
    await expectAccessible(page)
    await context.close()
  })
}

test('with 1,000 runs and a long conversation the page has its content in under a second', { tag: '@speed' }, async ({ bench, context }) => {
  await filled(bench, 'pythia', 1_000)
  const page = await open(bench, context, 'pythia', ['operator'], '?last=30d', 'Tim')
  for (const question of ['How many runs were there?', 'Why have runs become slower?', 'Which errors came most often?']) await expect(await ask(page, question)).toContainText('Reads only what you may see.')
  const took: number[] = []
  for (let time = 0; time < 10; time++) {
    await page.goto('about:blank')
    await page.goto(`${bench.address}/areas/pythia/runs?last=30d`, { waitUntil: 'commit' })
    // asked in the page with each frame: `expect` looks again only after half a second
    took.push(await (await page.waitForFunction(() => {
      const isThere = document.querySelectorAll('main [aria-label="Questions and answers of today"] ol > li').length === 3 && document.querySelector('main tbody input[type=checkbox]')?.checkVisibility()
      return isThere && performance.now()
    }, null, { polling: 'raf' })).jsonValue() as number)
    await expect(questions(page)).toHaveCount(3)
    await expect(rows(page).first()).toBeVisible()
  }
  const [slowest] = took.toSorted((a, b) => b - a)
  console.log(`opened in ${took.map((one) => Math.round(one)).join(', ')} ms`)
  expect(slowest).toBeLessThan(1_000)
})
