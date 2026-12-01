/** CI-branch diagnostic only (never on main): the screen and window sizes the e2e app gets on each OS. */
import { expect, test } from './support/fixtures'

test('CI diagnostic: screen and window size', async ({ launch }) => {
  const { app, window } = await launch()
  const before = await app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows()[0]!
    const d = screen.getPrimaryDisplay()
    return { workArea: d.workArea, size: d.size, scale: d.scaleFactor, bounds: w.getBounds(), content: w.getContentBounds() }
  })
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await window.waitForTimeout(500)
  const after = await app.evaluate(({ BrowserWindow }) => ({ bounds: BrowserWindow.getAllWindows()[0]!.getBounds() }))
  const inner = await window.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }))
  console.log(`CI-DIAG ${process.platform} ${JSON.stringify({ before, after, inner })}`)
  expect(inner.w).toBeGreaterThan(0)
})
