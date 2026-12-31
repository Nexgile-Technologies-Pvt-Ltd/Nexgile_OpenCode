/**
 * CLI-5 (#2374) with the real app and the local cloud stack in provider mode: a chat of this computer goes on in a workspace
 * that sleeps, and the agent answers there. The made-up cloud is in `chat-to-cloud.e2e.ts`; what arrives in the workspace's
 * folder is checked in `apps/web/e2e/chat-moves.e2e.ts`.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running in runner containers and the switch on:
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev
 *   bun run admin flags set cloud.handoff --enabled true --allow-org acme-dev --reason "tests" --operator owner@acme.test
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e chat-to-cloud-live --trace off
 *
 * The person is owner@acme.test; the test makes a workspace on acme-dev/hello-world and deletes it at the end.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { sendPrompt, startNewSession, transcriptMessage } from './support/chat'
import { hasCloudStack, OWNER_EMAIL, ownerSession, runnerCall, STACK, trustedCheckout } from './support/cloud-stack'
import { startFakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { stagingBrowser } from './support/staging-browser'

const FAKE_LLM = `http://127.0.0.1:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}`
const FAKE_LLM_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}/v1`
const GITHUB_PORT = process.env.NEXGILE_DEV_GITHUB_PORT ?? '4110'
const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')

const git = (folder: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test', ...args], { cwd: folder, encoding: 'utf8' })

test('a chat of this computer goes on in a workspace of the real stack, and the agent answers there', async ({ launch, profile }) => {
  test.skip(!hasCloudStack, 'needs the local cloud stack in provider mode and NEXGILE_DEV_STACK_TESTS=1 (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')
  test.setTimeout(600_000)
  const picture = async (page: { screenshot(options: { path: string }): Promise<unknown> }, name: string) => {
    if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, `live-${name}.png`) })
  }
  const owner = await ownerSession()
  const headers = { origin: STACK, 'x-csrf-token': owner.csrf }
  const at = `/api/v1/orgs/${owner.orgId}/workspaces`
  const name = `moves-${Date.now().toString(36)}`
  const model = `scripted-${randomBytes(4).toString('hex')}`
  const here = await startFakeLlmServer({ reply: 'The voucher is subtracted twice.' })
  const there = await startFakeLlmServer({ reply: 'I go on from here, in the cloud.' })
  const web = await chromium.launch()
  let workspaceId: string | null = null
  const state = async () => ((await (await owner.api.get(`${at}/${workspaceId}`)).json()) as { workspace: { state: string } }).workspace.state
  try {
    expect((await fetch(`${FAKE_LLM}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: there.baseUrl }) })).ok).toBe(true)
    const repositories = (await (await owner.api.get(`/api/v1/orgs/${owner.orgId}/repositories`)).json()) as { items: Array<{ id: string; fullName: string }> }
    const made = await owner.api.post(at, { headers, data: { name, repositoryIds: [repositories.items.find(one => one.fullName === 'acme-dev/hello-world')!.id] } })
    expect(made.status(), await made.text()).toBe(201)
    workspaceId = ((await made.json()) as { workspace: { id: string } }).workspace.id
    await expect.poll(state, { timeout: 240_000, intervals: [1_000, 2_000] }).toBe('running')
    const page = await (await web.newContext({ viewport: { width: 1400, height: 900 } })).newPage()
    await page.goto(`${STACK}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(OWNER_EMAIL)}&returnTo=%2F`)
    await trustedCheckout(page, owner.orgId, workspaceId)
    const setup = { slug: 'pi-api-key', credential: 'e2e-fake-model-key', baseUrl: FAKE_LLM_FOR_RUNNER, defaultModel: model, models: [model], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' } }
    expect(await runnerCall(page, owner.orgId, workspaceId, 'settings:setupLlmConnection', [setup])).toMatchObject({ success: true })
    expect(await runnerCall(page, owner.orgId, workspaceId, 'LLM_Connection:setDefault', [setup.slug])).toMatchObject({ success: true })
    // It sleeps when the chat comes
    expect((await owner.api.post(`${at}/${workspaceId}/stop`, { headers, data: {} })).ok()).toBe(true)
    await expect.poll(state, { timeout: 120_000, intervals: [1_000] }).toBe('stopped')

    // A clone on this computer, with a branch that nobody pushed
    const folder = join(profile.home, 'code', 'hello-world')
    mkdirSync(join(profile.home, 'code'), { recursive: true })
    git(profile.home, 'clone', '-q', join(REPO_ROOT, 'infra/.data/git/acme-dev/hello-world.git'), folder)
    // The two names of the made-up GitHub: for this computer, and for a runner container
    git(folder, 'remote', 'set-url', 'origin', `http://127.0.0.1:${GITHUB_PORT}/acme-dev/hello-world.git`)
    git(folder, 'remote', 'add', 'container', `http://host.docker.internal:${GITHUB_PORT}/acme-dev/hello-world.git`)
    git(folder, 'switch', '-qc', `voucher-${name}`)
    for (const step of [1, 2]) {
      writeFileSync(join(folder, 'voucher.ts'), `export const voucher = ${step}\n`)
      git(folder, 'add', '-A')
      git(folder, 'commit', '-qm', `Voucher, step ${step}`)
    }
    writeFileSync(join(folder, 'voucher.ts'), 'export const voucher = 3\n')
    writeFileSync(join(folder, 'notes.md'), '# Notes\n')

    const browser = stagingBrowser(profile.home, OWNER_EMAIL)
    const app = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: STACK } })
    const { window } = app
    await completeOnboardingWithFakeLlm(window, here)
    await window.evaluate(async ([root, folder]) => {
      const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
      const space = await api.createWorkspace(root!, 'Shop work')
      await api.updateWorkspaceSetting(space.id, 'workingDirectory', folder)
    }, [join(profile.home, 'ws-shop'), folder])
    await window.reload()
    await window.getByRole('button', { name: 'Select Workspace' }).first().click()
    await window.getByRole('menuitem', { name: 'Shop work' }).click()
    await openSettingsPage(window, 'Account')
    const section = window.getByTestId('cloud-section')
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${OWNER_EMAIL}`, { timeout: 120_000 })
    await closeSettings(window)
    await startNewSession(window)
    const banner = window.getByTestId('folder-trust-banner')
    if (await banner.isVisible()) await banner.getByRole('button', { name: 'Trust folder' }).click()
    await sendPrompt(window, 'Why is the total wrong with a voucher?')
    await expect(transcriptMessage(window, 'The voucher is subtracted twice.')).toBeVisible({ timeout: 60_000 })

    await window.getByTestId('chat-to-cloud-button').click()
    const panel = window.getByTestId('chat-to-cloud')
    await expect(panel).toContainText('2 commits that are not pushed', { timeout: 30_000 })
    await panel.getByTestId('chat-to-cloud-where').click()
    await window.getByRole('option', { name: `${name}, at Acme Dev · has this repository` }).click()
    await expect(panel).toContainText('This workspace sleeps.')
    await picture(window, 'panel')
    const began = Date.now()
    await panel.getByTestId('chat-to-cloud-send').click()
    await expect(panel).toContainText(`The chat goes on in ${name}, at Acme Dev`, { timeout: 180_000 })
    console.log(`[cli5-e2e] into a workspace that slept: ${Date.now() - began} ms`)
    await picture(window, 'there')

    // "Open there" is the page of the chat; the agent goes on with what was said before
    await panel.getByRole('button', { name: 'Open there' }).click()
    const opened = () => readFileSync(browser.openedLog, 'utf8').split('\n').filter(line => line.includes(`/agents/w/${workspaceId}`)).at(-1)
    await expect.poll(opened).toBeTruthy()
    await page.goto(opened()!)
    await expect(page.getByText('The voucher is subtracted twice.').filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('chat-move')).toContainText('Came from a computer')
    await page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last().fill('Repair it.')
    await page.keyboard.press('Enter')
    await expect(page.getByText('I go on from here, in the cloud.').filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 })
    await picture(page, 'web')
    const asked = there.requests.map(request => JSON.stringify(request.body ?? ''))
    expect(asked.some(body => body.includes('The voucher is subtracted twice.') && body.includes('<chat_moved>'))).toBe(true)
    expect(asked.join('\n')).not.toContain(profile.home)
    expect(app.pageErrors).toEqual([])
  } finally {
    await fetch(`${FAKE_LLM}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
    await Promise.all([here.close(), there.close(), web.close()])
    if (workspaceId) await owner.api.delete(`${at}/${workspaceId}`, { headers, data: { confirmName: name } }).catch(() => {})
    await owner.api.dispose()
  }
})
