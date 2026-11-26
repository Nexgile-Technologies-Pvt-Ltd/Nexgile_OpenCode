/**
 * On Windows the caption buttons (minimize, maximize, close) sit in the window's top-right corner, in the
 * top layer above every dialog (TitleBar.tsx WindowsCaptionButtons). Dialogs keep their top below them
 * (--modal-clear-top, index.css and ui/dialog.tsx), at any zoom, so a large or zoomed-in dialog such as
 * Settings never runs under the buttons.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

interface Geometry {
  /** The caption buttons' strip, in the page's pixels: from `left` to the window's right edge, 0 to `height` */
  strip: { left: number; height: number } | null
  dialog: { top: number; bottom: number; left: number; right: number }
  close: { top: number; bottom: number; left: number; right: number }
  viewport: { width: number; height: number }
}

async function settingsGeometry(window: Page): Promise<Geometry> {
  const page = await window.evaluate(() => {
    const caption = document.querySelector('[data-window-caption]')
    const area = caption && caption.checkVisibility() ? caption.getBoundingClientRect() : null
    const dialog = document.querySelector('[data-slot="dialog-content"]')!.getBoundingClientRect()
    return {
      strip: area ? { left: area.left, height: area.bottom } : null,
      dialog: { top: dialog.top, bottom: dialog.bottom, left: dialog.left, right: dialog.right },
      viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight },
    }
  })
  const close = (await window.getByRole('dialog').getByRole('button', { name: 'Close' }).boundingBox())!
  return { ...page, close: { top: close.y, bottom: close.y + close.height, left: close.x, right: close.x + close.width } }
}

function expectClearOfButtons(g: Geometry, what: string): void {
  expect(g.dialog.bottom, `${what}: the dialog ends inside the window`).toBeLessThanOrEqual(g.viewport.height)
  if (!g.strip) return // no caption buttons over the page (not Windows)
  expect(g.dialog.top, `${what}: the dialog starts below the caption buttons (${g.dialog.top} vs ${g.strip.height})`).toBeGreaterThanOrEqual(g.strip.height + 1)
  const overlaps = g.close.right > g.strip.left && g.close.top < g.strip.height
  expect(overlaps, `${what}: the dialog's close button is not under the caption buttons`).toBe(false)
}

test('dialogs stay below the window caption buttons, also zoomed in', async ({ launch }) => {
  test.setTimeout(120_000)
  const launched = await launch()
  const { window } = launched
  await enterWithoutConnection(window)
  const screenScale = await window.evaluate(() => globalThis.devicePixelRatio)

  for (const zoom of [1, 1.5]) {
    await launched.app.evaluate(({ BrowserWindow }, factor) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(factor), zoom)
    await expect.poll(() => window.evaluate(() => globalThis.devicePixelRatio)).toBeCloseTo(screenScale * zoom, 2)
    await openSettingsPage(window, 'App')
    await expect(window.getByRole('dialog')).toBeVisible()
    // Wait for the opening animation to settle
    await window.waitForTimeout(400)
    const g = await settingsGeometry(window)
    if (zoom === 1 && process.platform === 'win32') expect(g.strip, 'Windows shows its caption buttons').not.toBeNull()
    expectClearOfButtons(g, `Settings at ${zoom * 100}%`)
    if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, `dialog-zoom-${zoom * 100}.png`) })
    await closeSettings(window)
  }
})
