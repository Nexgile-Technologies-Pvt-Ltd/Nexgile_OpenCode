/**
 * ART-31 (#264): Save as artifact on a chat answer and on its inline blocks.
 *
 * - The answer's menu → Save as artifact on a 40-line Markdown answer makes a doc with the same
 *   text (named from its first heading, which the person can change) and a card under the answer.
 * - Save as artifact on a `slides` block makes a `slides` artifact with the same canvas JSON;
 *   saving it again makes v2 of the same artifact, never a second one.
 * - The artifact's Open in chat returns to that answer.
 * - It works on a chat from before this release: the chat is read back from disk after a restart
 *   (nothing about saving is stored with the answer).
 * - axe passes on the dialog, light and dark.
 *
 * Set ART31_SHOTS to a folder to keep screenshots.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const DECK = JSON.stringify({
  title: 'Board update',
  theme: 'light',
  aspectRatio: '16:9',
  slides: [
    { layout: 'title', title: 'Board update', subtitle: 'Q3 in one page' },
    { layout: 'bullets', title: 'Highlights', bullets: ['Revenue up 18%', 'Two new regions'] },
  ],
})

/** A 40-line answer: a heading, paragraphs and a list. */
const LONG = [
  '# Quarterly market summary',
  '',
  ...Array.from({ length: 12 }, (_, i) => [`## Region ${i + 1}`, `Demand in region ${i + 1} grew by ${i + 2}% on the quarter.`, '']).flat(),
  '- First takeaway',
  '- Second takeaway',
].join('\n')

const WITH_DECK = `Here is the deck for the board.\n\n\`\`\`slides\n${DECK}\n\`\`\`\n\nTell me what to change.`

let llm: FakeLlmServer

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const text = lastUserText(body)
  if (text.includes('SAVE_LONG')) return { content: LONG }
  if (text.includes('SAVE_DECK')) return { content: WITH_DECK }
  return undefined
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART31_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const call = <R,>(window: Page, fn: keyof Api, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn: fn as string, args }) as Promise<R>

async function go(window: Page, route: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, route)
}

const dialog = (window: Page) => window.getByTestId('save-artifact-dialog')
const answerTurn = (window: Page, text: string) => window.locator('[data-message-id]').filter({ has: transcriptMessage(window, text) })

interface Saved { id: string; type: string; name: string; currentVersion: number; savedFrom?: { sessionId: string; messageId: string; block?: string } }

test('ART-31: save an answer and a slides block as artifacts; a save again is v2; Open in chat returns; works after a restart', async ({ launch }) => {
  test.setTimeout(360_000)
  let running = await launch()
  let { window } = running
  await running.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id

  // Two answers: a long Markdown one and one holding a deck
  await sendPrompt(window, 'Summarise the market SAVE_LONG')
  await expect(transcriptMessage(window, 'Demand in region 12 grew by 13% on the quarter.')).toBeVisible({ timeout: 90_000 })
  await sendPrompt(window, 'Make the board deck SAVE_DECK')
  await expect(window.getByTestId('slides-block')).toBeVisible({ timeout: 90_000 })
  await expect(transcriptMessage(window, 'Tell me what to change.')).toBeVisible({ timeout: 30_000 })
  const sessionId = (await call<Array<{ id: string; hidden?: boolean }>>(window, 'getSessions')).find(s => !s.hidden)!.id

  // 1. Answer menu → Save as artifact: a doc named from its first heading, then a card under it
  const longTurn = answerTurn(window, 'Demand in region 1 grew by 2% on the quarter.')
  await longTurn.hover()
  await longTurn.getByTestId('message-actions').click()
  await window.getByRole('menuitem', { name: 'Save as creation' }).click()
  await expect(dialog(window)).toBeVisible()
  await expect(dialog(window)).toHaveAttribute('data-type', 'doc')
  await expect(window.getByTestId('save-artifact-name')).toHaveValue('Quarterly market summary')
  // It needs a name, of any number of words
  await window.getByTestId('save-artifact-name').fill(' ')
  await expect(window.getByTestId('save-artifact-confirm')).toBeDisabled()
  await window.getByTestId('save-artifact-name').fill('Summary')
  await expect(window.getByTestId('save-artifact-confirm')).toBeEnabled()
  await window.getByTestId('save-artifact-name').fill('Market summary Q3')
  await shot(window, 'art31-dialog-light')
  let violations = await scanAccessibility(window, '[data-testid="save-artifact-dialog"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await window.getByTestId('save-artifact-confirm').click()
  await expect(dialog(window)).toHaveCount(0)
  await expect(longTurn.getByTestId('artifact-card')).toHaveCount(1, { timeout: 15_000 })

  let list = await call<Saved[]>(window, 'listArtifacts', ws)
  const doc = list.find(a => a.type === 'doc')!
  expect(doc.name).toBe('Market summary Q3')
  expect(doc.savedFrom).toMatchObject({ sessionId })
  expect(doc.savedFrom!.block).toBeUndefined()
  const docVersion = await call<{ content: string; version: { author: string } }>(window, 'getArtifactVersion', ws, doc.id, 1)
  expect(docVersion.content.trim()).toBe(LONG.trim())
  expect(docVersion.content.split('\n').length).toBeGreaterThanOrEqual(40)
  expect(docVersion.version.author).toBe('user')
  await expect(longTurn.getByTestId('artifact-card')).toHaveAttribute('data-artifact-id', doc.id)
  await longTurn.getByTestId('artifact-card').scrollIntoViewIfNeeded()
  await shot(window, 'art31-card-light')

  // 2. The slides block's toolbar: a slides artifact with the same canvas JSON
  const deckTurn = answerTurn(window, 'Tell me what to change.')
  const saveBlock = deckTurn.getByTestId('slides-block').getByRole('button', { name: 'Save as creation' })
  await saveBlock.click()
  await expect(dialog(window)).toHaveAttribute('data-type', 'slides')
  await expect(window.getByTestId('save-artifact-name')).toHaveValue('Board update')
  await window.getByTestId('save-artifact-confirm').click()
  await expect(deckTurn.getByTestId('artifact-card')).toHaveCount(1, { timeout: 15_000 })
  list = await call<Saved[]>(window, 'listArtifacts', ws)
  const deck = list.find(a => a.type === 'slides')!
  expect(deck.savedFrom?.block).toMatch(/^line:\d+-\d+$/)
  const deckV1 = await call<{ content: string }>(window, 'getArtifactVersion', ws, deck.id, 1)
  expect(JSON.parse(deckV1.content)).toEqual(JSON.parse(DECK))

  // ... saving it again makes v2 of the same artifact
  await saveBlock.click()
  await expect(dialog(window)).toContainText('Saving again makes version 2')
  await expect(window.getByTestId('save-artifact-confirm')).toHaveText('Save version 2')
  await window.getByTestId('save-artifact-confirm').click()
  await expect(dialog(window)).toHaveCount(0)
  await expect.poll(async () => (await call<Saved[]>(window, 'listArtifacts', ws)).find(a => a.id === deck.id)?.currentVersion).toBe(2)
  expect((await call<Saved[]>(window, 'listArtifacts', ws)).filter(a => a.type === 'slides')).toHaveLength(1)
  await expect(deckTurn.getByTestId('artifact-card')).toHaveCount(1)
  await expect(deckTurn.getByTestId('artifact-card-status')).toContainText('Version 2')

  // 3. Open in chat on the doc returns to its answer
  await go(window, `artifacts/${doc.id}`)
  const viewer = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
  await expect(viewer).toBeVisible()
  await viewer.getByRole('button', { name: 'Open in chat' }).click()
  await expect(longTurn).toHaveAttribute('data-current', 'true', { timeout: 15_000 })
  await expect(longTurn).toBeInViewport()

  // 4. A chat read back from disk (as one from before this release): Save still works
  await running.app.close()
  running = await launch()
  window = running.window
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  await go(window, `allSessions/session/${sessionId}`)
  await expect(window.getByTestId('slides-block')).toBeVisible({ timeout: 60_000 })
  const restored = answerTurn(window, 'Demand in region 1 grew by 2% on the quarter.')
  await expect(restored.getByTestId('artifact-card')).toHaveCount(1, { timeout: 30_000 })
  // After the restart the transcript still scrolls to its end while the slides draw: a menu opened before that moved
  // off the screen with its message (macOS runner, run 48791788024). The menu is opened again until its item clicks.
  await expect(async () => {
    if (await window.getByRole('menu').count()) await window.keyboard.press('Escape')
    await restored.scrollIntoViewIfNeeded()
    await restored.hover()
    await restored.getByTestId('message-actions').click({ timeout: 3_000 })
    await window.getByRole('menuitem', { name: 'Save as creation' }).click({ timeout: 3_000 })
  }).toPass({ timeout: 45_000 })
  await expect(dialog(window)).toContainText('Saved before as “Market summary Q3”')
  await window.getByTestId('save-artifact-confirm').click()
  await expect.poll(async () => (await call<Saved[]>(window, 'listArtifacts', ws)).find(a => a.id === doc.id)?.currentVersion).toBe(2)

  // Dark: the dialog and the cards read in the dark theme
  await running.app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await restored.getByTestId('artifact-card').scrollIntoViewIfNeeded()
  await shot(window, 'art31-card-dark')
  const deckAgain = answerTurn(window, 'Tell me what to change.')
  await deckAgain.getByTestId('slides-block').getByRole('button', { name: 'Save as creation' }).click()
  await expect(dialog(window)).toBeVisible()
  await shot(window, 'art31-dialog-dark')
  violations = await scanAccessibility(window, '[data-testid="save-artifact-dialog"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await window.keyboard.press('Escape')
  await expect(dialog(window)).toHaveCount(0)
  expect(running.pageErrors).toEqual([])
})
