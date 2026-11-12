/**
 * Explorer view with git status (issue #19, E2-2, KR-10): the code editor's side panel shows the
 * chat's folder as a tree with each file's git status, follows changes on disk and in git as they
 * happen, and opens files in the editor.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const REPLY = 'Noted.'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

/** A committed repository, then one edited file, one new file and one ignored build folder. */
function createRepository(home: string): string {
  const repo = join(home, 'widgets')
  mkdirSync(join(repo, 'src', 'parts'), { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 'E2E Test')
  git(repo, 'config', 'user.email', 'e2e@example.com')
  writeFileSync(join(repo, '.gitignore'), 'dist/\n')
  writeFileSync(join(repo, 'README.md'), '# Widgets\n')
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const answer = 41\n')
  writeFileSync(join(repo, 'src', 'parts', 'spring.ts'), 'export const springRate = 7\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'Add widgets')
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const answer = 42\n')
  writeFileSync(join(repo, 'notes.txt'), 'scratch\n')
  mkdirSync(join(repo, 'dist'))
  writeFileSync(join(repo, 'dist', 'bundle.js'), 'built\n')
  return repo
}

/** A row of the explorer tree by its file name (the accessible name adds the git status). */
const row = (window: Page, name: string) =>
  window.getByRole('tree').getByRole('treeitem', { name: new RegExp(`^${name.replace(/\./g, '\\.')}(,|$)`) })

test('KR-10: the explorer shows the folder with git status, follows changes live and opens files', async ({ launch, profile }) => {
  const repo = createRepository(profile.home)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)

  // A chat working in the repository (the folder picker returns it)
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, repo)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByText('widgets', { exact: true }).first()).toBeVisible()
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })

  // Cmd/Ctrl+Shift+E opens the editor on the Explorer, with the keyboard in the tree
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.press(`${MOD}+Shift+E`)
  const explorer = window.getByTestId('explorer-view')
  await expect(explorer).toBeVisible()
  await expect(window.getByRole('button', { name: 'Explorer', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const tree = window.getByRole('tree', { name: 'Files in widgets' })
  await expect(tree).toBeVisible()

  // Folders first, then files; .git is not listed
  const names = () => tree.getByRole('treeitem').evaluateAll(rows => rows.map(r => r.getAttribute('data-path')!.split(/[\\/]/).pop()))
  await expect.poll(names).toEqual(['dist', 'src', '.gitignore', 'notes.txt', 'README.md'])
  // Git status on each file, a mark on the folder holding a change, ignored entries dimmed
  await expect(row(window, 'notes.txt')).toHaveAttribute('data-git-status', 'untracked')
  await expect(row(window, 'notes.txt')).toHaveAccessibleName('notes.txt, Untracked')
  await expect(row(window, 'README.md')).not.toHaveAttribute('data-git-status', /.*/)
  await expect(row(window, 'src')).toHaveAttribute('data-git-status', 'modified')
  await expect(row(window, 'dist')).toHaveAttribute('data-ignored', '')
  await expect(explorer.getByTestId('explorer-branch')).toContainText('main')
  await expect(explorer.getByTestId('explorer-branch')).toContainText('2 changes')

  // Keyboard: the first row has focus; Down, Right opens src, Down moves into it
  await expect(row(window, 'dist')).toBeFocused()
  await window.keyboard.press('ArrowDown')
  await expect(row(window, 'src')).toBeFocused()
  await window.keyboard.press('ArrowRight')
  await expect(row(window, 'src')).toHaveAttribute('aria-expanded', 'true')
  await expect(row(window, 'index.ts')).toHaveAttribute('data-git-status', 'modified')
  await expect(row(window, 'index.ts')).toHaveAttribute('aria-level', '2')
  await expect(row(window, 'parts')).not.toHaveAttribute('data-git-status', /.*/)

  // The tree, its marks and the activity strip meet the accessibility budget (WCAG 2.2 AA)
  const violations = (await scanAccessibility(window, '[data-testid="workbench"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])

  // Live: a file the agent (or anything) creates appears with its status without a refresh
  writeFileSync(join(repo, 'src', 'gear.ts'), 'export const teeth = 12\n')
  await expect(row(window, 'gear.ts')).toHaveAttribute('data-git-status', 'untracked', { timeout: 10_000 })
  // Staging it in a terminal turns it into an added file; committing clears the marks
  git(repo, 'add', 'src/gear.ts')
  await expect(row(window, 'gear.ts')).toHaveAttribute('data-git-status', 'added', { timeout: 10_000 })
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'More widgets')
  await expect(row(window, 'gear.ts')).not.toHaveAttribute('data-git-status', /.*/, { timeout: 10_000 })
  await expect(row(window, 'src')).not.toHaveAttribute('data-git-status', /.*/)
  await expect(row(window, 'index.ts')).not.toHaveAttribute('data-git-status', /.*/)
  // A change in a closed folder still marks it
  writeFileSync(join(repo, 'src', 'parts', 'spring.ts'), 'export const springRate = 8\n')
  await expect(row(window, 'parts')).toHaveAttribute('data-git-status', 'modified', { timeout: 10_000 })
  // A deleted file leaves the tree
  git(repo, 'rm', '-q', 'notes.txt')
  await expect(row(window, 'notes.txt')).toHaveCount(0, { timeout: 10_000 })

  // Files open in the editor: by click, and by Enter
  await row(window, 'index.ts').click()
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /index\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await expect(workbench.getByTestId('workbench-code-editor').locator('.view-lines')).toContainText('answer = 42')
  await row(window, 'README.md').focus()
  await window.keyboard.press('Enter')
  await expect(workbench.getByRole('tab', { name: /README\.md/ })).toHaveAttribute('aria-selected', 'true')

  // Left closes the open folder; Collapse Folders closes all of them
  await row(window, 'src').focus()
  await window.keyboard.press('ArrowLeft')
  await expect(row(window, 'src')).toHaveAttribute('aria-expanded', 'false')
  await expect(row(window, 'index.ts')).toHaveCount(0)
  await row(window, 'dist').click()
  await expect(row(window, 'bundle.js')).toBeVisible()
  await explorer.getByRole('button', { name: 'Collapse Folders' }).click()
  await expect(row(window, 'bundle.js')).toHaveCount(0)

  // The activity strip hides and shows the panel
  const explorerButton = window.getByRole('button', { name: 'Explorer', exact: true })
  await explorerButton.click()
  await expect(explorer).toHaveCount(0)
  await expect(explorerButton).toHaveAttribute('aria-pressed', 'false')
  await explorerButton.click()
  await expect(row(window, 'README.md')).toBeVisible()

  expect(pageErrors).toEqual([])
})
