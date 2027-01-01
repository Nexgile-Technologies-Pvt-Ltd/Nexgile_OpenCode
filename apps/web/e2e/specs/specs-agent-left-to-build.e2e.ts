/**
 * BRN-5: **What is left to build** on the skill's own fixture project (`specs-projects/brownfield-payments`, built as
 * the nightly suite builds it: the fake GitHub's `billing-demo` repository connected, the spec Monthly billing whose
 * design has five parts, two of which the code builds), with a feature document added. The agent's answer is stored as
 * a turn of the skill stores it (written with the stack's own database login, as WI-1's test does), so the test needs
 * no runner and no model:
 *
 * - The button sits right after **Link to code with agent** on the spec's design and on a feature document; the
 *   requirements and the tasks have none. By keyboard: the drawer opens on a new chat about the design with the request
 *   and the project's copy of What is left to build chosen; nothing is sent; a double click fills the request once;
 *   Escape gives the focus back.
 * - An Editor, an Admin and the Owner see it (the skill's result is a work items proposal); a Commenter and a Viewer
 *   do not; a person of another organisation cannot open the design, and signed out its address goes to sign-in. With
 *   the agent's writes off for the organisation the button goes, and is back when they are on. A project whose copy was
 *   deleted gets the request alone. At 320 px nothing scrolls sideways; axe finds nothing serious in the drawer.
 * - The Editor sends the request; the answer lists the two parts the code builds with their files, and proposes three
 *   work items from the design (not five), each opening to its purpose, acceptance and out of scope. A double click on
 *   **Create work items** makes the three once, in the spec, each with the design in its Context; the answer still
 *   lists the built parts after a reload.
 */
import type { Page } from '@playwright/test'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { addProjectMember, clientOf, expect, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { leaveAgent } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const ADMIN = 'admin@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const REQUEST = en('specs.agent.leftToBuild.request')

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const ACTION = 'agent.left-to-build'
const lastAnswer = (page: Page) => drawer(page).locator('[data-chat-message="agent"]').last()
const proposal = (page: Page) => lastAnswer(page).locator('[data-proposal-kind="work_items"]')

/** The three parts the code does not build, as the skill proposes them. */
const LEFT = [
  {
    title: 'Email the account owner when a payment fails',
    purpose: "The design's Failed payment email part (criterion 2.1). No code sends it: src/notifications/email.ts only sends the invoice.",
    acceptance: ['A charge that fails after its three tries sends one email within an hour', 'The email says how to update the card'],
    outOfScope: 'Charging and retrying the card: chargeInvoice does it already.',
  },
  {
    title: 'Refund a paid invoice',
    purpose: "The design's Refunds part (criterion 3.1). No file of the repository refunds a charge or makes a credit note. Rückerstattung 💶",
    acceptance: ['A part refund returns that amount and no more', 'Each refund makes a credit note numbered like invoices'],
    outOfScope: 'Making and charging the invoice.',
  },
  {
    title: 'Download an invoice as a PDF',
    purpose: "The design's Invoice PDF part (criterion 1.3). Nothing in the code renders an invoice: createInvoice returns its data only.",
    acceptance: ['The PDF shows the number, the lines, the tax and the total'],
    outOfScope: 'Emailing the PDF.',
  },
]
const ANSWER = [
  'Already built:',
  '- Monthly invoice: `src/billing/invoice.ts` (`createInvoice`).',
  '- Card charge with retries: `src/billing/charges.ts` (`chargeInvoice`).',
  '',
  'Already in work items: none.',
  '',
  'Proposed: Failed payment email, Refunds and Invoice PDF. Nothing exists until you press Create under the proposal.',
].join('\n')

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

/** Opens a page of the project and waits for its editor. */
async function openAt(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expectDocumentAction(page, 'agent.chat')
}

/** The chat's streaming answer ends `done` with `text` and the proposals the turn stored: the row, then the notification. */
async function finish(chatId: string, text: string, proposals: readonly AgentChatProposal[]): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, proposals = ${literal(JSON.stringify(proposals))}::jsonb, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

test('BRN-5: What is left to build after Link to code with agent on a design and a feature; who sees it; the kill switch; no copy; 320 px; the three items proposed are made once, linked to the design', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: ADMIN, orgRole: 'admin' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'brownfield-payments', { editor: EDITOR, fakeGithub })
  expect(built.repository, 'the fake GitHub copy of billing-demo is connected').toMatch(/\/billing-demo$/)
  await addProjectMember(team, built.projectId, COMMENTER, 'commenter')
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const client = clientOf(team)
  await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  const at = (path: string) => `${specsPaths.project(team.orgSlug, built.key)}${path}`
  const design = at('/s/monthly-billing/design')
  const designId = Object.entries(built.documentIds).find(([fixtureId]) => built.fixture.documents.find((d) => d.id === fixtureId)?.kind === 'design')![1]
  expect(built.skills['what-is-left-to-build']?.source, 'a new project has its copy').toBe('builtin/what-is-left-to-build')

  const editor = team.people[EDITOR]!.page
  let sends = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
  })

  // the design: right after Link to code with agent
  await openAt(editor, design)
  await expectDocumentAction(editor, ACTION, en('specs.agent.leftToBuild.action'))
  const ids = await documentActions(editor)
  expect(ids.indexOf('agent.left-to-build'), `the toolbar: ${ids.join(', ')}`).toBe(ids.indexOf('agent.link-code') + 1)
  expect(ids.indexOf('agent.link-code')).toBeGreaterThanOrEqual(0)

  // by keyboard: a new chat about the design, the request, the skill chosen; nothing sent
  await focusDocumentAction(editor, ACTION)
  await editor.keyboard.press('Enter')
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(box(editor)).toBeFocused()
  await expect(drawer(editor).locator('[data-chat-skill="what-is-left-to-build"]')).toBeVisible()
  await expect(drawer(editor).locator('[data-agent-chip]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // pressed again: the request once, what the person added after it; Escape closes the drawer and gives the focus back
  await box(editor).fill(`${REQUEST}\n\nSurtout les remboursements 💶`)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(`${REQUEST}\n\nSurtout les remboursements 💶`)
  // what stands in the box unsent is there again after the next load: taken out
  await box(editor).fill('')
  await editor.keyboard.press('Escape')
  await expect(drawer(editor)).toHaveCount(0)
  await expectFocusAt(editor, ACTION)

  // a feature document has it too; a double click fills the request once
  await openAt(editor, at('/features/refunds'))
  await (await documentAction(editor, ACTION)).dblclick()
  await expect(drawer(editor)).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-skill="what-is-left-to-build"]')).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(sends, 'nothing was sent').toBe(0)
  await leaveAgent(editor)
  // the requirements and the tasks have none
  for (const kind of ['requirements', 'tasks']) {
    await openAt(editor, at(`/s/monthly-billing/${kind}`))
    expect(await documentActions(editor), kind).not.toContain('agent.left-to-build')
  }

  // the organisation's Owner and an Admin (who act as Admin on every project) see it
  for (const page of [team.owner.page, team.people[ADMIN]!.page]) {
    await openAt(page, design)
    await expectDocumentAction(page, ACTION, en('specs.agent.leftToBuild.action'))
  }
  // a Commenter and a Viewer do not see it (they may not make work items); Ask the agent stays for everyone
  for (const email of [COMMENTER, VIEWER]) {
    const page = team.people[email]!.page
    await openAt(page, design)
    await expectNoDocumentAction(page, ACTION)
  }

  // a person of another organisation cannot open the design at all; signed out, its address goes to sign-in
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await outsider.goto(design)
    await expect(outsider).toHaveURL(/\/sign-in\?returnTo=/)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(design)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
    await expect(outsider.getByText('Card charge with retries')).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }

  // the agent's writes off for the organisation: the button goes; on again, it is back
  const count = async () => {
    await openAt(editor, design)
    return (await documentActions(editor)).filter((id) => id === ACTION).length
  }
  await setFlag('specs.agent_writes', '--deny-org', team.orgSlug)
  try {
    await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_writes', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(1)

  // at 320 px: the toolbar wraps, the drawer covers the page, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await leaveAgent(editor)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // the Editor sends it; the answer the skill stores: the two built parts with their files, three items proposed
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(REQUEST)
  await drawer(editor).locator('[data-chat-send]').click()
  await expect(drawer(editor).locator('[data-chat-message="person"]')).toContainText(REQUEST)
  const asked = await clientOf(team, team.people[EDITOR]!).call('specs.agentChats.list', { params, query: {} as never })
  const chatId = asked.items[0]!.id
  const spec = (await client.call('specs.specs.list', { params, query: {} as never })).items.find((s: { slug: string }) => s.slug === 'monthly-billing')!
  const left: AgentChatProposal = {
    id: 'p1',
    kind: 'work_items',
    summary: '3 work items left to build of the Monthly billing design',
    specId: spec.id,
    source: { documentId: designId, title: `${spec.title}: Design` },
    items: LEFT.map((p) => ({ title: p.title, purpose: p.purpose, acceptance: p.acceptance, outOfScope: p.outOfScope, type: 'feature' as const })),
    applied: null,
  }
  await finish(chatId, ANSWER, [left])
  await expect(proposal(editor)).toBeVisible({ timeout: 30_000 })
  await expect(lastAnswer(editor)).toContainText('src/billing/invoice.ts')
  await expect(lastAnswer(editor)).toContainText('src/billing/charges.ts')
  await expect(proposal(editor)).toContainText(en('specs.agent.chat.proposal.workItemsFrom_other', { count: 3, title: `${spec.title}: Design` }))
  const items = proposal(editor).locator('[data-proposal-item]')
  await expect(items).toHaveCount(3)
  await items.nth(1).locator('summary').focus()
  await editor.keyboard.press('Enter')
  await expect(items.nth(1).locator('[data-proposal-item-purpose]')).toContainText('Rückerstattung 💶')
  await expect(items.nth(1).locator('[data-proposal-item-acceptance] li')).toHaveText(LEFT[1]!.acceptance)
  await expect(items.nth(1).locator('[data-proposal-item-out-of-scope]')).toContainText(LEFT[1]!.outOfScope)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })

  // a double click on Create work items makes the three once, in the spec, each linked to the design
  await proposal(editor).locator('[data-proposal-apply]').dblclick()
  await expect(proposal(editor).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  const { items: listed } = await client.call('specs.workItems.list', { params, query: { limit: 100 } as never })
  expect(listed.map((i) => i.title ?? '').sort()).toEqual(LEFT.map((p) => p.title).sort())
  for (const it of listed) {
    const { links } = await client.call('specs.workItems.context', { params: { orgId: team.orgId, key: it.key } })
    const link = links.find((l) => l.kind === 'document' && l.targetId === designId)
    expect(link?.createdBy, `${it.key} is linked to the design by the Editor`).toBe(userIdOf(team, EDITOR))
    const full = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: it.key }, query: {} as never })
    expect(full.specId, `${it.key} is in the spec`).toBe(spec.id)
  }
  const keys = listed.map((i) => i.key).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]))
  await expect(proposal(editor).locator('[data-proposal-applied]')).toHaveText(en('specs.agent.chat.proposal.created', { keys: keys.join(', ') }))

  // a reload keeps the answer and what was made
  await editor.reload()
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await editor.goto(`${at('/ask')}`)
  await editor.locator(`[data-chat-item="${chatId}"]`).click()
  await expect(editor.locator('[data-chat-message="agent"]').last()).toContainText('src/billing/charges.ts', { timeout: 15_000 })
  await expect(editor.locator('[data-proposal-applied]')).toHaveText(en('specs.agent.chat.proposal.created', { keys: keys.join(', ') }))

  // the project's copy deleted: the request alone, no skill chosen
  await client.call('specs.skills.delete', { params: { ...params, documentId: built.skills['what-is-left-to-build']!.id } })
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
})
