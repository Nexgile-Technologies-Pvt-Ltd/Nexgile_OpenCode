/**
 * JSY-4 (#1093): tickets of **Azure DevOps Boards**, on the local stack and its made-up Azure DevOps
 * (`infra/dev/fake-azure-devops.ts`), with the stack's own jobs. What is the same for each tracker is in the tests of Jira
 * (`specs-jira-*.e2e.ts`); here is what is not:
 *
 * - An Owner reads what each scope is for, connects with a token, copies a project of the process Scrum, and finds what the
 *   tickets become filled in from the ready mapping, a state that the company added too.
 * - Nexgile makes the service hooks, a change there is on the open page within seconds, a state chosen here is in Azure
 *   DevOps, and what a rule refuses stands on the item in its words. A person may make the hooks by hand instead, with the
 *   address and the header that the page tells once.
 * - A token that could change work items is stored after a question only. An application signs in with its secret, by
 *   keyboard; a wrong one is refused at its field.
 * - An Editor and a Viewer read it without a button, another organisation finds nothing.
 * axe on each state, and nothing scrolls sideways at 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { expectSetInTicket } from './support/item-screen.ts'
import { copiedBoards, orderBoards, ownBoards, pageThere, seenThere, workItem, type Boards } from './support/own-azure-boards.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const tracker = 'Azure DevOps'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.${key}`, { tracker, ...values })
const c = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)

const tab = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets`
const connections = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/connections`
const item = (team: SpecsTeam, key: string) => specsPaths.item(team.orgSlug, 'SHP', key)
const field = (page: Page, name: string) => page.locator(`[data-item-field="${name}"]`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const line = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const there = (boards: Boards, id: number, says: Partial<Awaited<ReturnType<typeof seenThere>>>) => expect(async () => expect(await seenThere(boards, id)).toMatchObject(says)).toPass({ timeout: 30_000 })

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** A backlog of the process Scrum with a state of the company's own; two of its items have a work item here. */
async function backlog(team: SpecsTeam) {
  const boards = await ownBoards('Scrum')
  await orderBoards('board', { organisation: boards.organisation, project: boards.project, state: { type: 'Product Backlog Item', name: 'Wartet auf den Kunden', category: 'InProgress' }, hooksFor: { [boards.reader]: true } })
  const epic = await workItem(boards, { title: 'Returns', type: 'Epic' })
  const label = await workItem(boards, { title: 'Print a return label', state: 'Wartet auf den Kunden', parent: epic, priority: 1, tags: ['returns'] })
  const total = await workItem(boards, { title: 'The total is wrong', type: 'Bug', state: 'New' })
  await workItem(boards, { title: 'Was built last year', state: 'Done' })
  const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
  const link = async (id: number, title: string) => {
    const { key } = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title, status: 'ready' } }, { idempotencyKey: randomUUID() })
    await clientOf(team).call('specs.workItems.addLink', { params: { orgId: team.orgId, key }, body: { kind: 'external', url: pageThere(boards, id), title: `#${id}` } })
  }
  return { boards, projectId, label, total, link }
}

test('an Owner connects Azure DevOps with a token and copies a project, and the ready mapping leaves no question', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { boards } = await backlog(team)
  const secret = boards.tokens.reader
  const traffic: string[] = []
  page.on('request', request => {
    if (`${request.url()} ${request.postData() ?? ''}`.includes(secret)) traffic.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })

  await test.step('the scopes in words, the guide, and an address copied from the browser', async () => {
    await openShown(page, team, connections(team), page.locator('[data-connection-action="connect"]'))
    await page.locator('[data-connection-action="connect"]').click()
    await dialog(page, 'connect').locator('[data-choice="kind:azure_devops"]').check()
    await expect(page.locator('[data-connection-rights="azure_devops"] [data-right]')).toHaveText([`vso.project${c('right.azureProject')}`, `vso.work${c('right.azureWork')}`, `Readers${c('right.azureReaders')}`])
    await expect(page.locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-azure-boards')
    await line(page, 'name').fill('Our boards')
    await line(page, 'address').fill(`${boards.address}/${encodeURIComponent(boards.project)}/_boards`)
    await dialog(page, 'connect').locator('[data-choice="proof:token"]').check()
    await expect(line(page, 'tenant')).toHaveCount(0)
    await line(page, 'token').fill(secret)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await page.locator('[data-connection-save]').click()
    const connection = page.locator('[data-connection]')
    await expect(connection).toHaveAttribute('data-connection-state', 'ok')
    await expect(connection.locator('[data-connection-address]')).toHaveText(boards.address)
    await expect(connection.locator('[data-connection-next]')).toHaveText(c('azureDevOps.next'))
    await expect(connection.locator('[data-connection-finding]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  const card = page.locator('[data-tracker]')
  await test.step('find the project by a part of its name and copy it', async () => {
    await openShown(page, team, tab(team), page.locator('[data-tracker-add]'))
    await page.locator('[data-tracker-add]').click()
    const add = dialog(page, 'add-trackers')
    await add.locator('[data-tracker-search]').fill('zahlung')
    await expect(add.locator('[data-tracker-choice]')).toHaveCount(1)
    await add.locator('[data-tracker-choice]').getByRole('button').click()
    await expect(add.locator('[data-tracker-choice]').getByRole('button')).toHaveText(w('add.there'))
    await expectNoSeriousViolations(page)
    await add.getByRole('button', { name: w('add.done') }).click()
    await expect(card).toHaveAttribute('data-tracker-phase', 'ready', { timeout: 45_000 })
    await expect(card.locator('[data-tracker-tickets]')).toHaveText(w('tickets_other', { number: '4' }))
    await expect(card.locator('[data-tracker-seen]')).toHaveText(w('seen_other', { number: '4' }))
    await expectNoOverflow(page)
  })

  await test.step('what the tickets become: the mapping for Scrum, with the state that the company added', async () => {
    await page.locator('[data-tracker-mapping-link]').click()
    await expect(page.locator('[data-mapping-ready]')).toHaveText(w('mapping.ready', { name: 'Azure DevOps Scrum', version: 1 }))
    const becomes = (name: string) => page.getByRole('combobox', { name: w('mapping.becomesOf', { name }), exact: true })
    await expect(becomes('Epic')).toHaveValue('feature')
    await expect(becomes('Product Backlog Item')).toHaveValue('story')
    await expect(becomes('Bug')).toHaveValue('bug')
    await expect(becomes('Wartet auf den Kunden')).toHaveValue('blocked')
    await expect(becomes('Done')).toHaveValue('done')
    for (const [name, count] of Object.entries({ propose: 2, done: 1, features: 1 })) await expect(page.locator(`[data-mapping-number="${name}"]`)).toHaveAttribute('data-count', String(count))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await reloadShown(page, team, page.locator('[data-mapping-ready]'))
  expect(traffic).toEqual([`POST /api/v1/orgs/${team.orgId}/knowledge-connections`])
  expect(await page.content()).not.toContain(secret)
  expect(await browserStorageText(page)).not.toContain(secret)
})

test('service hooks bring a change to the open page, a state goes the other way, and a refusal stands there in its words', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { boards, projectId, label, total, link } = await backlog(team)
  await link(label, 'My words for the label')
  await link(total, 'My words for the total')
  const trackerId = await copiedBoards(team, projectId, boards, 4)
  const settings = `${tab(team)}?sync=${trackerId}`
  const notice = page.locator('[data-sync-notice]')
  const hooks = async () => (await orderBoards<{ subscriptions: Array<{ url: string; status: string }> }>('board', { organisation: boards.organisation, project: boards.project })).subscriptions

  await test.step('Nexgile makes the service hooks, and a change is on the open page within seconds', async () => {
    await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: { status: 'nexgile' } } })
    await openShown(page, team, settings, page.locator('[data-sync-webhook="none"]'))
    await expect(page.locator('[data-mapping-section="webhook"]')).toContainText('With a webhook, Azure DevOps tells it by itself')
    await page.locator('[data-sync-webhook-action="nexgile"]').click()
    await expect(notice).toHaveText(w('sync.webhook.made'))
    expect((await hooks()).length).toBe(5)
    await expectNoSeriousViolations(page)

    await openShown(page, team, item(team, 'SHP-1'), page.locator('[data-item-ticket]'))
    await expect(page.locator('[data-item-title]')).toHaveText('Print a return label')
    await expect(page.locator('[data-item-ticket] [data-ticket-link]')).toHaveAttribute('href', pageThere(boards, label))
    const whereItIsSet = en('specs.workItems.ticket.setInJira', { tracker, key: `#${label}` })
    await expectSetInTicket(page, 'priority', { value: 'urgent', shown: en('specs.workItems.priority.urgent') }, whereItIsSet)
    await workItem(boards, { id: label, title: 'Rücksendeschein drucken 🏷️', priority: 4 })
    await expect(page.locator('[data-item-title]')).toHaveText('Rücksendeschein drucken 🏷️', { timeout: 30_000 })
    await expectSetInTicket(page, 'priority', { value: 'low', shown: en('specs.workItems.priority.low') }, whereItIsSet)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('Start asks for a token that may write; one that only reads is refused at its field', async () => {
    team.owner.consoleGuard.allow(/status of 400/)
    await openShown(page, team, settings, page.locator('[data-sync-webhook="heard"]'))
    await expect(page.locator(`[data-sync-row="#${total} status"]`)).toContainText('“New” becomes “Approved”')
    await expect(page.locator(`[data-sync-row="#${label} status"]`)).toContainText('“Wartet auf den Kunden” becomes “Approved”')
    await page.locator('[data-sync-sending-action="start"]').click()
    const start = dialog(page, 'start-sending')
    await start.locator('[data-choice="proof:token"]').check()
    await line(page, 'token').fill(boards.tokens.reader)
    await start.locator('[data-sync-start-confirm]').click()
    await expect(line(page, 'token')).toHaveAttribute('aria-invalid', 'true')
    await expect(line(page, 'token')).toBeFocused()
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    expect((await seenThere(boards, label)).state).toBe('Wartet auf den Kunden')
    await line(page, 'token').fill(boards.tokens.writer)
    await page.keyboard.press('Enter')
    await expect(notice).toHaveText(w('sync.sending.started'))
    await there(boards, label, { state: 'Approved' })
  })

  await test.step('a state chosen here is there; what a rule refuses stands here in its words, and Try again sends it', async () => {
    await openShown(page, team, item(team, 'SHP-1'), page.locator('[data-item-ticket-sends="yes"]'))
    await field(page, 'status').selectOption('done')
    await there(boards, label, { state: 'Done' })
    const rule = 'Only <the lead> may reopen it.'
    await orderBoards('board', { organisation: boards.organisation, project: boards.project, refuse: { 'System.State': rule } })
    await field(page, 'status').selectOption('in_progress')
    const refused = page.locator('[data-item-ticket-problem="refused"]')
    await expect(refused).toContainText(rule, { timeout: 30_000 })
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await orderBoards('board', { organisation: boards.organisation, project: boards.project, refuse: { 'System.State': null } })
    await page.locator('[data-item-ticket-retry]').click()
    await expect(refused).toHaveCount(0, { timeout: 30_000 })
    await there(boards, label, { state: 'Committed' })
  })

  await test.step('made by hand instead: the address and the header stand there once', async () => {
    await openShown(page, team, settings, page.locator('[data-sync-webhook-action="remove"]'))
    await page.locator('[data-sync-webhook-action="remove"]').click()
    // asked first
    const question = page.locator('[data-settings-dialog="sync-end-webhook"]')
    await expect(question).toContainText(w('sync.webhook.removeTitle'))
    await question.getByRole('button', { name: w('sync.webhook.remove') }).click()
    await expect(page.locator('[data-sync-webhook]')).toHaveAttribute('data-sync-webhook', 'none')
    await expect(question).toHaveCount(0)
    await expect(async () => expect(await hooks()).toEqual([])).toPass({ timeout: 30_000 })
    await page.locator('[data-sync-webhook-action="person"]').click()
    const told = (name: string) => page.locator(`[data-told="${name}"] dd`).first().innerText()
    const [url, header] = [await told('url'), await told('secret')]
    expect(header).toMatch(/^X-Nexgile-Secret:\S{20,}$/)
    await expect(page.locator('[data-told="jql"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await orderBoards('service_hook', { organisation: boards.organisation, project: boards.project, url, header })
    await openShown(page, team, item(team, 'SHP-2'), page.locator('[data-item-ticket]'))
    await workItem(boards, { id: total, title: 'The total is right again' })
    await expect(page.locator('[data-item-title]')).toHaveText('The total is right again', { timeout: 30_000 })
    await openShown(page, team, settings, page.locator('[data-sync-webhook="heard"]'))
    expect(await page.content()).not.toContain(header.split(':')[1])
  })
})

test('a token that could write is stored after a question, and an application signs in by keyboard; a wrong secret is refused at its field', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const boards = await ownBoards('Agile')
  const [clientId, secret] = [randomUUID(), `made-up-${randomUUID()}`]
  await orderBoards('app', { clientId, name: 'Nexgile Specs', secret })
  await orderBoards('user', { organisation: boards.organisation, identity: clientId, projects: { [boards.project]: 'reader' } })
  // the token that could write, and the wrong secret
  consoleGuard.allow(/status of 4(?:00|09|22)/)
  const connect = async () => {
    await openShown(page, team, connections(team), page.locator('[data-connection-action="connect"]').first())
    await page.locator('[data-connection-action="connect"]').first().click()
    await dialog(page, 'connect').locator('[data-choice="kind:azure_devops"]').check()
    await line(page, 'address').fill(boards.address)
  }

  await test.step('a token with the scope to write: the question, Back, and one that only reads', async () => {
    await connect()
    await line(page, 'name').fill('By a token')
    await dialog(page, 'connect').locator('[data-choice="proof:token"]').check()
    await line(page, 'token').fill(boards.tokens.both)
    await page.locator('[data-connection-save]').click()
    await expect(page.locator('[data-excess-question]')).toContainText('vso.work_write')
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await dialog(page, 'connect').getByRole('button', { name: c('back') }).click()
    await expect(line(page, 'token')).toBeFocused()
    await line(page, 'token').fill(boards.tokens.reader)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-connection][data-connection-state="ok"]')).toHaveCount(1)
  })

  await test.step('an application with its secret, by keyboard', async () => {
    await connect()
    await line(page, 'name').fill('By an application')
    await dialog(page, 'connect').locator('[data-choice="proof:certificate"]').focus()
    await page.keyboard.press('ArrowDown')
    await expect(dialog(page, 'connect').locator('[data-choice="proof:secret"]')).toBeChecked()
    await expect(line(page, 'token')).toHaveCount(0)
    await line(page, 'tenant').fill('fabrikam.onmicrosoft.com')
    await line(page, 'clientId').fill(clientId)
    await line(page, 'places').fill(boards.project)
    await line(page, 'secret').fill('made-up-and-not-the-one')
    await page.keyboard.press('Enter')
    await expect(line(page, 'secret')).toHaveAttribute('aria-invalid', 'true')
    await expect(line(page, 'secret')).toBeFocused()
    await expectNoSeriousViolations(page)
    await line(page, 'secret').fill(secret)
    await page.keyboard.press('Enter')
    const made = page.locator('[data-connection]').filter({ hasText: 'By an application' })
    await expect(made).toHaveAttribute('data-connection-state', 'ok')
    await expect(made.locator(`[data-place="${boards.project}"]`)).toHaveAttribute('data-place-access', 'read')
    await expectNoOverflow(page)
  })
})

test('an Editor and a Viewer read it without a button, another organisation finds nothing, and with the switch off nothing arrives', async ({ page, browser, specsTeam, signInAs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { boards, projectId, label, link } = await backlog(team)
  await link(label, 'My words for the label')
  await addProjectMember(team, projectId, EDITOR, 'editor')
  await addProjectMember(team, projectId, VIEWER, 'viewer')
  const trackerId = await copiedBoards(team, projectId, boards, 4)
  await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: {} } })

  for (const email of [EDITOR, VIEWER]) {
    const person = team.people[email]!
    await openShown(person.page, team, tab(team), person.page.locator('[data-tracker]'))
    await expect(person.page.locator('[data-tracker-action], [data-tracker-add]')).toHaveCount(0)
    await openShown(person.page, team, `${tab(team)}?sync=${trackerId}`, person.page.locator('[data-tracker-sync]'))
    await expect(person.page.locator('[data-tracker-sync] :is(select, input, button)')).toHaveCount(0)
    await expectNoSeriousViolations(person.page)
    await expect(clientOf(team, person).call('specs.trackerSync.makeWebhook', { params: { orgId: team.orgId, trackerId }, body: { by: 'nexgile' } })).rejects.toMatchObject({ status: 403 })
    await openShown(person.page, team, item(team, 'SHP-1'), person.page.locator('[data-item-ticket]'))
    await expect(person.page.locator('[data-item-title]')).toHaveText('Print a return label')
  }

  await clientOf(team).call('specs.trackerSync.makeWebhook', { params: { orgId: team.orgId, trackerId }, body: { by: 'nexgile' } })
  await setFlag('specs.tracker_sync', '--deny-org', team.orgSlug)
  await workItem(boards, { id: label, title: 'Nobody here hears of this' })
  const owner = team.owner.page
  await openShown(owner, team, `${tab(team)}?sync=${trackerId}`, owner.getByText(w('sync.off')))
  await openShown(owner, team, item(team, 'SHP-1'), owner.locator('[data-item-title]'))
  await expect(owner.locator('[data-item-title]')).toHaveText('Print a return label')

  await signInAs(page, 'owner@globex.test', tab(team))
  await expect(page.locator('[data-trackers], [data-tracker]')).toHaveCount(0)
})
