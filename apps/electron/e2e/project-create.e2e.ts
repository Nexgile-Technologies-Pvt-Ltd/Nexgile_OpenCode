/**
 * PRJ-01 (issue #203): New project the Cowork way. The chooser offers Start from
 * scratch, Use an existing folder and Import from project; each ends on one form
 * (name, folder, instructions, files) with Create. "Before you start" reports a
 * folder that cannot be read, with Check again, and a closed form is kept as a
 * Draft that can be resumed or deleted.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { findSessionDirs } from './support/session-dirs'
import { newProjectChat, openProjectPanel } from './support/project-page'
import { useExistingFolder } from './support/new-project'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

/** The next native open dialog (folder or files) answers with these paths. */
const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

/** Screenshots for review, when E2E_SCREENSHOT_DIR names a folder. */
async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function projectConfigs(configDir: string): Array<{ id: string; slug: string; name: string; workingDirectory?: string; details?: string; contextUrls?: Array<{ url: string }> }> {
  const dir = join(workspaceRoot(configDir), 'projects')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(slug => existsSync(join(dir, slug, 'config.json')))
    .map(slug => JSON.parse(readFileSync(join(dir, slug, 'config.json'), 'utf-8')))
}

async function openNewProject(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await expect(window.getByRole('dialog').getByRole('heading', { name: 'New workstream' })).toBeVisible()
}

test('Use an existing folder: unreadable folder reported with Check again, form kept as a draft, sessions start in the folder', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const folder = join(profile.home, 'code', 'shop-app')
  const notes = join(profile.home, 'notes.md')
  writeFileSync(notes, '# Notes\nShip on Friday.')

  await openNewProject(window)
  const dialog = window.getByRole('dialog')
  // The chooser has two starts: a project starts in a folder or from another project, never from scratch.
  await expect(dialog.getByRole('button', { name: /^Use an existing folder/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Import from workstream/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Start from scratch/ })).toHaveCount(0)
  await expect(dialog.getByRole('list', { name: 'New workstream' }).getByRole('button')).toHaveCount(2)
  await screenshot(window, 'prj01-1-chooser')

  // The folder picked does not exist yet: Before you start says so and Create waits.
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByRole('heading', { name: 'Use an existing folder' })).toBeVisible()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue('shop-app')
  const beforeYouStart = dialog.getByTestId('before-you-start')
  await expect(beforeYouStart.getByText('Nothing exists at this path', { exact: false })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()

  await dialog.getByPlaceholder('Workstream name').fill('Shop')
  await dialog.getByRole('textbox', { name: 'Instructions' }).fill('Use bun for every script.')
  await answerOpenDialog(app, [notes])
  await dialog.getByRole('button', { name: 'Add files…' }).click()
  await expect(dialog.getByRole('list', { name: 'Files' }).getByText('notes.md')).toBeVisible()
  await screenshot(window, 'prj01-2-folder-problem')

  // Closing after typing keeps a draft on the Projects page.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  const draftCard = window.getByTestId('project-draft-card')
  await expect(draftCard.getByText('Shop')).toBeVisible()
  await expect(draftCard.getByText(/^Draft ·/)).toBeVisible()
  expect(projectConfigs(profile.configDir)).toHaveLength(0)
  await screenshot(window, 'prj01-3-draft-card')

  // Resume brings the form back as it was.
  await draftCard.getByRole('button', { name: 'Resume draft Shop' }).click()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue('Shop')
  await expect(dialog.getByRole('textbox', { name: 'Instructions' })).toHaveValue('Use bun for every script.')
  await expect(dialog.getByRole('list', { name: 'Files' }).getByText('notes.md')).toBeVisible()
  await expect(beforeYouStart.getByText('Nothing exists at this path', { exact: false })).toBeVisible()

  // Fix the folder, Check again, then Create.
  mkdirSync(folder, { recursive: true })
  await beforeYouStart.getByRole('button', { name: 'Check again' }).click()
  await expect(beforeYouStart.getByText('The folder can be read')).toBeVisible()
  await screenshot(window, 'prj01-4-check-passed')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Shop' })).toBeVisible()

  const [project] = projectConfigs(profile.configDir)
  expect(project).toMatchObject({ name: 'Shop', details: 'Use bun for every script.' })
  // config.json keeps the folder portable (~ for the home folder; Windows keeps its own separators after it).
  expect(String(project!.workingDirectory).replace(/\\/g, '/')).toBe('~/code/shop-app')
  const assets = join(workspaceRoot(profile.configDir), 'projects', project!.slug, 'assets')
  expect(readFileSync(join(assets, 'notes.md'), 'utf-8')).toBe('# Notes\nShip on Friday.')

  // A session started in the project starts in that folder.
  const before = new Set(findSessionDirs(profile.configDir))
  // A new session in the project: New chat in its Threads panel
  await newProjectChat(window)
  await expect.poll(() => findSessionDirs(profile.configDir).filter(d => !before.has(d)).length, { timeout: 20_000 }).toBe(1)
  const sessionDir = findSessionDirs(profile.configDir).find(d => !before.has(d))!
  const header = JSON.parse(readFileSync(join(sessionDir, 'session.jsonl'), 'utf-8').split('\n')[0]!)
  expect(header.projectId).toBe(project!.id)
  // Stored portable, like the project's folder: ~ is the home folder.
  const stored = String(header.workingDirectory)
  expect(stored.startsWith('~/') ? join(profile.home, stored.slice(2)) : stored).toBe(folder)

  // The draft is gone once the project is made.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(window.getByTestId('project-draft-card')).toHaveCount(0)

  // A draft can also be deleted.
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByPlaceholder('Workstream name').fill('Half done')
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('project-draft-card').getByText('Half done')).toBeVisible()
  await window.getByTestId('project-draft-card').click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Delete draft' }).click()
  await expect(window.getByTestId('project-draft-card')).toHaveCount(0)
  expect(projectConfigs(profile.configDir).map(p => p.name)).toEqual(['Shop'])

  expect(pageErrors).toEqual([])
})

test('Import from project copies instructions, files and links and leaves the source unchanged', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const brief = join(profile.home, 'brief.md')
  writeFileSync(brief, 'The brief.')

  // A source project with instructions, a file and a link.
  await openNewProject(window)
  const dialog = window.getByRole('dialog')
  await useExistingFolder(app, window, join(profile.home, 'website'))
  await dialog.getByPlaceholder('Workstream name').fill('Website')
  await dialog.getByRole('textbox', { name: 'Instructions' }).fill('Write in British English.')
  await answerOpenDialog(app, [brief])
  await dialog.getByRole('button', { name: 'Add files…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Website' })).toBeVisible()
  await openProjectPanel(window, 'library')
  await window.getByLabel('Link URL').fill('https://example.com/style-guide')
  await window.getByRole('button', { name: 'Add link' }).click()
  await expect(window.getByRole('list', { name: 'Links' }).getByText('https://example.com/style-guide')).toBeVisible()
  // A folder added to its Library (PRJ-05) travels with the import too.
  const brand = join(profile.home, 'brand')
  mkdirSync(join(brand, 'logos'), { recursive: true })
  writeFileSync(join(brand, 'guide.md'), '# Brand guide')
  writeFileSync(join(brand, 'logos', 'logo.svg'), '<svg/>')
  await answerOpenDialog(app, [brand])
  await window.getByRole('button', { name: 'Add folder...' }).click()
  await expect(window.getByText('Added "brand" (2 files)')).toBeVisible()
  const sourceBefore = projectConfigs(profile.configDir).find(p => p.name === 'Website')!
  const sourceRoot = join(workspaceRoot(profile.configDir), 'projects', sourceBefore.slug)
  writeFileSync(join(sourceRoot, 'MEMORY.md'), '## note\n\nSource memory.\n')

  // Import: the workspace's other projects, with a search field.
  await openNewProject(window)
  await dialog.getByRole('button', { name: /^Import from workstream/ }).click()
  await dialog.getByRole('textbox', { name: 'Search workstreams' }).fill('zzz')
  await expect(dialog.getByText('No workstreams match your search')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Search workstreams' }).fill('web')
  await dialog.getByRole('list', { name: 'Import from workstream' }).getByRole('button', { name: /Website/ }).click()

  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue('Website (copy)')
  await expect(dialog.getByRole('textbox', { name: 'Instructions' })).toHaveValue('Write in British English.')
  await expect(dialog.getByTestId('import-summary').getByText('files: 3 · links: 1', { exact: false })).toBeVisible()
  await screenshot(window, 'prj01-5-import-form')
  await dialog.getByPlaceholder('Workstream name').fill('Website v2')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Website v2' })).toBeVisible()

  // The copy has the instructions, file and link, and no memory.
  await openProjectPanel(window, 'library')
  await expect(window.getByText('brief.md')).toBeVisible()
  await expect(window.getByText('brand', { exact: true }).first()).toBeVisible()
  await expect(window.getByRole('list', { name: 'Links' }).getByText('https://example.com/style-guide')).toBeVisible()
  const copy = projectConfigs(profile.configDir).find(p => p.name === 'Website v2')!
  expect(copy.details).toBe('Write in British English.')
  expect(existsSync(join(workspaceRoot(profile.configDir), 'projects', copy.slug, 'MEMORY.md'))).toBe(false)
  expect(readFileSync(join(workspaceRoot(profile.configDir), 'projects', copy.slug, 'assets', 'brand', 'logos', 'logo.svg'), 'utf-8')).toBe('<svg/>')

  // The source is unchanged.
  const sourceAfter = projectConfigs(profile.configDir).find(p => p.name === 'Website')!
  expect(sourceAfter).toEqual(sourceBefore)
  expect(readdirSync(join(sourceRoot, 'assets')).sort()).toEqual(['brand', 'brief.md'])
  expect(readFileSync(join(sourceRoot, 'MEMORY.md'), 'utf-8')).toBe('## note\n\nSource memory.\n')

  expect(pageErrors).toEqual([])
})
