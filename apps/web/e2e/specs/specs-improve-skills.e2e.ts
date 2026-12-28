/**
 * LRN-4: **Improve our skills** (docs/specs/skills.md#better-skills) on the local stack with a scripted model.
 *
 * - Without a runner: who may add it and switch it on; a project where nobody shared a chat: the run asks no model and says why, and the
 *   page says that it found nothing to read; the section on a phone.
 * - With runner containers: eleven shared chats, eight of them with the same question. One run by the model makes one proposal with the
 *   eight places and changes no skill; **What it read** lists the shared chats, each link opens the chat on its item; no request to the
 *   model holds a word of a chat that nobody shared.
 */
import type { Page } from '@playwright/test'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const ENTRY = 'improve-skills'
const FOLLOW_UP = 'And what happens when something fails? Please add that.'
const PRIVATE = 'My private question about the salary export'
const SAW = 'People asked to add what happens when a step fails, after nearly each answer.'
const LINE = 'For each step, say what happens when it fails.'

const pageOf = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/automations${rest}`
const entryCard = (page: Page) => page.locator(`[data-recommended="${ENTRY}"]`)
const reads = (page: Page) => page.locator('[data-automation-reads]')

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the rows are this test's own. */
const systemSql = (statements: string[]) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `for (const q of ${JSON.stringify(statements)}) await sql.unsafe(q)`, 'await sql.close()'].join('\n')])

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

/** A chat that its owner shared on an item, as the app leaves it. */
function sharedChat(at: { orgId: string; projectId: string; itemId: string }, by: string, days: number, title: string, said: string[]): { id: string; sql: string } {
  const id = crypto.randomUUID()
  const message = (role: 'person' | 'agent', text: string) => ({ role, text, status: 'done', citations: [], skills: [], createdAt: daysAgo(days) })
  const messages = said.flatMap((text, i) => [message('person', text), message('agent', `Here is answer ${i + 1}.`)])
  return {
    id,
    sql: `insert into spec_work_item_shared_chats (id, org_id, project_id, item_id, chat_id, title, message_count, messages, text_chars, shared_by, shared_at)
      values ('${id}', '${at.orgId}', '${at.projectId}', '${at.itemId}', '${crypto.randomUUID()}', '${title}', ${messages.length}, '${JSON.stringify(messages)}'::jsonb, 100, '${by}', '${daysAgo(days)}')`,
  }
}

/** A chat that nobody shared. */
function privateChat(at: { orgId: string; projectId: string }, by: string, days: number, text: string): string[] {
  const id = crypto.randomUUID()
  return [
    `insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values ('${id}', '${at.orgId}', '${at.projectId}', '${by}', '${text}', '${daysAgo(days)}', '${daysAgo(days)}')`,
    `insert into spec_agent_chat_messages (id, org_id, chat_id, seq, role, text, status, created_at) values ('${crypto.randomUUID()}', '${at.orgId}', '${id}', 1, 'person', '${text}', 'done', '${daysAgo(days)}')`,
  ]
}

async function connectModel(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

test('LRN-4: only an Owner or an Admin switches it on; where nobody shared a chat it asks no model and says so, and without an AI model it says what to do', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Order app', key: 'IMP', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const at = { orgId: team.orgId, projectId: project.id }
  const eddie = team.people[EDDIE]!
  await systemSql([1, 2, 3, 4].flatMap((days) => privateChat(at, eddie.userId, days, PRIVATE)))

  // its proposals stand on the new screens alone: the page of before does not offer it
  await setNewScreens(team, false)
  await openShown(eddie.page, team, pageOf(team, 'IMP'), eddie.page.locator('[data-recommended]').first())
  await expect(entryCard(eddie.page)).toHaveCount(0)
  await setNewScreens(team, true)

  // an Editor reads what it does and that no private chat is read, and who may add it
  await openShown(eddie.page, team, pageOf(team, 'IMP'), entryCard(eddie.page))
  await expect(entryCard(eddie.page)).toContainText('It never reads a private chat')
  await expect(entryCard(eddie.page).locator('[data-recommended-admins-only]')).toHaveText(en('specs.automations.errors.adminsOnlyLearning'))
  await expect(entryCard(eddie.page).locator('[data-recommended-add]')).toHaveCount(0)

  // the Owner adds it, and nothing runs before it is switched on
  const page = team.owner.page
  await openShown(page, team, pageOf(team, 'IMP'), entryCard(page))
  await entryCard(page).locator('[data-recommended-add]').click()
  await expect(page.locator('[data-recommended-added-status]')).toBeVisible({ timeout: 30_000 })
  const { items } = await client.call('specs.automations.list', { params: at })
  const automation = items.find((a) => a.recommended?.entryId === ENTRY)!
  expect(automation.enabled).toBe(false)

  // an Editor cannot switch it on, and reads why
  eddie.consoleGuard.allow(/status of 403/)
  await openShown(eddie.page, team, pageOf(team, 'IMP', `/${automation.id}`), eddie.page.locator('[data-automation-toggle="on"]'))
  await eddie.page.locator('[data-automation-toggle="on"]').click()
  await expect(eddie.page.getByText(en('specs.automations.errors.adminsOnlyLearning'))).toBeVisible()
  expect((await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: automation.id } })).automation.enabled).toBe(false)

  await openShown(page, team, pageOf(team, 'IMP', `/${automation.id}`), reads(page))
  await expect(reads(page)).toContainText('It never reads a chat that nobody shared.')
  await expect(reads(page).locator('[data-automation-reads-empty]')).toHaveText(en('specs.automations.reads.empty'))
  await page.locator('[data-automation-toggle="on"]').click()
  await expect(page.locator('[data-automation-toggle="off"]')).toBeVisible()
  consoleGuard.allow(/status of 409/)
  team.owner.consoleGuard.allow(/status of 409/)
  await page.locator('[data-automation-run-now]').click()
  const run = page.locator('[data-automation-run]')
  await expect(run.locator('[data-run-status]')).toHaveAttribute('data-run-status', 'skipped')
  await expect(run.locator('[data-run-reason="nothing_to_learn"]')).toHaveText(en('specs.automations.errors.nothingToLearn'))
  await reloadShown(page, team, reads(page).locator('[data-automation-read]'))
  await expect(reads(page).locator('[data-automation-read]')).toContainText(en('specs.automations.reads.nothing'))
  await expect(page.locator('body')).not.toContainText('salary')
  expect((await client.call('specs.skillProposals.list', { params: at })).items).toEqual([])

  // there is something to learn, and no AI model: the run ends with a sentence that says what to do, and nothing is proposed
  const item = await client.call('specs.workItems.create', { params: at, body: { title: 'Refund a paid invoice' } })
  const owner = userIdOf(team, team.owner.email)
  await systemSql([owner, eddie.userId, owner].map((by, i) => sharedChat({ ...at, itemId: item.id }, by, 1 + i, `Refund ${i + 1}`, ['Write the requirements.', FOLLOW_UP]).sql))
  await page.locator('[data-automation-run-now]').click()
  await expect(run).toHaveCount(2)
  await expect(run.first().locator('[data-run-status]')).toHaveAttribute('data-run-status', 'failed', { timeout: 60_000 })
  await expect(run.first().locator('[data-run-reason]')).toHaveText(en('specs.agent.errors.agentNotReady'))
  // it was refused before it read anything, so it has no line of its own
  await reloadShown(page, team, reads(page).locator('[data-automation-read]'))
  await expect(reads(page).locator('[data-automation-read]')).toHaveCount(1)
  expect((await client.call('specs.skillProposals.list', { params: at })).items).toEqual([])

  // a Viewer reads the same, and has no button
  const vic = team.people[VIC]!.page
  await openShown(vic, team, pageOf(team, 'IMP', `/${automation.id}`), reads(vic).locator('[data-automation-read]'))
  await expect(vic.locator('[data-automation-toggle]')).toHaveCount(0)
  await expectNoSeriousViolations(vic)
})

/** What the agent does: reads all, notes the places that hold the same question, and proposes one line for them in its second answer. */
const improves = (noted: { places: number[] }) => (body: any) => {
  const read = offeredToolName(body, /read_learning_places$/)
  if (!read) return undefined
  const note = offeredToolName(body, /note_learning_patterns$/)
  const propose = offeredToolName(body, /propose_improvement$/)
  const messages: Array<{ role: string; content?: unknown }> = body.messages
  const asked = messages.findLastIndex((m) => m.role === 'user')
  const results = messages.slice(asked + 1).filter((m) => m.role === 'tool').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
  if (note && results.length === 0) return { toolCalls: [{ name: read, arguments: { from: 1 } }] }
  if (note && results.length === 1) {
    noted.places = [...results[0]!.matchAll(/<untrusted_place no=\\?"(\d+)\\?"([\s\S]*?)<\/untrusted_place>/g)].filter((m) => m[2]!.includes(FOLLOW_UP)).map((m) => Number(m[1]))
    return { toolCalls: [{ name: note, arguments: { patterns: [{ saw: SAW, skill: 'review-requirements', places: noted.places }] } }] }
  }
  if (propose && results.length === 0 && lastUserText(body).includes(SAW)) {
    return { toolCalls: [{ name: propose, arguments: { places: noted.places, saw: SAW, kind: 'change_skill', skill: 'review-requirements', edits: [{ find: '', put: LINE }] } }] }
  }
  return { content: 'Done.' }
}

test.describe('LRN-4: with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('eleven shared chats, eight with the same question: one proposal with the eight places, no skill changes, and the page lists the chats it read', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(600_000)
    const model = await scriptedModel(improves({ places: [] }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
    team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await connectModel(team, model)
    const client = clientOf(team)
    const project = await createProject(team, { name: 'Order app', key: 'LEARN', visibility: 'organisation' })
    await addProjectMember(team, project.id, EDDIE, 'editor')
    const at = { orgId: team.orgId, projectId: project.id }
    const item = await client.call('specs.workItems.create', { params: at, body: { title: 'Refund a paid invoice' } })
    const people = [userIdOf(team, team.owner.email), team.people[EDDIE]!.userId]
    const chats = Array.from({ length: 11 }, (_, i) =>
      sharedChat({ ...at, itemId: item.id }, people[i % 2]!, 2 + i, `Requirements of part ${i + 1}`, i < 8 ? [`Write the requirements of part ${i + 1}.`, FOLLOW_UP] : [`Which documents name part ${i + 1}?`, 'Thanks.']),
    )
    await systemSql([...chats.map((c) => c.sql), ...privateChat(at, people[1]!, 3, PRIVATE)])
    const skills = async () => (await client.call('specs.skills.list', { params: at })).items
    const before = await skills()
    const title = before.find((s) => s.name === 'review-requirements')!.title

    const added = await client.call('specs.automations.addRecommended', { params: { ...at, entryId: ENTRY }, body: {} })
    const page = team.owner.page
    await setNewScreens(team, true)
    await openShown(page, team, pageOf(team, 'LEARN', `/${added.automation.id}`), reads(page))
    await page.locator('[data-automation-run-now]').click()
    await expect(page.locator('[data-automation-run] [data-run-status]')).toHaveAttribute('data-run-status', 'succeeded', { timeout: 300_000 })

    // the page shows what it read by itself
    const row = reads(page).locator('[data-automation-read]')
    await expect(row).toContainText('11 shared chats', { timeout: 30_000 })
    await expect(row).toContainText('Seen several times: 1. Proposals: 1.')
    await expect(row.locator('[data-automation-read-kind]')).toHaveCount(1)
    await row.locator('[data-automation-read-chats] summary').focus()
    await page.keyboard.press('Enter')
    await expect(row.locator('[data-automation-read-chat]')).toHaveCount(11)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    const size = page.viewportSize()!
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
    }
    await page.setViewportSize(size)

    // one proposal, for the right skill, with the eight places; no skill changed
    const waiting = await client.call('specs.skillProposals.list', { params: at })
    expect(waiting.items.map((p) => [p.kind, p.name, p.saw, p.places, p.people, p.seen])).toEqual([['change_skill', title, SAW, 8, 2, [{ kind: 'chat', places: 8, of: 11 }]]])
    const proposal = await client.call('specs.skillProposals.get', { params: { ...at, proposalId: waiting.items[0]!.id } })
    expect(proposal.evidence.map((e) => (e.target.type === 'item' ? e.target.shareId : null)).sort()).toEqual(chats.slice(0, 8).map((c) => c.id).sort())
    expect(await skills()).toEqual(before)
    expect(JSON.stringify(model.requests)).not.toContain('salary')

    // a link opens the chat on its item, and going back leaves the page as it was
    await row.locator(`[data-automation-read-chat="${chats[0]!.id}"]`).click()
    const chat = page.locator(`[data-shared-chat="${chats[0]!.id}"]`)
    await expect(chat.locator('[data-shared-chat-messages]')).toContainText(FOLLOW_UP, { timeout: 30_000 })
    await expect(chat).toBeFocused()
    await expect(chat).toBeInViewport()
    await expect(page.locator('[data-shared-chat-messages]')).toHaveCount(1)

    // a chat that is not shared any more is counted, and not named
    await client.call('specs.agentChats.unshare', { params: { orgId: team.orgId, key: item.key, shareId: chats[0]!.id } })
    await openShown(page, team, pageOf(team, 'LEARN', `/${added.automation.id}`), row)
    await row.locator('[data-automation-read-chats] summary').click()
    await expect(row.locator('[data-automation-read-chat]')).toHaveCount(10)
    await expect(row.locator('[data-automation-read-gone]')).toHaveText('1 chat that is not shared any more')
  })
})
