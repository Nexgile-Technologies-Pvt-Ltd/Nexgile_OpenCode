/**
 * ART-76 (#318): a page asks the AI model, with the fake model on the person's connection.
 *
 * - A notes summariser (html, declares `ai`): opening it asks nothing; the first Summarise asks once
 *   naming the page; after Allow the answer's text shows. The model got the page's words as data with
 *   no tools. With the organisation's limit of 3 a minute (`artifacts.ai.perMinute`), the fourth call
 *   is refused `rate_limited` and never reaches the model.
 * - Nothing of the connection reaches the frame: its window, its document and every message it was
 *   posted hold no key, address or model name, only the answer's text.
 * - Permissions shows the calls and their tokens.
 * - An app made with `useAi` declares `ai` itself and gets its answer the same way.
 * - An organisation's `artifacts.capabilities` without `ai`: the call is refused `disabled` with no
 *   question, Permissions does not list it, and Settings → Creations shows AI in pages off and locked.
 *
 * Set ART76_SHOTS to a folder to keep screenshots (light and dark).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { E2E_API_KEY, E2E_MODEL, setUpFakeModel } from './support/chat'
import { allMessagesText, startFakeLlmServer, systemPromptText, type FakeLlmServer } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import { setAppTheme } from './support/artifacts'
import { openSettingsPage } from './support/settings-dialog'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const ANSWER = 'Buy tea, milk and bread on Friday.'

const SUMMARISER = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="nexgile-capabilities" content="ai">
<title>Notes summariser</title>
<style>
  :root { color-scheme: light dark; --paper: #fbfcfb; --ink: #172120; }
  @media (prefers-color-scheme: dark) { :root { --paper: #121716; --ink: #e5ecea; } }
  body { margin: 0; padding: 16px; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
  textarea { width: 100%; box-sizing: border-box; font: inherit; }
  button { font: inherit; }
</style>
</head>
<body>
<h1>Notes summariser</h1>
<label for="notes">Notes</label>
<textarea id="notes" rows="3">Tea, milk and bread for Friday. Ask Sam about the oven.</textarea>
<p><button type="button" id="ask">Summarise</button></p>
<p id="out" role="status"></p>
<script>
  // Everything the frame is posted, for the test to read
  window.__seen = [];
  window.addEventListener('message', function (event) { window.__seen.push(JSON.stringify(event.data)); });
  var tries = 0;
  document.getElementById('ask').addEventListener('click', function () {
    var n = ++tries;
    var out = document.getElementById('out');
    if (!window.nexgile) { out.textContent = n + ': no bridge'; return; }
    window.nexgile.ai.complete({ prompt: 'Summarise: ' + document.getElementById('notes').value, system: 'Answer in one line.', maxTokens: 100 })
      .then(function (answer) { out.textContent = n + ': ' + answer.text; }, function (error) { out.textContent = n + ': refused ' + error.code; });
  });
</script>
</body>
</html>`

const SUMMARY_APP = `import { useState } from 'react'
import { useAi } from '@nexgile/artifact'

export default function App() {
  const ai = useAi()
  const [summary, setSummary] = useState('')
  return (
    <main className="ui-container">
      <button className="ui-btn" id="ask" onClick={async () => setSummary((await ai.complete({ prompt: 'Summarise: the app notes' })) ?? 'refused ' + ai.error?.code)}>Summarise</button>
      <p id="out" role="status">{ai.busy ? 'Summarising' : summary}</p>
    </main>
  )
}
`

let folder: string
let llm: FakeLlmServer

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-art76-'))
  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    // A page's request: the app wraps the page's words in <page_request>
    respond: body => (allMessagesText(body).includes('<page_request>') ? { content: ANSWER } : undefined),
  })
})

test.afterEach(async () => {
  await llm.close()
  rmSync(folder, { recursive: true, force: true })
})

function writePolicy(policy: Record<string, unknown>): Record<string, string> {
  const file = join(folder, 'managed-settings.json')
  writeFileSync(file, JSON.stringify(policy, null, 2))
  return { NEXGILE_MANAGED_SETTINGS_FILE: file }
}

async function workspace(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.getWindowWorkspace()) as string
  })
}

async function seed(window: Page, ws: string, type: 'html' | 'app', name: string, content: string): Promise<string> {
  return window.evaluate(async ({ ws, type, name, content }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, { type, name, description: 'Summarises notes with the AI model.', icon: 'sparkles', content })
    return created.id
  }, { ws, type, name, content })
}

async function open(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

const frame = (window: Page) => window.frameLocator('[data-artifact-html] iframe')
const question = (window: Page) => window.getByTestId('artifact-capability-question')
const pageRequests = () => llm.requests.filter(r => r.method === 'POST' && allMessagesText(r.body).includes('<page_request>'))

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART76_SHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('ART-76: a page asks once, gets the model\'s text on the person\'s connection, and is refused after the limit with rate_limited', async ({ launch }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch({ env: writePolicy({ artifacts: { ai: { perMinute: 3 } } }) })
  await setUpFakeModel(window, llm)
  const ws = await workspace(window)
  const id = await seed(window, ws, 'html', 'Notes summariser', SUMMARISER)
  await open(window, id)

  // Opening asks nothing
  await expect(window.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'ai')
  await expect(frame(window).locator('#ask')).toBeVisible()
  await window.waitForTimeout(500)
  await expect(question(window)).toHaveCount(0)

  // The first call asks, naming the page; nothing reaches the model before the answer
  await frame(window).locator('#ask').click()
  await expect(question(window)).toBeVisible()
  await expect(question(window)).toHaveAttribute('data-capability', 'ai')
  await expect(question(window)).toContainText('Notes summariser')
  await expect(question(window)).toContainText('AI model')
  await expect(question(window).getByTestId('artifact-capability-deny')).toBeFocused()
  expect(pageRequests()).toEqual([])
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(window, 'art76-question-light')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(question(window)).toHaveCount(0)
  await expect(frame(window).locator('#out')).toHaveText(`1: ${ANSWER}`, { timeout: 60_000 })

  // The model got the page's words as data, the page's instructions as the page's, and no tools
  const first = pageRequests()
  expect(first).toHaveLength(1)
  const body = first[0]!.body
  expect(allMessagesText(body)).toContain('<page_request>\nSummarise: Tea, milk and bread for Friday. Ask Sam about the oven.\n</page_request>')
  expect(systemPromptText(body)).toContain('"Notes summariser"')
  expect(systemPromptText(body)).toContain('<page_instructions>\nAnswer in one line.\n</page_instructions>')
  expect(Array.isArray(body.tools) ? body.tools : []).toEqual([])

  // Two more calls are not asked; the fourth in the minute is refused and never sent
  await frame(window).locator('#ask').click()
  await expect(frame(window).locator('#out')).toHaveText(`2: ${ANSWER}`, { timeout: 60_000 })
  await frame(window).locator('#ask').click()
  await expect(frame(window).locator('#out')).toHaveText(`3: ${ANSWER}`, { timeout: 60_000 })
  await frame(window).locator('#ask').click()
  await expect(frame(window).locator('#out')).toHaveText('4: refused rate_limited')
  await expect(question(window)).toHaveCount(0)
  expect(pageRequests()).toHaveLength(3)

  // Nothing of the connection is in the frame: its window, its document, what it was posted
  const inFrame = await frame(window).locator('body').evaluate(() => {
    const own = globalThis as unknown as Record<string, unknown> & { nexgile: { ai: object }; __seen: string[]; document: { documentElement: { outerHTML: string } } }
    const values: string[] = []
    for (const key of Object.getOwnPropertyNames(own)) {
      try {
        const value = own[key]
        if (typeof value === 'string') values.push(`${key}=${value}`)
      } catch {
        // A property that cannot be read holds nothing for the page
      }
    }
    return {
      seen: own.__seen,
      values,
      html: own.document.documentElement.outerHTML,
      bridge: JSON.stringify(own.nexgile, (_key, value) => (typeof value === 'function' ? 'function' : value)),
      aiKeys: Object.keys(own.nexgile.ai),
    }
  })
  expect(inFrame.aiKeys).toEqual(['complete'])
  const results = inFrame.seen.filter(line => line.includes('"type":"result"'))
  expect(results).toHaveLength(4)
  expect(results[0]).toContain(`"value":{"text":${JSON.stringify(ANSWER)}}`)
  const everything = [...inFrame.seen, ...inFrame.values, inFrame.html, inFrame.bridge].join('\n')
  const port = new URL(llm.baseUrl).port
  for (const secret of [E2E_API_KEY, llm.baseUrl, `127.0.0.1:${port}`, `localhost:${port}`, E2E_MODEL]) {
    expect(everything, `the frame holds ${secret}`).not.toContain(secret)
  }

  // Permissions: allowed, with the calls and their tokens
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const permissions = window.getByTestId('artifact-permissions')
  const row = permissions.locator('[data-capability="ai"]')
  await expect(row).toHaveAttribute('data-state', 'allowed')
  await expect(row).toContainText('At most 3 calls a minute and 200 a day.')
  const usage = row.getByTestId('artifact-ai-usage')
  await expect(usage).toHaveAttribute('data-calls', '3')
  expect(Number(await usage.getAttribute('data-input-tokens'))).toBeGreaterThan(0)
  expect(Number(await usage.getAttribute('data-output-tokens'))).toBeGreaterThan(0)
  await expect(usage).toContainText('Calls so far: 3, today: 3')
  const panelViolations = await scanAccessibility(window, '[data-testid="artifact-permissions"]')
  expect(panelViolations, formatViolations(panelViolations)).toEqual([])
  await shot(window, 'art76-permissions-light')
  await setAppTheme(app, window, 'dark')
  await shot(window, 'art76-permissions-dark')
  await setAppTheme(app, window, 'light')

  // An app that imports useAi declares ai itself, asks once and gets the text
  const appId = await seed(window, ws, 'app', 'Notes summary app', SUMMARY_APP)
  await open(window, appId)
  await expect(window.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'ai', { timeout: 60_000 })
  await frame(window).locator('#ask').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'ai')
  await expect(question(window)).toContainText('Notes summary app')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(frame(window).locator('#out')).toHaveText(ANSWER, { timeout: 60_000 })
  expect(pageRequests()).toHaveLength(4)

  expect(pageErrors).toEqual([])
})

test('ART-76: an organisation that leaves ai out: the call is refused disabled unasked, Permissions hides it, Settings shows it locked off', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch({ env: writePolicy({ artifacts: { capabilities: ['artifact', 'downloads', 'db', 'files'] } }) })
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const id = await seed(window, ws, 'html', 'Notes summariser', SUMMARISER)
  await open(window, id)

  await frame(window).locator('#ask').click()
  await expect(frame(window).locator('#out')).toHaveText('1: refused disabled')
  await expect(question(window)).toHaveCount(0)

  await window.getByRole('tab', { name: 'Permissions' }).click()
  await expect(window.getByTestId('artifact-permissions')).toBeVisible()
  await expect(window.getByTestId('artifact-permissions').locator('[data-capability="ai"]')).toHaveCount(0)

  await openSettingsPage(window, 'Creations')
  const setting = window.getByTestId('artifacts-setting-ai')
  await expect(setting).toHaveAttribute('data-checked', 'false')
  await expect(setting).toHaveAttribute('data-managed', 'true')
  await expect(setting.getByRole('switch')).toBeDisabled()
  await expect(setting).toContainText('Set by your organisation')
  await expect(window.getByTestId('artifacts-setting-capabilities')).toHaveAttribute('data-checked', 'true')
  await shot(window, 'art76-settings-light')
  await setAppTheme(app, window, 'dark')
  await shot(window, 'art76-settings-dark')

  expect(pageErrors).toEqual([])
})
