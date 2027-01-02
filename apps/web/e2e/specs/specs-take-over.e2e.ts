/**
 * BIG-2 (#2266): a page that the agent wrote arrives with its text, on the local stack with the switch `specs.full_depth` (a fresh organisation
 * per test; the answers are written into the database as the agent leaves them, so no model is needed).
 *
 * - **The normal way**: from the chat to the list, a page read whole, a sentence changed, a requirement left out, one press; then the page has its
 *   text, its sources and no suggestion, the history says who wrote it and who took it over, and the next page that waits is open.
 * - **The chat**: Create makes the page with its text, and the card follows what is taken over on the page beside it.
 * - **A design**: it reads as it will in the project, and has its front matter and its references to code when it is there.
 * - **Concluded**: a criterion that goes further than its source says so on the card, on the page that waits and in the feature.
 * - **From before**: a page whose text waits as suggestions is taken over in the same way, and is letter by letter the one of the new way. With
 *   the switch off everything is as it was.
 * - **Who may**: a Viewer reads and is told who may; nobody opens the pages of somebody else's chat, or of another organisation.
 * - **At once**: a double press, two tabs, somebody who was faster while words were changed here.
 * - **What fails**: a server that answers 500, no connection, five seconds for each answer, a sign-in that ends; the words stay.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInEnds, signInPath } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { uploadFile } from './support/meeting.ts'
import { chatWithPages, openPoint, shopPages, small, writeAfter } from './support/written-pages.ts'

const KEY = 'SHOP'
const [EDDIE, VIC, GRACE] = ['editor@acme.test', 'viewer@acme.test', 'owner@globex.test']

const list = (page: Page) => page.locator('[data-take-over-list]')
const row = (page: Page, title: string) => page.locator('[data-page-to-take]').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const taken = (page: Page) => page.locator('[data-page-taken]')
const reader = (page: Page) => page.locator('[data-written-page]')
const heading = (page: Page) => page.locator('[data-page-open] > header h2')
const accept = (page: Page) => page.locator('[data-page-accept]')
const path = (team: SpecsTeam, of: string) => `${specsPaths.project(team.orgSlug, KEY)}/take-over?${of}`

/** The shop with the switch on, its open points, and one answer of `person` with its eight pages. */
async function shop(team: SpecsTeam, person = 'owner@acme.test') {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  const against = await openPoint(team, project.id, 1, 'contradiction', 'The handbook lets a customer cancel until the order is shipped, the code refuses once it is paid')
  const unclear = await openPoint(team, project.id, 2, 'assumption', 'A basket is kept for 30 days')
  const chat = await chatWithPages(team, project.id, person, [shopPages(against, unclear)])
  return { project, chat, list: path(team, `chat=${chat.chatId}`), page: (id: string) => path(team, `chat=${chat.chatId}&page=${chat.messageIds[0]}.${id}`) }
}
/** The features of the project, by name, with the id of their document. */
async function features(team: SpecsTeam, projectId: string): Promise<Map<string, string>> {
  const { items } = await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId }, query: { kind: 'feature' } })
  return new Map(items.map((d) => [d.name!, d.id]))
}
/** The requests that take a page over, from now on. */
function presses(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/apply$/.test(new URL(r.url()).pathname)) seen.push(r.url())
  })
  return seen
}

test('a page is read whole, changed and taken over with one press: its text, its sources and its history are there, and no suggestion', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const { project, chat } = await shop(team)
  await page.goto(`${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${chat.chatId}`)
  await page.locator('[data-proposals-read-all="8"]').click()

  // the list: what needs a person first, the most important on top
  await expect(list(page)).toHaveAttribute('data-take-over-list', '8')
  await expect(page.locator('[data-take-over-title]')).toHaveText(en('specs.takeOver.written_other', { count: 8, n: '8' }))
  await expect(page.locator('[data-take-over-panel="take-over-flagged"] h4')).toHaveText(['Cancel an order', 'Grace period', 'Basket'])
  await expect(page.locator('[data-take-over-panel="take-over-clean"] h4')).toHaveText(['Ordering', 'Pay for an order', 'Catalogue and search', 'Register and sign in', 'Ordering service'])
  await expect(row(page, 'Cancel an order').locator('[data-kind="contradicts"]')).toBeVisible()
  await expect(row(page, 'Cancel an order').locator('[data-page-why]')).toHaveText(en('specs.takeOver.flag.point', { text: 'The handbook lets a customer cancel until the order is shipped, the code refuses once it is paid' }))
  await expect(row(page, 'Grace period').locator('[data-page-why]')).toHaveText(en('specs.takeOver.flag.sections', { text: 'Who may change it' }))
  await expectNoSeriousViolations(page)

  // the page: its flag, its text and what each place rests on
  await row(page, 'Cancel an order').locator('[data-page-read]').click()
  await expect(heading(page)).toHaveText('Cancel an order')
  await expect(heading(page)).toBeFocused()
  await expect(page.locator('[data-flag-reason="point"]')).toBeVisible()
  await expect(reader(page).locator('table')).toContainText('1,900 a month')
  await page.locator('[data-source-mark="REQ-CAN-002"]').click()
  await expect(page.locator('[data-page-sources="REQ-CAN-002"]')).toContainText('The refund is made by a nightly job that nobody described.')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-page-sources]')).toHaveCount(0)

  // a sentence changed, a requirement left out
  await writeAfter(page, 'The money goes back the way it came.', ' It takes 5 days.')
  await page.locator('[data-page-choice="REQ-CAN-002"]').click()
  await expect(page.locator('[data-page-choice="REQ-CAN-002"]')).toHaveText(en('specs.takeOver.putBack'))
  await expect(page.locator('[data-page-choice="REQ-CAN-002"]')).toBeFocused()
  await expect(page.locator('[data-page-own]')).toContainText(en('specs.takeOver.ownLeft_one', { count: 1, n: '1' }))
  await expect(page.locator('[data-page-said]')).toContainText('REQ-CAN-002')

  const requests = presses(page)
  await accept(page).click()
  // the next one that waits is open, and the sentence leads to the page that was made
  await expect(heading(page)).toHaveText('Grace period')
  await expect(page.locator('[data-take-over-said="taken"]')).toContainText(en('specs.takeOver.done', { title: 'Cancel an order' }))
  expect(requests).toHaveLength(1)

  const id = (await features(team, project.id)).get('cancel-an-order')!
  const text = await storedMarkdown(team, id)
  expect(text).toContain('The money goes back the way it came. It takes 5 days.')
  expect(text).toContain('### REQ-CAN-001: Cancel an order')
  expect(text).not.toContain('REQ-CAN-002')
  expect(text).toContain('| Customer | 1,900 a month | One press, and the money back |')
  const params = { orgId: team.orgId, documentId: id }
  expect((await clientOf(team).call('specs.suggestions.list', { params, query: {} })).items).toEqual([])
  const sources = (await clientOf(team).call('specs.sources.list', { params, query: {} })).items
  expect(sources.map((s) => [s.anchor, s.kind])).toEqual([['REQ-CAN-001', 'open_point']])

  await page.locator('[data-take-over-said] a').click()
  await expect(page).toHaveURL(/\/features\/cancel-an-order$/)
  await expect(page.locator('.spec-editor-content')).toContainText('It takes 5 days.')
  // one entry, with the agent and the person
  await page.goto(`${specsPaths.project(team.orgSlug, KEY)}/history?show=versions`)
  await expect(page.locator('[data-version-taken-over]')).toHaveText(en('specs.versions.takenOver', { name: 'Olivia Owner' }))
  await expect(page.locator('[data-history-row]').filter({ hasText: 'Cancel an order' })).toHaveCount(1)
  await expect(page.locator(`[data-history-chat="${chat.chatId}"]`)).toBeVisible()
  await page.goto(`${specsPaths.project(team.orgSlug, KEY)}/history`)
  await expect(page.getByText(en('specs.project.activity.projectDocTaken', { actor: 'Olivia Owner', document: en('specs.project.activity.aFeatureDoc') }))).toBeVisible()
})

// #2287: seen by hand after a run with a real model, which wrote more into its criteria than the document said
test('a criterion that goes further than its source says so: on the card, on the page that waits, and in the feature until somebody confirms it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  const params = { orgId: team.orgId, projectId: project.id }
  const handbook = 'A customer can cancel an order until it is shipped.'
  const fileId = await uploadFile({ team, params }, 'handbook.md', Buffer.from(`# Orders\n\n${handbook}\n`), 'text/markdown')
  const [told, further, alone] = ['WHEN a customer cancels before the order is shipped THE SYSTEM SHALL cancel it.', 'WHEN an order is cancelled THE SYSTEM SHALL answer within 2 seconds.', 'IF it fails THEN THE SYSTEM SHALL say why.']
  const reason = 'The handbook says nothing of 2 seconds.'
  const markdown = `## Overview\n\nOrders can be cancelled.\n\n## Requirements\n\n### REQ-CAN-001: Cancel an order\n\n#### Acceptance Criteria\n\n1. ${told}\n2. ${further}\n3. ${alone}\n`
  const said = (n: number, anchorText: string) => ({ anchor: `AC-CAN-001.${n}`, anchorText })
  const from = { fileId, section: 'Orders', quote: handbook }
  const chat = await chatWithPages(team, project.id, 'owner@acme.test', [
    [{ title: 'Cancel an order', markdown, sources: [{ ...said(1, told), ...from }, { ...said(2, further), ...from }, { ...said(2, further), concluded: reason }, { ...said(3, alone), concluded: 'Nobody said what happens then.' }] }],
  ])
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${chat.chatId}`, page.getByText(en('specs.agent.chat.proposal.concludedUnnamed_other', { count: 2 })))

  await openShown(page, team, path(team, `chat=${chat.chatId}&page=${chat.messageIds[0]}.p1`), reader(page))
  const mark = (n: number) => reader(page).locator(`[data-source-mark="AC-CAN-001.${n}"]`)
  await expect(mark(1)).toHaveText('1')
  await expect(mark(2)).toHaveText(en('specs.takeOver.concludedBeside', { n: '1' }))
  await expect(mark(3)).toHaveText(en('specs.takeOver.concluded'))
  await expect(mark(2)).toHaveAccessibleName(en('specs.takeOver.concludedBesideOf_one', { n: '1', place: en('specs.sources.place.criterion', { id: 'AC-CAN-001.2' }) }))
  await mark(2).press('Enter')
  const named = page.locator('[data-page-sources="AC-CAN-001.2"]')
  await expect(named).toContainText('handbook.md')
  await expect(named).toContainText(reason)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await expect(mark(2)).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await accept(page).click()
  await page.locator('[data-take-over-said] a').first().click()

  // the feature: a mark beside each criterion that was concluded, none beside the one that the handbook says, nor at the title, which only names them
  const marks = page.locator('.spec-editor .spec-rule-certainty')
  await expect(marks).toHaveText(['≈ concluded', '≈ concluded'], { timeout: 20_000 })
  const lineOf = (text: string) => page.locator('.spec-editor li').filter({ hasText: text })
  await expect(lineOf(told).locator('.spec-rule-certainty')).toHaveCount(0)
  await expect(lineOf(told).locator('.spec-source-mark')).toBeVisible()
  await expect(lineOf(further).locator('.spec-rule-certainty')).toHaveAccessibleName(en('specs.rules.certainty.markLabel', { text: en('specs.rules.certainty.concludedFurtherSentence') }))
  await lineOf(further).locator('.spec-rule-certainty').press('Enter')
  const rule = page.locator('[data-rule-ref="AC-CAN-001.2"]')
  await expect(rule.locator('[data-rule-reason]')).toHaveText(en('specs.rules.certainty.why', { reason }))
  // the way back leads to the criterion in the text, also where only the mark of its source stands
  const back = (n: number) => page.locator(`[data-rule-ref="AC-CAN-001.${n}"]`).getByRole('button', { name: new RegExp(`^${en('specs.rules.rule.show')}`) })
  await back(1).click()
  await expect(lineOf(told).locator('.spec-source-mark')).toBeFocused()
  await back(2).click()
  await expect(lineOf(further).locator('.spec-rule-certainty')).toBeFocused()
  await rule.locator('[data-rule-confirm]').click()
  await expect(marks).toHaveText(['✓ confirmed', '≈ concluded'], { timeout: 20_000 })
})

// #2288: seen by hand after a run with a real model, whose designs name their code behind each statement
test('a design reads as it will in the project: its code by the names of its files, and nothing that is written for agents; both go with it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  const front = '---\ninclusion: manual\nkind: system-design\nscope: module\n---\n'
  const reference = '#[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]]'
  const design = (title: string) => ({ title, documentType: 'system_design' as const, scope: 'module' as const, markdown: `${front}\n## How it works\n\nIt refuses a late one at ${reference} and says why.\n` })
  const chat = await chatWithPages(team, project.id, 'owner@acme.test', [[design('Cancel an order design'), design('Pay for an order design')]])
  await openShown(page, team, path(team, `chat=${chat.chatId}&page=${chat.messageIds[0]}.p1`), reader(page))

  await expect(reader(page).locator('.spec-code-ref-name')).toHaveText('cancel-order.ts')
  await expect(reader(page).locator('[data-code-ref]').first()).toHaveAttribute('title', 'acme/shop: services/orders/src/cancel-order.ts:7-14')
  expect(Math.max(...(await reader(page).locator('.spec-code-ref-cut').evaluateAll((cuts) => cuts.map((cut) => cut.getBoundingClientRect().width))))).toBeLessThan(1)
  await expect(reader(page).getByText('inclusion: manual')).toBeHidden()
  await expectNoSeriousViolations(page)
  await accept(page).click()
  await expect(heading(page)).toHaveText('Pay for an order design')

  // all of the text is chosen and written anew: what is not shown stays
  await reader(page).getByText('and says why').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('How it works')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Only this.')
  await expect(reader(page).locator('.spec-code-ref-name')).toHaveCount(0)
  await accept(page).click()
  await expect(taken(page)).toHaveCount(2)

  const { items } = await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind: 'system_design' } })
  const texts = await Promise.all(['Cancel an order design', 'Pay for an order design'].map((title) => storedMarkdown(team, items.find((d) => d.title === title)!.id)))
  for (const text of texts) expect(text).toMatch(/^---\ninclusion: manual\nkind: system-design\nscope: module\n---\n/)
  expect(texts[0]).toContain(`It refuses a late one at ${reference} and says why.`)
  expect(texts[1]).toContain('Only this.')
  expect(texts[1]).not.toContain('cancel-order')
})

test('Create in the chat makes the page with its text, and the card beside the list follows what is taken over there', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const { project, chat, list: address } = await shop(team)
  await page.goto(`${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${chat.chatId}`)
  const card = (id: string) => page.locator(`[data-chat-proposal="${id}"]`)
  await card('p1').locator('[data-proposal-text] > summary').click()
  await expect(card('p1').getByText(en('specs.agent.chat.proposal.pageTextNote'))).toBeVisible()
  await card('p1').locator('[data-proposal-apply]').click()
  await expect(card('p1').locator('[data-proposal-applied]')).toContainText(en('specs.agent.chat.proposal.pageCreated', { title: 'Ordering' }))
  expect(await storedMarkdown(team, (await features(team, project.id)).get('ordering')!)).toContain('Everything from the basket to the parcel.')

  // the chat stands open beside the list
  await page.goto(address)
  await expect(taken(page)).toHaveCount(1)
  await page.locator('[data-agent-drawer-toggle]').click()
  await page.locator(`#spec-agent-drawer [data-chat-item="${chat.chatId}"]`).click()
  await expect(card('p7')).toBeVisible()
  await row(page, 'Register and sign in').locator('[data-page-take]').click()
  await expect(taken(page)).toHaveCount(2)
  await expect(card('p7').locator('[data-proposal-applied]')).toBeVisible()
  // and the other way round
  await card('p6').locator('[data-proposal-apply]').click()
  await expect(taken(page)).toHaveCount(3)
})

test('a page from before, whose text waits as suggestions, is taken over in the same way and is the same letter by letter; with the switch off all is as it was', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const { project, list: address } = await shop(team)
  await setFlag('specs.full_depth', '--enabled', 'true', '--deny-org', team.orgSlug)
  const old = await chatWithPages(team, project.id, 'owner@acme.test', [[{ title: 'Cancel an order', name: 'the-old-way', markdown: shopPages('OP-1', 'OP-2')[1]!.markdown }]], { title: 'Asked before', daysAgo: 7 })

  // off: the card as before, the text waits, and there is no such page
  await page.goto(`${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${old.chatId}`)
  await page.locator('[data-proposal-text] > summary').click()
  await expect(page.getByText(en('specs.agent.chat.proposal.documentTextNote'))).toBeVisible()
  await expect(page.locator('[data-proposal-read], [data-proposals-read-all]')).toHaveCount(0)
  await page.locator('[data-proposal-apply]').click()
  await expect(page.locator('[data-proposal-applied]')).toContainText('suggestions for review')
  await page.goto(address)
  await expect(page.locator('[data-take-over-off]')).toBeVisible()

  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  await page.goto(path(team, `chat=${old.chatId}`))
  await expect(row(page, 'Cancel an order').locator('[data-page-text-waits]')).toBeVisible()
  await row(page, 'Cancel an order').locator('[data-page-take]').click()
  await expect(taken(page)).toHaveCount(1)
  await page.goto(address)
  await row(page, 'Cancel an order').locator('[data-page-take]').click()
  await expect(taken(page)).toHaveCount(1)
  const docs = await features(team, project.id)
  const [before, now] = await Promise.all(['the-old-way', 'cancel-an-order'].map((name) => storedMarkdown(team, docs.get(name)!)))
  // the numbers of the first page are given, so the second one has the next two; everything else is the same
  expect(before).toContain('REQ-CAN-002')
  expect(now!.replace('REQ-CAN-003', 'REQ-CAN-001').replace('REQ-CAN-004', 'REQ-CAN-002')).toBe(before!)
  expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: docs.get('the-old-way')! }, query: { status: 'pending' } })).items).toEqual([])
})

test('a Viewer reads and is told who may; nobody opens the pages of somebody else’s chat, and another organisation finds nothing', async ({ page, browser, specsTeam, signInAs }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { project, chat, page: pageOf, list: address } = await shop(team, VIC)
  await addProjectMember(team, project.id, VIC, 'viewer')
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const vic = team.people[VIC]!.page
  await openShown(vic, team, address, list(vic))
  await expect(vic.locator('[data-take-over-who]')).toContainText('Olivia Owner')
  await expect(vic.locator('[data-page-take]')).toHaveCount(0)
  await vic.goto(pageOf('p2'))
  await expect(reader(vic)).toBeVisible()
  await expect(reader(vic)).toHaveAttribute('contenteditable', 'false')
  await expect(vic.locator('[data-page-choice], [data-page-accept]')).toHaveCount(0)
  await expectNoSeriousViolations(vic)
  await expect(clientOf(team, vic).call('specs.agentChats.apply', { params: { orgId: team.orgId, chatId: chat.chatId, messageId: chat.messageIds[0]! }, body: { proposalId: 'p2' } })).rejects.toMatchObject({ status: 403 })
  expect(await features(team, project.id)).toEqual(new Map())

  // the chat is Victor's alone, also for the owner
  team.people[EDDIE]!.consoleGuard.allow(/agent-chats/)
  const eddie = team.people[EDDIE]!.page
  await eddie.goto(address)
  await expect(eddie.locator('[data-specs-problem], [role="alert"]').first()).toBeVisible()
  await expect(eddie.getByText('Cancel an order')).toHaveCount(0)
  await signInAs(page, GRACE, '/unsubscribe')
  const { orgId } = team
  for (const at of [`/agent-chats/${chat.chatId}/pages`, `/agent-chats/${chat.chatId}/messages/${chat.messageIds[0]}/pages/p2`]) {
    const answer = await page.request.get(`/api/v1/orgs/${orgId}${at}`, { failOnStatusCode: false })
    expect(answer.status()).toBe(404)
    expect(await answer.text()).not.toContain('Cancel')
  }
})

test('two presses, Enter while it works and two tabs make one page; words that did not go in are said and can be copied', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/\/apply/)
  const team = await specsTeam(browser, [])
  const { project, list: address, page: pageOf } = await shop(team)
  const other = await page.context().newPage()
  await other.goto(pageOf('p7'))
  await writeAfter(other, 'Sign in with an email address', ' that belongs to you')

  await page.goto(address)
  const requests = presses(page)
  await page.route('**/apply', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.continue()
  })
  const press = row(page, 'Register and sign in').locator('[data-page-take]')
  await press.dblclick()
  await expect(press).toBeDisabled()
  await expect(press).toHaveText(en('specs.takeOver.accepting'))
  await page.keyboard.press('Enter')
  await expect(taken(page)).toHaveCount(1)
  expect(requests).toHaveLength(1)
  await page.unroute('**/apply')

  // the other tab hears of it, and keeps the words that are not in the page
  await expect(other.locator('[data-page-standing="taken"]')).toBeVisible()
  await expect(other.locator('[data-page-left-words]')).toContainText(en('specs.takeOver.withoutYours'))
  await expectNoSeriousViolations(other)
  await other.getByRole('button', { name: en('specs.takeOver.forget') }).click()
  await expect(other.locator('[data-page-left-words]')).toHaveCount(0)

  // both press at the same moment
  await Promise.all([page.goto(pageOf('p6')), other.goto(pageOf('p6'))])
  await Promise.all([expect(accept(page)).toBeVisible(), expect(accept(other)).toBeVisible()])
  await Promise.all([accept(page).click(), accept(other).click()])
  await Promise.all([page, other].map((tab) => expect(tab.locator('[data-take-over-said]')).toContainText('Catalogue and search')))
  const docs = await features(team, project.id)
  expect([...docs.keys()].sort()).toEqual(['catalogue-and-search', 'register-and-sign-in'])
  expect(await storedMarkdown(team, docs.get('register-and-sign-in')!)).not.toContain('that belongs to you')
})

test('the words stay over a reload, Back and Forward and an error of the server; the agent’s text can be taken again, and that too can be undone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/./)
  const team = await specsTeam(browser, [])
  const { project, list: address, page: pageOf } = await shop(team)
  await page.goto(address)
  await row(page, 'Pay for an order').locator('[data-page-read]').click()
  await writeAfter(page, 'say why', ' It says when, too.')
  await page.reload()
  await expect(reader(page)).toContainText('It says when, too.')
  await page.goBack()
  await expect(row(page, 'Pay for an order').locator('[data-page-changed]')).toBeVisible()
  await page.goForward()
  await expect(reader(page)).toContainText('It says when, too.')
  // to the next page and back
  await page.locator('[data-page-step="after"]').click()
  await expect(heading(page)).toHaveText('Catalogue and search')
  await page.locator('[data-page-step="before"]').click()
  await expect(reader(page)).toContainText('It says when, too.')

  await page.locator('[data-page-throw]').click()
  await expect(reader(page)).not.toContainText('It says when, too.')
  await page.locator('[data-page-bring-back]').click()
  await expect(reader(page)).toContainText('It says when, too.')

  // the server fails, then the connection: a sentence, the words, and the same press again
  await page.route('**/apply', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', request_id: 'r1' } }) }))
  await accept(page).click()
  await expect(page.locator('[data-page-foot] [role="alert"]')).toBeVisible()
  await expect(accept(page)).toBeEnabled()
  await page.unroute('**/apply')
  await page.route('**/apply', (route) => route.abort())
  await accept(page).click()
  await expect(page.locator('[data-page-foot] [role="alert"]')).toBeVisible()
  await expect(reader(page)).toContainText('It says when, too.')
  await page.unroute('**/apply')

  // the answer is lost on its way: the same press is asked again by itself, and there is one page
  await page.route('**/apply', async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  await accept(page).click()
  await expect(page.locator('[data-take-over-said="taken"]')).toContainText(en('specs.takeOver.done', { title: 'Pay for an order' }))
  const docs = await features(team, project.id)
  expect([...docs.keys()]).toEqual(['pay-for-an-order'])
  expect(await storedMarkdown(team, docs.get('pay-for-an-order')!)).toContain('say why. It says when, too.')

  // nothing is left of a page
  await page.goto(pageOf('p1'))
  await reader(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await expect(page.locator('[data-page-own]')).toBeVisible()
  await accept(page).click()
  await expect(page.locator('[data-page-foot]').getByText(en('specs.takeOver.empty'))).toBeVisible()
})

test('every answer takes five seconds: a waiting state is shown; the sign-in ends while somebody writes: the words are there after the next one', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { project, page: pageOf } = await shop(team, EDDIE)
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const page = await context.newPage()
  await page.route('**/agent-chats/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.continue()
  })
  await page.goto(signInPath(EDDIE, pageOf('p7')))
  await expect(page.getByText(en('specs.takeOver.loading'))).toBeAttached({ timeout: 20_000 })
  await expect(page.getByText(en('specs.takeOver.loadingPage'))).toBeAttached({ timeout: 20_000 })
  await expect(reader(page)).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/agent-chats/**')
  await writeAfter(page, 'Sign in with an email address', ' that belongs to you')
  await signInEnds(page, accept(page))
  await page.goto(signInPath(EDDIE, pageOf('p7')))
  await expect(reader(page)).toContainText('Sign in with an email address that belongs to you')
  await accept(page).click()
  await expect(page.locator('[data-take-over-said="taken"]')).toBeVisible()
  expect(await storedMarkdown(team, (await features(team, project.id)).get('register-and-sign-in')!)).toContain('that belongs to you')
  await context.close()
})

test('the name exists by now, the feature above is gone, the text holds a script: said in words, and nothing runs', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/\/apply/)
  const team = await specsTeam(browser, [])
  const { project } = await shop(team)
  const evil = '## Overview\n\n<script>window.__ran = 1</script> <img src=x onerror="window.__ran = 1"> [press](javascript:window.__ran=1)\n'
  const chat = await chatWithPages(team, project.id, 'owner@acme.test', [[
    { title: 'Ordering', name: 'ordering', markdown: small('ORD', 'Order something') },
    { title: 'Returns', name: 'returns', parent: 'deleted-meanwhile', markdown: small('RET', 'Send something back') },
    { title: 'A script', name: 'a-script', markdown: evil },
  ]], { title: 'A week ago', daysAgo: 7 })
  await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'ordering', title: 'Ordering' } })
  await page.goto(path(team, `chat=${chat.chatId}`))
  await row(page, 'Ordering').locator('[data-page-take]').click()
  await expect(row(page, 'Ordering').getByText(en('specs.agent.chat.errors.nameTaken'))).toBeVisible()
  await row(page, 'Returns').locator('[data-page-take]').click()
  await expect(taken(page)).toHaveCount(1)
  await row(page, 'A script').locator('[data-page-read]').click()
  await expect(reader(page)).toContainText('<script>')
  await reader(page).getByText('press').click()
  await accept(page).click()
  await expect(page.locator('[data-take-over-said="taken"]')).toContainText('A script')
  await page.locator('[data-take-over-said] a').click()
  await expect(page.locator('.spec-editor-content')).toContainText('<script>')
  expect(await page.evaluate(() => (window as { __ran?: number }).__ran)).toBeUndefined()
  expect((await features(team, project.id)).size).toBe(3)
})
