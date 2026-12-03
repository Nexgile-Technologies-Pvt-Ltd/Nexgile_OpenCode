/**
 * Multi-root sessions (issue #27, E2-10, KR-20): a session works in more than one folder.
 *
 * "Add Folder to Session…" adds a second folder; the agent reads and writes there without the
 * "outside the connected folders" prompt it gets before (its real Pi file tools, checked by the
 * real permission pipeline), the prompt names the folder, the Explorer shows both folders as
 * top-level nodes, Search groups results under each, Quick Open lists files from both, Source
 * Control picks either repository, and the folders are saved with the session.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { findSessionDirs } from './support/session-dirs'
import { visible } from './support/custom-endpoint'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
/** A path inside a CSS attribute value (a backslash there escapes the next character: Windows paths need theirs doubled). */
const cssPath = (path: string) => path.replace(/\\/g, '\\\\')
const REPLY = 'Noted.'
const READ_PROMPT = 'Read the api config'
const WRITE_PROMPT = 'Write the api note'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A committed repository with the given files, then one edited file. */
function createRepository(dir: string, files: Record<string, string>, edit: [string, string]): void {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'E2E Test')
  git(dir, 'config', 'user.email', 'e2e@example.com')
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), content)
  }
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'Initial')
  writeFileSync(join(dir, edit[0]), edit[1])
}

const pickFolder = (app: import('@playwright/test').ElectronApplication, dir: string) =>
  app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
  }, dir)

/** Screenshots for review, when E2E_SCREENSHOT_DIR names a folder. */
async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const toolResults = (window: Page) => window.getByRole('paragraph').filter({ hasText: /^Tool result:/ })

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

// A home outside the temp folders, as a real one is: the app counts /tmp (since 069ae7642, DSK-12)
// and %LOCALAPPDATA%\Temp as connected temp folders, so with the runner's temp home every file in
// it is "inside" and no folder confinement prompt shows (#562)
test.use({ profileOutsideTemp: true })

test('KR-20: a session works in two folders: agent tools, Explorer, Search, Quick Open and Source Control', async ({ launch, profile }) => {
  const app = join(profile.home, 'projects', 'app')
  const api = join(profile.home, 'services', 'api')
  createRepository(app, { 'src/main.ts': 'export const needle = 1\n', 'README.md': '# App\n' }, ['README.md', '# App\n\nEdited.\n'])
  createRepository(api, { 'config.txt': 'port=8080 needle\n', 'server/handler.go': 'package server\n' }, ['config.txt', 'port=9090 needle\n'])
  const apiConfig = join(api, 'config.txt')
  const apiNote = join(api, 'note.txt')

  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({
      [READ_PROMPT]: [{ name: 'read', arguments: { path: apiConfig } }],
      [WRITE_PROMPT]: [{ name: 'write', arguments: { path: apiNote, content: 'written by the agent\n' } }],
    }),
  })

  // The app's temp folder is a connected folder: keep it apart from the (test) home folder (TMPDIR on
  // macOS and Linux, TEMP / TMP on Windows)
  const appTmp = join(profile.home, '..', 'app-tmp')
  mkdirSync(appTmp, { recursive: true })
  const { app: electronApp, window, pageErrors } = await launch({ env: { TMPDIR: appTmp, TEMP: appTmp, TMP: appTmp } })
  await setUpFakeModel(window, llm)

  // A chat working in the app folder
  await pickFolder(electronApp, app)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByText('app', { exact: true }).first()).toBeVisible()

  // Execute mode: the only prompt left is the folder confinement one
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()

  // Before the folder is added, reading in it asks (it is outside the connected folders)
  await sendPrompt(window, READ_PROMPT)
  await expect(visible(window.getByText(/Reads outside the connected folders/))).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(toolResults(window).first()).toBeVisible({ timeout: 90_000 })
  await expect(toolResults(window).first()).not.toContainText('port=9090')

  // "Add Folder to Session…" in the composer's folder menu adds the api folder
  await pickFolder(electronApp, api)
  await window.getByRole('button', { name: 'app', exact: true }).click()
  await window.getByTestId('add-folder-to-session').click()
  const dialog = window.getByTestId('session-folders-dialog')
  await expect(dialog).toBeVisible()
  const folders = dialog.getByTestId('session-folder')
  await expect(folders).toHaveCount(2)
  await expect(folders.nth(0)).toHaveAttribute('data-path', app)
  await expect(folders.nth(0)).toContainText('Working directory')
  await expect(folders.nth(1)).toHaveAttribute('data-path', api)
  await expect(dialog.getByRole('button', { name: 'Remove api from the session' })).toBeVisible()
  const dialogViolations = (await scanAccessibility(window, '[data-testid="session-folders-dialog"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(dialogViolations, formatViolations(dialogViolations)).toEqual([])
  await screenshot(window, 'multi-root-session-folders')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
  const folderButton = window.getByRole('button', { name: 'app +1', exact: true })
  await expect(folderButton).toBeVisible()

  // Saved with the session (home-relative, like the working directory)
  await expect.poll(() => {
    const [sessionDir] = findSessionDirs(profile.configDir)
    if (!sessionDir) return null
    const dirs: string[] | null = JSON.parse(readFileSync(join(sessionDir, 'session.jsonl'), 'utf8').split('\n')[0]!).additionalDirectories ?? null
    // (Windows keeps its own separators after ~/)
    return dirs?.map(dir => dir.replace(/\\/g, '/')) ?? null
  }).toEqual(['~/services/api'])

  // The agent now reads in the api folder without asking, and its prompt names the folder
  await sendPrompt(window, READ_PROMPT)
  await expect(toolResults(window)).toHaveCount(2, { timeout: 90_000 })
  await expect(toolResults(window).nth(1)).toContainText('port=9090 needle')
  const turn = [...llm.requests].reverse().find(r => Array.isArray(r.body?.tools) && lastUserText(r.body).includes(READ_PROMPT))
  expect(JSON.stringify(turn?.body?.messages)).toContain('<additional_working_directories>')
  // (in JSON text, as the path is written there: Windows backslashes doubled)
  expect(JSON.stringify(turn?.body?.messages)).toContain(JSON.stringify(api).slice(1, -1))

  // ... and writes there
  await sendPrompt(window, WRITE_PROMPT)
  await expect(toolResults(window)).toHaveCount(3, { timeout: 90_000 })
  await expect.poll(() => existsSync(apiNote) && readFileSync(apiNote, 'utf8')).toBe('written by the agent\n')

  // Explorer: each folder is a top-level node
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.press(`${MOD}+Shift+E`)
  const explorer = window.getByTestId('explorer-view')
  await expect(explorer).toBeVisible()
  const tree = window.getByRole('tree', { name: 'Files in Session Folders' })
  await expect(tree).toBeVisible()
  const roots = tree.locator('[role="treeitem"][data-root]')
  await expect(roots).toHaveCount(2)
  await expect(roots.nth(0)).toHaveAccessibleName('app (session folder)')
  await expect(roots.nth(1)).toHaveAccessibleName('api (session folder)')
  await expect(roots.nth(1)).toHaveAttribute('aria-expanded', 'true')
  await expect(tree.locator(`[role="treeitem"][data-path="${cssPath(apiConfig)}"]`)).toHaveAttribute('data-git-status', 'modified')
  await expect(tree.locator(`[role="treeitem"][data-path="${cssPath(join(app, 'README.md'))}"]`)).toHaveAttribute('data-git-status', 'modified')
  const treeViolations = (await scanAccessibility(window, '[data-testid="workbench"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(treeViolations, formatViolations(treeViolations)).toEqual([])
  await screenshot(window, 'multi-root-explorer')
  // A file in the second folder opens in the editor
  await tree.locator(`[role="treeitem"][data-path="${cssPath(apiConfig)}"]`).click()
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /config\.txt/ })).toHaveAttribute('aria-selected', 'true')
  await expect(workbench.getByTestId('workbench-code-editor').locator('.view-lines')).toContainText('port=9090')

  // Search: results from both folders, grouped under each
  await window.keyboard.press(`${MOD}+Shift+F`)
  const search = window.getByTestId('search-view')
  await expect(search).toBeVisible()
  await search.getByTestId('search-query').fill('needle')
  await expect(search.getByTestId('search-status')).toHaveText('2 results in 2 files')
  await expect(search.getByTestId('search-folder')).toHaveCount(2)
  await expect(search.getByTestId('search-folder').nth(0)).toContainText('app')
  await expect(search.getByTestId('search-folder').nth(1)).toContainText('api')
  const searchViolations = (await scanAccessibility(window, '[data-testid="search-view"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(searchViolations, formatViolations(searchViolations)).toEqual([])

  // Quick Open: files from both folders, under each folder's name
  await window.keyboard.press(`${MOD}+P`)
  const files = window.getByRole('listbox', { name: 'Files' })
  await expect(files.getByRole('option', { name: 'main.ts app/src', exact: true })).toBeVisible()
  await expect(files.getByRole('option', { name: 'config.txt api', exact: true })).toBeVisible()
  await window.keyboard.type('handler')
  await expect(files.getByRole('option').first()).toHaveAccessibleName('handler.go api/server')
  await window.keyboard.press('Enter')
  await expect(workbench.getByRole('tab', { name: /handler\.go/ })).toHaveAttribute('aria-selected', 'true')
  await window.keyboard.press('ControlOrMeta+E')
  await expect(workbench).toBeHidden()

  // Source Control: pick which folder's repository to show
  await window.getByRole('button', { name: 'Source Control', exact: true }).click()
  const pane = window.getByRole('region', { name: 'Source Control' })
  await expect(pane).toBeVisible()
  const changes = pane.getByRole('list', { name: 'Changes', exact: true })
  await expect(changes.getByRole('listitem', { name: 'README.md' })).toBeVisible()
  await pane.getByRole('button', { name: 'Repository folder: app' }).click()
  await window.getByRole('menuitem', { name: 'api' }).click()
  await expect(pane.getByRole('button', { name: 'Repository folder: api' })).toBeVisible()
  await expect(changes.getByRole('listitem', { name: 'config.txt' })).toBeVisible()
  await expect(changes.getByRole('listitem', { name: 'note.txt' })).toBeVisible()
  await expect(changes.getByRole('listitem', { name: 'README.md' })).toHaveCount(0)

  // Removing the folder: the agent is confined to the app folder again
  await folderButton.click()
  await window.getByTestId('manage-session-folders').click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Remove api from the session' }).click()
  await expect(folders).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(folderButton).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'app', exact: true })).toBeVisible()
  await sendPrompt(window, READ_PROMPT)
  await expect(visible(window.getByText(/Reads outside the connected folders/))).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()

  expect(pageErrors).toEqual([])
})
