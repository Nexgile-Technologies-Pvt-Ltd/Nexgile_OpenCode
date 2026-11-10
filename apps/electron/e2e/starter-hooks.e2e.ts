/**
 * Starter hook gallery (E7-6).
 *
 * KR-93  The Hooks panel offers a gallery of starter hooks, including Kiro's
 *        examples (security scan, i18n sync, test coverage, Figma check). Adding
 *        one writes a hook file in the workspace or the global hook folder,
 *        and the added hook works: the translation sync starter asks the agent
 *        to update the other locales when the English strings are saved.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry } from './support/setup'

const REPLY = 'Updated the translations.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

test('KR-93: starter hooks are added from the gallery and run', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The project: the workspace's default working directory
  const project = join(profile.home, 'project')
  // Project hook files load only from trusted folders (#15)
  await trustFolder(window, project)
  mkdirSync(join(project, 'locales'), { recursive: true })
  writeFileSync(join(project, 'locales', 'en.json'), JSON.stringify({ hello: 'Hello' }, null, 2))
  writeFileSync(join(project, 'locales', 'de.json'), JSON.stringify({ hello: 'Hallo' }, null, 2))
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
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
  await expect(figma).toContainText('Needs: A Figma MCP source turned on in the session.')
  await expect(figma).toContainText('File Save')

  // Each card can show the hook file it adds
  const security = dialog.getByRole('listitem', { name: 'Security scan', exact: true })
  await security.getByRole('button', { name: 'Show hook file' }).click()
  await expect(security.locator('pre')).toContainText('"trigger": "fileSave"')

  // Add two starters to the workspace
  const projectHooks = join(project, '.nexgile', 'hooks')
  await security.getByRole('button', { name: 'Add Security scan' }).click()
  await expect(security.getByRole('button', { name: 'Security scan is added. Open it' })).toBeVisible()
  const securityFile = JSON.parse(readFileSync(join(projectHooks, 'security-scan.json'), 'utf-8'))
  expect(securityFile).toMatchObject({ version: 1, name: 'Security scan', enabled: true, trigger: 'fileSave', action: { type: 'agent' } })
  expect(securityFile.action.prompt).toContain('API keys, access tokens, passwords')

  const i18n = dialog.getByRole('listitem', { name: 'Translation sync', exact: true })
  await i18n.getByRole('button', { name: 'Add Translation sync' }).click()
  await expect(i18n.getByRole('button', { name: 'Translation sync is added. Open it' })).toBeVisible()
  expect(existsSync(join(projectHooks, 'i18n-sync.json'))).toBe(true)

  // Add one to all workspaces (the global hook folder)
  await dialog.getByRole('combobox', { name: 'Location' }).click()
  await window.getByRole('option', { name: 'All workspaces (global)' }).click()
  await expect(security.getByRole('button', { name: 'Add Security scan' })).toBeVisible()
  const tests = dialog.getByRole('listitem', { name: 'Run tests when the agent stops', exact: true })
  await tests.getByRole('button', { name: 'Add Run tests when the agent stops' }).click()
  await expect(tests.getByRole('button', { name: /is added/ })).toBeVisible()
  expect(JSON.parse(readFileSync(join(profile.configDir, 'hooks', 'tests-on-stop.json'), 'utf-8'))).toMatchObject({
    trigger: 'agentStop',
    action: { type: 'shell', command: 'npm test' },
    confirm: { message: 'Run the test suite?', options: [{ label: 'Run tests', value: 'run' }] },
  })

  // "Added" opens the hook (back in the workspace location)
  await dialog.getByRole('combobox', { name: 'Location' }).click()
  await window.getByRole('option', { name: 'This workspace (.nexgile/hooks)' }).click()
  await i18n.getByRole('button', { name: 'Translation sync is added. Open it' }).click()
  await expect(dialog).toBeHidden()
  await expect(window.getByRole('heading', { name: 'Translation sync' })).toBeVisible()

  // The added hooks are in the Hooks panel
  const list = window.locator('[data-list-role="hooks"]')
  await expect(list.getByText('Security scan')).toBeVisible()
  await expect(list.getByText('Translation sync')).toBeVisible()
  await expect(list.getByText('Run tests when the agent stops')).toBeVisible()

  // The translation sync starter works: saving the English strings asks the agent to update the others
  await expect.poll(async () => {
    writeFileSync(join(project, 'locales', 'en.json'), JSON.stringify({ hello: 'Hello', bye: `Goodbye ${Date.now()}` }, null, 2))
    await new Promise(r => setTimeout(r, 1_000))
    return llm.requests.some(r => lastUserText(r.body).includes('The primary language (English) strings were saved'))
  }, { timeout: 60_000, intervals: [2_000] }).toBe(true)
  const request = llm.requests.find(r => lastUserText(r.body).includes('The primary language (English) strings were saved'))!
  expect(lastUserText(request.body)).toContain('The file `locales/en.json` was')
  // The run is in the hook's run history
  const historyPath = join(workspacesDir, workspaceSlug!, 'hooks-history.jsonl')
  await expect.poll(() => existsSync(historyPath) && readFileSync(historyPath, 'utf-8'), { timeout: 30_000 }).toContain('"hookId":"i18n-sync"')
  expect(pageErrors).toEqual([])
})
