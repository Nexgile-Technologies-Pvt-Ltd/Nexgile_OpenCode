/**
 * Workspace trust (KR-130) and folder confinement (CW-41), issue #15: in an
 * untrusted folder commands ask first even in Execute mode, until the user trusts
 * it from the banner; the agent asks before reading private files or writing
 * outside the connected folders; Settings lists the trusted folders.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

let llm: ToolCallLlmServer

async function setMode(window: Page, mode: 'Plan' | 'Manual' | 'Auto' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  // The menu's option starts with the level's name (COW-05), as the chip's name ends with it
  await window.getByRole('option', { name: new RegExp(`^${mode}(?![a-z])`) }).click()
  await expect(window.getByRole('button', { name: `Permissions: ${mode}`, exact: true })).toBeVisible()
}

/** Types `@` and the skill's name into the open chat, looks whether the menu lists the skill, and empties the box again */
async function offersSkill(window: Page, name: string): Promise<boolean> {
  const input = window.locator('[contenteditable="true"]').first()
  await input.click()
  await input.pressSequentially(`@${name}`)
  await expect(window.getByText('Mention files, skills, sources')).toBeVisible()
  // Files of that name may be listed too: a skill's row says "Skill" next to its name
  await window.waitForTimeout(500)
  const listed = await window.locator('div').filter({ has: window.getByText(name, { exact: true }) }).filter({ has: window.getByText('Skill', { exact: true }) }).count() > 0
  await window.keyboard.press('Escape')
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Delete')
  return listed
}

test.afterEach(async () => {
  await llm?.close()
})

// A home outside the temp folders, as a real one is: the app counts /tmp (since 069ae7642, DSK-12)
// and %LOCALAPPDATA%\Temp as connected temp folders, so with the runner's temp home every file in
// it is "inside" and no folder confinement prompt shows (#562)
test.use({ profileOutsideTemp: true })

test('untrusted folders ask before commands until trusted, and the agent stays in the connected folders (KR-130, CW-41)', async ({ launch, profile }) => {
  // The project and a private folder live in the (test) home folder; temp is elsewhere.
  const project = join(profile.home, 'projects', 'demo')
  const privateDir = join(profile.home, 'private')
  const elsewhere = join(profile.home, 'elsewhere')
  const appTmp = join(profile.home, '..', 'app-tmp')
  for (const dir of [project, privateDir, elsewhere, appTmp]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(privateDir, 'notes.txt'), 'secret notes')
  writeFileSync(join(project, 'AGENTS.md'), '# Demo project rules')
  mkdirSync(join(project, '.nexgile', 'skills', 'star-care'), { recursive: true })
  writeFileSync(join(project, '.nexgile', 'skills', 'star-care', 'SKILL.md'), '---\nname: star-care\ndescription: How to clean a lens\n---\nUse a cloth.\n')

  llm = await startToolCallLlmServer({
    rules: [
      { match: 'make the marker', tool: 'bash', arguments: { command: 'touch made-by-agent.txt' } },
      { match: 'read my private notes', tool: 'read', arguments: { path: join(privateDir, 'notes.txt') } },
      { match: 'save a copy elsewhere', tool: 'write', arguments: { path: join(elsewhere, 'copy.txt'), content: 'copy' } },
      { match: 'write a project note', tool: 'write', arguments: { path: join(project, 'note.txt'), content: 'note' } },
    ],
  })

  // First launch sets up the model; then make the project the workspace's default folder.
  // The app's temp folder is a connected folder, so keep it out of the home folder: TMPDIR on
  // macOS/Linux, TEMP/TMP on Windows (where the test's own temp folder holds the test home).
  const tmpEnv = { TMPDIR: appTmp, TEMP: appTmp, TMP: appTmp }
  const first = await launch({ env: tmpEnv })
  await setUpCustomEndpoint(first.window, llm.baseUrl)
  await first.app.close()
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const wsConfigPath = join(appConfig.workspaces[0]!.rootPath, 'config.json')
  const wsConfig = JSON.parse(readFileSync(wsConfigPath, 'utf-8')) as { defaults?: Record<string, unknown> }
  wsConfig.defaults = { ...wsConfig.defaults, workingDirectory: project }
  writeFileSync(wsConfigPath, JSON.stringify(wsConfig, null, 2))

  const { window, pageErrors } = await launch({ env: tmpEnv })
  await newChat(window)
  await setMode(window, 'Bypass permissions')

  // The folder is not trusted: a banner says so, and even Execute asks before a command.
  await expect(window.getByTestId('folder-trust-banner')).toBeVisible({ timeout: 30_000 })
  await expect(window.getByTestId('folder-trust-banner')).toContainText('"demo" isn\'t trusted yet')
  await sendMessage(window, 'please make the marker')
  await expect(visible(window.getByText(/Untrusted folder \(trust it to run commands without asking\)/))).toBeVisible({ timeout: 60_000 })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })
  expect(existsSync(join(project, 'made-by-agent.txt'))).toBe(false)
  await expect.poll(() => offersSkill(window, 'star-care'), { timeout: 15_000 }).toBe(false)

  // Trust it from the banner: the same command now runs without a prompt.
  await window.getByTestId('folder-trust-banner').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('folder-trust-banner')).toBeHidden()
  // The same open chat offers the folder's skill at once, without being opened again
  await expect.poll(() => offersSkill(window, 'star-care'), { timeout: 15_000 }).toBe(true)
  await sendMessage(window, 'please make the marker again')
  await expect.poll(() => existsSync(join(project, 'made-by-agent.txt')), { timeout: 60_000 }).toBe(true)
  const trusted = JSON.parse(readFileSync(join(profile.configDir, 'trusted-folders.json'), 'utf-8')) as { folders: Array<{ path: string }> }
  // Kept by its real path (on macOS the runner's /var/tmp is /private/var/tmp)
  expect(trusted.folders.map(f => f.path)).toEqual([realpathSync.native(project)])

  // Inside the project, writes run as before in Execute.
  await sendMessage(window, 'please write a project note')
  await expect.poll(() => existsSync(join(project, 'note.txt')), { timeout: 60_000 }).toBe(true)

  // Reading private files outside the connected folders asks, even in Execute (CW-41).
  await sendMessage(window, 'please read my private notes')
  await expect(visible(window.getByText(/Reads outside the connected folders/))).toBeVisible({ timeout: 60_000 })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).nth(1)).toBeVisible({ timeout: 60_000 })
  expect(llm.toolResults.some(result => result.includes('secret notes'))).toBe(false)

  // Writing outside asks too; allowing it once lets that write through.
  await sendMessage(window, 'please save a copy elsewhere')
  await expect(visible(window.getByText(/Writes outside the connected folders/))).toBeVisible({ timeout: 60_000 })
  expect(existsSync(join(elsewhere, 'copy.txt'))).toBe(false)
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect.poll(() => existsSync(join(elsewhere, 'copy.txt')), { timeout: 60_000 }).toBe(true)

  // Settings lists the trusted folder, and it can be removed (and added back).
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  const list = window.getByTestId('trusted-folders')
  await expect(list.getByText(realpathSync.native(project))).toBeVisible()
  await list.getByRole('button', { name: `Stop trusting ${realpathSync.native(project)}` }).click()
  await expect(list.getByText('No trusted folders yet', { exact: false })).toBeVisible()
  expect((JSON.parse(readFileSync(join(profile.configDir, 'trusted-folders.json'), 'utf-8')) as { folders: unknown[] }).folders).toEqual([])
  await window.evaluate(async (path) => {
    await (globalThis as unknown as { electronAPI: { addTrustedFolder(p: string): Promise<unknown> } }).electronAPI.addTrustedFolder(path)
  }, privateDir)
  await closeSettings(window)
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  await expect(window.getByTestId('trusted-folders').getByText(privateDir)).toBeVisible()
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
