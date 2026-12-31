/**
 * WLK-3 (#2285): two of the changes of the year (`specs-journey-change-meeting.e2e.ts`) once with a phone and once with the keys alone: a
 * meeting raises a limit, which is changed everywhere, and a merge changes the code, about which a person decides.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { sideways } from '../support/sideways.ts'
import { found } from './support/differences.ts'
import { act, places, ticked, valuePanel } from './support/invoice-pages.ts'
import { ARCHIVE, archiveCode, invoiceYear, nothingOld, statementOf, YEAR_MEETING, type InvoiceYear } from './support/invoice-year.ts'
import { open, pending, shot, soon, takeOver, valueOf } from './support/invoice-year-steps.ts'
import { showTab } from './support/side-panel.ts'
import { expect, openShown, test } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const EDDIE = 'editor@acme.test'
/** The merge, and the question about it. */
async function merge(year: InvoiceYear, page: Page): Promise<void> {
  await year.push({ [ARCHIVE]: archiveCode(7) }, 'Smaller archive')
  const passages = [{ documentId: year.documents.keep, anchor: '1.1', says: 'THE SYSTEM SHALL keep an invoice for 10 years.', value: '10 years' }]
  const code = [{ path: ARCHIVE, text: archiveCode(7), line: 'export const KEEP_YEARS = 7', value: '7 years' }]
  await found(year, [{ question: 'How long is an invoice kept?', passages, code, opinion: { side: 'code', reason: 'The law asks for 7 years.' } }], { number: 31, title: 'Smaller archive', author: 'eddie-editor' })
  await openShown(page, year.team, `/o/${year.team.orgSlug}/specs/${year.key}/differences/1`, page.locator('[data-difference-press]').first())
}

test('a meeting and a merge, with a phone', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const year = await invoiceYear(team, fakeGithub, { [EDDIE]: 'editor' })
  const context = await browser.newContext({ storageState: await team.people[EDDIE]!.page.context().storageState(), viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  /** Nothing stands beside the screen, and what is pressed is large enough for a thumb. */
  const widths = async (name: string, within?: string) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 780 })
      await shot(page, `phone-${name}-${width}`)
      expect.soft(await sideways(page), `${name} at ${width}`).toEqual([])
      expect.soft(await missedByThumb(page, within), `${name} at ${width}`).toEqual([])
    }
  }
  await test.step('the decisions of a meeting are taken over with one press', async () => {
    await takeOver(year, page, YEAR_MEETING, statementOf)
    await widths('meeting')
  })
  await test.step('accepted on the page, and changed in every other place', async () => {
    await open(page, year, 'approve')
    await widths('page')
    await page.getByRole('button', { name: 'Accept all' }).tap()
    await expect.poll(async () => (await pending(year, 'approve')).length, soon).toBe(0)
    await widths('accepted')
    await showTab(page, 'value')
    await valueOf(page, '5,000 euros is now 10,000 euros')
    await expect(valuePanel(page).locator('[data-value-places]')).toHaveAttribute('aria-busy', 'false', { timeout: 40_000 })
    await widths('places', '[data-value-change]')
    await expectNoSeriousViolations(page)
    for (const place of await places(page).filter({ has: page.locator('input') }).all()) if (!/Import|Suppliers/.test(await place.innerText())) await place.locator('label').first().tap()
    await expect(ticked(page)).toHaveCount(7)
    await act(page, 'change').tap()
    await expect.poll(() => year.text('limits'), soon).toContain('EUR 10.000')
    await widths('changed', '[data-value-change]')
    await nothingOld(year, ['5.000', 'five thousand', '4,999.99'])
  })
  await test.step('what a merge changed is decided', async () => {
    await merge(year, page)
    await widths('difference')
    await expectNoSeriousViolations(page)
    await page.locator('[data-difference-press="text_wrong"]').first().tap()
    await expect(page.locator('[data-difference-result]')).toBeVisible(soon)
    await widths('decided')
  })
  await context.close()
})

test('a meeting and a merge, with the keys alone', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const year = await invoiceYear(team, fakeGithub, { [EDDIE]: 'editor' })
  const { page } = team.people[EDDIE]!
  await page.setViewportSize({ width: 1440, height: 900 })
  page.setDefaultTimeout(20_000)
  /** Goes there with Tab, as somebody does who has no mouse; a list of 200 stops is a wall. */
  const reach = async (to: Locator, most = 200) => {
    for (let stops = 0; stops < most; stops++) {
      if (await to.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))) return stops
      await page.keyboard.press('Tab')
    }
    throw new Error(`not reached with ${most} presses of Tab: ${to}`)
  }
  const counted: Record<string, number> = {}
  await test.step('the suggestions of a meeting are accepted', async () => {
    await takeOver(year, page, YEAR_MEETING, statementOf)
    await open(page, year, 'approve')
    counted['Accept all'] = await reach(page.getByRole('button', { name: 'Accept all' }))
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await pending(year, 'approve')).length, soon).toBe(0)
  })
  await test.step('each place that means it is ticked and changed', async () => {
    await expect(valuePanel(page).locator('[data-value-places]')).toHaveAttribute('aria-busy', 'false', { timeout: 40_000 })
    const title = page.locator('#value-change-title')
    if ((await title.innerText()) !== '5,000 euros is now 10,000 euros') {
      counted.change = await reach(page.getByRole('button', { name: '5,000 euros is now 10,000 euros' }))
      await page.keyboard.press('Enter')
      await expect(title).toHaveText('5,000 euros is now 10,000 euros')
      await expect(valuePanel(page).locator('[data-value-places]')).toHaveAttribute('aria-busy', 'false', { timeout: 40_000 })
    }
    const rows = places(page).filter({ has: page.locator('input') })
    for (let i = 0; i < (await rows.count()); i++) {
      const row = rows.nth(i)
      if (/Import|Suppliers/.test(await row.innerText()) || (await row.locator('input').isChecked())) continue
      counted[`place ${i + 1}`] = await reach(row.locator('input'))
      await page.keyboard.press('Space')
      await expect(row.locator('input')).toBeChecked()
    }
    expect(await ticked(page).count()).toBe(7)
    counted['Change them'] = await reach(act(page, 'change'))
    await page.keyboard.press('Enter')
    await expect.poll(() => year.text('limits'), soon).toContain('EUR 10.000')
    // the press is gone from the page, and the keys go on where the person was
    expect(await page.evaluate(() => document.activeElement !== document.body), 'the focus is somewhere').toBe(true)
  })
  await test.step('what a merge changed is decided', async () => {
    await merge(year, page)
    const press = page.locator('[data-difference-press="text_wrong"]').first()
    counted['The document is wrong'] = await reach(press)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-difference-result]')).toBeVisible(soon)
  })
  test.info().annotations.push({ type: 'presses of Tab', description: JSON.stringify(counted) })
  if (process.env.SHOTS) console.log(counted)
})
