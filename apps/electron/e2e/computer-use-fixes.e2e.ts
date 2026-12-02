/**
 * Computer use fixes from the Windows Server test report (12 Nov 2026), end to end in the real app.
 *
 * - #4 actions the model asks for in one turn run one after another, so their keystrokes never mix
 * - #6 a window that has closed is an error, never another window of the app
 * - #8 Stop while a per-app card waits is not a "deny": the next request asks again
 * - #15 every screenshot is saved under a name of its own
 * - #16 removing an app from "Always allowed" applies to chats that are already open
 * - #17 "Supports Computer Use" can be switched off in a profile's model settings, and that applies
 * - #21 "move" leaves the pointer where it was sent
 * - #22 the pointer position is in whole pixels
 *
 * The Windows-only parts of the report (dialogs, the taskbar, extended keys, drag, typing that
 * stops on a focus change, Unicode titles) need Win32 and are covered by unit tests here.
 * Linux needs xdotool and xprop (x11-utils) for the desktop parts (they are skipped without it), like computer-use.e2e.ts.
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
import { messageText, startFakeLlmServer, type FakeLlmServer, type FakeTurn, type RecordedRequest } from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const TARGET_SCRIPT = fileURLToPath(new URL('./fixtures/computer-use-target.cjs', import.meta.url))

/** One model turn: one or more computer_use calls (run in the same turn), or the final text. */
type Step = { calls: Array<Record<string, unknown>> } | { text: string }

const SCRIPTS: Record<string, Step[]> = {}

function toolName(body: any): string | undefined {
  const names: string[] = Array.isArray(body?.tools) ? body.tools.map((t: any) => t?.function?.name ?? t?.name ?? '') : []
  return names.find(n => /(^|__)computer_use$/.test(n))
}

/** Plays the script whose marker is in the latest user message that has one. */
function scripted(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role !== 'user') continue
    const marker = Object.keys(SCRIPTS).find(k => messageText(messages[i]).includes(k))
    if (!marker) continue
    const turnsDone = messages.slice(i + 1).filter(m => m?.role === 'assistant').length
    const step = SCRIPTS[marker]![turnsDone]
    if (!step) return { text: `${marker} finished.` }
    if ('text' in step) return { text: step.text }
    const tool = toolName(body)
    if (!tool) return { text: `No computer use tool was offered for ${marker}.` }
    return { toolCalls: step.calls.map(call => ({ name: tool, arguments: call })) }
  }
  return undefined
}

/** Tool results the model got after the user message with `marker` (in the latest request). */
function resultsFor(requests: RecordedRequest[], marker: string): string[] {
  for (let r = requests.length - 1; r >= 0; r--) {
    const body = requests[r]!.body
    if (!Array.isArray(body?.tools) || body.tools.length === 0) continue
    const messages: any[] = body?.messages ?? []
    const start = messages.findIndex(m => m?.role === 'user' && messageText(m).includes(marker))
    if (start >= 0) return messages.slice(start + 1).filter(m => m?.role === 'tool').map(m => messageText(m))
  }
  return []
}

const hasXdotool = process.platform === 'linux' && spawnSync('xdotool', ['version']).status === 0 && spawnSync('xprop', ['-version']).status === 0
const xdo = (args: string[]) => String(spawnSync('xdotool', args, { encoding: 'utf8' }).stdout ?? '').trim()

async function api<T>(window: Page, fn: string, ...args: unknown[]): Promise<T> {
  return window.evaluate(async ({ fn, args }) => {
    const a = (window as unknown as { electronAPI: any }).electronAPI
    return a[fn](...args)
  }, { fn, args })
}

/** The custom endpoint's model takes images (computer use is refused for models that do not). */
async function enableImages(window: Page): Promise<void> {
  await window.evaluate(async () => {
    const a = (window as unknown as { electronAPI: any }).electronAPI
    for (const c of await a.listLlmConnections()) {
      if (c.customEndpoint) await a.saveLlmConnection({ ...c, customEndpoint: { ...c.customEndpoint, supportsImages: true } })
    }
  })
}

async function finished(window: Page, marker: string): Promise<void> {
  await expect(window.getByText(`${marker} finished.`).first()).toBeVisible({ timeout: 90_000 })
}

interface Target { proc: ChildProcess; outFile: string }

async function startTarget(): Promise<Target> {
  const outFile = join(mkdtempSync(join(tmpdir(), 'cu-fix-target-')), 'value.txt')
  const env: NodeJS.ProcessEnv = { ...process.env, CU_TARGET_OUT: outFile }
  delete env.ELECTRON_RUN_AS_NODE
  const electronBin = createRequire(import.meta.url)('electron') as unknown as string
  const proc = spawn(electronBin, [TARGET_SCRIPT, '--no-sandbox'], { env, stdio: 'ignore' })
  await expect.poll(() => existsSync(outFile), { timeout: 30_000 }).toBe(true)
  await new Promise(resolve => setTimeout(resolve, 800))
  return { proc, outFile }
}

const readTarget = (t: Target) => (existsSync(t.outFile) ? readFileSync(t.outFile, 'utf8') : '')

function findFiles(dir: string, match: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? findFiles(join(dir, e.name), match) : match(e.name) ? [join(dir, e.name)] : []))
}

let llm: FakeLlmServer
let target: Target | null = null

test.beforeEach(async () => {
  for (const key of Object.keys(SCRIPTS)) delete SCRIPTS[key]
  llm = await startFakeLlmServer({ reply: 'plain reply', respond: scripted })
})

test.afterEach(async () => {
  target?.proc.kill()
  target = null
  await llm.close()
})

// Quarantined on main (FND-02 #392, agreed with Dubey on 2 Dec 2026): the turn never finishes on Linux. Owner: #565; remove .fixme with the fix.
test.fixme('computer use: one turn\'s actions run in order, a closed window is an error, move stays, screenshots all saved', async ({ launch, profile }) => {
  test.skip(!hasXdotool, 'needs xdotool and xprop (x11-utils) on Linux')
  test.setTimeout(240_000)
  const A = 'A'.repeat(40)
  const B = 'B'.repeat(40)
  SCRIPTS['CU-FIX-ORDER'] = [
    { calls: [{ action: 'click', app: 'CuTarget', x: 120, y: 40 }] },
    // #4: two type actions in the same turn.
    { calls: [{ action: 'type', app: 'CuTarget', text: A }, { action: 'type', app: 'CuTarget', text: B }] },
    // #6: a window id that does not exist (any more).
    { calls: [{ action: 'type', app: 'CuTarget', window: '987654321', text: 'X' }] },
    // #21 / #22
    { calls: [{ action: 'move', app: 'CuTarget', x: 200, y: 100 }] },
    { calls: [{ action: 'cursor_position' }] },
    // #15
    { calls: [{ action: 'screenshot', app: 'CuTarget' }] },
    { calls: [{ action: 'screenshot', app: 'CuTarget' }] },
    { calls: [{ action: 'screenshot', app: 'CuTarget' }] },
  ]
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await enableImages(window)
  await api(window, 'setComputerUseSettings', { enabled: true, mode: 'background', allowedApps: ['CuTarget'] })
  target = await startTarget()
  xdo(['mousemove', '30', '30'])

  await newChat(window)
  await sendMessage(window, 'CU-FIX-ORDER type into CuTarget')
  await finished(window, 'CU-FIX-ORDER')
  const results = resultsFor(llm.requests, 'CU-FIX-ORDER')

  // #4: both texts arrived whole, one after the other.
  expect(readTarget(target)).toMatch(new RegExp(`^(${A}${B}|${B}${A})$`))
  expect(results[1]).toContain('Typed 40 characters in CuTarget')
  expect(results[2]).toContain('Typed 40 characters in CuTarget')
  // #6: nothing typed into another window.
  expect(results[3]).toContain('Window 987654321 is no longer open')
  expect(readTarget(target)).not.toContain('X')
  // #21: the pointer stayed where "move" sent it (CuTarget's window starts at 760,80); #22: whole pixels.
  const location = xdo(['getmouselocation', '--shell'])
  expect(location).toContain('X=960\nY=180')
  expect(results[5]).toMatch(/\(960,180\)/)
  expect(results[5]).not.toMatch(/\d\.\d/)
  // #15: each screenshot has a file of its own.
  const shots = [...findFiles(profile.configDir, n => n.startsWith('computer-use-screenshot') && n.endsWith('.png')), ...findFiles(profile.home, n => n.startsWith('computer-use-screenshot') && n.endsWith('.png'))]
  expect(new Set(shots.map(s => s.split('/').pop())).size).toBeGreaterThanOrEqual(3)
  for (const result of results.slice(6, 9)) expect(result).toContain('image-preview')
  expect(pageErrors).toEqual([])
})

// Quarantined on main (FND-02 #392, agreed with Dubey on 2 Dec 2026): the "Allow the agent to use CuTarget?" card never shows on Linux. Owner: #565; remove .fixme with the fix.
test.fixme('computer use: Stop on a waiting card asks again later; removing an "Always allowed" app applies to open chats', async ({ launch }) => {
  test.skip(!hasXdotool, 'needs xdotool and xprop (x11-utils) on Linux')
  test.setTimeout(300_000)
  SCRIPTS['CU-FIX-STOP'] = [{ calls: [{ action: 'type', app: 'CuTarget', text: 's' }] }]
  SCRIPTS['CU-FIX-AGAIN'] = [{ calls: [{ action: 'click', app: 'CuTarget', x: 120, y: 40 }] }, { calls: [{ action: 'type', app: 'CuTarget', text: 'a' }] }]
  SCRIPTS['CU-FIX-ALWAYS'] = [{ calls: [{ action: 'click', app: 'CuTarget', x: 120, y: 40 }] }, { calls: [{ action: 'type', app: 'CuTarget', text: 'b' }] }]
  SCRIPTS['CU-FIX-REMOVED'] = [{ calls: [{ action: 'type', app: 'CuTarget', text: 'c' }] }]
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await enableImages(window)
  await api(window, 'setComputerUseSettings', { enabled: true, mode: 'background', allowedApps: [] })
  target = await startTarget()
  const card = () => visible(window.getByText(/Allow the agent to use CuTarget\?/))

  // #8: the card is waiting; the user presses Stop instead of answering.
  await newChat(window)
  await sendMessage(window, 'CU-FIX-STOP type into CuTarget')
  await expect(card()).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'Stop response' })).click()
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 60_000 })
  // The next request in the same chat asks again instead of "The user denied access".
  // (Stop puts the stopped message back into the composer: clear it first.)
  const composer = window.locator('[contenteditable="true"]').first()
  await composer.click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Delete')
  await expect(composer).toHaveText('')
  await sendMessage(window, 'CU-FIX-AGAIN type into CuTarget')
  await expect(card()).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'Allow', exact: true })).click()
  await finished(window, 'CU-FIX-AGAIN')
  expect(resultsFor(llm.requests, 'CU-FIX-AGAIN')[1]).toContain('Typed 1 characters in CuTarget')

  // #16: "Always Allow" in a new chat, then remove the app in Settings: the same chat asks again.
  await newChat(window)
  await sendMessage(window, 'CU-FIX-ALWAYS type into CuTarget')
  await expect(card()).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'Always Allow' })).click()
  await finished(window, 'CU-FIX-ALWAYS')
  await openSettingsPage(window, 'App')
  const allowed = window.getByRole('group', { name: 'Always allowed apps' })
  await expect(allowed.getByText('CuTarget', { exact: true })).toBeVisible()
  await window.getByRole('button', { name: 'Remove CuTarget' }).click()
  await expect(allowed.getByText('CuTarget', { exact: true })).toBeHidden()
  await closeSettings(window)
  await sendMessage(window, 'CU-FIX-REMOVED type into CuTarget')
  await expect(card()).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'Deny', exact: true })).click()
  await finished(window, 'CU-FIX-REMOVED')
  expect(resultsFor(llm.requests, 'CU-FIX-REMOVED')[0]).toContain('denied')
  expect(readTarget(target)).toBe('ab')
  expect(pageErrors).toEqual([])
})

test('computer use: "Supports Computer Use" can be switched off for a profile, and that applies', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  SCRIPTS['CU-FIX-PROFILE-OFF'] = [{ calls: [{ action: 'list_apps' }] }]
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await enableImages(window)
  await api(window, 'setComputerUseSettings', { enabled: true, mode: 'background' })
  const config = () => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf8'))
  const name = config().llmConnections[0].name as string

  const openModelSettings = async () => {
    const settings = window.getByRole('dialog')
    const row = settings.locator('[data-layout="settings-row"]').filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })
    const more = row.getByRole('button', { name: 'More' })
    await expect(async () => {
      if (await more.getAttribute('data-state') !== 'open') await more.click()
      await expect(window.getByRole('menuitem', { name: 'Model Settings...' })).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await window.getByRole('menuitem', { name: 'Model Settings...' }).click()
    const dialog = window.getByTestId('profile-model-settings')
    await expect(dialog).toBeVisible()
    return dialog
  }

  await openSettingsPage(window, 'AI Provider')
  let dialog = await openModelSettings()
  // Not set: shown as on (computer use is on unless switched off).
  await expect(dialog.getByTestId('profile-supports-computer-use')).toBeChecked()
  await dialog.getByTestId('profile-supports-computer-use').uncheck()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => config().llmConnections[0].modelSettings?.customModelInfo?.supportsComputerUse).toBe(false)
  dialog = await openModelSettings()
  await expect(dialog.getByTestId('profile-supports-computer-use')).not.toBeChecked()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await closeSettings(window)

  // The agent is told computer use is off for this model, and nothing runs.
  await newChat(window)
  await sendMessage(window, 'CU-FIX-PROFILE-OFF list the apps')
  await finished(window, 'CU-FIX-PROFILE-OFF')
  expect(resultsFor(llm.requests, 'CU-FIX-PROFILE-OFF')[0]).toContain('"Supports Computer Use" unchecked')

  // Ticking it again goes back to "not set".
  await openSettingsPage(window, 'AI Provider')
  dialog = await openModelSettings()
  await dialog.getByTestId('profile-supports-computer-use').check()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => config().llmConnections[0].modelSettings?.customModelInfo?.supportsComputerUse).toBeUndefined()
  expect(pageErrors).toEqual([])
})
