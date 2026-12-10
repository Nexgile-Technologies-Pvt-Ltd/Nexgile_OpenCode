/**
 * ART-17 (#250): doc and code artifacts in the viewer.
 *
 * - A scripted model makes a doc and a code artifact with `create_artifact`, as an agent does.
 * - The doc (3,000 words, 30 headings, two tables, a Mermaid block and a formula) is drawn in
 *   under a second after it opens; the contents list jumps to a heading and moves focus there.
 * - Copy puts the raw Markdown or the source on the clipboard; Download saves `<name>.md` and the
 *   script as `.sh`.
 * - A 2,000-line `code` artifact scrolls with no long task over 50 ms.
 * - Invalid Mermaid inside a doc shows its error and its source.
 * - Both pass axe and match their baselines in the artifact's light and dark (Linux; other systems attach
 *   their pictures).
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { enterWithoutConnection } from './support/setup'
import { formatViolations, scanAccessibility } from './support/axe'
import { expectScreenshot } from './support/artifacts'

type Api = Record<string, (...args: any[]) => Promise<any>>

const words = (n: number) => Array.from({ length: n }, (_, i) => ['plan', 'release', 'harbor', 'customers', 'balance', 'transfer', 'security', 'review'][i % 8]).join(' ')

/** The 3,000-word brief: a title, a summary, 30 sections, two tables, a Mermaid block and a formula. */
const BRIEF = [
  '# Mobile banking brief',
  '',
  'A plan for the first release of the app: what ships, who it is for, and how we will know it worked.',
  ...Array.from({ length: 30 }, (_, i) => {
    const n = i + 1
    let section = `\n## Section ${n}\n\n${words(96)}.`
    if (n === 6) section += '\n\n| Feature | Release |\n| - | - |\n| Balances | 1 |\n| Transfers | 1 |\n'
    if (n === 13) section += '\n\n| Risk | Owner |\n| - | - |\n| Store review | Priya |\n'
    if (n === 21) section += '\n\n```mermaid\nflowchart LR\n  A[Sign in] --> B{Face ID?}\n  B -->|yes| C[Balances]\n  B -->|no| D[PIN] --> C\n```\n'
    if (n === 26) section += '\n\n$$\nI = P \\times \\frac{r}{365}\n$$\n'
    return section
  }),
].join('\n')

/** A 2,000-line bash script. */
const SCRIPT = ['#!/usr/bin/env bash', 'set -euo pipefail', ...Array.from({ length: 1998 }, (_, i) => `rsync -a --delete "$HOME/Documents/" "/mnt/backup/docs-$(date +%F)/" # copy ${i + 3}, a line long enough to scroll sideways in a narrow window`)].join('\n')

const SHORT_DOC = '# Release notes\n\nWhat changed in this release, in one page.\n\n## Fixed\n\n- Transfers no longer time out.\n- Balances refresh on open.\n\n## Added\n\n| Feature | Owner |\n| - | - |\n| Card freeze | Lee |\n'
const SHORT_CODE = "#!/usr/bin/env bash\n# Back up ~/Documents\nset -euo pipefail\nfor dir in Documents Pictures; do\n  rsync -a --delete \"$HOME/$dir/\" \"/mnt/backup/$dir/\"  # mirror\ndone\necho 'done'\n"
const BAD_MERMAID_DOC = '# Diagram notes\n\nThe flow below has a typo.\n\n```mermaid\nloginflow\n  A --> B\n```\n\nThe text after it still shows.\n'

let llm: FakeLlmServer

function respond(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Made the artifacts.' }
  if (last?.role !== 'user' || !lastUserText(body).includes('ART17_MAKE')) return undefined
  return {
    toolCalls: [
      { name: 'mcp__session__create_artifact', arguments: { type: 'doc', name: 'Mobile banking brief', description: 'A project brief for the mobile banking app.', icon: 'file', content: BRIEF } },
      { name: 'mcp__session__create_artifact', arguments: { type: 'code', name: 'Documents backup script', language: 'bash', description: 'Backs up ~/Documents.', icon: 'code', content: SCRIPT } },
    ],
  }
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

async function seed(window: Page, ws: string, input: { type: string; name: string; content: string; language?: string }): Promise<string> {
  return window.evaluate(async ({ ws, input }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, { ...input, description: `A seeded ${input.type} artifact.`, icon: 'page' })
    return created.id
  }, { ws, input })
}

/** Opens the artifact and resolves once `selector` is in the page; returns the milliseconds that took. */
async function openArtifact(window: Page, id: string, selector = '[data-testid="artifact-content"]'): Promise<number> {
  return window.evaluate(async ({ id, selector }) => {
    const started = performance.now()
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
    await new Promise<void>((resolve, reject) => {
      const deadline = started + 15_000
      const tick = () => {
        const view = document.querySelector('[data-testid="artifact-view"]')
        if (view?.getAttribute('data-artifact-id') === id && document.querySelector(selector)) resolve()
        else if (performance.now() > deadline) reject(new Error(`${selector} did not show`))
        else requestAnimationFrame(tick)
      }
      tick()
    })
    return performance.now() - started
  }, { id, selector })
}

async function answerSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    const g = globalThis as { __e2eSaveDialogOptions?: unknown[] }
    g.__e2eSaveDialogOptions = []
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      g.__e2eSaveDialogOptions!.push(args[args.length - 1])
      return { canceled: false, filePath: target }
    }) as typeof dialog.showSaveDialog
  }, filePath)
}

const savedAs = (app: ElectronApplication) =>
  app.evaluate(() => ((globalThis as { __e2eSaveDialogOptions?: Array<{ defaultPath?: string }> }).__e2eSaveDialogOptions ?? []).map(o => o.defaultPath ?? ''))

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** The clipboard's text, with Windows' CRLF line ends read as LF (Windows turns LF into CRLF on the clipboard). */
async function clipboardText(app: ElectronApplication): Promise<string> {
  return (await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n')
}

test('ART-17: the agent makes a doc and a code artifact; the doc opens fast with contents, both copy and download', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Write a project brief and a backup script ART17_MAKE')
  await expect(transcriptMessage(window, 'Made the artifacts.')).toBeVisible({ timeout: 90_000 })
  const ws = await workspaceId(window)
  const made = await window.evaluate((ws) => (globalThis as unknown as { electronAPI: Api }).electronAPI.listArtifacts(ws), ws) as Array<{ id: string; type: string; name: string; language?: string }>
  const doc = made.find(a => a.type === 'doc')!
  const code = made.find(a => a.type === 'code')!
  expect(doc).toMatchObject({ name: 'Mobile banking brief' })
  expect(code).toMatchObject({ name: 'Documents backup script', language: 'bash' })

  // The doc: drawn to its last heading in under a second after it opens
  const ms = await openArtifact(window, doc.id, '#doc-section-30')
  expect(ms, `the doc took ${Math.round(ms)} ms`).toBeLessThan(1000)
  const content = window.getByTestId('artifact-content')
  await expect(content.locator('[data-artifact-doc]')).toBeVisible()
  await expect(content.getByRole('heading', { level: 1, name: 'Mobile banking brief' })).toBeVisible()
  await expect(content.locator('table')).toHaveCount(2)
  await expect(content.locator('.katex').first()).toBeAttached()
  await expect(content.locator('[data-mermaid-error]')).toHaveCount(0)
  await expect(content.getByText('Face ID?').first()).toBeAttached({ timeout: 10_000 })

  // The contents list jumps to a heading, focuses it and marks it current
  const contents = content.getByRole('navigation', { name: 'Contents' }).last()
  await contents.getByRole('link', { name: 'Section 17', exact: true }).click()
  const heading = content.locator('#doc-section-17')
  await expect(heading).toBeFocused()
  await expect.poll(async () => {
    const [top, boxTop] = await Promise.all([heading.evaluate(el => el.getBoundingClientRect().top), content.evaluate(el => el.getBoundingClientRect().top)])
    return Math.abs(top - boxTop)
  }, { timeout: 5000 }).toBeLessThan(60)
  await expect(contents.getByRole('link', { name: 'Section 17', exact: true })).toHaveAttribute('aria-current', 'location')
  await screenshot(window, 'art17-doc-contents')

  // Copy: the raw Markdown. Download: <name>.md with the same text.
  await window.getByTestId('artifact-view').getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => clipboardText(app)).toBe(BRIEF)
  const folder = mkdtempSync(join(tmpdir(), 'art17-'))
  await answerSaveDialog(app, join(folder, 'Mobile banking brief.md'))
  await window.getByTestId('artifact-view').getByRole('button', { name: 'Download', exact: true }).click()
  await expect.poll(() => savedAs(app)).toEqual([expect.stringMatching(/\.md$/)])
  await expect.poll(() => { try { return readFileSync(join(folder, 'Mobile banking brief.md'), 'utf8') } catch { return '' } }).toBe(BRIEF)

  // The code: highlighted, then 2,000 lines scroll with no long task over 50 ms
  await openArtifact(window, code.id, '[data-artifact-code][data-highlighted="true"]')
  await expect(content.locator('.artifact-code-language')).toHaveText('bash')
  await expect(content.getByText('2000 lines')).toBeVisible()
  const longTasks = await content.evaluate(async (box) => {
    const seen: number[] = []
    const observer = new PerformanceObserver(list => { for (const entry of list.getEntries()) seen.push(Math.round(entry.duration)) })
    observer.observe({ type: 'longtask', buffered: false })
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    for (let y = 0; y < box.scrollHeight; y += 400) {
      box.scrollTop = y
      await frame()
      await frame()
    }
    box.scrollTop = 0
    await new Promise(resolve => setTimeout(resolve, 300))
    observer.disconnect()
    return seen
  })
  expect(longTasks, `long tasks while scrolling: ${longTasks.join(', ')} ms`).toEqual([])
  // Every line was drawn on the way down: the last one is there
  await content.evaluate(box => { box.scrollTop = box.scrollHeight })
  await expect(content.locator('.artifact-code-line').filter({ hasText: 'copy 2000,' })).toBeVisible()
  await screenshot(window, 'art17-code')

  await window.getByTestId('artifact-view').getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => clipboardText(app)).toBe(SCRIPT)
  await answerSaveDialog(app, join(folder, 'Documents backup script.sh'))
  await window.getByTestId('artifact-view').getByRole('button', { name: 'Download', exact: true }).click()
  await expect.poll(() => savedAs(app)).toEqual([expect.stringMatching(/\.sh$/)])
  await expect.poll(() => { try { return readFileSync(join(folder, 'Documents backup script.sh'), 'utf8') } catch { return '' } }).toBe(SCRIPT)
  expect(pageErrors).toEqual([])
})

test('ART-17: invalid Mermaid inside a doc shows its error and source, and the rest of the doc still shows', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, { type: 'doc', name: 'Diagram notes', content: BAD_MERMAID_DOC })
  await openArtifact(window, id, '[data-artifact-doc]')
  const content = window.getByTestId('artifact-content')
  const error = content.locator('[data-mermaid-error]')
  await expect(error).toBeVisible({ timeout: 10_000 })
  await expect(error).toContainText('This diagram has an error and could not be drawn')
  await expect(error).toContainText('loginflow')
  await expect(content.getByText('The text after it still shows.')).toBeVisible()
  await screenshot(window, 'art17-doc-bad-mermaid')
  expect(pageErrors).toEqual([])
})

test('ART-17: doc and code match their baselines and pass axe in the artifact\'s light and dark', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 })
  const ws = await workspaceId(window)
  const items = [
    { id: await seed(window, ws, { type: 'doc', name: 'Release notes', content: SHORT_DOC }), name: 'doc', ready: '[data-artifact-doc]' },
    { id: await seed(window, ws, { type: 'code', name: 'Documents backup script', content: SHORT_CODE, language: 'bash' }), name: 'code', ready: '[data-artifact-code][data-highlighted="true"]' },
  ]
  for (const item of items) {
    await openArtifact(window, item.id, item.ready)
    const content = window.getByTestId('artifact-content')
    for (const theme of ['light', 'dark'] as const) {
      const button = window.getByRole('button', { name: theme === 'dark' ? 'Show in dark' : 'Show in light' })
      if (await button.isVisible()) await button.click()
      await expect(content.locator(`[data-art-theme="${theme}"]`).first()).toBeAttached()
      await window.evaluate(() => document.fonts.ready)
      const violations = await scanAccessibility(window, '[data-testid="artifact-content"]')
      expect(violations, `${item.name} ${theme}:\n${formatViolations(violations)}`).toEqual([])
      await expectScreenshot(content, `${item.name}-${theme}.png`, { mask: [content.locator('.artifact-doc-byline time')] })
      await screenshot(window, `art17-${item.name}-${theme}`)
    }
  }
  expect(pageErrors).toEqual([])
})
