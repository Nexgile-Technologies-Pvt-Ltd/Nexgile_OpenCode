/**
 * WLK-3 (#2285): what a person presses in the year of the made-up product (`invoice-year.ts`): a change of a value in all places, and a
 * meeting whose decisions are taken over.
 */
import type { Page } from '@playwright/test'
import type { MadeUpMeeting } from '../../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { en } from '../../support/session-checks.ts'
import { act, places, ticked, valuePanel } from './invoice-pages.ts'
import type { InvoiceYear, statementOf, YearPage } from './invoice-year.ts'
import { panelOf, putFound, uploadMeeting } from './meeting.ts'
import { putNeeds } from './meeting-needs.ts'
import { clientOf, expect, openShown } from './specs-fixtures.ts'

export const soon = { timeout: 30_000 }
export const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
/** The words of the panel of a meeting. */
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.meeting.${key}`, values)
/** A picture for the closing comment and the guide: `SHOTS=<folder>`. */
export const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined)

export const pending = async (year: InvoiceYear, page: YearPage) => (await clientOf(year.team).call('specs.suggestions.list', { params: { orgId: year.team.orgId, documentId: year.documents[page] }, query: { status: 'pending' } })).items
export const open = (page: Page, year: InvoiceYear, name: YearPage, query = '') => openShown(page, year.team, year.url(name, query), ready(page))

/** The list of one of the changes of this page: the only one, or one of several. */
export async function valueOf(page: Page, title: string): Promise<void> {
  const name = page.locator('#value-change-title')
  await expect(valuePanel(page)).toBeVisible(soon)
  await expect(page.getByText(title, { exact: true })).toBeVisible(soon)
  if ((await name.innerText()) !== title) await page.getByRole('button', { name: title }).click()
  await expect(name).toHaveText(title, soon)
}
/** Ticks every place but `others`, once nobody reads them any more. Answers how many. */
export async function tickAllBut(page: Page, others: readonly string[]): Promise<number> {
  await expect(valuePanel(page).locator('[data-value-places]')).toHaveAttribute('aria-busy', 'false', { timeout: 40_000 })
  for (const place of await places(page).filter({ has: page.locator('input') }).all()) {
    const text = await place.innerText()
    if (!others.some((other) => text.includes(other))) await place.locator('input').check()
  }
  return ticked(page).count()
}
/** The new value goes into every place but `others`, which mean something else. */
export async function everywhere(page: Page, title: string, others: readonly string[] = []): Promise<void> {
  await valueOf(page, title)
  const ticks = await tickAllBut(page, others)
  await act(page, 'change').click()
  await expect(valuePanel(page).getByText(/^(Changed|Waits there as a suggestion)$/)).toHaveCount(ticks, soon)
  if (others.length) await act(page, 'other').click()
}
/** The decisions of a meeting become suggestions with one press. */
export async function takeOver(year: InvoiceYear, page: Page, meeting: MadeUpMeeting, says: typeof statementOf): Promise<void> {
  const file = await uploadMeeting(year, meeting)
  await putFound(year, file, meeting, { statementOf: says })
  await putNeeds(year, file, [])
  await openShown(page, year.team, `/o/${year.team.orgSlug}/specs/${year.key}/knowledge/${file}?panel=meeting`, page.locator('main'))
  // a phone shows the text first, and what was decided with one press
  const show = page.locator('main').getByRole('button', { name: words('show') })
  await expect(panelOf(page).or(show).filter({ visible: true }).first()).toBeVisible(soon)
  if (!(await panelOf(page).isVisible())) await show.click()
  await panelOf(page).locator('[data-meeting-suggest]').click()
  const count = meeting.decisions.length
  await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words(count === 1 ? 'taken.done_one' : 'taken.done_other', { count }), soon)
  expect(await pending(year, 'approve')).toHaveLength(count)
}
