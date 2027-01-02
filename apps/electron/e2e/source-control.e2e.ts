/**
 * Source Control view (gap analysis E2-4): KR-12 (Source Control view: changed files, stage,
 * commit, branches, sync) and KR-21 (AI commit message in Conventional Commits format).
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

const MODEL = 'fake-model'
const REPLY = 'Hello from the fake model.'
const COMMIT_MESSAGE = 'docs(readme): describe usage'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

let llm: FakeLlmServer

test.beforeEach(async () => {
  // The commit message request is the one whose prompt asks for Conventional Commits
  llm = await startFakeLlmServer({
    reply: REPLY,
    model: MODEL,
    respond: body => (lastUserText(body).includes('Conventional Commits') ? { content: COMMIT_MESSAGE } : undefined),
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** A repository with one pushed commit, then an edited and a new file. */
function createRepository(home: string): { repo: string; remote: string } {
  mkdirSync(home, { recursive: true })
  const remote = join(home, 'remote.git')
  git(home, 'init', '-q', '--bare', '-b', 'main', remote)
  const repo = join(home, 'project')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  // The app runs git with the test's home folder: the identity lives in the repository
  git(repo, 'config', 'user.name', 'E2E Test')
  git(repo, 'config', 'user.email', 'e2e@example.com')
  writeFileSync(join(repo, 'README.md'), '# Project\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'chore: initial commit')
  git(repo, 'remote', 'add', 'origin', remote)
  git(repo, 'push', '-q', '-u', 'origin', 'main')

  writeFileSync(join(repo, 'README.md'), '# Project\n\nUsage: run it.\n')
  writeFileSync(join(repo, 'notes.txt'), 'scratch\n')
  return { repo, remote }
}

async function setUpCustomEndpoint(window: Page): Promise<void> {
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill('sk-e2e-test-key')
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

test('KR-12 / KR-21: lists changes, stages, writes an AI commit message, commits, branches and syncs', async ({ launch, profile }) => {
  const { repo, remote } = createRepository(profile.home)
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window)

  // Work in the repository: the folder picker returns it
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, repo)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByText('project', { exact: true }).first()).toBeVisible()

  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Say hello please')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // KR-12: the Source Control view lists the changed files
  await window.getByRole('button', { name: 'Source Control', exact: true }).click()
  const pane = window.getByRole('region', { name: 'Source Control' })
  await expect(pane).toBeVisible()
  const changes = pane.getByRole('list', { name: 'Changes', exact: true })
  const staged = pane.getByRole('list', { name: 'Staged Changes', exact: true })
  await expect(changes.getByRole('listitem', { name: 'README.md' })).toBeVisible()
  await expect(changes.getByRole('listitem', { name: 'notes.txt' })).toBeVisible()
  await expect(pane.getByRole('button', { name: 'Branch: main' })).toBeVisible()

  // A row opens the file's diff
  await changes.getByRole('listitem', { name: 'README.md' }).getByRole('button', { name: 'README.md', exact: true }).click()
  await expect(window.getByText('Usage: run it.').first()).toBeVisible()
  await expect(window.getByRole('dialog', { name: /README\.md$/ })).toBeVisible()
  // Its header shows the path as it is written: the first "/" stays in front, the name's last letter at the end
  const header = window.locator('[data-diffs-header] [data-title]').first()
  await expect(header).toHaveText(/README\.md$/)
  const order = await header.evaluate((title) => {
    const text = [...title.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!
    const left = (at: number) => {
      const range = document.createRange()
      range.setStart(text, at)
      range.setEnd(text, at + 1)
      return range.getBoundingClientRect().left
    }
    return { first: left(0), second: left(1), last: left(text.textContent!.length - 1) }
  })
  expect(order.first).toBeLessThan(order.second)
  expect(order.second).toBeLessThan(order.last)
  await window.keyboard.press('Escape')
  await expect(window.getByText('Usage: run it.')).toHaveCount(0)

  // "Open" shows a text file in the code editor beside the chat (Markdown keeps its in-app preview)
  await pane.getByRole('button', { name: 'Open notes.txt' }).click()
  await expect(window.getByTestId('workbench').getByRole('tab', { name: /notes\.txt/ })).toBeVisible()
  await window.keyboard.press('ControlOrMeta+E')
  await expect(window.getByTestId('workbench')).toBeHidden()

  // Stage, unstage
  await pane.getByRole('button', { name: 'Stage notes.txt' }).click()
  await expect(staged.getByRole('listitem', { name: 'notes.txt' })).toBeVisible()
  await pane.getByRole('button', { name: 'Unstage notes.txt' }).click()
  await expect(changes.getByRole('listitem', { name: 'notes.txt' })).toBeVisible()
  await expect(staged).toHaveCount(0)
  await pane.getByRole('button', { name: 'Stage README.md' }).click()
  await expect(staged.getByRole('listitem', { name: 'README.md' })).toBeVisible()
  expect(git(repo, 'diff', '--cached', '--name-only')).toBe('README.md')

  // Discard the untracked file (after confirming)
  await pane.getByRole('button', { name: 'Discard changes to notes.txt' }).click()
  await window.getByRole('button', { name: 'Discard', exact: true }).click()
  // (While the dialog closes the pane is hidden from the accessibility tree: wait for the file first)
  await expect.poll(() => existsSync(join(repo, 'notes.txt'))).toBe(false)
  await expect(window.getByRole('dialog')).toHaveCount(0)
  await expect(changes).toHaveCount(0)

  // KR-21: the session's model writes a Conventional Commits message from the staged diff
  await pane.getByRole('button', { name: 'Generate commit message' }).click()
  const message = pane.getByRole('textbox', { name: 'Commit message' })
  await expect(message).toHaveValue(COMMIT_MESSAGE)
  const messageRequest = llm.requests.find(r => lastUserText(r.body).includes('Conventional Commits'))
  expect(lastUserText(messageRequest?.body)).toContain('+Usage: run it.')

  // Commit
  await pane.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect(message).toHaveValue('')
  await expect(pane.getByText('No changes')).toBeVisible()
  expect(git(repo, 'log', '-1', '--format=%s')).toBe(COMMIT_MESSAGE)

  // Sync pushes the commit to the remote
  await pane.getByRole('button', { name: 'Sync changes (0 to pull, 1 to push)' }).click()
  await expect.poll(() => git(remote, 'log', '-1', '--format=%s', 'main')).toBe(COMMIT_MESSAGE)

  // Create a branch and publish it
  await pane.getByRole('button', { name: 'Branch: main' }).click()
  await window.getByPlaceholder('Switch to or create a branch…').fill('feature/e2e')
  await window.getByRole('option', { name: 'Create branch "feature/e2e"' }).click()
  await expect(pane.getByRole('button', { name: 'Branch: feature/e2e' })).toBeVisible()
  expect(git(repo, 'branch', '--show-current')).toBe('feature/e2e')
  await pane.getByRole('button', { name: 'Publish' }).click()
  await expect.poll(() => git(remote, 'branch', '--list', 'feature/e2e')).toContain('feature/e2e')
  await expect(pane.getByRole('button', { name: 'Sync changes (0 to pull, 0 to push)' })).toBeVisible()

  // Switch back to main
  await pane.getByRole('button', { name: 'Branch: feature/e2e' }).click()
  await window.getByRole('option', { name: 'main', exact: true }).click()
  await expect(pane.getByRole('button', { name: 'Branch: main' })).toBeVisible()
  expect(git(repo, 'branch', '--show-current')).toBe('main')

  // Enter on a part of a branch's name switches to that branch, and makes no second one
  await pane.getByRole('button', { name: 'Branch: main' }).click()
  await window.getByPlaceholder('Switch to or create a branch…').fill('feature')
  await expect(window.getByRole('option', { name: 'Create branch "feature"' })).toBeVisible()
  await window.keyboard.press('Enter')
  await expect(pane.getByRole('button', { name: 'Branch: feature/e2e' })).toBeVisible()
  expect(git(repo, 'branch', '--list', 'feature')).toBe('')

  // Both sides changed the same line: the pane says so, and the merge is finished in it
  const theirs = join(profile.home, 'theirs')
  git(profile.home, 'clone', '-q', '-b', 'feature/e2e', remote, theirs)
  git(theirs, 'config', 'user.name', 'E2E Colleague')
  git(theirs, 'config', 'user.email', 'colleague@example.com')
  writeFileSync(join(theirs, 'README.md'), '# Theirs\n')
  git(theirs, 'commit', '-q', '-am', 'docs: theirs')
  git(theirs, 'push', '-q')
  writeFileSync(join(repo, 'README.md'), '# Mine\n')
  git(repo, 'commit', '-q', '-am', 'docs: mine')
  await pane.getByRole('button', { name: 'Refresh' }).click()
  await pane.getByRole('button', { name: 'Sync changes (0 to pull, 1 to push)' }).click()
  await expect(window.getByText('The remote changed the same lines as you in 1 file.')).toBeVisible()
  await expect(pane.getByRole('status')).toContainText('A merge is not finished.')

  // The merge is given up: the files are as before it, the own commit and a file that was not committed stay
  writeFileSync(join(repo, 'later.txt'), 'not committed\n')
  await pane.getByRole('button', { name: 'Give up the merge' }).click()
  const giveUp = window.getByRole('dialog', { name: 'Give up the merge?' })
  await expect(giveUp).toContainText('Your commits stay')
  await giveUp.getByRole('button', { name: 'Give up the merge' }).click()
  await expect(window.getByText('The merge was given up')).toBeVisible()
  await expect(pane.getByRole('status')).toHaveCount(0)
  // Git for Windows writes a file it brings back with Windows line ends
  expect(readFileSync(join(repo, 'README.md'), 'utf8').replaceAll('\r\n', '\n')).toBe('# Mine\n')
  expect(readFileSync(join(repo, 'later.txt'), 'utf8')).toBe('not committed\n')
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('docs: mine')
  expect(existsSync(join(repo, '.git', 'MERGE_HEAD'))).toBe(false)
  rmSync(join(repo, 'later.txt'))

  // It can be merged again, and finished this time
  await pane.getByRole('button', { name: 'Sync changes (1 to pull, 1 to push)' }).click()
  await expect(pane.getByRole('status')).toContainText('A merge is not finished.')
  const commitButton = pane.getByRole('button', { name: 'Commit', exact: true })
  await expect(commitButton).toBeDisabled()
  writeFileSync(join(repo, 'README.md'), '# Mine\n')
  await pane.getByRole('button', { name: 'Stage README.md' }).click()
  await expect(pane.getByRole('status')).toContainText('The merge is ready.')
  await commitButton.click()
  await expect(pane.getByRole('status')).toHaveCount(0)
  await pane.getByRole('button', { name: 'Sync changes (0 to pull, 2 to push)' }).click()
  await expect.poll(() => git(remote, 'show', 'feature/e2e:README.md')).toBe('# Mine')

  // The keyboard shortcut and the title bar button both toggle the pane
  await window.keyboard.press('ControlOrMeta+Shift+G')
  await expect(pane).toBeHidden()
  await window.getByRole('button', { name: 'Source Control', exact: true }).click()
  await expect(pane).toBeVisible()

  expect(pageErrors).toEqual([])
})

test('KR-12: initializes a repository in a plain folder and makes its first commit', async ({ launch, profile }) => {
  const folder = join(profile.home, 'plain')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'index.js'), 'console.log(1)\n')
  // #1121: a file deep in a Java project, whose folder is far longer than the panel is wide
  const deep = 'municipal-services/calculator/src/main/java/org/example/tax/calculator/service'
  mkdirSync(join(folder, deep), { recursive: true })
  writeFileSync(join(folder, deep, 'PayService.java'), 'class PayService {}\n')
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window)
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, folder)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByText('Choose Folder...').click()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Say hello please')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  await window.keyboard.press('ControlOrMeta+Shift+G')
  const pane = window.getByRole('region', { name: 'Source Control' })
  await expect(pane.getByText('This folder is not a git repository.')).toBeVisible()
  await pane.getByRole('button', { name: 'Initialize repository' }).click()
  await expect(pane.getByRole('list', { name: 'Changes', exact: true }).getByRole('listitem', { name: 'index.js' })).toBeVisible()
  expect(existsSync(join(folder, '.git'))).toBe(true)
  // Without a name for the commits, on each system: git guesses one from the computer's on some
  git(folder, 'config', 'user.useConfigOnly', 'true')
  // A changed file's name is there in full, its folder is what gets shorter
  const name = pane.getByText('PayService.java', { exact: true })
  await expect(name).toBeVisible()
  expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)

  // Stage everything from the ··· menu, commit from the keyboard
  await pane.getByRole('button', { name: 'More actions' }).click()
  await window.getByRole('menuitem', { name: 'Stage all changes', exact: true }).click()
  await expect(pane.getByRole('list', { name: 'Staged Changes', exact: true }).getByRole('listitem', { name: 'index.js' })).toBeVisible()
  await pane.getByRole('textbox', { name: 'Commit message' }).fill('feat: first commit')
  await pane.getByRole('textbox', { name: 'Commit message' }).press('ControlOrMeta+Enter')
  // Refused in words; the notice goes with the commit that works
  const refused = window.getByText('Git does not know who you are yet')
  await expect(refused).toBeVisible()
  git(folder, 'config', 'user.name', 'E2E Test')
  git(folder, 'config', 'user.email', 'e2e@example.com')
  await pane.getByRole('textbox', { name: 'Commit message' }).press('ControlOrMeta+Enter')
  await expect(pane.getByText('No changes')).toBeVisible()
  expect(git(folder, 'log', '-1', '--format=%s')).toBe('feat: first commit')
  await expect(refused).toHaveCount(0, { timeout: 5_000 })

  // A hook of the repository takes its time: the message that is written meanwhile, for the next commit, stays
  const hook = join(folder, '.git', 'hooks', 'pre-commit')
  mkdirSync(dirname(hook), { recursive: true })
  writeFileSync(hook, '#!/bin/sh\nsleep 3\n')
  chmodSync(hook, 0o755)
  writeFileSync(join(folder, 'index.js'), 'console.log(2)\n')
  // Nobody trusts this folder yet, and now it has a program that git would start: git rests until the person says yes, here
  await expect(pane.getByText('Git is not used in "plain" until you trust that folder. It brings Git settings of its own that can start a program: hooks/pre-commit.')).toBeVisible()
  expect(git(folder, 'log', '--format=%s')).toBe('feat: first commit')
  await pane.getByRole('button', { name: 'Trust folder' }).click()
  const message = pane.getByRole('textbox', { name: 'Commit message' })
  await expect(pane.getByRole('list', { name: 'Changes', exact: true }).getByRole('listitem', { name: 'index.js' })).toBeVisible()
  await pane.getByRole('button', { name: 'More actions' }).click()
  await window.getByRole('menuitem', { name: 'Stage all changes', exact: true }).click()
  await expect(pane.getByRole('list', { name: 'Staged Changes', exact: true }).getByRole('listitem', { name: 'index.js' })).toBeVisible()
  await message.fill('feat: count to two')
  await message.press('ControlOrMeta+Enter')
  await message.fill('docs: say why it counts')
  await expect.poll(() => git(folder, 'log', '-1', '--format=%s'), { timeout: 20_000 }).toBe('feat: count to two')
  await expect(pane.getByText('No changes')).toBeVisible()
  await expect(message).toHaveValue('docs: say why it counts')
  // No remote yet: nothing to sync or publish
  await expect(pane.getByRole('button', { name: 'Publish' })).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
