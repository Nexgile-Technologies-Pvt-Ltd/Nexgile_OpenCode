/**
 * Many real runs that become tests in one go (EVA-6, #2191) in the Console with the real Runtime: chosen in the list of the runs or out of a round of judging, looked at by two people, replaced,
 * sent back and given to Studio. What a press does when its answer goes wrong is in buttons.e2e.ts, and what the Runtime does in apps/agent-runtime/src/__tests__/case-sets*.integration.ts.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const title = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })
const number = (page: Page, id: string) => main(page).locator(`[data-number="${id}"]`)
const one = (page: Page) => main(page).locator('[data-one-test]')
const runs = (page: Page) => main(page).locator('[data-set-runs]')
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name, exact: true })
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const WIDTHS = [1440, 1280, 640, 390, 320]

async function open(bench: Bench, context: BrowserContext, area: string, path: string, { name = 'Olga Operator', roles = ['operator'] }: { name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api = async (method: string, of: string, data?: object) => {
    const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    const text = await answer.text()
    return { status: answer.status(), body: text.startsWith('{') ? JSON.parse(text) : text }
  }
  return { page, id, api }
}
test.afterEach(({ bench }) => bench.tell('judgeFinds'))

const PEOPLE = [['Clara', 'Weißenfels'], ['Björn', 'Abendschein'], ['Chiara', 'Castellani'], ['Detlef', 'Dombrowski'], ['Ewelina', 'Grzegorczyk'], ['Fatma', 'Hollenbach'], ['Henrike', 'Lindenthal']] as const
const THINGS = ['lamp', 'chair', 'kettle', 'mirror', 'shelf', 'carpet', 'heater', 'blanket', 'drawer', 'curtain', 'toaster', 'bicycle', 'suitcase', 'umbrella', 'pillow', 'ladder']
const plain = (text: string): string => text.toLowerCase().replaceAll('ß', 'ss').replaceAll('ö', 'oe')
/** What a customer writes about a thing, with everything that says who it is. */
function letter(who: number, thing: number, about = 'came in the wrong colour') {
  const [first, last] = PEOPLE[who % PEOPLE.length]!
  return `Good morning, I am ${first} ${last}, ${plain(first)}.${plain(last)}@firma-${plain(last)}.example, call me at +49 170 55512${10 + (who % PEOPLE.length)}. The ${THINGS[thing % THINGS.length]} ${about}. Kind regards, ${first} ${last}`
}
const REAL = [...PEOPLE.flatMap(([first, last]) => [first, last, plain(last)]), '+49 170 5551']
const SAMPLE = [{ ready: 'answers-question', version: 1 }]
const COLOUR = 'It does not say when the right colour comes'
const NOISE = 'It asks for the noise that stands in the letter'

test('from the reasons of a round of judging to tests that two people look at and that Studio gets, with the keyboard alone and over a reload', async ({ context, browser, bench }) => {
  test.slow()
  const area = 'sonatina'
  await bench.tell('service', { area })
  // sixteen letters, two of them the same as others, by other people
  const { runs: ids } = await bench.tell('judged', { area, runs: [
    ...Array.from({ length: 9 }, (_, at) => ({ agent: 'help-desk', number: `letter-${at + 1}`, question: letter(at, at) })), ...Array.from({ length: 5 }, (_, at) => ({ agent: 'help-desk', number: `letter-${at + 10}`, question: letter(at, at + 9, 'makes a loud noise') })),
    { agent: 'help-desk', number: 'letter-15', question: letter(5, 0) }, { agent: 'help-desk', number: 'letter-16', question: letter(6, 1) },
  ] })
  await bench.tell('judgeFinds', { findings: [{ has: 'colour', level: 2, reason: COLOUR }, { has: 'noise', level: 1, reason: NOISE }] })
  const { page, api } = await open(bench, context, area, 'overview')
  await api('PUT', `runs/${ids[2]}/mark`, { good: false, why: 'Chiara Castellani never got her kettle.' })
  const round = crypto.randomUUID()
  expect((await api('POST', 'quality/rounds', { id: round, name: 'After the new form', runs: ids, judges: SAMPLE })).status).toBe(201)
  await expect.poll(async () => (await api('GET', `quality/rounds/${round}`)).body.round.state, { timeout: 40_000 }).toBe('done')

  await page.goto(`${bench.address}/areas/${area}/quality/rounds/${round}`)
  const box = main(page).locator('[data-tests-of-round]')
  await expect(box.getByRole('heading', { name: 'Tests out of 16 runs' })).toBeVisible()
  await expect(box.getByLabel('How they are drawn')).toHaveValue('reasons')
  await expect(box.getByLabel('How they are drawn').getByRole('option', { name: 'Evenly over reasons (16)' })).toBeAttached()
  await expect(main(page).getByRole('link', { name: 'Make tests of these …' })).toHaveAttribute('href', new RegExp(`/areas/${area}/quality/make-tests\\?round=${round}$`))
  await expectAccessible(page)
  await box.getByRole('button', { name: 'Make tests of 16 runs' }).press('Enter')
  await hears(page, 'A program makes the tests now.')
  await expect(box.locator('[data-number="made"]')).toHaveText(/^14\s*are tests$/, { timeout: 30_000 })
  await expect(box.locator('[data-number="double"]')).toHaveText(/^2\s*are doubles, left out$/)
  await expect(box.locator('[data-covers]')).toHaveText(/^What they cover: 1 of 1 result\.$/)
  await expectAccessible(page)
  await box.getByRole('link', { name: 'Look at 10 of them' }).press('Enter')

  // the first of the ten is open
  await expect(one(page).getByRole('heading', { level: 2 })).toHaveText(/^Test 1 of 10: letter-\d+$/)
  await expect(one(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(title(page, 'After the new form')).toBeVisible()
  await expect(number(page, 'made')).toHaveText(/^14/)
  await expect(number(page, 'wrong')).toHaveText(/^1\s*a person said that it is wrong$/)
  const replaced = main(page).locator('[data-card="replaced"]')
  await expect(replaced.locator('[data-kind="name"]')).toContainText('Names of people')
  await expect(replaced).toContainText('The same person is the same made-up one in all of these tests.')
  await expect(main(page)).toContainText('You have looked at 1 of 10.')
  // nobody sends what they have not looked at
  await expect(button(page, 'Send for a second look')).toHaveAttribute('aria-disabled', 'true')
  await expect(button(page, 'Send for a second look')).toHaveAccessibleDescription('Look at these 10 tests first.')
  await expectAccessible(page)
  const address = page.url().slice(bench.address.length).split('?')[0]!
  const look = () => one(page).getByRole('region', { name: 'What goes into the test' })
  await expect(look()).toContainText(/I am \S+ \S+/)
  for (const real of REAL) await expect(main(page)).not.toContainText(real)

  // what no program can know is replaced in all of them at once
  const mark = one(page).getByLabel('Is something of a real person still in it?')
  await mark.fill('Zacharias')
  await page.keyboard.press('Enter')
  await expect(one(page).getByRole('alert')).toContainText('This stands in none of these tests, or it is made up already.')
  await expect(mark).toHaveValue('Zacharias')
  await mark.fill('Good morning')
  await page.keyboard.press('Enter')
  await hears(page, 'It is replaced in all tests.')
  await expect(look()).not.toContainText('Good morning')
  await expect(mark).toHaveValue('')
  await expect(replaced.locator('[data-kind="by_hand"]')).toContainText(/What a person marked.*14/)

  // one of them is taken out, over a reload in the middle
  await page.reload()
  await expect(one(page).getByRole('heading', { level: 2 })).toHaveText(/^Test 1 of 10/)
  await one(page).getByRole('button', { name: 'Take it out' }).press('Enter')
  await dialog(page).getByRole('button', { name: 'Take it out' }).press('Enter')
  await hears(page, 'The test is out of the set.')
  await expect(number(page, 'made')).toHaveText(/^13/)
  await expect(number(page, 'left_out')).toHaveText(/^1\s*taken out$/)
  for (let seen = 1; seen < 10; seen++) {
    await expect(main(page)).toContainText(`You have looked at ${seen} of 10.`)
    await expect(look()).not.toContainText('Good morning')
    await one(page).getByRole('link', { name: 'Look at the next one' }).press('Enter')
  }
  await expect(main(page)).toContainText('You have looked at 10 of 10.')
  await expect(one(page).getByRole('link', { name: 'Look at the next one' })).toHaveCount(0)
  await button(page, 'Send for a second look').press('Enter')
  await expect(dialog(page)).toContainText('Somebody else looks at some of the 13 tests')
  await dialog(page).getByRole('button', { name: 'Send for a second look' }).press('Enter')
  await expect(main(page)).toContainText('Somebody else has to agree.')
  await expect(main(page).getByLabel('The address of this test set')).toHaveText(`${bench.address}${address}`)
  await expect(button(page, 'Agree')).toHaveCount(0)
  await expectAccessible(page)

  // the second person looks at others, sees one with a mistake, and sends all of them back
  const second = await browser.newContext()
  const other = await open(bench, second, area, address.replace(`/areas/${area}/`, ''), { name: 'Paul Second' })
  await expect(main(other.page)).toContainText('Olga Operator asks for a second look')
  await expect(button(other.page, 'Agree')).toHaveAttribute('aria-disabled', 'true')
  await main(other.page).getByRole('link', { name: 'Look at 10 of them' }).press('Enter')
  await expect(main(other.page)).toContainText('You have looked at 1 of 10.')
  await expect(one(other.page).getByLabel('Is something of a real person still in it?')).toHaveCount(0)
  await button(other.page, 'Send it back').press('Enter')
  await expect(dialog(other.page)).toContainText('It is about the test that stands open.')
  await dialog(other.page).getByRole('button', { name: 'Send it back' }).press('Enter')
  await expect(dialog(other.page).getByRole('alert')).toBeVisible()
  await dialog(other.page).getByLabel('What is not right yet').fill('The greeting says where they live.')
  await dialog(other.page).getByRole('button', { name: 'Send it back' }).press('Enter')
  await expect(button(other.page, 'Send it back')).toHaveCount(0)

  // the first one sees why, and at which of them
  await expect(main(page)).toContainText(/Paul Second sent it back on/, { timeout: 15_000 })
  await expect(main(page)).toContainText('The greeting says where they live.')
  await button(page, 'Send for a second look').press('Enter')
  await dialog(page).getByRole('button', { name: 'Send for a second look' }).press('Enter')
  await expect(main(page)).toContainText('Somebody else has to agree.')

  await expect(button(other.page, 'Agree')).toBeVisible({ timeout: 15_000 })
  for (let seen = 1; seen < 10; seen++) {
    await expect(main(other.page)).toContainText(`You have looked at ${seen} of 10.`)
    await one(other.page).getByRole('link', { name: 'Look at the next one' }).press('Enter')
  }
  await expect(main(other.page)).toContainText('You have looked at 10 of 10.')
  await button(other.page, 'Agree').press('Enter')
  await expect(dialog(other.page)).toContainText('13 tests leave this Runtime and go to Studio')
  await dialog(other.page).getByRole('button', { name: 'Agree, and send it' }).press('Enter')
  await expect(main(other.page)).toContainText('Olga Operator made them, and Paul Second agreed on')
  await expect(main(other.page).locator('[data-steps]')).toHaveCount(0)
  await expectAccessible(other.page)
  await second.close()

  // and everybody finds them again
  await page.goto(`${bench.address}/areas/${area}/quality/tests`)
  await expect(main(page).locator('[data-newest-sets]')).toContainText(/After the new form\s*(On its way to Studio|\d+ of 13 in Studio|In Studio)/)
  await main(page).getByRole('link', { name: 'All test sets' }).press('Enter')
  await expect(title(page, 'Tests out of many runs')).toBeFocused()
  await expect(main(page).getByRole('row').nth(1)).toContainText(/After the new form.*13.*Olga Operator/)
  await expectAccessible(page)
})

const field = (page: Page, name: string) => main(page).getByLabel(name, { exact: true })
/** The program is through with the set, and the page says it. */
const made = (page: Page) => expect(number(page, 'made')).toBeVisible({ timeout: 40_000 })

test('ticked runs of two packages, what stays out and why, fewer of them, one that has a test already, and what the tests cover', async ({ context, bench }) => {
  test.slow()
  const area = 'bagatelle'
  await bench.tell('service', { area })
  const { runs: letters } = await bench.tell('judged', { area, runs: Array.from({ length: 5 }, (_, at) => ({ agent: 'help-desk', number: `letter-${at + 1}`, question: letter(at, at) })) })
  const refunds: string[] = []
  for (const customer of ['Clara Weißenfels', 'Björn Abendschein', 'Clara Weißenfels']) refunds.push((await bench.tell('refundCase', { area, input: { customer } })).id)
  await bench.tell('caseTest', { area, run: letters[4] })
  // the runs that were judged ended yesterday at noon, which is longer ago than 24 hours in the afternoon
  const { page, api } = await open(bench, context, area, 'runs?last=30d')
  const row = (run: string) => main(page).locator(`[data-row="${run}"]`)
  await expect(main(page).getByRole('link', { name: 'Make tests of these', exact: true })).toHaveAttribute('href', new RegExp(`/areas/${area}/quality/make-tests\\?last=30d$`))
  for (const run of [...letters, refunds[0]!]) await row(run).getByRole('checkbox').press('Space')
  await main(page).getByRole('link', { name: 'Make tests of 6' }).press('Enter')
  await expect(title(page, 'Make tests of many runs')).toBeFocused()
  await expect(main(page).locator('[data-which]')).toHaveText('Out of 6 runs that you have chosen.')
  const form = main(page).locator('[data-choose-tests]')
  await expect(form).toContainText('4 runs can become tests, of 6 that were found.')
  await expect(form.locator('[data-left-out]').getByRole('listitem')).toHaveText(['1 has a test already.', '1 is of another package.'])
  await expect(field(page, 'Of which package').getByRole('option')).toHaveCount(2)
  await expectAccessible(page)
  // what only a round of judging knows is no choice here, and what nobody has marked is one that nobody can take
  await expect(field(page, 'How they are drawn').getByRole('option', { name: /reasons/ })).toHaveCount(0)
  await expect(field(page, 'How they are drawn').getByRole('option', { name: /corrected/i })).toBeDisabled()
  for (const wrong of ['0', '501', 'x', '']) {
    await field(page, 'So many runs at most').fill(wrong)
    await expect(form).toContainText('Write a number from 1 to 500.')
  }
  await form.getByRole('button').press('Enter')
  await expect(title(page, 'Make tests of many runs')).toBeVisible()
  await field(page, 'So many runs at most').fill('3')
  await expect(form.getByRole('button', { name: 'Make tests of 3 runs' })).toBeEnabled()
  await field(page, 'Of which package').selectOption('refund')
  await expect(form).toContainText('1 run can become a test, of 6 that were found.')
  await hears(page, '1 run can become a test.')
  await field(page, 'Of which package').selectOption('service')
  await expect(form).toContainText('4 runs can become tests')
  await field(page, 'So many runs at most').fill('3')
  await field(page, 'Name of the test set').fill('Letters of clara.weissenfels@firma-weissenfels.example')
  await form.getByRole('button', { name: 'Make tests of 3 runs' }).press('Enter')
  await expect(title(page, /^Letters of clara/)).toBeFocused()
  await made(page)
  // with the address of a real person in its name nothing goes to Studio
  for (const test of ['Test 1', 'Test 2', 'Test 3']) await main(page).getByRole('link', { name: test, exact: true }).press('Enter')
  await expect(main(page)).toContainText('You have looked at 3 of 3.')
  await button(page, 'Send for a second look').press('Enter')
  await dialog(page).getByRole('button', { name: 'Send for a second look' }).press('Enter')
  await expect(dialog(page).getByRole('alert')).toContainText('clara.weissenfels@firma-weissenfels.example')
  await page.keyboard.press('Escape')
  await button(page, 'Rename').press('Enter')
  await field(page, 'Name of the test set').fill('Three letters')
  await button(page, 'Save the name').press('Enter')
  await expect(title(page, 'Three letters')).toBeVisible()
  await expect(button(page, 'Rename')).toBeFocused()
  await button(page, 'Send for a second look').press('Enter')
  await dialog(page).getByRole('button', { name: 'Send for a second look' }).press('Enter')
  await expect(main(page)).toContainText('Somebody else has to agree.')
  await expect(number(page, 'made')).toHaveText(/^3\s*are tests$/)
  await main(page).getByText('2 runs stay out').click()
  await expect(main(page).locator('[data-left-out]').getByRole('listitem')).toHaveText(['1 has a test already.', '1 is of another package.'])
  await expect(runs(page).getByRole('row')).toHaveCount(1 + 3)
  // Back has the list of the runs again, with its filter
  for (let back = 0; back < 5; back++) await page.goBack()
  await expect(title(page, 'Runs')).toBeVisible()
  await expect(page).toHaveURL(/last=30d/)

  // the same filter once more has only what no test was made of, and the package with more of them is there first
  await main(page).getByRole('link', { name: 'Make tests of these', exact: true }).press('Enter')
  await expect(main(page).locator('[data-which]')).toHaveText('Out of the runs of this filter: Last 30 days.')
  await expect(field(page, 'Of which package')).toHaveValue('refund')
  await form.getByRole('button', { name: 'Make tests of 3 runs' }).press('Enter')
  await expect(title(page, /^Runs of /)).toBeFocused()
  await made(page)
  // the same refund with another name is a double
  await expect(number(page, 'made')).toHaveText(/^1\s*is a test$/)
  await expect(number(page, 'double')).toHaveText(/^2\s*are doubles, left out$/)
  const covers = main(page).locator('[data-covers]')
  await expect(covers).toContainText(/What they cover: \d+ of \d+ rules?, \d+ of \d+ tools?, \d+ of \d+ results?\./)
  await expect(covers).toContainText('No case “booked” or “refused”.')
  // each number leads to its runs
  await number(page, 'double').getByRole('link').press('Enter')
  await expect(main(page).getByRole('combobox', { name: 'What became of it' })).toHaveValue('double')
  await expect(runs(page).getByRole('row').nth(1)).toContainText('The same as')
  await main(page).getByRole('combobox', { name: 'What became of it' }).selectOption('')
  await main(page).getByRole('combobox', { name: 'What a person said' }).selectOption('wrong')
  await button(page, 'Find').press('Enter')
  await expect(runs(page)).toContainText('There is no such run here.')
  await expectAccessible(page)

  // nothing is left of these runs
  await page.goto(`${bench.address}/areas/${area}/quality/make-tests?runs=${letters[4]}`)
  await expect(main(page)).toContainText('Of none of these runs a test can be made')
  await expect(main(page)).toContainText('1 has a test already.')
  await expect(button(page, /^Make /)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${area}/quality/make-tests?round=${crypto.randomUUID()}`)
  await expect(main(page)).toContainText('This round of judging is there no more.')
  await expect(main(page).locator('[data-choose-tests]')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${area}/quality/make-tests?agent=nobody-knows-it&last=7d`)
  await expect(main(page)).toContainText('There is no such run')
  // the personal data of a case is deleted after its test was made: the page has no word of it any more, and the others stay
  const { sets } = (await api('GET', 'case-sets?search=Three')).body
  expect(sets).toHaveLength(1)
})

test('a set with long and strange names on a phone, dark and in German, more than one page of runs, a name that two people change, and a set that is deleted', async ({ browser, bench }) => {
  test.slow()
  const [area, name] = ['canzona', 'Größe L '.repeat(3) + 'Donaudampfschifffahrt'.repeat(6) + ' شكرا <b>x</b> 🧾']
  await bench.tell('service', { area, name: 'long-names', title: name, agents: { 'long-one': name } })
  const { runs: ids } = await bench.tell('judged', { area, runs: Array.from({ length: 56 }, (_, at) => ({ agent: 'long-one', number: `${at === 0 ? 'Rechnung '.repeat(20) : ''}${at + 1}`, question: at === 1 ? `${'Unverständlich'.repeat(12)} <i>x</i> شكرا` : letter(at, at, `came ${at} days too late`) })) })
  const { page, api } = await open(bench, await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, colorScheme: 'dark' }), area, `quality/make-tests?runs=${ids.join()}`)
  await expect(title(page, 'Aus vielen Läufen Tests machen')).toBeVisible()
  await expect(main(page).locator('[data-choose-tests]')).toContainText('56 Läufe können Tests werden')
  const inAllSizes = async (): Promise<void> => {
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 })
      await fits(page)
    }
  }
  await inAllSizes()
  await main(page).getByLabel('Name der Testreihe').fill(name)
  await main(page).getByRole('button', { name: 'Aus 56 Läufen Tests machen' }).click()
  await made(page)
  await expect(number(page, 'made')).toHaveText(/^56/)
  await inAllSizes()
  await main(page).getByRole('link', { name: '10 davon ansehen' }).click()
  await expect(one(page).getByRole('heading', { level: 2 })).toHaveText(/^Test 1 von 10/)
  await inAllSizes()
  const id = new URL(page.url()).pathname.split('/').at(-1)!

  // fifty runs a page
  const rows = runs(page).getByRole('row')
  await expect(rows).toHaveCount(1 + 50)
  const first = await rows.nth(1).innerText()
  await runs(page).getByRole('button', { name: /nächsten/ }).click()
  await expect(rows).toHaveCount(1 + 6)
  expect(await rows.nth(1).innerText()).not.toBe(first)
  // the test above stays open
  await expect(one(page)).toBeVisible()
  await runs(page).getByRole('button', { name: /ersten/ }).click()
  await expect(rows).toHaveCount(1 + 50)

  // somebody else gives it another name in the meantime
  await main(page).getByRole('button', { name: 'Umbenennen' }).click()
  await main(page).getByLabel('Name der Testreihe').fill('Mein Name')
  expect((await api('PATCH', `case-sets/${id}`, { name: 'Von woanders', was: name })).status).toBe(200)
  await main(page).getByRole('button', { name: 'Den Namen speichern' }).click()
  await expect(main(page).getByRole('alert')).toContainText('„Von woanders“')
  await expect(main(page).getByLabel('Name der Testreihe')).toHaveValue('Mein Name')
  await main(page).getByRole('button', { name: 'Den Namen speichern' }).click()
  await expect(title(page, 'Mein Name')).toBeVisible()

  // what somebody has taken out elsewhere is not there any more, and the page says so
  const { look, set } = (await api('GET', `case-sets/${id}`)).body
  await page.goto(`${bench.address}/areas/${area}/quality/test-sets/${id}?test=${look.tests[3]}`)
  await expect(one(page).getByRole('heading', { level: 2 })).toHaveText(/^Test 4 von 10/)
  expect((await api('POST', `case-sets/${id}/leave-out`, { revision: set.revision, tests: [look.tests[3]] })).status).toBe(200)
  await expect(one(page)).toContainText('Dieser Test ist nicht mehr in der Reihe.', { timeout: 30_000 })
  await expect(number(page, 'made')).toHaveText(/^55/)

  await main(page).getByRole('button', { name: 'Löschen' }).click()
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Löschen' }).click()
  await expect(title(page, 'Tests aus vielen Läufen')).toBeVisible()
  await hears(page, '„Mein Name“ ist gelöscht.')
  await page.goto(`${bench.address}/areas/${area}/quality/test-sets/${id}`)
  await expect(main(page)).toContainText('Diese Testreihe gibt es nicht mehr.')
  await expectAccessible(page)
  await page.context().close()
})

test('who may do what: a builder and an auditor, an employee, and the area whose file allows no tests out of cases', async ({ browser, context, bench }) => {
  test.slow()
  const area = 'canzona'
  await bench.tell('service', { area })
  const { runs: ids } = await bench.tell('judged', { area, runs: [0, 1, 2].map((at) => ({ agent: 'help-desk', number: `answer-${at}`, question: letter(at, at) })) })
  const { page, api } = await open(bench, context, area, 'overview')
  const id = crypto.randomUUID()
  expect((await api('POST', 'case-sets', { id, name: 'For others', runs: ids })).status).toBe(201)
  await page.goto(`${bench.address}/areas/${area}/quality/test-sets/${id}`)
  await made(page)

  const others = async (name: string, roles: string[], path = `quality/test-sets/${id}`) => open(bench, await browser.newContext(), area, path, { name, roles })
  const auditor = await others('Vera Auditor', ['auditor'])
  await expect(number(auditor.page, 'made')).toHaveText(/^3/)
  for (const name of ['Rename', 'Delete', 'Send for a second look', 'Agree', 'Send it back']) await expect(button(auditor.page, name)).toHaveCount(0)
  await main(auditor.page).getByRole('link', { name: 'Test 1', exact: true }).click()
  await expect(one(auditor.page).getByRole('region', { name: 'What goes into the test' })).toContainText(/I am \S+ \S+/)
  await expect(one(auditor.page).getByRole('textbox')).toHaveCount(0)
  await expect(one(auditor.page).getByRole('button', { name: 'Take it out' })).toHaveCount(0)
  await expectAccessible(auditor.page)
  await auditor.page.goto(`${bench.address}/areas/${area}/quality/make-tests?last=7d`)
  await expect(main(auditor.page)).toContainText('only an operator of this area makes them')
  await expect(main(auditor.page).locator('[data-choose-tests]')).toHaveCount(0)
  await auditor.page.goto(`${bench.address}/areas/${area}/runs?last=7d`)
  await expect(title(auditor.page, 'Runs')).toBeVisible()
  await settled(auditor.page)
  await expect(auditor.page.getByRole('link', { name: /^Make tests/ })).toHaveCount(0)
  expect((await auditor.api('POST', 'case-sets', { id: crypto.randomUUID(), name: 'x', runs: ids })).status).toBe(403)
  expect((await auditor.api('DELETE', `case-sets/${id}?revision=1`)).status).toBe(403)

  for (const [name, roles] of [['Bea Builder', ['builder']], ['Emil Employee', ['employee']]] as const) {
    const one = await others(name, [...roles])
    await expect(title(one.page, /./)).toBeVisible()
    await expect(main(one.page)).not.toContainText('For others')
    expect((await one.api('GET', `case-sets/${id}`)).status).toBe(403)
    await one.page.context().close()
  }
  await auditor.page.context().close()
  // nor does an operator of another area
  const far = await open(bench, await browser.newContext(), 'bagatelle', `quality/test-sets/${id}`)
  await expect(main(far.page)).toContainText('This test set is there no more.')
  await far.page.context().close()

  // where the file of the area allows no tests out of cases, the runs lead nowhere, and the page says why
  await bench.tell('service', { area: 'passacaglia' })
  const { runs: closed } = await bench.tell('judged', { area: 'passacaglia', runs: [{ agent: 'help-desk', number: 'answer-1', question: letter(1, 1) }] })
  const off = await open(bench, await browser.newContext(), 'passacaglia', `quality/make-tests?runs=${closed[0]}`)
  await expect(main(off.page)).toContainText('This area gives out no tests of its cases.')
  await expect(button(off.page, /^Make /)).toHaveCount(0)
  expect((await off.api('POST', 'case-sets', { id: crypto.randomUUID(), name: 'x', runs: closed })).status).toBe(409)
  await off.page.goto(`${bench.address}/areas/passacaglia/quality/test-sets`)
  await expect(main(off.page)).toContainText('This area gives out no tests of its cases.')
  await expectAccessible(off.page)
  await off.page.context().close()
})

test('more sets than a page has: found by a name and by how far they are, page by page, and a list that comes late or broken', async ({ context, bench }) => {
  test.slow()
  const area = 'bagatelle'
  await bench.tell('service', { area })
  const { runs: ids } = await bench.tell('judged', { area, runs: Array.from({ length: 53 }, (_, at) => ({ agent: 'help-desk', number: `many-${at + 1}`, question: letter(at, at, `is number ${at}`) })) })
  const { page, api } = await open(bench, context, area, 'overview')
  for (const [at, run] of ids.entries()) expect((await api('POST', 'case-sets', { id: crypto.randomUUID(), name: `Many ${String(at + 1).padStart(2, '0')}`, runs: [run] })).status).toBe(201)
  let isBroken = true
  await page.route(/\/case-sets(\?|$)/, (route) => (isBroken ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-51' } } }) : route.fallback()))
  await page.goto(`${bench.address}/areas/${area}/quality/test-sets?search=many`)
  await expect(main(page).getByRole('alert')).toContainText('r-51')
  isBroken = false
  await main(page).getByRole('button', { name: 'Try again' }).first().click()
  const names = () => main(page).locator('[data-set]').getByRole('link').allInnerTexts()
  await expect(main(page).locator('[data-set]')).toHaveCount(50)
  expect((await names())[0]).toBe('Many 53')
  await main(page).getByRole('button', { name: 'Older', exact: true }).click()
  await expect(main(page).locator('[data-set]')).toHaveCount(3)
  expect(await names()).toEqual(['Many 03', 'Many 02', 'Many 01'])
  await page.goBack()
  await expect(main(page).locator('[data-set]')).toHaveCount(50)
  await main(page).getByLabel('Name of a test set').fill('MANY 07')
  await button(page, 'Find').press('Enter')
  await expect(main(page).locator('[data-set]')).toHaveCount(1)
  await main(page).getByLabel('How far it is').selectOption('sent')
  await button(page, 'Find').press('Enter')
  await expect(main(page)).toContainText('There is no such test set.')
  await hears(page, 'There is no such test set.')
})
