/**
 * WRK-2 (#1882): a work item says first what has to be done, and its fields stand at the right, in the sheet
 * beside a list and on its own page. The sheet itself and what it shares with the list: `specs-item-sheet.e2e.ts`.
 *
 * - The normal way: read it, change the person and the phase, add a criterion, write a comment. Title, purpose and five criteria are
 *   seen without scrolling at 1440 × 900; above the criteria is less than 220 pixels; an item with four values shows four fields.
 * - Every field and every link of before can be given, changed and taken away, with at most two presses.
 * - An empty item says so and lets the agent propose criteria. Long texts are folded. Sections without anything are not there.
 * - The state is in the line above, with the next states first; Blocked asks for the reason; a project's own states have their names.
 * - A Viewer has text. A ticket's fields lead to the ticket.
 * - An address that names a shared chat opens its section.
 * - One section that cannot be read says so and the others are there; a change shows at once, and one that is refused is named.
 * - 1440, 1280, zoomed, 390 and 320 pixels, dark, the keyboard alone; the order for a screen reader; axe finds nothing serious.
 */
import type { Page } from '@playwright/test'
import type { CreateWorkItemBody, WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { addToItem, chooseIn, drawsItsList, inItemMenu, itemField, itemRow, itemRows, setItemField, shownDay } from './support/item-screen.ts'
import { sharedChat, systemSql } from './support/shared-chats.ts'
import { editorSpec, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const PURPOSE = 'A customer who signs in on a second device finds both baskets in one. Nothing that was put in is lost.'
const FIVE = ['Every item of both baskets is there', 'The higher number wins when an item is in both', 'A merge that fails keeps the basket of this device', 'It takes less than a second', 'The customer is told once']

const sheet = (page: Page) => page.locator('[data-side-sheet]')
const itemOf = (page: Page, key: string) => page.locator(`[data-work-item="${key}"]`)
const section = (page: Page, name: string) => page.locator(`[data-item-section="${name}"]`)
const fold = (page: Page, name: string) => page.locator(`[data-item-fold="${name}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

interface Shop {
  team: SpecsTeam
  projectId: string
  list: string
  path(key: string): string
  make(body: CreateWorkItemBody): Promise<WorkItemDetail>
  item(key: string): Promise<WorkItemDetail>
  change(key: string, body: Record<string, unknown>): Promise<WorkItemDetail>
}

async function shop(team: SpecsTeam): Promise<Shop> {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const item: Shop['item'] = (key) => client.call('specs.workItems.get', { params: { orgId: team.orgId, key } })
  return {
    team, projectId: project.id, list: `${specsPaths.project(team.orgSlug, 'SHOP')}/items`, path: (key) => specsPaths.item(team.orgSlug, 'SHOP', key), item,
    make: (body) => client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body }),
    change: async (key, body) => client.call('specs.workItems.update', { params: { orgId: team.orgId, key }, body: { version: (await item(key)).version, ...body } }),
  }
}

/** Answers the read of an item with something more in it, as if the platform had it. */
async function withMore(page: Page, key: string, more: Record<string, unknown>): Promise<void> {
  await page.route(new RegExp(`/work-items/${key}$`), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...((await answer.json()) as object), ...more } })
  })
}

test.describe('a work item says first what has to be done', () => {
  test('the normal way, in the sheet and on the page: it is read without scrolling, the person and the phase change, a criterion and a comment are added', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, projectId, list, path, make, item } = await shop(await specsTeam(browser, TEAM))
    const client = clientOf(team)
    const phases = []
    for (const name of ['Saved baskets', 'Payments']) phases.push(await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId }, body: { name } }))
    await make({ title: 'Table for saved baskets', status: 'done' })
    await make({ title: 'Merge the older basket at sign-in', status: 'in_progress', priority: 'high', assigneeId: team.owner.userId, phaseId: phases[0]!.id, description: { purpose: PURPOSE, acceptance: FIVE, outOfScope: 'merging wish lists' } })
    await client.call('specs.workItems.addDependency', { params: { orgId: team.orgId, key: 'SHOP-2' }, body: { waitsFor: 'SHOP-1' } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    const places = [['sheet', `${list}?sheet=item:SHOP-2`], ['page', path('SHOP-2')]] as const
    for (const [place, address] of places) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await openShown(page, team, address, itemOf(page, 'SHOP-2'))
        const criteria = section(page, 'acceptance').locator('[data-item-line]')
        await expect(criteria.locator('.item-line-text')).toHaveText(FIVE)
        // Without scrolling: the title, the purpose and all five
        for (const one of [page.locator('[data-item-title]'), page.getByText(PURPOSE), criteria.last(), page.getByText('Not part of this: merging wish lists')]) await expect(one).toBeInViewport({ ratio: 1 })
        const above = await section(page, 'acceptance').evaluate((at) => at.getBoundingClientRect().top - at.closest('[data-work-item]')!.getBoundingClientRect().top)
        test.info().annotations.push({ type: `above the criteria, ${place}`, description: `${Math.round(above)} px` })
        expect(above, `above the criteria on the ${place}`).toBeLessThan(220)
        // Four values, four fields, and none that says "None"
        expect(await itemRows(page)).toEqual(['assignee', 'priority', 'phase', 'waitsFor'])
        await expect(itemRow(page, 'waitsFor')).toContainText('SHOP-1 Table for saved baskets, Done')
        const column = await page.locator('.item-side').evaluate((at) => {
          const style = getComputedStyle(at)
          return at.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd)
        })
        expect(column).toBeGreaterThanOrEqual(186)
        await expectNoSeriousViolations(page)
      }
      await page.emulateMedia({ colorScheme: 'light' })
    }

    // The person and the phase, on the page: a press and a choice each. Stored without a button
    await chooseIn(itemField(page, 'assignee'), en('specs.workItems.fields.me', { name: 'Eddie Editor' }))
    await expect.poll(async () => (await item('SHOP-2')).assigneeId).toBe(userIdOf(team, EDDIE))
    await chooseIn(itemField(page, 'phase'), 'Payments')
    await expect.poll(async () => (await item('SHOP-2')).phaseId).toBe(phases[1]!.id)
    // A criterion: the pen, a line at the end, Save
    await section(page, 'acceptance').locator('[data-item-edit]').click()
    const lines = section(page, 'acceptance').locator('textarea')
    await expect(lines).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type('\nThe old basket is empty')
    await section(page, 'acceptance').getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await expect(section(page, 'acceptance').locator('[data-item-line] .item-line-text')).toHaveText([...FIVE, 'The old basket is empty'])
    await expect(section(page, 'acceptance').locator('[data-item-edit]')).toBeFocused()
    // A comment: the box is one line until somebody writes
    const box = page.locator('[data-item-comment-input]')
    const low = (await box.boundingBox())!.height
    await box.fill('What happens with an item that is no longer sold?\n\nKeep it, **greyed** out.')
    expect((await box.boundingBox())!.height).toBeGreaterThan(low)
    await page.getByRole('button', { name: en('specs.workItems.page.postComment') }).click()
    const said = page.locator('[data-item-comment]')
    await expect(said).toHaveCount(1)
    await expect(said).toContainText('Eddie Editor')
    await expect(said.locator('strong')).toHaveText('greyed')
    await expect(box).toHaveValue('')
    // The same after a reload and in a second tab, there in the sheet
    await reloadShown(page, team, itemOf(page, 'SHOP-2'))
    const second = await team.people[EDDIE]!.context.newPage()
    await second.setViewportSize({ width: 1440, height: 900 })
    await openShown(second, team, `${list}?sheet=item:SHOP-2`, itemOf(second, 'SHOP-2'))
    for (const at of [page, second]) {
      await expect(section(at, 'acceptance').locator('[data-item-line]')).toHaveCount(6)
      await expect(itemField(at, 'phase')).toHaveValue(phases[1]!.id)
      await expect(at.locator('[data-item-comment]')).toHaveCount(1)
    }
    await second.close()
  })

  test('every field, link and section of before can be given, changed and taken away', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'SHOP')
    await seedDocument(team, target.documents.requirements!, ['# Requirements Document', '', '## Introduction', '', 'Baskets.', '', '## Requirements', '', '### Requirement 1: Save it', '', '**User Story:** As a customer, I want this, so that it works.', '', '#### Acceptance Criteria', '', '1. THE SYSTEM SHALL keep the basket', '2. THE SYSTEM SHALL keep it for 90 days', ''].join('\n'))
    const client = clientOf(team)
    const at = { orgId: team.orgId, projectId: target.project.id }
    const phase = await client.call('specs.phases.create', { params: at, body: { name: 'Launch' } })
    for (const title of ['Alone', 'The first one', 'The whole']) await client.call('specs.workItems.create', { params: at, body: { title, description: { purpose: 'It is needed.', acceptance: ['It works'] } } })
    const item = (key = 'SHOP-1') => client.call('specs.workItems.get', { params: { orgId: team.orgId, key } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-1'), itemOf(page, 'SHOP-1'))
    expect(await itemRows(page)).toEqual([])
    for (const none of ['[data-item-rests-on]', '[data-item-code]', '[data-item-fold="attachments"]', '[data-item-fold="mentions"]', '[data-item-fold="chats"]', '[data-item-fold="requests"]']) await expect(page.locator(none)).toHaveCount(0)

    const due = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10)
    const values: Array<[string, string | { label: string }, () => Promise<unknown>, unknown]> = [
      ['assignee', team.owner.userId, async () => (await item()).assigneeId, team.owner.userId],
      ['priority', 'high', async () => (await item()).priority, 'high'],
      ['phase', { label: 'Launch' }, async () => (await item()).phaseId, phase.id],
      ['type', 'bug', async () => (await item()).type, 'bug'],
      ['startDate', '2026-12-29', async () => (await item()).startDate, '2026-12-29'],
      ['dueDate', due, async () => (await item()).dueDate, due],
      ['labels', 'checkout, mobile', async () => (await item()).labels.map((label) => label.name).sort(), ['checkout', 'mobile']],
      ['parent', 'shop-3', async () => (await item()).parentKey, 'SHOP-3'],
    ]
    for (const [name, value, read, stored] of values) {
      await setItemField(page, name, value)
      await expect.poll(read, name).toEqual(stored)
      await expect(itemRow(page, name)).toHaveCount(1)
    }
    await expect(itemRow(page, 'dueDate')).toContainText(shownDay(due))
    await expect(itemRow(page, 'parent').getByRole('link')).toHaveText('SHOP-3')
    // What it waits for: with its state, and taken off again
    await addToItem(page, 'waitsFor')
    await expect(page.locator('[data-item-add-dependency]')).toBeFocused()
    await page.keyboard.type('shop-2')
    await page.keyboard.press('Enter')
    await expect(itemRow(page, 'waitsFor')).toContainText('SHOP-2')
    await expect(page.locator('[data-item-add-dependency]')).toHaveCount(0)
    await expect.poll(async () => (await item('SHOP-2')).blocks.map((one) => one.key)).toEqual(['SHOP-1'])
    expect(await itemRows(page)).toEqual(['assignee', 'priority', 'phase', 'waitsFor', 'startDate', 'dueDate', 'labels', 'type', 'parent'])
    await expectNoSeriousViolations(page)

    // What it rests on: requirements, a document, a web address
    const rests = page.locator('[data-item-rests-on]')
    await addToItem(page, 'requirementIds')
    await expect(itemField(page, 'requirementIds')).toBeFocused()
    await page.keyboard.type('1.1, 1.2')
    await page.keyboard.press('Enter')
    await expect(rests.locator('[data-item-requirements]')).toContainText('1.1, 1.2')
    await expect.poll(async () => (await item()).requirementIds).toEqual(['1.1', '1.2'])
    await addToItem(page, 'context')
    const dialog = page.locator('[data-settings-dialog="item-context"]')
    await expect(dialog).toBeVisible()
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-context-result]').first().click()
    await dialog.locator('[data-context-confirm]').click()
    await expect(dialog).toHaveCount(0)
    await expect(rests.locator('[data-context-kind="document"]')).toHaveCount(1)
    await addToItem(page, 'web')
    await expect(page.locator('[data-item-external-url]')).toBeFocused()
    await page.keyboard.type('javascript:alert(1)')
    await page.keyboard.press('Enter')
    await expect(rests.getByRole('alert')).toBeVisible()
    await page.locator('[data-item-external-url]').fill('https://shop.example.test/how-it-works')
    await page.locator('[data-item-external-title]').fill('How it works')
    await page.keyboard.press('Enter')
    const web = rests.locator('[data-item-link="external"]')
    await expect(web).toContainText('How it works')
    await expect(web.getByRole('link')).toHaveAttribute('rel', /noopener/)
    await expect(page.locator('[data-item-external-add]')).toHaveCount(0)
    // An attachment opens its section, which stays open and has its number
    await page.locator('[data-item-attach-input]').setInputFiles({ name: 'basket.txt', mimeType: 'text/plain', buffer: Buffer.from('Two apples') })
    await expect(fold(page, 'attachments')).toContainText('basket.txt', { timeout: 30_000 })
    await expect(fold(page, 'attachments').locator('[data-item-fold-count="1"]')).toBeVisible({ timeout: 30_000 })
    await reloadShown(page, team, itemOf(page, 'SHOP-1'))
    await expect(fold(page, 'attachments').getByRole('button').first()).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('basket.txt')).toBeHidden()
    await expect(rests.locator('li')).toHaveCount(3)

    // Taken away again, one after the other; the focus stays in the item
    for (const [name, empty] of [['assignee', ''], ['priority', 'none'], ['phase', ''], ['type', 'feature'], ['startDate', ''], ['dueDate', ''], ['labels', ''], ['parent', '']] as const) {
      await setItemField(page, name, empty)
      await expect(itemRow(page, name)).toHaveCount(0)
      await expect(itemOf(page, 'SHOP-1').locator(':focus')).toHaveCount(1)
    }
    await itemRow(page, 'waitsFor').getByRole('button', { name: en('specs.workItems.page.removeDependency', { key: 'SHOP-2' }) }).click()
    await expect(itemRow(page, 'waitsFor')).toHaveCount(0)
    for (let left = 3; left > 1; left--) {
      await rests.locator('[data-item-rest-off]').last().click()
      await expect(rests.locator('li')).toHaveCount(left - 1)
      await expect(page.locator('main').locator(':focus')).toHaveCount(1)
    }
    await rests.locator('[data-item-field-open="requirementIds"]').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Delete')
    await page.keyboard.press('Enter')
    await expect(rests).toHaveCount(0)
    expect(await itemRows(page)).toEqual([])
    await expect.poll(async () => { const { assigneeId, priority, phaseId, type, startDate, dueDate, labels, parentKey, waitsFor, requirementIds, links } = await item(); return { assigneeId, priority, phaseId, type, startDate, dueDate, labels, parentKey, waitsFor, requirementIds, links } })
      .toEqual({ assigneeId: null, priority: 'none', phaseId: null, type: 'feature', startDate: null, dueDate: null, labels: [], parentKey: null, waitsFor: [], requirementIds: [], links: [] })

    // The title: a press, and Escape gives up; Enter saves
    await page.locator('[data-item-field-open="title"]').click()
    await page.keyboard.type(' or not')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-item-title]')).toHaveText('Alone')
    await expect(page.locator('[data-item-field-open="title"]')).toBeFocused()
    await setItemField(page, 'title', 'Not alone')
    await expect(page.locator('main h1')).toHaveText('Not alone')
    await expect.poll(async () => (await item()).title).toBe('Not alone')
    // Emptied, it is what it was
    await page.locator('[data-item-field-open="title"]').click()
    await itemField(page, 'title').fill('')
    await itemField(page, 'title').press('Enter')
    await expect(page.locator('main h1')).toHaveText('Not alone')
    // "Not part of this" is added from the same list, and goes when it is emptied
    await addToItem(page, 'outOfScope')
    const notPart = section(page, 'outOfScope')
    await expect(notPart.locator('textarea')).toBeFocused()
    await page.keyboard.type('Wish lists')
    await notPart.getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await expect(notPart).toContainText('Not part of this: Wish lists')
    await notPart.locator('[data-item-edit]').click()
    await notPart.locator('textarea').fill('')
    await notPart.getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await expect(notPart).toHaveCount(0)
    // Its history has it all, folded
    await expect(fold(page, 'history').getByRole('button').first()).toHaveAttribute('aria-expanded', 'false')
    await fold(page, 'history').getByRole('button').first().click()
    await expect(page.locator('[data-item-history]')).toContainText('Not alone')
  })

  test('an empty item says so and lets the agent propose; 200 lines are folded; 40 criteria and a title of 200 letters are whole', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, path, make, item } = await shop(await specsTeam(browser, TEAM))
    const long = `${'Merge the older basket at sign-in '.repeat(6)}`.slice(0, 200).trim()
    await make({ title: 'Later' })
    await make({ title: long, description: { purpose: Array.from({ length: 200 }, (_, i) => (i === 150 ? '[The rules](https://shop.example.test/rules)' : `Line ${i + 1} of the text.`)).join('\n\n'), acceptance: Array.from({ length: 40 }, (_, i) => `Criterion ${i + 1} holds`) } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    // The team has no AI connection: its card would take the place of the question box
    await page.route('**/agent-readiness', (route) => route.fulfill({ json: { ready: true, reason: null, canFix: false, connection: null } }))
    await openShown(page, team, `${list}?sheet=item:SHOP-1`, itemOf(page, 'SHOP-1'))
    const text = itemOf(page, 'SHOP-1').locator('.item-text')
    await expect(text.getByRole('button')).toHaveText([en('specs.workItems.fields.sayWhat'), en('specs.workItems.fields.propose')])
    await expectNoSeriousViolations(page)
    // The agent opens with the question; the person sends it
    await page.locator('[data-item-propose]').click()
    const question = page.locator('[data-agent-drawer] textarea')
    await expect(question).toHaveValue(en('specs.workItems.fields.proposeQuestion', { key: 'SHOP-1', title: 'Later' }))
    await expect(page.locator('[data-agent-drawer]')).toContainText('SHOP-1 Later')
    await page.locator('[data-agent-drawer] [data-agent-drawer-close], [data-agent-drawer] [aria-label="' + en('specs.agent.drawer.close') + '"]').first().click()
    // The purpose: said in place
    await page.locator('[data-item-say="purpose"]').click()
    await expect(section(page, 'purpose').locator('textarea')).toBeFocused()
    await page.keyboard.type('So that nothing is lost.')
    await section(page, 'purpose').getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await expect(section(page, 'purpose').locator('[data-read-on]')).toHaveText('So that nothing is lost.')
    await expect.poll(async () => (await item('SHOP-1')).description.purpose).toBe('So that nothing is lost.')
    await expect(section(page, 'acceptance').locator('[data-item-edit]')).toBeVisible()

    await openShown(page, team, path('SHOP-2'), itemOf(page, 'SHOP-2'))
    await expect(page.locator('main h1')).toHaveText(long)
    const read = page.locator('[data-read-on]')
    await expect(read).toHaveAttribute('data-read-on', 'folded')
    const purpose = section(page, 'purpose')
    const lineHeight = await purpose.locator('[data-read-on] > div').evaluate((at) => parseFloat(getComputedStyle(at).lineHeight))
    expect((await purpose.locator('[data-read-on] > div').boundingBox())!.height).toBeLessThanOrEqual(lineHeight * 12 + 1)
    await expect(section(page, 'acceptance').locator('[data-item-line]').first()).toBeInViewport()
    await expect(section(page, 'acceptance').locator('[data-item-line]')).toHaveCount(40)
    // Whoever comes to a link in the hidden part with the keyboard sees it
    await purpose.getByRole('link', { name: 'The rules' }).focus()
    await expect(read).toHaveAttribute('data-read-on', 'open')
    await page.locator('[data-read-on-toggle]').click()
    await expect(read).toHaveAttribute('data-read-on', 'folded')
    // The browser's own search moves the page to what it found, also in the hidden part: that unfolds it, and it stays in sight
    await page.locator('main h1').scrollIntoViewIfNeeded()
    await purpose.getByText('Line 150 of the text.').evaluate((found) => { found.scrollIntoView({ block: 'center' }) })
    await expect(read).toHaveAttribute('data-read-on', 'open')
    await expect(purpose.getByText('Line 150 of the text.')).toBeInViewport()
    await expect(purpose.getByText('Line 200 of the text.')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  test('Connections stands in the line above, the search in its menu or in the header; Link something opens the form at the right', async ({ browser, specsTeam }) => {
    test.setTimeout(120_000)
    const { team, path, make } = await shop(await specsTeam(browser, TEAM))
    await make({ title: 'Nothing hangs on it', description: { acceptance: ['It is there'] } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, path('SHOP-1'), itemOf(page, 'SHOP-1'))
    const bar = page.locator('[data-page-bar]')
    await expect(bar.locator('[data-bar-action]')).toHaveText([en('specs.connections.action'), en('specs.agent.drawer.button')])
    await bar.locator('[data-page-bar-menu]').click()
    // with the depth on, the search stands in the header of the window and not twice
    const isInHeader = await isInDepth(team)
    await expect(page.locator('[data-page-bar-entries] [role="menuitem"]').first()).toBeVisible()
    await expect(page.locator('[data-page-bar-entries] [data-bar-entry="search"]')).toHaveCount(isInHeader ? 0 : 1)
    await expect(page.locator('[data-search-input]')).toHaveCount(isInHeader ? 1 : 0)
    await page.keyboard.press('Escape')
    await bar.locator('[data-connections-button]').click()
    await page.locator('[data-connections-link]').click()
    await expect(page.locator('[data-side-sheet]')).toHaveCount(0)
    await expect(page.locator('[data-context-adding] :focus')).toHaveCount(1)
    // A viewer may look, not link
    const viewer = team.people[VICTOR]!.page
    await openShown(viewer, team, path('SHOP-1'), itemOf(viewer, 'SHOP-1'))
    await viewer.locator('[data-connections-button]').click()
    await expect(viewer.locator('[data-connections-empty]')).toBeVisible()
    await expect(viewer.locator('[data-connections-link]')).toHaveCount(0)
  })

  test('QAL-1: what is built and waits to be read has no button to build it; its menu begins one more run, and an empty "Done when" is not asked for', async ({ browser, specsTeam }) => {
    test.setTimeout(120_000)
    const { team, path, make, change } = await shop(await specsTeam(browser, TEAM))
    await make({ title: 'The basket is empty after a reload', type: 'bug', status: 'in_review', description: { purpose: PURPOSE } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, path('SHOP-1'), itemOf(page, 'SHOP-1'))
    await expect(section(page, 'purpose')).toBeVisible()
    await expect(page.locator('[data-run-in-cloud]')).toHaveCount(0)
    await expect(section(page, 'acceptance')).toHaveCount(0)
    await expect(page.locator('[data-item-propose]')).toHaveCount(0)
    await expectNoSeriousViolations(page)

    // with the keyboard: the menu opens the question, and the focus comes back to the menu
    const menu = page.locator('[data-page-bar] [data-page-bar-menu]')
    await menu.focus()
    await page.keyboard.press('Enter')
    const again = page.locator('[data-page-bar-entries] [data-run-in-cloud="again"]')
    await expect(again).toHaveText(en('specs.cloudRun.button.again'))
    await again.press('Enter')
    const dialog = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(menu).toBeFocused()

    // sent back: the button is on the page again, and so is the question when it is done
    await change('SHOP-1', { status: 'in_progress' })
    await expect(page.locator('[data-run-in-cloud="run"]')).toBeVisible({ timeout: 20_000 })
    await expect(section(page, 'acceptance')).toBeVisible()
    await menu.click()
    await expect(page.locator('[data-page-bar-entries]')).toBeVisible()
    await expect(again).toHaveCount(0)
    await page.keyboard.press('Escape')

    // a viewer has neither
    const viewer = team.people[VICTOR]!.page
    await openShown(viewer, team, path('SHOP-1'), itemOf(viewer, 'SHOP-1'))
    await expect(viewer.locator('[data-run-in-cloud]')).toHaveCount(0)
    await expect(section(viewer, 'acceptance')).toHaveCount(0)
  })

  test('the state is in the line above, the next ones first; Blocked asks why; a project\'s own states; a canceled item is taken back', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, projectId, list, path, make, item } = await shop(await specsTeam(browser, TEAM))
    for (const title of ['Merge', 'Pay again']) await make({ title, status: 'in_progress', description: { purpose: PURPOSE, acceptance: FIVE } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const address of [path('SHOP-1'), `${list}?sheet=item:SHOP-1`]) {
      await openShown(page, team, address, itemOf(page, 'SHOP-1'))
      const chip = itemField(page, 'status')
      await expect(page.locator('[data-page-bar], [data-side-sheet] header').filter({ has: chip })).toHaveCount(1)
      await expect(chip.locator('option')).toHaveText(['inProgress', 'inReview', 'done', 'blocked', 'backlog', 'ready'].map((name) => en(`specs.workItems.status.${name}`)))
      if (!(await drawsItsList(chip))) {
        await expectNoSeriousViolations(page)
        continue
      }
      await chip.click()
      await expect(chip.getByRole('option').first()).toBeVisible()
      await expectNoSeriousViolations(page)
      // The keys belong to the open list: J goes to no other item, and Escape closes the list alone
      await page.keyboard.press('j')
      await page.keyboard.press('Escape')
      await expect(chip.getByRole('option').first()).toBeHidden()
      await expect(chip).toBeFocused()
      await expect(itemOf(page, 'SHOP-1')).toBeVisible()
    }
    // Blocked asks for the reason first; nothing is stored until it is given
    await setItemField(page, 'status', 'blocked')
    const why = page.locator('[data-item-blocked-form] textarea')
    await expect(why).toBeFocused()
    expect((await item('SHOP-1')).status).toBe('in_progress')
    await page.keyboard.type('Waits for the bank')
    await page.locator('[data-item-blocked-form]').getByRole('button', { name: en('specs.workItems.page.setBlocked') }).click()
    await expect(page.locator('[data-item-blocked-reason]')).toContainText('Waits for the bank')
    await expect.poll(async () => (await item('SHOP-1')).status).toBe('blocked')
    await expect(page.locator('[data-item-field="status"][data-tone="bad"]')).toBeVisible()
    await setItemField(page, 'status', 'in_progress')
    await expect(page.locator('[data-item-blocked-reason]')).toHaveCount(0)
    // Canceled: everything is text, and one button takes it back
    await inItemMenu(sheet(page), '[data-item-cancel]')
    await expect(page.locator('[data-item-canceled]')).toBeVisible()
    await expect(itemOf(page, 'SHOP-1').locator('select, [data-item-edit], [data-item-field-open], [data-item-add-field]')).toHaveCount(0)
    await expect(sheet(page).locator('span.item-state')).toHaveText(en('specs.workItems.status.canceled'))
    await page.locator('[data-item-restore]').click()
    await expect(itemField(page, 'status')).toBeVisible()

    // The project's own states, by their names
    const client = clientOf(team)
    const params = { orgId: team.orgId, projectId }
    const now = await client.call('specs.workItemStatuses.list', { params })
    const own = [['Ideas', 'backlog'], ['To do', 'ready'], ['Doing', 'in_progress'], ['Testing at the customer’s', 'in_progress'], ['Checked', 'in_review'], ['Stuck', 'blocked'], ['Shipped', 'done'], ['Dropped', 'canceled']] as const
    await client.call('specs.workItemStatuses.replace', { params, body: { revision: now.revision, statuses: own.map(([name, category], i) => ({ name, category, ...(i === 0 ? { isDefault: true } : {}) })) } })
    await openShown(page, team, path('SHOP-2'), itemOf(page, 'SHOP-2'))
    await expect(itemField(page, 'status').locator('option')).toHaveText(['Doing', 'Testing at the customer’s', 'Checked', 'Shipped', 'Stuck', 'Ideas', 'To do'])
    await chooseIn(itemField(page, 'status'), 'Testing at the customer’s')
    await expect.poll(async () => (await item('SHOP-2')).statusName).toBe('Testing at the customer’s')
    await expect(itemField(page, 'status').locator('option:checked')).toHaveText('Testing at the customer’s')
  })

  test('a Viewer reads it as text; what a ticket sets leads to the ticket; what is kept on purpose stands open, the assumptions are folded unless one is wrong', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list, path, make } = await shop(await specsTeam(browser, TEAM))
    await make({ title: 'Merge the older basket', status: 'in_progress', priority: 'high', type: 'bug', dueDate: '2027-01-09', assigneeId: userIdOf(team, EDDIE), description: { purpose: PURPOSE, acceptance: FIVE, outOfScope: 'Wish lists' } })
    const oddities = [{ number: 4, key: 'OP-4', title: 'The customer number stands after the total', verdict: 'keep', project: null }]
    const assumptions = [{ number: 2, key: 'OP-2', title: 'Baskets live for 90 days', state: 'open' }, { number: 3, key: 'OP-3', title: 'One basket for each customer', state: 'wrong' }]
    const ticket = { kind: 'jira', key: 'WEB-7', url: 'https://jira.example.test/browse/WEB-7', there: true, sets: ['title', 'purpose', 'status', 'priority', 'assignee', 'dueDate', 'labels'], sends: [], sending: false, problems: [] }

    const victor = team.people[VICTOR]!.page
    await victor.setViewportSize({ width: 1440, height: 900 })
    await withMore(victor, 'SHOP-1', { oddities, assumptions })
    for (const address of [`${list}?sheet=item:SHOP-1`, path('SHOP-1')]) {
      await openShown(victor, team, address, itemOf(victor, 'SHOP-1'))
      await expect(itemOf(victor, 'SHOP-1').locator('select, input:not([hidden]), textarea, [data-item-edit], [data-item-field-open], [data-item-add-field], [data-item-rest-off]')).toHaveCount(0)
      expect(await itemRows(victor)).toEqual(['assignee', 'priority', 'dueDate', 'type'])
      await expect(itemRow(victor, 'assignee')).toContainText('Eddie Editor')
      await itemRow(victor, 'priority').click()
      await expect(itemRow(victor, 'priority').getByRole('option')).toHaveCount(0)
      await victor.locator('[data-item-title]').click()
      await expect(itemOf(victor, 'SHOP-1').locator('input:not([hidden])')).toHaveCount(0)
      // Open, because whoever builds it must see it
      await expect(fold(victor, 'oddities').getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
      await expect(fold(victor, 'oddities')).toContainText(en('specs.workItems.fold.kept'))
      await expect(victor.getByText('The customer number stands after the total')).toBeVisible()
      await expect(fold(victor, 'assumptions').locator('[data-item-fold-count="2"]')).toBeVisible()
      // Open too, because one of them turned out to be wrong; one press folds it
      await expect(victor.getByText('One basket for each customer')).toBeVisible()
      await fold(victor, 'assumptions').getByRole('button').first().press('Enter')
      await expect(victor.getByText('Baskets live for 90 days')).toBeHidden()
      await expectNoSeriousViolations(victor)
    }
    // When none is wrong, it says how many there are and stays folded
    await withMore(victor, 'SHOP-1', { oddities, assumptions: assumptions.map((one) => ({ ...one, state: 'open' })) })
    await openShown(victor, team, path('SHOP-1'), itemOf(victor, 'SHOP-1'))
    await expect(fold(victor, 'assumptions').locator('[data-item-fold-count="2"]')).toBeVisible()
    await expect(victor.getByText('Baskets live for 90 days')).toBeHidden()
    await fold(victor, 'assumptions').getByRole('button').first().press('Enter')
    await expect(victor.getByText('Baskets live for 90 days')).toBeVisible()

    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await withMore(page, 'SHOP-1', { ticket })
    await openShown(page, team, path('SHOP-1'), itemOf(page, 'SHOP-1'))
    for (const name of ['assignee', 'priority', 'dueDate']) {
      await expect(itemField(page, name)).toHaveCount(0)
      await expect(itemRow(page, name).locator('[data-set-in-jira] a')).toHaveAttribute('href', ticket.url)
    }
    // What the ticket does not set is changed here
    await expect(itemField(page, 'type')).toBeVisible()
    await expect(page.locator('[data-item-side], .item-side').locator('[data-item-ticket]')).toContainText('WEB-7')
    await expect(page.locator('[data-item-field-open="title"], [data-item-edit="purpose"]')).toHaveCount(0)
    await expect(section(page, 'acceptance').locator('[data-item-edit]')).toBeVisible()
    await expectNoSeriousViolations(page)
    // Something went wrong with it: it stands above the title
    await page.unroute(/\/work-items\/SHOP-1$/)
    await withMore(page, 'SHOP-1', { ticket: { ...ticket, there: false } })
    await reloadShown(page, team, itemOf(page, 'SHOP-1'))
    await expect(page.locator('.item-top [data-item-ticket]')).toBeVisible()
  })

  test('its files come late: the history below them is seen first where it stays', async ({ browser, specsTeam }) => {
    const { team, path, make } = await shop(await specsTeam(browser, TEAM))
    await make({ title: 'Merge', description: { purpose: PURPOSE, acceptance: FIVE } })
    const { page } = team.people[EDDIE]!
    await openShown(page, team, path('SHOP-1'), itemOf(page, 'SHOP-1'))
    await page.locator('[data-item-attach-input]').setInputFiles({ name: 'basket.txt', mimeType: 'text/plain', buffer: Buffer.from('Two apples') })
    await expect(fold(page, 'attachments').locator('[data-item-fold-count="1"]')).toBeVisible({ timeout: 30_000 })
    await page.route(/\/work-items\/SHOP-1\/attachments|\/mentioned-in/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      await route.continue().catch(() => {})
    })
    await page.addInitScript(() => {
      const tops: number[] = []
      Object.assign(window, { historyTops: tops })
      const look = () => {
        const history = document.querySelector('[data-item-fold="history"]')
        if (history && !history.closest('[data-comes-below]')) tops.push(Math.round(history.getBoundingClientRect().top))
        requestAnimationFrame(look)
      }
      look()
    })
    await reloadShown(page, team, itemOf(page, 'SHOP-1'))
    await expect(fold(page, 'attachments')).toBeVisible()
    const seen = () => page.evaluate(() => (window as unknown as { historyTops: number[] }).historyTops)
    await expect.poll(async () => (await seen()).length, { message: 'how often the history was seen' }).toBeGreaterThan(5)
    const tops = await seen()
    expect(Math.max(...tops) - Math.min(...tops), `where the history stood: ${[...new Set(tops)].join(', ')}`).toBeLessThan(12)
  })

  test('one section fails and the others are there; a change shows at once and is stored behind it; one that is refused is named', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, path, make, item, change } = await shop(await specsTeam(browser, TEAM))
    await make({ title: 'Merge', status: 'ready', priority: 'low', description: { purpose: PURPOSE, acceptance: FIVE } })
    const { page, consoleGuard } = team.people[EDDIE]!
    consoleGuard.allow(/status of (503|409)/)
    await page.setViewportSize({ width: 1440, height: 900 })
    const refused = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.', requestId: 'x' } }) }
    const parts = /\/work-items\/SHOP-1\/(context|attachments|agent-chats?|shares|chats)|\/mentioned-in|\/agent-chat-shares/
    await page.route(parts, (route) => route.fulfill(refused))
    await openShown(page, team, path('SHOP-1'), itemOf(page, 'SHOP-1'))
    await expect(page.locator('[data-context-failed]')).toBeVisible()
    await expect(fold(page, 'attachments')).toContainText(en('specs.workItems.attachments.loadFailed'))
    await expect(section(page, 'acceptance').locator('[data-item-line]')).toHaveCount(5)
    await expect(itemField(page, 'priority')).toHaveValue('low')
    await expect(page.locator('[data-item-discussion]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.unroute(parts)
    await page.locator('[data-context-failed]').getByRole('button').click()
    await expect(page.locator('[data-context-failed]')).toHaveCount(0)
    await fold(page, 'attachments').getByRole('button', { name: en('specs.editor.attachments.retry') }).click()
    await expect(fold(page, 'attachments')).toHaveCount(0)

    // Three seconds for each answer: what was chosen is there at once, and stays
    const slow = /\/api\/v1\/orgs\/[^/]+\/work-items\//
    const sent: string[] = []
    await page.route(slow, async (route) => {
      if (route.request().method() !== 'GET') sent.push(route.request().method())
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue().catch(() => {})
    })
    await itemField(page, 'priority').selectOption('urgent')
    await expect(itemOf(page, 'SHOP-1')).toHaveAttribute('aria-busy', 'true', { timeout: 1_000 })
    await expect(itemField(page, 'priority')).toHaveValue('urgent', { timeout: 500 })
    await setItemField(page, 'type', 'bug')
    await expect(itemField(page, 'type')).toHaveValue('bug', { timeout: 500 })
    await setItemField(page, 'status', 'in_progress')
    await expect(itemField(page, 'status')).toHaveValue('in_progress', { timeout: 500 })
    // Never the old value again on the way
    const seen = await page.evaluate(() => new Promise<string[]>((done) => {
      const all = new Set<string>()
      const from = performance.now()
      const look = () => {
        all.add(['priority', 'type', 'status'].map((name) => document.querySelector<HTMLSelectElement>(`[data-item-field="${name}"]`)?.value ?? '-').join(' '))
        if (performance.now() - from > 14_000) done([...all])
        else requestAnimationFrame(look)
      }
      look()
    }))
    expect(seen).toEqual(['urgent bug in_progress'])
    await expect(itemOf(page, 'SHOP-1')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 })
    expect(sent).toEqual(['PATCH', 'PATCH', 'PATCH'])
    expect(await item('SHOP-1')).toMatchObject({ priority: 'urgent', type: 'bug', status: 'in_progress' })
    await page.unroute(slow)

    // Refused: the field shows what is stored, and the notice says what the person chose, whatever becomes of it
    await page.route(/\/work-items\/SHOP-1$/, (route) => (route.request().method() === 'PATCH' ? route.fulfill(refused) : route.fallback()))
    await itemField(page, 'priority').selectOption('high')
    const notice = page.locator('[data-item-unstored]')
    await expect(notice).toHaveText('Priority: High')
    await expect(itemField(page, 'priority')).toHaveValue('urgent')
    await setItemField(page, 'dueDate', '2027-02-01')
    await expect(notice.locator('li')).toHaveText(['Priority: High', `Due: ${'2027-02-01'}`])
    await expectNoSeriousViolations(page)
    await page.unroute(/\/work-items\/SHOP-1$/)
    await page.locator('[data-item-retry]').click()
    await expect(notice).toHaveCount(0)
    await expect.poll(async () => { const { priority, dueDate } = await item('SHOP-1'); return { priority, dueDate } }).toEqual({ priority: 'high', dueDate: '2027-02-01' })
    // Somebody else was quicker with the same text: theirs is shown, mine is kept, and I decide
    await section(page, 'purpose').locator('[data-item-edit]').click()
    await section(page, 'purpose').locator('textarea').fill('Mine')
    await change('SHOP-1', { description: { purpose: 'Theirs' } })
    await section(page, 'purpose').getByRole('button', { name: en('specs.workItems.page.save') }).click()
    await expect(page.locator('[data-item-problem="conflict"]')).toBeVisible()
    await page.locator('[data-item-reload-apply]').click()
    await expect(section(page, 'purpose')).toContainText('Mine')
    await expect.poll(async () => (await item('SHOP-1')).description.purpose).toBe('Mine')
  })

  test('whoever changes an item and cancels it at once is not told that somebody else was there; when somebody was, it is canceled after one more press', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, path, make, item, change } = await shop(await specsTeam(browser, TEAM))
    await make({ title: 'Merge', status: 'ready', description: { purpose: PURPOSE, acceptance: FIVE } })
    const { page, consoleGuard } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, path('SHOP-1'), itemOf(page, 'SHOP-1'))
    const problem = page.locator('[data-item-problem]')
    const slow = /\/work-items\/SHOP-1(\/cancel|\/restore)?$/
    const answers: number[] = []
    await page.route(slow, async (route) => {
      if (route.request().method() === 'GET') return route.fallback()
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      const answer = await route.fetch()
      answers.push(answer.status())
      await route.fulfill({ response: answer })
    })
    // the change is still on its way when the item is canceled, and when it is taken back and changed again
    await setItemField(page, 'status', 'in_progress')
    await inItemMenu(page, '[data-item-cancel]')
    await expect(page.locator('[data-item-canceled]')).toBeVisible()
    await page.locator('[data-item-restore]').click()
    await expect(itemField(page, 'status')).toBeVisible()
    await setItemField(page, 'priority', 'high')
    await inItemMenu(page, '[data-item-cancel]')
    await expect(page.locator('[data-item-canceled]')).toBeVisible()
    await expect(problem).toHaveCount(0)
    expect(answers).toEqual([200, 200, 200, 200, 200])
    expect(await item('SHOP-1')).toMatchObject({ status: 'canceled', priority: 'high' })
    await page.locator('[data-item-restore]').click()
    await expect(itemField(page, 'status')).toBeVisible()
    await page.unroute(slow)

    // Somebody else changed it, and the page has not heard of it yet
    consoleGuard.allow(/status of 409/)
    let hears = () => {}
    const heard = new Promise<void>((resolve) => { hears = resolve })
    let isHeld = true
    await page.route(/\/work-items\/SHOP-1$/, async (route) => {
      if (isHeld && route.request().method() === 'GET') await heard
      await route.fallback()
    })
    await change('SHOP-1', { description: { purpose: 'Theirs' } })
    await inItemMenu(page, '[data-item-cancel]')
    await expect(page.locator('[data-item-problem="conflict"]')).toBeVisible()
    expect((await item('SHOP-1')).status).not.toBe('canceled')
    isHeld = false
    hears()
    await expect(section(page, 'purpose')).toContainText('Theirs')
    await page.locator('[data-item-reload-apply]').click()
    await expect(page.locator('[data-item-canceled]')).toBeVisible()
    await expect(problem).toHaveCount(0)
    await expect.poll(async () => { const { status, description } = await item('SHOP-1'); return [status, description.purpose] }).toEqual(['canceled', 'Theirs'])
  })

  test('it fits at 1440, 1280, zoomed, 390 and 320 pixels; the order for a screen reader; the keyboard alone', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const { team, projectId, list, path, make, item } = await shop(await specsTeam(browser, TEAM))
    const client = clientOf(team)
    const phase = await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId }, body: { name: 'Aquitelangerphasennameohneleerzeichen und mehr' } })
    await make({ title: 'Table' })
    await make({ title: 'Merge the older basket at sign-in', status: 'in_progress', priority: 'high', type: 'bug', dueDate: '2027-01-09', startDate: '2026-12-29', labels: ['checkout', 'mobile', 'averyveryverylonglabelwithoutaspace'], phaseId: phase.id, assigneeId: userIdOf(team, EDDIE), parent: 'SHOP-1', description: { purpose: `${PURPOSE} ${'https://shop.example.test/a/very/long/address/'.repeat(4)}`, acceptance: FIVE, outOfScope: 'Wish lists' } } as never)
    await client.call('specs.workItems.addDependency', { params: { orgId: team.orgId, key: 'SHOP-2' }, body: { waitsFor: 'SHOP-1' } })
    await client.call('specs.workItems.addLink', { params: { orgId: team.orgId, key: 'SHOP-2' }, body: { kind: 'external', url: `https://shop.example.test/${'x'.repeat(120)}` } })
    const { page } = team.people[EDDIE]!
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 640]] as const) {
        await page.setViewportSize({ width, height })
        for (const address of [path('SHOP-2'), `${list}?sheet=item:SHOP-2`]) {
          await openShown(page, team, address, itemOf(page, 'SHOP-2'))
          await expect(page.locator('[data-item-link="external"]')).toBeAttached()
          expect(await sideways(page), `${colorScheme}, ${address} at ${width}`).toBeLessThanOrEqual(0)
          const wrong = await itemOf(page, 'SHOP-2').evaluate((at) => {
            const box = at.getBoundingClientRect()
            const shown = [...at.querySelectorAll<HTMLElement>('*')].filter((one) => one.getClientRects().length > 0 && !one.closest('.sr-only') && !one.closest('.item-field-name'))
            const wide = shown.filter((one) => one.getBoundingClientRect().right > box.right + 8 || one.getBoundingClientRect().left < box.left - 8).map((one) => `wide: ${one.tagName}.${one.className}`.slice(0, 90))
            // Two things to press never lie over each other
            const pressed = shown.filter((one) => one.matches('button, a, select, input, textarea'))
            const over = pressed.flatMap((one, i) => pressed.slice(i + 1).filter((other) => {
              const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()]
              return !one.contains(other) && !other.contains(one) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
            }).map((other) => `over: ${one.outerHTML.slice(0, 80)} / ${other.outerHTML.slice(0, 80)}`))
            return [...wide, ...over].slice(0, 5)
          })
          expect(wrong, `${colorScheme}, ${address} at ${width}`).toEqual([])
          if (width <= 390) {
            // One line of chips under the title, before the purpose
            const [title, fields, purpose] = await Promise.all(['[data-item-title]', '[data-item-fields]', '[data-item-section="purpose"]'].map(async (one) => (await page.locator(one).boundingBox())!))
            expect(fields!.y).toBeGreaterThan(title!.y)
            expect(purpose!.y).toBeGreaterThan(fields!.y)
          }
        }
        if (width === 1440 || width === 390) await expectNoSeriousViolations(page)
      }
    }
    // Read aloud: the title, the state in the line above it, what to do, and then the fields
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, path('SHOP-2'), itemOf(page, 'SHOP-2'))
    await expect(page.locator('main h1')).toBeFocused()
    const order = await page.evaluate(() => {
      const all = ['main h1', '[data-item-section="purpose"]', '[data-item-section="acceptance"]', '[data-item-section="outOfScope"]', '[data-item-fields]', '[data-item-rests-on]', '[data-item-discussion]'].map((one) => document.querySelector(one)!)
      return all.slice(1).map((one, i) => (all[i]!.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) > 0)
    })
    expect(order).toEqual([true, true, true, true, true, true])

    // With the keyboard: Tab reaches each field, Enter opens it
    const reach = async (name: string) => {
      for (let n = 0; n < 60; n++) {
        if (await page.locator(`[data-item-field="${name}"], [data-item-field-open="${name}"]`).evaluateAll((all) => all.some((one) => one === document.activeElement))) return
        await page.keyboard.press('Tab')
      }
      throw new Error(`Tab does not reach ${name}`)
    }
    await reach('priority')
    if (await drawsItsList(itemField(page, 'priority'))) {
      await page.keyboard.press('Enter')
      await expect(itemField(page, 'priority').getByRole('option', { name: 'Urgent' })).toBeVisible()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
    } else await page.keyboard.press('ArrowUp')
    await expect.poll(async () => (await item('SHOP-2')).priority).toBe('urgent')
    await expect(itemField(page, 'priority')).toBeFocused()
    await reach('dueDate')
    await page.keyboard.press('Enter')
    await expect(itemField(page, 'dueDate')).toBeFocused()
    await itemField(page, 'dueDate').fill('2027-01-20')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await item('SHOP-2')).dueDate).toBe('2027-01-20')
    await expect(page.locator('[data-item-field-open="dueDate"]')).toBeFocused()
    await reach('labels')
    await page.keyboard.press('Enter')
    await page.keyboard.type(', one more')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-item-field-open="labels"]')).toBeFocused()
    expect((await item('SHOP-2')).labels).toHaveLength(3)
    // A phone: every button can be met with a thumb
    const phone = await browser.newContext({ storageState: await team.people[EDDIE]!.context.storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(page.url()).origin })
    const small = await phone.newPage()
    await small.goto(path('SHOP-2'))
    await expect(itemOf(small, 'SHOP-2')).toBeVisible()
    const tiny = await itemOf(small, 'SHOP-2').evaluate((at) => [...at.querySelectorAll<HTMLElement>('button, select, input:not([hidden]), textarea')].filter((one) => one.getClientRects().length > 0).map((one) => ({ name: one.outerHTML.slice(0, 90), box: one.getBoundingClientRect() })).filter(({ box }) => box.height < 28 || box.width < 28).map(({ name, box }) => `${Math.round(box.width)}×${Math.round(box.height)} ${name}`))
    expect(tiny).toEqual([])
    await phone.close()
  })

  test('in a narrow window "Add" comes over its button and over its own lists: the mouse on its way chooses nothing and opens nothing, a press does', async ({ browser, specsTeam }) => {
    const { team, item, path, make } = await shop(await specsTeam(browser, TEAM))
    const made = await make({ title: 'Merge', description: { purpose: PURPOSE, acceptance: FIVE } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 600, height: 700 })
    await openShown(page, team, path(made.key), itemOf(page, made.key))
    const add = page.locator('[data-item-add-field]')
    const [entries, list] = [page.locator('[data-item-add-entries]'), page.locator('[data-item-add-list]')]
    await add.scrollIntoViewIfNeeded()
    await add.click({ delay: 150 })
    await expect(entries).toBeVisible()
    for (const field of ['assignee', 'priority', 'type']) {
      const entry = page.locator(`[data-item-add="${field}"]`)
      await entry.hover()
      await expect(entry).toBeFocused()
      // Radix opens a list 100 ms after the mouse came
      await holds(() => list.count(), 0, 400, 'the lists that are open')
    }
    await page.locator('[data-item-add="priority"]').click({ delay: 150 })
    await expect(list).toBeVisible()
    await page.locator('[data-item-add-value="high"]').click({ delay: 150 })
    await expect(entries).toHaveCount(0)
    await expect.poll(async () => (await item(made.key)).priority).toBe('high')
    const after = await item(made.key)
    expect([after.assigneeId ?? null, after.type]).toEqual([null, made.type])
  })

  test('an address that names a shared chat opens its section and the chat, also after the section was folded', async ({ browser, specsTeam }) => {
    const { team, projectId, path, make } = await shop(await specsTeam(browser, TEAM))
    const made = await make({ title: 'Merge', description: { purpose: PURPOSE, acceptance: FIVE } })
    const chats = ['Which basket wins?', 'What does the mail say?'].map((title) => sharedChat({ orgId: team.orgId, projectId, itemId: made.id }, userIdOf(team, EDDIE), 1, title, [title]))
    await systemSql(chats.map(({ sql }) => sql))
    const { page } = team.owner
    const chat = (n: number) => page.locator(`[data-shared-chat="${chats[n]!.id}"]`)
    // By itself the section is folded
    await openShown(page, team, path(made.key), fold(page, 'chats'))
    await expect(fold(page, 'chats').locator('[data-item-fold-count]')).toHaveText('2')
    await expect(chat(0)).toBeHidden()
    await openShown(page, team, `${path(made.key)}#chat-${chats[1]!.id}`, chat(1).locator('[data-shared-chat-messages]'))
    await expect(chat(1)).toBeFocused()
    await expect(chat(1)).toBeInViewport()
    await expect(page.locator('[data-shared-chat-messages]')).toHaveCount(1)
    // The person folds it, then follows a link to the other one
    await fold(page, 'chats').getByRole('button', { name: en('specs.workItems.sharedChats.title') }).click()
    await expect(chat(1)).toBeHidden()
    await page.evaluate((hash) => { window.location.hash = hash }, `chat-${chats[0]!.id}`)
    await expect(chat(0).locator('[data-shared-chat-messages]')).toBeVisible()
    await expect(chat(0)).toBeFocused()
  })
})
