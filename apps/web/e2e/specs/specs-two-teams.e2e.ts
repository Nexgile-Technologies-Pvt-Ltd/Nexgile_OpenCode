/**
 * QAL-2 (#1955), two teams with a private project each in one organisation, on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`): Eddie works in the shop, changes to the warehouse while pages of the shop are open, and sees nothing of the
 * shop from then on but what the two projects share.
 *
 * - The open document, board, item, file and home of the shop close by themselves, and say "Page not found", with the menu of the project,
 *   also where the text is told first.
 * - The two projects are connected: a shared requirement, a request, one repository, a programme, and a text with links to the shop.
 *   On the pages of the warehouse and of the organisation, no answer of the service and no word of a page tells of the shop's own words.
 * - The inbox has no line of the shop, and has them again when Eddie comes back.
 *
 * Every route is called in the same way in platform-api (`other-team-routes.integration.ts`), and what of a notice is there for whom is
 * in `notifications.integration.ts`.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { openStill } from './support/measure.ts'
import { editorContent, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openInbox, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
/** In every text that is the shop's alone. */
const SECRET = 'Quokka'
const CLOSES = { timeout: 15_000 }

const notFound = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
const key = () => ({ idempotencyKey: randomUUID() })

const requirement = (title: string, criterion: string) => `## Requirements\n\n### Requirement 1: ${title}\n\n**User Story:** As a customer, I want this, so that I lose nothing.\n\n#### Acceptance Criteria\n\n1. WHEN a customer comes back THE SYSTEM SHALL ${criterion}\n`

interface TwoProjects {
  shop: { id: string; spec: string; item: string; fileId: string }
  ware: { id: string; spec: string }
}

async function twoProjects(team: SpecsTeam): Promise<TwoProjects> {
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const [shop, ware] = [await createProject(team, { name: 'Storefront', key: 'SHOP', description: `${SECRET} plans` }), await createProject(team, { name: 'Warehouse', key: 'WARE' })]
  const [atShop, atWare] = [{ ...org, projectId: shop.id }, { ...org, projectId: ware.id }]
  await addProjectMember(team, shop.id, EDDIE, 'editor')
  const [secret, robots] = [await createSpec(team, shop.id, { name: `${SECRET} checkout`, type: 'feature' }), await createSpec(team, ware.id, { name: 'Robots carry boxes', type: 'feature' })]
  const [shopText, wareText] = [secret, robots].map((spec) => spec.documents.find((d) => d.kind === 'requirements')!.id) as [string, string]
  const item = await client.call('specs.workItems.create', { params: atShop, body: { title: `${SECRET} label`, assigneeId: team.people[EDDIE]!.userId } }, key())
  const { file } = await client.call('specs.knowledge.project.createNote', { params: atShop, body: { name: `${SECRET} prices`, markdown: `The ${SECRET} price list.` } }, key())
  await client.call('specs.projectDocs.create', { params: atShop, body: { kind: 'feature', title: `${SECRET} basket`, name: 'basket' } })

  // what the two have in common: a requirement, a request, a programme, and a text that leads to the shop
  await seedDocument(team, shopText, `# Requirements Document\n\n## Introduction\n\nOnly for the ${SECRET} team.\n\n${requirement('Baskets are kept', 'show the basket again')}`)
  const page = (path: string) => new URL(`${specsPaths.project(team.orgSlug, 'SHOP')}${path}`, team.owner.page.url()).href
  await seedDocument(team, wareText, `# Requirements Document\n\n## Introduction\n\nIt begins after [the label](${page(`/items/${item.key}`)}) and [the prices](${page(`/knowledge/${file.id}`)}).\n\n${requirement('A robot carries', 'send a robot')}`)
  await client.call('specs.shared.publish', { params: atShop, body: { documentId: shopText, requirementId: '1' } })
  const { items: offered } = await client.call('specs.shared.available', { params: { ...org, documentId: wareText }, query: {} })
  await client.call('specs.shared.insert', { params: { ...org, documentId: wareText }, body: { sharedId: offered[0]!.id, version: offered[0]!.version } })
  await client.call('specs.projectRequests.settings', { params: atWare, body: { allowed: true, personId: null } })
  await client.call('specs.projectRequests.create', { params: atShop, body: { toProjectId: ware.id, title: 'Robot hours', need: 'When the robots run', neededBy: day(9), specId: secret.id } })
  const programme = await client.call('specs.programmes.create', { params: org, body: { name: 'Winter', key: 'WIN', visibility: 'organisation' } }, key())
  for (const projectId of [shop.id, ware.id]) await client.call('specs.programmes.addProject', { params: { ...org, programmeId: programme.id }, body: { projectId } })
  return { shop: { id: shop.id, spec: secret.slug, item: item.key, fileId: file.id }, ware: { id: ware.id, spec: robots.slug } }
}

test('somebody changes from one team to the other while pages are open: they close, and nothing tells of the shop any more, in no page, no answer and no notice, until the person comes back', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { shop, ware } = await twoProjects(team)
  const eddie = team.people[EDDIE]!
  const [ofShop, ofWare] = ['SHOP', 'WARE'].map((k) => specsPaths.project(team.orgSlug, k)) as [string, string]
  const org = specsPaths.home(team.orgSlug)
  // what is closed to him answers 404, and the browser logs it
  eddie.consoleGuard.allow(/status of 404/)
  eddie.consoleGuard.allow(/WebSocket/)

  // his notices of the shop: he was let in, and an item was given to him
  await openInbox(eddie.page, team)
  await expect(eddie.page.getByText(shop.item)).toBeVisible()

  // a window for each: a browser opens so many connections to one place
  const state = { cookies: (await eddie.context.storageState()).cookies, origins: [] }
  const open = await Promise.all(['', `/s/${shop.spec}/requirements`, '/items/board', `/items/${shop.item}`, `/knowledge/${shop.fileId}`].map(async (path) => {
    const page = await (await browser.newContext({ storageState: state })).newPage()
    await openStill(page, ofShop + path)
    await expect(page.getByText(SECRET).filter({ visible: true }).first(), path).toBeVisible({ timeout: 30_000 })
    return { path, page }
  }))
  await addProjectMember(team, ware.id, EDDIE, 'editor')
  await clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: shop.id, userId: eddie.userId } })
  await Promise.all(open.map(async ({ path, page }) => {
    await expect(notFound(page), path).toBeVisible(CLOSES)
    await expect(page.locator('[data-was-open]'), path).toBeVisible()
    await expect(page.locator('body'), path).not.toContainText(SECRET)
    await page.context().close()
  }))

  // the warehouse and the organisation: every answer is looked through, and every page
  const told: string[] = []
  let looks: Array<Promise<void>> = []
  let [asked, read] = [0, 0]
  let at = ''
  const { page } = eddie
  // read on its way to the page: a browser does not always give the text of an answer afterwards, WebKit one in ten times
  await page.route(/\/api\//, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (/stream|events/.test(pathname)) return route.continue()
    const of = at
    asked += 1
    const answer = route.fetch().then(async (response) => ({ response, body: await response.text() }))
    looks.push(answer.then(({ body }) => {
      read += 1
      if (body.includes(SECRET)) told.push(`${of}: ${pathname}`)
    }, () => undefined))
    await answer.then(({ response }) => route.fulfill({ response }), () => route.abort()).catch(() => undefined)
  })
  for (const path of [org, `${org}/search?q=${SECRET}`, `${org}/search?q=basket`, `/o/${team.orgSlug}/home`, ofWare, `${ofWare}/tools`, `${ofWare}/requirements`, `${ofWare}/s/${ware.spec}/requirements`, `${ofWare}/s/${ware.spec}/impact`, `${ofWare}/items`, `${ofWare}/requests`, `${ofWare}/knowledge`, specsPaths.project(team.orgSlug, 'WIN'), '/inbox']) {
    at = path
    await openStill(page, path)
    await expect(page.locator('#main h1').filter({ visible: true }).first(), path).toBeVisible({ timeout: 30_000 })
    const words = await page.evaluate(() => `${document.title} ${document.body.innerText} ${[...document.querySelectorAll('[title], [aria-label]')].map((one) => `${one.getAttribute('title')} ${one.getAttribute('aria-label')}`).join(' ')}`)
    // the page of the search says what he searched for himself
    if (path.includes(SECRET)) await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '0')
    else if (words.includes(SECRET)) told.push(`${path}: the page`)
    // before the page is left: it takes what was not answered yet along
    let isRead = false
    void Promise.all(looks).then(() => { isRead = true })
    await expect.poll(() => isRead, { timeout: 3_000 }).toBe(true).catch(() => undefined)
    looks = []
  }
  expect(told).toEqual([])
  expect(read, `${asked} answers`).toBeGreaterThan(asked * 0.95)

  // what the two share is there, and a link to the shop leads to the page that says why it does not open
  await openShown(page, team, `${ofWare}/s/${ware.spec}/requirements`, editorContent(page))
  await expect(editorContent(page)).toContainText('Baskets are kept')
  await openShown(page, team, `${ofWare}/requests`, page.locator('#main h1'))
  await page.goto(`${ofShop}/items/${shop.item}`)
  await expect(notFound(page)).toBeVisible()

  // the inbox: his new role alone; with a role in the shop again, its lines are back
  await openInbox(page, team)
  await expect(page.locator('[data-inbox-item]')).toHaveCount(1)
  await expect(page.getByText(shop.item)).toHaveCount(0)
  await addProjectMember(team, shop.id, EDDIE, 'viewer')
  await openInbox(page, team)
  await expect(page.getByText(shop.item)).toBeVisible()
})

test('the text of a document says that it is gone before the project does: the menu, the name and the way back of the project go with it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const shop = await createProject(team, { name: 'Storefront', key: 'SHOP' })
  await addProjectMember(team, shop.id, EDDIE, 'editor')
  const spec = await createSpec(team, shop.id, { name: 'Saved basket', type: 'feature' })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, '# Requirements\n\nA basket is kept.\n')
  const { page, consoleGuard } = team.people[EDDIE]!
  consoleGuard.allow(/status of 404/)
  // from then on neither the connection of the text nor that of the project says that he is out: the page reads its document again, as after any change
  let isSilent = false
  await page.route(/\/spec-projects\/[^/]+\/events(\?|$)/, (route) => (isSilent ? route.fulfill({ contentType: 'text/event-stream', body: ': still here\n\n' }) : route.continue()))
  await page.routeWebSocket(/\/collab/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => { if (!isSilent) socket.send(message) })
    server.onClose((code, reason) => { if (!isSilent) void socket.close({ code, reason }) })
  })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/s/${spec.slug}/requirements`, editorContent(page))
  await expect(editorContent(page)).toContainText('A basket is kept.')
  await expect(page.locator('nav[data-project-menu]')).toBeVisible()
  isSilent = true
  await clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: shop.id, userId: team.people[EDDIE]!.userId } })
  await expect(notFound(page)).toBeVisible(CLOSES)
  await expect(page.locator('[data-was-open]')).toBeVisible()
  await expect(page.locator('nav[data-project-menu], [data-page-home]')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Storefront')
})

test('taken out while the text is still opening: not one word of it comes, and the page says that it is not there', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const shop = await createProject(team, { name: 'Storefront', key: 'SHOP' })
  const spec = await createSpec(team, shop.id, { name: 'Saved basket', type: 'feature' })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, '# Requirements\n\nA basket is kept.\n')
  const { page, consoleGuard } = team.people[EDDIE]!
  consoleGuard.allow(/status of 404/)
  // the project says nothing: only the text itself can tell him
  await page.route(/\/spec-projects\/[^/]+\/events(\?|$)/, (route) => route.fulfill({ contentType: 'text/event-stream', body: ': still here\n\n' }))
  const removed = () => clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: shop.id, userId: team.people[EDDIE]!.userId } })
  const address = `${specsPaths.project(team.orgSlug, 'SHOP')}/s/${spec.slug}/requirements`
  // the browser's own connection, not one that the test stands in for: that one passes on what the page says a moment later, when the server
  // may have closed already
  let opened = 0
  let sent = 0
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/collab')) return
    opened += 1
    socket.on('framereceived', () => { sent += 1 })
  })
  /** When he is taken out: once he has his ticket, or before he gets it. */
  let leaves: 'with a ticket' | 'without one' = 'with a ticket'
  const answers: number[] = []
  await page.route(/\/collab-ticket$/, async (route) => {
    const isFirst = answers.length === 0
    if (isFirst && leaves === 'without one') await removed()
    const response = await route.fetch()
    answers.push(response.status())
    if (isFirst && leaves === 'with a ticket') await removed()
    await route.fulfill({ response })
  })

  await test.step('he has his ticket, and is taken out before the connection opens', async () => {
    await addProjectMember(team, shop.id, EDDIE, 'editor')
    await page.goto(address)
    await expect(notFound(page)).toBeVisible(CLOSES)
    expect(answers[0]).toBe(201)
    expect([opened, sent]).toEqual([1, 0])
    await expect(page.locator('body')).not.toContainText('A basket is kept.')
  })
  await test.step('he is taken out before he gets one', async () => {
    leaves = 'without one'
    answers.length = 0
    await addProjectMember(team, shop.id, EDDIE, 'editor')
    await page.goto(address)
    await expect(notFound(page)).toBeVisible(CLOSES)
    expect(answers[0]).toBe(404)
    expect([opened, sent]).toEqual([1, 0])
    await expect(page.locator('body')).not.toContainText('A basket is kept.')
  })
})
