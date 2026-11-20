/**
 * Local images in a design and a deck, and a wide design that fits (from the real-model eval).
 *
 * - A design artifact whose image elements name a picture in the workspace draws that picture in
 *   the viewer. Before this, the viewer never read local images and drew "Image not found".
 * - A deck's image slide draws its picture on the stage and in the chat card's strip.
 * - Four desktop frames side by side fit the viewer whole. Zoom to fit used to stop at 25%, and that
 *   cut off the first and last frames.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, sendPrompt } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { currentWorkspace } from './support/artifacts'

/** A 2 × 2 PNG; its base64 starts with "iVBOR", which the frame's SVG carries once it is drawn. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4EKAARAwQCgAjzgTBCtp3dAAAAABJRU5ErkJggg==', 'base64')

let llm: FakeLlmServer
let picture = ''

const design = () => ({
  title: 'Hero options',
  frames: ['A', 'B', 'C', 'D'].map(letter => ({
    name: `Option ${letter}`,
    preset: 'desktop',
    background: '#F4EFE6',
    elements: [
      { type: 'text', x: 80, y: 120, w: 600, h: 160, text: `Option ${letter}`, fontSize: 64, bold: true },
      { type: 'image', x: 760, y: 120, w: 560, h: 640, src: picture, fit: 'cover', alt: 'Coffee' },
    ],
  })),
})

const deck = () => ({
  title: 'Roastery',
  slides: [
    { layout: 'title', title: 'Northwind', subtitle: 'Coffee by subscription' },
    { title: 'The roastery', image: picture, caption: 'Tuesday roast' },
  ],
})

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Noted.',
    respond: (body: any) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const last = messages.at(-1)
      if (last?.role === 'tool') return { content: 'Made it.' }
      if (last?.role !== 'user') return undefined
      const text = lastUserText(body)
      if (text.includes('IMAGES_DESIGN')) return { toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'design', name: 'Hero options', description: 'Four hero options.', icon: 'palette', content: JSON.stringify(design()) } }] }
      if (text.includes('IMAGES_DECK')) return { toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'slides', name: 'Roastery tour', description: 'Two slides with a photo.', icon: 'presentation', content: JSON.stringify(deck()) } }] }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** Whether a frame's drawn SVG carries the PNG. */
const drawsPicture = (img: Locator) => img.evaluate((el: HTMLImageElement) => decodeURIComponent(el.src).includes('iVBOR'))

test('a design and a deck draw their local images, and four desktop frames fit the viewer', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const ws = await currentWorkspace(window)
  mkdirSync(join(ws.rootPath, 'assets'), { recursive: true })
  picture = join(ws.rootPath, 'assets', 'roastery.png')
  writeFileSync(picture, PNG)
  // Each request repeats the chat so far, so a result is counted once by its artifact's id
  const created = () => [...new Set(llm.requests.flatMap(r => toolResultTexts(r.body)).filter(t => t.includes('"action": "created"')).map(t => JSON.parse(t).id as string))]

  // Both made in the chat first: the deck's card strip draws its picture
  await sendPrompt(window, 'Three hero options IMAGES_DESIGN')
  await expect.poll(() => created().length, { timeout: 90_000 }).toBe(1)
  const designId = created()[0]!
  await sendPrompt(window, 'A short deck IMAGES_DECK')
  await expect.poll(() => created().length, { timeout: 90_000 }).toBe(2)
  const deckId = created()[1]!
  const preview = window.locator('[data-testid="artifact-card-preview"]').filter({ has: window.getByTestId('slides-card-strip') }).last()
  const cardSlides = preview.getByTestId('slides-card-strip').locator('img')
  await expect(cardSlides).toHaveCount(2)
  await expect.poll(() => drawsPicture(cardSlides.nth(1)), { timeout: 15_000 }).toBe(true)

  // ── The design ──
  await window.evaluate(id => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, designId)
  const view = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
  await expect(view).toHaveAttribute('data-artifact-id', designId)
  const canvas = view.getByTestId('design-artifact-canvas')
  const frames = canvas.locator('[data-design-frame] img')
  await expect(frames).toHaveCount(4)
  for (let i = 0; i < 4; i++) await expect.poll(() => drawsPicture(frames.nth(i)), { timeout: 15_000 }).toBe(true)
  // Fitted: the first and last frames are inside the canvas
  await window.waitForTimeout(500)
  const area = (await canvas.boundingBox())!
  const first = (await frames.first().boundingBox())!
  const lastFrame = (await frames.last().boundingBox())!
  expect(first.x).toBeGreaterThanOrEqual(area.x - 1)
  expect(lastFrame.x + lastFrame.width).toBeLessThanOrEqual(area.x + area.width + 1)
  await view.screenshot({ path: testInfo.outputPath('design-images-fit.png') })

  // ── The deck ──
  await window.evaluate(id => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, deckId)
  await expect(view).toHaveAttribute('data-artifact-id', deckId)
  const viewer = view.getByTestId('slides-viewer')
  await viewer.getByTestId('slides-position').waitFor()
  await window.keyboard.press('Escape')
  await viewer.locator('[data-testid="slides-filmstrip"] button, [data-testid="slides-strip-narrow"] button').filter({ visible: true }).nth(1).click()
  await expect(viewer.getByTestId('slides-position')).toContainText('Slide 2 of 2')
  // The stage and slide 2's thumbnail both carry the picture
  await expect.poll(() => viewer.locator('img:visible').evaluateAll(imgs => imgs.filter(img => decodeURIComponent((img as HTMLImageElement).src).includes('iVBOR')).length), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await view.screenshot({ path: testInfo.outputPath('deck-image.png') })

  expect(pageErrors).toEqual([])
})
