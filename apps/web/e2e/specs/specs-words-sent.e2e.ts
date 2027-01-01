/**
 * #2510: what somebody has typed is not lost when it, or something beside it, is sent.
 *
 * - The question on the home of a project whose agent has no AI connection: the panel shows the card that sets it up and no box, so the words
 *   stay where they were typed, and go once there is a connection.
 * - Words begun in the panel's box stay there, below what a suggestion, a question of the home or a button of a work item puts in.
 * - What is typed on while the key of a work item is being linked to a bug.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const inDrawer = (page: Page) => drawer(page).locator('[data-chat-question]')
const atHome = (page: Page) => page.locator('[data-home-question]')

async function connect(team: SpecsTeam, model: { baseUrl: string; model: string }): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  await client.call('ai.connections.create', { params, body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' } })
  const { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = (await client.call('ai.policy.get', { params })).policy
  await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

test('the question on the home stays there while the agent has no AI connection, and goes once it has one', async ({ browser, specsTeam, scriptedModel }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Words sent', key: 'WSA' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const chats = async () => (await clientOf(team, team.people[EDITOR]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items
  const { page } = team.people[EDITOR]!
  await openShown(page, team, specsPaths.project(team.orgSlug, 'WSA'), atHome(page))
  await atHome(page).click()
  await page.keyboard.type('What do we owe a guest?')
  await page.keyboard.press('Enter')
  await expect(drawer(page).locator('[data-agent-setup]')).toBeVisible()
  await expect(page.locator('[data-home-send]')).toBeEnabled()
  await expect(atHome(page)).toHaveValue('What do we owe a guest?')
  // and no empty chat is left behind
  expect(await chats()).toEqual([])

  await connect(team, await scriptedModel(() => ({ content: 'Nothing.' }), { reply: 'ok' }))
  await page.locator('[data-home-send]').click()
  await expect(drawer(page).locator('[data-chat-message="person"]')).toContainText('What do we owe a guest?')
  await expect(atHome(page)).toHaveValue('')
  await expect(inDrawer(page)).toHaveValue('')
})

test('words begun in the box of the agent\'s panel stay below what a suggestion, a question of the home and a work item put in', async ({ browser, specsTeam, scriptedModel }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await connect(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
  const project = await createProject(team, { name: 'Words begun', key: 'WSB' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Refund a basket' } })
  const { page } = team.people[EDITOR]!
  await openShown(page, team, specsPaths.project(team.orgSlug, 'WSB'), atHome(page))
  await page.keyboard.press('Alt+KeyJ')
  await expect(inDrawer(page)).toBeFocused()
  await page.keyboard.type('Is the limit per day')

  const chip = en('specs.project.prompts.firstSpecPrompt')
  await page.locator('[data-home-prompt="first_spec"]').click()
  await expect(inDrawer(page)).toHaveValue(`${chip}\n\nIs the limit per day`)

  // nothing goes with them unseen
  await atHome(page).fill('What is next?')
  await atHome(page).press('Enter')
  await expect(inDrawer(page)).toHaveValue(`What is next?\n\n${chip}\n\nIs the limit per day`)
  await expect(atHome(page)).toHaveValue('')
  await expect(drawer(page).locator('[data-chat-message]')).toHaveCount(0)

  await inDrawer(page).fill('Is the limit per day')
  await page.goto(specsPaths.project(team.orgSlug, 'WSB') + `/items/${item.key}`)
  await page.locator('[data-item-propose]').click()
  await expect(inDrawer(page)).toHaveValue(`${en('specs.workItems.fields.proposeQuestion', { key: item.key, title: item.title })}\n\nIs the limit per day`)
})

test('what is typed on while a work item is being linked to a bug stays in the field', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Words linked', key: 'WSC' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  const [first, second] = [await client.call('specs.workItems.create', { params, body: { title: 'Keep the basket' } }), await client.call('specs.workItems.create', { params, body: { title: 'Tell the guest' } })]
  await client.call('specs.testBugs.create', { params, body: { title: 'The basket is empty', description: 'It was full.' } })
  const { page } = team.people[EDITOR]!
  const field = page.locator('[data-bug-link-input]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'WSC')}/tests/bugs/1`, field)
  let goOn = () => {}
  const typed = new Promise<void>((done) => { goOn = done })
  await page.route('**/test-bugs/*/work-items', async (route) => {
    await typed
    await route.continue()
  })
  await field.fill(first.key)
  await page.locator('[data-bug-link]').click()
  await field.fill(second.key)
  goOn()
  await expect(page.locator(`[data-bug-work-item="${first.key}"]`)).toBeVisible()
  await expect(page.locator('[data-bug-link]')).toBeEnabled()
  await expect(field).toHaveValue(second.key)
  await page.locator('[data-bug-link]').click()
  await expect(page.locator(`[data-bug-work-item="${second.key}"]`)).toBeVisible()
  await expect(field).toHaveValue('')
})
