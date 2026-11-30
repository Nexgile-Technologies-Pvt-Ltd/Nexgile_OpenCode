/**
 * Starter hook gallery (E7-6).
 *
 * KR-93  The Hooks panel offers a gallery of starter hooks, including Kiro's
 *        examples (security scan, i18n sync, test coverage, Figma check). Adding
 *        one adds an entry to the workspace's or the global hooks.json (MSH-20),
 *        and the added hook works: the translation sync starter starts a chat
 *        asking to update the other locales when the agent saves the English
 *        strings.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt } from './support/setup'

const REPLY = 'Updated the translations.'
const EDIT_PROMPT = 'STARTER_EDIT: add a string'

let llm: FakeLlmServer

/** A hook of a hooks.json file. */
function entryOf(path: string, id: string): any {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf-8')).hooks as any[]).find(h => h.id === id) : undefined
}

test.afterEach(async () => {
  await llm.close()
})

test('KR-93: starter hooks are added from the gallery and run', async ({ launch, profile }) => {
  // The project: the workspace's default working directory
  const project = join(profile.home, 'project')
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({
      [EDIT_PROMPT]: [{ name: 'write', arguments: { path: join(project, 'locales', 'en.json'), content: JSON.stringify({ hello: 'Hello', bye: 'Goodbye' }, null, 2) } }],
    }),
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // Project hook files load only from trusted folders (#15)
  await trustFolder(window, project)
  mkdirSync(join(project, 'locales'), { recursive: true })
  writeFileSync(join(project, 'locales', 'en.json'), JSON.stringify({ hello: 'Hello' }, null, 2))
  writeFileSync(join(project, 'locales', 'de.json'), JSON.stringify({ hello: 'Hallo' }, null, 2))
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // A chat in the project registers it for file hooks and makes it the Hooks panel's project
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('textbox').first().click()
  await window.keyboard.type('hello')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 60_000 })

  await openCustomizeEntry(window, 'Hooks')
  // The empty panel offers the gallery too; use the header button
  await expect(window.getByRole('button', { name: 'Browse starter hooks' })).toBeVisible()
  await window.getByRole('button', { name: 'Starter hooks', exact: true }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Starter hooks' })).toBeVisible()

  // The gallery has Kiro's examples, by category
  for (const name of ['Security scan', 'Translation sync', 'Test coverage', 'Figma design check']) {
    await expect(dialog.getByRole('listitem', { name, exact: true })).toBeVisible()
  }
  await expect(dialog.getByRole('region', { name: 'Security' })).toBeVisible()
  const figma = dialog.getByRole('listitem', { name: 'Figma design check', exact: true })
  await expect(figma).toContainText('Needs: A Figma MCP server turned on in the session.')
  await expect(figma).toContainText('PostFileSave')

  // Each card can show the hooks.json entry it adds
  const security = dialog.getByRole('listitem', { name: 'Security scan', exact: true })
  await security.getByRole('button', { name: 'Show hooks.json entry' }).click()
  await expect(security.locator('pre')).toContainText('"event": "PostFileSave"')
  await expect(security.locator('pre')).toContainText('"newChat": true')

  // Add two starters to the workspace's hooks.json
  const projectHooksJson = join(project, '.nexgile', 'hooks.json')
  await security.getByRole('button', { name: 'Add Security scan' }).click()
  await expect(security.getByRole('button', { name: 'Security scan is added. Open it' })).toBeVisible()
  const securityEntry = entryOf(projectHooksJson, 'security-scan')
  expect(securityEntry).toMatchObject({ id: 'security-scan', name: 'Security scan', event: 'PostFileSave', type: 'agent', newChat: true })
  expect(securityEntry.prompt).toContain('API keys, access tokens, passwords')
  expect(existsSync(join(project, '.nexgile', 'hooks'))).toBe(false)

  const i18n = dialog.getByRole('listitem', { name: 'Translation sync', exact: true })
  await i18n.getByRole('button', { name: 'Add Translation sync' }).click()
  await expect(i18n.getByRole('button', { name: 'Translation sync is added. Open it' })).toBeVisible()
  expect(entryOf(projectHooksJson, 'i18n-sync')).toMatchObject({ event: 'PostFileSave', matcher: { paths: expect.arrayContaining(['**/locales/en.json']) } })

  // Add one to all workspaces (the global hook folder)
  await dialog.getByRole('combobox', { name: 'Location' }).click()
  await window.getByRole('option', { name: 'All workspaces (global)' }).click()
  await expect(security.getByRole('button', { name: 'Add Security scan' })).toBeVisible()
  const tests = dialog.getByRole('listitem', { name: 'Run tests when the agent stops', exact: true })
  await tests.getByRole('button', { name: 'Add Run tests when the agent stops' }).click()
  await expect(tests.getByRole('button', { name: /is added/ })).toBeVisible()
  expect(entryOf(join(profile.configDir, 'hooks.json'), 'tests-on-stop')).toMatchObject({
    event: 'Stop',
    command: 'npm',
    args: ['test'],
    confirm: { message: 'Run the test suite?', options: [{ label: 'Run tests', value: 'run' }] },
  })

  // "Added" opens the hook (back in the workspace location)
  await dialog.getByRole('combobox', { name: 'Location' }).click()
  await window.getByRole('option', { name: 'This workspace (.nexgile/hooks.json)' }).click()
  await i18n.getByRole('button', { name: 'Translation sync is added. Open it' }).click()
  await expect(dialog).toBeHidden()
  await expect(window.getByRole('heading', { name: 'Translation sync' })).toBeVisible()

  // The added hooks are in the Hooks panel
  const list = window.locator('[data-list-role="hooks"]')
  await expect(list.getByText('Security scan')).toBeVisible()
  await expect(list.getByText('Translation sync')).toBeVisible()
  await expect(list.getByText('Run tests when the agent stops')).toBeVisible()

  // The translation sync starter works: the agent saving the English strings starts a chat to update the others
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendPrompt(window, EDIT_PROMPT)
  await expect.poll(() => llm.requests.some(r => lastUserText(r.body).includes('The primary language (English) strings were saved')), { timeout: 90_000 }).toBe(true)
  const request = llm.requests.find(r => lastUserText(r.body).includes('The primary language (English) strings were saved'))!
  expect(lastUserText(request.body)).toContain('<file_hook event="PostFileSave" path="locales/en.json">')
  // The run is in the hook's run history
  const historyPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'hooks-history.jsonl')
  await expect.poll(() => existsSync(historyPath) && readFileSync(historyPath, 'utf-8'), { timeout: 30_000 }).toContain('"hookId":"i18n-sync"')
  expect(pageErrors).toEqual([])
})
