/**
 * BRW-09 (issue #135): Record test and `run_journeys`.
 *
 * The chat's folder is a project with Playwright Test installed and an approved
 * `.nexgile/browser.json` whose staging environment has an admin account (password
 * `env:STAGING_ADMIN_PASSWORD`, from the project's `.env`). The user signs in on the staging site
 * with Record test on, stops and saves the test: it lands in `e2e/sign-in.spec.ts`, reading
 * `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD`, never the password. "Rerun in chat" asks the agent,
 * which calls `run_journeys` for it and a visual journey with no baseline yet: the grid shows the
 * sign-in passing on staging with its page health, and the visual one "not checked", not failed.
 * Record workflow keeps its own button.
 */
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpCustomEndpoint, sendMessage } from './support/custom-endpoint'
import { openSettingsPage, closeSettings } from './support/settings-dialog'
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

/** The built-in browser's page showing `url`. */
async function browserPage(app: ElectronApplication, url: string): Promise<Page> {
  let found: Page | undefined
  await expect.poll(() => {
    found = app.windows().find(p => p.url() === url)
    return !!found
  }, { timeout: 15_000 }).toBe(true)
  return found!
}

/**
 * Where this machine keeps Playwright's browsers. The app runs with the test's home as HOME, where
 * Playwright would look for them (~/.cache/ms-playwright on Linux), so run_journeys is told the real
 * place, as a person's own HOME would give it (on the CI runners they are in the runner's home).
 */
function playwrightBrowsers(): string {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright')
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'ms-playwright')
}

/** A project folder that has Playwright Test installed (the app's own copy, linked in). */
function makeProject(home: string): string {
  const project = join(home, 'projects', 'shop')
  const require = createRequire(join(process.cwd(), 'package.json'))
  const testPackage = dirname(require.resolve('@playwright/test/package.json'))
  const modules = dirname(dirname(testPackage))
  mkdirSync(join(project, 'node_modules', '@playwright'), { recursive: true })
  symlinkSync(testPackage, join(project, 'node_modules', '@playwright', 'test'))
  for (const dep of ['playwright', 'playwright-core']) symlinkSync(join(modules, dep), join(project, 'node_modules', dep))
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  mkdirSync(join(project, 'e2e'), { recursive: true })
  writeFileSync(join(project, 'e2e', 'visual.spec.ts'), `import { test, expect } from '@playwright/test'
test('sign-in page looks right', async ({ page }) => {
  await page.goto('/login')
  await expect(page).toHaveScreenshot('sign-in.png')
})
`)
  return project
}

test('Record test saves a journey with secret references, and run_journeys reruns it with page health (BRW-09)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const project = makeProject(profile.home)
  writeFileSync(join(project, '.nexgile', 'browser.json'), JSON.stringify({
    environments: {
      staging: { kind: 'staging', url: site.allowedOrigin, accounts: { admin: { email: SITE_ACCOUNT.email, password: 'env:STAGING_ADMIN_PASSWORD' } } },
    },
  }, null, 2))
  writeFileSync(join(project, '.env'), `STAGING_ADMIN_PASSWORD=${SITE_ACCOUNT.password}\n`)

  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      // A tool step first: a reply step would be taken by the chat's title request
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } }, // 0
      { reply: 'Ready.' }, // 1
      { toolPattern: /run_journeys$/, arguments: { files: ['e2e/sign-in.spec.ts', 'e2e/visual.spec.ts'], environments: ['staging'] } }, // 2
    ],
    finalReply: 'Done.',
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  const workspacesDir = join(profile.configDir, 'workspaces')
  const { readdirSync } = await import('node:fs')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  const { app, window, pageErrors } = await launch({ env: { PLAYWRIGHT_BROWSERS_PATH: playwrightBrowsers() } })
  const dialog = window.getByRole('dialog')
  await trustFolder(window, project)
  await openSettingsPage(window, 'Browser')
  await dialog.getByRole('button', { name: 'Review and approve' }).click()
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(dialog.getByLabel('staging.admin')).toBeVisible()
  await closeSettings(window)

  await sendMessage(window, 'hello')
  await expect.poll(() => llm!.toolResult(0), { timeout: 60_000 }).toBeDefined()
  await expect(window.getByText('Ready.', { exact: true }).first()).toBeVisible({ timeout: 60_000 })

  // Both recordings have their own button
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(window.getByRole('button', { name: 'Record workflow', exact: true })).toBeEnabled()
  await expect(window.getByRole('button', { name: 'Record test', exact: true })).toBeEnabled()
  const instanceId = await window.evaluate(async () => {
    const list: Array<{ id: string }> = await (globalThis as any).electronAPI.browserPane.list()
    return list[0]?.id ?? ''
  })
  const login = `${site.allowedOrigin}/login`
  await expect.poll(() => window.evaluate(async ([id, url]) => {
    try { await (globalThis as any).electronAPI.browserPane.navigate(id, url); return true } catch { return false }
  }, [instanceId, login] as const), { timeout: 15_000 }).toBe(true)
  const page = await browserPage(app, login)

  // The user signs in with Record test on
  await window.getByRole('button', { name: 'Record test', exact: true }).click()
  const status = window.getByRole('status', { name: 'Recording a test' })
  await expect(status).toContainText('Steps: 1')
  await page.getByLabel('Email').click()
  await page.keyboard.type(SITE_ACCOUNT.email)
  await page.getByLabel('Password').click()
  await page.keyboard.type(SITE_ACCOUNT.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(() => page.url(), { timeout: 15_000 }).toBe(`${site.allowedOrigin}/account`)
  await expect(status).toContainText(/Steps: [5-9]/)
  await window.getByRole('button', { name: 'Stop', exact: true }).click()

  await expect(dialog.getByText('Save the test')).toBeVisible()
  await expect(dialog.getByRole('list', { name: 'Recorded steps' })).toContainText('It was not recorded')
  await dialog.getByRole('textbox').first().fill('Sign in')
  await expect(dialog.getByText('Saved as e2e/sign-in.spec.ts in the chat\'s folder.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByText('Test saved')).toBeVisible()
  await expect(dialog.getByText(/Saved as e2e\/sign-in\.spec\.ts with \d+ steps\. It reads E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD when it runs\./)).toBeVisible()

  // The test reads the account from E2E_ variables and never holds the password or the email
  const saved = readFileSync(join(project, 'e2e', 'sign-in.spec.ts'), 'utf8')
  expect(saved).toContain("await page.goto('/login')")
  expect(saved).toContain('.fill(process.env.E2E_ADMIN_EMAIL!)')
  expect(saved).toContain("await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_ADMIN_PASSWORD!)")
  expect(saved).toContain("await expect(page).toHaveURL('/account')")
  expect(saved).not.toContain(SITE_ACCOUNT.password)
  expect(saved).not.toContain(SITE_ACCOUNT.email)

  // Rerun in chat: the agent reruns it with run_journeys
  await dialog.getByRole('button', { name: 'Rerun in chat' }).click()
  await expect(dialog).toBeHidden()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => llm!.toolResult(2), { timeout: 180_000 }).toBeDefined()

  const grid = llm.toolResult(2)!
  expect(grid).toContain('| Journey | staging |')
  expect(grid).toContain('| Sign in (e2e/sign-in.spec.ts) | pass |')
  expect(grid).toContain('| sign-in page looks right (e2e/visual.spec.ts) | not checked |')
  expect(grid).toContain('Result: 1 passed · 0 failed · 1 not checked.')
  expect(grid).toContain('no baseline yet (e2e/visual.spec.ts-snapshots/sign-in-desktop-')
  expect(grid).toContain('Page health: no console errors, page errors or failed requests in any journey.')
  // The site received the real password from the rerun too
  expect(site.signInPasswords).toEqual([SITE_ACCOUNT.password, SITE_ACCOUNT.password])
  await expect(window.getByText('Done.', { exact: true }).first()).toBeVisible({ timeout: 60_000 })

  // The model never saw the password
  expect(JSON.stringify(llm.chatRequests)).not.toContain(SITE_ACCOUNT.password)
  expect(pageErrors).toEqual([])
})

test('the agent asks the user to record a test: Done saves it in e2e/ and the agent reads its code (BRW-09)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const project = makeProject(profile.home)
  const login = `${site.allowedOrigin}/login`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } }, // 0
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', login] } }, // 1
      { toolPattern: /browser_request_takeover$/, arguments: { reason: 'Sign in with your account, then press Done.', record: true, name: 'agent sign in', timeoutMinutes: 5 } }, // 2
    ],
    finalReply: 'Recorded.',
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  const workspacesDir = join(profile.configDir, 'workspaces')
  const { readdirSync } = await import('node:fs')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  const { app, window, pageErrors } = await launch()
  await trustFolder(window, project)
  // An instruction: a question's turn asks before each browser step outside a testing mode (smart intent detection)
  await sendMessage(window, 'Record how you sign in as a test')

  const banner = window.locator('[data-browser-takeover]')
  if (!(await banner.isVisible({ timeout: 30_000 }).catch(() => false))) {
    await window.getByRole('button', { name: 'Browser', exact: true }).click()
  }
  await expect(banner).toBeVisible({ timeout: 60_000 })
  await expect(banner).toHaveAttribute('data-takeover-record', '')
  await expect(banner.getByText('The agent asks you to record a test')).toBeVisible()
  await expect(banner.getByText("What you do in the page is recorded as a test.", { exact: false })).toBeVisible()
  // The Browser panel shows the recording as Record test's
  const status = window.getByRole('status', { name: 'Recording a test' })
  await expect(status).toContainText('Steps: 1', { timeout: 15_000 })

  const page = await browserPage(app, login)
  await page.getByLabel('Email').click()
  await page.keyboard.type(SITE_ACCOUNT.email)
  await page.getByLabel('Password').click()
  await page.keyboard.type(SITE_ACCOUNT.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(() => page.url(), { timeout: 15_000 }).toBe(`${site.allowedOrigin}/account`)
  await expect(status).toContainText(/Steps: [5-9]/)
  await banner.getByRole('button', { name: 'Done' }).click()

  await expect.poll(() => llm!.toolResult(2), { timeout: 30_000 }).toBeDefined()
  const result = llm.toolResult(2)!
  expect(result).toContain('The user took over browser session "main" and pressed Done.')
  expect(result).toMatch(/Recorded \d+ steps and saved them as the journey test e2e\/agent-sign-in\.spec\.ts\./)
  expect(result).toContain('run_journeys (files: ["e2e/agent-sign-in.spec.ts"])')
  expect(result).toContain('```ts')
  const saved = readFileSync(join(project, 'e2e', 'agent-sign-in.spec.ts'), 'utf8')
  expect(result).toContain(saved.trimEnd())
  expect(saved).toMatch(/fill\(process\.env\.E2E_[A-Z_]+_PASSWORD!\)/)
  expect(saved).not.toContain(SITE_ACCOUNT.password)
  await expect(status).toHaveCount(0)
  await expect(banner).toHaveCount(0)
  await expect(window.getByText('Recorded.', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  // The model never saw the password
  expect(JSON.stringify(llm.chatRequests)).not.toContain(SITE_ACCOUNT.password)
  expect(pageErrors).toEqual([])
})
