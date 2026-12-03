/**
 * Two viewer fixes from the live artifact audit, end to end in the app:
 * - a document written in Arabic reads right to left: the viewer sets `dir="rtl"` (headings and
 *   paragraphs start at the right, the table's first column is on the right), and its HTML, PDF and
 *   Word exports are right to left too;
 * - a whiteboard, once fitted with its Zoom to fit, fits itself again when its viewer changes size,
 *   until the person pans or zooms.
 *
 * Set E2E_SCREENSHOT_DIR to keep screenshots.
 */

import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { currentWorkspace, openArtifactPage, readExport, seedArtifact, type WorkspaceRef } from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  await window.screenshot({ path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`) })
}

async function exportTo(window: Page, ws: WorkspaceRef, id: string, format: string, folder: string): Promise<string> {
  mkdirSync(folder, { recursive: true })
  await window.evaluate(async ({ ws, request }) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    return api.exportArtifact(ws, request as never)
  }, { ws: ws.id, request: { id, format, destination: 'folder', folder } })
  const [file] = readdirSync(folder)
  expect(file, `${format} wrote nothing`).toBeTruthy()
  return join(folder, file!)
}

const ARABIC_DOC = `# ورقة ترحيب للطلاب الجدد

أهلاً بكم في مدرسة النور للغات. تبدأ الدروس يوم ٥ يناير ٢٠٢٧.

## ما تحتاجه

- دفتر جديد
- قلم

| البند | التفاصيل |
| --- | --- |
| القاعة | ١٢ |
| المعلمة | الأستاذة ليلى حداد |
`

test('an Arabic document reads right to left in the viewer and in its HTML, PDF and Word exports', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 900) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const { config } = await seedArtifact(window, ws, 'doc', { name: 'Welcome sheet', content: ARABIC_DOC })
  const view = await openArtifactPage(window, config.id)

  const doc = view.locator('[dir="rtl"]').first()
  await expect(doc).toBeVisible()
  const heading = doc.getByRole('heading', { level: 1 })
  await expect(heading).toBeVisible()
  // The heading starts at the right edge of the text column, as Arabic is read
  const layout = await heading.evaluate((el) => {
    const style = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(el)
    const text = range.getBoundingClientRect()
    return { direction: style.direction, right: box.right, textRight: text.right, textLeft: text.left, left: box.left }
  })
  expect(layout.direction).toBe('rtl')
  expect(Math.abs(layout.right - layout.textRight)).toBeLessThan(4)
  expect(layout.textLeft - layout.left).toBeGreaterThan(40)
  // The table's first column is on the right
  const cells = doc.locator('table tr').first().locator('th')
  const first = await cells.nth(0).boundingBox()
  const second = await cells.nth(1).boundingBox()
  expect(first!.x).toBeGreaterThan(second!.x)
  await shot(window, 'rtl-doc-viewer')

  const html = readFileSync(await exportTo(window, ws, config.id, 'html', join(profile.home, 'rtl', 'html')), 'utf8')
  expect(html).toContain('<html dir="rtl">')
  const docx = readExport(await exportTo(window, ws, config.id, 'docx', join(profile.home, 'rtl', 'docx')), 'docx')
  const xml = docx.entry!('word/document.xml')
  expect(xml).toContain('<w:bidi/>')
  expect(xml).toContain('<w:rtl/>')
  expect(xml).toContain('<w:bidiVisual/>')
  expect(readExport(await exportTo(window, ws, config.id, 'pdf', join(profile.home, 'rtl', 'pdf')), 'pdf').pages).toBeGreaterThanOrEqual(1)
  expect(pageErrors).toEqual([])
})

test('a whiteboard fits again when its viewer changes size, until the person pans', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1600, 900) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  // A wide board (four columns), so the area's width decides the fit
  const columns = ['Went well', 'To improve', 'Actions', 'Questions']
  const board = {
    title: 'Wide retro',
    layout: 'columns',
    items: [
      ...columns.map((label, i) => ({ id: `f${i}`, type: 'frame', label })),
      ...columns.map((label, i) => ({ id: `s${i}`, type: 'sticky', frame: `f${i}`, text: `${label}: one note`, tone: 'neutral' })),
    ],
  }
  const { config } = await seedArtifact(window, ws, 'whiteboard', { name: 'Wide retro', content: JSON.stringify(board) })
  const view = await openArtifactPage(window, config.id)
  const area = view.getByTestId('whiteboard-area')
  await expect(area).toBeVisible()
  // The board's own zoom (the viewer has a zoom button of its own)
  const zoom = view.locator('span.tabular-nums').filter({ hasText: /^\d+%$/ }).first()
  await expect(zoom).toHaveText(/^\d+%$/)
  // Too wide to read whole, the board opens at a readable zoom from its top-left (eded15080); the
  // board's Zoom to fit shows it whole, and from then on a resize fits it again
  const opened = parseInt(await zoom.innerText(), 10)
  await view.getByRole('button', { name: 'Zoom to fit', exact: true }).click()
  await expect.poll(async () => parseInt(await zoom.innerText(), 10)).toBeLessThan(opened)
  const wide = parseInt(await zoom.innerText(), 10)
  // The viewer narrows (a side panel, a phone): the board fits the smaller area
  const width = (px: string) => area.evaluate((el, px) => { (el as HTMLElement).style.width = px }, px)
  await width('420px')
  await expect.poll(async () => parseInt(await zoom.innerText(), 10), { timeout: 10_000 }).toBeLessThan(wide)
  const narrow = await zoom.innerText()
  // Every column is in view: the board's right edge is inside the area
  const areaBox = (await area.boundingBox())!
  const last = (await view.getByText('Questions: one note').boundingBox())!
  expect(last.x + last.width).toBeLessThanOrEqual(areaBox.x + areaBox.width + 1)
  await shot(window, 'whiteboard-fit-narrow')

  // The person pans: their view is kept when the area changes size again
  await window.mouse.move(areaBox.x + 6, areaBox.y + areaBox.height - 6)
  await window.mouse.down()
  await window.mouse.move(areaBox.x + 40, areaBox.y + areaBox.height - 30, { steps: 5 })
  await window.mouse.up()
  await width('')
  await window.waitForTimeout(500)
  expect(await zoom.innerText()).toBe(narrow)
  expect(pageErrors).toEqual([])
})
