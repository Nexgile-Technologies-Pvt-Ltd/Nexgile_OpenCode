/**
 * ART-38 (#271): version history, compare and restore.
 *
 * - Three agent versions (a scripted model on the Pi backend) and one edit of yours show four
 *   entries in History, newest first, with the right authors and the chat that wrote them.
 * - The list moves with the arrow keys; Enter opens a version.
 * - Compare v1 and v2 of a doc marks the changed paragraph, side by side and inline; compare of a
 *   deck marks the changed slide.
 * - Restore v1 writes v5 equal to v1, by you; v2 to v4 are unchanged.
 * - axe passes on the history list and the compare view, light and dark.
 *
 * Set ART38_SHOTS to a folder to keep screenshots.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI
const T = (name: string) => `mcp__session__${name}`

const V1 = '# Launch plan\n\nShip the beta on Friday.\n\n## Steps\n\n1. Freeze the branch.\n'
const V2 = '# Launch plan\n\nShip the beta on Monday, after the review.\n\n## Steps\n\n1. Freeze the branch.\n'
const V3 = `${V2}2. Tell the design partners.\n`
const V4 = `${V3}\n## Risks\n\nThe payment provider may slip.\n`

let llm: FakeLlmServer
let planId = ''

function chatTurn(text: string): FakeToolCall[] | undefined {
  if (text.includes('HIST_ONE')) return [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The one-page launch plan for the beta.', icon: 'list', content: V1 } }]
  if (text.includes('HIST_TWO')) return [{ name: T('update_artifact'), arguments: { id: planId, base: 1, content: V2, changeNote: 'Moved the date to Monday' } }]
  if (text.includes('HIST_THREE')) return [{ name: T('update_artifact'), arguments: { id: planId, base: 2, content: V3, changeNote: 'Added the partners step' } }]
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done with the plan.' }
  if (last?.role !== 'user') return undefined
  const calls = chatTurn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

test.beforeEach(async () => {
  planId = ''
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART38_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const call = <R,>(window: Page, fn: keyof Api, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn: fn as string, args }) as Promise<R>

async function openArtifact(window: Page, id: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, `artifacts/${id}`)
}

const rows = (window: Page) => window.getByTestId('artifact-history-row')
const row = (window: Page, n: number) => window.locator(`[data-testid="artifact-history-row"][data-version="${n}"]`)
const viewer = (window: Page) => window.locator('[data-testid="artifact-view"][data-surface="viewer"]')

test('ART-38: history lists authors, compares and restores', async ({ launch }) => {
  test.setTimeout(360_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id

  // Three agent versions, from three turns of one chat
  await sendPrompt(window, 'Write a one-page launch plan HIST_ONE')
  await expect(window.getByTestId('artifact-card')).toHaveCount(1, { timeout: 90_000 })
  // While the tool runs the card is the "writing" one, with no id yet: HIST_TWO then asked for artifact "null"
  // (macOS runner, Tests run 48910232844)
  await expect(window.getByTestId('artifact-card').first()).toHaveAttribute('data-artifact-id', /.+/, { timeout: 30_000 })
  planId = (await window.getByTestId('artifact-card').first().getAttribute('data-artifact-id'))!
  await expect(transcriptMessage(window, 'Done with the plan.')).toBeVisible({ timeout: 30_000 })
  // A version that is not written says why: the tool's answer to the model (on Windows, run 48623266650,
  // HIST_TWO's update_artifact failed in 6 ms and the card never came; the chat showed only "1 failed")
  const cards = (count: number) => expect(window.getByTestId('artifact-card')).toHaveCount(count, { timeout: 90_000 }).catch((error: Error) => {
    throw new Error(`${error.message}\nThe last tool answer: ${llm.requests.flatMap(r => toolResultTexts(r.body)).at(-1) ?? '(none)'}`)
  })
  await sendPrompt(window, 'Move it to Monday HIST_TWO')
  await cards(2)
  await sendPrompt(window, 'Add the partners step HIST_THREE')
  await cards(3)
  await expect(transcriptMessage(window, 'Done with the plan.').last()).toBeVisible({ timeout: 30_000 })
  const chatTitle = (await call<Array<{ id: string; name?: string; hidden?: boolean }>>(window, 'getSessions')).find(s => !s.hidden)

  // ... and one edit of yours
  await call(window, 'updateArtifact', ws, planId, { base: 3, content: V4, changeNote: 'Added risks' })

  // 1. History: four entries, newest first, with the right authors
  await openArtifact(window, planId)
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v4 of 4')
  await viewer(window).getByRole('tab', { name: 'History' }).click()
  await expect(rows(window)).toHaveCount(4)
  await expect(rows(window)).toHaveCount(4)
  expect(await rows(window).evaluateAll(els => els.map(el => `${el.getAttribute('data-version')}:${el.getAttribute('data-author')}`))).toEqual(['4:user', '3:agent', '2:agent', '1:agent'])
  await expect(row(window, 4).getByTestId('artifact-history-author')).toHaveText('You')
  await expect(row(window, 3).getByTestId('artifact-history-author')).toHaveText('Agent')
  await expect(row(window, 2).getByTestId('artifact-history-note')).toHaveText('Moved the date to Monday')
  await expect(row(window, 4)).toHaveAttribute('data-state', 'latest')
  if (chatTitle?.name) await expect(row(window, 1)).toContainText(chatTitle.name)
  await expect(row(window, 1).getByRole('button', { name: /^Open the chat/ })).toBeVisible()
  await expect(row(window, 4).getByRole('button', { name: 'Restore v4 as a new version' })).toBeDisabled()
  await shot(window, 'art38-history-light')
  let violations = await scanAccessibility(window, '[data-testid="artifact-history"]')
  expect(violations, formatViolations(violations)).toEqual([])

  // 2. Keyboard: arrows move through the list, Enter opens
  await row(window, 4).getByTestId('artifact-history-open').focus()
  await window.keyboard.press('ArrowDown')
  await expect(row(window, 3).getByTestId('artifact-history-open')).toBeFocused()
  await window.keyboard.press('ArrowDown')
  await window.keyboard.press('ArrowUp')
  await expect(row(window, 3).getByTestId('artifact-history-open')).toBeFocused()
  await window.keyboard.press('End')
  await expect(row(window, 1).getByTestId('artifact-history-open')).toBeFocused()
  await window.keyboard.press('ArrowUp')
  await window.keyboard.press('Enter')
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v2 of 4')
  await expect(viewer(window).getByTestId('artifact-newer-banner')).toContainText('Viewing v2 of 4')
  await expect(viewer(window).getByTestId('artifact-content')).toContainText('Ship the beta on Monday, after the review.')

  // 3. Compare v1 and v2: the changed paragraph is marked, side by side and inline
  await viewer(window).getByRole('tab', { name: 'History' }).click()
  await row(window, 1).getByRole('button', { name: 'Compare v1' }).click()
  const compare = window.getByTestId('artifact-compare')
  await expect(compare).toHaveAttribute('data-from', '1')
  await expect(compare).toHaveAttribute('data-to', '4')
  await compare.getByLabel('To').selectOption('2')
  await expect(compare).toHaveAttribute('data-to', '2')
  const split = compare.getByTestId('artifact-compare-split')
  await expect(split.locator('tr[data-kind="changed"]')).toHaveCount(1)
  await expect(split.locator('tr[data-kind="changed"]')).toContainText('Ship the beta on Friday.')
  await expect(split.locator('tr[data-kind="changed"]')).toContainText('Ship the beta on Monday, after the review.')
  await expect(split.locator('tr[data-kind="same"]').filter({ hasText: '## Steps' })).toHaveCount(1)
  await shot(window, 'art38-compare-light')
  violations = await scanAccessibility(window, '[data-testid="artifact-compare"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(window.locator('html')).toHaveClass(/dark/)
  await window.waitForTimeout(300)
  await shot(window, 'art38-compare-dark')
  violations = await scanAccessibility(window, '[data-testid="artifact-compare"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  await compare.getByRole('radio', { name: 'Inline' }).click()
  const inline = compare.getByTestId('artifact-compare-inline')
  await expect(inline.locator('tr[data-kind="removed"]')).toHaveText(/Ship the beta on Friday\./)
  await expect(inline.locator('tr[data-kind="added"]')).toHaveText(/Ship the beta on Monday, after the review\./)
  await compare.getByRole('button', { name: 'Swap the versions' }).click()
  await expect(compare).toHaveAttribute('data-from', '2')
  await compare.getByRole('radio', { name: 'Side by side' }).click()
  await compare.getByRole('button', { name: 'Back to history' }).click()
  await expect(rows(window)).toHaveCount(4)

  // 4. Restore v1: v5 equals v1, by you; v2 to v4 are unchanged
  const before = await call<Array<{ n: number; digest: string }>>(window, 'listArtifactVersions', ws, planId)
  await row(window, 1).getByRole('button', { name: 'Restore v1 as a new version' }).click()
  await expect(rows(window)).toHaveCount(5)
  await expect(row(window, 5)).toContainText('Restored from v1')
  await expect(row(window, 5)).toHaveAttribute('data-author', 'user')
  const v5 = await call<{ content: string }>(window, 'getArtifactVersion', ws, planId, 5)
  expect(v5.content).toBe(V1)
  const after = await call<Array<{ n: number; digest: string }>>(window, 'listArtifactVersions', ws, planId)
  for (const n of [2, 3, 4]) expect(after.find(v => v.n === n)!.digest).toBe(before.find(v => v.n === n)!.digest)
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v5 of 5')

  // 5. A deck: compare marks the changed slide
  const deck = (steps: string[]) => JSON.stringify({ title: 'Launch deck', slides: [
    { layout: 'title', title: 'Launch deck' },
    { layout: 'bullets', title: 'Steps', bullets: steps },
    { layout: 'bullets', title: 'Risks', bullets: ['The payment provider may slip'] },
  ] })
  const created = await call<{ id: string }>(window, 'createArtifact', ws, { type: 'slides', name: 'Launch deck', description: 'The launch in three slides.', icon: 'slides', content: deck(['Freeze the branch']) })
  await call(window, 'updateArtifact', ws, created.id, { base: 1, content: deck(['Freeze the branch', 'Tell the partners']) })
  await openArtifact(window, created.id)
  await expect(viewer(window)).toHaveAttribute('data-artifact-id', created.id)
  await viewer(window).getByRole('tab', { name: 'History' }).click()
  await row(window, 1).getByRole('button', { name: 'Compare v1' }).click()
  const slides = window.getByTestId('artifact-compare-slides')
  await expect(slides.locator('li')).toHaveCount(3)
  expect(await slides.locator('li').evaluateAll(els => els.map(el => `${el.getAttribute('data-status')}:${el.textContent}`))).toEqual([
    'same:SameSlide 1: Launch deck',
    'changed:ChangedSlide 2: Steps',
    'same:SameSlide 3: Risks',
  ])
  await shot(window, 'art38-compare-slides')
  expect(running.pageErrors).toEqual([])
})
