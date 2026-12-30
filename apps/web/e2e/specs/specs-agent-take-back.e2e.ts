/**
 * Take back on a card of the chat (#1865, "an agent changed forty things, and the team wants yesterday back"), on the local stack. What the
 * agent proposed is written as its tools store it; its turn is tested with the platform's own tests.
 *
 * - Ana presses **Create work items** on a card of four items in a new phase. The card names them with links, and offers **Take back**.
 *   Ben changes one meanwhile. A double click on Take back takes the other three back, once, and does not create them again; the card says
 *   which one stays, with its link; the phase stays, because Ben's item is in it. The keyboard goes on at that sentence. The same after a reload.
 * - **Apply changes** on a card that moves one item and merges another; Take back by keyboard gives both what they had, without the notes.
 * - Ben has no way to a chat of Ana's (404). A card that is older than a day says that it cannot be taken back any more.
 * - axe with the button and after it; 320 px without a sideways scroll.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { AgentChatProposal, WorkItem } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'ana@take-back.test'
const BEN = 'ben@take-back.test'
const KEY = 'TKB'
const T = (key: string, values: Record<string, string | number> = {}) => en(`specs.agent.chat.proposal.${key}`, values)

/** The page shows its chats only with an AI connection that it can use; nothing is sent to it. */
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

/** A chat of the person with one answer that holds these cards. */
async function answered(team: SpecsTeam, projectId: string, email: string, title: string, cards: Array<Omit<AgentChatProposal, 'id' | 'applied'>>): Promise<{ chatId: string; messageId: string }> {
  const [chatId, messageId] = [randomUUID(), randomUUID()]
  const proposals = cards.map((card, i) => ({ id: `p${i + 1}`, ...card, applied: null }))
  await platformScript([
    '-e',
    `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
    await sql.unsafe("insert into spec_agent_chats (id, org_id, project_id, user_id, title) values ($1, $2, $3, $4, $5)", ['${chatId}', '${team.orgId}', '${projectId}', '${userIdOf(team, email)}', ${JSON.stringify(title)}])
    await sql.unsafe("insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, proposals, finished_at) values ($1, $2, $3, 'agent', 'Here it is.', 'done', 1, $4::text::jsonb, now())", ['${messageId}', '${team.orgId}', '${chatId}', ${JSON.stringify(JSON.stringify(proposals))}])
    await sql.close()`,
  ])
  return { chatId, messageId }
}

const card = (page: Page) => page.locator('[data-chat-proposal="p1"]')
const takeBack = (page: Page) => card(page).locator('[data-proposal-take-back]')
const said = (page: Page) => card(page).locator('[data-proposal-taken-back]')
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test('a card of work items is taken back in one press: what a colleague changed stays and is named, a double click does it once', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(120_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }])
  await shareConnection(team, model)
  const project = await createProject(team, { name: 'Taken back', key: KEY })
  for (const email of [ANA, BEN]) await addProjectMember(team, project.id, email, 'editor')
  const [ana, ben] = [team.people[ANA]!, team.people[BEN]!]
  const titles = ['Sign in with a link', 'Show the basket', 'Pay by card', 'Send the receipt']
  const { chatId, messageId } = await answered(team, project.id, ANA, 'Four items', [
    { kind: 'work_items', summary: 'Four items for the shop', specId: null, phase: { id: null, name: 'First weeks' }, items: titles.map((title) => ({ title })) } as never,
  ])
  const items = async (): Promise<WorkItem[]> => (await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } as never })).items as WorkItem[]
  const page = ana.page
  const ask = `${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${chatId}`
  await openShown(page, team, ask, card(page))
  await expect(takeBack(page)).toHaveCount(0)

  await card(page).locator('[data-proposal-apply]').dblclick()
  await expect(card(page).locator('[data-proposal-applied]')).toHaveText(T('created', { keys: [1, 2, 3, 4].map((n) => `${KEY}-${n}`).join(', ') }))
  await expect(card(page).locator('[data-proposal-applied]')).toBeFocused()
  await expect(card(page).locator('[data-proposal-made]')).toHaveCount(4)
  await expect(takeBack(page)).toBeVisible()
  await expect(card(page)).toContainText(T('takeBackNote'))
  // the second click of the double click did nothing
  expect(await items()).toHaveLength(4)
  await expectNoSeriousViolations(page)

  // Ben takes one of them meanwhile
  const third = (await items()).find((i) => i.title === titles[2])!
  await clientOf(team, ben).call('specs.workItems.update', { params: { orgId: team.orgId, key: third.key }, body: { version: third.version, priority: 'high' } })
  // nobody else reaches the chat
  await expect(clientOf(team, ben).call('specs.agentChats.takeBack', { params: { orgId: team.orgId, chatId, messageId }, body: { proposalId: 'p1' } })).rejects.toMatchObject({ status: 404 })

  await takeBack(page).dblclick()
  await expect(said(page)).toHaveText(T('takenBackSome_one', { names: third.key }))
  await expect(said(page)).toBeFocused()
  await expect(takeBack(page)).toHaveCount(0)
  await expect(card(page).locator('[data-proposal-apply]')).toBeVisible()
  expect((await items()).map((i) => [i.key, i.title])).toEqual([[third.key, titles[2]!]])
  await expectNoSeriousViolations(page)
  await reloadShown(page, team, said(page))
  await expect(said(page)).toHaveText(T('takenBackSome_one', { names: third.key }))

  const wide = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => fits(page), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)

  // Create again makes the other three only, and names the one that is there
  await card(page).locator('[data-proposal-apply]').click()
  await expect(card(page).locator('[data-proposal-applied]')).toContainText(third.key)
  await expect(said(page)).toHaveCount(0)
  expect(await items()).toHaveLength(4)
  await expect.poll(() => fits(page), { message: 'no sideways scroll with the button' }).toBeLessThanOrEqual(1)
  await page.setViewportSize(wide)
  await card(page).locator(`[data-proposal-made="${third.key}"]`).click()
  await expect(page).toHaveURL(new RegExp(`/items/${third.key}$`))
})

test('the changes of a card go back by keyboard: a phase, and a merge with its notes; after a day it says that it is too late', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(120_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  await shareConnection(team, model)
  const project = await createProject(team, { name: 'Taken back', key: KEY })
  await addProjectMember(team, project.id, ANA, 'editor')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const make = (title: string) => client.call('specs.workItems.create', { params, body: { title } })
  const [moved, twin, kept] = [await make('Moved'), await make('The twin'), await make('The kept one')]
  const phase = await client.call('specs.phases.create', { params, body: { name: 'Later' } })
  const label = (i: { id: string; key: string; title: string }) => ({ id: i.id, key: i.key, title: i.title })
  const { chatId, messageId } = await answered(team, project.id, ANA, 'A plan', [
    {
      kind: 'work_item_changes',
      summary: 'Two changes',
      changes: [
        { item: label(moved), version: moved.version, phase: { id: phase.id, name: phase.name }, reason: 'It can wait.' },
        { item: label(twin), version: twin.version, cancel: true, duplicateOf: label(kept), reason: 'The same work.' },
      ],
    } as never,
  ])
  const read = (key: string) => client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} as never })
  const notes = async (key: string) => (await client.call('specs.workItems.comments', { params: { orgId: team.orgId, key }, query: {} as never })).items.length
  const page = team.people[ANA]!.page
  // the answer after a day
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${chatId}`, card(page))
  await card(page).locator('[data-proposal-apply]').click()
  await expect(takeBack(page)).toBeVisible()
  expect([(await read(moved.key)).phaseId, (await read(twin.key)).status, await notes(kept.key)]).toEqual([phase.id, 'canceled', 1])

  await takeBack(page).focus()
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(T('takenBack'))
  await expect(said(page)).toBeFocused()
  expect([(await read(moved.key)).phaseId, (await read(twin.key)).status, await notes(kept.key), await notes(twin.key)]).toEqual([null, 'backlog', 0, 0])

  // applied again as it stands; a day later it cannot be taken back
  await card(page).locator('[data-proposal-apply]').click()
  await expect(takeBack(page)).toBeVisible()
  const dayAgo = new Date(Date.now() - 25 * 60 * 60_000).toISOString()
  await platformScript([
    '-e',
    `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
    await sql.unsafe("update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,undo,doneAt}', to_jsonb($2::text)) where id = $1", ['${messageId}', '${dayAgo}'])
    await sql.close()`,
  ])
  await takeBack(page).click()
  await expect(card(page).locator('[data-chat-problem="specs.agent.chat.errors.notKept"]')).toHaveText(en('specs.agent.chat.errors.notKept'))
  expect((await read(twin.key)).status).toBe('canceled')
})
