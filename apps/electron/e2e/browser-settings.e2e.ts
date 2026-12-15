/**
 * BRW-01 (issue #127): Settings > Browser has every Coding Agent control, each persists and
 * changes behaviour, the agent has no browser tool while "Let the agent use a browser" is off, and
 * a project's .nexgile/browser.json applies only once approved (a change lapses the approval).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { newChat, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { trustFolder } from './support/trust'

const toggle = (window: Page, label: string) => window.getByRole('dialog').getByRole('switch', { name: new RegExp(`^${label}`) })

const CONTROLS = [
  'Let the agent use a browser',
  'Use the browser installed on this machine',
  'Check UI changes in the browser',
  'Show what the agent does in the browser',
  'Offer a visible browser window',
  'Use the inline Browser panel',
]

let llm: ScriptedLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

test('every Settings > Browser control is shown, persists across a restart and gates its dependants (BRW-01)', async ({ launch, profile }) => {
  const first = await launch()
  await enterWithoutConnection(first.window)
  await openSettingsPage(first.window, 'Browser')
  const dialog = first.window.getByRole('dialog')

  for (const label of CONTROLS) await expect(toggle(first.window, label)).toBeChecked()
  for (const text of ['Chromium', 'Test accounts', 'Saved sign-ins', 'Sites', "This folder's .nexgile/browser.json", 'Import cookies']) {
    await expect(dialog.getByText(text, { exact: true }).first()).toBeVisible()
  }
  await dialog.getByRole('button', { name: 'Which browser will be used?' }).click()
  await expect(dialog.getByRole('status').filter({ hasText: /The agent uses/ })).toBeVisible()

  await toggle(first.window, 'Show what the agent does in the browser').click()
  await toggle(first.window, 'Use the inline Browser panel').click()
  await toggle(first.window, 'Use the browser installed on this machine').click()
  // Without the machine's browser, the Chrome choice cannot be picked
  await expect(dialog.getByRole('radio', { name: 'Your Chrome' })).toBeDisabled()
  // Without a window, the inline-panel switch has nothing to choose
  await toggle(first.window, 'Offer a visible browser window').click()
  await expect(toggle(first.window, 'Use the inline Browser panel')).toBeDisabled()

  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf8')).browserSettings).toEqual({
    useSystemChrome: false, checkUiChanges: true, showActions: false, window: false, inlinePanel: false,
  })
  await first.app.close()

  const second = await launch()
  await openSettingsPage(second.window, 'Browser')
  await expect(toggle(second.window, 'Show what the agent does in the browser')).not.toBeChecked()
  await expect(toggle(second.window, 'Offer a visible browser window')).not.toBeChecked()
  await expect(toggle(second.window, 'Use the browser installed on this machine')).not.toBeChecked()
  await expect(toggle(second.window, 'Check UI changes in the browser')).toBeChecked()
  expect(second.pageErrors).toEqual([])
})

test('with "Let the agent use a browser" off the agent has no browser tool (BRW-01)', async ({ launch }) => {
  llm = await startScriptedLlmServer({ model: 'fake-model', script: [], finalReply: 'Done.' })
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  // The agent's turn is the last request that offers tools: the next-message suggestion after it offers none
  const offered = (from = 0) => (llm!.chatRequests.slice(from).filter(r => r?.stream && r?.tools?.length).at(-1)?.tools ?? []).map((t: any) => t?.function?.name as string)

  await sendMessage(window, 'first question')
  // As below: 'Done.' can be the chat's title before the agent's own turn has asked (Windows, Tests run 48993482461)
  await expect.poll(() => offered().length, { timeout: 60_000 }).toBeGreaterThan(0)
  await expect(window.getByText('Done.').first()).toBeVisible({ timeout: 60_000 })
  expect(offered().some((name: string) => /browser_tool$/.test(name))).toBe(true)

  await openSettingsPage(window, 'Browser')
  await toggle(window, 'Let the agent use a browser').click()
  await expect(toggle(window, 'Let the agent use a browser')).not.toBeChecked()
  await closeSettings(window)

  await newChat(window)
  const before = llm.chatRequests.length
  await sendMessage(window, 'second question')
  // Wait for the agent's own turn (a request that offers tools): a streamed request made beside it can come
  // first, and 'Done.' can already be on screen as the first chat's title (Ubuntu, Tests run 48861475829: none seen)
  await expect.poll(() => offered(before).length, { timeout: 60_000 }).toBeGreaterThan(0)
  await expect(window.getByText('Done.').first()).toBeVisible({ timeout: 60_000 })
  expect(offered(before).some((name: string) => /browser_tool$/.test(name))).toBe(false)
  expect(pageErrors).toEqual([])
})

test('a project .nexgile/browser.json applies only once approved, and a change lapses the approval (BRW-01)', async ({ launch, profile }) => {
  const project = join(profile.home, 'projects', 'shop')
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  const file = join(project, '.nexgile', 'browser.json')
  const content = {
    sites: ['docs.shop.example'],
    block: ['tracker.shop.example'],
    environments: {
      staging: {
        kind: 'staging',
        url: 'https://staging.shop.example',
        seed: 'npm run seed',
        accounts: { admin: { email: 'admin@shop.example', password: 'secret:staging/admin' } },
      },
    },
  }
  writeFileSync(file, JSON.stringify(content, null, 2))

  const first = await launch()
  await enterWithoutConnection(first.window)
  await first.app.close()
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const wsConfigPath = join(appConfig.workspaces[0]!.rootPath, 'config.json')
  const wsConfig = JSON.parse(readFileSync(wsConfigPath, 'utf-8')) as { defaults?: Record<string, unknown> }
  wsConfig.defaults = { ...wsConfig.defaults, workingDirectory: project }
  writeFileSync(wsConfigPath, JSON.stringify(wsConfig, null, 2))

  const { window, pageErrors } = await launch()
  const status = () => window.getByRole('dialog').getByRole('status', { name: "This folder's .nexgile/browser.json" })
  const dialog = window.getByRole('dialog')

  // A cloned repo's file in a folder that is not trusted: only its blocks apply
  await openSettingsPage(window, 'Browser')
  await expect(status()).toHaveText(/This folder is not trusted/)
  await expect(dialog.getByText(/has test accounts \(staging\.admin\)/)).toBeVisible()
  await closeSettings(window)

  await trustFolder(window, project)
  await openSettingsPage(window, 'Browser')
  await expect(status()).toHaveText(/Not approved yet/)
  await expect(dialog.getByText('Sites: docs.shop.example')).toBeVisible()
  await dialog.getByRole('button', { name: 'Review and approve' }).click()
  await expect(dialog.getByText('Commands it runs: staging.seed: npm run seed')).toBeVisible()
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(status()).toHaveText(/Approved/)

  // Its test account shows with the name the agent types, and its secret goes to the keychain
  const account = dialog.getByLabel('staging.admin')
  await expect(account.getByText(/STAGING_ADMIN_PASSWORD/)).toBeVisible()
  await account.getByRole('button', { name: 'Set…' }).click()
  await dialog.getByLabel('Value for staging/admin').fill('s3cret-value')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(account.getByText('Saved', { exact: true })).toBeVisible()
  expect(readFileSync(file, 'utf8')).not.toContain('s3cret-value')
  const approvals = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf8')).browserProjectApprovals
  expect(approvals).toHaveLength(1)
  expect(approvals[0].digest).toMatch(/^[0-9a-f]{64}$/)
  await closeSettings(window)

  // Edited after approval: shown as changed, its accounts wait for a new approval
  writeFileSync(file, JSON.stringify({ ...content, sites: ['docs.shop.example', 'more.shop.example'] }, null, 2))
  await openSettingsPage(window, 'Browser')
  await expect(status()).toHaveText(/Changed since you approved it/)
  await expect(dialog.getByText(/changed since you approved it, so its test accounts \(staging\.admin\) are not used/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Review and approve' }).click()
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(status()).toHaveText(/Approved/)
  await dialog.getByRole('button', { name: 'Withdraw approval' }).click()
  await expect(status()).toHaveText(/Not approved yet/)
  expect(pageErrors).toEqual([])
})
