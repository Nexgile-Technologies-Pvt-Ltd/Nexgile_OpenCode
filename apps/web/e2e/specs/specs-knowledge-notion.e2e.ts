/**
 * SRC-12 (#915): Notion from the token of an internal connection to a page that is found, on the local stack with its
 * made-up Notion (`infra/dev/fake-documents.ts`) and the real worker:
 *
 * - **Connecting**, at 320 px too: the form asks for a name and the token, and says before that Notion's permissions cannot
 *   be copied. The token of a person is refused, one that could write is a question first. The card has what is shared, and the
 *   token is nowhere afterwards. A new token takes the place of one that Notion refuses.
 * - **Choosing**, by keyboard: what is shared, the pages in a page, a page found by its title, a database; the numbers; and who
 *   reads the copies, which somebody has to say.
 * - **The copies**: a table with a file for each of its rows, found by who was named and by nobody else.
 * - **What changes there** comes with the next sync: a new page, a renamed one, one in the trash, a row with another value.
 * axe on each step. What it shares with the other systems is tested by their files beside this one. Each test has its own
 * connection and pages on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { connectPath, noHits, openSource, panel, searchFor } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const c = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.choose.${key}`, values)
const p = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.places.${key}`, values)
const r = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.readers.${key}`, values)
const JOBS_MS = 60_000

async function order<T = unknown>(command: 'notion' | 'notionpage' | 'notiontable', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** An internal connection of this test alone, and a page that is shared with it. Every title has the test's own tag. */
async function ownNotion(capabilities: string[] = ['read']) {
  const tag = randomUUID().slice(0, 8)
  const connection = `reader-${tag}`
  const { token } = await order<{ token: string }>('notion', { connection, capabilities })
  const named = (title: string) => `${title} ${tag}`
  const page = (title: string, more: Record<string, unknown> = {}) => order<{ id: string; address: string }>('notionpage', { page: named(title), ...more })
  const table = (title: string, more: Record<string, unknown> = {}) => order<{ id: string; address: string }>('notiontable', { table: named(title), ...more })
  return { tag, connection, token, named, page, table }
}

async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
}

const dialog = (page: Page, name = 'choose-place') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const add = (page: Page) => page.locator('[data-knowledge-connect]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-connected]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}

/** Presses Tab until `selector` has the focus, then `key`. */
async function press(page: Page, selector: string, key = 'Enter', max = 60) {
  for (let i = 0; i < max; i += 1) {
    if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector)) return page.keyboard.press(key)
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab did not reach ${selector}`)
}

test('an Owner connects Notion with the token of an internal connection, and replaces one that Notion refuses', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  // refused tokens and the question about one that could write
  consoleGuard.allow(/status of (?:400|409)/)
  const team = await specsTeam(browser, [])
  const [writer, notion] = [await ownNotion(['read', 'insert', 'update']), await ownNotion()]
  await notion.page('Handbook', { share: notion.connection })
  await order('notionpage', { page: notion.named('Handbook'), share: writer.connection })
  const { token: personal } = await order<{ token: string }>('notion', { person: 'Mia Member' })
  const sent: string[] = []
  page.on('request', (request) => {
    if ((request.postData() ?? '').includes(notion.token)) sent.push(`${request.method()} ${new URL(request.url()).pathname.split('/').at(-1)}`)
  })
  const connect = dialog(page, 'connect')
  const submit = connect.getByRole('button', { name: w('connect'), exact: true })
  const card = page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name: 'Our pages', exact: true }) })

  await page.goto(`/o/${team.orgSlug}/settings/connections`)
  await page.getByRole('button', { name: w('connectTitle') }).click()
  await page.locator('[data-choice="kind:notion"]').check()
  const rights = page.locator('[data-connection-rights="notion"]')
  await expect(rights.locator('[data-right]')).toHaveCount(2)
  // before anything is connected or copied
  await expect(rights.locator('[data-connection-readers]')).toHaveText(w('readersNotTold', { system: 'Notion' }))
  await expect(rights.locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-notion')
  // nobody types an address or a page in
  for (const other of ['address', 'places', 'keyFile', 'secret']) await expect(field(page, other)).toHaveCount(0)
  await fits320(page)

  await field(page, 'name').fill('Our pages')
  for (const [token, said] of [['ntn_made_up', w('notion.tokenRefused')], [personal, w('problem.personalToken')]] as const) {
    await field(page, 'token').fill(token)
    await submit.click()
    await expect(field(page, 'token')).toHaveAttribute('aria-invalid', 'true')
    await expect(connect.getByText(said).last()).toBeVisible()
  }
  await expectNoSeriousViolations(page)

  await field(page, 'token').fill(writer.token)
  await submit.click()
  await expect(page.locator('[data-excess-question]')).toContainText(w('excess.tokenRights', { rights: 'Insert content, Update content' }))
  await fits320(page)
  await page.getByRole('button', { name: w('back'), exact: true }).click()
  await expect(field(page, 'token')).toBeFocused()
  await field(page, 'token').fill(notion.token)
  await submit.click()
  await expect(connect).toHaveCount(0)

  await expect(card).toHaveAttribute('data-connection-state', 'ok')
  await expect(card).toContainText(w('notion.pages'))
  await expect(card.locator('[data-place-access="read"]')).toContainText(notion.named('Handbook'))
  await fits320(page)
  expect(sent).toEqual(['POST knowledge-connections'])
  expect(await page.content()).not.toContain(notion.token)
  expect(await browserStorageText(page)).not.toContain(notion.token)

  const { token: next } = await order<{ token: string }>('notion', { connection: notion.connection, refresh: true })
  await card.locator('[data-connection-action="check"]').click()
  await expect(card).toHaveAttribute('data-connection-state', 'failing')
  await expect(card).toContainText(w('notion.tokenRefused'))
  await card.locator('[data-connection-action="credential"]').click()
  const replace = dialog(page, 'replace-connection-credential')
  await field(page, 'token').fill(next)
  await fits320(page)
  await replace.getByRole('button', { name: w('credentialSave'), exact: true }).click()
  await expect(replace).toHaveCount(0)
  await expect(card).toHaveAttribute('data-connection-state', 'ok')

  // nothing is shared any more
  await notion.page('Handbook', { unshare: notion.connection })
  await card.locator('[data-connection-action="check"]').click()
  await expect(card).toContainText(w('notion.nothingShared'))
})

test('a page is chosen by keyboard, somebody says who reads the copies, and what changes there comes with the next sync', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Notes', key: 'NOT' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const notion = await ownNotion()
  const { named } = notion
  await notion.page('Handbook', { text: 'How we work.', share: notion.connection })
  await notion.page('Refunds', { in: named('Handbook'), nested: true, text: `The zebra${notion.tag} rule: money is returned within 5 days.` })
  await notion.page('Salaries', { in: named('Handbook'), close: true })
  await notion.table('Suppliers', { in: named('Handbook'), columns: { Name: 'title', City: 'select' }, rows: 20, add: { Name: named('Screws'), City: 'Graz' } })
  await notion.page('Other notes', { share: notion.connection })
  await switchOn(team)
  await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'notion', name: 'Our pages', credential: { token: notion.token } } }, { idempotencyKey: randomUUID() })
  const mine = row(page, named('Handbook'))
  const here = dialog(page).locator('[data-place-here]')
  const places = dialog(page).locator('[data-place]')
  const viewer = team.people[VIEWER]!.page
  const editor = team.people[EDITOR]!.page
  const filesOf = async () => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id } })).items

  await test.step('what is shared, with the sentence about its permissions; a page by its title', async () => {
    await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))
    await press(page, '[data-knowledge-connect]')
    await expect(here).toHaveText(p('notion.top'))
    await expect(dialog(page).locator('[data-readers-not-told]')).toHaveText(r('notToldBefore', { system: 'Notion' }))
    await expect(places).toHaveCount(2)
    await fits320(page)
    await press(page, '[data-choose-count]')
    await expect(dialog(page).locator('[data-error-summary]')).toContainText(c('place.requiredPage'))
    await expect(dialog(page).locator('[data-error-summary]')).toContainText('Place in Notion')
    await expect(here).toBeFocused()

    await press(page, '[data-place-search]', 'x')
    await expect(dialog(page).locator('[data-place-none]')).toHaveText(p('notion.noneFound'))
    await dialog(page).locator('[data-place-search]').fill('refunds')
    // Enter searches, and does not count anything
    await page.keyboard.press('Enter')
    await expect(places).toHaveCount(1)
    await expect(places).toContainText(named('Refunds'))
    await expect(places.locator('[data-place-look]')).toHaveAccessibleName(p('notion.look', { name: named('Refunds') }))
    await fits320(page)
    await dialog(page).locator('[data-place-search]').fill('')
    await expect(places).toHaveCount(2)
  })

  await test.step('what is in a page, a database, and the page with everything below it', async () => {
    await press(page, '[data-place-open]')
    await expect(here).toHaveText(named('Handbook'))
    await expect(here).toBeFocused()
    // what is closed to the connection is not named
    await expect(places).toHaveCount(2)
    await expect(dialog(page).locator('[data-place="database"]')).toContainText(p('kind.database'))
    await expect(dialog(page).locator('[data-place="database"] [data-place-open]')).toHaveCount(0)
    await press(page, '[data-place="database"] [data-place-choose]')
    await expect(dialog(page).locator('[data-place-help="database"]')).toHaveText(c('place.databaseHelp'))
    await expectNoSeriousViolations(page)
    await press(page, '[data-place-another]')
    await expect(here).toHaveText(named('Handbook'))
    await press(page, '[data-place-choose-here]')
    await expect(dialog(page).locator('[data-place-chosen]')).toHaveText(named('Handbook'))
    await expect(dialog(page).locator('[data-place-help="page"]')).toHaveText(c('place.pageHelp'))
    await fits320(page)
  })

  await test.step('its numbers, and nobody reads the copies until somebody says who', async () => {
    await press(page, '[data-choose-count]')
    // the page, the one in it, the table and its 21 rows
    await expect(dialog(page).locator('[data-counted-total]')).toContainText('24 files', { timeout: JOBS_MS })
    await expect(dialog(page)).toContainText(p('count.noSize', { system: 'Notion' }))
    await expect(dialog(page).locator('[data-readers-not-told]')).toHaveText(r('notTold', { system: 'Notion' }))
    await expect(dialog(page).locator('[data-choice="readers:source"]')).toHaveCount(0)
    await expect(dialog(page).locator('[data-choice="readers:people"]')).toBeChecked()
    await press(page, '[data-choose-start]')
    await expect(dialog(page).locator('[data-readers-fault="people"]')).toBeVisible()
    await fits320(page)
    expect(await filesOf()).toEqual([])
    await expect(page.locator('[data-person-input]')).toBeFocused()
    await page.locator('[data-person-input]').fill(VIEWER)
    await page.locator('[data-person-option]').first().click()
    await press(page, '[data-choose-start]')
    await expect(dialog(page)).toHaveCount(0)
    await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
    await expect(mine).toContainText(r('row.people_one', { number: 1 }))
  })

  await test.step('found by the one who was named, with the row of the table, and by nobody else', async () => {
    const hits = viewer.locator('[data-knowledge-hits]')
    await openShown(viewer, team, knowledge(team, project.key), panel(viewer))
    await expect(async () => {
      await searchFor(viewer, `zebra${notion.tag}`)
      await expect(hits).toContainText(`${named('Refunds')}.md`, { timeout: 3000 })
    }).toPass({ timeout: JOBS_MS })
    await expect(hits.getByRole('link', { name: /original of Refunds/ })).toHaveAttribute('href', /^https:\/\/app\.notion\.com\/p\//)
    await expect(async () => {
      await searchFor(viewer, 'Graz')
      await expect(hits).toContainText(`${named('Screws')}.md`, { timeout: 3000 })
      await expect(hits).toContainText(`${named('Suppliers')}.md`, { timeout: 3000 })
    }).toPass({ timeout: JOBS_MS })
    await expectNoSeriousViolations(viewer)
    // neither the Owner who connected it nor an editor was named
    for (const who of [page, editor]) {
      await openShown(who, team, knowledge(team, project.key), panel(who))
      await searchFor(who, `zebra${notion.tag}`)
      await expect(noHits(who)).toBeVisible()
      await expect(who.getByText(`${named('Refunds')}.md`)).toHaveCount(0)
    }
    for (const who of [viewer, editor]) await expect(add(who)).toHaveCount(0)
  })

  await test.step('the answer can be changed, and "the same people" is none of them', async () => {
    await openSource(page, team, knowledge(team, project.key), named('Handbook'))
    await mine.locator('[data-knowledge-readers-change]').click()
    const change = dialog(page, 'source-readers')
    await expect(change.locator('[data-readers-not-told]')).toBeVisible()
    await expect(change.locator('[data-choice="readers:source"]')).toHaveCount(0)
    await expect(change.locator('[data-reader]')).toHaveCount(1)
    await change.locator('[data-choice="readers:everyone"]').check()
    await change.locator('[data-readers-sure]').check()
    await fits320(page)
    await change.locator('[data-readers-save]').click()
    await expect(change).toHaveCount(0)
    await expect(mine).toContainText(r('row.everyoneProject'))
  })

  await test.step('a new page, a renamed one, one in the trash and a row with another value', async () => {
    await notion.page('Complaints', { in: named('Handbook'), text: 'One working day.' })
    await notion.page('Refunds', { rename: named('Returns') })
    await notion.page('Screws', { trash: true })
    await notion.table('Suppliers', { change: { row: `${named('Suppliers')} 1`, City: 'Lyon' } })
    await openSource(page, team, knowledge(team, project.key), named('Handbook'))
    // two syncs of a person are five minutes apart; the first came by itself. On a busy machine this one may take longer
    // than the wait below, and pressed again it is refused
    consoleGuard.allow(/\/knowledge-sources\/[0-9a-f-]+\/sync$/)
    await expect(async () => {
      await mine.locator('[data-knowledge-sync-now]').click({ timeout: 2000 })
      await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('1 no longer at the source', { timeout: 15_000 })
    }).toPass({ timeout: JOBS_MS })
    // what is new can be found a moment after the sync, and a search is not repeated by itself
    await expect(async () => {
      await searchFor(page, 'Lyon')
      await expect(page.locator('[data-knowledge-hits]')).toContainText(`${named('Suppliers')} 1.md`, { timeout: 2_000 })
    }).toPass({ timeout: JOBS_MS })
    const names = (await filesOf()).map((f) => `${f.name}${f.source?.state === 'withdrawn' ? ' withdrawn' : ''}`)
    expect(names).toEqual(expect.arrayContaining([`${named('Complaints')}.md`, `${named('Returns')}.md`, `${named('Screws')}.md withdrawn`]))
    expect(names).not.toContain(`${named('Refunds')}.md`)
  })
})
