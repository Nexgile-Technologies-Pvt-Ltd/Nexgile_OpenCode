/**
 * Studio for a person who only hears it (#1655): a press keeps the focus, and what happened is said in a place that a screen reader knows
 * from before.
 *
 * - The last "Take it back", and "Larger" at the largest size: the button does nothing any more and keeps the focus.
 * - The new size of the picture is said.
 * - What is saved, copied, pasted: the place of the message was there before it.
 * - "Show more": the first line that came has the focus. A form that is not sent: the first field that is wrong has it.
 * - One voice reads out what became of a press, after the focus has gone where it goes (#1693).
 *
 * What a screen reader says then, `e2e/by-ear/studio.e2e.ts` listens to.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { bar, codePath, cursorBehind, REFUND, saved } from './support/code.ts'
import { mapPath, objectDraft, sendDrafts } from './support/map.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { save } from './support/releases.ts'
import { leaveStudio, openStudio } from './support/studio.ts'
import { APPROVERS, approvers, cells, checked, ROWS, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** Marks the places for messages that are on the page now and that a screen reader can see. */
const listen = (page: Page) => page.evaluate(() => {
  for (const place of document.querySelectorAll<HTMLElement>('[role="status"]')) if (place.checkVisibility({ visibilityProperty: true })) place.dataset.known = ''
})
/** A message in one of these places. */
const said = (page: Page, words: string | RegExp): Locator => page.locator('[role="status"][data-known]').filter({ hasText: words })

/** Presses it with the keyboard until it does nothing more. */
async function pressToTheEnd(page: Page, button: Locator, most = 12): Promise<void> {
  await button.focus()
  for (let times = 0; times < most && (await button.getAttribute('aria-disabled')) !== 'true'; times++) {
    await page.keyboard.press('Enter')
    // What a press changed is drawn at once
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await expect(button).toBeFocused()
  }
  await expect(button).toBeDisabled()
  await page.keyboard.press('Enter')
  await expect(button).toBeFocused()
}

test('the picture: its size, and what is taken back, with the keyboard', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
  await expect(page.locator('[data-step="invoice"]')).toBeVisible()
  await listen(page)
  const picture = page.locator('[data-canvas-picture]')
  for (const [button, size] of [['[data-zoom-in]', '200%'], ['[data-zoom-out]', '25%']] as const) {
    await pressToTheEnd(page, page.locator(button))
    await expect(said(page, size)).toHaveCount(1)
    expect(Number(await picture.getAttribute('data-zoom'))).toBe(Number.parseInt(size) / 100)
  }
  await page.locator('[data-zoom-full]').press('Enter')
  await expect(said(page, '100%')).toHaveCount(1)

  const titled = page.locator('[data-step-form] [data-field="title"]').getByRole('textbox')
  for (const words of ['One', 'Two']) {
    await titled.fill(words)
    await page.keyboard.press('Tab')
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  }
  await pressToTheEnd(page, page.locator('[data-undo]'))
  await expect(titled).not.toHaveValue(/One|Two/)
  await pressToTheEnd(page, page.locator('[data-redo]'))
  await expect(titled).toHaveValue('Two')
})

test('the code and a table: a message comes into a place that was there, and undo keeps the focus', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', [...example('refund'), approvers(ROWS)])
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  await listen(page)
  await page.keyboard.type(' # new')
  await pressToTheEnd(page, page.locator('[data-code-tool="undo"]'))
  await expect(said(page, /^Taken back\. Line \d+: id: refund$/)).toHaveCount(1)
  await pressToTheEnd(page, page.locator('[data-code-tool="redo"]'))
  await expect(said(page, /^Done again\. Line \d+: id: refund # new$/)).toHaveCount(1)
  await bar(page).getByRole('button', { name: en('studio.code.save') }).press('Enter')
  await saved(page, 2)
  await expect(said(page, en('studio.code.saved', { version: 2 }))).toHaveCount(1)

  await page.goto(tablesPath(org, project, { rule: 'who-approves' }))
  await checked(page)
  await listen(page)
  await page.locator('[data-table-tool="delete-rows"]').press('Enter')
  await expect(said(page, en('studio.tables.told.deleted_one'))).toHaveCount(1)
  await expect.poll(() => cells(page, 'small')).toEqual([])
  await pressToTheEnd(page, page.locator('[data-table-tool="undo"]'))
  await expect(said(page, en('studio.tables.told.undone', { what: en('studio.tables.told.rowsNow_other', { count: ROWS.length }) }))).toHaveCount(1)
  await expect.poll(async () => (await cells(page, 'small')).length).toBeGreaterThan(0)
  await pressToTheEnd(page, page.locator('[data-table-tool="redo"]'))
  await expect(said(page, en('studio.tables.told.redone', { what: en('studio.tables.told.rowsNow_other', { count: ROWS.length - 1 }) }))).toHaveCount(1)
})

test('"Show more" goes to the first thing that came: a long file and a long list of mistakes', async ({ page, org }) => {
  const table = (limit: string) => approvers(Array.from({ length: 1_100 }, (_, at) => `{ id: row-${at}, when: { country: C${at}, amount: { less: "${limit}" } }, then: { by: team } }`))
  const project = await makeProject(page.request, org, 'Many rows', [...example('refund'), table('1000.00')])
  await save(page.request, org, project, (files) => files.map((file) => (file.path === APPROVERS ? table('900.00') : file)))
  await page.goto(`${projectPath(org, project)}/versions?from=1&to=2&show=files&file=${encodeURIComponent(APPROVERS)}`)
  const lines = page.locator('[data-file-lines] [data-line]')
  await expect(lines).toHaveCount(1_000)
  for (const first of [1_000, 2_000]) {
    await page.locator('[data-more-lines]').press('Enter')
    await expect(lines.nth(first)).toBeFocused()
  }

  // Rows that nothing can meet, twenty at first
  const never = approvers(Array.from({ length: 25 }, (_, at) => `{ id: row-${at}, when: { amount: { at_least: "${at + 2}.00", less: "${at + 1}.00" } }, then: { by: team } }`))
  await save(page.request, org, project, (files) => files.map((file) => (file.path === APPROVERS ? never : file)))
  await page.goto(tablesPath(org, project, { rule: 'who-approves' }))
  const found = page.locator('[data-never]')
  await expect(found).toHaveCount(20)
  await page.locator('[data-more-findings]').press('Enter')
  await expect(found).toHaveCount(25)
  await expect(found.nth(20)).toBeFocused()
})

/** What is read out from now on, one sentence after the other (src/shell/voice.ts). */
const readOut = async (page: Page): Promise<() => Promise<string[]>> => {
  await page.evaluate(() => {
    const said: string[] = ((window as unknown as { said: string[] }).said = [])
    // After a dialog the voice is another element
    new MutationObserver((records) => {
      const { voice } = (records[0]!.target as HTMLElement).dataset
      if (voice) said.push(voice)
    }).observe(document.body, { attributeFilter: ['data-voice'], subtree: true })
  })
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said)
}

test('one voice: what became of a press comes once, after the heading of what is there now', async ({ page, org, browserName }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await sendDrafts(page.request, org, project, [objectDraft('order', 'Order'), objectDraft('parcel', 'Parcel')])
  await page.goto(mapPath(org, project, { entry: { kind: 'object', id: 'order' } }))
  await expect(page.locator('[data-decide="approve"]')).toBeVisible()
  const heard = await readOut(page)
  await page.locator('[data-decide="approve"]').press('Enter')
  await expect(page.getByRole('heading', { name: 'Parcel' })).toBeFocused()
  // without how many entries the list has now
  await expect.poll(heard).toEqual([`${en('studio.map.done.approve', { title: 'Order' })} ${en('studio.map.done.next')} ${en('studio.map.done.again')}.`])
  // the same places are not read out by the browser too
  await expect(page.locator('[data-studio-area] [role="status"]:not([aria-live="off"])')).toHaveCount(0)

  // A search says how many it has found, because nothing else happened
  await page.getByRole('searchbox').first().pressSequentially('parcel')
  await expect(page.locator('[data-map-total="1"]')).toBeVisible()
  await expect.poll(async () => (await heard()).at(-1)).toBe('1 entry')

  // What gets the focus is read out with it, and not a second time. In Firefox the voice reads it once: "Save" had the focus and goes away, and
  // Orca goes on without a word then (`goesOnInSilence` in src/shell/voice.ts)
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # new')
  const then = await readOut(page)
  await bar(page).getByRole('button', { name: en('studio.code.save') }).press('Enter')
  const words = page.locator('[data-code-saved]')
  await expect(words).toBeFocused()
  const told = await words.innerText()
  const byVoice = async () => (await then()).filter((sentence) => sentence.includes(told)).length
  const times = browserName === 'firefox' ? 1 : 0
  await expect.poll(byVoice).toBe(times)
  await holds(byVoice, times, 1_500, 'how often the voice reads it out')
})
