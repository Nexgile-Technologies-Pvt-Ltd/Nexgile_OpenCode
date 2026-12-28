/**
 * JSY-2.2 (#1091): **Send changes to Jira**, on the local stack and its made-up Jira (`infra/dev/fake-documents.ts`):
 *
 * - Before **Start** it is a test: the page says what would be sent, and the tickets stay as they are. The token that may
 *   write is asked for there alone, with the reason; one that only reads is refused at its field.
 * - A change that Jira refuses stands on the work item's page with Jira's words, and **Try again** sends it. **Stop** counts
 *   at once; the next Start uses the stored token.
 * - A ticket is made of a work item, and a work item of each new ticket that the rule takes.
 * - An Editor tries a refused change again and may not start anything; a Viewer reads; another organisation finds nothing.
 *   With the switch `specs.tracker_sending` off nothing is sent and the page says so.
 * axe on each state, and nothing scrolls sideways at 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { TrackerOwners } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addToItem, itemHistory, itemTitle } from './support/item-screen.ts'
import { order, shop, SITE, ticketOf, wantsCostCentre } from './support/own-jira.ts'
import { addProjectMember, clientOf, expect, HAS_NEW_SCREENS, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const LEAD = 'Only <the lead> can start work.'
const s = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.sync.sending.${key}`, { tracker: 'Jira', ...values })

const settings = (team: SpecsTeam, trackerId: string) => `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets?sync=${trackerId}`
const item = (team: SpecsTeam, key: string) => specsPaths.item(team.orgSlug, 'SHP', key)
const field = (page: Page, name: string) => page.locator(`[data-item-field="${name}"]`)
const list = (page: Page, name: 'changes' | 'problems') => page.locator(`[data-sync-list="${name}"]`)
const action = (page: Page, name: string) => page.locator(`[data-sync-sending-action="${name}"]`)
/** Keeps both in step; these fields go to Jira. */
const inStep = (team: SpecsTeam, trackerId: string, owners: Partial<TrackerOwners>) => clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners } })
const start = (team: SpecsTeam, trackerId: string, token: string) => clientOf(team).call('specs.trackerSending.start', { params: { orgId: team.orgId, trackerId }, body: { credential: { token } } })
const inJira = (key: string, says: Partial<Awaited<ReturnType<typeof ticketOf>>>) => expect(async () => expect(await ticketOf(key)).toMatchObject(says)).toPass({ timeout: 30_000 })

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 720 })
}

test('one Start: the card says what the choice would send before anything is saved, and then both directions are on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { trackerId, share, total, jira } = await shop(team)
  team.owner.consoleGuard.allow(/status of 400/)
  const dialog = page.locator('dialog[data-settings-dialog="start-sending"]')
  const notice = page.locator('[data-sync-notice]')
  const token = dialog.locator('[data-connection-field="token"]')
  const setBy = (name: string) => page.locator(`[data-mapping-row="${name}"] [data-choice-value]`)
  const saved = async () => (await clientOf(team).call('specs.trackerSync.get', { params: { orgId: team.orgId, trackerId } })).sync

  await test.step('the usual choice in one press; what it would do to the tickets stands beside it, and nothing is saved', async () => {
    await openShown(page, team, settings(team, trackerId), action(page, 'start'))
    await expect(page.locator('[data-sync-sending]')).toHaveText(s('isTest'))
    await expect(list(page, 'changes')).toHaveCount(0)
    await page.locator('[data-sync-usual-use]').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-sync-usual]')).toHaveCount(0)
    for (const [name, side] of [['title', 'nexgile'], ['purpose', 'nexgile'], ['status', 'jira']] as const) await expect(setBy(name)).toHaveAttribute('data-choice-value', side)
    await expect(list(page, 'changes').locator(`[data-sync-row="${share} title"]`)).toContainText('“Share a basket” becomes “My words for a basket”')
    await expect(list(page, 'changes').locator(`[data-sync-row="${total} title"]`)).toContainText('“The total is wrong” becomes “My words for a total”')
    // by keyboard, one field: the list follows
    await setBy('title').getByRole('radio', { name: en('specs.trackers.sync.owner.nexgile'), exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(setBy('title')).toHaveAttribute('data-choice-value', 'jira')
    await expect(list(page, 'changes').locator('li')).toHaveCount(0)
    await page.keyboard.press('ArrowLeft')
    await expect(list(page, 'changes').locator('li')).toHaveCount(2)
    expect(await saved()).toMatchObject({ on: false, sending: { on: false }, owners: { title: 'jira' } })
    expect(await ticketOf(share)).toMatchObject({ title: 'Share a basket' })
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('Start says what happens on both sides; a token that only reads turns nothing on', async () => {
    await action(page, 'start').click()
    await expect(dialog.locator('[data-sync-start-fields]')).toContainText(en('specs.workItems.field.title'))
    await expect(dialog.locator('[data-sync-start-sets]')).toContainText(en('specs.workItems.field.status'))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await token.fill(jira.token)
    await dialog.locator('[data-sync-start-confirm]').click()
    await expect(token).toHaveAttribute('aria-invalid', 'true')
    expect(await saved()).toMatchObject({ on: false, sending: { on: false, writer: null }, owners: { title: 'jira' } })
    await token.fill(jira.writerToken)
    await page.keyboard.press('Enter')
    await expect(notice).toHaveText(s('started'))
    await expect(notice).toBeFocused()
    await expect(page.locator('[data-tracker-sync]')).toHaveAttribute('data-sync-on', 'yes')
    await expect(page.locator('[data-sync-sending]')).toHaveText(s('isOn'))
    await inJira(share, { title: 'My words for a basket', status: 'In Progress' })
    await inJira(total, { title: 'My words for a total' })
    // the other way round: what Jira sets is on the work item
    await expect(async () => expect(await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHP-1' } })).toMatchObject({ title: 'My words for a basket', status: 'in_progress', priority: 'high' })).toPass({ timeout: 30_000 })
    await reloadShown(page, team, action(page, 'stop'))
    await expect(list(page, 'changes').locator('li')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('turned all off, nothing is sent any more, and one Start brings both back without a new token', async () => {
    await page.locator('[data-sync-turn="off"]').click()
    await expect(notice).toHaveText(en('specs.trackers.sync.turnedOff'))
    await expect(page.locator('[data-sync-sending]')).toHaveText(s('isTest'))
    expect(await saved()).toMatchObject({ on: false, sending: { on: false, writer: { setBy: expect.any(String) } } })
    await action(page, 'start').click()
    await expect(dialog.locator('[data-sync-start-stored]')).toBeVisible()
    await dialog.locator('[data-sync-start-confirm]').click()
    await expect(notice).toHaveText(s('started'))
    expect(await saved()).toMatchObject({ on: true, sending: { on: true } })
  })
})

test('the test says what would be sent, Start asks for a token, a refused change is tried again, and Stop counts at once', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { trackerId, share, total, jira } = await shop(team)
  // the token that only reads
  team.owner.consoleGuard.allow(/status of 400/)
  const dialog = page.locator('dialog[data-settings-dialog="start-sending"]')
  const notice = page.locator('[data-sync-notice]')
  const token = dialog.locator('[data-connection-field="token"]')

  await test.step('a test before Start: every change with its two values, and nothing is sent', async () => {
    await inStep(team, trackerId, { status: 'nexgile', title: 'nexgile' })
    await openShown(page, team, settings(team, trackerId), list(page, 'changes').locator('li').first())
    await expect(page.locator('[data-sync-sending]')).toHaveText(s('isTest'))
    await expect(list(page, 'changes').locator(`[data-sync-row="${share} title"]`)).toContainText('“Share a basket” becomes “My words for a basket”')
    await expect(list(page, 'changes').locator(`[data-sync-row="${share} status"]`)).toContainText('“In Progress” becomes “To Do”')
    await expect(list(page, 'changes').getByRole('link', { name: share }).first()).toHaveAttribute('href', `${SITE}/browse/${share}`)
    expect(await ticketOf(share)).toMatchObject({ title: 'Share a basket', status: 'In Progress' })
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('Start asks for a token with the reason; Escape leaves everything as it is; a token that only reads is refused at its field', async () => {
    await action(page, 'start').focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toContainText(s('tokenWhy'))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await token.fill('made-up')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(action(page, 'start')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(token).toHaveValue('')
    await dialog.locator('[data-sync-start-confirm]').click()
    await expect(token).toBeFocused()
    await token.fill(jira.token)
    await page.keyboard.press('Enter')
    await expect(token).toHaveAttribute('aria-invalid', 'true')
    await expect(token).toBeFocused()
    await expectNoSeriousViolations(page)
    expect(await ticketOf(share)).toMatchObject({ title: 'Share a basket', status: 'In Progress' })
  })

  await test.step('with the token that may write, every ticket gets what its work item says', async () => {
    await token.fill(jira.writerToken)
    await page.keyboard.press('Enter')
    await expect(notice).toHaveText(s('started'))
    await expect(notice).toBeFocused()
    await expect(page.locator('[data-sync-sending]')).toHaveText(s('isOn'))
    await inJira(share, { title: 'My words for a basket', status: 'To Do' })
    await inJira(total, { title: 'My words for a total', status: 'To Do' })
    await expect(list(page, 'changes')).toContainText(s('nothingWaits'), { timeout: 45_000 })
    await expectNoOverflow(page)
    await reloadShown(page, team, page.locator('[data-sync-writer]'))
    expect(await page.content()).not.toContain(jira.writerToken)
  })

  await test.step('a refused change stands on the item with the words of Jira, and Try again sends it', async () => {
    await order('jira', { product: 'cloud', project: jira.key, refuse: { status: LEAD } })
    await openShown(page, team, item(team, 'SHP-1'), page.locator('[data-item-ticket-sends="yes"]'))
    await field(page, 'status').selectOption('in_progress')
    const refused = page.locator('[data-item-ticket-problem="refused"]')
    await expect(refused).toHaveText(en('specs.workItems.ticket.problem.refused', { tracker: 'Jira', field: en('specs.workItems.field.status'), key: share, value: LEAD }), { timeout: 30_000 })
    await expect(field(page, 'status')).toHaveValue('in_progress')
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    // what was refused is on the settings too, with a way to the item
    const row = list(page, 'problems').locator(`[data-sync-row="${share} status refused"]`)
    await openShown(page, team, settings(team, trackerId), row)
    await expect(row).toContainText(LEAD)
    await expect(action(page, 'retry')).toBeVisible()
    await row.getByRole('link', { name: /^SHP-1/ }).click()
    await order('jira', { product: 'cloud', project: jira.key, refuse: { status: null } })
    await page.locator('[data-item-ticket-retry]').focus()
    await page.keyboard.press('Enter')
    await expect(refused).toHaveCount(0, { timeout: 30_000 })
    await inJira(share, { status: 'In Progress' })
  })

  await test.step('what somebody changes in Jira is put right, with a comment there and a line in the history', async () => {
    await order('ticket', { product: 'cloud', key: total, title: 'Changed in Jira' })
    await openShown(page, team, settings(team, trackerId), page.locator('[data-sync-webhook-action="person"]'))
    await page.locator('[data-sync-webhook-action="person"]').click()
    const told = (name: string) => page.locator(`[data-told="${name}"] dd`).first().innerText()
    await order('webhook', { product: 'cloud', project: jira.key, url: await told('url'), secret: await told('secret') })
    await order('ticket', { product: 'cloud', key: total, title: 'Changed in Jira again' })
    await inJira(total, { title: 'My words for a total' })
    await expect(async () => expect((await ticketOf(total)).comments).toHaveLength(1)).toPass({ timeout: 15_000 })
    await openShown(page, team, item(team, 'SHP-2'), itemTitle(page))
    await expect((await itemHistory(page)).getByText(en('specs.workItems.history.putRight', { field: en('specs.workItems.field.title'), from: 'Changed in Jira again', to: 'My words for a total' }))).toBeVisible()
  })

  await test.step('Stop counts at once and needs no question; the next Start uses the stored token', async () => {
    await openShown(page, team, settings(team, trackerId), action(page, 'stop'))
    await action(page, 'stop').click()
    await expect(notice).toHaveText(s('stopped'))
    await clientOf(team).call('specs.workItems.update', { params: { orgId: team.orgId, key: 'SHP-1' }, body: { version: (await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHP-1' } })).version, title: 'Said after Stop' } })
    await reloadShown(page, team, list(page, 'changes').locator(`[data-sync-row="${share} title"]`))
    await expect(page.locator('[data-sync-sending]')).toHaveText(s('isTest'))
    expect((await ticketOf(share)).title).toBe('My words for a basket')
    await action(page, 'start').click()
    await expect(dialog.locator('[data-sync-start-stored]')).toBeVisible()
    await expect(token).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-sync-start-confirm]').click()
    await expect(notice).toHaveText(s('started'))
    await inJira(share, { title: 'Said after Stop' })
    await action(page, 'forget').click()
    await page.locator('[data-settings-dialog="sync-end-writer"]').getByRole('button', { name: s('forget') }).click()
    await expect(notice).toHaveText(s('forgotten'))
    await expect(page.locator('[data-sync-writer]')).toHaveCount(0)
  })
})

test('a ticket is made of a work item, and a work item of each new ticket that the rule takes', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { trackerId, projectId, jira } = await shop(team)
  // the ticket that Jira refuses
  team.owner.consoleGuard.allow(/status of 409/)
  const { key } = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title: 'Einen Korb teilen 🧺', status: 'ready', assigneeId: team.owner.userId } }, { idempotencyKey: randomUUID() })
  await inStep(team, trackerId, { status: 'nexgile', title: 'nexgile' })
  const make = page.locator('[data-item-make-ticket]')
  /** The page read again, and the form that makes a ticket: a part of the page on the screens of before, on the new ones behind **Add a field**. */
  const again = async () => {
    await reloadShown(page, team, HAS_NEW_SCREENS ? field(page, 'status') : make)
    if (HAS_NEW_SCREENS) await addToItem(page, 'ticket')
    await expect(make).toBeVisible()
  }

  await test.step('nothing is offered before changes are sent', async () => {
    await openShown(page, team, item(team, key), field(page, 'status'))
    await expect(make).toHaveCount(0)
    if (HAS_NEW_SCREENS) {
      await page.locator('[data-item-add-field]').click()
      await expect(page.locator('[data-item-add="labels"]')).toBeVisible()
      await expect(page.locator('[data-item-add="ticket"]')).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
    await start(team, trackerId, jira.writerToken)
  })

  await test.step('what Jira refuses is said there, and the next try makes one ticket', async () => {
    await order('jira', { product: 'cloud', project: jira.key, refuse: { summary: 'A title starts with a verb.' } })
    await again()
    // Jira sets the assignee, and nobody has said which account the owner has there
    await expect(make.locator('[data-make-ticket="loses"]')).toContainText('Nobody has said yet which account in Jira is that of')
    await make.locator('[data-make-ticket="type"]').selectOption({ label: 'Bug' })
    await make.locator('[data-make-ticket="go"]').click()
    await expect(make).toContainText(en('specs.workItems.ticket.make.errors.refused', { tracker: 'Jira', words: 'A title starts with a verb.' }))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await order('jira', { product: 'cloud', project: jira.key, refuse: { summary: null } })
    // the project wants a cost centre by now: the button leads to it, and the ticket is made with it
    const cost = await wantsCostCentre(jira, [])
    await again()
    await make.locator('[data-make-ticket="type"]').selectOption({ label: 'Bug' })
    await make.locator('[data-make-ticket="go"]').focus()
    await page.keyboard.press('Enter')
    const costField = make.locator(`[data-ticket-field="${cost}"]`)
    await expect(costField.locator('select')).toBeFocused()
    await make.locator('[data-make-ticket="go"]').click()
    await expect(costField).toContainText(en('specs.trackers.fields.missing'))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await costField.locator('select').selectOption({ label: '4100 Sales' })
    await make.locator('[data-make-ticket="go"]').focus()
    await page.keyboard.press('Enter')
    const ticket = page.locator('[data-item-ticket] [data-ticket-link]')
    await expect(ticket).toBeVisible()
    await expect(make).toHaveCount(0)
    expect(await ticketOf((await ticket.first().getAttribute('data-ticket-link'))!)).toMatchObject({ title: 'Einen Korb teilen 🧺', type: 'Bug', fields: { [cost]: { id: expect.any(String) } } })
    await expectNoSeriousViolations(page)
  })

  await test.step('the rule for new tickets: only with its label; the work item is there within seconds', async () => {
    await openShown(page, team, settings(team, trackerId), page.locator('[data-mapping-section="new"]'))
    const rule = page.locator('[data-mapping-section="new"]')
    await rule.getByRole('checkbox', { name: en('specs.trackers.sync.new.on') }).check()
    await rule.getByLabel(en('specs.trackers.sync.new.labels')).fill('from-support')
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await page.locator('[data-sync-save]').click()
    await expect(page.locator('[data-sync-notice]')).toHaveText(en('specs.trackers.sync.saved'))
    await page.locator('[data-sync-webhook-action="person"]').click()
    const told = (name: string) => page.locator(`[data-told="${name}"] dd`).first().innerText()
    await order('webhook', { product: 'cloud', project: jira.key, url: await told('url'), secret: await told('secret') })
    for (const [title, labels] of [['Not for us', []], ['Asked by a customer', ['from-support']]] as const) await order('ticket', { product: 'cloud', project: jira.key, title, type: 'Bug', labels })
    const items = async () => (await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: {} })).items.map((x) => x.title)
    await expect(async () => expect(await items()).toContain('Asked by a customer')).toPass({ timeout: 30_000 })
    expect(await items()).not.toContain('Not for us')
  })
})

test('an Editor tries again and starts nothing, a Viewer reads, another organisation finds nothing, and the switch stops the sending', async ({ page, browser, specsTeam, signInAs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { trackerId, projectId, share, jira } = await shop(team)
  await addProjectMember(team, projectId, EDITOR, 'editor')
  await addProjectMember(team, projectId, VIEWER, 'viewer')
  await inStep(team, trackerId, { status: 'nexgile', title: 'nexgile' })
  await order('jira', { product: 'cloud', project: jira.key, refuse: { status: LEAD } })
  await start(team, trackerId, jira.writerToken)
  await inJira(share, { title: 'My words for a basket', status: 'In Progress' })
  const params = { orgId: team.orgId, trackerId }

  for (const email of [EDITOR, VIEWER]) {
    const person = team.people[email]!
    await openShown(person.page, team, settings(team, trackerId), list(person.page, 'problems').locator('li').first())
    await expect(person.page.locator('[data-sync-sending]')).toHaveText(s('isOn'))
    await expect(person.page.locator('[data-tracker-sync] :is(select, input, button)')).toHaveCount(0)
    await expectNoSeriousViolations(person.page)
    await expect(clientOf(team, person).call('specs.trackerSending.start', { params, body: { credential: { token: jira.writerToken } } })).rejects.toMatchObject({ status: 403 })
    await expect(clientOf(team, person).call('specs.trackerSending.stop', { params })).rejects.toMatchObject({ status: 403 })
    await openShown(person.page, team, item(team, 'SHP-1'), person.page.locator('[data-item-ticket-problem="refused"]'))
    await expect(person.page.locator('[data-item-ticket-retry]')).toHaveCount(email === EDITOR ? 1 : 0)
  }
  await order('jira', { product: 'cloud', project: jira.key, refuse: { status: null } })
  await team.people[VIEWER]!.page.reload()
  const editor = team.people[EDITOR]!.page
  await editor.locator('[data-item-ticket-retry]').click()
  await inJira(share, { status: 'To Do' })
  await expect(editor.locator('[data-item-ticket-problem="refused"]')).toHaveCount(0, { timeout: 30_000 })

  await setFlag('specs.tracker_sending', '--deny-org', team.orgSlug)
  const owner = team.owner.page
  await openShown(owner, team, settings(team, trackerId), owner.getByText(s('off')))
  await openShown(owner, team, item(team, 'SHP-1'), owner.locator('[data-item-ticket-sends="no"]'))
  await field(owner, 'status').selectOption('in_progress')
  await expect(owner.locator('[data-item-ticket-sends="no"]')).toContainText(en('specs.workItems.ticket.notSending', { tracker: 'Jira' }))
  await openShown(owner, team, settings(team, trackerId), list(owner, 'changes').locator(`[data-sync-row="${share} status"]`))
  expect((await ticketOf(share)).status).toBe('To Do')
  // stopping is always possible
  await action(owner, 'stop').click()
  await expect(owner.locator('[data-sync-sending]')).toHaveText(s('isTest'))
  await expect(action(owner, 'start')).toHaveCount(0)

  await signInAs(page, 'owner@globex.test', settings(team, trackerId))
  await expect(page.locator('[data-tracker-sync]')).toHaveCount(0)
})
