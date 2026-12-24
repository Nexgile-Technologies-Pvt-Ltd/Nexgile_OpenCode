/**
 * A deck beside the chat and in its card (follow-up to ART-55, from a probe with a real model).
 *
 * - In the side panel (about 500 px), the slides viewer fits. The stage, the toolbar and the
 *   Download button all stay inside the panel. Below 640 px of its own width the filmstrip gives way
 *   to a row of slides under the stage (it used to follow the window's width and took a third of the panel).
 * - The chat card's preview shows the first four slides, drawn, instead of the viewer's toolbar
 *   over an empty stage.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'

const DECK = {
  title: 'Four-day week pilot',
  theme: 'studio',
  slides: [
    { layout: 'title', kicker: 'Proposal', title: 'A four-day week, without losing a quarter', subtitle: 'A 90-day pilot on two teams', meta: 'People team · December 2026' },
    { kicker: 'The numbers', title: 'Output per paid hour rose 12% in the trial', stats: [{ value: '32 h', label: 'Hours a week' }, { value: '+12%', label: 'Output per hour' }, { value: '−30%', label: 'Attrition' }] },
    { title: 'Meetings shrank, focused work held', chart: { type: 'bar', labels: ['Meetings', 'Admin', 'Focus'], series: [{ name: 'Before', values: [9, 6, 25] }, { name: 'After', values: [5, 4, 23] }] } },
    { title: 'Two teams for 90 days', options: [{ title: 'Two teams', subtitle: '90 days', recommended: true, points: ['Low risk'] }, { title: 'Company-wide', subtitle: 'Day one', points: ['High risk'] }] },
    { layout: 'closing', subtitle: 'Decide by 4 December' },
  ],
}

let llm: FakeLlmServer

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages.at(-1)
  if (last?.role === 'tool') return { content: 'The deck is beside the chat.' }
  if (last?.role !== 'user' || !lastUserText(body).includes('DECK_PANEL')) return undefined
  return { toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'slides', name: 'Four-day week pilot', description: 'A five-slide case for a 90-day four-day-week pilot.', icon: 'presentation', content: JSON.stringify(DECK) } }] }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

const box = async (locator: Locator) => (await locator.boundingBox())!

async function expectInside(inner: Locator, outer: Locator, what: string) {
  const a = await box(inner)
  const b = await box(outer)
  expect(Math.round(a.x + a.width), `${what}: right edge ${Math.round(a.x + a.width)} past ${Math.round(b.x + b.width)}`).toBeLessThanOrEqual(Math.round(b.x + b.width) + 1)
  expect(a.x).toBeGreaterThanOrEqual(b.x - 1)
}

test('a deck fits the side panel, and its card shows its first slides', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const composer = window.locator('[contenteditable="true"]').first()
  await composer.click()
  await window.keyboard.type('Pitch a four-day week DECK_PANEL')
  await window.keyboard.press('Enter')

  const panel = window.getByTestId('artifact-side-panel')
  await expect(panel).toBeVisible({ timeout: 90_000 })
  await expect(transcriptMessage(window, 'The deck is beside the chat.')).toBeVisible({ timeout: 30_000 })
  const viewer = panel.getByTestId('slides-viewer')
  await expect(viewer).toBeVisible()
  const panelWidth = (await box(panel)).width
  expect(panelWidth).toBeLessThan(640)

  // Everything stays inside the panel; the filmstrip is folded at this width
  await expect(viewer.getByTestId('slides-filmstrip')).toBeHidden()
  await expectInside(viewer, panel, 'viewer')
  await expectInside(viewer.locator('img:visible').first(), panel, 'stage')
  await expectInside(viewer.getByRole('button', { name: 'Present' }), panel, 'Present')
  await expectInside(viewer.getByRole('button', { name: 'Export' }), panel, 'Export')
  await expect.poll(() => viewer.locator('img:visible').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  // The slides sit in a row under the stage; one goes to its slide
  const strip = viewer.getByTestId('slides-strip-narrow')
  await expect(strip.getByRole('button')).toHaveCount(5)
  await expectInside(strip, panel, 'slide row')
  await strip.getByRole('button').nth(2).click()
  await expect(viewer.getByTestId('slides-position')).toContainText('Slide 3 of 5')
  await strip.getByRole('button').nth(0).click()
  await panel.screenshot({ path: testInfo.outputPath('deck-side-panel.png') })

  // Escape with the Export menu open closes the menu, not the deck (#1113)
  const exportButton = viewer.getByRole('button', { name: 'Export' })
  await exportButton.click()
  await expect(window.getByRole('menuitem', { name: /PowerPoint/ })).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toHaveCount(0)
  await expect(viewer).toBeVisible()

  // An export that fails says so in a notice, not only in the button's tooltip
  await window.evaluate(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (done) { HTMLCanvasElement.prototype.toBlob = toBlob; done(null) }
  })
  await exportButton.click()
  await window.getByRole('menuitem', { name: /slide as PNG/ }).click()
  await expect(window.locator('[data-sonner-toast]').filter({ hasText: 'Export failed: Could not encode PNG' })).toBeVisible()

  // The card: four drawn slides
  const preview = window.getByTestId('artifact-card-preview').first()
  const cardStrip = preview.getByTestId('slides-card-strip')
  await expect(cardStrip).toBeVisible()
  await expect(cardStrip.locator('img')).toHaveCount(4)
  await expect.poll(() => cardStrip.locator('img').evaluateAll(imgs => imgs.every(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await preview.locator('xpath=ancestor::*[@data-testid="artifact-card"][1]').screenshot({ path: testInfo.outputPath('deck-card.png') }).catch(() => preview.screenshot({ path: testInfo.outputPath('deck-card.png') }))

  expect(pageErrors).toEqual([])
})
