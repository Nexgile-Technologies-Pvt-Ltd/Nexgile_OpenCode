/**
 * AGT-1 (#637), task AGT-1.2 (#639): the agent drawer beside every page of a project, on the local stack.
 *
 * - On the work item table, a work item, the feedback inbox, a feedback item, a theme, the knowledge, product, design and
 *   skills pages and in the spec editor, the **Ask the agent** button opens the drawer with the focus in its question box, and
 *   Escape closes it and gives the focus back to the button; Alt+J does the same from the page, and closes it again
 *   when the focus is in it. The chip names what the page shows (the item's key and title, the theme, the spec's
 *   document), or the list page. axe finds no serious violation with the drawer open.
 * - Questions carry the chip: the stored question of a work item's drawer holds that item; after the chip's ×, the
 *   next one holds no context; in the editor, the selected passage (and the heading at the caret) goes with it. The
 *   editor's Ask the agent tab and toolbar button open the drawer; a passage over 2,000 characters is named on the chip
 *   and not sent.
 * - Closing the drawer while the question is answered changes nothing on the server; opening it again shows the
 *   chat with its answer.
 * - The project's Agent page (AGT-1.3): its tab reads **Agent** and `/ask` opens it, with the chat list beside the chat
 *   (above it at 360 px). It shares the drawer's chats: a chat started there is the one the drawer has open on the work
 *   item table, a question asked in the drawer lands in it, and a chat deleted there leaves the drawer's list.
 * - At 360 px it fills the screen with its close button; from 768 px it lies over the page's right side; at 1280 px
 *   and wider the page narrows beside it. Its width, changed with the arrow keys on its edge, and its open state are
 *   kept after a reload; the chat open stays open as the person moves between pages.
 *
 * The answers themselves need runner containers (`specs-agent-chat.e2e.ts`); here the questions are read back from the
 * platform, which stores each with the context it was asked in.
 */
import type { Locator, Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { editorContent, editorSpec, openDocument, seedDocument, selectText, type EditorSpec } from './support/spec-editor.ts'
import { expectOpenTab, goToProjectTab } from './support/project-tabs.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { hasFrame, openPanel, showTab } from './support/side-panel.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'People sign in with a password.', '', '### Requirement 2: Lockout timer', '', 'The system SHALL lock the account for 10 minutes after five failed sign-ins.', ''].join('\n')

const toggle = (page: Page) => page.locator('[data-agent-drawer-toggle]')
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const question = (page: Page) => drawer(page).locator('[data-chat-question]')
const chip = (page: Page) => drawer(page).locator('[data-agent-chip]')
const altJ = (page: Page) => page.keyboard.press('Alt+KeyJ')

/** Its button. A narrow page has it behind the three dots of its bar. */
const wayToAgent = (page: Page) => page.locator('[data-agent-drawer-toggle], [data-page-bar-menu]').filter({ visible: true }).first()
async function pressAgent(page: Page): Promise<void> {
  // a button that comes late (Connection map) may push it behind the dots just now
  await expect(async () => {
    if (!(await toggle(page).isVisible())) await page.locator('[data-page-bar-menu]').click({ timeout: 2_000 })
    await toggle(page).filter({ visible: true }).click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

interface Fixture {
  target: EditorSpec
  item: { id: string; key: string; title: string }
  feedback: { id: string; key: string; title: string }
  theme: { id: string; key: string; title: string }
}

async function setUp(team: SpecsTeam, model: ScriptedModel, key: string): Promise<Fixture> {
  await shareConnection(team, model)
  const target = await editorSpec(team, { [ANA]: 'editor', [VIEWER]: 'viewer' }, key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Lock the account after five failures' } })
  await client.call('specs.feedback.submit', { params, body: { title: 'Locked out for too long', body: 'Ten minutes is a long time.' } }, { idempotencyKey: `e2e-drawer-${target.project.id}` })
  const [feedback] = (await client.call('specs.feedback.list', { params, query: { limit: 10 } })).items
  const { theme } = await client.call('specs.themes.create', { params, body: { title: 'Lockouts', description: null } })
  return { target, item: { id: item.id, key: item.key, title: item.title }, feedback: { id: feedback!.id, key: feedback!.key, title: feedback!.title }, theme: { id: theme.id, key: theme.key, title: theme.title } }
}

async function chatsOf(team: SpecsTeam, email: string, projectId: string) {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
}

async function questionsOf(team: SpecsTeam, email: string, chatId: string): Promise<AgentChatMessage[]> {
  const detail = await clientOf(team, team.people[email]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
  return detail.messages.filter((m) => m.role === 'person')
}

/** On a page with a document's frame (PGE-1), as Knowledge is one, the drawer lies in the panel, whose tab Agent is its button. */
const agentTab = (page: Page) => page.locator('[data-frame-tab="agent"]')

/** The drawer opens from the button with the focus in the question box; Escape closes it and gives the focus back. */
async function opensAndCloses(page: Page, what: string): Promise<void> {
  // a page with a document's frame has the drawer in its panel; the others, as Work, have a button in their bar
  if (await hasFrame(page)) {
    // where nothing is there yet, as on an empty page Knowledge, the panel lies folded: its button at the edge unfolds it
    await showTab(page, 'agent')
    await expect(drawer(page), `the drawer on ${what}`).toBeVisible()
    await expect(agentTab(page)).toHaveAttribute('aria-selected', 'true')
    await showTab(page, 'comments')
    await expect(drawer(page)).toHaveCount(0)
    await opensAndClosesByKey(page, what)
    return
  }
  await toggle(page).click()
  await expect(drawer(page), `the drawer on ${what}`).toBeVisible()
  await expect(question(page), `the question box is focused on ${what}`).toBeFocused()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
  await expect(toggle(page), `the focus is back on ${what}`).toBeFocused()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await opensAndClosesByKey(page, what)
}

async function opensAndClosesByKey(page: Page, what: string): Promise<void> {
  // Alt+J from the page opens it; pressed again in it, closes it
  await page.locator('body').evaluate((body) => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    body.focus()
  })
  await altJ(page)
  await expect(question(page), `Alt+J focuses the question box on ${what}`).toBeFocused()
  await altJ(page)
  await expect(drawer(page)).toHaveCount(0)
}

async function ask(page: Page, text: string): Promise<void> {
  await question(page).fill(text)
  await question(page).press('ControlOrMeta+Enter')
  await expect(drawer(page).locator('[data-chat-message="person"]').last()).toContainText(text)
}

test.describe('the agent drawer', () => {
  test('every project page and the editor open it with the button and Alt+J; Escape gives the focus back; the chip names the page or the item', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'DR')
    const page = team.people[VIEWER]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    const project = specsPaths.project(team.orgSlug, f.target.project.key)
    const pages: Array<{ what: string; path: string; chip: string; label: string }> = [
      { what: 'the work item table', path: `${project}/items`, chip: 'page', label: en('specs.menu.place.work') },
      { what: 'a work item', path: `${project}/items/${f.item.key}`, chip: 'workItem', label: `${f.item.key} ${f.item.title}` },
      { what: 'the feedback inbox', path: `${project}/feedback`, chip: 'page', label: en('specs.project.tabs.feedback') },
      { what: 'a feedback item', path: `${project}/feedback/${f.feedback.key}`, chip: 'feedbackItem', label: `${f.feedback.key} ${f.feedback.title}` },
      { what: 'a theme', path: `${project}/feedback/themes/${f.theme.key}`, chip: 'theme', label: `${f.theme.key} ${f.theme.title}` },
      { what: 'the knowledge page', path: `${project}/knowledge`, chip: 'page', label: en('specs.project.tabs.knowledge') },
      { what: 'the product page', path: `${project}/product`, chip: 'page', label: en('specs.project.tabs.product') },
      { what: 'the design page', path: `${project}/design`, chip: 'page', label: en('specs.menu.place.designs') },
      { what: 'the skills page', path: `${project}/skills`, chip: 'page', label: en('specs.project.tabs.skills') },
    ]
    for (const p of pages) {
      await openShown(page, team, p.path, toggle(page).or(agentTab(page)).first())
      await opensAndCloses(page, p.what)
      await altJ(page)
      await expect(chip(page), `the chip on ${p.what}`).toHaveAttribute('data-agent-chip', p.chip)
      await expect(chip(page).locator('[data-agent-chip-label]')).toHaveText(p.label)
      if (p.chip === 'workItem') await expectNoSeriousViolations(page)
      await page.keyboard.press('Escape')
    }

    // the spec editor: the chip names the spec and the document; the button and Alt+J work there too
    await openDocument(page, team, f.target, 'requirements')
    await opensAndCloses(page, 'the spec editor')
    await altJ(page)
    await expect(chip(page)).toHaveAttribute('data-agent-chip', 'document')
    await expect(chip(page).locator('[data-agent-chip-label]')).toHaveText(en('specs.agent.drawer.specDocument', { spec: f.target.spec.title, document: 'Requirements' }))
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    // Alt+J with the focus on something of the page: the drawer, and Escape gives the focus back to it
    const tab = page.locator('.project-menu [data-place="items"]')
    await tab.focus()
    await altJ(page)
    await expect(question(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(tab).toBeFocused()

    // the project's Ask the agent page has the same chats in full: no drawer, no button
    await openShown(page, team, `${project}/ask`, page.locator('[data-agent-chat]'))
    await expect(toggle(page)).toHaveCount(0)
    await altJ(page)
    await expect(drawer(page)).toHaveCount(0)
    // outside a project (the Specs home), nothing either
    await openShown(page, team, specsPaths.home(team.orgSlug), page.locator('[data-specs-area]'))
    await altJ(page)
    await expect(drawer(page)).toHaveCount(0)
  })

  test('a work item that arrives after the agent was opened and closed leaves the keyboard on its button', async ({ browser, specsTeam, scriptedModel }) => {
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'DS')
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    const itself = page.locator('h1', { hasText: f.item.title })
    let arrive = () => {}
    const asked = new Promise<void>((done) => (arrive = done))
    await page.route(new RegExp(`/work-items/(?:${f.item.id}|${f.item.key})(?:\\?|$)`), async (route) => {
      await asked
      await route.continue()
    })
    await openShown(page, team, `${specsPaths.project(team.orgSlug, f.target.project.key)}/items/${f.item.key}`, toggle(page))
    await toggle(page).click()
    await expect(question(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(toggle(page)).toBeFocused()
    await expect(itself, 'the item is still on its way').toHaveCount(0)
    arrive()
    await expect(itself).toBeVisible()
    await holds(() => toggle(page).evaluate((button) => button === document.activeElement), true, 500, 'the focus on the button')

    // without a press meanwhile the name of the item has the focus, as on every page
    await reloadShown(page, team, itself)
    await expect(itself).toBeFocused()
  })

  test('questions carry the chip: a work item, nothing after its ×, the selected passage with its heading; closing during an answer stops nothing', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'It locks for 10 minutes.' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'DQ')
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    const project = specsPaths.project(team.orgSlug, f.target.project.key)

    // a work item: the chat starts on it and the question carries it
    await openShown(page, team, `${project}/items/${f.item.key}`, toggle(page))
    await toggle(page).click()
    await expect(chip(page).locator('[data-agent-chip-label]')).toHaveText(`${f.item.key} ${f.item.title}`)
    await ask(page, 'What is missing from this item?')
    const [chat] = await chatsOf(team, ANA, f.target.project.id)
    expect(chat!.context).toEqual({ kind: 'workItem', itemId: f.item.id })
    // the chat's title shows at once, not "New chat"
    await expect(drawer(page).locator(`[data-chat-item="${chat!.id}"]`)).toContainText('What is missing from this item?')

    // closing while it is answered: the answer goes on (never canceled); opening again shows the chat with it
    await expect(drawer(page).locator('[data-chat-cancel]')).toBeVisible()
    await drawer(page).locator('[data-agent-drawer-close]').click()
    await expect(drawer(page)).toHaveCount(0)
    await expect(toggle(page)).toBeFocused()
    const answerOf = async () => (await clientOf(team, team.people[ANA]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat!.id } })).messages.find((m) => m.role === 'agent')!
    expect(['streaming', 'done', 'failed']).toContain((await answerOf()).status)
    await toggle(page).click()
    await expect(drawer(page).locator('[data-chat-message="person"]')).toHaveCount(1)
    await expect(drawer(page).locator('[data-chat-message="agent"]')).toHaveCount(1)
    expect(['streaming', 'done', 'failed']).toContain((await answerOf()).status)
    // without runner containers the answer waits for its workspace: Cancel ends it, as a person would
    const cancel = drawer(page).locator('[data-chat-cancel]')
    if (await cancel.isVisible()) await cancel.click()
    await expect(cancel).toHaveCount(0, { timeout: 30_000 })

    // the ×: the next question goes without a context, and the chip can be put back
    await chip(page).locator('[data-agent-chip-remove]').click()
    await expect(drawer(page).locator('[data-agent-chip-none]')).toContainText(en('specs.agent.drawer.noContext'))
    await expect(drawer(page).locator('[data-agent-chip-restore]')).toHaveText(en('specs.agent.drawer.restoreChip', { label: `${f.item.key} ${f.item.title}` }))
    await ask(page, 'And in general?')
    await expect.poll(async () => (await questionsOf(team, ANA, chat!.id)).length).toBe(2)
    let asked = await questionsOf(team, ANA, chat!.id)
    expect(asked.map((m) => m.context ?? null)).toEqual([{ kind: 'workItem', itemId: f.item.id }, null])
    if (await cancel.isVisible()) await cancel.click()
    await expect(cancel).toHaveCount(0, { timeout: 30_000 })

    // the editor: the selected passage with the heading it is under; the toolbar's Ask the agent opens the same drawer
    await openShown(page, team, specsPaths.spec(team.orgSlug, f.target.project.key, f.target.spec.slug, 'requirements'), page.locator('[data-editor-ready="true"]'))
    // still open after moving to another page, without taking the focus: Escape on the page leaves it open
    await expect(drawer(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toBeVisible()
    if (await agentTab(page).isVisible()) await showTab(page, 'comments')
    else await drawer(page).locator('[data-agent-drawer-close]').click()
    await expect(drawer(page)).toHaveCount(0)
    await selectText(page, 'lock the account for 10 minutes')
    await runDocumentAction(page, 'agent.chat')
    await expect(chip(page)).toHaveAttribute('data-agent-chip', 'document')
    await expect(chip(page).locator('[data-agent-chip-quote]')).toHaveText('“lock the account for 10 minutes”')
    await expect(question(page)).toBeFocused()
    await ask(page, 'Is this long enough?')
    // the page was loaded anew: a new chat, started on the document and the heading (the passage is the question's)
    await expect.poll(async () => (await chatsOf(team, ANA, f.target.project.id)).length).toBe(2)
    const onDocument = (await chatsOf(team, ANA, f.target.project.id)).find((c) => c.id !== chat!.id)!
    expect(onDocument.context).toEqual({ kind: 'document', documentId: f.target.documents.requirements, headingId: 'requirement-2-lockout-timer' })
    asked = await questionsOf(team, ANA, onDocument.id)
    expect(asked.at(-1)!.context).toEqual({
      kind: 'document',
      documentId: f.target.documents.requirements,
      headingId: 'requirement-2-lockout-timer',
      selection: { exact: 'lock the account for 10 minutes', prefix: 'The system SHALL ', suffix: ' after five failed sign-ins.' },
    })

    // the side panel's tab opens the drawer and says where the chat went
    await page.keyboard.press('Escape')
    await openPanel(page, 'agent-chat')
    await expect(drawer(page)).toBeVisible()
    await expect(question(page)).toBeFocused()
    await page.keyboard.press('Escape')
    // the tab is the agent itself
    if (await agentTab(page).isVisible()) {
      await expect(agentTab(page)).toBeFocused()
      await agentTab(page).press('Enter')
    } else {
      await expect(page.locator('[data-agent-drawer-tab]')).toContainText(en('specs.agent.drawer.tabNote', { keys: 'Alt+J' }))
      await page.locator('[data-agent-drawer-open]').click()
    }
    await expect(question(page)).toBeFocused()

    // a passage over 2,000 characters: the chip says it does not go
    await page.keyboard.press('Escape')
    await editorContent(page).click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText(`Long ${'word '.repeat(420)}end.`)
    await selectText(page, `Long ${'word '.repeat(420)}end.`)
    await altJ(page)
    await expect(drawer(page).locator('[data-agent-chip-too-long]')).toHaveText(en('specs.agent.drawer.quoteTooLong'))
    await expect(chip(page).locator('[data-agent-chip-quote]')).toHaveCount(0)
  })

  test('the Agent page: the tab reads Agent at /ask, the list beside the chat; a chat started there goes on in the drawer on another page, and back', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'DA')
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    const project = specsPaths.project(team.orgSlug, f.target.project.key)
    const agentPage = page.locator('[data-project-ask] [data-agent-chat]')
    const cancelIn = async (scope: Locator) => {
      const cancel = scope.locator('[data-chat-cancel]')
      if (await cancel.isVisible()) await cancel.click()
      await expect(cancel).toHaveCount(0, { timeout: 30_000 })
    }

    // the old address opens the page; its place reads All conversations; no drawer and no Agent button here
    const tab = page.locator('nav[data-project-menu] [data-place="ask"] .project-menu-name')
    await openShown(page, team, `${project}/ask`, tab)
    await expect(tab).toHaveText('All conversations')
    await expectOpenTab(page, 'ask')
    await expect(toggle(page)).toHaveCount(0)
    // the list beside the chat
    await expect(agentPage).toHaveAttribute('data-agent-chat-layout', 'split')
    const listBox = (await agentPage.locator('[data-chat-list]').boundingBox())!
    const chatBox = (await agentPage.locator('[data-chat-column]').boundingBox())!
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(chatBox.x)
    expect(Math.abs(listBox.y - chatBox.y)).toBeLessThan(2)
    // who sees the chats, and what the agent may do, is one press away: the page begins with the chats
    const help = agentPage.locator('[data-chat-help]')
    await expect(help).toContainText(en('specs.agent.drawer.help'))
    await help.locator('summary').click()
    await expect(agentPage.getByText(en('specs.agent.chat.intro'))).toBeVisible()
    await expectNoSeriousViolations(page)

    // a chat started on the page (about nothing in particular)
    await agentPage.locator('[data-chat-question]').fill('What is in this project?')
    await agentPage.locator('[data-chat-question]').press('ControlOrMeta+Enter')
    await expect(agentPage.locator('[data-chat-message="person"]')).toHaveCount(1)
    await cancelIn(agentPage)
    const [started] = await chatsOf(team, ANA, f.target.project.id)
    expect(started!.context).toBeNull()
    // another chat, made meanwhile elsewhere (another tab)
    const other = await clientOf(team, team.people[ANA]!).call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: f.target.project.id }, body: {} })

    // the work item table, SPA navigation: the drawer has the same chat open, and reads the list again
    await goToProjectTab(page, 'items')
    await toggle(page).click()
    await expect(drawer(page).locator(`[data-chat-item="${started!.id}"]`)).toHaveAttribute('aria-current', 'true')
    await expect(drawer(page).locator(`[data-chat-item="${other.chat.id}"]`)).toBeVisible()
    await expect(drawer(page).locator('[data-chat-message="person"]')).toHaveText([/What is in this project\?/])
    await ask(page, 'And the work items?')
    await cancelIn(drawer(page))
    const asked = await questionsOf(team, ANA, started!.id)
    expect(asked.map((m) => m.context ?? null)).toEqual([null, { kind: 'page', page: 'items' }])

    // back on the Agent page: the same chat, both questions; Delete there takes it out of the drawer's list too. What it changed may
    // just be read again when it goes: that answers 404, which the page takes for "nothing"
    team.people[ANA]!.consoleGuard.allow(`/agent-chats/${started!.id}/changes`)
    await goToProjectTab(page, 'ask')
    await expect(agentPage.locator('[data-chat-message="person"]')).toHaveCount(2)
    await expect(agentPage.locator(`[data-chat-item="${started!.id}"]`)).toHaveAttribute('aria-current', 'true')
    await agentPage.locator('[data-chat-delete]').click()
    await agentPage.locator('[data-chat-delete-yes]').click()
    await expect(agentPage.locator(`[data-chat-item="${started!.id}"]`)).toHaveCount(0)
    await goToProjectTab(page, 'feedback')
    await expect(drawer(page)).toBeVisible()
    await expect(drawer(page).locator(`[data-chat-item="${started!.id}"]`)).toHaveCount(0)
    await expect(drawer(page).locator(`[data-chat-item="${other.chat.id}"]`)).toBeVisible()

    // a phone: one column, the list above the chat
    await page.setViewportSize({ width: 360, height: 780 })
    await openShown(page, team, `${project}/ask`, agentPage.locator('[data-chat-list]'))
    const phoneList = (await agentPage.locator('[data-chat-list]').boundingBox())!
    const phoneChat = (await agentPage.locator('[data-chat-column]').boundingBox())!
    expect(phoneList.y + phoneList.height).toBeLessThanOrEqual(phoneChat.y)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('360 px: a full-screen sheet with its close button; 1024 px: over the page; 1440 px: beside it; width and open state kept after a reload', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(180_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'DW')
    const page = team.people[VIEWER]!.page
    const long = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: f.target.project.id }, body: { title: `Écran 🤖 मॉडल ${'Lockout'.repeat(26)}`.slice(0, 200) } })
    const itemPath = `${specsPaths.project(team.orgSlug, f.target.project.key)}/items/${long.key}`
    const box = async (l: Locator) => (await l.boundingBox())!

    await page.setViewportSize({ width: 360, height: 780 })
    await openShown(page, team, itemPath, wayToAgent(page))
    await pressAgent(page)
    await expect(drawer(page)).toBeVisible()
    expect(await box(drawer(page))).toEqual({ x: 0, y: 0, width: 360, height: 780 })
    const close = drawer(page).locator('[data-agent-drawer-close]')
    await expect(close).toBeVisible()
    expect((await box(close)).width).toBeGreaterThanOrEqual(24)
    // nothing in it is wider than the screen: a title of 200 characters in other scripts is cut on the chip, its × stays.
    // The options of a native <select> (AGT-7's Model) are drawn by the system, not laid out in the page, so the select
    // is checked by its own box. WebKit lays the select's text out at its longest option's width, which made every box
    // around it wider inside than out, up to the drawer, which then scrolled sideways (#824): a box that cuts what
    // overflows it (overflow hidden or clip, the Model's own box) widens nothing around it, and only its edges count
    const tooWide = await drawer(page).evaluate((el) => [el, ...el.querySelectorAll('*')]
      .filter((e) => {
        if (e.tagName !== 'SELECT' && e.closest('select')) return false
        const box = e.getBoundingClientRect()
        if (box.left < -1 || box.right > window.innerWidth + 1) return true
        const style = getComputedStyle(e)
        if (style.textOverflow === 'ellipsis' || style.overflowX === 'hidden' || style.overflowX === 'clip') return false
        // the box at the lower end reaches the edges of the drawer with a margin of its own, past the column that it stands in: the drawer's
        // body, which would scroll, is looked at itself
        if (e.matches('[data-agent-chat], [data-chat-column]') && e.querySelector('[data-chat-dock]') !== null) return false
        // text in a line has no inner width (`clientWidth` is 0) and Firefox still gives its `scrollWidth`: its edges count
        if (style.display === 'inline') return false
        return e.scrollWidth > e.clientWidth + 1
      })
      .map((e) => `${e.tagName.toLowerCase()}${[...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}]`).join('')} ${e.scrollWidth}>${e.clientWidth} at ${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}`))
    expect(tooWide, 'wider inside than out, or past the screen').toEqual([])
    // the Model's text is cut inside its own box (#824), and the drawer does not scroll sideways
    const modelBox = drawer(page).locator('[data-chat-model-clip]')
    if (await modelBox.count()) await expect(modelBox).toHaveCSS('overflow-x', 'hidden')
    expect(await drawer(page).evaluate((el) => [el, ...el.querySelectorAll('*')].filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).length)).toBe(0)
    const remove = await box(chip(page).locator('[data-agent-chip-remove]'))
    expect(remove.x + remove.width).toBeLessThanOrEqual(360)
    expect(remove.x).toBeGreaterThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await close.click()
    await expect(drawer(page)).toHaveCount(0)

    // 1024 px: over the page's right side, under the header; the page keeps its width
    await page.setViewportSize({ width: 1024, height: 800 })
    // the page is laid out again for the new width a moment after the resize
    await expect.poll(async () => (await box(page.locator('[data-project-page]'))).width).toBeGreaterThan(360)
    const pageWidth = (await box(page.locator('[data-project-page]'))).width
    await pressAgent(page)
    const over = await box(drawer(page))
    // where the header ends: until SHL-1 it stood at 48 px and covered the last 13 px of the header
    expect([over.x + over.width, over.y, over.width]).toEqual([1024, (await box(page.locator('#main'))).y, 400])
    // the project's menu folds to its icons and gives the page its room: the page gets no narrower
    const keptWidth = (await box(page.locator('[data-project-page]'))).width
    expect(keptWidth).toBeGreaterThan(pageWidth)

    // 1440 px: beside the page, which narrows; the edge's arrow keys widen it, kept after a reload with the open state
    await page.setViewportSize({ width: 1440, height: 900 })
    // the layout follows the new width (polled: the resize reaches the page's layout asynchronously)
    await expect.poll(async () => (await box(drawer(page))).x).toBe(1040)
    const beside = await box(drawer(page))
    const area = await box(page.locator('[data-specs-area] > div').first())
    expect(beside.width).toBe(400)
    expect(area.x + area.width).toBeLessThanOrEqual(beside.x + 1)
    const edge = drawer(page).locator('[data-agent-drawer-resize]')
    await edge.focus()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(edge).toHaveAttribute('aria-valuenow', '432')
    await page.keyboard.press('End')
    await expect(edge).toHaveAttribute('aria-valuenow', '320')
    await page.keyboard.press('ArrowRight')
    await expect(edge).toHaveAttribute('aria-valuenow', '320')
    await page.keyboard.press('Home')
    await expect(edge).toHaveAttribute('aria-valuenow', '720')
    await page.keyboard.press('ArrowRight')
    await expect(edge).toHaveAttribute('aria-valuenow', '704')
    await reloadShown(page, team, drawer(page))
    expect((await box(drawer(page))).width).toBe(704)
    // a reload opens it without taking the focus from the page
    await expect(question(page)).not.toBeFocused()
    // another project page keeps it open
    await goToProjectTab(page, 'feedback')
    await expect(chip(page)).toHaveAttribute('data-agent-chip', 'page')
    await expect(drawer(page)).toBeVisible()
  })
})
