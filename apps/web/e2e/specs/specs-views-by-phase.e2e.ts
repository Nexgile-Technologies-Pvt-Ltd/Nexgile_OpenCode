/**
 * WRK-4 (#1891): the work items By phase, beside specs-views.e2e.ts.
 *
 * - The normal way: five items are written under a phase one after the other, two are moved, one is finished, the phase is folded.
 * - An item goes to another phase by dragging, with its menu and with Alt and an arrow: the same result, and one press takes it back.
 * - Finished phases are one grey line; the current phase stands first; the counts and last days are those of the phases' dialog.
 * - Filters that hide a phase's items say so in its heading; what is found in a finished phase is in sight.
 * - A field is text until it is pressed; fields are added; the table is one press away; a saved view of before opens as it was.
 * - A Viewer folds and opens, and changes nothing. Two people move one item at once. A move that fails goes back with its reason.
 * - No phases, one, forty, one without items, one that is late; slow answers; a reload and a second tab.
 * - The keyboard alone; 1440, 1280, zoomed, 390 and 320 pixels, light and dark; axe finds nothing serious; a thumb meets every button.
 */
import type { Locator, Page } from '@playwright/test'
import type { CreateWorkItemBody, WorkItemDetail, WorkItemPhase } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { dragInSteps } from './support/drag.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

/** A day counted from today, as the API takes it, and as a heading says it. */
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
/** The year only when it is not the one of the reader's day (`today`). */
const said = (at: string, today = day(0)) => new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', timeZone: 'UTC', ...(at.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) }).format(new Date(`${at}T00:00:00Z`))

const list = (page: Page) => page.locator('[data-work-list]')
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const cell = (page: Page, key: string, column: string) => row(page, key).locator(`[data-cell="${column}"]`)
const fold = (page: Page, id: string) => page.locator(`[data-list-fold="${id}"]`)
const newIn = (page: Page, id: string) => page.locator(`[data-list-new="${id}"]`)
const title = (page: Page) => page.locator('[data-list-new-title]')
const moved = (page: Page) => page.locator('[data-list-said="moved"]')
const undo = (page: Page) => page.locator('[data-list-undo]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** The list as a person reads it: each heading, with the keys of the items under it. */
const seen = (page: Page): Promise<string[]> =>
  page.locator('[data-list-group], [data-work-item-row]').evaluateAll((lines) => {
    const out: string[] = []
    for (const line of lines as HTMLElement[]) {
      if (line.dataset.workItemRow) out.push(`${out.pop() ?? ''} ${line.dataset.workItemRow}`)
      else out.push(`${line.querySelector('.work-name')!.textContent}:`)
    }
    return out
  })
/** The words of a heading, without its button. */
const about = (page: Page, id: string) => page.locator(`[data-list-group="${id}"] [data-group-about]`)

async function shop(team: SpecsTeam, key = 'SHOP') {
  const project = await createProject(team, { name: 'Web shop', key })
  for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const at = { ...org, projectId: project.id }
  const get = (item: string): Promise<WorkItemDetail> => client.call('specs.workItems.get', { params: { ...org, key: item } })
  return {
    team, client, org, at, get, project,
    path: `${specsPaths.project(team.orgSlug, key)}/items`,
    phase: (name: string, startDate?: string, targetDate?: string): Promise<WorkItemPhase> => client.call('specs.phases.create', { params: at, body: { name, ...(startDate ? { startDate } : {}), ...(targetDate ? { targetDate } : {}) } }),
    phases: async () => (await client.call('specs.phases.list', { params: at })).items,
    make: (body: CreateWorkItemBody): Promise<WorkItemDetail> => client.call('specs.workItems.create', { params: at, body }),
    change: async (item: string, body: Record<string, unknown>) => client.call('specs.workItems.update', { params: { ...org, key: item }, body: { version: (await get(item)).version, ...body } }),
    phaseOf: async (item: string) => (await get(item)).phaseId ?? null,
  }
}

/** Foundation is finished, Saved baskets is the current phase, Payments comes later, and one item has no phase. */
async function threePhases(team: SpecsTeam) {
  const all = await shop(team)
  const foundation = await all.phase('Foundation', day(-40), day(-16))
  const payments = await all.phase('Payments', day(20), day(40))
  const baskets = await all.phase('Saved baskets', day(-10), day(19))
  for (const name of ['Set up the shop', 'Choose the database']) await all.change((await all.make({ title: name, phaseId: foundation.id })).key, { status: 'done' })
  // SHOP-3 to SHOP-6, SHOP-7 and SHOP-8, SHOP-9
  for (const name of ['Table for saved baskets', 'Merge the older basket at sign-in', 'Say when a price has changed', 'Send the email after 83 days']) await all.make({ title: name, phaseId: baskets.id, status: 'ready' })
  for (const name of ['Total is wrong with two codes', 'Pay again after a failed card']) await all.make({ title: name, phaseId: payments.id, status: 'backlog' })
  await all.make({ title: 'Ask the bank for a test account' })
  return { ...all, foundation, payments, baskets }
}

test.describe('the work items by phase', () => {
  test('the normal way: five items are written under a phase, two are moved, one is finished, the phase is folded', async ({ browser, page, specsTeam }) => {
    const all = await shop(await specsTeam(browser, []))
    const [first, second] = [await all.phase('Saved baskets', day(-3), day(19)), await all.phase('Payments', day(20), day(40))]
    await openShown(page, all.team, all.path, list(page))
    // The first view, with nothing in the address; phases stand there also without items
    await expect(page.locator('[data-view-select]')).toHaveText(en('specs.views.builtIns.phase'))
    expect(new URL(page.url()).search).toBe('')
    expect(await seen(page)).toEqual(['Saved baskets:', 'Payments:'])
    await expect(about(page, first.id)).toHaveText(`to ${said(day(19))}, no items yet`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('specs.menu.place.work'))
    await expect(page.getByRole('heading', { level: 2, name: /^Saved baskets/ })).toBeVisible()

    // Every group has a line for a new item: its name says of which
    await expect(newIn(page, first.id)).toHaveAccessibleName('New item: Saved baskets')
    // Enter saves one and starts the next, also while the one before is on its way
    await newIn(page, first.id).click()
    await expect(title(page)).toHaveAccessibleName('Title of the new item: Saved baskets')
    for (const name of ['Table for saved baskets', 'Merge the older basket', 'Say when a price has changed', 'Send the email', 'Clear baskets']) {
      await title(page).fill(name)
      await title(page).press('Enter')
      await expect(title(page)).toHaveValue('')
      await expect(title(page)).toBeFocused()
    }
    await expect.poll(() => seen(page)).toEqual(['Saved baskets: SHOP-1 SHOP-2 SHOP-3 SHOP-4 SHOP-5', 'Payments:'])
    await expect(row(page, 'SHOP-2').locator('[data-work-item-title]')).toContainText('Merge the older basket')
    await expect(about(page, first.id)).toHaveText(`to ${said(day(19))}, 0 of 5 done`)
    // Escape closes the field and leaves nothing behind
    await title(page).press('Escape')
    await expect(title(page)).toHaveCount(0)
    await expect(newIn(page, first.id)).toBeVisible()

    // Two are moved
    for (const key of ['SHOP-4', 'SHOP-5']) {
      await dragInSteps(page, row(page, key).locator('.work-key'), page.locator(`[data-list-group="${second.id}"]`))
      await expect(moved(page)).toContainText(en('specs.views.list.moved', { key, name: 'Payments' }))
    }
    expect(await seen(page)).toEqual(['Saved baskets: SHOP-1 SHOP-2 SHOP-3', 'Payments: SHOP-4 SHOP-5'])
    expect(await all.phaseOf('SHOP-4')).toBe(second.id)

    // One is finished: its field is text, and pressing it opens the choice in its place
    const status = cell(page, 'SHOP-1', 'status')
    await expect(status.locator('select')).toHaveCount(0)
    await status.click()
    await status.locator('select').selectOption('done')
    await expect(status.locator('select')).toHaveCount(0)
    await expect(status).toHaveText(en('specs.workItems.status.done'))
    await expect(about(page, first.id)).toHaveText(`to ${said(day(19))}, 1 of 3 done`)
    expect((await all.get('SHOP-1')).status).toBe('done')

    // Folded, also after a reload and in a second tab
    await fold(page, first.id).click()
    expect(await seen(page)).toEqual(['Saved baskets:', 'Payments: SHOP-4 SHOP-5'])
    await expect(fold(page, first.id)).toHaveAttribute('aria-expanded', 'false')
    await reloadShown(page, all.team, row(page, 'SHOP-4'))
    expect(await seen(page)).toEqual(['Saved baskets:', 'Payments: SHOP-4 SHOP-5'])
    const second_ = await page.context().newPage()
    await openShown(second_, all.team, page.url(), row(second_, 'SHOP-4'))
    expect(await seen(second_)).toEqual(['Saved baskets:', 'Payments: SHOP-4 SHOP-5'])
    await second_.close()
  })

  test('the current phase stands first, the finished one is one grey line; the headings say what the phases\' dialog says', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, []))
    await all.change('SHOP-3', { status: 'done' })
    await all.change('SHOP-4', { status: 'done' })
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    expect(await seen(page)).toEqual(['Foundation:', 'Saved baskets: SHOP-3 SHOP-4 SHOP-5 SHOP-6', 'Payments: SHOP-7 SHOP-8', `${en('specs.views.groups.noPhase')}: SHOP-9`])
    const phases = await all.phases()
    const finishedOn = phases.find((p) => p.name === 'Foundation')!.finishedAt!
    await expect(page.locator(`[data-list-group="${all.foundation.id}"]`)).toContainText(`Foundation, finished on ${said(finishedOn.slice(0, 10))}, 2 items`)
    await expect(about(page, all.baskets.id)).toHaveText(`to ${said(day(19))}, 2 of 4 done`)
    await expect(about(page, all.payments.id)).toHaveText(`to ${said(day(40))}, 0 of 2 done`)
    await expect(about(page, '∅')).toHaveText(en('specs.views.groupCount_one', { count: 1 }))

    // The dialog of the phases has the same numbers and days
    await page.locator(`[data-list-group="${all.baskets.id}"] [data-row-menu]`).click()
    await page.locator('[data-row-action="phases"]').click()
    await expect(page.locator(`[data-phase-counts="${all.baskets.id}"]`)).toHaveText('4 items, 2 of 4 done')
    await expect(page.locator(`[data-phase-target="${all.baskets.id}"]`)).toHaveValue(day(19))
    await expect(page.locator(`[data-phase-counts="${all.foundation.id}"]`)).toHaveText('2 items, 2 of 2 done')
    // Another last day there is in the heading without a reload
    await page.locator(`[data-phase-target="${all.baskets.id}"]`).fill(day(-1))
    await page.locator(`[data-phase-target="${all.baskets.id}"]`).blur()
    await expect(about(page, all.baskets.id)).toHaveText(`was due on ${said(day(-1))}, 2 of 4 done`)
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-phase-counts]')).toHaveCount(0)

    // Show opens the finished phase, a second press folds it
    await fold(page, all.foundation.id).click()
    await expect(row(page, 'SHOP-1')).toBeVisible()
    await expect(row(page, 'SHOP-1').locator('.work-title')).toHaveCSS('font-weight', '400')
    await fold(page, all.foundation.id).click()
    await expect(row(page, 'SHOP-1')).toHaveCount(0)

    // When the last item of the current phase is done, the next one takes its place and it folds, for everyone who looks
    await all.change('SHOP-5', { status: 'done' })
    await all.change('SHOP-6', { status: 'done' })
    await expect(page.locator('[data-list-finished="2"]')).toContainText('2 finished phases, 6 items')
    expect(await seen(page)).toEqual(['Payments: SHOP-7 SHOP-8', `${en('specs.views.groups.noPhase')}: SHOP-9`])
    await fold(page, 'finished').click()
    expect(await seen(page)).toEqual(['Foundation:', 'Saved baskets:', 'Payments: SHOP-7 SHOP-8', `${en('specs.views.groups.noPhase')}: SHOP-9`])
    await expect(page.getByRole('heading', { level: 3, name: /^Foundation/ })).toBeVisible()
  })

  test('by dragging, with the menu and with the keys: the same result, taken back with one press', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, []))
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    const before = ['Foundation:', 'Saved baskets: SHOP-3 SHOP-4 SHOP-5 SHOP-6', 'Payments: SHOP-7 SHOP-8', 'No phase: SHOP-9']
    const after = ['Foundation:', 'Saved baskets: SHOP-3 SHOP-5 SHOP-6', 'Payments: SHOP-4 SHOP-7 SHOP-8', 'No phase: SHOP-9']
    expect(await seen(page)).toEqual(before)
    const ways: [string, () => Promise<void>][] = [
      ['dragged onto a row of the phase', () => dragInSteps(page, row(page, 'SHOP-4').locator('.work-key'), row(page, 'SHOP-8').locator('.work-key'))],
      ['with the menu', async () => {
        await row(page, 'SHOP-4').hover()
        await row(page, 'SHOP-4').locator('[data-row-menu]').click()
        await page.locator('[data-row-action="move-phase"]').click()
        await page.locator('[data-move-phase]').selectOption({ label: 'Payments' })
        await page.locator('[data-move-phase-submit]').click()
      }],
      ['with the keys', async () => {
        await row(page, 'SHOP-4').locator('[data-list-stop$=":1"]').focus()
        await page.keyboard.press('Alt+ArrowDown')
      }],
    ]
    for (const [how, move] of ways) {
      await move()
      await expect(moved(page), how).toContainText('Moved SHOP-4 to Payments.')
      expect(await seen(page), how).toEqual(after)
      expect(await all.phaseOf('SHOP-4'), how).toBe(all.payments.id)
      await expect(about(page, all.payments.id), how).toHaveText(`to ${said(day(40))}, 0 of 3 done`)
      if (how === 'with the keys') await expect(row(page, 'SHOP-4').locator('[data-list-stop$=":1"]')).toBeFocused()
      await undo(page).click()
      await expect.poll(() => seen(page), how).toEqual(before)
      await expect.poll(() => all.phaseOf('SHOP-4'), how).toBe(all.baskets.id)
      await expect(moved(page), how).toHaveCount(0)
      await expect(about(page, all.payments.id), how).toHaveText(`to ${said(day(40))}, 0 of 2 done`)
    }
    // Into the folded, finished phase with the keys: the focus is on its heading, and the phase is not finished any more
    await row(page, 'SHOP-3').locator('[data-list-stop$=":1"]').focus()
    await page.keyboard.press('Alt+ArrowUp')
    await expect(moved(page)).toContainText('Moved SHOP-3 to Foundation.')
    expect(await all.phaseOf('SHOP-3')).toBe(all.foundation.id)
    await expect(about(page, all.foundation.id)).toHaveText(`was due on ${said(day(-16))}, 2 of 3 done`)
    await undo(page).click()
    await expect.poll(() => all.phaseOf('SHOP-3')).toBe(all.baskets.id)
    await expect.poll(() => seen(page)).toEqual(before)
    // Out of every phase, onto the place for a new item: every line of a group takes it
    await page.setViewportSize({ width: 1280, height: 1000 })
    await dragInSteps(page, row(page, 'SHOP-3').locator('.work-key'), page.locator('[data-list-new-row="∅"]'))
    await expect(moved(page)).toContainText('Moved SHOP-3 to No phase.')
    expect(await all.phaseOf('SHOP-3')).toBeNull()
    // Where it is already nothing happens, and a press on the row still opens the item
    await dragInSteps(page, row(page, 'SHOP-7').locator('.work-key'), row(page, 'SHOP-8').locator('.work-key'))
    await expect(moved(page)).toContainText('SHOP-3')
    expect(new URL(page.url()).search).not.toContain('SHOP-7')
    await row(page, 'SHOP-7').locator('.work-title').click()
    await expect(page.locator('[data-work-item="SHOP-7"]')).toBeVisible()
    await expect(row(page, 'SHOP-7')).toHaveAttribute('data-shown', 'true')
  })

  test('a double click on Move and on Undo does each of them once, and presses nothing that has moved there', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, []))
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    const before = await seen(page)
    // What is pressed on the page, also what stands there when the dialog and the message are gone
    await page.evaluate(() => {
      const pressed: string[] = []
      Object.assign(window, { pressed })
      document.addEventListener('click', (event) => pressed.push((event.target as Element).closest('button, a')?.textContent?.trim() ?? ''), true)
    })
    const pressed = () => page.evaluate(() => (window as unknown as { pressed: string[] }).pressed.splice(0))
    for (const key of ['SHOP-4', 'SHOP-5']) {
      await row(page, key).hover()
      await row(page, key).locator('[data-row-menu]').click()
      await page.locator('[data-row-action="move-phase"]').click()
      await page.locator('[data-move-phase]').selectOption({ label: 'No phase' })
      await pressed()
      await page.locator('[data-move-phase-submit]').dblclick()
      await expect(moved(page)).toContainText(`Moved ${key} to No phase.`)
      expect(new Set(await pressed())).toEqual(new Set([en('specs.views.board.move')]))
      await undo(page).dblclick()
      await expect.poll(() => seen(page)).toEqual(before)
      expect(await pressed()).toEqual([en('specs.views.list.undo')])
      await expect(title(page)).toHaveCount(0)
      await expect(fold(page, all.payments.id)).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator('[data-work-item]')).toHaveCount(0)
      await expect.poll(() => all.phaseOf(key)).toBe(all.baskets.id)
    }
    // Somebody who means it clicks there, and the field opens
    await newIn(page, '∅').click()
    await expect(title(page)).toBeFocused()
  })

  test("today is the reader's: somebody whose day is not the one in UTC finds the phase of their own day first, and nothing late a day too early", async ({ browser, specsTeam }) => {
    const all = await shop(await specsTeam(browser, [TEAM[1]!]))
    // a day ahead (UTC+14) from 10:00 UTC, a day behind (UTC-11) before 11:00
    const timezoneId = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago'
    const theirs = new Intl.DateTimeFormat('en-CA', { timeZone: timezoneId, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const isAhead = theirs > day(0)
    const [earlier, later] = isAhead ? [day(0), theirs] : [theirs, day(0)]
    // Written with the later one on top, so that only today's date can bring the earlier one before it
    const baskets = await all.phase('Baskets', earlier, earlier)
    const payments = await all.phase('Payments', later, later)
    await all.make({ title: 'Table for saved baskets', phaseId: baskets.id, dueDate: earlier })
    await all.make({ title: 'Pay again after a failed card', phaseId: payments.id, dueDate: later })
    const context = await browser.newContext({ storageState: await all.team.people[VICTOR]!.page.context().storageState(), timezoneId })
    const page = await context.newPage()
    await openShown(page, all.team, all.path, row(page, isAhead ? 'SHOP-2' : 'SHOP-1'))
    const first = isAhead ? 'Payments:' : 'Baskets:'
    expect((await seen(page))[0]).toContain(first)
    await expect(page.locator('[data-phase-late]')).toHaveText(isAhead ? [en('specs.views.list.wasDue', { day: said(earlier, theirs) })] : [])
    if (isAhead) await expect(row(page, 'SHOP-1').locator('[data-attention="overdue"]')).toBeVisible()
    else await expect(page.locator('[data-attention="overdue"]')).toHaveCount(0)
    // The line on the roadmap stands on the same day
    await openShown(page, all.team, `${all.path}/roadmap`, page.locator('[data-roadmap-today-line]').first())
    await expect(page.locator('[data-roadmap-today-line]').first()).toHaveAttribute('data-roadmap-today-line', theirs)
    await context.close()
  })

  test('what a row shows: quiet fields, a chip only when somebody has to look, an agent at work; fields are added and belong to the view', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, [TEAM[0]!]))
    const eddie = userIdOf(all.team, EDDIE)
    await all.change('SHOP-3', { status: 'blocked', blockedReason: 'No key for the bank' })
    await all.change('SHOP-4', { dueDate: day(-2), assigneeId: eddie, priority: 'high' })
    await all.change('SHOP-5', { dueDate: day(3) })
    await all.client.call('specs.workItems.addDependency', { params: { ...all.org, key: 'SHOP-6' }, body: { waitsFor: 'SHOP-5' } })
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    await expect(list(page).locator('select, input:not([type="checkbox"])')).toHaveCount(0)
    await expect(row(page, 'SHOP-3').locator('[data-attention="blocked"]')).toHaveText(en('specs.workItems.status.blocked'))
    await expect(row(page, 'SHOP-3').locator('[data-attention="blocked"]')).toHaveAttribute('title', 'No key for the bank')
    await expect(row(page, 'SHOP-4').locator('[data-attention="overdue"]')).toHaveText(en('specs.views.list.overdue'))
    await expect(row(page, 'SHOP-6').locator('[data-attention="waits"]')).toHaveText(en('specs.views.list.waitsFor', { key: 'SHOP-5' }))
    await expect(row(page, 'SHOP-5').locator('[data-attention]')).toHaveCount(0)
    await expect(cell(page, 'SHOP-4', 'assignee')).toContainText('Eddie Editor')
    await expect(cell(page, 'SHOP-4', 'priority')).toHaveText(en('specs.workItems.priority.high'))

    // Escape in a field changes nothing and keeps the page as it is
    await cell(page, 'SHOP-5', 'assignee').click()
    // The list of the browser is open: the focus is on the control or on its first choice
    await expect(cell(page, 'SHOP-5', 'assignee').locator('select:focus, option:focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(cell(page, 'SHOP-5', 'assignee').locator('select')).toHaveCount(0)
    await cell(page, 'SHOP-5', 'assignee').click()
    await cell(page, 'SHOP-5', 'assignee').locator('select').selectOption(eddie)
    await expect(cell(page, 'SHOP-5', 'assignee')).toContainText('Eddie Editor')
    await expect.poll(async () => (await all.get('SHOP-5')).assigneeId).toBe(eddie)

    // Fields are added; the choice is saved with the view
    await page.locator('[data-view-options] summary').click()
    await page.locator('[data-column-toggle="due"]').check()
    await page.locator('[data-column-toggle="priority"]').uncheck()
    await page.keyboard.press('Escape')
    await expect(cell(page, 'SHOP-5', 'due')).toBeVisible()
    await expect(cell(page, 'SHOP-5', 'priority')).toHaveCount(0)
    await page.locator('[data-page-bar-menu]').click()
    await page.locator('[data-view-save-as]').click()
    await page.getByRole('dialog').getByRole('textbox').fill('With days')
    await page.getByRole('dialog').locator('button[type="submit"]').click()
    await expect(page.locator('[data-view-select]')).toHaveText('With days')
    // the address names the view some 30 ms after the page does; a load before that opens the list by phase
    await expect(page).toHaveURL(/[?&]view=/)
    await reloadShown(page, all.team, row(page, 'SHOP-5'))
    await expect(cell(page, 'SHOP-5', 'due')).toBeVisible()
    await expect(cell(page, 'SHOP-5', 'priority')).toHaveCount(0)
    expect(await seen(page)).toEqual(['Foundation:', 'Saved baskets: SHOP-3 SHOP-4 SHOP-5 SHOP-6', 'Payments: SHOP-7 SHOP-8', 'No phase: SHOP-9'])
    await expect(page.locator('[data-view-save]')).toHaveCount(0)
    // What is folded in the view stays so: after a reload, and beside a second view
    await fold(page, all.payments.id).click()
    await fold(page, all.foundation.id).click()
    await reloadShown(page, all.team, row(page, 'SHOP-1'))
    expect(await seen(page)).toEqual(['Foundation: SHOP-1 SHOP-2', 'Saved baskets: SHOP-3 SHOP-4 SHOP-5 SHOP-6', 'Payments:', 'No phase: SHOP-9'])
    await page.locator('[data-view-select]').click()
    await page.getByRole('menuitemradio', { name: en('specs.views.builtIns.phase') }).click()
    await expect(row(page, 'SHOP-7')).toBeVisible()
    await expect(row(page, 'SHOP-1')).toHaveCount(0)
  })

  test('filters: a heading says how many they hide, also all of a phase; what is found in a finished phase is in sight', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, []))
    await openShown(page, all.team, `${all.path}?status=ready`, row(page, 'SHOP-5'))
    // A link that only filters opens by phase too
    expect(await seen(page)).toEqual(['Foundation:', 'Saved baskets: SHOP-3 SHOP-4 SHOP-5 SHOP-6', 'Payments:'])
    await expect(page.locator(`[data-list-group="${all.payments.id}"] [data-hidden-by-filter]`)).toHaveText('2 hidden by the filter')
    await expect(page.locator(`[data-list-group="${all.baskets.id}"] [data-hidden-by-filter]`)).toHaveCount(0)
    await page.locator('[data-filter="q"]').fill('price')
    await expect(page.locator(`[data-list-group="${all.baskets.id}"] [data-hidden-by-filter]`)).toHaveText('3 hidden by the filter')
    expect(await seen(page)).toEqual(['Foundation:', 'Saved baskets: SHOP-5', 'Payments:'])
    await page.locator('[data-clear-filters]').click()
    await expect(row(page, 'SHOP-9')).toBeVisible()
    await page.locator('[data-filter="q"]').fill('database')
    await expect.poll(() => seen(page)).toEqual(['Foundation: SHOP-2', 'Saved baskets:', 'Payments:'])
    await page.locator('[data-filter="q"]').fill('nothing has these words')
    await expect.poll(() => seen(page)).toEqual(['Foundation:', 'Saved baskets:', 'Payments:'])
    await expect(page.locator(`[data-list-group="${all.baskets.id}"] [data-hidden-by-filter]`)).toHaveText('4 hidden by the filter')
    // A new item that the filters leave out is named, with the way to it
    await newIn(page, all.baskets.id).click()
    await title(page).fill('Clear baskets after 90 days')
    await title(page).press('Enter')
    await expect(page.locator('[data-list-said="made"]')).toContainText(en('specs.views.list.madeOutOfSight', { key: 'SHOP-10' }))
    await page.locator('[data-list-said="made"] a').click()
    await expect(page.locator('[data-work-item="SHOP-10"]')).toBeVisible()
    expect(await all.phaseOf('SHOP-10')).toBe(all.baskets.id)
  })

  test('the table is one press away and one press back; by person, state and requirement; a saved view of before opens as it was', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, [TEAM[0]!]))
    const spec = await createSpec(all.team, all.project.id, { name: 'Saved basket', type: 'feature' })
    await all.make({ title: 'Say which basket was kept', specId: spec.id })
    await all.change('SHOP-3', { assigneeId: userIdOf(all.team, EDDIE) })
    const saved = await all.client.call('specs.views.create', { params: all.at, body: { name: 'Ready by title', kind: 'table', query: { status: ['ready'], sort: ['-title'] }, layout: { columns: [{ id: 'key' }, { id: 'title' }, { id: 'phase' }], groupBy: null }, shared: false } } as never)
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    const keysOf = () => page.locator('[data-work-item-row]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.workItemRow))
    await page.locator('[data-view-look="table"]').click()
    await expect(list(page)).toHaveCount(0)
    await expect(page.locator('[data-view-select]')).toHaveText(en('specs.views.builtIns.all'))
    await expect.poll(keysOf).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5', 'SHOP-6', 'SHOP-7', 'SHOP-8', 'SHOP-9', 'SHOP-10'])
    await page.locator('[data-view-look="list"]').click()
    await expect(list(page)).toHaveAttribute('data-work-list', 'phase')
    await expect(page.locator('[data-view-select]')).toHaveText(en('specs.views.builtIns.phase'))

    const by = async (group: string) => {
      await page.locator('[data-view-options] summary').click()
      await page.locator('[data-group-by]').selectOption(group)
      await page.keyboard.press('Escape')
      await expect(list(page)).toHaveAttribute('data-work-list', group)
      await expect(row(page, 'SHOP-3')).toBeVisible()
      return seen(page)
    }
    expect(await by('assignee')).toEqual(['Eddie Editor: SHOP-3', `${en('specs.workItems.unassigned')}: SHOP-1 SHOP-2 SHOP-4 SHOP-5 SHOP-6 SHOP-7 SHOP-8 SHOP-9 SHOP-10`])
    // The same component: an item goes to another person by dragging
    await dragInSteps(page, row(page, 'SHOP-4').locator('.work-key'), row(page, 'SHOP-3').locator('.work-key'))
    await expect(moved(page)).toContainText('Moved SHOP-4 to Eddie Editor.')
    expect((await all.get('SHOP-4')).assigneeId).toBe(userIdOf(all.team, EDDIE))
    expect(await by('status')).toEqual(expect.arrayContaining(['Ready: SHOP-3 SHOP-4 SHOP-5 SHOP-6', 'Done: SHOP-1 SHOP-2']))
    expect((await by('spec')).find((g) => g.startsWith('Saved basket'))).toBe('Saved basket: SHOP-10')
    // A new item under a requirement belongs to it
    await newIn(page, spec.id).click()
    await title(page).fill('Merge both baskets')
    await title(page).press('Enter')
    await expect(row(page, 'SHOP-11')).toBeVisible()
    expect((await all.get('SHOP-11')).specId).toBe(spec.id)

    // The saved view of before: the same items in the same order, as the table with its three columns
    await page.locator('[data-view-select]').click()
    await page.getByRole('menuitemradio', { name: 'Ready by title' }).click()
    await expect(list(page)).toHaveCount(0)
    await expect.poll(keysOf).toEqual(['SHOP-3', 'SHOP-6', 'SHOP-5', 'SHOP-4'])
    expect(new URL(page.url()).search).toContain((saved as { id: string }).id)
    await expect(page.locator('[role="columnheader"]')).toHaveCount(4)
  })

  test('a Viewer folds and opens, and has nothing to change; two people move the same item at once', async ({ browser, page, specsTeam, consoleGuard }) => {
    const all = await threePhases(await specsTeam(browser, TEAM))
    const victor = all.team.people[VICTOR]!.page
    await openShown(victor, all.team, all.path, row(victor, 'SHOP-5'))
    await fold(victor, all.baskets.id).click()
    await expect(row(victor, 'SHOP-5')).toHaveCount(0)
    await fold(victor, all.foundation.id).click()
    await expect(row(victor, 'SHOP-1')).toBeVisible()
    await expect(victor.locator('[data-list-new], [data-select-row], [data-editable], [data-new-item-open]')).toHaveCount(0)
    await dragInSteps(victor, row(victor, 'SHOP-7').locator('.work-key'), victor.locator(`[data-list-group="${all.baskets.id}"]`))
    await expect(victor.locator('[data-drag-overlay]')).toHaveCount(0)
    expect(await all.phaseOf('SHOP-7')).toBe(all.payments.id)
    await row(victor, 'SHOP-8').locator('[data-row-menu]').click()
    await expect(victor.locator('[data-row-action="move-phase"]')).toHaveCount(0)
    await victor.keyboard.press('Escape')
    await row(victor, 'SHOP-8').locator('.work-title').click()
    await expect(victor.locator('[data-work-item="SHOP-8"]')).toBeVisible()

    // Two people at once: one move is stored, the other person is told, and both lists show the same
    consoleGuard.allow(/409/)
    const eddie = all.team.people[EDDIE]!
    eddie.consoleGuard.allow(/409/)
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    await openShown(eddie.page, all.team, all.path, row(eddie.page, 'SHOP-5'))
    let release = () => {}
    const both = new Promise<void>((resolve) => (release = resolve))
    for (const one of [page, eddie.page]) await one.route(/\/work-items\/SHOP-5(\?|$)/, async (route) => {
      if (route.request().method() === 'PATCH') await both
      await route.continue()
    })
    await dragInSteps(page, row(page, 'SHOP-5').locator('.work-key'), page.locator(`[data-list-group="${all.payments.id}"]`))
    await dragInSteps(eddie.page, row(eddie.page, 'SHOP-5').locator('.work-key'), eddie.page.locator('[data-list-group="∅"]'))
    release()
    await expect.poll(async () => JSON.stringify(await seen(page)) === JSON.stringify(await seen(eddie.page))).toBe(true)
    const stored = await all.phaseOf('SHOP-5')
    expect([all.payments.id, null]).toContain(stored)
    const winner = stored === null ? eddie.page : page
    const loser = stored === null ? page : eddie.page
    await expect(moved(winner)).toContainText('SHOP-5')
    await expect(moved(loser)).toHaveCount(0)
    await expect(loser.locator('[data-views-failure]')).toContainText('SHOP-5')
    expect((await seen(page)).find((g) => g.includes('SHOP-5'))!.startsWith(stored === null ? 'No phase' : 'Payments')).toBe(true)
  })

  test('a move and a new item that fail say why and can be tried again; answers of three seconds show that they wait, and a second press does nothing', async ({ browser, page, specsTeam, consoleGuard }) => {
    const all = await threePhases(await specsTeam(browser, []))
    consoleGuard.allow(/503/)
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    let mode: 'down' | 'slow' | 'as it is' = 'down'
    let writes = 0
    await page.route(/\/api\/v1\/.*work-items/, async (route) => {
      if (!['PATCH', 'POST'].includes(route.request().method())) return route.continue()
      writes++
      if (mode === 'down') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x' } }) })
      if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue()
    })
    const before = await seen(page)
    await dragInSteps(page, row(page, 'SHOP-5').locator('.work-key'), page.locator(`[data-list-group="${all.payments.id}"]`))
    await expect(page.locator('[data-views-failure]')).toContainText(en('specs.views.errors.notSaved'))
    expect(await seen(page)).toEqual(before)
    await expect(moved(page)).toHaveCount(0)
    await newIn(page, all.payments.id).click()
    await title(page).fill('Test slow payments')
    await title(page).press('Enter')
    const refused = page.locator('[data-list-written="refused"]')
    await expect(refused).toContainText('Test slow payments')
    await expect(refused.getByRole('alert')).not.toBeEmpty()
    // What was written is not lost; two presses on Try again make one item
    mode = 'slow'
    writes = 0
    await refused.locator('[data-list-written-again]').click()
    await expect(page.locator('[data-list-written="waits"]')).toContainText('Test slow payments')
    await expect(page.locator('[data-list-written-again]')).toHaveCount(0)
    await expect(row(page, 'SHOP-10')).toBeVisible({ timeout: 10_000 })
    expect(writes).toBe(1)
    await expect(title(page)).toHaveCount(0)
    // The move waits: it stands in its new place, says that it is saved, and cannot be moved a second time
    writes = 0
    await dragInSteps(page, row(page, 'SHOP-5').locator('.work-key'), page.locator(`[data-list-group="${all.payments.id}"]`))
    await expect(row(page, 'SHOP-5')).toHaveAttribute('aria-busy', 'true')
    expect((await seen(page)).find((g) => g.startsWith('Payments'))).toContain('SHOP-5')
    await dragInSteps(page, row(page, 'SHOP-5').locator('.work-key'), page.locator('[data-list-group="∅"]'))
    await expect(moved(page)).toContainText('Moved SHOP-5 to Payments.', { timeout: 10_000 })
    expect(writes).toBe(1)
    expect(await all.phaseOf('SHOP-5')).toBe(all.payments.id)
    // Reloaded in the middle of a move: the list shows what is stored
    await dragInSteps(page, row(page, 'SHOP-6').locator('.work-key'), page.locator(`[data-list-group="${all.payments.id}"]`))
    await reloadShown(page, all.team, row(page, 'SHOP-3'))
    const stored = await all.phaseOf('SHOP-6')
    expect((await seen(page)).find((g) => g.includes('SHOP-6'))!.startsWith(stored === all.payments.id ? 'Payments' : 'Saved baskets')).toBe(true)
  })

  test('a phase that somebody deletes while another writes an item in it: the words stay, and become an item without a phase', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, [TEAM[0]!]))
    const eddie = all.team.people[EDDIE]!.page
    all.team.people[EDDIE]!.consoleGuard.allow(/status of (400|404|409|422)/)
    await openShown(eddie, all.team, all.path, list(eddie))
    await newIn(eddie, all.payments.id).click()
    await title(eddie).fill('Pay by inv')
    await all.client.call('specs.phases.delete', { params: { ...all.org, phaseId: all.payments.id } })
    await expect(eddie.locator(`[data-list-group="${all.payments.id}"]`)).toHaveCount(0)
    // Whoever writes goes on writing, and reads what became of the phase
    await expect(title(eddie)).toHaveValue('Pay by inv')
    await expect(title(eddie)).toBeFocused()
    await expect(eddie.locator('[data-list-new-elsewhere]')).toHaveText(en('specs.views.list.newElsewhere'))
    await eddie.keyboard.type('oice')
    await eddie.keyboard.press('Enter')
    await expect(list(eddie).locator('[data-work-item-title]', { hasText: 'Pay by invoice' })).toBeVisible()
    await expect(title(eddie)).toHaveValue('')
    await expect(eddie.locator('[data-list-new-elsewhere]')).toHaveCount(0)
    const { items } = await all.client.call('specs.workItems.list', { params: all.at, query: {} })
    expect(items.find((item) => item.title === 'Pay by invoice')?.phaseId ?? null).toBeNull()

    // Deleted in the moment of the press: the server refuses it, and one press makes the item without the phase
    await newIn(eddie, all.baskets.id).click()
    await title(eddie).fill('Say when a basket is old')
    await eddie.route(/\/events(\?|$)/, (route) => route.abort())
    await eddie.route(/\/work-items$/, async (route) => {
      if (route.request().method() === 'POST') await all.client.call('specs.phases.delete', { params: { ...all.org, phaseId: all.baskets.id } }).catch(() => undefined)
      await route.continue()
    })
    await title(eddie).press('Enter')
    await expect(eddie.locator('[data-list-written="refused"]')).toContainText('Say when a basket is old')
    await expect(eddie.locator(`[data-list-group="${all.baskets.id}"]`)).toHaveCount(0)
    await eddie.locator('[data-list-written-again]').click()
    await expect(list(eddie).locator('[data-work-item-title]', { hasText: 'Say when a basket is old' })).toBeVisible()
    await expect(eddie.locator('[data-list-written]')).toHaveCount(0)
  })

  test('several at once: chosen in two phases, moved with the bar, and the whole group with the menu of its heading', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, []))
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    await row(page, 'SHOP-3').hover()
    await page.locator('[data-select-row="SHOP-3"]').click()
    await page.locator('[data-select-row="SHOP-9"]').click()
    await expect(page.locator('[data-bulk-bar]')).toBeVisible()
    await page.locator('[data-bulk-field="phase"]').selectOption({ label: 'Payments' })
    await page.locator('[data-bulk-apply]').click()
    await expect.poll(() => seen(page)).toEqual(['Foundation:', 'Saved baskets: SHOP-4 SHOP-5 SHOP-6', 'Payments: SHOP-3 SHOP-7 SHOP-8 SHOP-9'])
    await expect(about(page, all.payments.id)).toHaveText(`to ${said(day(40))}, 0 of 4 done`)
    await page.locator(`[data-list-group="${all.baskets.id}"] [data-row-menu]`).click()
    await page.locator('[data-row-action="choose-all"]').click()
    await expect(page.locator('[data-work-item-row][aria-selected="true"]')).toHaveCount(3)
    await page.keyboard.press('Escape')
  })

  test('without phases it is the plain list, which offers to make them; one, without items, late; forty of them', async ({ browser, page, specsTeam }) => {
    const team = await specsTeam(browser, [])
    const all = await shop(team)
    await openShown(page, team, all.path, page.locator('[data-work-item-views]'))
    // Nothing at all: the page says what this place is for, and offers the first item (HLP-3)
    await expect(page.locator('[data-place-empty="items"] [data-new-item-open]')).toBeVisible()
    await expect(page.locator('[data-work-list]')).toHaveCount(0)
    await all.make({ title: 'Table for saved baskets' })
    await expect(row(page, 'SHOP-1')).toBeVisible()
    await expect(page.locator('[data-list-group]')).toHaveCount(0)
    await expect(page.locator('[data-offer-phases]')).toContainText(en('specs.views.list.offerPhases'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-make-phases]').click()
    await page.locator('[data-new-phase-name]').fill('Saved baskets')
    await page.locator('[data-new-phase-target]').fill(day(-3))
    await page.locator('[data-new-phase-add]').click()
    await expect(page.locator('[data-phase-row]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    const [one] = await all.phases()
    await expect.poll(() => seen(page)).toEqual(['Saved baskets:', 'No phase: SHOP-1'])
    await expect(page.locator('[data-offer-phases]')).toHaveCount(0)
    await expect(about(page, one!.id)).toHaveText(`was due on ${said(day(-3))}, no items yet`)
    await expect(about(page, one!.id).locator('[data-phase-late]')).toBeVisible()

    // Forty phases, a third of them finished
    const many = await shop(team, 'MANY')
    const ids: string[] = []
    for (let n = 1; n <= 40; n++) ids.push((await many.phase(`Phase ${n}`, day(n * 7 - 105), day(n * 7 - 99))).id)
    for (let n = 0; n < 40; n++) {
      const made = await many.make({ title: `Work of phase ${n + 1}`, phaseId: ids[n]! })
      if (n < 13) await many.change(made.key, { status: 'done' })
    }
    await openShown(page, team, many.path, row(page, 'MANY-14'))
    await expect(page.locator('[data-list-finished="13"]')).toContainText('13 finished phases, 13 items')
    const groups = await seen(page)
    expect(groups).toHaveLength(27)
    // The phase of today stands first, although two before it are not finished
    expect(groups[0]).toBe('Phase 15: MANY-15')
    expect(groups.slice(1, 4)).toEqual(['Phase 14: MANY-14', 'Phase 16: MANY-16', 'Phase 17: MANY-17'])
    // The rows of a phase further down are read when it comes into sight
    await page.locator(`[data-list-group="${ids[39]!}"]`).scrollIntoViewIfNeeded()
    await expect(row(page, 'MANY-40')).toBeVisible()
  })

  test('the keyboard alone: one Tab stop, folding with the arrows, a field, a choice, a new item', async ({ browser, page, specsTeam }) => {
    const all = await threePhases(await specsTeam(browser, []))
    await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
    await expect(list(page).locator('[tabindex="0"]')).toHaveCount(1)
    await page.locator('[data-view-look]').focus()
    await page.keyboard.press('Tab')
    const focused = () => page.evaluate(() => (document.activeElement?.closest('[data-list-group]') as HTMLElement | null)?.querySelector('.work-name')?.textContent ?? (document.activeElement?.closest('[data-work-item-row]') as HTMLElement | null)?.dataset.workItemRow ?? '')
    expect(await focused()).toBe('Foundation')
    await page.keyboard.press('ArrowRight')
    await expect(row(page, 'SHOP-1')).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await expect(row(page, 'SHOP-1')).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    expect(await focused()).toBe('SHOP-3')
    // Left goes to the heading, Enter folds it and opens it
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowLeft')
    expect(await focused()).toBe('Saved baskets')
    await page.keyboard.press('Enter')
    await expect(row(page, 'SHOP-3')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(row(page, 'SHOP-3')).toBeVisible()
    // The status of an item
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator(':focus')).toHaveAttribute('data-cell', 'status')
    await page.keyboard.press('F2')
    await expect(cell(page, 'SHOP-3', 'status').locator('select:focus, option:focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.locator(':focus')).toHaveAttribute('data-cell', 'status')
    // Space chooses, Escape lets go
    await page.keyboard.press('Space')
    await expect(row(page, 'SHOP-3')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(row(page, 'SHOP-3')).toHaveAttribute('aria-selected', 'false')
    // Enter on the title opens the item; closed again, the focus is back in its row
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-work-item="SHOP-3"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-work-item="SHOP-3"]')).toHaveCount(0)
    expect(await focused()).toBe('SHOP-3')
    // On its box as well, where the arrows lead to from a heading: Enter opens, only Space chooses
    await page.keyboard.press('Home')
    await expect(page.locator(':focus').locator('[data-select-row="SHOP-3"]')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-work-item="SHOP-3"]')).toBeVisible()
    await expect(row(page, 'SHOP-3')).toHaveAttribute('aria-selected', 'false')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-work-item="SHOP-3"]')).toHaveCount(0)
    expect(await focused()).toBe('SHOP-3')
    // A new item at the end of the phase, and back out of the field
    for (let n = 0; n < 4; n++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(title(page)).toBeFocused()
    await page.keyboard.type('Clear baskets after 90 days')
    await page.keyboard.press('Enter')
    await expect(row(page, 'SHOP-10')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator(':focus')).toHaveText(en('specs.workItems.new.title'))
  })

  test('it fits at 1440, 1280, zoomed, 390 and 320 pixels, light and dark; a thumb meets every button; axe finds nothing serious', async ({ browser, page, specsTeam }) => {
    // ten pages, each looked at by axe
    test.setTimeout(240_000)
    const all = await threePhases(await specsTeam(browser, [TEAM[0]!]))
    await all.change('SHOP-4', { dueDate: day(-2), assigneeId: userIdOf(all.team, EDDIE), priority: 'high', title: 'Merge the older basket at sign-in, also when the customer signs in on three devices at the same time and has another basket on each of them' })
    await all.change('SHOP-3', { status: 'blocked', blockedReason: 'No key for the bank' })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 700]] as const) {
        await page.setViewportSize({ width, height })
        await openShown(page, all.team, all.path, row(page, 'SHOP-5'))
        const where = `${scheme}, ${width} px`
        expect(await sideways(page), where).toBe(0)
        // Nothing overlaps: the parts of a row stand beside or under each other
        const overlaps = await row(page, 'SHOP-4').evaluate((element) => {
          const boxes = [...element.querySelectorAll('.work-link > *, .work-chip, .work-field, .work-menu')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0)
          let found = 0
          for (const [n, a] of boxes.entries()) for (const b of boxes.slice(n + 1)) if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) found++
          return found
        })
        expect(overlaps, where).toBe(0)
        await expect(row(page, 'SHOP-4').locator('[data-attention="overdue"]'), where).toBeVisible()
        await expectNoSeriousViolations(page)
      }
    }
    // A finger: every control of the page is at least 24 px, and those of the list 40
    const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const thumb = await phone.newPage()
    await openShown(thumb, all.team, all.path, row(thumb, 'SHOP-5'))
    const small = await list(thumb).evaluate((element) =>
      [...element.querySelectorAll<HTMLElement>('button, input, .work-field[data-editable]')].flatMap((control) => {
        const box = (control.matches('input') ? control.closest('.work-choose')! : control).getBoundingClientRect()
        return box.width > 0 && (box.height < 39.5 || box.width < 39.5) ? [`${control.className || control.tagName} ${Math.round(box.width)}x${Math.round(box.height)}`] : []
      }))
    expect(small).toEqual([])
    // Moved with the menu, because a finger that drags scrolls the page
    await row(thumb, 'SHOP-5').locator('[data-row-menu]').tap()
    await thumb.locator('[data-row-action="move-phase"]').tap()
    await thumb.locator('[data-move-phase]').selectOption({ label: 'Payments' })
    await thumb.locator('[data-move-phase-submit]').tap()
    await expect(moved(thumb)).toContainText('Moved SHOP-5 to Payments.')
    expect(await sideways(thumb)).toBe(0)
    await phone.close()
  })
})
