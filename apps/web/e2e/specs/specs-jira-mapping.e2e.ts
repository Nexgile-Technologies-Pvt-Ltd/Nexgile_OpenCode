/**
 * JSY-1.2 (#1088): **What the tickets become** and the import from the copy, on the local stack and its made-up Jira
 * (`infra/dev/fake-documents.ts`):
 *
 * - An Owner sees what Nexgile suggests for a Jira with German names, changes a type, leaves the page and finds the change
 *   again, saves it also as a set, and the numbers follow and add up. By keyboard, and after a reload. A second project
 *   starts from the set; deleting the set asks first and leaves both projects as they are.
 * - The Owner asks the agent to import: the request and the skill are filled in, nothing is sent by itself. The answer
 *   (stored as a turn stores it: no model runs here) proposes two open tickets, one of them blocked with its reason. Create
 *   makes them in their state, a second proposal for the same tickets makes nothing, and the page counts them as imported.
 * - An Editor reads the same page as words and may import; a Viewer only reads, and the API refuses both to save it.
 *   Another organisation finds nothing. With the switch of the tool off, the import is not offered.
 * axe on each state, and nothing scrolls sideways at 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { connected, copied, order, ownJira } from './support/own-jira.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const m = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.mapping.${key}`, { tracker: 'Jira', ...values })
const SITE = 'https://fabrikam.atlassian.net'

/** An epic with three tickets, one of them done, and two tickets in none. */
async function shopTickets() {
  const jira = await ownJira(0, ['Epic', 'Anforderung', 'Bug'])
  const add = async (ticket: Record<string, unknown>) => (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, ...ticket })).key
  const epic = await add({ title: 'Basket', type: 'Epic' })
  const share = await add({ title: 'Share a basket', type: 'Anforderung', status: 'In Progress', parent: epic, components: ['Basket'] })
  const total = await add({ title: 'The total is wrong', type: 'Bug', parent: epic, text: 'Waits for the new tax rates.' })
  await add({ title: 'Keep a basket', type: 'Anforderung', status: 'Erledigt', parent: epic })
  await add({ title: 'Search is slow', type: 'Bug' })
  await add({ title: 'Print an order', type: 'Anforderung' })
  return { jira, epic, share, total }
}

const tab = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/tickets`
const part = (page: Page, name: string) => page.locator(`[data-mapping-section="${name}"]`)
const choice = (page: Page, name: string) => page.getByRole('combobox', { name: m('becomesOf', { name }), exact: true })
const count = (page: Page, name: string) => page.locator(`[data-mapping-number="${name}"]`)
const chat = (page: Page) => page.locator('[data-agent-chat]')

/** The number of each line, and that they are all the tickets there are. */
async function expectNumbers(page: Page, numbers: Record<string, number>): Promise<void> {
  for (const [name, n] of Object.entries(numbers)) await expect(count(page, name)).toHaveAttribute('data-count', String(n))
  const [read, lines] = await page.evaluate(() => [document.querySelector('[data-mapping-read]')!.getAttribute('data-mapping-read'), [...document.querySelectorAll('[data-mapping-number]')].map((line) => Number(line.getAttribute('data-count')))] as const)
  expect(lines.reduce((sum, n) => sum + n, 0)).toBe(Number(read))
}
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('an Owner changes what a type becomes, saves it as a set, the numbers follow, and a second project starts from the set', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const [shop, second] = [await createProject(team, { name: 'Shop', key: 'SHP' }), await createProject(team, { name: 'Second shop', key: 'SEC' })]
  const { jira } = await shopTickets()
  const connectionId = await connected(team, jira)
  const [trackerId] = await Promise.all([copied(team, shop.id, connectionId, jira, 6), copied(team, second.id, connectionId, jira, 6)])
  const link = page.locator('[data-tracker-mapping-link]')

  await test.step('what Nexgile suggests: "Anforderung" is a feature, "Erledigt" is done', async () => {
    await openShown(page, team, tab(team, 'SHP'), link)
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 2, name: m('title', { project: jira.name }) })).toBeFocused()
    await expect(page.getByText(m('proposal'))).toBeVisible()
    await expect(choice(page, 'Epic')).toHaveValue('feature')
    await expect(choice(page, 'Anforderung')).toHaveValue('story')
    await expect(choice(page, 'Bug')).toHaveValue('bug')
    await expect(choice(page, 'Erledigt')).toHaveValue('done')
    await expectNumbers(page, { propose: 4, imported: 0, done: 1, features: 1 })
    await expect(part(page, 'sets')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  await test.step('a change stays when the person looks elsewhere; Discard takes it back', async () => {
    await choice(page, 'Bug').selectOption('left_out')
    await expect(page.locator('[data-mapping-numbers-old]')).toHaveText(m('numbers.saved'))
    await page.locator('[data-mapping-back]').click()
    await expect(link).toBeFocused()
    await page.goBack()
    await expect(choice(page, 'Bug')).toHaveValue('left_out')
    await page.locator('[data-mapping-discard]').click()
    await expect(choice(page, 'Bug')).toHaveValue('bug')
    await expect(page.locator('[data-mapping-numbers-old], [data-mapping-discard]')).toHaveCount(0)
  })

  await test.step('saved also as a set, by keyboard; the numbers follow, and a reload keeps it', async () => {
    await choice(page, 'Bug').selectOption('left_out')
    await page.locator('[data-mapping-group="component"]').focus()
    await page.keyboard.press('Space')
    await page.locator('[data-mapping-save-as]').fill('Shops, ohne Fehler 🛒')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-mapping-notice]')).toHaveText(m('savedAs', { name: 'Shops, ohne Fehler 🛒' }))
    await expect(page.getByText(m('proposal'))).toHaveCount(0)
    await expectNumbers(page, { propose: 2, imported: 0, done: 1, features: 1, type: 2 })
    await expect(page.locator('[data-mapping-save-as]')).toHaveValue('')
    await reloadShown(page, team, part(page, 'sets'))
    await expect(choice(page, 'Bug')).toHaveValue('left_out')
    await expect(page.locator('[data-mapping-group="component"]')).toBeChecked()
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 720 })
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 720 })
  })

  await test.step('tickets that nobody changed since a day are left out: all of them, as they are from today', async () => {
    const before = await clientOf(team).call('specs.trackers.mapping', { params: { orgId: team.orgId, trackerId } })
    await page.locator('[data-mapping-since]').fill('2020-01-01')
    await page.locator('[data-mapping-save]').click()
    await expect(page.locator('[data-mapping-notice]')).toHaveText(m('saved'))
    const { mapping } = await clientOf(team).call('specs.trackers.mapping', { params: { orgId: team.orgId, trackerId } })
    expect([mapping.notChangedSince, mapping.numbers]).toEqual(['2020-01-01', before.mapping.numbers])
    await expect(page.locator('[data-mapping-since]')).toHaveValue('2020-01-01')
  })

  await test.step('somebody else saved meanwhile: the person is told, keeps their choice, and saves again', async () => {
    const at = { params: { orgId: team.orgId, trackerId } }
    const { mapping } = await clientOf(team).call('specs.trackers.mapping', at)
    const { types, statuses, resolutions, fields, notChangedSince } = mapping
    const kept = { types: types.map(({ id, name, to }) => ({ id, name, to })), statuses: statuses.map(({ id, name, to }) => ({ id, name, to })), resolutions: resolutions.map(({ name, dropped }) => ({ name, dropped })), fields, notChangedSince, groupBy: 'epic' as const }
    await clientOf(team).call('specs.trackers.saveMapping', { ...at, body: { mapping: kept } })
    // Chromium logs the refused save by itself; the page tells the person
    consoleGuard.allow(/status of 409/)
    await choice(page, 'Bug').selectOption('bug')
    await page.locator('[data-mapping-save]').click()
    await expect(part(page, 'save').getByRole('alert')).toContainText(m('errors.changed'))
    await expect(choice(page, 'Bug')).toHaveValue('bug')
    await page.locator('[data-mapping-discard]').click()
    await expect(choice(page, 'Bug')).toHaveValue('left_out')
    await expect(page.locator('[data-mapping-group="epic"]')).toBeChecked()
    await page.locator('[data-mapping-group="component"]').check()
    await page.locator('[data-mapping-save]').click()
    await expect(page.locator('[data-mapping-notice]')).toHaveText(m('saved'))
  })

  await test.step('the second project fills its page in from the set, and saves it', async () => {
    await openShown(page, team, tab(team, 'SEC'), link)
    await link.click()
    await expect(choice(page, 'Bug')).toHaveValue('bug')
    await expect(page.locator('[data-mapping-set-use]')).toBeDisabled()
    await page.locator('[data-mapping-set]').selectOption({ label: 'Shops, ohne Fehler 🛒' })
    await page.locator('[data-mapping-set-use]').click()
    await expect(page.locator('[data-mapping-notice]')).toHaveText(m('sets.used', { name: 'Shops, ohne Fehler 🛒' }))
    await expect(choice(page, 'Bug')).toHaveValue('left_out')
    // nothing is saved yet
    await expectNumbers(page, { propose: 4, imported: 0, done: 1, features: 1 })
    await page.locator('[data-mapping-save]').click()
    await expectNumbers(page, { propose: 2, imported: 0, done: 1, features: 1, type: 2 })
  })

  await test.step('deleting the set asks first; what the projects saved stays', async () => {
    await page.locator('[data-mapping-set]').selectOption({ label: 'Shops, ohne Fehler 🛒' })
    await page.locator('[data-mapping-set-remove]').click()
    const dialog = page.locator('dialog[data-settings-dialog="remove-mapping-set"]')
    await expect(dialog).toContainText(m('sets.removeHelp'))
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-mapping-set-remove]')).toBeFocused()
    await page.keyboard.press('Enter')
    await dialog.locator('[data-mapping-set-remove-confirm]').click()
    await expect(page.locator('[data-mapping-notice]')).toHaveText(m('sets.removed', { name: 'Shops, ohne Fehler 🛒' }))
    await expect(part(page, 'sets')).toHaveCount(0)
    await reloadShown(page, team, part(page, 'types'))
    await expect(choice(page, 'Bug')).toHaveValue('left_out')
  })
})

test('the import: the request and the skill are filled in, two tickets become work items in their state, once, and count as imported', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  const { jira, share, total } = await shopTickets()
  const trackerId = await copied(team, project.id, await connected(team, jira), jira, 6)
  const { page } = team.owner
  const mapping = `${tab(team, 'SHP')}?mapping=${trackerId}`

  await openShown(page, team, mapping, page.locator('[data-tracker-import]'))
  await page.locator('[data-tracker-import]').click()
  await expect(chat(page).locator('[data-chat-skill="import-from-jira"]')).toBeVisible()
  await expect(chat(page).locator('[data-chat-question]')).toHaveValue(en('specs.trackers.import.request', { tracker: 'Jira', key: jira.key, address: SITE }))
  await expect(chat(page).locator('[data-chat-message]')).toHaveCount(0)
  await chat(page).locator('[data-chat-send]').click()
  await expect(chat(page).locator('[data-chat-message="person"]')).toHaveCount(1)

  const { items: chats } = await clientOf(team).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} as never })
  const ticket = (key: string) => ({ url: `${SITE}/browse/${key}`, title: key })
  const proposal = (id: string): AgentChatProposal => ({
    id,
    kind: 'work_items',
    summary: 'The open tickets of Basket',
    specId: null,
    items: [
      { title: 'Share a basket', type: 'feature', status: 'in_progress', link: ticket(share) },
      { title: 'Show the right total', type: 'bug', status: 'blocked', blockedReason: 'Waits for the new tax rates', link: ticket(total) },
    ],
    applied: null,
  })
  await finishWith(chats[0]!.id, `Basket (${jira.key}-1): 4 read = 2 proposed + 0 imported before + 1 done + 1 epic + 0 left out.`, { proposals: [proposal('p1'), proposal('p2')] })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/ask?chat=${chats[0]!.id}`, chat(page))
  const cards = chat(page).locator('[data-proposal-kind="work_items"]')
  await expect(cards).toHaveCount(2, { timeout: 30_000 })
  const blocked = cards.nth(0).locator('[data-proposal-item]').nth(1)
  await expect(blocked.locator('[data-proposal-item-status]')).toHaveText(en('specs.agent.chat.proposal.itemStatus', { status: en('specs.workItems.status.blocked') }))
  await blocked.locator('summary').click()
  await expect(blocked.locator('[data-proposal-item-blocked]')).toContainText('Waits for the new tax rates')
  await expectNoSeriousViolations(page, { include: '[data-agent-chat]' })

  await cards.nth(0).locator('[data-proposal-apply]').click()
  await expect(cards.nth(0).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  await cards.nth(1).locator('[data-proposal-apply]').click()
  await expect(cards.nth(1).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  await expect(cards.nth(1)).toContainText(en('specs.agent.chat.proposal.duplicates_other', { keys: 'SHP-1, SHP-2', count: 2 }))
  const { items } = await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } as never })
  expect(items.map((item) => [item.key, item.title, item.type, item.status]).toSorted()).toEqual([
    ['SHP-1', 'Share a basket', 'feature', 'in_progress'],
    ['SHP-2', 'Show the right total', 'bug', 'blocked'],
  ])

  await openShown(page, team, mapping, part(page, 'numbers'))
  await expectNumbers(page, { propose: 2, imported: 2, done: 1, features: 1 })
})

test('an Editor reads it and may import, a Viewer only reads, another organisation finds nothing, and the switch takes the import away', async ({ page, browser, specsTeam, signInAs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { jira } = await shopTickets()
  const trackerId = await copied(team, project.id, await connected(team, jira), jira, 6)
  const mapping = `${tab(team, 'SHP')}?mapping=${trackerId}`
  const params = { orgId: team.orgId, trackerId }
  const { mapping: view } = await clientOf(team).call('specs.trackers.mapping', { params })
  const body = { mapping: { types: view.types.map(({ id, name, to }) => ({ id, name, to })), statuses: [], resolutions: [], fields: view.fields, notChangedSince: null, groupBy: view.groupBy } }

  for (const [email, imports] of [[EDITOR, 1], [VIEWER, 0]] as const) {
    const person = team.people[email]!
    await openShown(person.page, team, mapping, person.page.getByText(m('readOnly')))
    await expect(part(person.page, 'types').locator('[data-mapping-row]').filter({ hasText: 'Anforderung' })).toContainText(m('type.story'))
    await expect(person.page.locator('[data-tracker-mapping] :is(select, input, [data-mapping-save])')).toHaveCount(0)
    await expect(person.page.locator('[data-tracker-import]')).toHaveCount(imports)
    await expectNoSeriousViolations(person.page)
    await expect(clientOf(team, person).call('specs.trackers.saveMapping', { params, body })).rejects.toMatchObject({ status: 403 })
  }

  await setFlag('specs.agent_tracker_items', '--deny-org', team.orgSlug)
  await openShown(team.owner.page, team, mapping, part(team.owner.page, 'save'))
  await expect(team.owner.page.locator('[data-tracker-import]')).toHaveCount(0)
  // a Jira project that is not there any more
  team.owner.consoleGuard.allow(/status of 404/)
  // a Jira project that is not there any more
  team.owner.consoleGuard.allow(/status of 404/)
  await openShown(team.owner.page, team, `${tab(team, 'SHP')}?mapping=${randomUUID()}`, team.owner.page.locator('[data-specs-problem="specs.trackers.errors.gone"]'))
  await team.owner.page.locator('[data-mapping-back]').click()
  await expect(team.owner.page.locator('[data-tracker]')).toHaveCount(1)

  await signInAs(page, 'owner@globex.test', mapping)
  await expect(page.locator('[data-tracker-mapping]')).toHaveCount(0)
})
