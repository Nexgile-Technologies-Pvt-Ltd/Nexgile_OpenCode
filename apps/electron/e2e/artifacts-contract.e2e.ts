/**
 * ART-19 (#252): the page contract, linted on every create and update of an html artifact.
 *
 * - A page with a colour defined only in the dark block is saved as v1 with that finding; the
 *   agent hears it and fixes it in the same turn, which is folded into v1 (no findings, one version).
 * - The viewer's Checks tab shows "No findings" for that version, and the finding for a page whose
 *   agent left it.
 * - A page that loads a script from the network, or calls alert(), is refused: nothing is stored.
 * - axe passes on the Checks tab, light and dark.
 *
 * Set ART19_SHOTS to a folder to keep screenshots.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI
const T = (name: string) => `mcp__session__${name}`

const page = (style: string, body = '<h1>Service status</h1><p class="banner">All systems are running.</p>', head = '') =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Service status page</title>\n${head}<style>${style}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`
const TOKENS = ':root{--bg:#fff;--ink:#111}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111;--ink:#eee}}:root[data-theme="dark"]{--bg:#111;--ink:#eee}body{background:var(--bg);color:var(--ink);font-family:system-ui;padding:24px}'
const DARK_ONLY = `${TOKENS}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--banner:#5b1a16}}.banner{background:var(--banner);padding:8px}`

let llm: FakeLlmServer
let pageId = ''
/** What the model was told after each tool call, in order. */
const toolResults: string[] = []

function toolText(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((p: any) => p?.text ?? '').join('')
  return ''
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') {
    const text = toolText(last)
    toolResults.push(text)
    // The scripted fix pass: the finding comes back, the agent adds the light value
    if (text.includes('--banner is defined only in a dark block') && !lastUserText(body).includes('LINT_KEEP')) {
      const id = /"id":\s*"([^"]+)"/.exec(text)?.[1] ?? pageId
      pageId = id
      const fix: FakeToolCall = { name: T('update_artifact'), arguments: { id, base: 1, edits: [{ old: '.banner{', new: ':root{--banner:#fde7e4}.banner{' }], changeNote: 'Light value for the banner' } }
      return { toolCalls: [fix] }
    }
    if (text.includes('refused')) return { content: 'The page was refused.' }
    return { content: 'Done with the page.' }
  }
  if (last?.role !== 'user') return undefined
  const prompt = lastUserText(body)
  const create = (content: string): FakeTurn => ({ toolCalls: [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Service status page', description: 'Status of the services.', icon: 'page', content } }] })
  if (prompt.includes('LINT_DARK') || prompt.includes('LINT_KEEP')) return create(page(DARK_ONLY))
  if (prompt.includes('LINT_REMOTE')) return create(page(TOKENS, undefined, '<script src="https://cdn.example.com/x.js"></script>\n'))
  if (prompt.includes('LINT_ALERT')) return create(page(TOKENS, "<h1>Service status</h1>\n<script>\nalert('hi')\n</script>"))
  return undefined
}

test.beforeEach(async () => {
  pageId = ''
  toolResults.length = 0
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART19_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const call = <R,>(window: Page, fn: keyof Api, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn: fn as string, args }) as Promise<R>

async function go(window: Page, route: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, route)
}

const viewer = (window: Page) => window.locator('[data-testid="artifact-view"][data-surface="viewer"]')

interface Listed { id: string; type: string; currentVersion: number }

test('ART-19: a dark-only colour is a finding the agent fixes; remote scripts and alerts are refused; Checks shows each version', async ({ launch }) => {
  test.setTimeout(360_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id

  // 1. A dark-only colour: v1 is saved with the finding, and the agent's fix in the same turn is folded into it
  await sendPrompt(window, 'Make a service status page LINT_DARK')
  await expect(transcriptMessage(window, 'Done with the page.')).toBeVisible({ timeout: 90_000 })
  expect(toolResults[0]).toContain('Page contract check of version 1: 1 finding. Version 1 is saved as it is.')
  expect(toolResults[0]).toContain('light value is missing')
  expect(toolResults[1]).toContain('Page contract check of version 1: no findings.')
  expect(toolResults[1]).toContain('the person gets version 1 for this message')
  const sessionId = (await call<Array<{ id: string; hidden?: boolean }>>(window, 'getSessions')).find(s => !s.hidden)!.id
  let list = await call<Listed[]>(window, 'listArtifacts', ws)
  expect(list).toHaveLength(1)
  pageId = list[0]!.id
  expect(list[0]!.currentVersion).toBe(1)
  const v1 = await call<{ version: { passes?: number; check?: { ok: boolean; lint?: Array<{ kind: string }> } } }>(window, 'getArtifactVersion', ws, pageId, 1)
  expect(v1.version.passes).toBe(1)
  expect(v1.version.check?.lint ?? []).toEqual([])

  // 2. Checks: the folded version has none
  await go(window, `artifacts/${pageId}`)
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  await viewer(window).getByRole('tab', { name: 'Checks' }).click()
  await expect(window.getByTestId('artifact-checks-results')).toHaveAttribute('data-version', '1')
  await expect(window.getByTestId('artifact-checks-lint')).toHaveAttribute('data-count', '0')
  await expect(window.getByTestId('artifact-checks-lint')).toContainText('No findings')
  await shot(window, 'art19-checks-folded-light')

  // A page whose agent left the finding: v1 keeps it, and the Checks tab shows it
  await go(window, `allSessions/session/${sessionId}`)
  await sendPrompt(window, 'Make another service status page LINT_KEEP')
  await expect.poll(async () => (await call<Listed[]>(window, 'listArtifacts', ws)).length, { timeout: 90_000 }).toBe(2)
  const kept = (await call<Listed[]>(window, 'listArtifacts', ws)).find(a => a.id !== pageId)!
  await expect.poll(async () => (await call<{ version: { check?: { lint?: Array<{ kind: string }> } } }>(window, 'getArtifactVersion', ws, kept.id, 1)).version.check?.lint?.map(f => f.kind), { timeout: 30_000 }).toEqual(['darkOnly'])
  await go(window, `artifacts/${kept.id}`)
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  await viewer(window).getByRole('tab', { name: 'Checks' }).click()
  await expect(window.getByTestId('artifact-checks-results')).toHaveAttribute('data-version', '1')
  const finding = window.getByTestId('artifact-check-finding')
  await expect(finding).toHaveCount(1)
  await expect(finding).toHaveAttribute('data-kind', 'darkOnly')
  await expect(finding).toContainText('--banner')
  await shot(window, 'art19-checks-v1-light')
  let violations = await scanAccessibility(window, '[data-testid="artifact-checks"]')
  expect(violations, formatViolations(violations)).toEqual([])

  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(finding).toBeVisible()
  await shot(window, 'art19-checks-v1-dark')
  violations = await scanAccessibility(window, '[data-testid="artifact-checks"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // 3. A script from the network, and alert(): refused, nothing stored
  await go(window, `allSessions/session/${sessionId}`)
  await sendPrompt(window, 'Make the status page with a chart library LINT_REMOTE')
  await expect.poll(() => toolResults.find(t => t.includes('cdn.example.com')) ?? '', { timeout: 90_000 }).toContain('nothing was written')
  await sendPrompt(window, 'Make the status page say hi LINT_ALERT')
  await expect.poll(() => toolResults.find(t => t.includes('alert()')) ?? '', { timeout: 90_000 }).toContain('alert() on line')
  list = await call<Listed[]>(window, 'listArtifacts', ws)
  expect(list).toHaveLength(2)
  expect(list.map(a => a.currentVersion)).toEqual([1, 1])
  expect(running.pageErrors).toEqual([])
})
