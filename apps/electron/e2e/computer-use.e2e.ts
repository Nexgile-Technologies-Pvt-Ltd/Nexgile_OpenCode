/**
 * Computer use (issue #73): the agent operates a desktop app by screen.
 *
 * Gap-analysis rows covered:
 * - CW-47 the agent operates desktop apps through screen capture and input control
 * - CW-48 background-window mode and a "Full control" option
 * - CW-49 per-app permission prompts, an app blocklist, screenshots in the transcript
 * - CW-50 order of preference: connectors, then the app the user names, the built-in browser for websites
 * - CU-08 a model that cannot see images is refused instead of working blind
 * - CU-11 Settings says whether computer use can work on this machine
 * - CU-16 an app can be added to "Always allowed apps" in Settings
 *
 * A scripted fake model drives the agent's `computer_use` calls against a tiny desktop app
 * (fixtures/computer-use-target.cjs) whose text field reports what was typed into it.
 *
 * Platforms: Linux needs xdotool and xprop (x11-utils; without them the desktop part is skipped). Windows uses Win32 input. macOS requires the
 * user to grant Accessibility and Screen Recording, which CI runners cannot do, so there the
 * desktop part runs only with NEXGILE_E2E_COMPUTER_USE=1 on a prepared machine.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const MODEL = 'fake-model'
const TYPED = 'hello from the agent'
const OPERATE_PROMPT = 'Please type a greeting into CuTarget'
const PLAIN_PROMPT = 'Say hello please'
const BLIND_PROMPT = 'Please list the apps without images'
const TARGET_SCRIPT = fileURLToPath(new URL('./fixtures/computer-use-target.cjs', import.meta.url))

function canDriveDesktop(): { ok: boolean; reason: string } {
  if (process.platform === 'linux') {
    const ok = spawnSync('xdotool', ['version']).status === 0 && spawnSync('xprop', ['-version']).status === 0
    return { ok, reason: 'xdotool or xprop (x11-utils) is not installed' }
  }
  if (process.platform === 'darwin') {
    return { ok: process.env.NEXGILE_E2E_COMPUTER_USE === '1', reason: 'macOS needs Accessibility and Screen Recording granted (set NEXGILE_E2E_COMPUTER_USE=1 on a prepared machine)' }
  }
  return { ok: true, reason: '' }
}

/** Messages after the user message that contains `marker` (the scripted conversation so far). */
function messagesAfter(body: any, marker: string): any[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const text = (m: any) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
  const start = messages.findIndex(m => m?.role === 'user' && text(m).includes(marker))
  return start < 0 ? [] : messages.slice(start + 1)
}

/** The agent's steps: list apps, look, click the field, type, then try a blocked app. */
function scriptedAgent(body: any): FakeTurn | undefined {
  // CU-08: a model without image input asks for the app list once, then reports.
  if (Array.isArray(body?.tools) && body.tools.length > 0 && JSON.stringify(body?.messages ?? []).includes(BLIND_PROMPT)) {
    const tool = computerUseToolName(body)
    if (!tool) return { text: 'No computer use tool was offered.' }
    const done = messagesAfter(body, BLIND_PROMPT).filter(m => m?.role === 'tool').length
    return done === 0 ? { toolCalls: [{ name: tool, arguments: { action: 'list_apps' } }] } : { text: 'Reported the blind refusal.' }
  }
  const after = messagesAfter(body, OPERATE_PROMPT)
  const lastUser = [...(body?.messages ?? [])].reverse().find((m: any) => m?.role === 'user')
  const lastUserText = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '')
  if (!lastUserText.includes(OPERATE_PROMPT) && after.length === 0) return undefined
  // Requests without tools (e.g. the session title) get the fixed reply.
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const tool = computerUseToolName(body)
  if (!tool) return { text: 'No computer use tool was offered.' }
  const steps: FakeTurn[] = [
    { toolCalls: [{ name: tool, arguments: { action: 'list_apps' } }] },
    { toolCalls: [{ name: tool, arguments: { action: 'screenshot', app: 'CuTarget' } }] },
    { toolCalls: [{ name: tool, arguments: { action: 'click', app: 'CuTarget', x: 120, y: 40 } }] },
    { toolCalls: [{ name: tool, arguments: { action: 'type', app: 'CuTarget', text: TYPED } }] },
    { toolCalls: [{ name: tool, arguments: { action: 'screenshot', app: '1Password' } }] },
    { text: 'Typed the greeting into CuTarget.' },
  ]
  const done = after.filter(m => m?.role === 'tool').length
  return steps[Math.min(done, steps.length - 1)]
}

function toolResults(llm: FakeLlmServer): string[] {
  const last = [...llm.requests].reverse().find(r => r.body?.stream === true && messagesAfter(r.body, OPERATE_PROMPT).length > 0)
  return messagesAfter(last?.body, OPERATE_PROMPT)
    .filter(m => m?.role === 'tool')
    .map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
}

/** The name the agent offers the computer use tool under (e.g. `mcp__session__computer_use`), if any. */
function computerUseToolName(body: any): string | undefined {
  const names: string[] = Array.isArray(body?.tools) ? body.tools.map((t: any) => t?.function?.name ?? t?.name ?? '') : []
  return names.find(name => /(^|__)computer_use$/.test(name))
}

const offersComputerUse = (body: any) => computerUseToolName(body) !== undefined

/** The agent's first model request for `prompt` (it carries tools; e.g. title generation does not). */
const agentRequest = (llm: FakeLlmServer, prompt: string) =>
  llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && JSON.stringify(r.body).includes(prompt))

async function openAppSettings(window: Page): Promise<void> {
  await openSettingsPage(window, 'App')
  await expect(window.getByRole('heading', { name: 'Computer use' })).toBeVisible()
}

let llm: FakeLlmServer
let target: ChildProcess | null = null

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello from the fake model.', model: MODEL, respond: scriptedAgent })
})

test.afterEach(async () => {
  target?.kill()
  target = null
  await llm.close()
})

test('computer use: settings, order of preference, per-app prompt, blocklist and a real desktop app', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  // CW-50: off by default, so the agent is not even offered the screen.
  await sendMessage(window, PLAIN_PROMPT)
  await expect(window.getByText('Hello from the fake model.').first()).toBeVisible({ timeout: 90_000 })
  const offRequest = agentRequest(llm, PLAIN_PROMPT)
  expect(offRequest).toBeDefined()
  expect(offersComputerUse(offRequest!.body)).toBe(false)

  // CW-48 / CW-49: turn it on in Settings > App; background windows is the default mode,
  // Full control is the other option; sensitive apps are blocked by default and the user can block more.
  await openAppSettings(window)
  await window.getByRole('switch', { name: 'Let the agent use apps' }).click()
  const background = window.getByRole('radio', { name: /Background windows/ })
  const full = window.getByRole('radio', { name: /Full control/ })
  await expect(background).toHaveAttribute('aria-checked', 'true')
  await full.click()
  await expect(full).toHaveAttribute('aria-checked', 'true')
  await background.click()
  await expect(background).toHaveAttribute('aria-checked', 'true')
  const blocked = window.getByRole('group', { name: 'Blocked apps' })
  await expect(blocked.getByText('1Password', { exact: true })).toBeVisible()
  await window.getByPlaceholder('App name, for example Messages').fill('Secret Diary')
  await window.getByRole('button', { name: 'Block app' }).click()
  await expect(blocked.getByText('Secret Diary', { exact: true })).toBeVisible()
  await window.getByRole('button', { name: 'Remove Secret Diary' }).click()
  await expect(blocked.getByText('Secret Diary', { exact: true })).toBeHidden()
  // CU-16: an app can be allowed from Settings too, and removed again.
  const allowed = window.getByRole('group', { name: 'Always allowed apps' })
  await window.getByPlaceholder('App name, for example Calculator').fill('Calculator')
  await window.getByRole('button', { name: 'Allow app' }).click()
  await expect(allowed.getByText('Calculator', { exact: true })).toBeVisible()
  await window.getByRole('button', { name: 'Remove Calculator' }).click()
  await expect(allowed.getByText('Calculator', { exact: true })).toBeHidden()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf8')).computerUse)
    .toMatchObject({ enabled: true, mode: 'background' })
  await closeSettings(window)

  const desktop = canDriveDesktop()
  // CU-11: Settings says whether computer use can work here.
  if (desktop.ok) {
    await openAppSettings(window)
    await expect(window.getByTestId('computer-use-status')).toContainText('Computer use can work on this computer.')
    await closeSettings(window)
  }
  if (!desktop.ok) {
    test.info().annotations.push({ type: 'skipped-part', description: `desktop control: ${desktop.reason}` })
    expect(pageErrors).toEqual([])
    return
  }

  // A real desktop app for the agent to operate.
  const outDir = mkdtempSync(join(tmpdir(), 'cu-target-'))
  const outFile = join(outDir, 'value.txt')
  const electronBin = createRequire(import.meta.url)('electron') as unknown as string
  const targetArgs = [TARGET_SCRIPT, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
  const targetEnv: NodeJS.ProcessEnv = { ...process.env, CU_TARGET_OUT: outFile }
  delete targetEnv.ELECTRON_RUN_AS_NODE
  target = spawn(electronBin, targetArgs, { env: targetEnv, stdio: 'ignore' })
  await expect.poll(() => existsSync(outFile), { timeout: 30_000 }).toBe(true)

  // CU-08: the custom endpoint's model does not take images yet, so computer use is refused, not run blind.
  await newChat(window)
  await sendMessage(window, BLIND_PROMPT)
  await expect(window.getByText('Reported the blind refusal.').first()).toBeVisible({ timeout: 90_000 })
  const blindRequest = [...llm.requests].reverse().find(r => r.body?.stream === true && messagesAfter(r.body, BLIND_PROMPT).some(m => m?.role === 'tool'))
  const blindResult = messagesAfter(blindRequest?.body, BLIND_PROMPT).find(m => m?.role === 'tool')
  expect(JSON.stringify(blindResult?.content ?? '')).toContain('cannot see images')

  // The model sees images: turn image input on in the composer's model picker.
  await window.getByRole('button', { name: new RegExp(`^${MODEL}`) }).first().click()
  await window.getByRole('button', { name: 'Image input disabled — click to enable' }).first().click({ force: true })
  await expect(window.getByRole('button', { name: 'Image input enabled' }).first()).toBeVisible()
  await window.keyboard.press('Escape')

  // CW-47: the agent lists apps, asks to use CuTarget (per-app prompt), looks at it, clicks and types.
  await newChat(window)
  await sendMessage(window, OPERATE_PROMPT)
  await expect(visible(window.getByText(/Allow the agent to use (CuTarget|electron)\?/i))).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'Always Allow' })).click()

  await expect(window.getByText('Typed the greeting into CuTarget.').first()).toBeVisible({ timeout: 90_000 })
  await expect.poll(() => readFileSync(outFile, 'utf8'), { timeout: 15_000 }).toBe(TYPED)

  // CW-50: with computer use on, the tool is offered and the prompt states the order of preference.
  const onRequest = agentRequest(llm, OPERATE_PROMPT)
  expect(offersComputerUse(onRequest!.body)).toBe(true)
  const onBody = JSON.stringify(onRequest!.body)
  expect(onBody).toContain('Connectors (sources) first')
  expect(onBody).toContain('The app the user names')

  const results = toolResults(llm)
  expect(results[0]).toMatch(/CuTarget|electron/)
  expect(results[0]).toMatch(/(CuTarget|electron) \[asks the user first\]/) // list_apps says which apps need the per-app prompt…
  expect(results[1]).toContain('Screenshot of')
  expect(results[3]).toContain(`Typed ${TYPED.length} characters`)
  // …and a blocked app is refused without asking the user (CW-49).
  expect(results[4]).toContain('blocklist')

  // CW-49: screenshots are saved with the session and shown in the transcript.
  const isScreenshot = (name: string) => name.startsWith('computer-use-screenshot') && name.endsWith('.png')
  const screenshots = [...findFiles(profile.configDir, isScreenshot), ...findFiles(profile.home, isScreenshot)]
  expect(screenshots.length).toBeGreaterThan(0)
  // The turn's steps open from its work log row, which says what they did ("Used 5 tools", with a
  // "1 failed" chip for the blocked app), as Claude Code words it (work-log-summary.ts).
  await visible(window.getByRole('button', { name: /^Used 5 tools\b/ })).click()
  await expect(window.getByRole('img', { name: 'Computer use screenshot' }).first()).toBeVisible({ timeout: 30_000 })

  // "Always Allow" saved the app in Settings.
  await openAppSettings(window)
  await expect(window.getByRole('group', { name: 'Always allowed apps' }).getByText(/CuTarget|electron/i)).toBeVisible()

  expect(pageErrors).toEqual([])
})

function findFiles(dir: string, match: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...findFiles(path, match))
    else if (match(entry.name)) out.push(path)
  }
  return out
}
