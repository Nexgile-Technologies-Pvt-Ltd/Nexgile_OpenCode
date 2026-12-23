/**
 * JSY-1.1 (#1087): tickets read from a Jira, on the local stack and its made-up Jira (`infra/dev/fake-documents.ts`), with
 * the stack's own jobs:
 *
 * - An Owner reads what each right is for, connects a Jira Cloud without naming projects, and finds on its card where the
 *   projects are chosen. In a project's settings they search the Jira project, copy its tickets (a double click copies
 *   once), and compare the number the account sees with Jira. A ticket that changes in Jira follows with Read now; asking
 *   again at once is refused in words. The token is nowhere afterwards.
 * - While Jira asks Nexgile to wait, the card says so and until when, then the reading goes on by itself. By keyboard:
 *   pause and resume, the own fields with their limit, and remove, which asks about the copy and picks nothing.
 * - An Editor and a Viewer read the same words without a button and the API refuses them; another organisation's member
 *   finds no such page; with the kill switch off the tab is gone.
 * axe on the tab, its details and each dialog, and nothing scrolls sideways at 320 px.
 *
 * Each test makes its own Jira project and account on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.${key}`, values)
const c = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)

/** Orders something of the made-up Jira. */
async function order<T = Record<string, unknown>>(command: 'jira' | 'ticket' | 'token' | 'fail', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A Jira project of this test alone, and an account that may read it. */
async function ownJira(tickets: number) {
  const tag = randomUUID().slice(0, 6).toUpperCase()
  const [key, person, token] = [`J${tag}`, `reader-${tag.toLowerCase()}@fabrikam.test`, `made-up-${randomUUID()}`]
  await order('token', { product: 'cloud', of: 'jira', token, person, scopes: ['read:jira-work', 'read:jira-user'] })
  const { id } = await order<{ id: string }>('jira', { product: 'cloud', project: key, name: `Shop ${tag}`, tickets, types: ['Epic', 'Story', 'Bug', 'Anforderung'], readers: [person] })
  return { key, id, name: `Shop ${tag}`, token }
}
type Jira = Awaited<ReturnType<typeof ownJira>>

/** The same through the API, for the tests that are not about connecting. */
async function connected(team: SpecsTeam, jira: Jira): Promise<string> {
  const { connection } = await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'jira_cloud', name: 'Our Jira', address: 'https://fabrikam.atlassian.net', credential: { token: jira.token }, places: [jira.key] } }, { idempotencyKey: randomUUID() })
  return connection.id
}

const tab = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/tickets`
const section = (page: Page) => page.locator('[data-trackers]')
const card = (page: Page, jira: Pick<Jira, 'key'>) => page.locator(`[data-tracker-key="${jira.key}"]`)
const action = (page: Page, jira: Pick<Jira, 'key'>, what: 'read' | 'fields' | 'pause' | 'resume' | 'remove') => card(page, jira).locator(`[data-tracker-action="${what}"]`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
/** The card reads again every 5 seconds while Jira is read. */
const READ_MS = 45_000

async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('an Owner connects a Jira, copies a project, compares the numbers, and a change in Jira follows', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Shop', key: 'SHP' })
  const jira = await ownJira(230)
  // asked again at once
  consoleGuard.allow(/status of 429/)
  const traffic: string[] = []
  page.on('request', request => {
    if (`${request.url()} ${request.postData() ?? ''}`.includes(jira.token)) traffic.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })

  await test.step('without a connection the dialog leads to the connections', async () => {
    await openShown(page, team, tab(team, 'SHP'), page.locator('[data-tracker-add]'))
    await expect(page.locator('[data-trackers-none]')).toHaveText(w('none'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-tracker-add]').click()
    await dialog(page, 'add-trackers').locator('[data-tracker-connect]').click()
    await expect(page.getByRole('heading', { level: 1, name: c('title') })).toBeVisible()
  })

  await test.step('connect it: the rights in words, and no project has to be named', async () => {
    await page.locator('[data-connection-action="connect"]').click()
    await dialog(page, 'connect').locator('[data-choice="kind:jira_cloud"]').check()
    await expect(page.locator('[data-connection-rights="jira_cloud"] [data-right]')).toHaveText([`read:jira-work${c('right.jiraWork')}`, `read:jira-user${c('right.jiraUser')}`, `Browse projects${c('right.jiraBrowse')}`])
    await expect(page.locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-jira')
    await page.locator('[data-connection-field="name"]').fill('Our Jira')
    await page.locator('[data-connection-field="address"]').fill('https://fabrikam.atlassian.net/jira/projects')
    await page.locator('[data-connection-field="token"]').fill(jira.token)
    await expectNoSeriousViolations(page)
    await page.locator('[data-connection-save]').click()
    const connection = page.locator('[data-connection]')
    await expect(connection).toHaveAttribute('data-connection-state', 'ok')
    await expect(connection.locator('[data-connection-address]')).toHaveText('https://fabrikam.atlassian.net')
    await expect(connection).toContainText(c('jira.everyProject'))
    await expect(connection.locator('[data-connection-next]')).toHaveText(c('jira.next'))
    await expect(connection.locator('[data-connection-finding]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  await test.step('find the project and copy it; a double click copies once', async () => {
    await openShown(page, team, tab(team, 'SHP'), page.locator('[data-tracker-add]'))
    await page.locator('[data-tracker-add]').click()
    const add = dialog(page, 'add-trackers')
    await add.locator('[data-tracker-search]').fill('nothing has this name')
    await expect(add.locator('[data-tracker-choices-none]')).toHaveText(w('add.noMatch'))
    await add.locator('[data-tracker-search]').fill(jira.key.toLowerCase())
    const choice = add.locator(`[data-tracker-choice="${jira.key}"]`)
    await expect(choice).toBeVisible()
    await expect(add.locator('[data-tracker-choice]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await choice.getByRole('button').dblclick()
    await expect(choice.getByRole('button')).toHaveText(w('add.there'))
    await expect(choice.getByRole('button')).toHaveAttribute('aria-disabled', 'true')
    await add.getByRole('button', { name: w('add.done') }).click()
    await expect(page.locator('[data-tracker]')).toHaveCount(1)
  })

  await test.step('the copy is complete, and says the number to compare with Jira', async () => {
    await expect(card(page, jira)).toHaveAttribute('data-tracker-phase', 'ready', { timeout: READ_MS })
    await expect(card(page, jira).locator('[data-tracker-tickets]')).toHaveText(w('tickets_other', { number: '230' }))
    await expect(card(page, jira).locator('[data-tracker-seen]')).toHaveText(w('seen_other', { number: '230' }))
    await card(page, jira).locator('[data-tracker-detail-toggle]').click()
    await expect(card(page, jira).locator('[data-tracker-table="types"]')).toContainText('Epic')
    await expect(card(page, jira).locator('[data-tracker-table="statuses"]')).toContainText(w('category.done'))
    await expect(card(page, jira).locator('[data-tracker-run="done"]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 720 })
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 720 })
  })

  await test.step('a change in Jira follows with Read now; at once again is refused in words', async () => {
    await order('ticket', { product: 'cloud', key: `${jira.key}-2`, title: 'Changed in Jira', status: 'Done' })
    await order('ticket', { product: 'cloud', project: jira.key, title: 'New in Jira', type: 'Story' })
    await action(page, jira, 'read').click()
    await expect(card(page, jira).locator('[data-tracker-seen]')).toHaveText(w('seen_other', { number: '231' }), { timeout: READ_MS })
    await expect(card(page, jira).locator('[data-tracker-did]')).toContainText(w('did.added_one', { number: '1' }))
    await expect(card(page, jira).locator('[data-tracker-run="done"]')).toHaveCount(2)
    await action(page, jira, 'read').click()
    await expect(card(page, jira).locator('[data-specs-problem="specs.trackers.errors.tooSoon"]')).toBeVisible()
    await expect(action(page, jira, 'read')).toBeFocused()
  })

  await reloadShown(page, team, card(page, jira))
  expect(traffic).toEqual([`POST /api/v1/orgs/${team.orgId}/knowledge-connections`])
  expect(await page.content()).not.toContain(jira.token)
  expect(await browserStorageText(page)).not.toContain(jira.token)
})

test('by keyboard: a wait that Jira asks for, pause and resume, own fields, and remove with the question about the copy', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  const jira = await ownJira(30)
  const connectionId = await connected(team, jira)
  // the choice asks for the project once; the reading's first question is told to wait
  await order('fail', { match: { path: `/project/${jira.id}`, skip: 1, times: 1 }, fault: { kind: 'status', status: 429, retryAfter: 12 } })
  await clientOf(team).call('specs.trackers.add', { params: { orgId: team.orgId, projectId: project.id }, body: { connectionId, externalId: jira.id } }, { idempotencyKey: randomUUID() })
  await openShown(page, team, tab(team, 'SHP'), card(page, jira))

  await expect(card(page, jira).locator('[data-tracker-wait="too_many_requests"]')).toBeVisible({ timeout: 15_000 })
  await expectNoSeriousViolations(page)
  await expect(card(page, jira)).toHaveAttribute('data-tracker-phase', 'ready', { timeout: READ_MS })
  await expect(card(page, jira).locator('[data-tracker-tickets]')).toHaveAttribute('data-tracker-tickets', '30')

  await test.step('pause and resume', async () => {
    await action(page, jira, 'pause').focus()
    await page.keyboard.press('Enter')
    await expect(card(page, jira)).toHaveAttribute('data-tracker-phase', 'paused')
    await expect(card(page, jira).locator('[data-tracker-hint]')).toHaveText(w('hint.paused'))
    // the button that was pressed is gone: the focus is on the project it was about
    await expect(card(page, jira).locator('[data-tracker-name]')).toBeFocused()
    await expect(page.locator('[data-trackers-announcement]')).toHaveText(w('said.paused', { project: jira.name }))
    await action(page, jira, 'resume').focus()
    await page.keyboard.press('Enter')
    await expect(card(page, jira)).toHaveAttribute('data-tracker-phase', 'ready', { timeout: READ_MS })
  })

  await test.step('own fields: choose, save, and every ticket is read again', async () => {
    await action(page, jira, 'fields').focus()
    await page.keyboard.press('Enter')
    const fields = dialog(page, 'tracker-fields')
    const criteria = fields.locator('[data-tracker-field="customfield_10042"]')
    await expect(criteria).toBeVisible()
    await expect(fields.locator('[data-tracker-fields-save]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    await criteria.focus()
    await page.keyboard.press('Space')
    await expect(fields).toContainText(w('fields.legend', { count: 1, max: 10 }))
    await page.keyboard.press('Enter')
    await expect(fields).toHaveCount(0)
    await expect(section(page).getByText(w('fields.saved', { project: jira.name }))).toBeVisible()
    await expect(card(page, jira)).toHaveAttribute('data-tracker-phase', 'ready', { timeout: READ_MS })
    await card(page, jira).locator('[data-tracker-detail-toggle]').click()
    await expect(card(page, jira).locator('[data-tracker-fields="1"]')).toHaveText('Acceptance criteria')
  })

  await test.step('remove: Escape keeps it; nothing is picked; kept, then deleted', async () => {
    await page.setViewportSize({ width: 320, height: 720 })
    await action(page, jira, 'remove').focus()
    await page.keyboard.press('Enter')
    const remove = dialog(page, 'remove-tracker')
    await expect(remove).toContainText(w('removal.question_other', { number: '30' }))
    await expect(remove.getByRole('radio', { checked: true })).toHaveCount(0)
    await expect(remove.locator('[data-tracker-remove]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await page.keyboard.press('Escape')
    await expect(remove).toHaveCount(0)
    await expect(action(page, jira, 'remove')).toBeFocused()

    await page.keyboard.press('Enter')
    await remove.locator('[data-tracker-copy="keep"]').check()
    await remove.locator('[data-tracker-remove]').click()
    await expect(card(page, jira)).toHaveAttribute('data-tracker-phase', 'disconnected')
    await expect(section(page).getByText(w('removal.kept', { project: jira.name }))).toBeVisible()
    await expect(action(page, jira, 'remove')).toHaveText(w('deleteCopy'))
    await action(page, jira, 'remove').click()
    await remove.locator('[data-tracker-remove]').click()
    await expect(page.locator('[data-trackers-none]')).toBeVisible()
    await reloadShown(page, team, page.locator('[data-trackers-none]'))
  })
})

test('Editors and Viewers read it without a button, another organisation finds nothing, and the kill switch takes the tab away', async ({ page, browser, specsTeam, signInAs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const jira = await ownJira(3)
  const connectionId = await connected(team, jira)
  const params = { orgId: team.orgId, projectId: project.id }
  const { tracker } = await clientOf(team).call('specs.trackers.add', { params, body: { connectionId, externalId: jira.id } }, { idempotencyKey: randomUUID() })

  for (const email of [EDITOR, VIEWER]) {
    const person = team.people[email]!
    await openShown(person.page, team, tab(team, 'SHP'), card(person.page, jira))
    await expect(card(person.page, jira)).toHaveAttribute('data-tracker-phase', 'ready', { timeout: READ_MS })
    await expect(person.page.locator('[data-tracker-action], [data-tracker-add]')).toHaveCount(0)
    await card(person.page, jira).locator('[data-tracker-detail-toggle]').click()
    await expect(card(person.page, jira).locator('[data-tracker-run="done"]')).toHaveCount(1)
    await expect(clientOf(team, person).call('specs.trackers.update', { params: { orgId: team.orgId, trackerId: tracker.id }, body: { paused: true } })).rejects.toMatchObject({ status: 403 })
    await expect(clientOf(team, person).call('specs.trackers.choices', { params: { orgId: team.orgId, connectionId }, query: {} })).rejects.toMatchObject({ status: 403 })
  }

  await setFlag('specs.trackers', '--deny-org', team.orgSlug)
  await openShown(team.owner.page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/settings/general`, team.owner.page.locator('[data-settings-tab="members"]'))
  await expect(team.owner.page.locator('[data-settings-tab="tickets"]')).toHaveCount(0)

  await signInAs(page, 'owner@globex.test', tab(team, 'SHP'))
  await expect(page.locator('[data-tracker], [data-tracker-add]')).toHaveCount(0)
})
