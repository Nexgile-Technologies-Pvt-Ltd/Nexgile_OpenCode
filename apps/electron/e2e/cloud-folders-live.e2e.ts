/**
 * CLI-7 (#2376) with the real app and the local cloud stack in provider mode: a person lets the cloud use a folder in the app, and writes in the web app, as from a
 * phone. The agent of a real workspace reads a table on this computer, writes a summary beside it after a yes in the chat, and runs a command after a yes in the app.
 * The app is killed while the agent works, and is there again after its start.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running in runner containers, and the switch on for acme-dev:
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev
 *   bun run admin flags set cloud.local_folder --enabled true --allow-org acme-dev --reason e2e --operator owner@acme.test
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e cloud-folders-live --trace off
 *
 * The person is owner@acme.test; the test makes a workspace on acme-dev/hello-world and deletes it at the end.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from '@playwright/test'
import { expectAccessible } from './support/axe'
import { hasCloudStack, OWNER_EMAIL, ownerSession, runnerCall, STACK, trustedCheckout } from './support/cloud-stack'
import { autoModeVerdict, isAutoModeReview, messageText, offeredToolName, startFakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { picture, put } from './support/move-shop'
import { openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { stagingBrowser } from './support/staging-browser'

const FAKE_LLM = `http://127.0.0.1:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}`
const FAKE_LLM_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}/v1`
const TABLE = 'What;Euro\nRent;1200\nPrint;340\n'
const SUMMARY = '# Numbers for Monday\n\nRent and print are 1540 Euro together.\n'

test('a chat in the web app reads, writes and runs a command on the computer of the real app', async ({ launch, profile }) => {
  test.skip(!hasCloudStack, 'needs the local cloud stack in provider mode and NEXGILE_DEV_STACK_TESTS=1 (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')
  test.setTimeout(600_000)
  const folder = join(profile.home, 'Documents', 'Numbers')
  put(folder, 'budget.csv', TABLE)
  const owner = await ownerSession()
  const headers = { origin: STACK, 'x-csrf-token': owner.csrf }
  const at = `/api/v1/orgs/${owner.orgId}/workspaces`
  const rules = `/api/v1/orgs/${owner.orgId}/computer-rules`
  const name = `folders-${Date.now().toString(36)}`
  const model = `scripted-${randomBytes(4).toString('hex')}`
  const heard: Record<string, string[]> = {}
  const steps: Record<string, Array<[string, Record<string, unknown>]>> = {
    table: [['computer_folders', {}], ['computer_read', { path: join(folder, 'budget.csv') }], ['computer_write', { path: join(folder, 'summary.md'), content: SUMMARY }]],
    count: [['computer_run', { command: 'wc -l < budget.csv && ls', folder }]],
    killed: [['computer_run', { command: 'echo begun >> kills.txt; sleep 60; echo ended >> kills.txt', folder }]],
    after: [['computer_read', { path: join(folder, 'summary.md') }]],
    stopped: [['computer_read', { path: join(folder, 'summary.md') }]],
  }
  const respond = (body: { messages: Array<{ role: string }>; tools?: unknown[] }): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const from = body.messages.findLastIndex((one) => one.role === 'user' && /Task \w+/.test(messageText(one)))
    if (from < 0 || !body.tools?.length) return undefined
    const task = [...messageText(body.messages[from]).matchAll(/Task (\w+)/g)].at(-1)![1]!
    const said = body.messages.slice(from).filter((one) => one.role === 'tool').map(messageText)
    heard[task] = said
    const step = steps[task]?.[said.length]
    return step ? { toolCalls: [{ name: offeredToolName(body, new RegExp(`${step[0]}$`)) ?? step[0], arguments: step[1] }] } : { content: `Task ${task} is done.` }
  }
  const here = await startFakeLlmServer({ reply: 'Sure.' })
  const there = await startFakeLlmServer({ reply: 'Ready.', respond: respond as (body: unknown) => FakeTurn | undefined })
  const web = await chromium.launch()
  let workspaceId: string | null = null
  const before = (await (await owner.api.get(rules)).json()) as { rules?: { reach: string } }
  expect(before.rules, 'the switch cloud.local_folder is on for acme-dev').toBeDefined()
  const says = async (page: Page, text: string) => {
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  const isDone = (page: Page, task: string) => expect(page.getByText(`Task ${task} is done.`).last()).toBeVisible({ timeout: 120_000 })
  try {
    expect((await owner.api.put(rules, { headers, data: { reach: 'commands' } })).ok()).toBe(true)
    expect((await fetch(`${FAKE_LLM}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: there.baseUrl }) })).ok).toBe(true)
    const repositories = (await (await owner.api.get(`/api/v1/orgs/${owner.orgId}/repositories`)).json()) as { items: Array<{ id: string; fullName: string }> }
    const made = await owner.api.post(at, { headers, data: { name, repositoryIds: [repositories.items.find((one) => one.fullName === 'acme-dev/hello-world')!.id] } })
    expect(made.status(), await made.text()).toBe(201)
    const id = ((await made.json()) as { workspace: { id: string } }).workspace.id
    workspaceId = id
    await expect.poll(async () => ((await (await owner.api.get(`${at}/${id}`)).json()) as { workspace: { state: string } }).workspace.state, { timeout: 240_000, intervals: [1_000, 2_000] }).toBe('running')
    const page = await (await web.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage()
    await page.goto(`${STACK}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(OWNER_EMAIL)}&returnTo=%2F`)
    await trustedCheckout(page, owner.orgId, id)
    const setup = { slug: 'pi-api-key', credential: 'e2e-fake-model-key', baseUrl: FAKE_LLM_FOR_RUNNER, defaultModel: model, models: [model], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' } }
    expect(await runnerCall(page, owner.orgId, id, 'settings:setupLlmConnection', [setup])).toMatchObject({ success: true })
    const [space] = await runnerCall(page, owner.orgId, id, 'workspaces:get') as Array<{ id: string }>
    const chat = await runnerCall(page, owner.orgId, id, 'sessions:create', [space!.id, { permissionMode: 'ask', llmConnection: setup.slug, workingDirectory: 'none', name: 'Numbers for Monday' }]) as { id: string }

    const env = { ...stagingBrowser(profile.home, OWNER_EMAIL).env, NEXGILE_CLOUD_URL: STACK }
    const first = await launch({ env })
    await completeOnboardingWithFakeLlm(first.window, here)
    await openSettingsPage(first.window, 'Account')
    const section = first.window.getByTestId('cloud-section')
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${OWNER_EMAIL}`, { timeout: 120_000 })
    await section.getByTestId('local-folders-choose').click()
    await first.app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog }, [folder])
    await first.window.getByTestId('share-folders-add').click()
    const form = first.window.getByTestId('share-folders')
    const org = form.getByTestId('share-folders-organisation')
    if (await org.count() > 0) {
      await org.click()
      await first.window.getByRole('option', { name: 'Acme Dev' }).click()
    }
    await form.getByTestId('share-folders-folder').getByRole('combobox').click()
    await first.window.getByRole('option', { name: 'read and write' }).click()
    await form.getByRole('switch', { name: 'Chats may ask for commands' }).check()
    await form.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(section.getByTestId('local-folders-dot')).toHaveAttribute('data-line', 'open', { timeout: 30_000 })

    // From the phone
    const route = `${STACK}/o/acme-dev/agents/w/${id}?route=${encodeURIComponent(`allSessions/session/${chat.id}`)}`
    await page.goto(route)
    await says(page, 'Task table')
    await page.getByRole('button', { name: 'Yes', exact: true }).click({ timeout: 120_000 })
    await isDone(page, 'table')
    expect(heard.table![1]).toContain(TABLE)
    expect(readFileSync(join(folder, 'summary.md'), 'utf8')).toBe(SUMMARY)
    await says(page, 'Task count')
    const question = first.window.getByTestId('folder-question')
    await expect(question).toContainText('wc -l < budget.csv && ls', { timeout: 120_000 })
    await expect(question).toContainText('Your chat “Numbers for Monday” in the cloud asks for it.')
    await expect(page.getByText('A command waits for a yes at the computer', { exact: false })).toBeVisible()
    await picture(first.window, 'live-question')
    await picture(page, 'live-waits-phone')
    await expect(first.window.getByTestId('folder-question-yes')).toBeEnabled()
    await first.window.getByTestId('folder-question-yes').click()
    await isDone(page, 'count')
    await expect(page.getByText('A command waits for a yes at the computer', { exact: false })).toHaveCount(0)
    expect(heard.count!.join()).toMatch(/^It ended with 0\.[^\n]*\n3\nbudget\.csv\nsummary\.md$/)
    await expect(section.getByTestId('local-folders-last')).toContainText('Ran wc -l < budget.csv && ls for “Numbers for Monday”, just now.')
    await picture(first.window, 'live-card')
    await expectAccessible(first.window, '[data-testid="cloud-section"]')

    // The app is killed in the middle of a command: the chat hears it, nothing is done twice, and after the start it goes on
    await says(page, 'Task killed')
    await expect(first.window.getByTestId('folder-question-yes')).toBeEnabled({ timeout: 120_000 })
    await first.window.getByTestId('folder-question-yes').click()
    await expect.poll(() => existsSync(join(folder, 'kills.txt')), { timeout: 30_000 }).toBe(true)
    first.app.process().kill('SIGKILL')
    const second = await launch({ env })
    await isDone(page, 'killed')
    expect(heard.killed!.join()).toMatch(/It was begun, and then the app on the computer ended|The line to the computer broke/)
    await says(page, 'Task after')
    await isDone(page, 'after')
    expect(heard.after!.join()).toContain(SUMMARY)
    expect(readFileSync(join(folder, 'kills.txt'), 'utf8')).toBe('begun\n')

    // Stop on the phone, and the app says it
    await page.goto(`${STACK}/o/acme-dev/agents/computers`)
    await page.locator('[data-stop-computer]').first().click()
    await page.locator('[data-settings-dialog="stop-computer"]').getByRole('button', { name: 'Stop', exact: true }).click()
    await openSettingsPage(second.window, 'Account')
    await expect(second.window.getByTestId('cloud-section').getByTestId('local-folders-ended')).toHaveText('It was stopped in the web app.', { timeout: 30_000 })
    await page.goto(route)
    await says(page, 'Task stopped')
    await isDone(page, 'stopped')
    expect(heard.stopped!.join()).not.toContain('1540')
    expect(second.pageErrors).toEqual([])
  } finally {
    await fetch(`${FAKE_LLM}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
    if (before.rules) await owner.api.put(rules, { headers, data: { reach: before.rules.reach } }).catch(() => {})
    await Promise.all([here.close(), there.close(), web.close()])
    if (workspaceId) await owner.api.delete(`${at}/${workspaceId}`, { headers, data: { confirmName: name } }).catch(() => {})
    await owner.api.dispose()
  }
})
