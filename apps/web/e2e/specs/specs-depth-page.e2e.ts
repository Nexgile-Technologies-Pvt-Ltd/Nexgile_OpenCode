/**
 * MSR-4 (#2235): the page of numbers that `bun run specs:depth report` writes, opened from the file system as somebody opens
 * the file of a night: light, dark, on a phone and with the keyboard. It is made of made-up nights and asks no server.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { NUMBER_IDS } from '../../../../scripts/specs-depth/targets.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { REPO_ROOT } from '../support/people.ts'

let dir: string
test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'depth-page-'))
  execFileSync(process.env.NEXGILE_E2E_BUN ?? 'bun', ['--no-env-file', 'apps/web/e2e/specs/support/depth-page.ts', dir], { cwd: REPO_ROOT })
})
test.afterAll(() => rmSync(dir, { recursive: true, force: true }))

const LAST = '20270130-021400-0000'

/** Opens one of the pages. A request to anybody, or an error in the page, fails the test. */
async function openPage(page: Page, file: string, hash = ''): Promise<void> {
  page.on('request', (r) => expect(r.url(), 'the page asks nobody').toMatch(/^(file|data|blob):/))
  page.on('pageerror', (error) => expect(error.message, 'an error in the page').toBe(''))
  await page.goto(`${pathToFileURL(join(dir, file)).href}${hash}`)
}
const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('button', { name, exact: true }) })
const sheet = (page: Page) => page.getByRole('dialog')

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the last night in ${colorScheme}: what got worse is on top, with the commits, and each number leads to its sentences`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await openPage(page, 'thirty.html')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('How deep, how right and how dear: last night')
    await expect(page.getByText('a release waits for a person: one thing to look at')).toBeVisible()

    const worse = page.getByRole('heading', { name: 'Worse than before: one number' }).locator('..')
    await expect(worse.getByRole('listitem').first()).toHaveText(/^Planted mistakes found 29 of 40, it was 37 of 40\. It met its target before\./)
    // the commit that touched the agent stands first, and its title is text
    await expect(worse.getByLabel('Commits').getByRole('listitem').first()).toHaveText(/^dc802b5agentShorter instructions <b>for<\/b> the agent$/)
    expect((await worse.boundingBox())!.y).toBeLessThan((await page.getByRole('region', { name: 'The numbers' }).boundingBox())!.y)
    await expect(page.getByText('One run is left out, because the file cannot be read: 20270127-021400-0000.json.gz')).toBeVisible()

    await expect(row(page, 'Planted mistakes found')).toContainText('29 of 40')
    await expect(row(page, 'Planted mistakes found')).toContainText('not met')
    await expect(row(page, 'Planted mistakes found').getByRole('img')).toHaveAttribute('aria-label', /27 Jan: no run; 28 Jan: 37 of 40; 29 Jan: 37 of 40; 30 Jan: 29 of 40$/)
    await expectNoSeriousViolations(page)

    // one press
    await row(page, 'Planted mistakes found').click()
    await expect(sheet(page).getByRole('heading', { name: 'Planted mistakes found' })).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Not found (11)' })).toHaveAttribute('aria-pressed', 'true')
    await expect(sheet(page).getByText('The reminder of shop ignores holidays, mistake 120')).toBeVisible()
    // where it was planted, and which page of the run should have noticed it
    const missed = sheet(page).locator('.sentence').filter({ hasText: 'The reminder of shop ignores holidays, mistake 120' })
    await expect(missed).toContainText('The answer sheet expects it on "Reminders and deputies". Nearest to it in this run: "Approval reminders", "Refunds".')
    await expect(missed.getByText('The reminder comes <b>after three</b> days')).toBeVisible()
    await expect(missed.getByText('handbook.md, line 9')).toBeVisible()
    // what nobody judged is neither found nor missed
    await expect(page.getByRole('heading', { name: 'Not found in the last run, 11' })).toBeAttached()
    await sheet(page).getByRole('button', { name: 'Not judged (1)' }).click()
    await expect(sheet(page).locator('.sentence')).toHaveText([/^150 Who may read an invoice/])
    // a second one
    await sheet(page).getByRole('button', { name: 'Found (29)' }).click()
    await expect(sheet(page).getByText('Pay by invoice within 14 days <b>0</b>').first()).toBeVisible()
    await expectNoSeriousViolations(page)
  })
}

test('every number of the last night, and every one of thirty runs, opens', async ({ page }) => {
  await openPage(page, 'thirty.html')
  const names = await page.locator('button[data-number]').allTextContents()
  expect(names).toHaveLength(NUMBER_IDS.length)
  expect(names.length).toBeGreaterThan(17)
  for (const name of names) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(sheet(page).getByRole('heading', { name, exact: true })).toBeVisible()
    await expect(sheet(page).locator('.sentence').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toBeHidden()
  }

  const runs = page.locator('button.night')
  await expect(runs).toHaveCount(30)
  await expect(page.getByText('27 Jan: no run')).toBeVisible()
  // two runs of one night stand beside each other, the later one first
  await expect(runs.nth(24)).toContainText('5 Jan, 20:00')
  await expect(runs.nth(25)).toContainText('5 Jan, 02:14')
  for (let i = 0; i < 30; i++) {
    const night = runs.nth(i)
    const when = (await night.locator('b').textContent())!
    await night.click()
    await expect(page.locator('button.night[aria-current=true] b')).toHaveText(when)
    await row(page, 'Criteria for each requirement').click()
    await expect(sheet(page).locator('.sentence').first()).toBeVisible()
    await sheet(page).getByRole('button', { name: 'Close' }).click()
  }
  await page.getByRole('button', { name: 'Show the last run' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('last night')
})

test('an older run says that a number is new, and which target was another one', async ({ page }) => {
  await openPage(page, 'thirty.html', '#20270103-021400-0000')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('How deep, how right and how dear: 3 January 2027')
  await expect(row(page, 'Wrong statements')).toContainText('This run is older than the number')
  await expect(row(page, 'Criteria for each requirement')).toContainText('6 or more')
  await expect(page.getByRole('heading', { name: 'Nothing got worse' })).toBeVisible()
  await page.goto('about:blank')
  await openPage(page, 'thirty.html', `#${LAST}/criteriaPerRequirement`)
  await expect(sheet(page).getByText('The target was 6 or more until the run of 10 January 2027.')).toBeVisible()
})

test('with the keyboard alone, and with Back', async ({ page }) => {
  await openPage(page, 'thirty.html')
  const name = page.getByRole('button', { name: 'Statements that no source supports', exact: true })
  for (let i = 0; i < 40 && !(await name.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(name).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toBeFocused()
  expect(page.url()).toContain(`#${LAST}/unsupported`)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
  await expect(name).toBeFocused()
  // an address leads to the same place, and Back closes what a press opened
  await page.getByRole('button', { name: 'Open mistake 16' }).click()
  await expect(sheet(page).locator('.here')).toContainText('mistake 16')
  await page.goBack()
  await expect(sheet(page)).toBeHidden()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('on a phone everything is there, and nothing is wider than the window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openPage(page, 'thirty.html')
  const isTooWide = () => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(await isTooWide()).toBe(false)
  await expect(row(page, 'Planted mistakes found')).toContainText('29 of 40')
  await expect(row(page, 'Planted mistakes found').getByRole('img')).toBeVisible()
  await expectNoSeriousViolations(page)
  await row(page, 'Planted mistakes found').click()
  const box = (await sheet(page).boundingBox())!
  expect([box.x, box.width]).toEqual([0, 390])
  expect(await sheet(page).evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(false)
})

test('the first run, a run with a part that failed, and no run at all', async ({ page }) => {
  await openPage(page, 'first.html')
  await expect(page.getByText('This is the first run, so there is nothing to compare it with yet.')).toBeVisible()
  await openPage(page, 'failed.html')
  await expect(page.getByRole('alert')).toContainText('"An existing shop from its code" failed at the step "write" (billing_error)')
  await expect(page.getByText('The provider reported a billing problem on the account.')).toBeVisible()
  await expect(row(page, 'Planted mistakes found')).toContainText('no value')
  await openPage(page, 'none.html')
  await expect(page.getByRole('heading', { name: 'No run yet' })).toBeVisible()
})
