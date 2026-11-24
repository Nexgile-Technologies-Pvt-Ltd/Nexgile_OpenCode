/**
 * The app artifact type (ART-65, #307), with a scripted model.
 *
 * - Settings → Creations lists App, marked Beta, with a name and a description; axe finds nothing
 *   serious in light or dark.
 * - Turning App off goes through Types allowed: config.json keeps `typesOff: ['app']`, the next
 *   chat's prompt lists the types turned on without `app`, and `create_artifact { type: 'app' }`
 *   is refused naming the setting.
 * - Turned on again, the type exists but is not made yet: `create_artifact { type: 'app' }` with
 *   content is refused with "The app type is not available yet", and nothing is written.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import {
  lastMessageRole,
  lastUserText,
  offeredToolName,
  startFakeLlmServer,
  systemPromptText,
  toolResultTexts,
  type FakeLlmServer,
  type FakeTurn,
} from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { setAppTheme } from './support/artifacts'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const APP_SOURCE = "import { useState } from 'react'\nexport default function App() {\n  const [n, setN] = useState(0)\n  return <button onClick={() => setN(n + 1)}>Clicked {n} times</button>\n}\n"

let llm: FakeLlmServer

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const text = lastUserText(body)
  if (lastMessageRole(body) === 'tool') return { content: `Result: ${toolResultTexts(body).at(-1)?.slice(0, 400) ?? ''}` }
  if (lastMessageRole(body) !== 'user') return undefined
  const create = offeredToolName(body, /create_artifact$/)
  if ((text.includes('APP_OFF') || text.includes('APP_ON')) && create) {
    return { toolCalls: [{ name: create, arguments: { type: 'app', name: 'Click counter', description: 'A counter that counts clicks.', icon: 'app', content: APP_SOURCE } }] }
  }
  return { content: 'Noted.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: any[]) => Promise<any>>

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const turnRequests = (marker: string) => llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length && lastUserText(r.body).includes(marker))
const appSwitch = (window: Page) => window.getByTestId('artifacts-type-app').getByRole('switch')

async function artifactCount(window: Page): Promise<number> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return (await api.listArtifacts(workspace.id)).length
  })
}

test('the App type: Beta in Settings, turned off through Types allowed, and refused as not available yet (ART-65)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  // Settings → Creations lists App, Beta, on by default
  await setAppTheme(app, window, 'light')
  await openSettingsPage(window, 'Creations')
  const row = window.getByTestId('artifacts-type-app')
  await expect(row).toBeVisible()
  await expect(row).toContainText('App')
  await expect(row).toContainText('Beta')
  await expect(row).toContainText('Interactive React apps with state and several views')
  await expect(row).toHaveAttribute('data-checked', 'true')
  await expect(appSwitch(window)).toHaveAccessibleName(/^App/)
  await row.scrollIntoViewIfNeeded()
  const light = (await scanAccessibility(window, '[role="dialog"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(light, formatViolations(light)).toEqual([])
  await screenshot(window, 'art65-settings-app-light')

  // Turned off from the keyboard: the person's Types allowed
  await appSwitch(window).focus()
  await window.keyboard.press('Space')
  await expect(row).toHaveAttribute('data-checked', 'false')
  await closeSettings(window)
  const stored = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).artifacts
  expect(stored.typesOff).toEqual(['app'])

  // The next chat may not make one: the prompt leaves it out and the tool refuses it
  await startNewSession(window)
  await sendPrompt(window, 'make a click counter APP_OFF')
  await expect.poll(() => turnRequests('APP_OFF').length, { timeout: 60_000 }).toBeGreaterThan(1)
  const system = systemPromptText(turnRequests('APP_OFF')[0]!.body)
  expect(system).toContain('Only these artifact types are turned on in Settings → Artifacts → Types allowed:')
  expect(system).toContain('`html`')
  expect(system).not.toContain('`app`')
  const refused = toolResultTexts(turnRequests('APP_OFF').at(-1)!.body).at(-1) ?? ''
  expect(refused).toContain('Settings → Artifacts → Types allowed')
  expect(await artifactCount(window)).toBe(0)

  // On again: the type exists, but nothing is made until its compiler lands
  await openSettingsPage(window, 'Creations')
  await appSwitch(window).click()
  await expect(row).toHaveAttribute('data-checked', 'true')
  await closeSettings(window)
  await startNewSession(window)
  await sendPrompt(window, 'make a click counter APP_ON')
  await expect.poll(() => turnRequests('APP_ON').length, { timeout: 60_000 }).toBeGreaterThan(1)
  const notYet = toolResultTexts(turnRequests('APP_ON').at(-1)!.body).at(-1) ?? ''
  expect(notYet).toContain('The app type is not available yet')
  expect(await artifactCount(window)).toBe(0)

  // The settings page in dark
  await setAppTheme(app, window, 'dark')
  await openSettingsPage(window, 'Creations')
  await window.getByTestId('artifacts-type-app').scrollIntoViewIfNeeded()
  const dark = (await scanAccessibility(window, '[role="dialog"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(dark, formatViolations(dark)).toEqual([])
  await screenshot(window, 'art65-settings-app-dark')
  await closeSettings(window)
  expect(pageErrors).toEqual([])
})
