/**
 * WRK-1 (#1881): a work item opens beside its list, with everything that its page has. The sheet itself is
 * `specs-side-sheet.e2e.ts`; here is what a person does with an item in it.
 *
 * - Ten items are read with J and two of them changed: after closing, the list has the same filter, order, groups and place, and the
 *   changes. A changed item that no longer fits stays in its row, with a note, until the person goes on.
 * - What is changed in the row, or by somebody else, shows in the sheet, and the other way round.
 * - Everything that the item's page does works in the sheet.
 * - What was begun stays with its item while the person looks at others; closing asks. A change that is refused after the person went
 *   on is said, with the way back.
 * - The board, the roadmap, "My work" and the epics open it too; the next one is the next there. A drag opens nothing. A card that
 *   somebody else drags moves while its item is open.
 * - A Viewer has nothing to change; a guest sees only their items; an item of another project opens from a link.
 * - Its own address opens the page as before, and Open in the list leads to the sheet.
 * - Dark, narrow, zoomed, on a phone, with the keyboard alone, with slow answers and in two tabs; axe finds nothing serious.
 */
import type { Locator, Page } from '@playwright/test'
import type { CreateWorkItemBody, WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInNew } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { addToItem, drawsItsList, inItemMenu, itemField, itemRow, setItemField, shownDay } from './support/item-screen.ts'
import { editorSpec, seedDocument } from './support/spec-editor.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

const sheet = (page: Page) => page.locator('[data-side-sheet]')
const shows = (page: Page, key: string) => page.locator(`[data-side-sheet="item:${key}"]`)
const ready = (page: Page, key: string) => shows(page, key).locator(`[data-item-sheet-text="ready"] [data-work-item="${key}"]`)
const field = (page: Page, name: string) => itemField(sheet(page), name)
/** Gives it a value, whether it has one or not. */
const give = (page: Page, name: string, value: string | { label: string }) => setItemField(sheet(page), name, value)
/** The day `n` from today, as an address of the API has it and as the item shows it. */
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const title = (page: Page) => sheet(page).locator('[data-item-title]')
const comment = (page: Page) => sheet(page).locator('[data-item-comment-input]')
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const link = (page: Page, key: string) => row(page, key).locator('[data-work-item-title]')
const cell = (page: Page, key: string, column: string) => row(page, key).locator(`[data-cell="${column}"]`)
const card = (page: Page, key: string) => page.locator(`[data-board-card="${key}"]`)
const column = (page: Page, value: string) => page.locator(`[data-column-cards="${value}"]`)
const bar = (page: Page, key: string) => page.locator(`[data-roadmap-bar="${key}"]`)
const closeButton = (page: Page) => page.locator('[data-sheet-close]')
const asks = (page: Page) => page.locator('dialog, [role="dialog"], [role="alertdialog"]').filter({ hasText: en('specs.sheet.leave.title') })
const openIn = (page: Page) => new URL(page.url()).searchParams.get('sheet')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const keysOf = (page: Page) => page.locator('[data-work-item-row]').evaluateAll((rows) => rows.map((one) => (one as HTMLElement).dataset.workItemRow!))

interface Shop {
  team: SpecsTeam
  projectId: string
  /** The list's address. */
  list: string
  make(body: Partial<CreateWorkItemBody> & { title: string }): Promise<WorkItemDetail>
  item(key: string): Promise<WorkItemDetail>
  /** A change by the owner, somewhere else. */
  change(key: string, body: Record<string, unknown>): Promise<WorkItemDetail>
}

async function shop(team: SpecsTeam, n: number, body: (i: number) => Partial<CreateWorkItemBody> = () => ({}), key = 'SHOP'): Promise<Shop> {
  const project = await createProject(team, { name: 'Web shop', key })
  for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const make: Shop['make'] = (made) => client.call('specs.workItems.create', { params, body: made })
  const item: Shop['item'] = (one) => client.call('specs.workItems.get', { params: { orgId: team.orgId, key: one } })
  // One after the other: the list shows them in the order of their keys
  for (let i = 1; i <= n; i++) await make({ title: `Task ${i} of the shop`, description: { purpose: `What task ${i} is for.`, acceptance: [`Part ${i} works`] }, ...body(i) })
  return {
    team, projectId: project.id, list: `${specsPaths.project(team.orgSlug, key)}/items`, make, item,
    change: async (one, more) => client.call('specs.workItems.update', { params: { orgId: team.orgId, key: one }, body: { version: (await item(one)).version, ...more } }),
  }
}

/** The element does not move while `during` runs, except where the page is scrolled on purpose. */
const topOf = async (at: Locator) => Math.round((await at.boundingBox())!.y)

test.afterEach(closeGuests)

test.describe('a work item beside its list', () => {
  test('ten are read with J and two changed: filter, order, groups and place stay, and the list shows the changes', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, item } = await shop(await specsTeam(browser, TEAM), 40, (i) => ({ priority: i % 2 ? 'high' : 'low', status: 'ready' }))
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${list}?group=priority&sort=-key&status=ready`, row(page, 'SHOP-39'))
    const keys = await keysOf(page)
    expect(keys.slice(0, 3)).toEqual(['SHOP-39', 'SHOP-37', 'SHOP-35'])
    const region = page.locator('[data-table-region]')
    await region.evaluate((at) => (at.scrollTop = 160))
    const [start, before] = [page.url(), await region.evaluate((at) => at.scrollTop)]
    const first = keys[5]!
    const top = await topOf(row(page, first))
    await link(page, first).click()
    await expect(ready(page, first)).toBeVisible()
    expect(await topOf(row(page, first))).toBe(top)

    for (let i = 1; i < 10; i++) {
      const [was, key] = [keys[4 + i]!, keys[5 + i]!]
      if (i === 3 || i === 6) {
        // The groups are by priority: a change of the state leaves the row where it is, but not in the filter
        await give(page, 'status', i === 3 ? 'in_progress' : 'done')
        // Its line has no test: Done is asked first (WRK-3)
        if (i === 6) await page.getByRole('button', { name: en('specs.workItems.doneWaits.confirm') }).click()
        await expect(cell(page, was, 'status').locator('select')).toHaveValue(i === 3 ? 'in_progress' : 'done')
        await expect(page.locator('[data-item-stray="filter"]')).toBeVisible()
        await expect(row(page, was)).toBeVisible()
        await sheet(page).locator('[data-sheet-title]').focus()
      }
      await page.keyboard.press('j')
      await expect(ready(page, key)).toBeVisible()
      await expect(sheet(page).locator('[data-item-stray]')).toHaveCount(0)
      expect(openIn(page)).toBe(`item:${key}`)
      if (i === 3 || i === 6) await expect(row(page, was)).toHaveCount(0)
      // Its row is in sight, and is the one that is marked
      await expect(row(page, key)).toBeInViewport()
      await expect(page.locator('[data-work-item-row].bg-accent-tint')).toHaveAttribute('data-work-item-row', key)
    }
    expect((await item(keys[7]!)).status).toBe('in_progress')
    expect((await item(keys[10]!)).status).toBe('done')
    const place = await region.evaluate((at) => at.scrollTop)
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    expect(page.url()).toBe(start)
    expect(await region.evaluate((at) => at.scrollTop)).toBe(place)
    expect(place).toBeGreaterThanOrEqual(before)
    const gone = new Set([keys[7]!, keys[10]!])
    expect((await keysOf(page)).filter((key) => gone.has(key))).toEqual([])
    // Without the filter both are there with their new state
    await openShown(page, team, `${list}?sort=-key`, row(page, keys[7]!))
    await expect(cell(page, keys[7]!, 'status').locator('select')).toHaveValue('in_progress')
    await expect(cell(page, keys[10]!, 'status').locator('select')).toHaveValue('done')
  })

  test('the row and the sheet show each other what was changed, and what somebody else changes; an item that moves stays until the person goes on', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, change, item } = await shop(await specsTeam(browser, TEAM), 6, () => ({ status: 'ready' }))
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${list}?group=status`, row(page, 'SHOP-3'))
    await link(page, 'SHOP-3').click()
    await expect(ready(page, 'SHOP-3')).toBeVisible()

    // In the row, then in the sheet
    await cell(page, 'SHOP-3', 'priority').locator('select').selectOption('urgent')
    await expect(field(page, 'priority')).toHaveValue('urgent')
    await give(page, 'title', 'Keep the basket')
    await expect(link(page, 'SHOP-3')).toHaveText('Keep the basket')
    await expect(title(page)).toHaveText('Keep the basket')
    await expect.poll(async () => (await item('SHOP-3')).title).toBe('Keep the basket')
    // One after the other, without waiting: each is stored
    await give(page, 'type', 'bug')
    await cell(page, 'SHOP-3', 'priority').locator('select').selectOption('low')
    await give(page, 'dueDate', '2027-03-01')
    await expect.poll(async () => { const { type, priority, dueDate } = await item('SHOP-3'); return { type, priority, dueDate } }).toEqual({ type: 'bug', priority: 'low', dueDate: '2027-03-01' })

    // Another group: it stays between its neighbours, and says so
    await give(page, 'status', 'in_progress')
    await expect(page.locator('[data-item-stray="place"]')).toHaveText(en('specs.workItems.sheet.strayPlace'))
    expect(await keysOf(page)).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5', 'SHOP-6'])
    await sheet(page).locator('[data-sheet-neighbour="after"]').click()
    await expect(ready(page, 'SHOP-4')).toBeVisible()
    await expect.poll(() => keysOf(page)).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-4', 'SHOP-5', 'SHOP-6', 'SHOP-3'])
    await sheet(page).locator('[data-sheet-neighbour="before"]').click()
    await expect(ready(page, 'SHOP-2')).toBeVisible()

    // Somebody else: the title in the row and in the sheet, then the state
    await change('SHOP-2', { title: 'Changed by Olivia', description: { purpose: 'A new purpose.' } })
    await expect(link(page, 'SHOP-2')).toHaveText('Changed by Olivia')
    await expect(title(page)).toHaveText('Changed by Olivia')
    await expect(sheet(page).locator('[data-item-section="purpose"]')).toContainText('A new purpose.')
    await change('SHOP-2', { status: 'done' })
    await expect(field(page, 'status')).toHaveValue('done')
    await expect(sheet(page).locator('[data-sheet-status="done"]')).toBeVisible()
    expect((await keysOf(page)).slice(0, 2)).toEqual(['SHOP-1', 'SHOP-2'])
    await expect(page.locator('[data-item-stray="place"]')).toBeVisible()
    // Back where it was: there is nothing to say any more
    await give(page, 'status', 'ready')
    await expect(page.locator('[data-item-stray]')).toHaveCount(0)
    await closeButton(page).click()
    await expect(sheet(page)).toHaveCount(0)
    expect((await keysOf(page)).slice(0, 2)).toEqual(['SHOP-1', 'SHOP-2'])

    // The same item in a second tab, and in the list beside it
    const second = await team.people[EDDIE]!.context.newPage()
    await openShown(second, team, `${list}?sheet=item:SHOP-5`, ready(second, 'SHOP-5'))
    await link(page, 'SHOP-5').click()
    await expect(ready(page, 'SHOP-5')).toBeVisible()
    await comment(second).fill('Written in the second tab')
    await sheet(second).getByRole('button', { name: en('specs.workItems.page.postComment') }).click()
    await expect(comment(second)).toHaveValue('')
    await expect(sheet(page).locator('[data-item-discussion]')).toContainText('Written in the second tab')
    await give(second, 'priority', 'urgent')
    await expect(field(page, 'priority')).toHaveValue('urgent')
    await second.close()
  })

  test('what was begun stays with its item; closing asks once, and a change that is refused after the person went on is said', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, item, change } = await shop(await specsTeam(browser, TEAM), 5)
    const { page, consoleGuard } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, list, row(page, 'SHOP-2'))
    await link(page, 'SHOP-1').click()
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await comment(page).fill('Looks good, but')
    const purpose = (key: string) => shows(page, key).locator('[data-item-section="purpose"]')
    await purpose('SHOP-1').locator('[data-item-edit]').click()
    await purpose('SHOP-1').locator('textarea').fill('A purpose that is not finished')
    // To another row, the next one with the button, and back with the keys: nothing asks
    await link(page, 'SHOP-3').click()
    await expect(ready(page, 'SHOP-3')).toBeVisible()
    await expect(comment(page)).toHaveValue('')
    await expect(purpose('SHOP-3').locator('textarea')).toHaveCount(0)
    await comment(page).fill('Another one')
    await sheet(page).locator('[data-sheet-neighbour="before"]').click()
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await sheet(page).locator('[data-sheet-title]').focus()
    await page.keyboard.press('k')
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await expect(asks(page)).toHaveCount(0)
    await expect(comment(page)).toHaveValue('Looks good, but')
    await expect(purpose('SHOP-1').locator('textarea')).toHaveValue('A purpose that is not finished')

    // Closing asks, whichever item is open; so does the way to the item's page
    await link(page, 'SHOP-2').click()
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    for (const leave of [() => closeButton(page).click(), () => page.keyboard.press('Escape'), () => page.goBack(), () => page.locator('[data-sheet-open-full]').click()]) {
      await leave()
      await expect(asks(page)).toBeVisible()
      await asks(page).getByRole('button', { name: en('specs.sheet.leave.stay') }).click()
      await expect(asks(page)).toHaveCount(0)
      await expect(ready(page, 'SHOP-2')).toBeVisible()
    }
    // Both are sent; then nothing is left to ask about
    await link(page, 'SHOP-1').click()
    await expect(comment(page)).toHaveValue('Looks good, but')
    await sheet(page).getByRole('button', { name: en('specs.workItems.page.postComment') }).click()
    await expect(comment(page)).toHaveValue('')
    await purpose('SHOP-1').getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await expect(purpose('SHOP-1').locator('textarea')).toHaveCount(0)
    await expect.poll(async () => (await item('SHOP-1')).description.purpose).toBe('A purpose that is not finished')
    await link(page, 'SHOP-3').click()
    await expect(comment(page)).toHaveValue('Another one')
    await comment(page).fill('')
    await closeButton(page).click()
    await expect(sheet(page)).toHaveCount(0)
    await expect(asks(page)).toHaveCount(0)

    // What is given up is gone
    await link(page, 'SHOP-4').click()
    await comment(page).fill('Never mind')
    await closeButton(page).click()
    await page.locator('[data-sheet-leave]').click()
    await expect(sheet(page)).toHaveCount(0)
    await link(page, 'SHOP-4').click()
    await expect(ready(page, 'SHOP-4')).toBeVisible()
    await expect(comment(page)).toHaveValue('')

    // Saving fails: the sheet says why, the field goes back when it is given up, and Retry stores it
    consoleGuard.allow(/status of 503/)
    const update = '**/work-items/SHOP-*'
    const refuse = async () => page.route(update, (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.', requestId: 'x' } }) }) : route.fallback()))
    await refuse()
    await give(page, 'priority', 'urgent')
    const problem = sheet(page).locator('[data-item-problem="failed"]')
    await expect(problem).toContainText(en('specs.workItems.errors.notSaved'))
    await problem.locator('[data-item-discard]').click()
    await expect(itemRow(sheet(page), 'priority')).toHaveCount(0)
    await give(page, 'priority', 'urgent')
    await expect(problem).toBeVisible()
    await page.unroute(update)
    await problem.locator('[data-item-retry]').click()
    await expect(problem).toHaveCount(0)
    await expect.poll(async () => (await item('SHOP-4')).priority).toBe('urgent')

    // Refused a moment after the person went on: said in the next item, with the way back
    await page.route(update, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.', requestId: 'x' } }) })
    })
    await give(page, 'type', 'bug')
    await link(page, 'SHOP-5').click()
    await expect(ready(page, 'SHOP-5')).toBeVisible()
    const behind = page.locator('[data-item-left-behind="SHOP-4"]')
    await expect(behind).toContainText(en('specs.workItems.sheet.leftBehind', { key: 'SHOP-4' }), { timeout: 20_000 })
    await expectNoSeriousViolations(page)
    await page.unroute(update)
    await behind.getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: 'SHOP-4' }) }).click()
    await expect(ready(page, 'SHOP-4')).toBeVisible()
    await problem.locator('[data-item-retry]').click()
    await expect.poll(async () => (await item('SHOP-4')).type).toBe('bug')
    await expect(behind).toHaveCount(0)

    consoleGuard.allow(/status of 409/)
    // Somebody else was quicker: what is written is kept, and is stored on top when the person says so
    await purpose('SHOP-4').locator('[data-item-edit]').click()
    await purpose('SHOP-4').locator('textarea').fill('Mine')
    await change('SHOP-4', { description: { purpose: 'Theirs' } })
    await purpose('SHOP-4').getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await sheet(page).locator('[data-item-problem="conflict"] [data-item-reload-apply]').click()
    await expect.poll(async () => (await item('SHOP-4')).description.purpose).toBe('Mine')
    await closeButton(page).click()
    await expect(sheet(page)).toHaveCount(0)
  })

  test('on the board a card opens its item, the next one is the next card, a drag opens nothing, and a card that somebody drags moves while it is open', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, item } = await shop(await specsTeam(browser, TEAM), 6, (i) => ({ status: i <= 3 ? 'ready' : i <= 5 ? 'in_progress' : 'in_review' }))
    const { page, context } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${list}/board`, card(page, 'SHOP-1'))
    // Anywhere on the card
    await card(page, 'SHOP-1').click({ position: { x: 20, y: 60 } })
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await expect(card(page, 'SHOP-1')).toHaveClass(/bg-accent-tint/)
    await expectNoSeriousViolations(page)
    // Down the column, then into the next one, whose card comes into sight
    for (const key of ['SHOP-2', 'SHOP-3', 'SHOP-4']) {
      await page.keyboard.press('j')
      await expect(ready(page, key)).toBeVisible()
      await expect(card(page, key)).toBeInViewport()
    }
    // Its state in the sheet: the card goes to the other column at once, and the sheet stays
    await give(page, 'status', 'in_review')
    await expect(column(page, 'in_review').locator('[data-board-card="SHOP-4"]')).toBeVisible()
    await expect(page.locator('[data-item-stray]')).toHaveCount(0)
    // Done is folded: the card is not to be seen any more, the item stays open, and the next one is the one that was next
    await give(page, 'status', 'done')
    await page.getByRole('button', { name: en('specs.workItems.doneWaits.confirm') }).click()
    await expect(card(page, 'SHOP-4')).toHaveCount(0)
    await expect(ready(page, 'SHOP-4')).toBeVisible()
    await expect(field(page, 'status')).toHaveValue('done')
    await sheet(page).locator('[data-sheet-title]').focus()
    await page.keyboard.press('k')
    await expect(sheet(page)).not.toHaveAttribute('data-side-sheet', 'item:SHOP-4')
    await expect(sheet(page).locator('[data-item-sheet-text="ready"]')).toBeVisible()
    await closeButton(page).click()
    await expect(sheet(page)).toHaveCount(0)

    // A drag, also one that ends where it began, opens nothing; the card is where it was let go
    const drag = async (from: Locator, to: Locator, isBack = false) => {
      const a = (await from.boundingBox())!
      const [x, y] = [a.x + a.width / 2, a.y + a.height / 2]
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 10, y + 10, { steps: 4 })
      const b = (await to.boundingBox())!
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 })
      if (isBack) await page.mouse.move(x, y, { steps: 10 })
      await page.mouse.up()
    }
    await drag(card(page, 'SHOP-1'), column(page, 'in_progress'))
    await expect(column(page, 'in_progress').locator('[data-board-card="SHOP-1"]')).toBeVisible()
    await expect.poll(async () => (await item('SHOP-1')).status).toBe('in_progress')
    await drag(card(page, 'SHOP-2'), column(page, 'in_progress'), true)
    await expect(page.locator('[data-drag-overlay]')).toHaveCount(0)
    await expect(column(page, 'ready').locator('[data-board-card="SHOP-2"]')).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL((url) => url.pathname === `${list}/board`)
    // And the press after it opens it again
    await card(page, 'SHOP-2').click()
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await closeButton(page).click()
    await expect(sheet(page)).toHaveCount(0)
    // However soon it comes: it is not taken for the end of the drag, and the page is not left for the item's own
    const pressed = page.evaluate(() => new Promise<void>((done) => {
      const press = () => {
        document.querySelector<HTMLElement>('[data-board-card="SHOP-2"] a')!.click()
        done()
      }
      addEventListener('pointerup', () => setTimeout(press, 10), { capture: true, once: true })
    }))
    await drag(card(page, 'SHOP-2'), column(page, 'in_progress'), true)
    await pressed
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === `${list}/board`)

    // Somebody else drags it while it is open here
    const owner = team.owner.page
    await owner.setViewportSize({ width: 1440, height: 900 })
    await openShown(owner, team, `${list}/board`, card(owner, 'SHOP-2'))
    await card(owner, 'SHOP-2').locator('[data-move-to]').click()
    const dialog = owner.locator('[data-settings-dialog="move-item"]')
    await dialog.locator('[data-move-column]').selectOption('in_review')
    await dialog.locator('[data-move-submit]').click()
    await expect(column(page, 'in_review').locator('[data-board-card="SHOP-2"]')).toBeVisible()
    await expect(field(page, 'status')).toHaveValue('in_review')
    await expect(ready(page, 'SHOP-2')).toBeVisible()

    // Move to… is still a button of its own, and Ctrl with a press is a new tab
    await card(page, 'SHOP-3').locator('[data-move-to]').click()
    await expect(page.locator('[data-settings-dialog="move-item"]')).toBeVisible()
    expect(openIn(page)).toBe('item:SHOP-2')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-settings-dialog="move-item"]')).toHaveCount(0)
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    const [tab] = await Promise.all([context.waitForEvent('page'), card(page, 'SHOP-3').click({ modifiers: ['ControlOrMeta'] })])
    await expect(tab).toHaveURL((url) => url.pathname === specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-3'))
    await tab.close()
    expect(openIn(page)).toBe('item:SHOP-2')

    // With swimlanes and a filter: the next one is still the next that is shown
    await openShown(page, team, `${list}/board?lanes=assignee&status=in_progress&status=in_review&sheet=item:SHOP-5`, ready(page, 'SHOP-5'))
    await expect(card(page, 'SHOP-5')).toBeVisible()
    const shown = await page.locator('[data-board-card]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.boardCard!))
    await sheet(page).locator('[data-sheet-title]').focus()
    for (const key of shown.slice(shown.indexOf('SHOP-5') + 1)) {
      await page.keyboard.press('j')
      await expect(ready(page, key)).toBeVisible()
    }
    await expect(sheet(page).locator('[data-sheet-neighbour="after"]')).toHaveAttribute('aria-disabled', 'true')
    // It leaves the filter: the card stays, with a note, until the person goes on
    const last = shown.at(-1)!
    await give(page, 'status', 'ready')
    await expect(page.locator('[data-item-stray="filter"]')).toBeVisible()
    await expect(card(page, last)).toBeVisible()
    await closeButton(page).click()
    await expect(card(page, last)).toHaveCount(0)
  })

  test('on the roadmap a bar and an item without dates open; a drag and Alt with an arrow change the dates and open nothing; dates given in the sheet put it on the chart', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, item } = await shop(await specsTeam(browser, TEAM), 5, (i) => (i <= 3 ? { startDate: day(i * 3), dueDate: day(i * 3 + 4) } : {}))
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${list}/roadmap?zoom=week`, bar(page, 'SHOP-1'))
    await bar(page, 'SHOP-1').click()
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await expect(page.locator('[data-settings-dialog]')).toHaveCount(0)
    await expect(bar(page, 'SHOP-1')).toHaveAttribute('aria-current', 'true')
    await expectNoSeriousViolations(page)
    // The bars, then what has no dates
    for (const key of ['SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5']) {
      await page.keyboard.press('j')
      await expect(ready(page, key)).toBeVisible()
      await expect(key < 'SHOP-4' ? bar(page, key) : page.locator(`[data-unscheduled="${key}"]`)).toBeInViewport()
    }
    // Dates in the sheet: it is a bar now, and nothing is left of it in the other list
    await give(page, 'startDate', day(1))
    await expect(bar(page, 'SHOP-5')).toHaveAttribute('data-start', day(1))
    await give(page, 'dueDate', day(6))
    await expect(bar(page, 'SHOP-5')).toHaveAttribute('data-end', day(6))
    await expect(page.locator('[data-unscheduled="SHOP-5"]')).toHaveCount(0)
    await expect(page.locator('[data-item-stray]')).toHaveCount(0)
    // And back
    for (const name of ['startDate', 'dueDate']) {
      await give(page, name, '')
      await expect(itemRow(sheet(page), name)).toHaveCount(0)
    }
    await expect(page.locator('[data-unscheduled="SHOP-5"]')).toBeVisible()
    await expect(bar(page, 'SHOP-5')).toHaveCount(0)
    await closeButton(page).click()
    await expect(sheet(page)).toHaveCount(0)

    // Dragged by a day: the dates change, nothing opens. Its item then shows the new dates
    const box = (await bar(page, 'SHOP-2').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 })
    await page.mouse.up()
    await expect.poll(async () => (await item('SHOP-2')).startDate).toBe(day(7))
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL((url) => url.pathname === `${list}/roadmap`)
    await bar(page, 'SHOP-3').focus()
    await page.keyboard.press('Alt+ArrowRight')
    await expect.poll(async () => (await item('SHOP-3')).startDate).toBe(day(10))
    await expect(sheet(page)).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(ready(page, 'SHOP-3')).toBeVisible()
    await expect(itemRow(sheet(page), 'startDate')).toContainText(shownDay(day(10)))
    // Moved with the keys while it is open: both show it, and neither is a conflict of the other
    await bar(page, 'SHOP-3').focus()
    await page.keyboard.press('Alt+ArrowRight')
    await expect(itemRow(sheet(page), 'startDate')).toContainText(shownDay(day(11)))
    await give(page, 'priority', 'urgent')
    await expect.poll(async () => { const { startDate, priority } = await item('SHOP-3'); return { startDate, priority } }).toEqual({ startDate: day(11), priority: 'urgent' })
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(bar(page, 'SHOP-3')).toBeFocused()
    // What has no dates: the title opens it, Schedule… asks for the dates as before, and a drag onto the chart opens nothing
    const waiting = page.locator('[data-unscheduled="SHOP-4"]')
    await waiting.locator('[data-schedule]').click()
    await expect(page.locator('[data-settings-dialog="roadmap-dates"]')).toBeVisible()
    await page.keyboard.press('Escape')
    const [from, chart] = [(await waiting.boundingBox())!, (await page.locator('[data-roadmap-region]').boundingBox())!]
    await page.mouse.move(from.x + 30, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(chart.x + 500, chart.y + 90, { steps: 12 })
    await page.mouse.up()
    await expect(bar(page, 'SHOP-4')).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL((url) => url.pathname === `${list}/roadmap`)
  })

  test('in My work the items of all projects open, each with the people, phases and rights of its own', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, TEAM)
    const mine = { assigneeId: userIdOf(team, EDDIE), status: 'ready' as const }
    const one = await shop(team, 2, () => mine)
    const client = clientOf(team)
    const other = await createProject(team, { name: 'Payments', key: 'PAY' })
    await addProjectMember(team, other.id, EDDIE, 'editor')
    const phase = await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: other.id }, body: { name: 'Launch' } })
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: other.id }, body: { title: 'Take the money', ...mine } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    const path = `${specsPaths.home(team.orgSlug)}/my-work`
    await openShown(page, team, path, row(page, 'PAY-1'))
    expect(await keysOf(page)).toEqual(['PAY-1', 'SHOP-1', 'SHOP-2'])
    await link(page, 'PAY-1').click()
    await expect(ready(page, 'PAY-1')).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === path && url.searchParams.get('sheet') === 'item:PAY-1')
    await give(page, 'phase', { label: 'Launch' })
    await expect.poll(async () => (await one.item('PAY-1')).phaseId).toBe(phase.id)
    await expectNoSeriousViolations(page)
    await sheet(page).locator('[data-sheet-title]').focus()
    await page.keyboard.press('j')
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    // This project has no phases, and says so where one would be chosen
    await addToItem(sheet(page), 'phase')
    await expect(page.getByText(en('specs.workItems.fields.noPhases'))).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-item-add-entries]')).toHaveCount(0)
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    // Given to somebody else it is not mine any more: it stays until I go on
    await give(page, 'assignee', team.owner.userId)
    await expect(page.locator('[data-item-stray="filter"]')).toBeVisible()
    expect(await keysOf(page)).toEqual(['PAY-1', 'SHOP-1', 'SHOP-2'])
    await sheet(page).locator('[data-sheet-title]').focus()
    await page.keyboard.press('j')
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await expect.poll(() => keysOf(page)).toEqual(['PAY-1', 'SHOP-2'])
    // Its page is the one of its project
    await page.locator('[data-sheet-open-full]').click()
    await expect(page).toHaveURL((url) => url.pathname === specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-2'))
    await page.goBack()
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await expect(row(page, 'PAY-1')).toBeVisible()
  })

  test('the epics open their items beside the tree, and the next one is the next that the open epics show', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, TEAM)
    const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'RET')
    const words = (n: number, name: string) => [`### Requirement ${n}: ${name}`, '', '**User Story:** As a customer, I want this, so that it works.', '', '#### Acceptance Criteria', '', '1. THE SYSTEM SHALL do it', '']
    await seedDocument(team, target.documents.requirements!, ['# Requirements Document', '', '## Introduction', '', 'Returns.', '', '## Requirements', '', ...words(1, 'Open a return'), ...words(2, 'Pay the money back')].join('\n'))
    await seedDocument(team, target.documents.tasks!, ['# Implementation Plan', '', '- [ ] 1. Offer the return', '  - _Requirements: 1.1_', '- [ ] 2. Pay the money back', '  - [ ] 2.1 Listen for the parcel', '    - _Requirements: 2.1_', '  - [ ] 2.2 Send the payment', '    - _Requirements: 2.1_', ''].join('\n'))
    const client = clientOf(team)
    const at = { orgId: team.orgId, specId: target.spec.id }
    for (const phase of ['requirements', 'design', 'tasks'] as const) {
      const { phases } = await client.call('specs.approvals.get', { params: at })
      await client.call('specs.phases.approve', { params: { ...at, phase }, body: { revision: phases.find((one) => one.phase === phase)!.revision! } })
    }
    await expect.poll(async () => (await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: {} })).items.length, { timeout: 30_000 }).toBe(4)
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    const path = `${specsPaths.project(team.orgSlug, 'RET')}/items/epics`
    const epic = page.locator(`[data-epic="${target.spec.slug}"]`)
    await openShown(page, team, path, epic)
    await epic.getByRole('button').press('Enter')
    const task = (id: string) => epic.locator(`[data-plan-task="${id}"]`)
    await expect(epic.locator('[data-plan-task]')).toHaveCount(3)
    // The task that only holds the two steps has an item too, which the tree does not show
    const shown = await epic.locator('[data-plan-task] [data-sheet-link^="item:"]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.sheetLink!.slice(5)))
    expect(shown).toHaveLength(3)
    const [first, second, third] = shown as [string, string, string]
    await task('1').getByRole('link').click()
    await expect(ready(page, first)).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === path)
    await expect(task('1').getByRole('link')).toHaveAttribute('aria-current', 'true')
    await expectNoSeriousViolations(page)
    await page.keyboard.press('j')
    await expect(ready(page, second)).toBeVisible()
    // Its story is folded: it is passed over
    await give(page, 'status', 'done')
    await page.getByRole('button', { name: en('specs.workItems.doneWaits.confirm') }).click()
    await expect(task('2.1').locator('[data-plan-status]')).toHaveText(en('specs.workItems.status.done'))
    await expect(epic.locator('.plan-epic [data-plan-progress]')).toHaveText(en('specs.plan.doneOf_other', { done: 1, count: 3 }))
    // Its button lies under the sheet
    await epic.locator('[data-plan-story="1"]').getByRole('button').press('Enter')
    await expect(sheet(page).locator('[data-sheet-neighbour="before"]')).toHaveAttribute('aria-disabled', 'true')
    await sheet(page).locator('[data-sheet-title]').focus()
    await page.keyboard.press('j')
    await expect(ready(page, third)).toBeVisible()
    await expect(sheet(page).locator('[data-sheet-neighbour="after"]')).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(epic.locator('[data-plan-task]')).toHaveCount(2)
    await reloadShown(page, team, epic)
  })

  test('a Viewer reads the same and has nothing to change; a guest sees only the items of their project; an item of another project opens from a link', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, projectId, list } = await shop(await specsTeam(browser, TEAM), 3)
    const other = await createProject(team, { name: 'Payments', key: 'PAY' })
    await addProjectMember(team, other.id, EDDIE, 'editor')
    const client = clientOf(team)
    const inOther = { orgId: team.orgId, projectId: other.id }
    await client.call('specs.phases.create', { params: inOther, body: { name: 'Launch' } })
    await client.call('specs.workItems.create', { params: inOther, body: { title: 'Take the money' } })
    await client.call('specs.workItems.addDependency', { params: { orgId: team.orgId, key: 'SHOP-2' }, body: { waitsFor: 'SHOP-1' } })

    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, list, row(victor, 'SHOP-2'))
    await link(victor, 'SHOP-2').click()
    await expect(ready(victor, 'SHOP-2')).toContainText('What task 2 is for.')
    await expect(sheet(victor).locator('select, textarea, input, [contenteditable="true"], [data-item-edit], [data-item-field-open], [data-item-add-field]')).toHaveCount(0)
    await sheet(victor).locator('[data-item-menu]').click()
    await expect(victor.locator('[data-page-bar-entries]')).toBeVisible()
    await expect(victor.locator('[data-item-cancel], [data-item-delete], [data-urgent-fix-open], [data-request-ask]')).toHaveCount(0)
    await victor.keyboard.press('Escape')
    await expect(victor.locator('[data-page-bar-entries]')).toHaveCount(0)
    await sheet(victor).locator('[data-sheet-title]').focus()
    await expectNoSeriousViolations(victor)
    await victor.keyboard.press('j')
    await expect(ready(victor, 'SHOP-3')).toBeVisible()

    // Eddie may see both projects: the item has the phases of its own, and the list behind it stays the one of the address
    const { page } = team.people[EDDIE]!
    await openShown(page, team, `${list}?sheet=item:PAY-1`, ready(page, 'PAY-1'))
    await expect(row(page, 'SHOP-1')).toBeVisible()
    await give(page, 'phase', { label: 'Launch' })
    await expect(field(page, 'phase').locator('option')).toHaveText(['Launch', en('specs.views.groups.noPhase')])
    await expect.poll(async () => (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'PAY-1' } })).phaseId).not.toBeNull()
    await closeButton(page).click()
    await link(page, 'SHOP-2').click()
    // A link in the item leads on in the sheet; Back leads to the item it was in, and then to the list
    await ready(page, 'SHOP-2').locator('[data-item-waits-for]').getByRole('link').first().click()
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === list)
    await page.goBack()
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)

    const email = newAddress('ada')
    const invited = await client.call('specs.guests.invite', { params: { orgId: team.orgId, projectId }, body: { email, wholeProject: true, role: 'editor', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
    if (invited.result !== 'invited') throw new Error('was a guest already')
    const guest = await newGuest(browser, email)
    await signInNew(guest.page, email, '/account')
    await guest.page.goto(invited.acceptUrl)
    signedInNow(guest)
    await guest.page.locator('[data-guest-open]').click()
    await expect(guest.page.locator('[data-guest-open]')).toHaveCount(0)
    await guest.page.goto(list)
    await link(guest.page, 'SHOP-2').click()
    await expect(ready(guest.page, 'SHOP-2')).toContainText('What task 2 is for.')
    await give(guest.page, 'priority', 'urgent')
    await expect(cell(guest.page, 'SHOP-2', 'priority')).toHaveText(en('specs.workItems.priority.urgent'))
    await expect.poll(async () => (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHOP-2' } })).priority).toBe('urgent')
    await guest.page.keyboard.press('Escape')
    await expect(sheet(guest.page)).toHaveCount(0)
    expect(guest.refused).toEqual([])
    guest.consoleGuard.allow(/status of 404/)
    await guest.page.goto(`${list}?sheet=item:PAY-1`)
    await expect(sheet(guest.page)).toContainText(en('specs.sheet.missing'))
    await expect(sheet(guest.page)).not.toContainText('Take the money')
    await expect(row(guest.page, 'SHOP-1')).toBeVisible()
  })

  test('its own address is the page as before, with the way to the list; a reload and a second tab show the same; it is deleted in the sheet; the first and the last', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, item } = await shop(await specsTeam(browser, TEAM), 4)
    const { page } = team.owner
    await page.setViewportSize({ width: 1280, height: 800 })
    const path = (key: string) => specsPaths.item(team.orgSlug, 'SHOP', key)
    await openShown(page, team, path('SHOP-2'), page.locator('[data-work-item="SHOP-2"]'))
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.locator('main h1')).toContainText('Task 2 of the shop')
    // The same functions on the page and in the sheet, by their names and in the same order
    const names = (at: Locator) => at.locator('button, select, textarea, input:not([type="hidden"]), a[href], summary').evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0).map((one) => {
      const field = one as HTMLInputElement
      return `${one.tagName} ${one.getAttribute('aria-label') ?? field.labels?.[0]?.textContent ?? one.textContent ?? ''}`.trim()
    }))
    // The tests of its line come after the item itself
    await expect(page.locator('[data-work-item="SHOP-2"] .item-chip')).toBeVisible()
    await expect(page.locator('[data-work-item="SHOP-2"] .item-chip[data-waiting]')).toHaveCount(0)
    const onPage = await names(page.locator('[data-work-item="SHOP-2"]'))
    expect(onPage.length).toBeGreaterThan(5)
    const entries = async (at: Locator | Page) => {
      await at.locator('[data-item-menu], [data-page-bar-menu]').click()
      const all = await page.locator('[data-page-bar-entries] [role="menuitem"]').allTextContents()
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-page-bar-entries]')).toHaveCount(0)
      return all
    }
    const inMenu = await entries(page)
    await inItemMenu(page, '[data-item-in-list]')
    await expect(ready(page, 'SHOP-2')).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === list && url.search === '?sheet=item:SHOP-2')
    await expect.poll(() => names(page.locator('[data-work-item="SHOP-2"]'))).toEqual(onPage)
    // The page has the way to the list in its menu beside them, and on a narrow screen its search and the agent
    expect(inMenu).toEqual(expect.arrayContaining(await entries(sheet(page))))
    await reloadShown(page, team, ready(page, 'SHOP-2'))

    // The first has nothing before it, the last nothing after it, and the keys do nothing there
    const neighbour = (side: 'before' | 'after') => sheet(page).locator(`[data-sheet-neighbour="${side}"]`)
    // The item can be there before its list: until then it has no neighbours
    await expect(neighbour('before').and(page.locator(':not([aria-disabled="true"])'))).toBeVisible()
    await sheet(page).locator('[data-sheet-title]').focus()
    await page.keyboard.press('k')
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await expect(neighbour('before')).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('k')
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await link(page, 'SHOP-4').click()
    await expect(ready(page, 'SHOP-4')).toBeVisible()
    await expect(neighbour('after')).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('j')
    await expect(ready(page, 'SHOP-4')).toBeVisible()
    await expect(page.locator('[data-views-failure]')).toHaveCount(0)

    // Canceled and taken back
    await inItemMenu(sheet(page), '[data-item-cancel]')
    await expect(sheet(page).locator('[data-item-canceled]')).toBeVisible()
    await expect.poll(async () => (await item('SHOP-4')).status).toBe('canceled')
    await sheet(page).locator('[data-item-restore]').click()
    await expect(sheet(page).locator('[data-item-canceled]')).toHaveCount(0)
    // Deleted, with words in the comment: they go with it, and nothing asks for them
    await comment(page).fill('Never mind')
    await inItemMenu(sheet(page), '[data-item-delete]')
    const dialog = page.locator('[data-settings-dialog="delete-item"]')
    await expect(dialog).toContainText('SHOP-4')
    await dialog.getByRole('button', { name: en('specs.workItems.page.deleteItem') }).click()
    await expect(sheet(page)).toHaveCount(0)
    await expect(asks(page)).toHaveCount(0)
    await expect(row(page, 'SHOP-4')).toHaveCount(0)
    await expect(row(page, 'SHOP-3')).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === list && url.search === '')
    // The place of the person is the row that took its place
    await expect(row(page, 'SHOP-3').locator(':focus')).toHaveCount(1)
  })

  test('the whole item fits: 1280 and 1440, zoomed, dark, and on a phone, where it is a page; with the keyboard alone', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const { team, list, change, item } = await shop(await specsTeam(browser, TEAM), 5)
    await change('SHOP-2', { title: 'Aquitelangewortohneleerzeichendamitesumbrechenmuss und noch ein paar Wörter dahinter', description: { purpose: `${'https://shop.example/a/very/long/address/'.repeat(6)}\n\n${'Words. '.repeat(80)}` } })
    const { page } = team.people[EDDIE]!
    /** Nothing in the item is wider than it. (The title's button reaches six pixels into the edge of the sheet, for its frame.) */
    const wider = () => ready(page, 'SHOP-2').evaluate((at) => {
      const right = at.getBoundingClientRect().right + 7
      return [...at.querySelectorAll<HTMLElement>('*')].filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().right > right && !one.closest('.sr-only, [data-item-scrolls]')).map((one) => `${one.tagName}.${one.className}`.slice(0, 80)).slice(0, 5)
    })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [640, 400], [390, 844], [320, 640]] as const) {
        await page.setViewportSize({ width, height })
        await openShown(page, team, `${list}?sheet=item:SHOP-2`, ready(page, 'SHOP-2'))
        expect(await wider(), `${colorScheme}, ${width} wide`).toEqual([])
        expect(await sideways(page), `sideways at ${width}`).toBeLessThanOrEqual(0)
        if (width === 1440 || width === 390) await expectNoSeriousViolations(page)
      }
    }
    // A phone: the list opens it as a page, and it is changed and closed there
    await page.setViewportSize({ width: 390, height: 844 })
    await openShown(page, team, list, page.locator('[data-work-item-title]').first())
    const opener = page.getByRole('link', { name: /Task 3 of the shop/ }).or(link(page, 'SHOP-3')).first()
    await opener.click()
    await expect(ready(page, 'SHOP-3')).toBeVisible()
    await expect(sheet(page)).toHaveAttribute('data-sheet-place', 'page')
    await give(page, 'status', 'in_progress')
    await expect.poll(async () => (await item('SHOP-3')).status).toBe('in_progress')
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)

    // The whole walk with the keyboard: the row, the state, the next one, a comment, and back at its row
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ colorScheme: 'light' })
    await openShown(page, team, list, row(page, 'SHOP-1'))
    /** The key and the title are one cell of the list, after the one with the box. */
    const name = row(page, 'SHOP-1').locator('[data-list-stop$=":1"]')
    await name.focus()
    await page.keyboard.press('Enter')
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    for (let n = 0; n < 40; n++) {
      if (await field(page, 'status').evaluate((at) => at === document.activeElement)) break
      await page.keyboard.press('Tab')
    }
    await expect(field(page, 'status')).toBeFocused()
    // Safari opens a list with Enter and Space, not with an arrow key. In Firefox an arrow key chooses the next one without opening it
    for (const key of (await drawsItsList(field(page, 'status'))) ? ['Enter', 'ArrowDown', 'Enter'] : ['ArrowDown']) await page.keyboard.press(key)
    await expect.poll(async () => (await item('SHOP-1')).status).toBe('ready')
    await expect(cell(page, 'SHOP-1', 'status')).toHaveText(en('specs.workItems.status.ready'))
    await expect(field(page, 'status')).toBeFocused()
    for (let n = 0; n < 60; n++) {
      if (await comment(page).evaluate((at) => at === document.activeElement)) break
      await page.keyboard.press('Tab')
    }
    await expect(comment(page)).toBeFocused()
    await page.keyboard.type('Just a jolly comment')
    await expect(ready(page, 'SHOP-1')).toBeVisible()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(sheet(page).locator('[data-item-comment]')).toContainText('Just a jolly comment')
    await expect(comment(page)).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(name).toBeFocused()
  })

  test('@speed what the row knows is there at once and the rest soon after; answers of three seconds show a waiting state, and a double press does it once', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, item } = await shop(await specsTeam(browser, TEAM), 12)
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, list, row(page, 'SHOP-9'))
    /** From the press until the title and the state are there, and until all is; in ms. */
    const press = async (key: string) => {
      await page.evaluate((one) => {
        const seen = { row: -1, all: -1 }
        ;(window as unknown as { __item: typeof seen }).__item = seen
        document.addEventListener('click', () => {
          const from = performance.now()
          const look = () => {
            const at = document.querySelector(`[data-side-sheet="item:${one}"] [data-item-sheet-text]`)
            if (seen.row < 0 && at?.querySelector('[data-item-sheet-title], [data-item-title]') && at.closest('[data-side-sheet]')?.querySelector('.item-state')) seen.row = performance.now() - from
            if (at?.getAttribute('data-item-sheet-text') === 'ready' && at.textContent?.includes('works')) seen.all = performance.now() - from
            else requestAnimationFrame(look)
          }
          look()
        }, { capture: true, once: true })
      }, key)
      await link(page, key).click()
      await expect(ready(page, key)).toContainText(`Part ${key.slice(5)} works`)
      const measured = await page.waitForFunction(() => { const { __item: at } = window as unknown as { __item: { row: number; all: number } }; return at.all >= 0 && at })
      return measured.jsonValue() as Promise<{ row: number; all: number }>
    }
    const seen: { row: number; all: number }[] = []
    for (const key of ['SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5', 'SHOP-6', 'SHOP-7', 'SHOP-8']) seen.push(await press(key))
    const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!
    const [first, all] = [middle(seen.map((one) => one.row)), middle(seen.map((one) => one.all))]
    test.info().annotations.push({ type: 'press', description: `what the row knows ${Math.round(first)} ms, everything ${Math.round(all)} ms (${seen.map((one) => `${Math.round(one.row)}/${Math.round(one.all)}`).join(', ')})` })
    expect(first).toBeGreaterThanOrEqual(0)
    if (await budgetCounts(page)) {
      expect(first).toBeLessThan(200)
      expect(all).toBeLessThan(600)
    }
    // Looked at before: it is there at once, whole
    expect(await (async () => { await link(page, 'SHOP-2').click(); return ready(page, 'SHOP-2').textContent({ timeout: 1_000 }) })()).toContain('Part 2 works')
    await closeButton(page).click()

    const slow = /\/api\/v1\/orgs\/[^/]+\/work-items\//
    const sent: string[] = []
    await page.route(slow, async (route) => {
      if (route.request().method() !== 'GET') sent.push(`${route.request().method()} ${new URL(route.request().url()).pathname.split('/work-items/')[1]}`)
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue().catch(() => {})
    })
    await link(page, 'SHOP-11').dblclick()
    await expect(sheet(page).locator('[data-item-sheet-text]')).toHaveAttribute('aria-busy', 'true')
    await expect(sheet(page).locator('[data-item-sheet-title]')).toContainText('Task 11 of the shop')
    await expect(ready(page, 'SHOP-11')).toContainText('Part 11 works')
    await expect(sheet(page).locator('[data-item-sheet-text]')).not.toHaveAttribute('aria-busy', 'true')
    await comment(page).fill('Once')
    await comment(page).locator('xpath=ancestor::form').getByRole('button').last().dblclick()
    await expect(sheet(page).locator('[data-item-comment]')).toHaveCount(1)
    await sheet(page).locator('[data-item-menu]').click()
    await page.locator('[data-item-cancel]').dblclick()
    await expect(sheet(page).locator('[data-item-canceled]')).toBeVisible()
    expect(sent).toEqual(['POST SHOP-11/comments', 'POST SHOP-11/cancel'])
    expect((await item('SHOP-11')).status).toBe('canceled')
  })
})
