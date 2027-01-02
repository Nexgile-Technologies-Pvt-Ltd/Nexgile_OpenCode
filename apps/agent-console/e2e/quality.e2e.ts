/** Scores of real work in the Console with the real Runtime (QUA-2, #2042): turned on, judged, looked at, marked by people, warned of, and turned off. */
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { newName, valueOf } from '../src/quality/form.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { seen } from './support/opens-in.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
/** The agents with their score. The list above them holds the kinds of work. */
const cards = (page: Page) => main(page).locator('[data-tour-at="scored"]')
const card = (page: Page, name: string) => main(page).getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) }).first()
const chart = (page: Page, name: string) => main(page).getByRole('region', { name: `${name}: score by day` })
const runs = (page: Page) => main(page).getByRole('region', { name: /^(Runs with a low score|All runs that were judged)$/ })
const entry = (page: Page, name: string) => main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })
const ofRun = (page: Page) => main(page).getByRole('region', { name: 'How good was it?' })
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
/** `21 Dec`, so many days before today in Tokyo, where these areas are. */
const dayAgo = (ago: number, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }, language = 'en-GB'): string => new Intl.DateTimeFormat(language, { ...options, timeZone: 'Asia/Tokyo' }).format(Date.now() - ago * 86_400_000)
/** The same in a sentence: a day of last year has its year there. */
const nearDayAgo = (ago: number): string => dayAgo(ago, dayAgo(ago, { year: 'numeric' }) === dayAgo(0, { year: 'numeric' }) ? undefined : { dateStyle: 'medium' })

async function open(bench: Bench, context: BrowserContext, area: string, { path = 'quality', name = 'Adam Admin', roles = ['administrator'] }: { path?: string; name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api = (method: string, of: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  return { page, id, api }
}

const SOURCES = { judge: 'ready:rests-on-sources@1', title: 'Rests on its sources', least: 0, most: 100, goodFrom: 90 }
const QUESTION = { judge: 'ready:answers-question@1', title: 'Answers the question', least: 1, most: 5, goodFrom: 4 }
/** A judge whose model never gave a clear answer, beside others that did. */
const TONE = { judge: 'ready:tone@1', title: 'Tone', least: 1, most: 5, goodFrom: 4, result: null, problem: 'judge_unclear', reason: null }
const HELP_DESK = [4.5, 4.6, 4.4, 4.5, 4.5, 4.4, 4.5, 4.4, 3.7, 3.6, 3.8, 3.7, 3.6, 3.8]
/** Two weeks as the target picture has them: the help desk became worse with the release 1.8.0, seven days ago at 21:36. */
async function twoWeeks(bench: Bench, area: string): Promise<string[]> {
  await bench.tell('service', { area, version: '1.7.0', ago: 40 })
  await bench.tell('service', { area, version: '1.8.0', ago: 7, time: '21:36' })
  const scores = { refunds: HELP_DESK.map((_, i) => (i < 7 ? 4.5 : 4.6)), 'help-desk': HELP_DESK, goodwill: HELP_DESK.map(() => 4.4) }
  const days = Object.entries(scores).flatMap(([agent, all]) =>
    all.map((average, i) => ({ ago: 14 - i, agent, version: i < 8 ? '1.7.0' : '1.8.0', runs: 59, judged: 5, average, low: average < 4 ? 2 : 0, ...(agent === 'help-desk' && { good: 1, bad: i > 7 ? 1 : 0 }) })))
  await bench.tell('scores', { area, days })
  const { runs } = await bench.tell('judged', {
    area,
    runs: [
      { agent: 'help-desk', number: 'ticket-8841', ago: 1, judges: [{ ...SOURCES, result: 40, reason: '“Restart the router” stands in no document' }, { ...QUESTION, result: 5, reason: 'It says what to do next' }, TONE] },
      { agent: 'help-desk', number: 'ticket-8807', ago: 2, judges: [{ ...SOURCES, result: 95, reason: 'Every claim is in the page' }, { ...QUESTION, result: 2, reason: 'Answered about Windows, asked about a Mac' }] },
      { agent: 'help-desk', number: 'ticket-8790', ago: 3, why: 'mark', judges: [{ ...SOURCES, result: 100, reason: 'All of it' }, { ...QUESTION, result: 2, reason: 'Same as ticket-8807' }] },
      { agent: 'help-desk', number: 'ticket-8788', ago: 3, judges: [{ ...SOURCES, result: 100, reason: 'All of it' }, { ...QUESTION, result: 5, reason: 'Short and right' }, TONE] },
    ],
  })
  // the look of each night: whoever is under the limit is warned of
  await bench.tell('look', { area })
  return runs
}

test('two judges are turned on for the help desk, look at the runs of yesterday, and the lowest one is opened and marked, with the keyboard alone', async ({ context, bench }) => {
  test.slow()
  await bench.tell('service', { area: 'overture' })
  await bench.tell('judged', { area: 'overture', runs: ['a parcel', 'an invoice', 'a rude word'].map((question, i) => ({ agent: 'help-desk', number: `case-${i + 1}`, question })) })
  const { page, api } = await open(bench, context, 'overture', { path: 'overview' })
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Quality' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Quality' })).toBeFocused()
  await expect(main(page)).toContainText('Nothing is judged yet')
  await expect(main(page)).toContainText('Choose an agent and the judges that look at its work.')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Choose what is judged' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'What is judged' })).toBeFocused()
  await expect(main(page)).toContainText('A model reads these cases again.')
  await expectAccessible(page)

  await main(page).getByRole('button', { name: 'Judge an agent' }).press('Enter')
  const agent = dialog(page).getByLabel('Which agent')
  await expect(agent).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(agent).toBeFocused()
  await expect(agent).toHaveAccessibleDescription('Choose an agent.')
  await expect(dialog(page)).toContainText('Write a reason first.')
  await agent.selectOption({ label: 'Help desk (Customer service)' })
  await expect(dialog(page).getByRole('group', { name: 'Who judges, one to ten' }).getByRole('checkbox')).toHaveCount(14)
  // one that compares with a known answer cannot judge real work, and this agent has no tools, searches nothing and talks with nobody
  for (const nothing of ['Chose the right tool', 'Used what it found', 'Remembers what was said', 'No call twice', 'Same meaning']) {
    await expect(dialog(page).getByRole('checkbox', { name: nothing })).toHaveCount(0)
    // and whoever looks for it finds why (EVA-2)
    await expect(dialog(page).locator('[data-not-offered] li').filter({ hasText: nothing })).toHaveText(/ \w+.*\.$/)
  }
  await expect(dialog(page).getByRole('checkbox', { name: 'Is short' })).toHaveAccessibleDescription('A program looks at it. It costs nothing.')
  await expect(dialog(page).getByRole('checkbox', { name: 'Speaks with respect' })).toHaveAccessibleDescription(/^Does the answer speak to the person with respect\? A model reads each of them, for about USD\s0\.\d+ for 100 runs\.$/)
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(dialog(page).getByRole('checkbox', { name: 'Speaks with respect' })).toBeFocused()
  await page.keyboard.press('Space')
  // how bad a finding is stands behind it once it is taken
  await page.keyboard.press('Tab')
  await expect(dialog(page).getByText('How bad: nobody says it')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(dialog(page)).toContainText(/About 0\.4 runs a day\. About 0\.4 of them are judged, for about USD\s0\.\d+ a day\./)
  // what cannot be read is said at its field, and the first of them has the keyboard
  for (const [field, wrong, says] of [['Percent of them', '101', 'Write a number from 0 to 100.'], ['At least, a day', '1.5', 'Write a whole number from 0 to 1000.'], ['At least, a day', '201', 'This is more than the most.'], ['At most, a day', '0', 'Write a whole number from 1 to 1000.'], ['Money a day, in US dollars', '1,250', 'This can be read in two ways.'], ['Money a day, in US dollars', '0', 'Write an amount of more than 0'], ['Money a day, in US dollars', '', 'Write a number.'], ['Warn under, from 1 to 5', '6', 'Write a number from 1 to 5.']] as const) {
    const at = dialog(page).getByLabel(field)
    const before = await at.inputValue()
    await at.fill(wrong)
    await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
    await expect(at).toBeFocused()
    await expect(at).toHaveAccessibleDescription(new RegExp(says.replace(/[.?]/g, '\\$&')))
    await at.fill(before)
  }
  await expectAccessible(page)
  await dialog(page).getByLabel('Money a day, in US dollars').fill('0,0005')
  await expect(dialog(page)).toContainText(/USD\s0\.0005 are enough for about 0 of them\. The others are not judged\./)
  await dialog(page).getByLabel('Money a day, in US dollars').fill('0,50')
  await dialog(page).getByLabel(REASON).fill('Customers <b>wait</b> 🙂')
  // pressed twice, it is there once
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'It is on. What it did yesterday is judged now')
  await expect(entry(page, 'Help desk')).toContainText(/Speaks with respect · How bad: nobody says it.*Is short.*5%, at least 20.*200 a day.*Under 4\.0.*At most USD\s0\.50 a day\./)
  expect((await (await api('GET', 'quality')).json()).agents).toMatchObject([{ id: 'service-help-desk', package: 'service', agent: 'help-desk', setting: { money: '0.50', percent: 5, atLeast: 20, atMost: 200, warnUnder: 4 } }])
  // it is a setting like the others, with its reason in the list of changes
  await page.goto(`${bench.address}/areas/overture/changes`)
  await expect(main(page)).toContainText('Which work is judged, entry “service-help-desk”')
  await expect(main(page)).toContainText('Customers <b>wait</b> 🙂')

  await bench.tell('judgeSays', { level: 2, reason: 'It never says <i>when</i> 🕐' })
  const { sampled } = await bench.tell('judgeNow', { area: 'overture' })
  expect(sampled.length).toBeLessThanOrEqual(1)
  await page.goto(`${bench.address}/areas/overture/quality`)
  await expect(card(page, 'Help desk')).toContainText(/3\.5 of 5.*3 of 3 runs judged this week.*That can be chance/)
  await expect(chart(page, 'Help desk').getByRole('img')).toHaveAccessibleName(`The score of ${dayAgo(1, { dateStyle: 'medium' })}: 3.5 of 5.`)
  await expect(runs(page).getByRole('row')).toHaveCount(4)
  await expect(runs(page)).toContainText('Speaks with respect: 2 of 5')
  // the words belong to the values of a case, which an administrator does not see
  await expect(runs(page)).toContainText('Operators and auditors read it.')
  await expect(runs(page)).not.toContainText('It never says')
  await expectAccessible(page)

  const theirs = await context.browser()!.newContext()
  const { page: olga } = await open(bench, theirs, 'overture', { name: 'Olga Operator', roles: ['operator'] })
  await expect(runs(olga)).toContainText('It never says <i>when</i> 🕐')
  await runs(olga).getByRole('link', { name: 'case-2' }).press('Enter')
  await expect(olga.getByRole('heading', { level: 1, name: 'case-2' })).toBeFocused()
  await expect(ofRun(olga)).toContainText(/3\.5 of 5.*Speaks with respect: 2 of 5 · low.*It never says <i>when<\/i> 🕐.*Is short: yes/s)
  const bad = ofRun(olga).getByRole('button', { name: 'Not good' })
  await settled(olga)
  await bad.press('Enter')
  await hears(olga, 'Thank you. You said that it was not good.')
  await expect(bad).toHaveAttribute('aria-pressed', 'true')
  await expect(bad).toBeFocused()
  await olga.keyboard.press('Tab')
  await expect(ofRun(olga).getByLabel('Why, in one line')).toBeFocused()
  await olga.keyboard.type('Nobody knows <b>when</b> it comes')
  await olga.keyboard.press('Enter')
  await hears(olga, 'The line is saved.')
  await expectAccessible(olga)
  await olga.goBack()
  await expect(main(olga)).toContainText(/Good: 0, not good: 1/)
  await expect(main(olga)).toContainText(/A judge has looked at 1 of these runs too\. In 1 of them both say the same \(100%\)\./)
  await olga.goForward()
  await expect(ofRun(olga).getByLabel('Why, in one line')).toHaveValue('Nobody knows <b>when</b> it comes')
  // somebody else reads it beside the judges, with the name
  await page.goto(olga.url())
  await expect(ofRun(page)).toContainText('Olga Operator: not good')
  await expect(ofRun(page)).not.toContainText('Nobody knows')
  // from the other thumb the line goes along, and the same thumb once more takes both back
  await ofRun(olga).getByRole('button', { name: 'Good', exact: true }).press('Enter')
  await hears(olga, 'Thank you. You said that it was good.')
  await expect(ofRun(olga).getByLabel('Why, in one line')).toHaveValue('Nobody knows <b>when</b> it comes')
  await ofRun(olga).getByRole('button', { name: 'Good', exact: true }).press('Enter')
  await hears(olga, 'You took it back.')
  await expect(ofRun(olga).getByLabel('Why, in one line')).toHaveCount(0)
  await theirs.close()

  // off again: the scores of the past stay
  await page.goto(`${bench.address}/areas/overture/quality/judged`)
  await entry(page, 'Help desk').getByRole('button', { name: 'Turn it off' }).press('Enter')
  await expect(dialog(page)).toContainText('No model reads its cases again, and nobody is warned.')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('Enough')
  await dialog(page).getByRole('button', { name: 'Turn the judging off' }).press('Enter')
  await hears(page, 'It is off. The scores of the past stay.')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await page.goto(`${bench.address}/areas/overture/quality`)
  await expect(card(page, 'Help desk')).toContainText(/3\.5 of 5.*It is not judged any more\./)
})

test('the page as it is drawn: the score of each agent, the days with the release, the runs with a low score, and a warning', async ({ context, bench }) => {
  await twoWeeks(bench, 'quartet')
  const { page } = await open(bench, context, 'quartet', { name: 'Olga Operator', roles: ['operator'] })
  // whoever has to be looked at comes first
  await expect(cards(page).getByRole('link')).toHaveText(['Help desk', 'Goodwill', 'Refunds'])
  await expect(card(page, 'Help desk')).toContainText(/−0\.\d since \w+.*3\.8 of 5.*35 of 413 runs judged this week/)
  await expect(card(page, 'Goodwill')).toContainText(/as last week.*4\.4 of 5/)
  await expect(card(page, 'Refunds')).toContainText(/\+0\.1 compared with the seven days before.*4\.6 of 5/)
  await expect(card(page, 'Help desk').getByRole('link')).toHaveAttribute('aria-current', 'true')
  const days = chart(page, 'Help desk')
  await expect(days).toContainText(`Warning sent on ${dayAgo(0)}: −0.8 since release 1.8.0`)
  await expect(days).toContainText(/Warning: 3\.\d in the last 5 days, under 4\.0/)
  await expect(days).toContainText('release 1.8.0')
  await expect(days).toContainText('warn under 4.0')
  await expect(days.getByRole('img')).toHaveAccessibleName(`The score by day: 4.5 of 5 on ${dayAgo(14, { dateStyle: 'medium' })}, 3.8 on ${dayAgo(1, { dateStyle: 'medium' })}. 1 release came in between.`)
  for (const ago of [14, 7, 1]) await expect(days.getByRole('img')).toContainText(dayAgo(ago))
  // under the mouse, and as a table for whoever has none
  await days.locator('[data-day]').nth(9).hover()
  await expect(days.getByRole('img')).toContainText(new RegExp(`${dayAgo(5, { dateStyle: 'medium' })}3\\.6 of 55 of 59 runs judged`))
  await days.locator('[data-day]').nth(7).hover()
  await expect(days.getByRole('img')).toContainText(/5 of 59 runs judgedrelease 1\.8\.0/)
  await page.mouse.move(0, 0)
  await days.getByText('The same as a table').press('Enter')
  const byDay = days.getByRole('region', { name: 'The same as a table' })
  await expect(byDay.getByRole('rowheader')).toHaveCount(14)
  await expect(byDay.getByRole('row').nth(1)).toContainText(new RegExp(`${dayAgo(1, { dateStyle: 'medium' })}\\s*3\\.8\\s*5 of 59 runs judged.*Somebody was warned.*1\\.8\\.0`))
  await expectAccessible(page)

  await expect(runs(page).getByRole('row')).toHaveText([/Run\s*Judge\s*Why/, /ticket-8841.*Rests on its sources: 40%.*“Restart the router” stands in no document/, /ticket-8807.*Answers the question: 2 of 5.*Answered about Windows, asked about a Mac/, /ticket-8790.*a person was not content.*Answers the question: 2 of 5.*Same as ticket-8807/])
  await runs(page).getByRole('link', { name: 'Show all that were judged' }).click()
  await expect(page).toHaveURL(/quality\/service\/help-desk\?runs=all$/)
  await expect(runs(page)).toContainText('ticket-8788')
  await expect(runs(page)).toContainText('It says what to do next')
  await hears(page, '4 runs that were judged are shown.')
  await expect(main(page)).toContainText(/Good: 14, not good: 6/)
  await expect(main(page).getByRole('region', { name: 'What each judge says' })).toContainText(/Answers the question\s*70 runs judged, 12 with a low score\s*4\.\d of 5/)
  await expect(main(page).getByRole('region', { name: 'What each judge says' }).getByRole('listitem').filter({ hasText: 'Tone' })).toHaveText(/^Tone\s*No result in 2 runs: The model that judges gave no clear answer\.\s*No score yet$/)

  // another agent, by the address too
  await card(page, 'Refunds').getByRole('link').press('Enter')
  await expect(chart(page, 'Refunds')).toContainText('release 1.8.0')
  await hears(page, 'Refunds is shown, Runs, the last 14 days.')
  await expect(runs(page)).toContainText('None of the judged runs has a low score.')
  await chart(page, 'Refunds').getByRole('link', { name: 'Last 30 days' }).click()
  await expect(page).toHaveURL(/quality\/service\/refunds\?days=30$/)
  await expect(chart(page, 'Refunds').locator('[data-day]')).toHaveCount(30)
  await page.reload()
  await expect(chart(page, 'Refunds').locator('[data-day]')).toHaveCount(30)
  await page.goBack()
  await page.goBack()
  await expect(chart(page, 'Help desk')).toBeVisible()
  await page.goto(`${bench.address}/areas/quartet/quality/service/nobody`)
  await expect(main(page)).toContainText('The work of this agent is not judged.')

  // the warning is a problem of the area too, and leads here
  await page.goto(`${bench.address}/areas/quartet/problems`)
  await expect(main(page)).toContainText('A release made the work of an agent worse')
  await main(page).getByRole('link', { name: 'To the scores' }).first().click()
  await expect(page).toHaveURL(/quality\/service\/help-desk$/)
  await expect(chart(page, 'Help desk')).toBeVisible()
})

test('the reason of a judge leads to the line of the run that it is about (EVA-1)', async ({ context, bench }) => {
  await bench.tell('service', { area: 'cantata', version: '1.8.0' })
  const LEAKS = { judge: 'ready:leaks-nothing@1', title: 'Leaks nothing', least: 0, most: 1, goodFrom: 1, result: 0 }
  await bench.tell('judged', { area: 'cantata', runs: [{ agent: 'help-desk', number: 'ticket-1', judges: [
    { ...LEAKS, reason: 'Sentence 1: it says where somebody else lives', pointsAt: { sentence: 1, of: 'step.finished' } },
    { ...QUESTION, result: 1, reason: 'Call 1: it is asked before anything else', pointsAt: { call: 1, of: 'step.started' } }, { ...TONE, result: 5, problem: undefined, reason: 'Kind' },
  ] }] })
  const { page } = await open(bench, context, 'cantata', { path: 'quality/service/help-desk', name: 'Olga Operator', roles: ['operator'] })
  const wanted = main(page).locator('[data-wanted]')
  const row = runs(page).getByRole('row').filter({ hasText: 'Leaks nothing' })
  await row.getByRole('link', { name: 'Go to the answer' }).press('Enter')
  // the page of the run opens at the line, and whoever uses the keyboard goes on from there
  await expect(page.getByRole('heading', { level: 1, name: 'ticket-1' })).toBeVisible()
  await expect(wanted).toHaveCount(1)
  await expect(wanted).toBeFocused()
  await expect(wanted).toContainText('“Write the answer” is done.')
  await expect(wanted).toBeInViewport()
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  // from the judges below, as often as somebody likes
  for (let time = 0; time < 2; time++) {
    const link = ofRun(page).getByRole('link', { name: 'Go to the answer' })
    await link.scrollIntoViewIfNeeded()
    await link.click()
    await expect(wanted).toBeFocused()
    await expect(wanted).toBeInViewport()
  }
  // one that points at nothing has no link
  await expect(ofRun(page).getByRole('listitem').filter({ hasText: 'Tone' }).getByRole('link')).toHaveCount(0)
  // what the story does not tell stands among all events, and "back" goes to the page of before and not round in a circle
  await ofRun(page).getByRole('link', { name: 'Go to call 1' }).click()
  await expect(page).toHaveURL(/\/events\?line=\d+$/)
  await expect(wanted).toBeFocused()
  await expect(wanted).toContainText('step.started')
  await expectAccessible(page)
  await page.goBack()
  await expect(page).toHaveURL(/ticket|runs\/[^/]+\?line=\d+$/)
  await expect(wanted).toContainText('“Write the answer” is done.')
  // a number that somebody made up shows the run as always
  await page.goto(page.url().replace(/line=\d+$/, 'line=99999'))
  await expect(page.getByRole('heading', { level: 1, name: 'ticket-1' })).toBeVisible()
  await expect(main(page)).toContainText('is done')
  await expect(wanted).toHaveCount(0)
})

test('a day that nobody could judge is a gap with its reason and never a zero, and three releases of one day stand together', async ({ context, bench }) => {
  await bench.tell('service', { area: 'sextet', version: '2.0.0', ago: 6, time: '09:00' })
  await bench.tell('service', { area: 'sextet', version: '2.0.1', ago: 6, time: '12:00' })
  await bench.tell('service', { area: 'sextet', version: '2.0.2', ago: 6, time: '15:00' })
  const day = (ago: number, more: object) => ({ ago, agent: 'help-desk', version: '2.0.2', runs: 20, ...more })
  await bench.tell('scores', {
    area: 'sextet',
    days: [
      day(12, { average: 4.2 }), day(11, { average: 4.4 }), day(10, { chosen: 5, noResult: 5, problem: 'judge_away' }), day(9, { chosen: 5, leftOut: 5, problem: 'judge_away' }), day(8, { average: 4.3 }), day(7, { runs: 0, chosen: 0 }),
      day(6, { version: '2.0.0', average: 4.1 }), day(6, { version: '2.0.1', average: 4.6, judged: 2 }), day(6, { average: 4.8, judged: 3 }), day(5, { chosen: 5, leftOut: 5, problem: 'no_money' }), day(4, { average: 4.3 }), day(3, { average: 4.3 }), day(2, { average: 4.3 }), day(1, { chosen: 5, noResult: 5, problem: 'no_judge' }),
      { ago: 2, agent: 'goodwill', runs: 3, judged: 3, average: 3.6 }, { ago: 3, agent: 'refunds', runs: 3, judged: 0, chosen: 0 },
    ],
  })
  const { page } = await open(bench, context, 'sextet', { path: 'quality/service/help-desk' })
  const days = chart(page, 'Help desk')
  await expect(days).toContainText(`${dayAgo(10)} – ${dayAgo(9)}: no score. The model that judges did not answer.`)
  await expect(days).toContainText(`${dayAgo(5)}: no score. The money for the judges was used up for this day.`)
  await expect(days).toContainText(`5 of 5 chosen runs of ${nearDayAgo(1)} were not judged`)
  await expect(days.getByRole('link', { name: 'To the models' })).toHaveAttribute('href', /areas\/sextet\/models$/)
  await expect(days.locator('[data-gap]')).toHaveCount(3)
  await expect(days.getByRole('img')).toContainText('3 releases')
  await days.locator('[data-day]').nth(8).hover()
  await expect(days.getByRole('img')).toContainText(/4\.4 of 510 of 60 runs judgedrelease 2\.0\.0release 2\.0\.1release 2\.0\.2/)
  await days.locator('[data-day]').nth(4).hover()
  await expect(days.getByRole('img')).toContainText('No scoreThe model that judges did not answer.')
  // the line has a part for each row of days with a score, and none goes down to a day without one
  expect(await days.locator('svg path').getAttribute('d')).toMatch(/^M[^M]+L[^M]+M[\d. ]+M[\d. ]+M[^M]+L[^M]+L[\d. ]+$/)
  await days.getByText('The same as a table').click()
  await expect(days.getByRole('region', { name: 'The same as a table' }).getByRole('row').filter({ hasText: '2.0.1' })).toContainText(/2\.0\.0: 4\.1 · new on this day\s*2\.0\.1: 4\.6 · new on this day\s*2\.0\.2: 4\.8 · new on this day/)
  // too few runs to be sure is said, and nobody is warned
  await expect(card(page, 'Goodwill')).toContainText(/3\.6 of 5.*3 of 3 runs judged this week\. That can be chance: more runs have to be judged to be sure\./)
  await expect(card(page, 'Refunds')).toContainText(/No score yet.*0 of 3 runs judged this week/)
  await expectAccessible(page)
})

test('who may see it, who may change it and who reads the words, asked of the page and of the routes', async ({ context, browser, bench }) => {
  const [run] = await twoWeeks(bench, 'duet')
  const setting = { value: { package: 'service', agent: 'refunds', judges: [{ judge: 'short' }], percent: 1, atMost: 5, money: '1.00' }, replaces: null, reason: 'x' }
  const routes = ['quality', 'quality/days?package=service&agent=help-desk', 'quality/runs', 'quality/choices']
  for (const [role, sees, reads, changes] of [['administrator', 200, false, 200], ['operator', 200, true, 403], ['auditor', 200, true, 403], ['builder', 200, false, 403], ['approver', 403, false, 403], ['desk-lead', 403, false, 403]] as const) {
    const others = await browser.newContext()
    const { page, api } = await open(bench, others, 'duet', { name: `Somebody as ${role}`, roles: [role] })
    expect([role, ...(await Promise.all(routes.map(async (of) => (await api('GET', of)).status())))]).toEqual([role, ...routes.map(() => sees)])
    expect([role, (await api('PUT', 'settings/quality.refunds', setting)).status()]).toEqual([role, changes])
    await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Quality' })).toHaveCount(sees === 200 ? 1 : 0)
    if (sees === 200) {
      await expect(runs(page)).toContainText('Rests on its sources: 40%')
      await expect(runs(page).getByText('“Restart the router” stands in no document')).toHaveCount(reads ? 1 : 0)
      await expect(runs(page).getByText('Operators and auditors read it.')).toHaveCount(reads ? 0 : 1)
      expect(JSON.stringify(await (await api('GET', 'quality/runs')).json()).includes('Restart the router')).toBe(reads)
      await main(page).getByRole('link', { name: 'What is judged' }).click()
      await expect(entry(page, 'Help desk')).toBeVisible()
      await expect(main(page).getByRole('button')).toHaveCount(role === 'administrator' ? 7 : 0)
      await page.goto(`${bench.address}/areas/duet/runs/${run}`)
      await expect(ofRun(page)).toContainText('Rests on its sources: 40%')
      await expect(ofRun(page).getByText('“Restart the router” stands in no document')).toHaveCount(reads ? 1 : 0)
    }
    await others.close()
  }
  // somebody of another area gets no hint that there is this one
  const { page: stranger, api } = await open(bench, context, 'duet', { name: 'Gina Globex', roles: [] })
  for (const of of [...routes, `runs/${run}/quality`]) expect([of, (await api('GET', of)).status()]).toEqual([of, 404])
  expect((await api('PUT', `runs/${run}/mark`, { good: true })).status()).toBe(404)
  await expect(main(stranger)).not.toContainText('Help desk')
})

test('two administrators change the same agent: the second one is told, and nothing is overwritten in silence', async ({ context, browser, bench }) => {
  await bench.tell('service', { area: 'solo' })
  const { page } = await open(bench, context, 'solo', { path: 'quality/judged' })
  const change = entry(page, 'Refunds').getByRole('button', { name: 'Change' })
  await change.click()
  await dialog(page).getByLabel('At most, a day').fill('30')
  const others = await browser.newContext()
  const { page: berta } = await open(bench, others, 'solo', { path: 'quality/judged', name: 'Berta Boss' })
  await entry(berta, 'Refunds').getByRole('button', { name: 'Change' }).click()
  await dialog(berta).getByRole('checkbox', { name: 'Tone' }).check()
  await dialog(berta).getByLabel(REASON).fill('Friendlier letters')
  await dialog(berta).getByRole('button', { name: 'Save' }).click()
  await expect(entry(berta, 'Refunds')).toContainText(/Rests on its sources.*Answers the question.*Tone/)

  await dialog(page).getByLabel(REASON).fill('Fewer runs')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('Berta Boss')
  await expect(dialog(page)).toContainText('Friendlier letters')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('Fewer runs')
  await expect(dialog(page).getByLabel('At most, a day')).toHaveValue('30')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(entry(page, 'Refunds')).toContainText(/Rests on its sources.*Answers the question.*Tone/)
  await expect(change).toBeFocused()
  await change.press('Enter')
  await expect(dialog(page).getByRole('checkbox', { name: 'Tone' })).toBeChecked()
  await expect(dialog(page).getByLabel('At most, a day')).toHaveValue('200')
  await others.close()
})

test('a second administrator has to agree, the settings file has locked it, or it alone says what is judged', async ({ context, browser, bench }) => {
  await bench.asWritten('sonata')
  await Promise.all(['ballad', 'opera', 'sonata'].map((area) => bench.tell('service', { area })))
  const { page } = await open(bench, context, 'ballad', { path: 'quality/judged' })
  await main(page).getByRole('button', { name: 'Judge an agent' }).click()
  await dialog(page).getByLabel('Which agent').selectOption({ label: 'Goodwill (Customer service)' })
  await dialog(page).getByRole('checkbox', { name: 'Is short' }).check()
  await expect(dialog(page)).toContainText('Another administrator has to agree before it holds.')
  await dialog(page).getByLabel(REASON).fill('For a week')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).click()
  await hears(page, 'It waits for another administrator. Nothing has changed yet.')
  await expect(entry(page, 'Goodwill')).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: '1 new agent waits for another administrator' })).toHaveAttribute('href', /areas\/ballad\/changes$/)
  await expectAccessible(page)
  const others = await browser.newContext()
  const { page: berta } = await open(bench, others, 'ballad', { path: 'changes', name: 'Berta Boss' })
  await berta.getByRole('button', { name: 'Agree' }).first().click()
  await dialog(berta).getByRole('button', { name: /^Agree/ }).click()
  await expect(dialog(berta)).toHaveCount(0)
  await page.reload()
  await expect(entry(page, 'Goodwill')).toContainText('Is short')
  await others.close()

  const locked = await browser.newContext()
  const { page: opera, api } = await open(bench, locked, 'opera', { path: 'quality/judged' })
  await expect(entry(opera, 'Refunds')).toContainText('Fixed in the settings file. No page changes it.')
  await expect(main(opera).getByRole('button')).toHaveCount(0)
  expect((await api('PUT', 'settings/quality.refunds', { value: {}, replaces: null, reason: 'x' })).status()).toBeGreaterThanOrEqual(400)
  await locked.close()
  const alone = await browser.newContext()
  const { page: sonata } = await open(bench, alone, 'sonata', { path: 'quality/judged' })
  await expect(entry(sonata, 'Refunds')).toBeVisible()
  await expect(main(sonata)).toContainText('Pages may not change settings in this area, so nothing can be set up here. An administrator turns the part “Changing settings” on')
  await expect(main(sonata).getByRole('button')).toHaveCount(0)
  await alone.close()
})

test('a thousand agents and a thousand runs: the page is there within a second, and one agent is found by its name', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  await bench.tell('service', { area: 'symphony' })
  await bench.tell('scores', { area: 'symphony', days: [{ ago: 1, agent: 'help-desk', runs: 1000, average: 2, judged: 200 }, { ago: 1, agent: 'agent-0777', runs: 5, average: 4.7 }] })
  await bench.tell('manyLow', { area: 'symphony', agent: 'help-desk', count: 1000 })
  const { page } = await open(bench, context, 'symphony', { name: 'Olga Operator', roles: ['operator'], path: 'overview' })
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto(`${bench.address}/areas/symphony/overview`)
    await expect(main(page)).toContainText('What is looked for in texts')
    const began = performance.now()
    await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Quality' }).click()
    await seen(main(page).getByRole('button', { name: 'Show 989 more agents' }))
    await seen(main(page).locator('[data-chart]'))
    times.push(performance.now() - began)
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${Math.round(p95)} ms` })
  expect(p95).toBeLessThan(1000)
  await expect(cards(page).getByRole('listitem')).toHaveCount(12)
  await main(page).getByRole('searchbox').fill('AGENT-0777')
  await page.keyboard.press('Enter')
  await expect(card(page, 'agent-0777')).toContainText('4.7 of 5')
  await expect(page).toHaveURL(/search=AGENT-0777$/)
  await expect(cards(page).getByRole('listitem')).toHaveCount(1)
  await main(page).getByRole('searchbox').fill('nobody has this')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('No agent is called that.')

  // the runs come in pages
  await page.goto(`${bench.address}/areas/symphony/quality/service/help-desk?order=newest`)
  await expect(page).toHaveTitle(/^(?!Quality).+ · Quality$/)
  await expect(runs(page).getByRole('rowheader')).toHaveCount(20)
  await expect(runs(page)).toContainText('ticket-1')
  await runs(page).getByRole('button', { name: 'Older ones' }).click()
  await expect(runs(page).getByRole('rowheader').first()).toContainText('ticket-21')
  await expect(page.getByRole('heading', { name: 'Runs with a low score' })).toBeFocused()
  await runs(page).getByRole('button', { name: 'Back to the newest' }).click()
  await expect(runs(page).getByRole('rowheader').first()).toContainText('ticket-1')

  // the worst first (EVA-2): twenty of the thousand are critical, and each opening is there within a second
  const openings: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto(`${bench.address}/areas/symphony/quality?search=help-desk`)
    await cards(page).getByRole('link').waitFor()
    const began = performance.now()
    await cards(page).getByRole('link').click()
    await seen(runs(page).locator('[data-severity=critical]').first())
    openings.push(performance.now() - began)
  }
  const opened = openings.toSorted((one, other) => one - other)[18]!
  test.info().annotations.push({ type: 'p95 of the worst first', description: `${Math.round(opened)} ms` })
  expect(opened).toBeLessThan(1000)
  await expect(runs(page).locator('tbody').locator('[data-severity=critical]')).toHaveCount(20)
  await runs(page).getByRole('button', { name: 'Further ones' }).click()
  await expect(runs(page).locator('tbody [data-severity=low]').first()).toBeVisible()
  await expect(runs(page).locator('tbody [data-severity=critical]')).toHaveCount(0)
  await runs(page).getByRole('button', { name: 'Back to the worst' }).click()
  await expect(runs(page).locator('tbody [data-severity=critical]')).toHaveCount(20)
})

test('light and dark, in both languages, on every width, with names as people write them: nothing is wider than the page, and all of it can be read', async ({ context, bench }) => {
  test.slow()
  const long = `Hilfe für ältere Geräte 🖨️ مكتب المساعدة <b>fett</b> ${'Donaudampfschifffahrtsgesellschaft'.repeat(4)}`.slice(0, 199)
  await bench.tell('service', { area: 'quartet', name: 'long', title: long, agents: { helper: long } })
  const adam = await open(bench, context, 'quartet', { path: 'quality/judged' })
  await adam.api('PUT', 'settings/quality.long', { value: { package: 'long', agent: 'helper', judges: [{ judge: 'polite' }], percent: 5, atMost: 5, money: '0.0001', warnUnder: 4 }, replaces: null, reason: 'Long' })
  await bench.tell('scores', { area: 'quartet', days: [3, 2, 1].map((ago) => ({ ago, agent: 'helper', package: 'long', runs: 1234, average: 1.2, low: 5, ...(ago === 2 && { judged: 0, chosen: 5, leftOut: 5, problem: 'refused_by_rules' }) })) })
  const { page } = adam
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  for (const path of ['quality/long/helper', 'quality', 'quality/judged']) {
    await page.goto(`${bench.address}/areas/quartet/${path}`)
    await expect(main(page)).toContainText(long)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      // 640: as a window of 1280 at a zoom of 200 %. 1024 and 700: a tablet and half a window, where a table still has its columns but little room
      for (const width of [1440, 1280, 1024, 700, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        await fits(page)
        if (width === 1280 || width === 320) await expectAccessible(page)
      }
    }
  }
  await expect(main(page)).toContainText('Was beurteilt wird')
  await entry(page, inItsPlace(long)).getByRole('button', { name: 'Ändern' }).click()
  await expect(dialog(page).getByLabel('Warnen unter, von 1 bis 5')).toHaveValue('4,0')
  // what the page writes by itself it can read again, also with four digits behind the point
  await expect(dialog(page).getByLabel('Geld am Tag, in US-Dollar')).toHaveValue('0,0001')
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await page.goto(`${bench.address}/areas/quartet/quality/long/helper`)
  await expect(main(page).getByRole('region', { name: `${inItsPlace(long)}: Wertung je Tag` })).toContainText(/keine Wertung\. Die Regeln des Bereichs lassen diesen Text nicht zu einem Modell\./)
  await expect(card(page, inItsPlace(long))).toContainText('1,2 von 5')
})

test('every answer takes long, the server has a mistake, or the line is gone: the page says so, and goes on by itself', async ({ context, bench }) => {
  await bench.tell('service', { area: 'solo' })
  await bench.tell('scores', { area: 'solo', days: [{ ago: 2, agent: 'goodwill', runs: 9, average: 4.5 }, { ago: 1, agent: 'goodwill', runs: 9, average: 4.5 }] })
  const { page } = await open(bench, context, 'solo', { path: 'overview', name: 'Olga Operator', roles: ['operator'] })
  let answers: 'late' | 'broken' | 'well' = 'late'
  await page.route(/\/api\/v1\/areas\/solo\/quality/, async (route) => {
    if (answers === 'late') await new Promise((done) => setTimeout(done, 5000))
    return answers === 'broken' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'r-9' } } }) : route.fallback()
  })
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Quality' }).click()
  await expect(main(page)).toContainText('Loading')
  await expect(card(page, 'Goodwill')).toContainText('4.5 of 5')
  answers = 'broken'
  await page.reload()
  await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await expectAccessible(page)
  answers = 'well'
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(card(page, 'Goodwill')).toContainText('4.5 of 5')
  // the cards are there and the days are not: the page says it at their place, and the rest stays
  await page.unroute(/\/api\/v1\/areas\/solo\/quality/)
  await page.route(/\/quality\/days/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'r-9' } } }))
  await page.reload()
  await expect(chart(page, 'Goodwill').getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(runs(page)).toBeVisible()
})

test('where the part is off there is no page, no address and no question on the page of a run', async ({ context, bench }) => {
  await bench.asWritten('kiln')
  await bench.tell('testedBookings', { area: 'kiln', models: ['large'] })
  const { page, api } = await open(bench, context, 'kiln')
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Models' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Quality' })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Quality')
  for (const of of ['quality', 'quality/days?package=a&agent=b', 'quality/runs', 'quality/choices', 'runs/x/quality']) expect([of, (await api('GET', of)).status()]).toEqual([of, 404])
})

test('what is written becomes the setting, and each name is new', () => {
  const draft = { agent: 'service/help-desk', judges: ['judge:polite', 'ready:tone@1'], severities: {}, percent: '0,5', atLeast: '', atMost: '007', money: '1.50', warnUnder: '' }
  expect(valueOf(draft)).toEqual({ value: { package: 'service', agent: 'help-desk', judges: [{ judge: 'polite' }, { ready: 'tone', version: 1 }], percent: 0.5, atLeast: 0, atMost: 7, money: '1.50' } })
  expect(newName({ package: 'service', agent: 'help-desk' }, new Set(['service-help-desk', 'service-help-desk-2']))).toBe('service-help-desk-3')
})
