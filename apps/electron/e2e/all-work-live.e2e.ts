/**
 * The page All work (CLI-8, #2377) in the real app with the local cloud stack in provider mode: a chat in a real workspace container wants
 * to run a command, the app of this computer says so in its side bar, the person says yes from the list, and the command runs there once.
 * Opening the entry adds the workspace to the app and shows that chat. With a made-up cloud: `all-work.e2e.ts`; the web app and two real
 * workspaces, one of them asleep: `apps/web/e2e/all-work-runner.e2e.ts`.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running in runner containers and the switch on:
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev
 *   bun run admin flags set cloud.handoff --enabled true --allow-org acme-dev --reason "tests" --operator owner@acme.test
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e all-work-live --trace off
 *
 * The person is owner@acme.test; the test makes a workspace on acme-dev/hello-world and deletes it at the end.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { transcriptMessage } from './support/chat'
import { hasCloudStack, OWNER_EMAIL, ownerSession, runnerCall, STACK, trustedCheckout } from './support/cloud-stack'
import { offeredToolName, startFakeLlmServer, toolResultTexts } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { stagingBrowser } from './support/staging-browser'

const FAKE_LLM = `http://127.0.0.1:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}`
const FAKE_LLM_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}/v1`
const COMMAND = 'echo approved >> approved-from-the-computer.txt'

test('a chat of a real workspace asks, and this computer answers it from its list and opens it', async ({ launch, profile }) => {
  test.skip(!hasCloudStack, 'needs the local cloud stack in provider mode and NEXGILE_DEV_STACK_TESTS=1 (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')
  test.setTimeout(600_000)
  const owner = await ownerSession()
  const headers = { origin: STACK, 'x-csrf-token': owner.csrf }
  const at = `/api/v1/orgs/${owner.orgId}/workspaces`
  const name = `list-${Date.now().toString(36)}`
  const model = `scripted-${randomBytes(4).toString('hex')}`
  const here = await startFakeLlmServer({ reply: 'Hello from this computer.' })
  const there = await startFakeLlmServer({
    reply: 'Ready.',
    respond: (body) => {
      const bash = offeredToolName(body, /(^|_)bash$/)
      if (!bash) return undefined
      return toolResultTexts(body).length > 0 ? { content: 'The fields have their new names.' } : { toolCalls: [{ name: bash, arguments: { command: COMMAND } }] }
    },
  })
  const web = await chromium.launch()
  let workspaceId: string | null = null
  try {
    expect((await fetch(`${FAKE_LLM}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: there.baseUrl }) })).ok).toBe(true)
    const repositories = (await (await owner.api.get(`/api/v1/orgs/${owner.orgId}/repositories`)).json()) as { items: Array<{ id: string; fullName: string }> }
    const made = await owner.api.post(at, { headers, data: { name, repositoryIds: [repositories.items.find(one => one.fullName === 'acme-dev/hello-world')!.id] } })
    expect(made.status(), await made.text()).toBe(201)
    workspaceId = ((await made.json()) as { workspace: { id: string } }).workspace.id
    await expect.poll(async () => ((await (await owner.api.get(`${at}/${workspaceId}`)).json()) as { workspace: { state: string } }).workspace.state, { timeout: 240_000, intervals: [1_000, 2_000] }).toBe('running')
    const page = await (await web.newContext()).newPage()
    await page.goto(`${STACK}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(OWNER_EMAIL)}&returnTo=%2F`)
    const checkout = await trustedCheckout(page, owner.orgId, workspaceId)
    const setup = { slug: 'pi-api-key', credential: 'e2e-fake-model-key', baseUrl: FAKE_LLM_FOR_RUNNER, defaultModel: model, models: [model], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' } }
    expect(await runnerCall(page, owner.orgId, workspaceId, 'settings:setupLlmConnection', [setup])).toMatchObject({ success: true })
    expect(await runnerCall(page, owner.orgId, workspaceId, 'LLM_Connection:setDefault', [setup.slug])).toMatchObject({ success: true })

    const browser = stagingBrowser(profile.home, OWNER_EMAIL)
    const { window, pageErrors } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: STACK } })
    await completeOnboardingWithFakeLlm(window, here)
    await openSettingsPage(window, 'Account')
    const section = window.getByTestId('cloud-section')
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${OWNER_EMAIL}`, { timeout: 120_000 })
    await closeSettings(window)
    const menu = window.getByRole('button', { name: /^All work/ }).first()
    await expect(menu).toBeVisible({ timeout: 60_000 })

    // The chat asks while the app is open: its side bar counts it, without a word from the person
    const [engine] = await runnerCall(page, owner.orgId, workspaceId, 'workspaces:get') as Array<{ id: string }>
    const chat = await runnerCall(page, owner.orgId, workspaceId, 'sessions:create', [engine!.id, { name: 'Rename the invoice fields', permissionMode: 'ask', llmConnection: setup.slug, workingDirectory: checkout }]) as { id: string }
    const asked = Date.now()
    await runnerCall(page, owner.orgId, workspaceId, 'sessions:sendMessage', [chat.id, 'Rename the invoice fields.'])
    const row = window.locator(`[data-work-row="cloud/${workspaceId}/chat/${chat.id}"]`)
    await menu.click()
    await expect(row).toContainText(`May it run ${COMMAND}?`, { timeout: 60_000 })
    console.log(`[cli8-e2e] on the list of this computer after ${Date.now() - asked} ms`)
    await expect(row).toContainText(name)

    await window.keyboard.press('Control+j')
    const card = window.getByTestId('all-work-card').filter({ visible: true })
    await expect(card.getByTestId('all-work-asked')).toContainText(COMMAND)
    if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'live-list.png') })
    await expect(card.locator('[data-first-answer]')).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(card.getByTestId('all-work-answered')).toBeVisible({ timeout: 60_000 })
    await expect(row).toHaveAttribute('data-state', 'finished', { timeout: 60_000 })
    const container = execFileSync('docker', ['ps', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`], { encoding: 'utf8' }).trim().split('\n')[0]!
    expect(execFileSync('docker', ['exec', container, 'cat', `${checkout}/approved-from-the-computer.txt`], { encoding: 'utf8' })).toBe('approved\n')

    // Opening it adds the workspace, which this computer did not have, and shows the chat
    await row.dblclick()
    await expect(window.getByRole('button', { name: 'Select Workspace' }).first().getByTestId('cloud-workspace-badge')).toBeVisible({ timeout: 90_000 })
    await expect(transcriptMessage(window, 'The fields have their new names.')).toBeVisible({ timeout: 60_000 })
    if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'live-opened.png') })
    expect(pageErrors).toEqual([])
  } finally {
    await fetch(`${FAKE_LLM}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
    await Promise.all([here.close(), there.close(), web.close()])
    if (workspaceId) await owner.api.delete(`${at}/${workspaceId}`, { headers, data: { confirmName: name } }).catch(() => {})
    await owner.api.dispose()
  }
})
