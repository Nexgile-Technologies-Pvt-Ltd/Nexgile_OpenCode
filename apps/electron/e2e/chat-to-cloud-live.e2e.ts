/**
 * CLI-5 (#2374) and CLI-6 (#2375) with the real app and the local cloud stack in provider mode: a chat of this computer goes on in a
 * workspace that sleeps, the agent answers there, and from a window of that workspace the chat goes on in its first one here. It is the walk of
 * the epic #2302 as well: the chat begins in the program for the terminal, and is answered in the cloud from a phone. The made-up
 * clouds are in `chat-to-cloud.e2e.ts` and `chat-from-cloud.e2e.ts`; what arrives in the workspace's folder is checked in
 * `apps/web/e2e/chat-moves.e2e.ts`, and three times out and back in `apps/web/e2e/chat-to-computer.e2e.ts`.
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
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { sendPrompt, startNewSession, transcriptMessage } from './support/chat'
import { hasCloudStack, OWNER_EMAIL, ownerSession, runnerCall, STACK, trustedCheckout } from './support/cloud-stack'
import { startFakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { nexgile } from './support/terminal-program'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { stagingBrowser } from './support/staging-browser'

const FAKE_LLM = `http://127.0.0.1:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}`
const FAKE_LLM_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}/v1`
const GITHUB_PORT = process.env.NEXGILE_DEV_GITHUB_PORT ?? '4110'
const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')

const git = (folder: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test', ...args], { cwd: folder, encoding: 'utf8' })

test('a chat that began in the terminal goes on in a workspace of the real stack, is answered from a phone, and comes back into the first one', async ({ launch, profile }) => {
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
    expect(await nexgile(profile, ['-p', 'Why is the total wrong with a voucher?'], {}, folder)).toMatchObject({ code: 0, out: 'The voucher is subtracted twice.\n' })
    // It is in the app's list at once, under the title that the model gave it
    await window.getByRole('button', { name: 'The voucher is subtracted twice.', exact: true }).click()
    await expect(transcriptMessage(window, 'Why is the total wrong with a voucher?')).toBeVisible()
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
    const phone = await (await web.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })).newPage()
    await phone.goto(opened()!)
    await expect(phone.getByText('The voucher is subtracted twice.').filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 })
    await expect(phone.getByTestId('chat-move')).toContainText('Came from a computer')
    await phone.locator('[contenteditable="true"], textarea').filter({ visible: true }).last().fill('Repair it.')
    await phone.getByRole('button', { name: 'Send message' }).tap()
    await expect(phone.getByText('I go on from here, in the cloud.').filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 })
    await picture(phone, 'phone')
    const asked = there.requests.map(request => JSON.stringify(request.body ?? ''))
    expect(asked.some(body => body.includes('The voucher is subtracted twice.') && body.includes('<chat_moved>'))).toBe(true)
    expect(asked.join('\n')).not.toContain(profile.home)

    // In a window of the workspace: the chat there has the button that brings it to this computer
    const chats = await runnerCall(page, owner.orgId, workspaceId, 'sessions:get') as Array<{ name: string }>
    const switcher = window.getByRole('button', { name: 'Select Workspace' }).first()
    await switcher.click()
    await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
    await window.getByTestId('add-workspace-open-cloud').click()
    await window.getByTestId('open-cloud-workspaces').getByText(name).click({ timeout: 60_000 })
    await window.getByTestId('open-cloud-open').click()
    await expect(switcher.getByTestId('cloud-workspace-badge')).toBeVisible({ timeout: 60_000 })
    await window.getByText(chats[0]!.name).filter({ visible: true }).first().click()
    await expect(transcriptMessage(window, 'I go on from here, in the cloud.')).toBeVisible({ timeout: 60_000 })
    await window.getByTestId('chat-to-computer-button').click()
    const question = window.getByTestId('chat-to-computer')
    await expect(question.getByTestId('chat-to-computer-joins')).toContainText('that is here already', { timeout: 60_000 })
    await expect(question.getByTestId('chat-to-computer-place').first()).toContainText('Your open work in ~/code/hello-world stays as it is.')
    await picture(window, 'question')
    const back = Date.now()
    await question.getByTestId('chat-to-computer-bring').click()
    await expect(question.getByTestId('chat-to-computer-here')).toContainText('it goes on where it was', { timeout: 120_000 })
    console.log(`[cli6-e2e] back at the computer: ${Date.now() - back} ms`)
    // The first chat, in a window of the workspace of this computer: both cards, and what was said in the cloud
    const opens = app.app.waitForEvent('window')
    await question.getByRole('button', { name: 'Open the chat' }).click()
    const home = await opens
    await expect(home.getByTestId('chat-move')).toHaveCount(2, { timeout: 60_000 })
    await expect(home.getByTestId('chat-move').nth(1)).toContainText('Came back to this computer')
    await expect(transcriptMessage(home, 'I go on from here, in the cloud.')).toBeVisible()
    await picture(home, 'back')
    expect(readFileSync(join(folder, 'voucher.ts'), 'utf8')).toBe('export const voucher = 3\n')
    const [copy] = readdirSync(join(profile.home, 'code')).filter(one => one !== 'hello-world')
    expect(readFileSync(join(profile.home, 'code', copy!, 'notes.md'), 'utf8')).toBe('# Notes\n')
    // The agent here goes on in that folder, and knows what was said there
    await sendPrompt(home, 'Now at home again.')
    await expect.poll(() => here.requests.map(request => JSON.stringify(request.body ?? '')).some(body => body.includes('Now at home again.') && body.includes('I go on from here, in the cloud.') && body.includes(copy!)), { timeout: 60_000 }).toBe(true)
    expect(git(join(profile.home, 'code', copy!), 'commit', '-qam', 'Voucher, at home')).toBe('')
    expect(git(join(profile.home, 'code', copy!), 'log', '-3', '--format=%s').trim().split('\n')).toEqual(['Voucher, at home', 'Voucher, step 2', 'Voucher, step 1'])
    expect(app.pageErrors).toEqual([])
  } finally {
    await fetch(`${FAKE_LLM}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
    await Promise.all([here.close(), there.close(), web.close()])
    if (workspaceId) await owner.api.delete(`${at}/${workspaceId}`, { headers, data: { confirmName: name } }).catch(() => {})
    await owner.api.dispose()
  }
})
