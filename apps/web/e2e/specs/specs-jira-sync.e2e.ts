/**
 * JSY-2.1 (#1090): **Work items follow the tickets**, on the local stack and its made-up Jira
 * (`infra/dev/fake-documents.ts`):
 *
 * - An Owner says who a person of Jira is, turns it on by keyboard, and the work items that link a ticket have its values.
 *   A webhook made by hand, with the address and secret that the page tells once, brings the next change to an open page
 *   without a reload. What could not be applied stands on the item and is counted; a ticket that is gone gives its fields
 *   back, and so does turning it off.
 * - A field that Jira sets cannot be changed on the item's page, in the table, on the board, or through the API, each with
 *   the same sentence; a card that is dropped on another column stays where it was.
 * - An Editor and a Viewer read the settings as words, and the API refuses them; another organisation finds nothing. With
 *   the switch off nothing arrives, and the fields stay read-only.
 * axe on each state, and nothing scrolls sideways at 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { connected, copied, order, ownJira, type Jira } from './support/own-jira.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SITE = 'https://fabrikam.atlassian.net'
const s = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.sync.${key}`, values)
const inJira = (key: string) => en('specs.workItems.ticket.setInJira', { key })

const settings = (team: SpecsTeam, trackerId: string) => `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets?sync=${trackerId}`
const part = (page: Page, name: string) => page.locator(`[data-mapping-section="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-item-field="${name}"]`)
const change = (key: string, body: Record<string, unknown>) => order('ticket', { product: 'cloud', key, ...body })

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** A project with the copy of a Jira of three tickets, and two work items that link the first two. */
async function shop(team: SpecsTeam): Promise<{ jira: Jira; projectId: string; trackerId: string; share: string; total: string }> {
  const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
  const jira = await ownJira(0, ['Bug', 'Anforderung'])
  const add = async (ticket: Record<string, unknown>) => (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, ...ticket })).key
  const share = await add({ title: 'Share a basket', type: 'Anforderung', status: 'In Progress', priority: 'High', due: '2027-03-31', labels: ['basket'], assignee: { name: 'Eddie Editor', email: 'eddie@fabrikam.test' } })
  const total = await add({ title: 'The total is wrong', type: 'Bug' })
  await add({ title: 'Nobody links this one', type: 'Bug' })
  const trackerId = await copied(team, projectId, await connected(team, jira), jira, 3)
  const client = clientOf(team)
  for (const [title, ticket] of [['My words for a basket', share], ['My words for a total', total]] as const) {
    const { key } = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title, status: 'ready' } }, { idempotencyKey: randomUUID() })
    await client.call('specs.workItems.addLink', { params: { orgId: team.orgId, key }, body: { kind: 'external', url: `${SITE}/browse/${ticket}`, title: ticket } })
  }
  return { jira, projectId, trackerId, share, total }
}
const itemOf = (team: SpecsTeam, key: string) => clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key } })

test('an Owner turns it on, a webhook brings the next change to the open page, and what cannot be applied is said', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { trackerId, projectId, share, total, jira } = await shop(team)
  await addProjectMember(team, projectId, EDITOR, 'editor')
  const notice = page.locator('[data-sync-notice]')
  const item = (key: string) => specsPaths.item(team.orgSlug, 'SHP', key)

  await test.step('it is off; the page says who is nobody yet, and offers the member with the same name', async () => {
    const link = page.locator('[data-tracker-sync-link]')
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets`, link)
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 2, name: s('title', { project: jira.name }) })).toBeFocused()
    await expect(page.locator('[data-tracker-sync]')).toHaveAttribute('data-sync-on', 'no')
    await expect(page.locator('[data-sync-nobody]')).toHaveAttribute('data-sync-nobody', '1')
    await page.locator('[data-sync-same-names]').click()
    await expect(page.getByRole('combobox', { name: s('personOf', { name: 'Eddie Editor' }) })).toHaveValue(userIdOf(team, EDITOR))
    await expect(page.locator('[data-sync-nobody], [data-sync-same-names]')).toHaveCount(0)
    await page.getByRole('combobox', { name: s('ownerOf', { field: en('specs.workItems.field.labels') }) }).selectOption('jira')
    await expectNoSeriousViolations(page)
    // the choice is still there after a look at another page
    await page.locator('[data-sync-back]').click()
    await expect(link).toBeFocused()
    await page.goBack()
    await expect(page.locator('[data-sync-discard]')).toBeVisible()
    await expectNoOverflow(page)
  })

  await test.step('turned on by keyboard, after a question that Escape answers with no', async () => {
    const dialog = page.locator('dialog[data-settings-dialog="turn-sync-on"]')
    await page.locator('[data-sync-turn="on"]').focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toContainText(s('turnOnHelp'))
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-sync-turn="on"]')).toBeFocused()
    await page.keyboard.press('Enter')
    await dialog.locator('[data-sync-turn-confirm]').focus()
    await page.keyboard.press('Enter')
    await expect(notice).toHaveText(s('turnedOn'))
    await expect(notice).toBeFocused()
    await expect(page.locator('[data-tracker-sync]')).toHaveAttribute('data-sync-on', 'yes')
    await expect(page.locator('[data-sync-pairs]')).toHaveAttribute('data-sync-pairs', '2', { timeout: 30_000 })
    await expect(page.locator('[data-sync-discard]')).toHaveCount(0)
  })

  await test.step('a webhook by hand: the address and the secret stand there once', async () => {
    await expect(page.locator('[data-sync-webhook]')).toHaveAttribute('data-sync-webhook', 'none')
    await page.locator('[data-sync-webhook-action="person"]').click()
    await expect(page.locator('[data-sync-webhook-secret]')).toBeFocused()
    const told = (name: string) => page.locator(`[data-sync-told="${name}"] dd`).first().innerText()
    const [url, secret] = [await told('url'), await told('secret')]
    expect(await told('jql')).toBe(`project = "${jira.key}"`)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await order('webhook', { product: 'cloud', project: jira.key, url, secret })
    await reloadShown(page, team, page.locator('[data-sync-webhook="silent"]'))
    await expect(page.locator('[data-sync-webhook-secret]')).toHaveCount(0)
    expect(await page.content()).not.toContain(secret)
  })

  await test.step('the item has the values of its ticket, read-only, each with the sentence', async () => {
    await openShown(page, team, item('SHP-1'), page.locator('[data-item-ticket]'))
    await expect(page.locator('[data-item-title]')).toHaveText('Share a basket')
    await expect(field(page, 'status')).toHaveValue('in_progress')
    await expect(field(page, 'priority')).toHaveValue('high')
    await expect(field(page, 'dueDate')).toHaveValue('2027-03-31')
    await expect(field(page, 'labels')).toHaveValue('basket')
    await expect(field(page, 'assignee')).toHaveValue(userIdOf(team, EDITOR))
    for (const name of ['status', 'priority', 'dueDate', 'labels', 'assignee']) {
      await expect(field(page, name)).toBeDisabled()
      await expect(field(page, name)).toHaveAccessibleDescription(inJira(share))
    }
    await expect(field(page, 'startDate')).toBeEnabled()
    await expect(page.locator('[data-item-ticket] [data-ticket-link]')).toHaveAttribute('href', `${SITE}/browse/${share}`)
    await expect(page.locator('[data-item-cancel], [data-item-assign-me]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('a change in Jira is on the open page within seconds, and in the history with the ticket', async () => {
    await change(share, { title: 'Teile einen Korb 🧺', status: 'Done', priority: 'Low', due: null, assignee: { name: 'Jo Nobody', email: 'jo@fabrikam.test' } })
    await expect(page.locator('[data-item-title]')).toHaveText('Teile einen Korb 🧺', { timeout: 30_000 })
    await expect(field(page, 'status')).toHaveValue('done')
    await expect(field(page, 'priority')).toHaveValue('low')
    await expect(field(page, 'dueDate')).toHaveValue('')
    await expect(field(page, 'assignee')).toHaveValue('')
    await expect(page.locator('[data-item-ticket-problem="person_unknown"]')).toHaveText(en('specs.workItems.ticket.problem.personUnknown', { key: share, value: 'Jo Nobody' }))
    await expect(page.getByText(en('specs.workItems.source.ticket', { key: share })).first()).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  await test.step('the settings count what could not be applied; a priority with an own name gets a meaning', async () => {
    await change(total, { priority: 'Feueralarm' })
    await openShown(page, team, settings(team, trackerId), page.locator('[data-sync-webhook="heard"]'))
    await expect(page.locator('[data-sync-problems]')).toHaveAttribute('data-sync-problems', '2', { timeout: 45_000 })
    await page.getByRole('combobox', { name: en('specs.trackers.mapping.meansOf', { name: 'Feueralarm' }) }).selectOption('urgent')
    await page.locator('[data-sync-save]').click()
    await expect(notice).toHaveText(s('saved'))
    await expect(async () => expect((await itemOf(team, 'SHP-2')).priority).toBe('urgent')).toPass({ timeout: 30_000 })
    await expect(page.locator('[data-sync-problems]')).toHaveAttribute('data-sync-problems', '1', { timeout: 45_000 })
  })

  await test.step('a ticket that is gone changes nothing on its item, which can be changed again', async () => {
    await openShown(page, team, item('SHP-2'), page.locator('[data-item-ticket-there="yes"]'))
    await change(total, { remove: true })
    await expect(page.locator('[data-item-ticket-there="no"]')).toBeVisible({ timeout: 30_000 })
    await expect(field(page, 'priority')).toHaveValue('urgent')
    await field(page, 'priority').selectOption('medium')
    await expect(async () => expect((await itemOf(team, 'SHP-2')).priority).toBe('medium')).toPass({ timeout: 15_000 })
    await expectNoSeriousViolations(page)
  })

  await test.step('turned off, every field can be changed; a removed webhook is refused', async () => {
    await openShown(page, team, settings(team, trackerId), page.locator('[data-sync-turn="off"]'))
    await expect(page.locator('[data-sync-gone]')).toHaveAttribute('data-sync-gone', '1')
    await page.locator('[data-sync-webhook-action="remove"]').click()
    await expect(page.locator('[data-sync-webhook]')).toHaveAttribute('data-sync-webhook', 'none')
    await page.locator('[data-sync-turn="off"]').click()
    await expect(notice).toHaveText(s('turnedOff'))
    await openShown(page, team, item('SHP-1'), field(page, 'title'))
    await expect(page.locator('[data-item-ticket]')).toHaveCount(0)
    await expect(field(page, 'status')).toBeEnabled()
  })
})

test('the table and the board offer no change of what Jira sets, and the API refuses it with the same sentence', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { trackerId, share } = await shop(team)
  await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: { priority: 'none' } } })
  await expect(async () => expect((await itemOf(team, 'SHP-1')).title).toBe('Share a basket')).toPass({ timeout: 30_000 })
  const params = { orgId: team.orgId, key: 'SHP-1' }
  const { version } = await itemOf(team, 'SHP-1')
  await expect(clientOf(team).call('specs.workItems.update', { params, body: { version, status: 'done' } })).rejects.toThrow(inJira(share))
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: (await itemOf(team, 'SHP-1')).projectId }, body: { title: 'Without a ticket', status: 'ready' } }, { idempotencyKey: randomUUID() })

  await test.step('the table: the status is words with the sentence, the priority a choice', async () => {
    const row = (key: string) => page.locator(`[data-work-item-row="${key}"]`)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/items`, row('SHP-1'))
    await expect(row('SHP-3').locator('[data-cell-edit="status"]')).toHaveCount(1)
    await expect(row('SHP-1').locator('[data-cell-edit="status"]')).toHaveCount(0)
    await expect(row('SHP-1').getByTitle(inJira(share)).first()).toBeVisible()
    await row('SHP-1').locator('[data-cell-edit="priority"]').selectOption('urgent')
    await expect(async () => expect((await itemOf(team, 'SHP-1')).priority).toBe('urgent')).toPass({ timeout: 15_000 })
    await expectNoSeriousViolations(page)
  })

  await test.step('the board: a card dropped on another column stays and says why; Move to… offers its own column', async () => {
    await page.setViewportSize({ width: 2400, height: 1000 })
    const card = page.locator('[data-board-card="SHP-1"]')
    const column = (status: string) => page.locator(`[data-board-column="${status}"]`)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/items/board`, card)
    const [from, to] = [(await card.boundingBox())!, (await column('in_review').boundingBox())!]
    await page.mouse.move(from.x + 40, from.y + 12)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 })
    await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 })
    await page.mouse.up()
    await expect(page.locator('[data-board-refused="SHP-1"]')).toContainText(inJira(share))
    await expect(column('in_progress').locator('[data-board-card="SHP-1"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await card.locator('[data-move-to]').focus()
    await page.keyboard.press('Enter')
    const dialog = page.locator('[data-settings-dialog="move-item"]')
    await expect(dialog.locator('[data-move-column] option')).toHaveCount(1)
    await expect(dialog).toContainText(inJira(share))
    await expectNoSeriousViolations(page)
    expect((await itemOf(team, 'SHP-1')).status).toBe('in_progress')
  })
})

test('an Editor and a Viewer read it, another organisation finds nothing, and with the switch off nothing arrives', async ({ page, browser, specsTeam, signInAs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { trackerId, projectId, share } = await shop(team)
  await addProjectMember(team, projectId, EDITOR, 'editor')
  await addProjectMember(team, projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, trackerId }
  await clientOf(team).call('specs.trackerSync.update', { params, body: { on: true } })
  await clientOf(team).call('specs.trackerSync.makeWebhook', { params, body: { by: 'person' } })
  await expect(async () => expect((await itemOf(team, 'SHP-1')).title).toBe('Share a basket')).toPass({ timeout: 30_000 })

  for (const email of [EDITOR, VIEWER]) {
    const person = team.people[email]!
    await openShown(person.page, team, settings(team, trackerId), person.page.getByText(s('readOnly')))
    await expect(part(person.page, 'owners').locator('[data-mapping-row="status"]')).toContainText(s('owner.jira'))
    await expect(person.page.locator('[data-tracker-sync] :is(select, input, button)')).toHaveCount(0)
    await expect(person.page.locator('[data-sync-webhook="silent"]')).toBeVisible()
    await expect(person.page.locator('[data-sync-told]')).toHaveCount(0)
    await expectNoSeriousViolations(person.page)
    const { sync } = await clientOf(team, person).call('specs.trackerSync.get', { params })
    expect(sync.webhook!.url).toBeNull()
    await expect(clientOf(team, person).call('specs.trackerSync.update', { params, body: { on: false } })).rejects.toMatchObject({ status: 403 })
    await expect(clientOf(team, person).call('specs.trackerSync.makeWebhook', { params, body: { by: 'person' } })).rejects.toMatchObject({ status: 403 })
  }

  await setFlag('specs.tracker_sync', '--deny-org', team.orgSlug)
  const owner = team.owner.page
  await openShown(owner, team, settings(team, trackerId), owner.getByText(s('off')))
  await expect(owner.locator('[data-tracker-sync] select, [data-sync-save], [data-sync-webhook-action]')).toHaveCount(0)
  await openShown(owner, team, specsPaths.item(team.orgSlug, 'SHP', 'SHP-1'), owner.locator('[data-item-ticket]'))
  await expect(field(owner, 'status')).toHaveAccessibleDescription(inJira(share))
  // turning it off is always possible: it gives the fields back
  await openShown(owner, team, settings(team, trackerId), owner.locator('[data-sync-turn="off"]'))
  await owner.locator('[data-sync-turn="off"]').click()
  await expect(owner.locator('[data-tracker-sync]')).toHaveAttribute('data-sync-on', 'no')
  // a Jira project that is not there any more
  team.owner.consoleGuard.allow(/status of 404/)
  await openShown(owner, team, settings(team, randomUUID()), owner.locator('[data-specs-problem="specs.trackers.errors.gone"]'))

  await signInAs(page, 'owner@globex.test', settings(team, trackerId))
  await expect(page.locator('[data-tracker-sync]')).toHaveCount(0)
})
