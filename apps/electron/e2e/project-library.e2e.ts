/**
 * PRJ-05 (issue #207): a project's context files become a Library, under Context → Files.
 *
 * - Add folder… copies the folder's files and reports the ones its limits left out.
 * - A file a session saves as its output (project_library_save) appears in Files with the
 *   session's name.
 * - When the original of an added file changes, the row says "The original changed since
 *   it was copied." and Replace copies it again.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, systemPromptText, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

const REPLY = 'Done.'
const PROJECT = 'Launch'
const TOOL = 'mcp__session__project_library_save'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({
      'Save the report to the project': [{ name: TOOL, arguments: { path: 'out/report.csv' } }],
    }),
  })
})

test.afterEach(async () => {
  await llm.close()
})

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

function write(path: string, content: string | Buffer): string {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
  return path
}

/** The next native open dialog returns `paths`. */
async function nextDialogPicks(app: ElectronApplication, paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: picked })) as typeof dialog.showOpenDialog
  }, paths)
}

const row = (window: Page, name: string) =>
  window.getByRole('list', { name: 'Files' }).getByRole('listitem').filter({ hasText: name })

test('Context → Files: add a folder with limits, a session output with its name, original changed and Replace (PRJ-05)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const outside = join(profile.home, 'material')
  const work = join(profile.home, 'launch-work')
  write(join(work, 'out', 'report.csv'), 'week,signups\n1,120\n')

  // A project working in `work`.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  await window.getByRole('button', { name: 'Settings', exact: true }).filter({ hasText: 'Settings' }).click()
  await window.getByPlaceholder('/absolute/path/to/folder').fill(work)
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(window.getByText('Project saved')).toBeVisible()

  const config = readJson(join(profile.configDir, 'config.json'))
  const root = String(config.workspaces[0].rootPath).replace(/^~(?=$|[\\/])/, profile.home)
  const projectDir = join(root, 'projects', readdirSync(join(root, 'projects'))[0]!)
  const assets = join(projectDir, 'assets')

  // Context tab: Files and Links.
  await window.getByRole('button', { name: 'Context', exact: true }).click()
  await expect(window.getByText('Nothing here yet. Add files or a folder', { exact: false })).toBeVisible()
  await expect(window.getByText('No links yet', { exact: false })).toBeVisible()

  // Add folder…: its files are copied; hidden files and node_modules are never offered,
  // a file over 30 MB is left out and reported.
  const folder = join(outside, 'brand')
  write(join(folder, 'guide.md'), '# Brand guide')
  write(join(folder, 'logos', 'logo.svg'), '<svg/>')
  write(join(folder, '.DS_Store'), 'x')
  write(join(folder, 'node_modules', 'x', 'index.js'), 'x')
  write(join(folder, 'master.mov'), Buffer.alloc(31 * 1024 * 1024))
  await nextDialogPicks(app, [folder])
  await window.getByRole('button', { name: 'Add folder...' }).click()
  await expect(window.getByText('Copied 2 files of brand; the folder limits left 1 out.', { exact: false })).toBeVisible()
  await expect(row(window, 'brand')).toContainText('2 files')
  await expect(row(window, 'brand')).toContainText('1 file was left out by the folder limits.')
  expect(readFileSync(join(assets, 'brand', 'logos', 'logo.svg'), 'utf-8')).toBe('<svg/>')
  expect(existsSync(join(assets, 'brand', 'master.mov'))).toBe(false)
  expect(existsSync(join(assets, 'brand', 'node_modules'))).toBe(false)
  expect(existsSync(join(assets, 'brand', '.DS_Store'))).toBe(false)

  // Add files…: the original is remembered.
  const spec = write(join(outside, 'spec.md'), 'Launch on Monday.')
  await nextDialogPicks(app, [spec])
  await window.getByRole('button', { name: 'Add files...' }).click()
  await expect(row(window, 'spec.md')).toBeVisible()
  await expect(row(window, 'spec.md')).not.toContainText('The original changed')

  // The original changes: the row says so, and Replace copies it again.
  writeFileSync(spec, 'Launch on Tuesday.')
  const later = new Date(Date.now() + 60_000)
  utimesSync(spec, later, later)
  await window.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(row(window, 'spec.md')).toContainText('The original changed since it was copied.')
  await window.screenshot({ path: test.info().outputPath('library-original-changed.png') })
  await row(window, 'spec.md').getByRole('button', { name: 'Replace' }).click()
  await expect(window.getByText('Replaced "spec.md"')).toBeVisible()
  await expect(row(window, 'spec.md')).not.toContainText('The original changed')
  expect(readFileSync(join(assets, 'spec.md'), 'utf-8')).toBe('Launch on Tuesday.')

  // A session in the project saves its output: it appears with the session's name.
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).filter({ hasText: `New session in ${PROJECT}` }).click()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Execute —/ }).click()
  await sendPrompt(window, 'Save the report to the project Library please')
  await expect.poll(() => llm.requests.some(r => toolResultTexts(r.body).some(t => t.includes('Saved "report.csv"'))), { timeout: 90_000 }).toBe(true)
  const agentRequest = llm.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.some((t: any) => (t?.function?.name ?? t?.name) === TOOL))
  expect(agentRequest, 'the agent was offered project_library_save').toBeDefined()
  // The project's files are listed to the session, the folder's too.
  expect(systemPromptText(agentRequest!.body)).toContain('brand/guide.md')
  expect(systemPromptText(agentRequest!.body)).toContain('project_library_save')
  expect(readFileSync(join(assets, 'report.csv'), 'utf-8')).toContain('1,120')
  const library = readJson(join(projectDir, 'library.json'))
  const produced = library.items.find((item: any) => item.name === 'report.csv')
  expect(produced).toMatchObject({ origin: 'produced', source: join(work, 'out', 'report.csv') })
  const sessionName: string = produced.sessionName

  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: new RegExp(`^${PROJECT} [A-Z][a-z]{2} \\d`) }).click()
  await window.getByRole('button', { name: 'Context', exact: true }).click()
  await expect(row(window, 'report.csv')).toContainText(`from session '${sessionName}'`)
  await window.screenshot({ path: test.info().outputPath('library-files.png') })

  // The session's name opens the session.
  await row(window, 'report.csv').getByRole('button', { name: `from session '${sessionName}'` }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // Remove takes the copy out, not the original.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: new RegExp(`^${PROJECT} [A-Z][a-z]{2} \\d`) }).click()
  await window.getByRole('button', { name: 'Context', exact: true }).click()
  await row(window, 'spec.md').getByRole('button', { name: 'Remove spec.md' }).click()
  await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(row(window, 'spec.md')).toHaveCount(0)
  expect(existsSync(spec)).toBe(true)
  expect(existsSync(join(assets, 'spec.md'))).toBe(false)

  expect(pageErrors).toEqual([])
})
