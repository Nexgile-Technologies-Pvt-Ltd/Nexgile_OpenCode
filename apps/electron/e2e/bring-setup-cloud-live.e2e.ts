/**
 * CLI-9 (#2378) with the real app and the local cloud stack in provider mode: in a window of a cloud workspace the page looks into the home folder of
 * this computer too, sends what it finds without its keys, and the workspace has it.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running in runner containers:
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e bring-setup-cloud-live --trace off
 *
 * The person is owner@acme.test; the test makes a workspace on acme-dev/hello-world and deletes it at the end.
 */
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import type { SetupLook } from '../../../packages/shared/src/setup-import/types'
import { SETUPS, writeFiles } from '../../../packages/shared/src/setup-import/__tests__/homes'
import { expectAccessible } from './support/axe'
import { hasCloudStack, OWNER_EMAIL, ownerSession, runnerCall, STACK, trustedCheckout } from './support/cloud-stack'
import { startFakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { stagingBrowser } from './support/staging-browser'

test('in a window of a cloud workspace the home folder of this computer comes along, without its keys', async ({ launch, profile }) => {
  test.skip(!hasCloudStack, 'needs the local cloud stack in provider mode and NEXGILE_DEV_STACK_TESTS=1 (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')
  test.setTimeout(420_000)
  writeFiles(profile.home, SETUPS.claude.home, join(profile.home, 'shop'))
  const owner = await ownerSession()
  const headers = { origin: STACK, 'x-csrf-token': owner.csrf }
  const at = `/api/v1/orgs/${owner.orgId}/workspaces`
  const name = `setup-${Date.now().toString(36)}`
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

    const { window } = await launch({ env: { ...stagingBrowser(profile.home, OWNER_EMAIL).env, NEXGILE_CLOUD_URL: STACK } })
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

    await openSettingsPage(window, 'Bring your setup')
    const settings = window.getByRole('dialog')
    await settings.getByRole('button', { name: 'Look on this computer too' }).click()
    await expect(settings.getByTestId('setup-group-command-person')).toBeVisible({ timeout: 30_000 })
    await expect(settings.getByText('Your keys stayed on your computer.')).toBeVisible()
    await window.screenshot({ path: test.info().outputPath('cloud-window.png') })
    await expectAccessible(window)
    await settings.getByTestId('setup-take').click()
    await expect(settings.getByTestId('setup-outcome')).toContainText('were taken over', { timeout: 30_000 })
    await window.screenshot({ path: test.info().outputPath('taken.png') })

    // The workspace has it, and nothing that was a key on this computer
    const [space] = await runnerCall(page, owner.orgId, id, 'workspaces:get') as Array<{ id: string }>
    const look = await runnerCall(page, owner.orgId, id, 'setupImport:look', [space!.id]) as SetupLook
    expect(look.waiting.length).toBeGreaterThan(0)
    expect(JSON.stringify(look)).not.toMatch(/made-up-(?:token|key|secret)/)
    const commands = await runnerCall(page, owner.orgId, id, 'slashCommands:list', [space!.id]).catch((error: unknown) => String(error))
    expect(JSON.stringify(commands)).toContain('lint-fix')
  } finally {
    await web.close()
    if (workspaceId) await owner.api.delete(`${at}/${workspaceId}`, { headers, data: { confirmName: name } }).catch(() => {})
    await llm.close()
    await owner.api.dispose()
  }
})
