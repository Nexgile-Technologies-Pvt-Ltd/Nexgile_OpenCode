/**
 * Judges that are programs of one's own (EVA-5, docs/agents/judges.md#a-program-of-your-own) on the local stack. The Runtime and its box are made up and speak the real messages. That a real box
 * runs such a program, and what it does with one that never ends: infra/tests/agent-box.test.ts.
 *
 * - The whole way: begin with sums, another tolerance, try it on ten answers, a mistake in line 7 and the way to it, into the library, approved by somebody else, in another project.
 * - What stands on the page: the six beginnings, both languages, own values, an own text that is not lost, what is typed stays in the tab, two people at once.
 * - Each role; no box, no Runtime, no tests; the switch. The keyboard, axe in both themes, 390 and 320 px, long names, a slow and a broken service.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { BILLS, billsProject, BoxRuntime, programPage, row, tryIt, writeLine } from './support/judge-programs.ts'
import { isShown, judgesPath, line, part, said } from './support/judges.ts'
import { filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['qua', 'sbx'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['qua', 'sbx'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const NEW = { judge: 'code' }
const save = async (page: Page, words = 'is saved in this project.') => {
  await page.locator('[data-save-judge]').click()
  await expect(said(page)).toContainText(words)
  await expect(programPage(page)).toHaveAttribute('data-program-state', 'saved')
}
const inLibrary = (page: Page) => page.locator('[data-library-state]')
const tolerance = (page: Page) => page.getByLabel('tolerance', { exact: true })
const beginning = (page: Page, name: string) => programPage(page).getByRole('radio', { name, exact: true }).or(programPage(page).getByRole('button', { name, exact: true })).first()
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('begin with sums, change the tolerance, try it on ten answers, repair a mistake in line 7, put it into the library, and use it in another project', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, 'admin@acme.test', 'admin')
  const [bills, letters] = [await billsProject(page.request, org), await billsProject(page.request, org, 'Read the letters')]
  const runtime = await BoxRuntime.withBox(page.request, org, 'Berlin')
  await runtime.testsOf(page.request, org, bills)

  await page.goto(judgesPath(org, bills))
  await isShown(page)
  await page.locator('[data-open-judge="code"]').click()
  await expect(programPage(page)).toHaveAttribute('data-program-state', 'saved')
  await expect(page.getByRole('heading', { name: 'Sums are right' })).toBeVisible()
  // the names of the fields are those of the agent
  await expect(programPage(page).locator('.cm-content')).toContainText('seen["output"]["lines"]')

  await test.step('it is tried on what the agents wrote, before anybody has saved it', async () => {
    await expect(page.getByRole('heading', { name: 'Try it on the last 10 tests' })).toBeVisible()
    await tryIt(page, runtime)
    await expect(page.locator('[data-tried]')).toHaveCount(10)
    await expect(row(page, 'Bill 1')).toContainText('2 lines make 105.50')
    await expect(row(page, 'Bill 3')).toHaveAttribute('data-mark', '0')
    await expect(row(page, 'Bill 3')).toContainText('total: 117.50 is not 107.50')
    await expect(row(page, 'Bill 7')).toHaveAttribute('data-mark', '0')
    await expect(row(page, 'Bill 9').locator('[data-no-mark]')).toHaveText('mistake')
    await expect(row(page, 'Bill 9')).toContainText('line 6: “total” is not there')
    await expect(page.locator('[data-each-ms]')).toHaveText('160 ms each, in the sealed box, without a network.')
    await row(page, 'Bill 9').locator('[data-judge-saw] summary').click()
    await expect(row(page, 'Bill 9')).toContainText('Büroklammern')
    await expect(row(page, 'Bill 9').locator('[data-judge-printed]')).toContainText('looking at the bill')
    // each stands where it stood in the list of the tests
    expect(await page.locator('[data-tried] th').allInnerTexts()).toEqual(Array.from({ length: 10 }, (_, index) => `Bill ${index + 1}`))
  })
  await test.step('with another tolerance, three cents are no mistake any more', async () => {
    await tolerance(page).fill('0.05')
    await expect(page.locator('[data-judge-changed]')).toHaveText('The program has changed since this try.')
    await tryIt(page, runtime)
    await expect(row(page, 'Bill 7')).toHaveAttribute('data-mark', '1')
    await expect(row(page, 'Bill 3')).toHaveAttribute('data-mark', '0')
  })
  await test.step('a mistake in line 7 stands at line 7, and one press leads there', async () => {
    await writeLine(page, 7, '    summed = sum(Decimal(str(line["price"])) for line in lines)')
    await tryIt(page, runtime)
    await expect(row(page, 'Bill 1').locator('[data-no-mark]')).toHaveText('mistake')
    await expect(row(page, 'Bill 1')).toContainText('line 7: “price” is not there')
    await inBothThemes(page)
    await row(page, 'Bill 1').locator('[data-to-line="7"]').click()
    await expect(programPage(page).locator('.cm-content')).toBeFocused()
    await expect(programPage(page)).toContainText('Line 7, column 1')
    await writeLine(page, 7, '    summed = sum(Decimal(str(line["amount"])) for line in lines)')
    await tryIt(page, runtime)
    await expect(row(page, 'Bill 1')).toHaveAttribute('data-mark', '1')
  })
  await test.step('saved, it judges every test of the project, and its two files stand in the package', async () => {
    await expect(inLibrary(page)).toHaveText('Nobody has saved it yet.')
    await save(page, '“Sums are right” is saved in this project.')
    const { files } = await filesOf(page.request, org, bills)
    const textOf = (path: string) => files.find((file) => file.path === path)?.content ?? ''
    for (const words of ['for: every_test', 'tolerance: "0.05"', 'script: sums-are-right']) expect(textOf('judges/sums-are-right.yaml')).toContain(words)
    expect(textOf('scripts/sums-are-right.py')).toContain('    summed = sum(Decimal(str(line["amount"])) for line in lines)\n')
    await expect(page.locator('[data-program-tests]')).toContainText('It judges every test')
  })
  await test.step('somebody proposes it and cannot approve it alone', async () => {
    await expect(inLibrary(page)).toHaveText('Only this project has it.')
    await programPage(page).getByRole('textbox', { name: 'What is new' }).fill('For the bills of our suppliers.')
    await page.locator('[data-propose-judge]').click()
    await expect(said(page)).toHaveText('“Sums are right” is proposed as version 1. Somebody else approves it.')
    await expect(inLibrary(page)).toContainText('Version 1 waits for somebody who reads its program.')
    await page.locator('[data-open-in-library]').click()
    await expect(page.locator('[data-judge-waits]')).toContainText('You wrote something in this version, so somebody else decides about it.')
    await expect(page.locator('[data-approve-judge]')).toHaveCount(0)
  })
  const { pathname, search } = new URL(page.url())
  const admin = await (await browser.newContext()).newPage()
  await test.step('somebody else sees the code and approves it', async () => {
    await signInAs(admin, 'admin@acme.test', pathname + search, { fresh: true })
    const waits = admin.locator('[data-judge-waits]')
    await expect(waits).toContainText('def judge(seen, tolerance="0.01"):')
    await expect(waits).toContainText('For the bills of our suppliers.')
    await expect(waits).toContainText('tolerance: 0.05')
    await inBothThemes(admin)
    await admin.locator('[data-refuse-judge]').click()
    await expect(waits).toContainText('Say what has to change.')
    await admin.locator('[data-approve-judge]').click()
    await expect(said(admin)).toHaveText('“Sums are right”, version 1, is approved. Every project can take it now.')
    await expect(waits).toHaveCount(0)
  })
  await test.step('another project takes it, with a tolerance of its own', async () => {
    await page.goto(judgesPath(org, letters))
    await isShown(page)
    await page.getByRole('switch', { name: /Sums are right/ }).click()
    await expect(said(page)).toHaveText('"Sums are right" judges the tests of this project now.')
    await page.goto(judgesPath(org, letters, { file: 'sums-are-right' }))
    await tolerance(page).fill('0.10')
    await save(page)
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'open')
    await expect(inLibrary(page).locator('[data-other-values]')).toBeVisible()
  })
  await test.step('the next version shows what is new in it, and the other project keeps its tolerance', async () => {
    await page.goto(judgesPath(org, bills, { file: 'sums-are-right' }))
    await writeLine(page, 7, '    summed = sum((Decimal(str(line["amount"])) for line in lines), Decimal(0))')
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'open')
    await save(page)
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'changed')
    await page.locator('[data-propose-judge]').click()
    await expect(said(page)).toContainText('is proposed as version 2.')
    await admin.reload()
    await expect(admin.locator('[data-program-news]')).toContainText('What is new since version 1')
    await expect(admin.locator('[data-program-news]')).toContainText('lines), Decimal(0))')
    await admin.locator('[data-approve-judge]').click()
    await expect(said(admin)).toContainText('version 2, is approved')
    await page.goto(judgesPath(org, letters))
    await isShown(page)
    await page.getByRole('link', { name: 'Sums are right' }).or(page.getByRole('button', { name: 'Sums are right', exact: true })).first().click()
    await part(page, 'judge').getByRole('button', { name: /Take version 2/ }).click()
    await expect(said(page)).toHaveText('This project has version 2 of "Sums are right" now.')
    const { files } = await filesOf(page.request, org, letters)
    expect(files.find(({ path }) => path === 'judges/sums-are-right.yaml')!.content).toContain('tolerance: "0.10"')
    expect(files.find(({ path }) => path === 'scripts/sums-are-right.py')!.content).toContain('Decimal(0))')
  })
  await admin.context().close()
})
