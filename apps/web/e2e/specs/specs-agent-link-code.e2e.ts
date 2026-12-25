/**
 * BRN-3.3: **Link to code with agent** in the toolbar of a design document, the way into the built-in skill Link design
 * to code (BRN-3), on a project with a copy of `billing-demo` connected (the fixture repository of the skill's rubric)
 * and its **Billing** system design document (`specs-projects/brownfield-billing`).
 *
 * - By keyboard on Billing: the drawer opens on a new chat about the document with the request filled in and the
 *   project's copy of the skill chosen (its suggested chip pressed); nothing is sent; pressed again the request is not
 *   repeated; Escape gives the focus back. Sent, the question carries the skill and the document as its context.
 * - The skill's three links (its first run on the fixture, as the harness scripts it: `builtin-skills.test.ts`) are
 *   suggested in Where it lives; no runner runs here, so the test makes them through the suggestions route, which
 *   the agent's `suggest_spec_change` calls too. The Editor accepts them in the Suggestions tab: the line is the
 *   section's text (not in italics), and the Links tab and the editor show the folder and both main files `ok`, with
 *   the link a person wrote before.
 * - After a push: a link to a file that is not on main yet shows missing; the file pushed and GitHub's push webhook
 *   sent, the open page shows it `ok` without a reload (BRN-3.1's recheck, read by the links store).
 * - A spec's design has the button; its tasks document does not. A Commenter sees it (the links become suggestions,
 *   which they may make); a Viewer does not. With the agent's skills off the button goes, and is back when they are
 *   on. A project whose copy was deleted gets the request alone. At 320 px nothing scrolls sideways; axe finds nothing
 *   serious.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { editorContent, editorSpec, openDocument, untilStored, seedDocument } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** The fixture project's Billing document, as the rubric's scenario has it. */
const BILLING = readFileSync(join(import.meta.dirname, '../../../../infra/dev/fixtures/specs-projects/brownfield-billing/system-design/billing.md'), 'utf8')
const GUIDANCE = 'Links to its folders and main files in the repository.'
const LINE = 'The module is #[[folder:src/billing]]; its main files are #[[file:src/billing/invoice.ts]] and #[[file:src/billing/charges.ts]].'
const REQUEST = en('specs.agent.linkCode.request')
const SUMMARY = 'Suggested in Billing, under Where it lives: `src/billing`, with its main files `src/billing/invoice.ts` and `src/billing/charges.ts`. Accounts already links `src/accounts/accounts.ts`: I kept it.'

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
/**
 * The chips above the box are the first four skills of the page's category by title (AGT-3), so Link design to code is
 * among them only while a design has at most three other design skills (SYNC-3's Check design references and SYNC-4's
 * Fix design from drift made it fifth): no other chip is pressed, and its own is whenever it shows.
 */
async function chipPressedIfShown(page: Page, name: string): Promise<void> {
  const chips = drawer(page).locator('[data-chat-skill-suggestion]')
  await expect(chips.first()).toBeVisible()
  await expect(chips.and(page.locator(`[aria-pressed="true"]:not([data-chat-skill-suggestion="${name}"])`))).toHaveCount(0)
  const own = drawer(page).locator(`[data-chat-skill-suggestion="${name}"]`)
  if ((await own.count()) > 0) await expect(own).toHaveAttribute('aria-pressed', 'true')
}
const ACTION = 'agent.link-code'
const sideTab = (page: Page, id: string) => page.locator(`[data-side-panel-tab="${id}"]`)
const linksPanel = (page: Page) => page.locator('[data-links-panel]')

/** The organisation's shared AI connection: the drawer shows its question box only with one it can use. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** The chat's streaming answer ends `done` with `text`, as a turn without a card ends: the row, then the notification. */
async function finishWithText(chatId: string, text: string): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

async function openBilling(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await page.goto(`${specsPaths.project(team.orgSlug, key)}/design/billing`)
  await expect(page.locator('[data-project-doc="billing"]')).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

test('BRN-3.3: Link to code with agent on the Billing design: the drawer with the request and the skill; the links accepted are ok, and after a push without a reload; who sees it; the kill switch; 320 px', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const target = await editorSpec(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, 'LC')
  const key = target.project.key
  const params = { orgId: team.orgId, projectId: target.project.id }
  const installed = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = installed.repositories[0]!
  await clientOf(team).call('specs.repositories.connect', { params, body: { gitRepositoryId: repo.id } })
  const billing = await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'module' } })
  await seedDocument(team, billing.id, BILLING)
  const copies = (await clientOf(team).call('specs.skills.list', { params })).items
  expect(copies.filter((s) => s.source === 'builtin/link-design-to-code').map((s) => s.name), 'a new project has its copy of the skill').toEqual(['link-design-to-code'])

  const editor = team.people[EDITOR]!.page
  let sends = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
  })

  // by keyboard: a new chat about Billing, the request, the skill chosen; nothing sent
  await openBilling(editor, team, key)
  await expectDocumentAction(editor, ACTION, en('specs.agent.linkCode.action'))
  // the manual Link to code stays beside it
  await expectDocumentAction(editor, 'design-docs.link-code', en('specs.designDocs.picker.codeAction'))
  await focusDocumentAction(editor, ACTION)
  await editor.keyboard.press('Enter')
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(box(editor)).toBeFocused()
  await expect(drawer(editor).locator('[data-chat-skill="link-design-to-code"]')).toBeVisible()
  await chipPressedIfShown(editor, 'link-design-to-code')
  await expect(drawer(editor).locator('[data-agent-chip]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // pressed again: the request once, the person's words after it
  await box(editor).fill(`${REQUEST}\n\nNur das Abrechnungsmodul 💳`)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(`${REQUEST}\n\nNur das Abrechnungsmodul 💳`)
  // Escape closes the drawer and gives the focus back to the button
  await box(editor).focus()
  await editor.keyboard.press('Escape')
  await expect(drawer(editor)).toHaveCount(0)
  await expectFocusAt(editor, ACTION)
  expect(sends, 'nothing was sent').toBe(0)

  // sent: the question carries the skill and Billing as its context
  await runDocumentAction(editor, ACTION)
  await box(editor).fill(REQUEST)
  await drawer(editor).locator('[data-chat-send]').click()
  await expect(drawer(editor).locator('[data-chat-message="person"]')).toHaveCount(1)
  const asEditor = clientOf(team, team.people[EDITOR]!)
  const chats = (await asEditor.call('specs.agentChats.list', { params })).items
  const { messages } = await asEditor.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chats[0]!.id } })
  const question = messages.find((m) => m.role === 'person')!
  expect([question.text, question.skills?.map((s) => s.name), question.context && question.context.kind === 'document' ? question.context.documentId : null]).toEqual([REQUEST, ['link-design-to-code'], billing.id])

  // the skill's suggestion in Where it lives (made through the route its suggest_spec_change calls), and its answer
  const suggestionParams = { orgId: team.orgId, documentId: billing.id }
  await asEditor.call('specs.suggestions.create', { params: suggestionParams, body: { kind: 'replace', anchor: { quote: { exact: GUIDANCE } }, text: LINE, note: '`createInvoice` is in invoice.ts; `chargeInvoice` is in charges.ts.' } })
  await finishWithText(chats[0]!.id, SUMMARY)
  await expect(drawer(editor).locator('[data-chat-message="agent"]')).toContainText('Accounts already links', { timeout: 15_000 })
  await drawer(editor).locator('[data-agent-drawer-close]').click()
  await expect(drawer(editor)).toHaveCount(0)

  // accepted in the Suggestions tab: the line is the section's text, not a line of guidance in italics
  await sideTab(editor, 'suggestions').click()
  const suggestions = editor.locator('[data-suggestions-panel]')
  await expect(suggestions.locator('[data-suggestions-pending] > li')).toHaveCount(1, { timeout: 15_000 })
  await suggestions.locator('[data-suggestions-pending] > li').first().locator('[data-suggestion-accept]').click()
  const stored = await untilStored(team, billing.id, (md) => md.includes(LINE), 'the accepted links')
  expect(stored).toContain(`## Where it lives\n\n${LINE}\n`)
  expect(stored).toContain('[accounts.ts](/src/accounts/accounts.ts)')
  expect(stored).not.toContain(GUIDANCE)

  // the Links tab and the editor: the folder and both main files ok, with the person's link (the check after a change)
  await sideTab(editor, 'design-docs.links').click()
  const links = linksPanel(editor)
  for (const path of ['src/billing', 'src/billing/invoice.ts', 'src/billing/charges.ts']) await expect(links.locator('[data-link-row="ok"]').filter({ hasText: path }).first()).toBeVisible({ timeout: 90_000 })
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(4)
  await expect(links.locator('[data-link-row="ok"]').filter({ hasText: 'accounts.ts' })).toHaveCount(1)
  await expect(editorContent(editor).locator('[data-link-badge="ok"]')).toHaveCount(4)
  await expectNoSeriousViolations(editor)
  await editorContent(editor).screenshot({ path: test.info().outputPath('linked-billing.png') })

  // a push: a link to a file not on main yet is missing; once the file is pushed, it is ok without a reload
  const refunds = (await asEditor.call('specs.suggestions.create', { params: suggestionParams, body: { kind: 'insert', anchor: { quote: { exact: 'the payment provider does.' } }, text: ' Refunds are in #[[file:src/billing/refunds.ts]].' } })).id
  await asEditor.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: refunds } })
  await expect(links.locator('[data-link-row="missing"]')).toContainText('src/billing/refunds.ts', { timeout: 90_000 })
  await expect(editorContent(editor).locator('[data-link-badge="notOnMain"]')).toHaveCount(1)
  // no check is queued any more, and the page's reads for the last one are over: only the push can change a status now
  await expect.poll(async () => (await asEditor.call('specs.designDocs.links', { params: suggestionParams })).check.nextCheckAt, { timeout: 90_000, intervals: [2_000] }).toBeNull()
  await holds(() => links.locator('[data-link-row="missing"]').count(), 1, 8_000, 'the missing link before the push')
  const pushed = await fakeGithub.pushCommit(repo.fullName, { 'src/billing/refunds.ts': 'export const refundsOf = (invoice: { totalCents: number }) => invoice.totalCents\n' }, 'Refunds')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  await expect(links.locator('[data-link-row="ok"]').filter({ hasText: 'src/billing/refunds.ts' })).toHaveCount(1, { timeout: 120_000 })
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(0)
  await expect(editorContent(editor).locator('[data-link-badge="ok"]')).toHaveCount(5)
  await expect(links).toContainText(pushed.slice(0, 7))

  // at 320 px: the toolbar wraps, the drawer covers the page, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openBilling(editor, team, key)
  await runDocumentAction(editor, ACTION)
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await drawer(editor).locator('[data-agent-drawer-close]').click()
  await editor.setViewportSize({ width: 1280, height: 800 })

  // a spec's design has it; its tasks document does not (Ask the agent is there)
  await openDocument(editor, team, target, 'design')
  await expectDocumentAction(editor, ACTION)
  await openDocument(editor, team, target, 'tasks')
  await expectDocumentAction(editor, 'agent.chat')
  await expectNoDocumentAction(editor, ACTION)

  // a Commenter sees it; a Viewer does not
  const commenter = team.people[COMMENTER]!.page
  await openBilling(commenter, team, key)
  await expectDocumentAction(commenter, ACTION)
  const viewer = team.people[VIEWER]!.page
  await openBilling(viewer, team, key)
  await expectDocumentAction(viewer, 'agent.chat')
  await expectNoDocumentAction(viewer, ACTION)

  // the agent's skills off for the organisation: the button goes; on again, it is back
  const count = async () => {
    await openBilling(editor, team, key)
    await expectDocumentAction(editor, 'agent.chat')
    return (await documentActions(editor)).filter((id) => id === ACTION).length
  }
  await setFlag('specs.agent_chat_skills', '--deny-org', team.orgSlug)
  try {
    await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_chat_skills', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(1)

  // the project's copy deleted: the request alone, no skill chosen
  const copy = copies.find((s) => s.source === 'builtin/link-design-to-code')!
  await clientOf(team).call('specs.skills.delete', { params: { ...params, documentId: copy.id } })
  await editor.reload()
  await openBilling(editor, team, key)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
})
