/**
 * BRW-12 (issue #138): test accounts, saved sign-ins and Settings > Browser.
 *
 * The project's approved `.nexgile/browser.json` has a staging environment whose admin password is
 * `env:STAGING_ADMIN_PASSWORD` (from the project's `.env`). The agent types the NAME; the page gets
 * the value, and nothing the model or the stored chat holds contains it. The sign-in bar offers to
 * keep the sign-in; saved, Settings > Browser lists it, and the agent's next chat opens the same
 * browser session already signed in. Forget removes it from the keychain.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { SITE_ACCOUNT, startSiteServer, type SiteServer } from './support/site-server'
import { trustFolder } from './support/trust'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

/** Every file under `dir` whose text contains `needle`. */
function filesContaining(dir: string, needle: string): string[] {
  const found: string[] = []
  const walk = (path: string) => {
    let entries: string[]
    try {
      entries = readdirSync(path)
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(path, entry)
      const stat = statSync(full, { throwIfNoEntry: false })
      if (!stat) continue
      if (stat.isDirectory()) walk(full)
      else if (stat.size < 20_000_000 && readFileSync(full).includes(needle)) found.push(full)
    }
  }
  walk(dir)
  return found
}

function signInBar(window: Page) {
  return window.locator('[data-browser-sign-in]')
}

/** Show the chat's "admin" browser session in the Browser panel. */
async function showAdminSession(window: Page): Promise<void> {
  const picker = window.getByLabel('Browser session')
  if (!(await picker.isVisible())) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(picker.locator('option', { hasText: 'admin' })).toHaveCount(1, { timeout: 30_000 })
  const label = (await picker.locator('option', { hasText: 'admin' }).textContent())!
  await picker.selectOption({ label })
}

test('the agent signs in by name, the sign-in is kept, and the next chat starts signed in (BRW-12)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const login = `${site.allowedOrigin}/login`
  const account = `${site.allowedOrigin}/account`
  const project = join(profile.home, 'projects', 'shop')
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  writeFileSync(join(project, '.nexgile', 'browser.json'), JSON.stringify({
    environments: {
      staging: {
        kind: 'staging',
        url: site.allowedOrigin,
        accounts: { admin: { email: SITE_ACCOUNT.email, password: 'env:STAGING_ADMIN_PASSWORD' } },
      },
    },
  }, null, 2))
  writeFileSync(join(project, '.env'), `STAGING_ADMIN_PASSWORD=${SITE_ACCOUNT.password}\n`)

  const session = 'admin'
  const tool = (command: string | string[]) => ({ toolPattern: /browser_tool$/, arguments: { command, session } })
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      tool(['navigate', login]), // 1
      tool('click-at 120 115'),
      tool(['type', 'STAGING_ADMIN_EMAIL']),
      tool('click-at 120 175'),
      tool(['type', 'STAGING_ADMIN_PASSWORD']), // 5
      tool('click-at 120 235'),
      tool(['wait', 'text', 'Signed in as', '10000']), // 7
      tool(['evaluate', 'document.title + " " + document.cookie']),
      { reply: 'Signed in.' }, // 9
      // The next chat: the same browser session opens with the kept sign-in
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      tool(['navigate', account]), // 11
      tool(['evaluate', 'document.getElementById("who").textContent + " " + document.getElementById("pref").textContent']), // 12
    ],
    finalReply: 'Still signed in.',
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  const { window, pageErrors } = await launch()
  const dialog = window.getByRole('dialog')
  await trustFolder(window, project)

  // Settings > Browser: approve the file; its test account shows the name the agent types
  await openSettingsPage(window, 'Browser')
  await dialog.getByRole('button', { name: 'Review and approve' }).click()
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
  const accountRow = dialog.getByLabel('staging.admin')
  await expect(accountRow.getByText(/^Password · .*STAGING_ADMIN_PASSWORD$/)).toBeVisible()
  await expect(accountRow.getByText(/From STAGING_ADMIN_PASSWORD in the environment/)).toBeVisible()
  await expect(accountRow.getByText(/^Email · .*STAGING_ADMIN_EMAIL$/)).toBeVisible()
  await closeSettings(window)

  await sendMessage(window, 'Sign in to staging as the admin')
  await expect.poll(() => llm!.toolResult(8), { timeout: 120_000 }).toBeDefined()

  // The agent learned the names, typed them, and the page received the value
  expect(llm.toolResult(1)).toContain(`STAGING_ADMIN_EMAIL (${SITE_ACCOUNT.email})`)
  expect(llm.toolResult(1)).toContain('STAGING_ADMIN_PASSWORD')
  expect(site.signInPasswords).toEqual([SITE_ACCOUNT.password])
  expect(llm.toolResult(7)).toContain('Wait succeeded')
  expect(llm.toolResult(8)).toContain('Account')

  // The sign-in bar offers to keep it, for the agent's "admin" session
  const bar = signInBar(window)
  await showAdminSession(window)
  await expect(bar).toHaveAttribute('data-browser-sign-in', 'offer', { timeout: 30_000 })
  await expect(bar.getByText('Remember this sign-in for staging, for the agent\'s "admin" session?')).toBeVisible()
  await bar.getByRole('button', { name: 'Save' }).click()
  await expect(bar).toHaveAttribute('data-browser-sign-in', 'saved')
  await expect(bar.getByText(/Sign-in for staging saved on/)).toBeVisible()
  await expect(bar.getByText(/Kept until/)).toBeVisible()

  // Settings > Browser lists it
  await openSettingsPage(window, 'Browser')
  await expect(dialog.getByText('staging (staging)', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/Only for the agent's "admin" session · Saved .* · Kept until .* · 1 cookie on 1 site/)).toBeVisible()
  await closeSettings(window)

  // The next chat's "admin" browser session (a fresh profile) opens signed in
  await newChat(window)
  await sendMessage(window, 'Check the account page')
  await expect.poll(() => llm!.toolResult(12), { timeout: 120_000 }).toBeDefined()
  expect(llm.toolResult(11)).toContain('opened with the sign-in the user saved for the staging environment')
  expect(llm.toolResult(11)).toContain('Title: Account')
  expect(llm.toolResult(12)).toContain(`Signed in as ${SITE_ACCOUNT.email} theme:dark`)
  await expect(window.getByText('Still signed in.').first()).toBeVisible({ timeout: 60_000 })

  // The model and the stored chats never held the password
  expect(JSON.stringify(llm.chatRequests)).not.toContain(SITE_ACCOUNT.password)
  expect(filesContaining(workspacesDir, SITE_ACCOUNT.password)).toEqual([])

  // Forget removes it from the keychain: Settings no longer lists it
  const restoredBar = signInBar(window)
  await showAdminSession(window)
  await expect(restoredBar.getByText(/Signed in to staging with the sign-in saved on/)).toBeVisible({ timeout: 30_000 })
  await restoredBar.getByRole('button', { name: 'Forget' }).click()
  await expect(restoredBar).toHaveCount(0)
  const listed = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; browserSettings: { listSignIns(id: string): Promise<unknown[]> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return api.browserSettings.listSignIns(workspace!.id)
  })
  expect(listed).toEqual([])
  expect(pageErrors).toEqual([])
})
