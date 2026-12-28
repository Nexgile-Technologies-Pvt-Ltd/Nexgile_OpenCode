/**
 * CWK-1 (#1915) on a computer: the desktop app is signed in to Nexgile Cloud, and the folder of a workspace is a clone of a
 * repository that belongs to a project. One press lets the workspace's chats read its items.
 *
 * Against the fake cloud (support/fake-specs-cloud.ts; the project "Web app" has the repository acme/web) and the fake model:
 *
 * - Nothing is offered while the folder is not trusted, and nothing for a folder that belongs to no project.
 * - The offer over the message box names the project. Before the press the agent has none of it; after the press the first
 *   message "build WEB-1" reads the item. The answer is kept over a restart of the app.
 * - Switched off for the workspace, by the organisation, or signed out: the next message has it no more. A cloud that does not
 *   answer is one line over the message box, and the chat works on.
 * - The access is in no file of the app's folder or of the clone.
 *
 * Linux only, like work-items.e2e.ts.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { sendPrompt, startNewSession, transcriptMessage } from './support/chat'
import { fakeBrowser } from './support/fake-browser'
import { allMessagesText, lastMessageRole, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { ME_EMAIL, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './support/fake-specs-cloud'
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'

test.skip(process.platform !== 'linux', 'Linux only, like work-items.e2e.ts')

let served: ServedFakeSpecsCloud
let llm: FakeLlmServer

test.beforeEach(async () => {
  served = await startFakeSpecsCloud()
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (!/build WEB-1/.test(allMessagesText(body))) return undefined
      const read = offeredToolName(body, /^mcp__nexgile-specs__get_work_item$/)
      const search = offeredToolName(body, /^tool_search$/)
      const told = [...allMessagesText(body).matchAll(/<nexgile_specs state="([^"]+)"/g)].at(-1)?.[1]
      if (told !== 'connected') return { content: `No specs here (${told ?? 'nothing said'}).` }
      if (lastMessageRole(body) !== 'tool') return read ? { toolCalls: [{ name: read, arguments: { item: 'WEB-1' } }] } : { toolCalls: [{ name: search!, arguments: { query: 'get work item', limit: 10 } }] }
      if (!/What to do for WEB-1/.test(allMessagesText(body))) return { toolCalls: [{ name: 'mcp__nexgile-specs__get_work_item', arguments: { item: 'WEB-1' } }] }
      return { content: 'I read WEB-1.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await served.close()
})

/** A clone of github.com/acme/<name> with one commit. */
function clone(home: string, name: string): string {
  const folder = join(home, 'code', name)
  mkdirSync(folder, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test', ...args], { cwd: folder })
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', `git@github.com:Acme/${name}.git`)
  writeFileSync(join(folder, 'README.md'), `# ${name}\n`)
  git('add', 'README.md')
  git('commit', '-q', '-m', 'First commit')
  return folder
}

/** A workspace of this computer that works in `folder`. */
const workspaceIn = (window: Page, root: string, name: string, folder: string): Promise<void> =>
  window.evaluate(async ([root, name, folder]) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const made = await api.createWorkspace(root!, name!)
    await api.updateWorkspaceSetting(made.id, 'workingDirectory', folder)
  }, [root, name, folder])

async function openWorkspace(window: Page, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Select Workspace' }).first().click()
  await window.getByRole('menuitem', { name }).click()
  await expect(window.getByRole('button', { name: 'Select Workspace' }).first()).toContainText(name)
  await startNewSession(window)
}

const line = (window: Page) => window.locator('[data-cowork-specs]')
/** Coming back to the window asks again what the chat knows; an answer is used for half a minute. */
async function backInWindow(window: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await window.evaluate(() => { globalThis.dispatchEvent(new Event('focus')) })
    await check()
  }).toPass({ timeout: 90_000, intervals: [1_000, 3_000] })
}

/** The files under a folder in which one of the words stands. */
function filesWith(folder: string, words: readonly string[]): string[] {
  const found: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    const kind = statSync(path, { throwIfNoEntry: false })
    if (kind?.isDirectory()) found.push(...filesWith(path, words))
    else if (kind?.isFile() && words.some(word => readFileSync(path).includes(word))) found.push(path)
  }
  return found
}

test('a signed-in computer offers the specs of the folder, and one press is enough (CWK-1)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { cloud, address } = served
  const browser = fakeBrowser(profile.home)
  const env = { ...browser.env, NEXGILE_CLOUD_URL: address }
  const web = clone(profile.home, 'web')
  const other = clone(profile.home, 'not-ours')
  let { app, window, pageErrors } = await launch({ env })
  await completeOnboardingWithFakeLlm(window, llm)
  await workspaceIn(window, join(profile.home, 'ws-shop'), 'Shop work', web)
  await workspaceIn(window, join(profile.home, 'ws-other'), 'Other work', other)
  // The window reads the list of workspaces when it opens
  await window.reload()

  await openSettingsPage(window, 'Account')
  const section = window.getByTestId('cloud-section')
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${ME_EMAIL}`)
  await closeSettings(window)

  // A folder that is not trusted: nothing is offered, and its origin is not looked at
  await openWorkspace(window, 'Shop work')
  const banner = window.getByTestId('folder-trust-banner')
  await expect(banner).toBeVisible({ timeout: 30_000 })
  await expect(line(window)).toHaveCount(0)
  await banner.getByRole('button', { name: 'Trust folder' }).click()
  await expect(banner).toBeHidden()

  await expect(line(window)).toContainText('This folder has specs: Web app', { timeout: 30_000 })
  await expect(line(window)).toHaveAttribute('data-cowork-specs', 'offer')
  const violations = (await scanAccessibility(window, '[data-cowork-specs]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
  if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'offer.png') })
  // Offered only: the agent has none of it
  await sendPrompt(window, 'build WEB-1 before')
  await expect(transcriptMessage(window, 'No specs here (nothing said).')).toBeVisible({ timeout: 60_000 })
  expect(cloud.callsOf('get_work_item')).toHaveLength(0)

  // One press
  await line(window).getByRole('button', { name: 'Use them here' }).click()
  await expect(line(window)).toContainText('Knows the specs of Web app')
  if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'on.png') })
  await sendPrompt(window, 'build WEB-1')
  await expect(transcriptMessage(window, 'I read WEB-1.')).toBeVisible({ timeout: 60_000 })
  expect(cloud.callsOf('get_work_item')).toEqual([{ item: 'WEB-1' }])
  expect(filesWith(web, [...cloud.validTokens])).toEqual([])
  expect(filesWith(profile.configDir, [...cloud.validTokens]).filter(path => !path.endsWith('credentials.enc'))).toEqual([])

  // The other folder belongs to no project
  await openWorkspace(window, 'Other work')
  await window.getByTestId('folder-trust-banner').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('folder-trust-banner')).toBeHidden()
  await backInWindow(window, () => expect(line(window)).toHaveCount(0))

  // The answer is kept over a restart
  await app.close()
  expect(pageErrors).toEqual([]);
  ({ app, window, pageErrors } = await launch({ env }))
  await openWorkspace(window, 'Shop work')
  await expect(line(window)).toContainText('Knows the specs of Web app', { timeout: 30_000 })

  // Switched off here, and on again
  await line(window).getByRole('button').click()
  await window.getByRole('menuitem', { name: 'Switch off for this workspace' }).click()
  await expect(line(window)).toContainText('The specs are switched off for this workspace')
  await sendPrompt(window, 'build WEB-1 while it is off')
  await expect(transcriptMessage(window, 'No specs here (nothing said).')).toBeVisible({ timeout: 60_000 })
  await line(window).getByRole('button', { name: 'Switch on' }).click()
  await expect(line(window)).toHaveAttribute('data-cowork-specs', 'on')

  // The cloud does not answer: one line, and the chat works on
  cloud.answerAll = { status: 503, code: 'mcp_disabled' }
  await backInWindow(window, () => expect(line(window)).toContainText('The specs cannot be reached just now', { timeout: 1_000 }))
  await sendPrompt(window, 'build WEB-1 without them')
  await expect(transcriptMessage(window, 'No specs here (not connected).')).toBeVisible({ timeout: 60_000 })
  cloud.answerAll = null

  // The organisation switched it off: no line at all
  cloud.coworkOff = true
  await backInWindow(window, () => expect(line(window)).toHaveCount(0, { timeout: 1_000 }))
  cloud.coworkOff = false
  await backInWindow(window, () => expect(line(window)).toHaveAttribute('data-cowork-specs', 'on', { timeout: 1_000 }))

  // Signed out on this computer: gone at once
  await openSettingsPage(window, 'Account')
  await window.getByTestId('cloud-section').getByTestId('cloud-sign-out-account').click()
  await closeSettings(window)
  await expect(line(window)).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
