/**
 * ART-18 (#251): SVG and Mermaid artifacts in the viewer.
 *
 * - An SVG with `<script>` and `onload` draws with both removed, in a frame with no scripts:
 *   no dialog, no console error, and a note says what was removed. Fit and 100% zoom.
 * - `create_artifact` with Mermaid that does not parse returns the parser's error to the agent
 *   and stores nothing; a valid diagram is stored. An old version that does not parse shows
 *   the error and its source.
 * - The diagram has a Source switch; SVG and Mermaid follow the artifact's theme switch, pass
 *   axe and match their baselines in light and dark.
 *
 * The `html` type (pages as artifacts, ART-10 #243) is covered once it lands.
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { enterWithoutConnection } from './support/setup'
import { formatViolations, scanAccessibility } from './support/axe'

type Api = Record<string, (...args: any[]) => Promise<any>>

const HOSTILE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120" onload="alert('onload')">
  <script>alert('script')</script>
  <title>Logo concept</title>
  <rect x="8" y="8" width="224" height="104" rx="16" fill="none" stroke="currentColor" stroke-width="4"/>
  <circle cx="60" cy="60" r="28" fill="#0b6b63" onclick="alert('click')"/>
  <text x="104" y="68" font-size="24" fill="currentColor">Harbor</text>
</svg>`

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120">
  <title>Harbor logo</title>
  <rect x="8" y="8" width="224" height="104" rx="16" fill="none" stroke="currentColor" stroke-width="4"/>
  <circle cx="60" cy="60" r="28" fill="#0b6b63"/>
  <text x="104" y="68" font-size="24" fill="currentColor">Harbor</text>
</svg>`

const LOGIN_FLOW = 'flowchart LR\n  A[Sign in] --> B{Face ID?}\n  B -->|yes| C[Balances]\n  B -->|no| D[PIN] --> C'
const BAD_FLOW = 'loginflow\n  A --> B'

/** The app's own UI fonts, linked by its index.html. */
const APP_FONT_STYLESHEET = 'https://fonts.googleapis.com/css2?family=Inter:opsz'

let llm: FakeLlmServer

function respond(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done with the diagram.' }
  if (last?.role !== 'user') return undefined
  const text = lastUserText(body)
  const create = (content: string) => ({ toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'mermaid', name: 'Login flow diagram', description: 'The login flow.', icon: 'flow', content } }] })
  if (text.includes('ART18_BAD')) return create(BAD_FLOW)
  if (text.includes('ART18_GOOD')) return create(LOGIN_FLOW)
  return undefined
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello from the fake model.', respond })
})

test.afterEach(async () => {
  await llm.close()
})

async function workspaceId(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return workspace.id
  })
}

async function seed(window: Page, ws: string, input: { type: string; name: string; content: string }): Promise<string> {
  return window.evaluate(async ({ ws, input }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, { ...input, description: `A seeded ${input.type} artifact.`, icon: 'page' })
    return created.id
  }, { ws, input })
}

const listArtifacts = (window: Page, ws: string) =>
  window.evaluate((ws) => (globalThis as unknown as { electronAPI: Api }).electronAPI.listArtifacts(ws), ws) as Promise<Array<{ id: string; type: string; name: string }>>

async function openArtifact(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

/** Switches the artifact's own theme (the viewer's light/dark button). */
async function showIn(window: Page, theme: 'light' | 'dark'): Promise<void> {
  const button = window.getByRole('button', { name: theme === 'dark' ? 'Show in dark' : 'Show in light' })
  if (await button.isVisible()) await button.click()
  await expect(window.getByTestId('artifact-content').locator(`[data-art-theme="${theme}"]`).first()).toBeAttached()
}

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('ART-18: an SVG with a script and onload draws with both removed, with no dialog and no console error', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  const dialogs: string[] = []
  const consoleErrors: string[] = []
  window.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss() })
  window.on('console', message => {
    // The app's own UI font stylesheet (index.html) cannot load where the network is blocked; that is not the picture's
    if (message.type() === 'error' && !message.location().url.startsWith(APP_FONT_STYLESHEET)) consoleErrors.push(`${message.text()} ${message.location().url}`)
  })
  const requested: string[] = []
  window.on('request', request => requested.push(request.url()))
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, { type: 'svg', name: 'Logo concept sketch', content: HOSTILE_SVG })
  await openArtifact(window, id)

  const content = window.getByTestId('artifact-content')
  const svg = content.locator('[data-artifact-svg]')
  await expect(svg).toHaveAttribute('data-state', 'ready')
  const frame = svg.locator('iframe')
  await expect(frame).toHaveAttribute('sandbox', '')
  const srcdoc = (await frame.getAttribute('srcdoc')) ?? ''
  expect(srcdoc).toContain('Harbor')
  expect(srcdoc).not.toMatch(/<script/i)
  expect(srcdoc).not.toMatch(/\son[a-z]+\s*=/i)
  await expect(content.getByText('Scripts, event handlers and outside links were removed from this picture.')).toBeVisible()
  // The picture is drawn inside the frame
  await expect(window.frameLocator('[data-artifact-svg] iframe').locator('svg text')).toHaveText('Harbor')

  // Fit fills the well's width; 100% draws it at its own size
  await window.getByRole('button', { name: '100%', exact: true }).click()
  await expect(svg).toHaveAttribute('data-zoom', '1')
  await expect(frame).toHaveAttribute('width', '240')
  await window.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(svg).toHaveAttribute('data-zoom', 'fit')
  expect(Number(await frame.getAttribute('width'))).toBeGreaterThan(240)

  await window.waitForTimeout(500)
  await screenshot(window, 'art18-svg-cleaned')
  expect(dialogs).toEqual([])
  expect(consoleErrors).toEqual([])
  // Nothing the picture names was fetched
  expect(requested.filter(url => /^https?:/.test(url) && !url.startsWith(APP_FONT_STYLESHEET))).toEqual([])
  expect(pageErrors).toEqual([])
})

test('ART-18: create_artifact refuses Mermaid that does not parse and stores nothing; a valid diagram is stored', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const ws = await workspaceId(window)

  await sendPrompt(window, 'Draw our login flow ART18_BAD')
  await expect(transcriptMessage(window, 'Done with the diagram.')).toBeVisible({ timeout: 90_000 })
  const refused = toolResultTexts(llm.requests.filter(r => toolResultTexts(r.body).length > 0).at(-1)?.body).at(-1) ?? ''
  expect(refused).toContain('The Mermaid diagram does not parse')
  expect(refused).toContain('mermaid_validate')
  expect(await listArtifacts(window, ws)).toEqual([])

  await sendPrompt(window, 'Try again ART18_GOOD')
  await expect.poll(async () => (await listArtifacts(window, ws)).map(a => [a.type, a.name]), { timeout: 90_000 }).toEqual([['mermaid', 'Login flow diagram']])
  expect(pageErrors).toEqual([])
})

test('ART-18: a stored version that does not parse shows the error and its source', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  // Stored straight in the store (as an older or imported version would be), past the tool's check
  const id = await seed(window, ws, { type: 'mermaid', name: 'Old login flow', content: BAD_FLOW })
  await openArtifact(window, id)
  const error = window.getByTestId('artifact-content').locator('[data-mermaid-error]')
  await expect(error).toBeVisible({ timeout: 10_000 })
  await expect(error).toContainText('This diagram has an error and could not be drawn')
  await expect(error).toContainText('loginflow')
  await screenshot(window, 'art18-mermaid-invalid')
  expect(pageErrors).toEqual([])
})

test('ART-18: the diagram has a Source switch; SVG and Mermaid follow the theme switch, pass axe and match their baselines', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 })
  const requested: string[] = []
  window.on('request', request => requested.push(request.url()))
  const ws = await workspaceId(window)
  const items = [
    { id: await seed(window, ws, { type: 'svg', name: 'Harbor logo concept', content: LOGO_SVG }), name: 'svg', ready: '[data-artifact-svg][data-state="ready"] iframe' },
    { id: await seed(window, ws, { type: 'mermaid', name: 'Login flow diagram', content: LOGIN_FLOW }), name: 'mermaid', ready: '[data-artifact-mermaid] svg' },
  ]
  for (const item of items) {
    await openArtifact(window, item.id)
    const content = window.getByTestId('artifact-content')
    await expect(content.locator(item.ready).first()).toBeVisible({ timeout: 10_000 })
    const inks: string[] = []
    for (const theme of ['light', 'dark'] as const) {
      await showIn(window, theme)
      if (item.name === 'svg') {
        await expect(content.locator('[data-artifact-svg] iframe')).toHaveAttribute('srcdoc', new RegExp(`data-theme="${theme}"`))
        inks.push(await window.frameLocator('[data-artifact-svg] iframe').locator('body').evaluate(el => getComputedStyle(el).color))
      } else {
        inks.push(await content.locator('[data-artifact-mermaid] svg text').first().evaluate(el => getComputedStyle(el).fill))
      }
      await window.waitForTimeout(300)
      const violations = await scanAccessibility(window, '[data-testid="artifact-content"]')
      expect(violations, `${item.name} ${theme}:\n${formatViolations(violations)}`).toEqual([])
      await expect(content).toHaveScreenshot(`${item.name}-${theme}.png`, { animations: 'disabled', maxDiffPixelRatio: 0.01 })
      await screenshot(window, `art18-${item.name}-${theme}`)
    }
    // The drawing's ink changed with the theme
    expect(inks[0]).not.toBe(inks[1])
  }

  // Source shows the diagram's text; Diagram brings the picture back
  const mermaid = window.getByTestId('artifact-content').locator('[data-artifact-mermaid]')
  await mermaid.getByRole('button', { name: 'Source', exact: true }).click()
  await expect(mermaid).toHaveAttribute('data-view', 'source')
  await expect(mermaid.getByText('Face ID?').first()).toBeVisible()
  await expect(mermaid.getByRole('button', { name: 'Source', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await screenshot(window, 'art18-mermaid-source')
  await mermaid.getByRole('button', { name: 'Diagram', exact: true }).click()
  await expect(mermaid.locator('svg').first()).toBeVisible()
  // Neither drawing fetched anything (the diagram renderer's web-font import is taken out)
  expect(requested.filter(url => /^https?:/.test(url) && !url.startsWith(APP_FONT_STYLESHEET))).toEqual([])
  expect(pageErrors).toEqual([])
})
