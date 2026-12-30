/** "Try it" and "What came back" on the page of a system (#2142): one action, tried with a made-up GitHub before a package has it. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const back = (page: Page) => main(page).getByRole('region', { name: 'What came back' })
/** The tries, the newest first. */
const tries = (page: Page): Locator => back(page).locator('tbody[data-try-of]')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')

/** `person`: another one for each test, so that nobody has an account from the test before. */
async function open(page: Page, bench: Bench, context: BrowserContext, action: string, { connection = 'code', area = 'workbench', roles = ['builder'], person = 'Bea Builder' } = {}): Promise<void> {
  await bench.signInAs(context, person, { [area]: roles })
  await page.goto(`${bench.address}/areas/${area}/connections/ready/github?connection=${connection}&action=${action}`)
}
async function pressOnly(page: Page): Promise<void> {
  await expect(form(page)).toBeVisible()
  await settled(page)
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
}
/** Presses the button and waits until it is over, or waits for somebody. Gives the line of this try. */
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await pressOnly(page)
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works')
  return tries(page).first()
}
const field = (page: Page, name: string | RegExp) => form(page).getByLabel(name)
/** A name that no other test has. */
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await fits(page)
    await expectAccessible(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
  await expectAccessible(page)
  await page.setViewportSize(before)
}

test('a commit with the made-up account: it is made in a branch for agents, and refused for the main branch and for a workflow before GitHub is asked', async ({ page, context, bench }) => {
  const branch = unique('agent/lamp-price')
  await open(page, bench, context, 'make-branch')
  await expect(form(page)).toContainText('Made-up account')
  await expect(form(page)).toContainText('Nothing is changed before you press.')
  await expect(back(page)).toContainText('Nothing was tried yet.')
  // the values of the example stand there already
  await expect(field(page, /^Repository/)).toHaveValue('acme/shop')
  await field(page, /^Branch of the agent/).fill(branch)
  await expect(await press(page)).toHaveAttribute('data-state', 'done')

  // the other action stands at the top of the same column, and what came back stays
  await main(page).getByRole('link', { name: 'Make a commit with several files' }).click()
  await expect(page.getByRole('heading', { name: 'Try it: Make a commit with several files' })).toBeFocused()
  await expect(tries(page)).toHaveCount(1)
  await field(page, /^Branch/).fill(branch)
  const made = await press(page)
  await expect(made).toHaveAttribute('data-state', 'done')
  await expect(made).toContainText(/Commit[^:]*: [0-9a-f]{7}/)
  await expect(made).toContainText(`: ${branch}`)

  await field(page, /^Branch/).fill('main')
  const refused = await press(page)
  await expect(refused).toContainText('Not done')
  // what is different to the try before
  await expect(refused.getByRole('rowheader')).toHaveText(/^Make a commit with several filesBranch[^:]*: main$/)
  await expect(refused).toContainText('so GitHub was not asked')

  await field(page, /^Branch/).fill(branch)
  await field(page, /^Path/).fill('.github/workflows/ci.yml')
  const closed = await press(page)
  await expect(closed).toContainText('Not done')
  await expect(closed).toContainText('.github/workflows/ci.yml')
  await expect(closed).toContainText('So GitHub was not asked.')
  await expect(tries(page)).toHaveCount(4)
  await looksRight(page)

  await german(page)
  await expect(main(page).getByRole('region', { name: 'Ausprobieren: Einen Commit mit mehreren Dateien machen' })).toContainText('Bevor Sie drücken, ändert sich nichts.')
  await expect(main(page).getByRole('region', { name: 'Was zurückkam' })).toContainText('Nicht erledigt')
  await looksRight(page)
})

test('a read shows what the system says: of a list how many there are, and the whole answer with the names of its fields', async ({ page, context, bench }) => {
  await open(page, bench, context, 'list-branches')
  await expect(form(page)).toContainText('It only reads. Nothing is changed in GitHub.')
  const seen = await press(page)
  await expect(seen).toContainText(/\d+ (entry|entries)/)
  const answer = seen.getByRole('figure', { name: 'What GitHub says' })
  await expect(answer).toContainText('main')
  await seen.getByRole('button', { name: 'Show the answer' }).click()
  await expect(answer).toBeHidden()
  // the newest one stands open, and the ones before it are lines
  await press(page)
  await expect(tries(page).nth(0).getByRole('figure')).toBeVisible()
  await expect(tries(page).nth(1).getByRole('figure')).toBeHidden()
})

test('what asks a person first asks here: a no sends nothing, a yes does, and the record says who pressed', async ({ page, context, bench }) => {
  await open(page, bench, context, 'start-workflow', { roles: ['operator'], person: 'Otto Operator' })
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('In real work, a person whom the package names is asked.')
  await expect(waits).toContainText('because it starts a program over there')
  await looksRight(page)
  await waits.getByRole('button', { name: 'No', exact: true }).click()
  await expect(waits).toHaveAttribute('data-state', 'failed')
  await expect(waits.getByRole('button', { name: 'Yes, do it' })).toBeHidden()

  const again = await press(page)
  await settled(page)
  await again.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(again).toHaveAttribute('data-state', 'done')
  await again.getByRole('link', { name: 'The record of this try' }).click()
  await expect(main(page)).toContainText('Start a workflow')
  await expect(main(page)).toContainText('Otto Operator')
})

test('before something is published, the finished text stands beside the question', async ({ page, context, bench }) => {
  await open(page, bench, context, 'make-release')
  const tag = unique('v9')
  await field(page, /^Tag/).fill(tag)
  const draft = await press(page)
  await expect(draft).toHaveAttribute('data-state', 'done')
  const number = await draft.getByRole('figure').getByText(/^\d{6,}$/).first().innerText()
  await main(page).getByRole('link', { name: 'Publish a release' }).click()
  await field(page, /^Repository/).fill('acme/tools')
  await field(page, /^(Number|The release|Release)/).fill(number)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('because everybody can see it')
  await expect(waits).toContainText(`Tag ${tag}`)
  await looksRight(page)
})

test('what is wrong stands at its field, also at one that stood aside, and nothing is sent', async ({ page, context, bench }) => {
  await open(page, bench, context, 'make-commit')
  await field(page, /^Repository/).fill('')
  await pressOnly(page)
  await expect(field(page, /^Repository/)).toBeFocused()
  await expect(form(page)).toContainText('This has to be filled in.')
  await expect(form(page).getByRole('alert')).toContainText('Nothing was tried. What is wrong stands at the fields.')
  await expect(tries(page)).toHaveCount(0)
  await looksRight(page)
  // the fields that nobody needs come with one press, and go again
  const more = form(page).getByRole('button', { name: /more fields? that (is|are) not needed$/ })
  const before = await form(page).getByRole('textbox').count()
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  expect(await form(page).getByRole('textbox').count()).toBeGreaterThan(before)
})

test('a field for a file takes the name of a made-up one', async ({ page, context, bench }) => {
  await open(page, bench, context, 'write-file')
  const branch = unique('agent/file')
  await main(page).getByRole('link', { name: 'Make a branch', exact: true }).click()
  await field(page, /^Branch of the agent/).fill(branch)
  await press(page)
  await main(page).getByRole('link', { name: 'Write a file', exact: true }).click()
  await field(page, /^Branch/).fill(branch)
  await field(page, /^(The text|Text|The whole text)/).fill('')
  await form(page).getByRole('button', { name: /not needed$/ }).click()
  await expect(form(page)).toContainText('In a field for a file, write a name, such as plan.txt.')
  await field(page, /^The file itself/).fill('plan.txt')
  await expect(await press(page)).toHaveAttribute('data-state', 'done')
})

test('where each person has an account of their own, it is done with that of whoever tries it', async ({ page, context, bench }) => {
  await open(page, bench, context, 'read-issue', { connection: 'code-of-each', person: 'Eddie Editor' })
  await expect(form(page)).toContainText('Made-up account')
  await pressOnly(page)
  await expect(form(page).getByRole('alert')).toContainText('With “code-of-each” each person works with an account of their own. Connect yours first.')
  await expect(form(page).getByRole('link', { name: 'Connect your account: code-of-each' })).toBeVisible()
  await expect(tries(page)).toHaveCount(0)
  await looksRight(page)
})

test('nothing can be tried with a connection or in an area for real work, and the page says where it can', async ({ page, context, bench }) => {
  await open(page, bench, context, 'read-issue', { connection: 'live' })
  await expect(form(page)).toHaveCount(0)
  const why = main(page).getByRole('region', { name: 'Try it' })
  await expect(why).toContainText('“live” is for real work.')
  await looksRight(page)
  await why.getByRole('link', { name: 'Try it with “code”' }).click()
  await expect(form(page)).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Try it: / })).toContainText('Read an issue')

  await bench.signInAs(context, 'Olga Operator', { bakery: ['operator'], workbench: ['auditor'] })
  await page.goto(`${bench.address}/areas/bakery/connections/ready/todoist`)
  await expect(main(page).getByRole('region', { name: 'Try it' })).toContainText('This area is for real work.')
  // an auditor looks at everything and does nothing
  await page.goto(`${bench.address}/areas/workbench/connections/ready/github?connection=code`)
  await expect(main(page).getByRole('table', { name: 'Actions' })).toBeVisible()
  await expect(main(page).getByRole('region', { name: /^Try it/ })).toHaveCount(0)
})
