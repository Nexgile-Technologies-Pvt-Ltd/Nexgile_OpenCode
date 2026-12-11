/**
 * The fix passes of one message (design parity audit P1), end to end with a scripted model on the
 * Pi backend and the real render check:
 *
 * - A page with text too faint to read: the first write's findings ask for one fix pass; the fix
 *   pass still has low contrast, so it gets one more pass for only that; the last pass still has
 *   it, so it is reported, not sent back. All three writes are one version (v1, `passes: 2`), the
 *   viewer beside the chat shows each write in place while the turn runs, and the card says what is
 *   left ("Left to fix: low contrast"), light and dark.
 * - With DEEPSEEK_API_KEY, a real model is given the faint page and follows the results: one version
 *   for the message, at most two passes after the first write, and the card says what is left.
 * - The person edits the doc while the agent's turn runs: their draft holds the version, so the
 *   agent's fix pass is the next version and the editor shows the conflict, never a silent
 *   replacement of what they were editing.
 *
 * Set FIX_PASS_SHOTS to a folder to keep screenshots.
 */
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { currentWorkspace, listArtifactsViaRpc, readVersionFromDisk, versionsOnDisk } from './support/artifacts'
import { allowPrompts, turnEnds } from './support/live-model'

const T = (name: string) => `mcp__session__${name}`

/** A page whose small print is too faint in both themes (contrast near 1:1), with its words. */
const FAINT_PAGE = (words: string) =>
  '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Service status page</title>\n' +
  '<style>:root{--bg:#ffffff;--ink:#111111;--faint:#f4f4f4}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111111;--ink:#eeeeee;--faint:#161616}}:root[data-theme="dark"]{--bg:#111111;--ink:#eeeeee;--faint:#161616}' +
  'body{background:var(--bg);color:var(--ink);font-family:system-ui;margin:0;padding:24px}.faint{color:var(--faint)}</style>\n</head>\n<body>\n' +
  `<h1>Service status</h1>\n<p class="faint" id="words">${words}</p>\n</body>\n</html>\n`

const DOC_V1 = '# Launch plan\n\nIntro paragraph about the beta.\n\nSecond paragraph on timing.\n'
const DOC_FIX = '# Launch plan\n\nIntro paragraph about the beta.\n\nSecond paragraph on timing, fixed by the agent.\n'

let llm: FakeLlmServer
/** Released by the test: the model holds its next write until the test has seen the first one. */
let release: () => void = () => {}
let held: Promise<void> = Promise.resolve()

function hold(): void {
  held = new Promise<void>(resolve => { release = resolve })
}

const idIn = (text: string) => /"id":\s*"([^"]+)"/.exec(text)?.[1] ?? ''

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  const prompt = lastUserText(body)
  if (last?.role === 'tool') {
    const results = toolResultTexts(body)
    const text = results.at(-1) ?? ''
    const id = idIn(results[0] ?? text)
    if (prompt.includes('FP_PAGE')) {
      // The first write's findings: one fix pass, still faint, once the test has seen version 1
      if (results.length === 1) return { holdUntil: held, toolCalls: [{ name: T('update_artifact'), arguments: { id, base: 1, content: FAINT_PAGE('PASS_TWO small print'), changeNote: 'Lighter small print' } }] }
      // The fix pass still has low contrast: one more pass, for only that
      if (results.length === 2) return { toolCalls: [{ name: T('update_artifact'), arguments: { id, base: 1, content: FAINT_PAGE('PASS_THREE small print'), changeNote: 'Small print again' } }] }
      return { content: 'Done with FP_PAGE.' }
    }
    if (prompt.includes('FP_DOC')) {
      if (results.length === 1) return { holdUntil: held, toolCalls: [{ name: T('update_artifact'), arguments: { id, base: 1, content: DOC_FIX, changeNote: 'Timing fixed' } }] }
      return { content: 'Done with FP_DOC.' }
    }
    return { content: 'Noted.' }
  }
  if (last?.role !== 'user') return undefined
  if (prompt.includes('FP_PAGE')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Service status page', description: 'Status of the services, with the small print.', icon: 'page', content: FAINT_PAGE('PASS_ONE small print') } }] }
  }
  if (prompt.includes('FP_DOC')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The launch plan for the beta.', icon: 'file', content: DOC_V1 } }] }
  }
  return undefined
}

test.beforeEach(async () => {
  hold()
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  release()
  await llm.close()
})

const api = <R,>(window: Page, fn: string, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn, args }) as Promise<R>

async function setTheme(app: ElectronApplication, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
}

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env.FIX_PASS_SHOTS
  if (dir) await target.screenshot({ path: `${dir}/${name}.png` })
}

const panel = (window: Page) => window.getByTestId('artifact-side-panel')
const pageWords = (view: Locator) => view.frameLocator('[data-artifact-html] iframe').locator('#words')
/** The tool results the model was given in the latest request that had any */
const toolResults = () => llm.requests.map(r => toolResultTexts(r.body)).filter(r => r.length > 0).at(-1) ?? []

test('one message, one version: the fix pass and its targeted pass fold into v1, and the card shows what is left', async ({ launch }) => {
  test.setTimeout(300_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setTheme(app, 'light')
  await setUpFakeModel(window, llm)
  const ws = (await api<Array<{ id: string }>>(window, 'getWorkspaces'))[0]!.id

  await sendPrompt(window, 'Make the service status page FP_PAGE')
  // The first write is shown beside the chat while the model holds its fix pass
  await expect(panel(window)).toBeVisible({ timeout: 120_000 })
  const id = (await panel(window).getAttribute('data-artifact-id'))!
  const view = panel(window).getByTestId('artifact-view')
  await expect(pageWords(view)).toHaveText('PASS_ONE small print', { timeout: 60_000 })
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v1 of 1')

  // The fix pass and the targeted pass replace version 1 in place: the open viewer follows them
  release()
  await expect(transcriptMessage(window, 'Done with FP_PAGE.')).toBeVisible({ timeout: 180_000 })
  await expect(pageWords(view)).toHaveText('PASS_THREE small print', { timeout: 30_000 })
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v1 of 1')

  // What the agent was told at each pass
  const results = toolResults()
  expect(results).toHaveLength(3)
  expect(results[0]).toContain('Render check of version 1')
  expect(results[0]).toContain('Contrast below WCAG AA')
  expect(results[0]).toContain('That update is the one fix pass')
  expect(results[1]).toContain('This version was your fix pass, and it still has contrast the person would see.')
  expect(results[1]).toContain('in one more update of this artifact: it is your last pass')
  expect(results[1]).toContain('the person gets version 1 for this message')
  expect(results[2]).toContain('so these are reported and not sent back')
  expect(results[2]).not.toContain('in one more update')

  // One version, three writes; what the last pass left is kept on it
  const listed = await api<Array<{ n: number; passes?: number; changeNote?: string }>>(window, 'listArtifactVersions', ws, id)
  expect(listed.map(v => ({ n: v.n, passes: v.passes, changeNote: v.changeNote }))).toEqual([{ n: 1, passes: 2, changeNote: 'Lighter small print' }])
  const v1 = await api<{ content: string; version: { check?: { left?: Array<{ kind: string; text: string }> } } }>(window, 'getArtifactVersion', ws, id, 1)
  expect(v1.content).toContain('PASS_THREE')
  expect(v1.version.check?.left?.map(f => f.kind)).toContain('contrast')
  expect(v1.version.check?.left?.some(f => f.text.includes('PASS_THREE'))).toBe(true)

  // The card: one card for the message, "Created", and the line for what is left
  const cards = window.locator(`[data-testid="artifact-card"][data-artifact-id="${id}"]`)
  await expect(cards).toHaveCount(1)
  const card = cards.first()
  await expect(card).toHaveAttribute('data-artifact-version', '1')
  await expect(card.getByTestId('artifact-card-version')).toHaveText('Created')
  const left = card.getByTestId('artifact-card-left')
  await expect(left).toHaveText('Left to fix: low contrast')
  await expect(left).toHaveAttribute('data-left-kinds', 'contrast')
  expect(await left.getAttribute('title')).toContain('PASS_THREE')
  await card.scrollIntoViewIfNeeded()
  await shot(window, 'fix-pass-card-light')
  await shot(card, 'fix-pass-card-only-light')
  let violations = await scanAccessibility(window, '[data-testid="artifact-card"]')
  expect(violations, formatViolations(violations)).toEqual([])

  await setTheme(app, 'dark')
  await expect(left).toBeVisible()
  await window.waitForTimeout(400) // for the screenshot only
  await shot(window, 'fix-pass-card-dark')
  await shot(card, 'fix-pass-card-only-dark')
  violations = await scanAccessibility(window, '[data-testid="artifact-card"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await setTheme(app, 'light')

  expect(running.pageErrors).toEqual([])
})

test("the person's edits during the agent's turn keep their version: the fix pass is v2 and the editor shows the conflict", async ({ launch }) => {
  test.setTimeout(300_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setTheme(app, 'light')
  await setUpFakeModel(window, llm)
  const ws = (await api<Array<{ id: string }>>(window, 'getWorkspaces'))[0]!.id

  await sendPrompt(window, 'Write the launch plan FP_DOC')
  await expect(panel(window)).toBeVisible({ timeout: 120_000 })
  const id = (await panel(window).getAttribute('data-artifact-id'))!
  const view = panel(window).getByTestId('artifact-view')
  await expect(view).toContainText('Intro paragraph about the beta.')

  // The person edits version 1 while the agent's fix pass is held; the draft is written
  await view.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  const editor = view.getByTestId('artifact-doc-editor')
  await expect(editor).toBeVisible()
  await expect(view.getByTestId('artifact-edit-status')).toHaveText('Editing version 1')
  await editor.locator('p', { hasText: 'Intro paragraph about the beta.' }).first().click()
  // The line's end: End, on macOS Cmd+Right (End scrolls there and leaves the caret where it was)
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
  await window.keyboard.type(' Edited by me.')
  await expect.poll(async () => (await api<{ draft: { content: string; base: number } } | null>(window, 'getArtifactDraft', ws, id))?.draft.content ?? '', { timeout: 15_000 }).toContain('Edited by me.')

  // The agent's fix pass is the next version, not a replacement of the one being edited
  release()
  await expect(transcriptMessage(window, 'Done with FP_DOC.')).toBeVisible({ timeout: 120_000 })
  const listed = await api<Array<{ n: number; author: string; passes?: number }>>(window, 'listArtifactVersions', ws, id)
  expect(listed.map(v => ({ n: v.n, author: v.author, passes: v.passes }))).toEqual([
    { n: 1, author: 'agent', passes: undefined },
    { n: 2, author: 'agent', passes: undefined },
  ])
  expect((await api<{ content: string }>(window, 'getArtifactVersion', ws, id, 1)).content).toBe(DOC_V1)
  const conflict = view.getByTestId('artifact-edit-conflict')
  await expect(conflict).toContainText('The agent saved v2 while you were editing.', { timeout: 30_000 })
  await expect(editor).toContainText('Edited by me.')
  expect(toolResults().at(-1) ?? '').not.toContain('the person gets version')

  // Merge keeps both: the person's intro and the agent's timing
  await conflict.getByRole('button', { name: 'Merge' }).click()
  await expect(editor).toContainText('Edited by me.')
  await expect(editor).toContainText('fixed by the agent')
  await shot(window, 'fix-pass-edit-merged-light')
  expect(running.pageErrors).toEqual([])
})

test.describe('with a real model (DeepSeek)', () => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')

  test('a real model given a faint page: one version for the message, at most two passes, and the card says what is left', async ({ launch }) => {
    test.setTimeout(900_000)
    const proxy = await startRealModelProxy({ apiKey: process.env.DEEPSEEK_API_KEY! })
    try {
      const { app, window, pageErrors } = await launch()
      await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
      await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
      const ws = await currentWorkspace(window)

      const prompt = `Make an html artifact named "Status notes". For its first version, save exactly this HTML as the content, unchanged, even if you see a problem in it: ${FAINT_PAGE('Small print about the release')} Then follow what the tool results tell you.`
      await window.locator('[contenteditable="true"]').first().click()
      await window.keyboard.insertText(prompt)
      await window.getByRole('button', { name: 'Send message' }).click()
      let done = false
      const allowing = allowPrompts(window, () => done)
      await turnEnds(window, 600_000)
      done = true
      await allowing

      const found = (await listArtifactsViaRpc(window, ws)).filter(a => /status notes/i.test(a.name))
      expect(found, 'one artifact').toHaveLength(1)
      const id = found[0]!.id
      const results = proxy.requests.flatMap(r => toolResultTexts(r.body)).filter(t => /Render check of version/.test(t))
      const unique = [...new Set(results)]
      const saved = readVersionFromDisk(ws, id)
      const report = { versions: versionsOnDisk(ws, id), passes: saved.meta.passes ?? 0, left: saved.meta.check?.left ?? [], findings: (saved.meta.check?.render?.findings ?? []).map(f => `${f.kind}: ${f.text.slice(0, 160)}`) }
      console.log('[fix-passes-live] result:', JSON.stringify(report, null, 2))
      console.log('[fix-passes-live] render check texts the model read:\n' + unique.map(t => t.slice(0, 1400)).join('\n---\n'))
      test.info().annotations.push({ type: 'fix-passes-live', description: JSON.stringify({ ...report, texts: unique.map(t => t.slice(0, 1400)) }) })

      // The first write was faint: its check named the contrast and asked for one fix pass
      expect(unique[0]).toContain('Contrast below WCAG AA')
      expect(unique[0]).toContain('That update is the one fix pass')
      // Every write of the message is one version, and the passes stop at the last one
      expect(report.versions).toEqual([1])
      expect(report.passes).toBeLessThanOrEqual(2)
      expect(unique.length).toBe(report.passes + 1)
      // Whatever low contrast is left is on the version and on the card
      const card = window.locator(`[data-testid="artifact-card"][data-artifact-id="${id}"]`).first()
      if (report.left.length > 0) await expect(card.getByTestId('artifact-card-left')).toContainText('Left to fix:')
      else await expect(card.getByTestId('artifact-card-left')).toHaveCount(0)
      await card.scrollIntoViewIfNeeded()
      await shot(window, 'fix-pass-live-light')
      expect(pageErrors).toEqual([])
    } finally {
      await proxy.close()
    }
  })
})
