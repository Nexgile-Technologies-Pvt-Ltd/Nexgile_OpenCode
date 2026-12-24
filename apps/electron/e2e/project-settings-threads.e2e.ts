/**
 * THR-21 (issue #162): Project settings.
 *
 * The project's Settings tab has the reference's pages as sections (General, Instructions,
 * Folders, Memory, Environment, Tools, Thread approvals, Usage, Notifications), each with the
 * reference's labels. A change is saved to the project's `threadSettings`; Restart coordinator
 * and Check disk use answer in place.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to save screenshots of each step.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { useExistingFolder } from './support/new-project'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(section: Locator, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await section.screenshot({ path: join(dir, `${name}.png`) })
}

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath.replace(/^~(?=$|[\\/])/, home)
}

function projectConfig(root: string, name: string): { threadSettings?: Record<string, unknown> } {
  const dir = join(root, 'projects')
  const slug = readdirSync(dir).find(s => existsSync(join(dir, s, 'config.json')) && JSON.parse(readFileSync(join(dir, s, 'config.json'), 'utf-8')).name === name)
  return slug ? JSON.parse(readFileSync(join(dir, slug, 'config.json'), 'utf-8')) : {}
}

test('Project settings has the reference pages and saves thread settings (THR-21)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const root = workspaceRoot(profile.configDir, profile.home)

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, 'Shop'))
  await window.getByPlaceholder('Workstream name').fill('Shop')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Shop' })).toBeVisible()
  await window.getByTestId('project-chat-folder').click()

  // The Settings pop-up's menu: the reference's pages as its sections (Instructions are under Memory,
  // Folders under Environment), then Advanced.
  const nav = window.getByRole('navigation', { name: 'Settings pages' })
  // The folder's chip opens the page the folder is on
  await expect(nav.getByRole('button', { name: 'Environment', exact: true })).toHaveAttribute('aria-current', 'page')
  await nav.getByRole('button', { name: 'General', exact: true }).click()
  await expect(nav.getByRole('button')).toHaveText(['General', 'Memory', 'Environment', 'Tools', 'Thread approvals', 'Usage', 'Notifications', 'Advanced'])

  // General: the reference's controls, with its defaults.
  const general = window.getByTestId('project-thread-settings')
  await expect(general).toBeVisible()
  await expect(general.getByRole('group', { name: 'Models and effort' })).toBeVisible()
  await expect(general.getByRole('button', { name: 'Coordinator profile' })).toBeVisible()
  await expect(general.getByRole('button', { name: 'Thread effort' })).toBeVisible()
  await expect(general.getByRole('switch', { name: 'Verify threads before review' })).not.toBeChecked()
  await expect(general.getByRole('switch', { name: 'Second opinion before review' })).not.toBeChecked()
  await expect(general.getByRole('switch', { name: 'Offer insights when a thread had trouble' })).not.toBeChecked()
  await expect(general.getByRole('radio', { name: /^Open a pull request\s*A thread/ })).toBeChecked()
  await expect(general.getByRole('radio', { name: /^Propose first/ })).toBeChecked()
  await screenshot(general, 'thr21-general')

  // A change is saved to the project's thread settings.
  await general.getByRole('switch', { name: 'Verify threads before review' }).click()
  await expect.poll(() => projectConfig(root, 'Shop').threadSettings?.verify).toBe(true)
  await general.getByRole('radio', { name: /^Without asking/ }).click()
  await expect.poll(() => projectConfig(root, 'Shop').threadSettings?.startPolicy).toBe('start')
  await general.getByRole('radio', { name: /^Push the branch, no pull request/ }).click()
  await expect.poll(() => projectConfig(root, 'Shop').threadSettings?.landing).toBe('push_branch')

  // Restart coordinator answers in place.
  await general.getByRole('button', { name: 'Restart coordinator' }).click()
  await expect(window.getByTestId('project-settings-restart').getByRole('status')).toHaveText('Restarted. Threads are not affected.')

  // Environment → Folders: Check disk use with no worktrees yet.
  await nav.getByRole('button', { name: 'Environment' }).click()
  const diskUse = window.getByTestId('project-settings-disk-use')
  await diskUse.getByRole('button', { name: 'Check disk use' }).click()
  await expect(diskUse).toContainText('No thread of this workstream has a worktree on disk.')
  const issueThreads = window.getByTestId('project-settings-issue-threads')
  await expect(issueThreads.getByRole('switch', { name: 'New issues start threads' })).not.toBeChecked()
  await expect(issueThreads).toContainText('This workstream has no git folder yet.')
  await screenshot(window.getByTestId('project-settings-folders'), 'thr21-folders')

  // Thread approvals: auto mode on to start; switching it off is saved.
  await nav.getByRole('button', { name: 'Thread approvals' }).click()
  const approvals = window.getByTestId('project-settings-approvals')
  await approvals.scrollIntoViewIfNeeded()
  await expect(approvals.getByRole('switch', { name: 'Threads run in auto mode' })).toBeChecked()
  await expect(window.getByTestId('thread-approvals-never')).toContainText('Never covered')
  await approvals.getByRole('switch', { name: 'Threads run in auto mode' }).click()
  await expect.poll(() => (projectConfig(root, 'Shop').threadSettings?.approvals as { autoMode?: boolean } | undefined)?.autoMode).toBe(false)
  await screenshot(window.getByTestId('project-settings-approvals'), 'thr21-approvals')

  // Notifications: the reference's switches; Turn all off saves them off.
  await nav.getByRole('button', { name: 'Notifications' }).click()
  const notifications = window.getByTestId('project-settings-notifications')
  await notifications.scrollIntoViewIfNeeded()
  await expect(notifications.getByRole('switch', { name: 'A thread needs my input or hits an error' })).toBeChecked()
  await notifications.getByRole('button', { name: 'Turn all off' }).click()
  await expect(notifications.getByRole('switch', { name: 'A thread needs my input or hits an error' })).not.toBeChecked()
  await expect.poll(() => (projectConfig(root, 'Shop').threadSettings?.notifications as { needsYou?: boolean } | undefined)?.needsYou).toBe(false)
  await screenshot(window.getByTestId('project-settings-notifications'), 'thr21-notifications')

  expect(pageErrors).toEqual([])
})
