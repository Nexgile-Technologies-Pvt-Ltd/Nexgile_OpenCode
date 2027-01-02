/**
 * LST (#2305) with the real app and the local cloud stack in provider mode: a window of a cloud workspace whose computer slept while a colleague worked shows
 * what they changed once it is awake. The computer sleeps in earnest: the system stops every process of the app for so long that the workspace has forgotten
 * the window, and its line, when they go on.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running in runner containers:
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e slept-window-cloud-live --trace off
 *
 * The person is owner@acme.test; the test makes a workspace on acme-dev/hello-world and deletes it at the end.
 */
import { execFileSync } from 'node:child_process'
import { chromium } from '@playwright/test'
import { hasCloudStack, OWNER_EMAIL, ownerSession, runnerCall, STACK, trustedCheckout } from './support/cloud-stack'
import { startFakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { stagingBrowser } from './support/staging-browser'

/** The workspace misses a window after two or three of its questions, 30 s apart, and forgets it a minute later. */
const SLEEP_MS = 170_000

/** The process and all that it has started. */
function family(root: number): number[] {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map(row => row.trim().split(/\s+/).map(Number) as [number, number])
  const found = [root]
  for (const one of found) found.push(...rows.filter(([, parent]) => parent === one).map(([pid]) => pid))
  return found
}

test('a window of a cloud workspace whose computer slept shows what others changed once it is awake: the chats and the commands', async ({ launch, profile }) => {
  test.skip(!hasCloudStack, 'needs the local cloud stack in provider mode and NEXGILE_DEV_STACK_TESTS=1 (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')
  test.skip(process.platform === 'win32', 'nobody can stop a process there and let it go on')
  test.setTimeout(900_000)
  const owner = await ownerSession()
  const headers = { origin: STACK, 'x-csrf-token': owner.csrf }
  const at = `/api/v1/orgs/${owner.orgId}/workspaces`
  const name = `slept-${Date.now().toString(36)}`
  const llm = await startFakeLlmServer({ reply: 'Sure, on it.' })
  const web = await chromium.launch()
  let workspaceId: string | null = null
  try {
    const repositories = (await (await owner.api.get(`/api/v1/orgs/${owner.orgId}/repositories`)).json()) as { items: Array<{ id: string; fullName: string }> }
    const made = await owner.api.post(at, { headers, data: { name, repositoryIds: [repositories.items.find(one => one.fullName === 'acme-dev/hello-world')!.id] } })
    expect(made.status(), await made.text()).toBe(201)
    const id = ((await made.json()) as { workspace: { id: string } }).workspace.id
    workspaceId = id
    await expect.poll(async () => ((await (await owner.api.get(`${at}/${id}`)).json()) as { workspace: { state: string } }).workspace.state, { timeout: 240_000, intervals: [1_000, 2_000] }).toBe('running')
    const page = await (await web.newContext()).newPage()
    await page.goto(`${STACK}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(OWNER_EMAIL)}&returnTo=%2F`)
    await trustedCheckout(page, owner.orgId, id)
    const call = (channel: string, ...args: unknown[]) => runnerCall(page, owner.orgId, id, channel, args)
    const [space] = await call('workspaces:get') as Array<{ id: string }>
    const old = await call('sessions:create', space!.id, { name: 'Notes of March' }) as { id: string }

    const { app, window } = await launch({ env: { ...stagingBrowser(profile.home, OWNER_EMAIL).env, NEXGILE_CLOUD_URL: STACK } })
    await completeOnboardingWithFakeLlm(window, llm)
    await openSettingsPage(window, 'Account')
    const section = window.getByTestId('cloud-section')
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${OWNER_EMAIL}`, { timeout: 120_000 })
    await closeSettings(window)
    const switcher = window.getByRole('button', { name: 'Select Workspace' }).first()
    await switcher.click()
    await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
    await window.getByTestId('add-workspace-open-cloud').click()
    await window.getByTestId('open-cloud-workspaces').getByText(name).click({ timeout: 60_000 })
    await window.getByTestId('open-cloud-open').click()
    await expect(switcher.getByTestId('cloud-workspace-badge')).toBeVisible({ timeout: 60_000 })
    const chat = (words: string) => window.getByText(words, { exact: true })
    await expect(chat('Notes of March').first()).toBeVisible({ timeout: 60_000 })
    await openSettingsPage(window, 'Slash Commands')
    const settings = window.getByRole('dialog')
    await expect(settings.getByTestId('builtin-commands')).toBeVisible({ timeout: 30_000 })
    const command = (words: string) => settings.getByTestId('slash-command-row').filter({ hasText: words })
    const write = (words: string) => call('plugins:commandsCreate', space!.id, undefined, { name: words, scope: 'global', description: `The command ${words}`, body: 'Go.' })
    // While it is awake the window follows
    await write('lay-the-table')
    await expect(command('lay-the-table')).toBeVisible({ timeout: 30_000 })

    const processes = family(app.process().pid!)
    for (const pid of processes) process.kill(pid, 'SIGSTOP')
    try {
      await page.waitForTimeout(SLEEP_MS)
      await call('sessions:delete', old.id)
      await call('sessions:create', space!.id, { name: 'Notes of April' })
      await write('tidy-up')
    } finally {
      for (const pid of processes.reverse()) process.kill(pid, 'SIGCONT')
    }

    await expect(command('tidy-up')).toBeVisible({ timeout: 60_000 })
    // and it hears again what happens from now on: the workspace knows which window this is
    await write('clear-the-table')
    await expect(command('clear-the-table')).toBeVisible({ timeout: 20_000 })
    await window.screenshot({ path: test.info().outputPath('awake-commands.png') })
    await closeSettings(window)
    await expect(chat('Notes of April').first()).toBeVisible({ timeout: 30_000 })
    await expect(chat('Notes of March')).toHaveCount(0)
    await window.screenshot({ path: test.info().outputPath('awake-chats.png') })
  } finally {
    await web.close()
    if (workspaceId) await owner.api.delete(`${at}/${workspaceId}`, { headers, data: { confirmName: name } }).catch(() => {})
    await llm.close()
    await owner.api.dispose()
  }
})
