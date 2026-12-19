/**
 * BRN-6: **Import from Jira or old documents** with the skill's own fixture (`specs-projects/greenfield-jira`, built as
 * the nightly suite builds it) and its Jira export attached in the chat. The agent's answers are stored as turns of the
 * skill store them (written with the stack's own database login, as WI-1's test does), so the test needs no runner and
 * no model; what the platform does with them is real:
 *
 * - Ana chooses the skill in the "/" menu, attaches `jira-export.csv` (60 rows) and sends. The first answer holds four
 *   feature document proposals, one per capability, and a card that asks before any work item: "Create them" and the
 *   Jira site's address in words. No work item exists before the second answer.
 * - Ana creates the four features (the second click of a double click does nothing more), then answers the card by
 *   keyboard. The second answer holds one work items proposal per feature: 16 items for the open tickets, each showing
 *   the ticket it links to (its key, the site's host, a new tab). Create makes each item once, in the backlog, with
 *   its feature in its Context and its ticket as a web address, both added by Ana; the answer says what was left out.
 * - axe finds nothing serious in the drawer; at 320 px the items fit; a reload keeps what was made.
 */
import type { Page } from '@playwright/test'
import type { AgentChatProposal, AgentChatQuestion } from '@nexgile/platform-client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { REPO_ROOT } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { clientOf, expect, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const SITE = 'https://acme-shop.atlassian.net'
const EXPORT = readFileSync(join(REPO_ROOT, 'infra/dev/fixtures/specs-projects/greenfield-jira/attachments/jira-export.csv'))

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const lastAnswer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()

/** The 16 open tickets of the export, by capability, as the skill proposes them. */
const OPEN: Record<string, Array<{ key: string; title: string; type: 'feature' | 'bug' }>> = {
  'Catalogue and search': [
    { key: 'SHOP-12', title: 'Suggest products as the shopper types', type: 'feature' },
    { key: 'SHOP-13', title: 'Put products in stock before those out of stock in search results', type: 'bug' },
    { key: 'SHOP-14', title: 'Filter search results by price range', type: 'feature' },
    { key: 'SHOP-15', title: 'Save a search and get an email when new products match', type: 'feature' },
  ],
  Cart: [
    { key: 'SHOP-27', title: "Keep a guest's cart for 30 days", type: 'feature' },
    { key: 'SHOP-28', title: 'Save a product for later from the cart', type: 'feature' },
    { key: 'SHOP-29', title: 'Stop showing a removed product after going back', type: 'bug' },
    { key: 'SHOP-30', title: 'Warn when a product in the cart goes out of stock', type: 'feature' },
  ],
  'Checkout and payment': [
    { key: 'SHOP-40', title: 'Pay with a saved card', type: 'feature' },
    { key: 'SHOP-41', title: 'Apply a discount code at checkout', type: 'feature' },
    { key: 'SHOP-42', title: 'Refuse an expired card date at checkout', type: 'bug' },
    { key: 'SHOP-43', title: 'Pay with PayPal', type: 'feature' },
    { key: 'SHOP-44', title: 'Check out as a guest', type: 'feature' },
  ],
  'Accounts and orders': [
    { key: 'SHOP-58', title: 'Return a product within 30 days', type: 'feature' },
    { key: 'SHOP-59', title: 'Open the order page with over 100 orders', type: 'bug' },
    { key: 'SHOP-60', title: 'Delete my account and my order history', type: 'feature' },
  ],
}
const FEATURES = Object.keys(OPEN)

const LEFT_OUT = "Left out as work items: 34 done tickets, and 7 obsolete ones (5 Won't Do and 2 duplicates). They stay in Jira as its archive."

const CARD: AgentChatQuestion[] = [
  { id: 'q1', kind: 'choice', text: 'Create work items for the 16 open tickets, once you have created the feature documents?', options: [{ id: 'a', label: 'Create them' }, { id: 'b', label: 'Not now' }], recommended: 'a', other: false },
  { id: 'q2', kind: 'text', text: "What is your Jira site's address, so that each work item links its ticket? For example https://your-site.atlassian.net." },
]

const featureProposal = (title: string, n: number): AgentChatProposal => ({
  id: `p${n + 1}`,
  kind: 'document',
  summary: `The ${title} feature, from its Jira tickets`,
  documentType: 'feature',
  title,
  // the name propose_document makes from the title, as docNameOf does
  name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  specType: null,
  flow: null,
  scope: null,
  markdown: [
    `## Overview\n\n${title} of the online shop, as the team's Jira tickets describe it.`,
    `## Requirements\n\n${OPEN[title]!.map((t, i) => `${i + 1}. ${t.title}. Not built yet: ${t.key}.`).join('\n')}`,
    `## Where it comes from\n\n${OPEN[title]!.map((t) => t.key).join(', ')}.`,
  ].join('\n\n'),
  applied: null,
})

const itemsProposal = (title: string, documentId: string, n: number): AgentChatProposal => ({
  id: `p${n + 1}`,
  kind: 'work_items',
  summary: `${OPEN[title]!.length} open tickets of ${title}`,
  specId: null,
  source: { documentId, title },
  items: OPEN[title]!.map((t) => ({ title: t.title, purpose: `Imported from ${t.key} (To Do in Jira). Mise à jour 🛒`, type: t.type, link: { url: `${SITE}/browse/${t.key}`, title: t.key } })),
  applied: null,
})

/** The chat's streaming answer ends `done` with `text`, and the card and the proposals the turn stored: the row, then the notification. */
async function finish(chatId: string, text: string, stored: { questions?: readonly AgentChatQuestion[]; proposals?: readonly AgentChatProposal[] }): Promise<void> {
  const sets = [`status = 'done'`, `text = ${literal(text)}`, `seq = seq + 1`, `finished_at = now()`]
  if (stored.questions) sets.push(`questions = ${literal(JSON.stringify(stored.questions))}::jsonb`)
  if (stored.proposals) sets.push(`proposals = ${literal(JSON.stringify(stored.proposals))}::jsonb`)
  await systemSql([
    `with m as (update spec_agent_chat_messages set ${sets.join(', ')}
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The organisation's shared AI connection, which a question needs (the answers here never reach a model). */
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

test('BRN-6: the Jira export attached; four features, then a card before any work item; 16 open tickets proposed, each showing and linking its ticket; Create makes them once', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'greenfield-jira', { editor: ANA, fakeGithub })
  expect(built.skills['import-from-jira']?.source, 'a new project has its copy').toBe('builtin/import-from-jira')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const client = clientOf(team)
  const features = async () => (await client.call('specs.projectDocs.list', { params, query: { kind: 'feature' } })).items as Array<{ id: string; title: string; name: string }>
  const items = async () => (await client.call('specs.workItems.list', { params, query: { limit: 100 } as never })).items
  // the second click of a double click is answered 409, as it should be
  team.people[ANA]!.consoleGuard.allow(/\/agent-chats\/[^/]+\/messages\/[^/]+\/apply$/)

  // Ana chooses the skill, attaches the export and asks
  const ana = team.people[ANA]!.page
  await ana.goto(`${specsPaths.project(team.orgSlug, built.key)}/ask`)
  await box(ana).click()
  await box(ana).pressSequentially('/import')
  await expect(chat(ana).locator('[data-chat-skill-menu] [role="option"]')).toHaveCount(1)
  await box(ana).press('ArrowDown')
  await box(ana).press('Enter')
  await expect(chat(ana).locator('[data-chat-skill="import-from-jira"]')).toBeVisible()
  await chat(ana).locator('[data-chat-file-input]').setInputFiles([{ name: 'jira-export.csv', mimeType: 'text/csv', buffer: EXPORT }])
  await expect(chat(ana).locator('[data-chat-file="ready"]')).toHaveCount(1, { timeout: 90_000 })
  await box(ana).fill('Import our Jira project from this export.')
  await chat(ana).locator('[data-chat-send]').click()
  await expect(chat(ana).locator('[data-chat-message="person"]').last()).toContainText('jira-export.csv')
  const { items: chats } = await clientOf(team, team.people[ANA]!).call('specs.agentChats.list', { params, query: {} as never })
  const chatId = chats[0]!.id
  // the export is stored with the question, as a CSV file the agent reads
  const asked = await clientOf(team, team.people[ANA]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
  expect((asked.messages[0]!.attachments ?? []).map((a) => [a.name, a.contentType])).toEqual([['jira-export.csv', 'text/csv']])

  // the first answer: four features and the card; no work item yet
  await finish(chatId, `I propose four feature documents, one per capability: ${FEATURES.join(', ')}.\n\n${LEFT_OUT}`, { proposals: FEATURES.map(featureProposal), questions: CARD })
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 30_000 })
  const featureCards = lastAnswer(ana).locator('[data-proposal-kind="document"]')
  await expect(featureCards).toHaveCount(4)
  await expect(featureCards.first()).toContainText(en('specs.agent.chat.proposal.documentType.feature'))
  expect(await items()).toEqual([])
  await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })

  // Ana creates the four features; a double click makes one once
  await featureCards.nth(0).locator('[data-proposal-apply]').dblclick()
  await expect(featureCards.nth(0).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  for (let n = 1; n < 4; n++) {
    await featureCards.nth(n).locator('[data-proposal-apply]').click()
    await expect(featureCards.nth(n).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  }
  await expect(lastAnswer(ana).locator('[data-proposal-applied]')).toHaveCount(4)
  await expect(chat(ana).locator('[role="alert"]')).toHaveCount(0)
  const made = await features()
  expect(made.map((f) => [f.title, f.name]).sort()).toEqual(FEATURES.map((t) => [t, t.toLowerCase().replace(/[^a-z0-9]+/g, '-')]).sort())

  // the card by keyboard: Create them, and the site's address in words
  await card(ana).locator('[data-question-option="q1:a"] input').focus()
  await ana.keyboard.press('Space')
  await expect(card(ana).locator('[data-question-option="q1:a"] input')).toBeChecked()
  await card(ana).locator('[data-question-text="q2"]').fill(SITE)
  await card(ana).locator('[data-questions-submit]').focus()
  await ana.keyboard.press('Enter')
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
  expect(await items()).toEqual([])

  // the second answer: one proposal per feature, each item showing the ticket it links to
  const featureId = (title: string) => made.find((f) => f.title === title)!.id
  await finish(chatId, `16 work items proposed, each linked to its ticket.\n\n${LEFT_OUT}\n\nNothing exists until you press Create under each proposal.`, { proposals: FEATURES.map((title, n) => itemsProposal(title, featureId(title), n)) })
  const proposals = lastAnswer(ana).locator('[data-proposal-kind="work_items"]')
  await expect(proposals).toHaveCount(4, { timeout: 30_000 })
  await expect(lastAnswer(ana)).toContainText('34 done tickets')
  await expect(proposals.nth(0)).toContainText(en('specs.agent.chat.proposal.workItemsFrom_other', { count: 4, title: 'Catalogue and search' }))
  const first = proposals.nth(0).locator('[data-proposal-item]').nth(0)
  await expect(first.locator('[data-proposal-item-link]')).toHaveText(`${en('specs.agent.chat.proposal.itemLink')} SHOP-12 (acme-shop.atlassian.net)`)
  const link = first.locator('[data-proposal-item-link-url]')
  await expect(link).toHaveAttribute('href', `${SITE}/browse/SHOP-12`)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow')
  await expect(lastAnswer(ana).locator('[data-proposal-item-link]')).toHaveCount(16)
  // an item opens by keyboard to its purpose
  await first.locator('summary').focus()
  await ana.keyboard.press('Enter')
  await expect(first.locator('[data-proposal-item-purpose]')).toContainText('Imported from SHOP-12 (To Do in Jira). Mise à jour 🛒')
  await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })

  // at 320 px the items and their links fit the width
  const wide = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 720 })
  const fits = await proposals.nth(2).boundingBox()
  expect(fits!.x + fits!.width, 'the proposal fits 320 px').toBeLessThanOrEqual(320)
  expect(await ana.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
  await ana.setViewportSize(wide)

  // Create on each: a double click makes the items once
  await proposals.nth(0).locator('[data-proposal-apply]').dblclick()
  for (let n = 1; n < 4; n++) await proposals.nth(n).locator('[data-proposal-apply]').click()
  await expect(proposals.locator('[data-proposal-applied]')).toHaveCount(4, { timeout: 30_000 })
  const listed = await items()
  expect(listed).toHaveLength(16)
  const all = Object.entries(OPEN).flatMap(([feature, tickets]) => tickets.map((t) => ({ ...t, feature })))
  expect(listed.map((i) => i.title ?? '').sort()).toEqual(all.map((t) => t.title).sort())
  for (const it of listed) {
    const ticket = all.find((t) => t.title === it.title)!
    const full = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: it.key }, query: {} as never })
    expect([full.specId, full.type], `${it.key} is in the backlog`).toEqual([null, ticket.type])
    const external = full.links.filter((l: { kind: string }) => l.kind === 'external') as Array<{ ref: { url: string; title: string | null }; createdBy: string | null }>
    expect(external.map((l) => [l.ref, l.createdBy]), `${it.key} links ${ticket.key}`).toEqual([[{ url: `${SITE}/browse/${ticket.key}`, title: ticket.key }, userIdOf(team, ANA)]])
    const { links } = await client.call('specs.workItems.context', { params: { orgId: team.orgId, key: it.key } })
    expect(links.filter((l) => l.kind === 'document').map((l) => [l.targetId, l.createdBy]), `${it.key} is linked to ${ticket.feature}`).toEqual([[featureId(ticket.feature), userIdOf(team, ANA)]])
  }

  // the chat opened again keeps the answers and what was made
  await ana.goto(`${specsPaths.project(team.orgSlug, built.key)}/ask?chat=${chatId}`)
  await expect(lastAnswer(ana).locator('[data-proposal-applied]')).toHaveCount(4, { timeout: 30_000 })
  await expect(lastAnswer(ana).locator('[data-proposal-item-link]')).toHaveCount(16)
  await expect(lastAnswer(ana).locator('[data-proposal-apply]')).toHaveCount(0)
})
