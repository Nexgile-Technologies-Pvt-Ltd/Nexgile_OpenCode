/**
 * THR-02 (issue #143): thread options on project creation and in the project list.
 *
 * - New project has "Threads open pull requests on GitHub", ticked to start with. While it is
 *   ticked, "Before you start" checks that `gh` is installed and signed in: signed out, it says
 *   what to do, and Check again passes after sign-in. It never blocks Create.
 * - Creating a project with one repository opens its chat.
 * - A half-filled form is kept as a Draft row, the switch with it.
 * - Each project's card says what its threads do: "1 working · 1 needs you", "No threads yet".
 *
 * `gh` is a stand-in on PATH that is signed in once a marker file exists, as after
 * `gh auth login`: a shell script, and on Windows a Bun script compiled into gh.exe (DSK-06).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { delimiter, join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath.replace(/^~(?=$|[\\/])/, home)
}

function projectConfigs(configDir: string, home: string): Array<{ id: string; slug: string; name: string; threadsOpenPullRequests?: boolean }> {
  const dir = join(workspaceRoot(configDir, home), 'projects')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(slug => existsSync(join(dir, slug, 'config.json')))
    .map(slug => JSON.parse(readFileSync(join(dir, slug, 'config.json'), 'utf-8')))
}

/** A `gh` on PATH: `gh auth status` fails until `signedIn` exists. */
function fakeGh(home: string): { bin: string; signedIn: string } {
  const bin = join(home, 'fake-bin')
  const signedIn = join(home, 'gh-signed-in')
  mkdirSync(bin, { recursive: true })
  if (process.platform === 'win32') {
    // The app runs `gh` with no shell, which on Windows finds gh.exe or gh.com, never a gh.cmd
    // wrapper: the stand-in is a Bun script compiled into gh.exe
    const source = join(home, 'gh-stand-in.ts')
    writeFileSync(source, [
      "import { existsSync } from 'node:fs'",
      'const [command, sub] = process.argv.slice(2)',
      "if (command === 'auth' && sub === 'status') {",
      `  if (existsSync(${JSON.stringify(signedIn)})) { console.log('Logged in to github.com account octo'); process.exit(0) }`,
      "  console.error('You are not logged into any GitHub hosts. To log in, run: gh auth login')",
      '  process.exit(1)',
      '}',
      'process.exit(2)',
      '',
    ].join('\n'))
    execFileSync('bun', ['build', '--compile', source, '--outfile', join(bin, 'gh.exe')], { stdio: 'pipe' })
    return { bin, signedIn }
  }
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  if [ -f "${signedIn}" ]; then echo "Logged in to github.com account octo"; exit 0; fi
  echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1
fi
exit 2
`)
  chmodSync(join(bin, 'gh'), 0o755)
  return { bin, signedIn }
}

/** PATH under the name this process's environment has it (`Path` on Windows), so it replaces it */
function withPath(value: string): Record<string, string> {
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH'
  return { [key]: value }
}

const currentPath = (): string[] => (process.env.PATH ?? '').split(delimiter).filter(Boolean)

const GH_NAMES = ['gh', 'gh.exe', 'gh.com']

/**
 * PATH without gh (run without a shell, `gh` is gh, or on Windows gh.exe or gh.com). A folder that holds gh is
 * replaced by one of links to everything else in it, so the other tools there stay: on the Ubuntu runners gh is in
 * /usr/bin with sh, git and the rest, and leaving that folder out stopped even the first-run setup. Windows gives gh
 * a folder of its own, so that folder is left out there.
 */
function pathWithoutGh(scratch: string): string {
  return currentPath().flatMap((dir, index) => {
    if (!GH_NAMES.some(name => existsSync(join(dir, name)))) return [dir]
    if (process.platform === 'win32') return []
    const copy = join(scratch, `path-without-gh-${index}`)
    mkdirSync(copy, { recursive: true })
    for (const name of readdirSync(dir)) if (!GH_NAMES.includes(name)) symlinkSync(join(dir, name), join(copy, name))
    return [copy]
  }).join(delimiter)
}

async function openNewProject(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await expect(window.getByRole('dialog').getByRole('heading', { name: 'New workstream' })).toBeVisible()
}

test('gh check says what to do and passes after sign-in; a project with one repo opens its chat; rows say what threads do (THR-02)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const gh = fakeGh(profile.home)
  const { app, window } = await launch({ env: withPath([gh.bin, ...currentPath()].join(delimiter)) })
  await completeOnboardingWithFakeLlm(window, llm)

  const repo = join(profile.home, 'code', 'shop')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', repo])

  await openNewProject(window)
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [repo])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue('shop')

  // Ticked to start with.
  const prs = dialog.getByRole('switch', { name: 'Threads open pull requests on GitHub' })
  await expect(prs).toBeChecked()

  // Before you start: the folder is a repository Git runs in, but it has no remote; then gh is signed out. Both say what to do.
  const beforeYouStart = dialog.getByTestId('before-you-start')
  await expect(beforeYouStart.getByText('The folder can be read · Git repository')).toBeVisible()
  await expect(beforeYouStart.getByText('Git runs in this repository')).toBeVisible()
  const ghLine = beforeYouStart.getByTestId('before-you-start-gh')
  await expect(ghLine.getByText('This repository has no remote', { exact: false })).toBeVisible()
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', join(profile.home, 'code', 'shop.git')])
  await beforeYouStart.getByRole('button', { name: 'Check again' }).click()
  await expect(ghLine.getByText('The GitHub CLI is not signed in. Run gh auth login in a terminal, then Check again.', { exact: false })).toBeVisible()
  // It never blocks Create.
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeEnabled()
  await screenshot(window, 'thr02-1-gh-signed-out')

  // Sign in, then Check again passes.
  writeFileSync(gh.signedIn, '')
  await beforeYouStart.getByRole('button', { name: 'Check again' }).click()
  await expect(ghLine.getByText('The GitHub CLI is installed and signed in')).toBeVisible()
  await screenshot(window, 'thr02-2-gh-signed-in')

  // Create opens the project on its chat.
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'shop' })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await expect(window.getByRole('button', { name: 'New session in shop' })).toHaveCount(0)
  await screenshot(window, 'thr02-3-opens-chat')
  const [project] = projectConfigs(profile.configDir, profile.home)
  expect(project).toMatchObject({ name: 'shop', threadsOpenPullRequests: true })

  // The Projects page: no threads yet, then what its threads do.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  const card = window.getByTestId('project-card').filter({ hasText: 'shop' })
  await expect(card.getByTestId('project-threads-line')).toHaveText('· No threads yet')
  const at = new Date().toISOString()
  const base = { task: '', createdAt: at, folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] }
  const threadsDir = join(workspaceRoot(profile.configDir, profile.home), 'projects', project!.slug, 'threads')
  mkdirSync(threadsDir, { recursive: true })
  writeFileSync(join(threadsDir, 'threads.json'), JSON.stringify({
    version: 1,
    threads: [
      { ...base, id: 'thr_1', title: 'Health endpoint', sessionId: 's1', running: true },
      { ...base, id: 'thr_2', title: 'Fix login', sessionId: 's2', needsYou: true },
      { ...base, id: 'thr_3', title: 'Old work', sessionId: 's3', resolvedAt: at },
    ],
  }))
  // Leave the page and come back: it reads the counts again. (Not through the project's own page:
  // opening it starts its threads, and finds the seeded "running" one cut off, THR-04.)
  await window.getByRole('button', { name: 'Creations', exact: true }).first().click()
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(card.getByTestId('project-threads-line')).toHaveText('· 1 working · 1 needs you')
  await screenshot(window, 'thr02-4-project-row')
})

test('unticked, no gh check runs; a half-filled form keeps a Draft row with the switch (THR-02)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  // No gh on PATH: while pull requests are ticked, the check says to install it
  const { app, window } = await launch({ env: withPath(pathWithoutGh(join(profile.home, '.e2e-path'))) })
  await completeOnboardingWithFakeLlm(window, llm)

  await openNewProject(window)
  const dialog = window.getByRole('dialog')
  // No folder picked yet: the gh check runs in the home folder
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  const beforeYouStart = dialog.getByTestId('before-you-start')
  await expect(beforeYouStart.getByText('The GitHub CLI (gh) is not installed.', { exact: false })).toBeVisible()
  await screenshot(window, 'thr02-5-gh-missing')

  // Unticked: a thread opens a pull request only when asked, so nothing to check.
  const prs = dialog.getByRole('switch', { name: 'Threads open pull requests on GitHub' })
  await prs.click()
  await expect(prs).not.toBeChecked()
  await expect(beforeYouStart).toHaveCount(0)

  // Half filled, then closed: a Draft row.
  await dialog.getByPlaceholder('Workstream name').fill('Half done')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  const draftCard = window.getByTestId('project-draft-card')
  await expect(draftCard.getByText('Half done')).toBeVisible()
  await screenshot(window, 'thr02-6-draft-row')

  // Resumed, the switch is still off; with its folder picked, Create keeps it.
  await draftCard.getByRole('button', { name: 'Resume draft Half done' }).click()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue('Half done')
  await expect(dialog.getByRole('switch', { name: 'Threads open pull requests on GitHub' })).not.toBeChecked()
  const folder = join(profile.home, 'half-done')
  mkdirSync(folder, { recursive: true })
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Folder', exact: true })).toHaveValue(folder)
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  expect(projectConfigs(profile.configDir, profile.home)).toEqual([expect.objectContaining({ name: 'Half done', threadsOpenPullRequests: false })])
  await expect(window.getByTestId('project-draft-card')).toHaveCount(0)
})
