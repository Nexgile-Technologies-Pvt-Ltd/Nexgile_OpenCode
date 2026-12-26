/**
 * A page whose script draws in the theme it finds at load, when the theme is switched while it is open
 * (ART-12): the diagram and the chart are drawn again in the colours of the new theme, and what the
 * person typed is still there. In the creation's own view (its Show in dark button) and in the page view
 * (the app's theme). A page that listens for the change itself keeps its frame.
 */
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { Page } from '@playwright/test'
import { openArtifactPage, openPageByName, setAppTheme } from './support/artifacts'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'

/** Mermaid takes a theme, the chart a colour of the page: both chosen once, by `draw`. */
const page = (title: string, start: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="kit:chart.js"></script>
<script src="kit:mermaid.js"></script>
<style>
  :root { color-scheme: light; --paper: #ffffff; --ink: #14181a; }
  @media (prefers-color-scheme: dark) { :root { color-scheme: dark; --paper: #14181a; --ink: #f2f5f6; } }
  body { margin: 0; padding: 24px; background: var(--paper); color: var(--ink); font: 15px/1.6 system-ui, sans-serif; }
  .chart { height: 200px; }
</style>
</head>
<body>
<h1>${title}</h1>
<label>Note <input id="note"></label>
<div id="flow"></div>
<div class="chart"><canvas id="chart" role="img" aria-label="Loaves"></canvas></div>
<script>
  var chart
  function draw() {
    var dark = matchMedia('(prefers-color-scheme: dark)').matches
    var ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim()
    if (chart) chart.destroy()
    chart = new Chart(document.getElementById('chart'), { type: 'bar', data: { labels: ['Mon', 'Tue'], datasets: [{ label: 'Loaves', data: [4, 7], backgroundColor: ink }] }, options: { animation: false, maintainAspectRatio: false } })
    document.body.dataset.chartInk = ink
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' })
    mermaid.render('drawn' + Date.now(), 'sequenceDiagram\\n  Oven->>Shelf: loaves').then(function (out) { document.getElementById('flow').innerHTML = out.svg })
  }
  window.startedAt = String(performance.timeOrigin)
  ${start}
</script>
</body>
</html>
`

async function createPage(window: Page, name: string, start: string): Promise<string> {
  return window.evaluate(async ({ name, content }) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.createPage(workspace!.id, { name, kind: 'interactive', content })
    return (await api.getPages(workspace!.id)).find(made => made.config.name === name)!.config.slug
  }, { name, content: page(name, start) })
}

/** The colour of the message above the arrow, and the ink the chart was drawn with. */
async function expectDrawn(window: Page, title: string, theme: 'light' | 'dark'): Promise<void> {
  const frame = window.frameLocator(`iframe[title="${title}"], iframe[title="Page: ${title}"]`)
  await expect(frame.locator('#flow .messageText')).toHaveCSS('fill', theme === 'dark' ? 'rgb(211, 211, 211)' : 'rgb(51, 51, 51)', { timeout: 30_000 })
  await expect(frame.locator('body')).toHaveAttribute('data-chart-ink', theme === 'dark' ? '#f2f5f6' : '#14181a')
  await expect(frame.locator('body')).toHaveCSS('background-color', theme === 'dark' ? 'rgb(20, 24, 26)' : 'rgb(255, 255, 255)')
}

test('a diagram and a chart follow a switch of the theme, and the typed text stays', async ({ launch }, testInfo) => {
  test.setTimeout(150_000)
  const { app, window, pageErrors } = await launch()
  // Playwright answers prefers-color-scheme for every new frame unless told not to; here the app does
  await window.emulateMedia({ colorScheme: null })
  await setAppTheme(app, window, 'light')
  await enterWithoutConnection(window)
  const once = await createPage(window, 'Bakery flow', 'draw()')
  const listens = await createPage(window, 'Bakery watch', "var scheme = matchMedia('(prefers-color-scheme: dark)'); scheme.addEventListener('change', draw); draw()")

  // The creation's own view, by its button
  await openArtifactPage(window, once)
  await expectDrawn(window, 'Bakery flow', 'light')
  const frame = window.frameLocator('iframe[title="Page: Bakery flow"], iframe[title="Bakery flow"]')
  await frame.locator('#note').fill('Zwölf Brote, 十二 🥖')
  await window.getByRole('button', { name: 'Show in dark', exact: true }).click()
  await expectDrawn(window, 'Bakery flow', 'dark')
  await expect(frame.locator('#note')).toHaveValue('Zwölf Brote, 十二 🥖')
  await window.screenshot({ path: testInfo.outputPath('redrawn-dark.png') })
  await window.getByRole('button', { name: 'Show in light', exact: true }).click()
  await expectDrawn(window, 'Bakery flow', 'light')
  await expect(frame.locator('#note')).toHaveValue('Zwölf Brote, 十二 🥖')

  // A page that redraws by itself is not loaded a second time
  await openArtifactPage(window, listens)
  await expectDrawn(window, 'Bakery watch', 'light')
  const watching = window.frameLocator('iframe[title="Page: Bakery watch"], iframe[title="Bakery watch"]')
  const startedAt = await watching.locator('body').evaluate(() => (window as unknown as { startedAt: string }).startedAt)
  await window.getByRole('button', { name: 'Show in dark', exact: true }).click()
  await expectDrawn(window, 'Bakery watch', 'dark')
  expect(await watching.locator('body').evaluate(() => (window as unknown as { startedAt: string }).startedAt)).toBe(startedAt)

  // The page view, by the app's theme
  await openPageByName(window, 'Bakery flow')
  await expectDrawn(window, 'Bakery flow', 'light')
  await setAppTheme(app, window, 'dark')
  await expectDrawn(window, 'Bakery flow', 'dark')
  expect(pageErrors).toEqual([])
})
