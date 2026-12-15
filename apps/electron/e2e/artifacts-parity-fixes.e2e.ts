/**
 * Fixes from the artifact design parity audit (25 Nov 2026), end to end in the app:
 * - a KPI written as { value: 186500, unit: "£K" } shows "£186.5K", never "£187KK";
 * - a dashboard with KPIs and a table but no chart offers no PNG or SVG export (PNG used to be
 *   offered and fail with "has no chart to export"), and Copy gives its text;
 * - a doc's HTML download looks like the viewer: the kit's faces inlined, its title and byline,
 *   a contents list, light and dark, and nothing asked of the network;
 * - `<ul class="ui-hero-stats">` draws no list bullets beside the hero's figures.
 *
 * Set E2E_SCREENSHOT_DIR to keep screenshots.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { closeWithEscape, enterWithoutConnection } from './support/setup'
import { renderArtifactPage } from './support/artifact-render'
import { artifactFixture, currentWorkspace, openArtifactPage, seedArtifact, setAppTheme, type ArtifactFixture } from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

async function keep(name: string, bytes: Buffer): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  writeFileSync(dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`), bytes)
}

async function shot(window: Page, name: string): Promise<void> {
  await keep(name, await window.screenshot())
}

const WEEKS = { columns: ['week', 'visits'], rows: [['W1', 300], ['W2', 900], ['W3', 640]] }

const NO_CHART: ArtifactFixture = {
  type: 'data',
  name: 'Clinic month',
  description: 'October at the clinic.',
  icon: 'chart',
  file: 'clinic.json',
  content: JSON.stringify({
    title: 'Clinic month',
    tiles: [
      { kind: 'kpi', label: 'Revenue', value: 186500, unit: '£K' },
      { kind: 'kpi', label: 'Patients', value: 1240 },
      { kind: 'table', title: 'Visits per week', table: 'weeks' },
    ],
    data: { tables: { weeks: WEEKS } },
  }),
}

test('parity audit: a £K KPI is written once, and a dashboard with no chart offers no PNG or SVG', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)

  const plain = await seedArtifact(window, ws, NO_CHART)
  const view = await openArtifactPage(window, plain.config.id)
  const revenue = view.locator('[data-testid="data-kpi"]').first()
  await expect(revenue).toContainText('£186.5K')
  await expect(view.getByTestId('data-kpi').first()).not.toContainText('KK')

  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    // A click on Export sometimes opened no menu (Linux and Windows runners, runs 48743191777 and 48829404574): it is
    // clicked again while no menu is open. The menu of the round before is gone first (below): still closing, it was
    // taken for the new one (Windows, run 48861475829)
    await expect(async () => {
      if (await window.getByRole('menu').count() === 0) await view.getByTestId('artifact-export-menu').click({ timeout: 3_000 })
      await expect(window.locator('[data-export-id]')).toHaveCount(1, { timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    await expect(window.locator('[data-export-id="data-csv"]')).toBeVisible()
    await expect(window.locator('[data-export-id="data-png"]')).toHaveCount(0)
    await expect(window.locator('[data-export-id="data-svg"]')).toHaveCount(0)
    await shot(window, `parity-no-chart-export-${theme}`)
    await closeWithEscape(window, window.getByRole('menu'))
  }
  await setAppTheme(app, window, 'light')

  // Copy gives the dashboard's text: it has no chart to picture
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await view.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(NO_CHART.content)

  // A dashboard with a chart keeps all three
  const charted = await seedArtifact(window, ws, 'data')
  const chartedView = await openArtifactPage(window, charted.config.id)
  await chartedView.getByTestId('artifact-export-menu').click()
  await expect(window.locator('[data-export-id]')).toHaveCount(3)
  for (const id of ['data-png', 'data-svg', 'data-csv']) await expect(window.locator(`[data-export-id="${id}"]`)).toBeVisible()
  await window.keyboard.press('Escape')
  expect(pageErrors).toEqual([])
})

test("parity audit: a doc's HTML download looks like the viewer, light and dark, offline", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const fixture = artifactFixture('doc')
  const { config } = await seedArtifact(window, ws, 'doc')

  const folder = join(profile.home, 'doc-html')
  mkdirSync(folder, { recursive: true })
  const result = await window.evaluate(async ({ ws, id, folder }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return api.exportArtifact(ws, { id, format: 'html', destination: 'folder', folder })
  }, { ws: ws.id, id: config.id, folder })
  expect(result.files.map(f => f.name)).toEqual([`${config.name}.html`])
  const html = readFileSync(join(folder, readdirSync(folder)[0]!), 'utf8')
  const title = /^# (.+)$/m.exec(fixture.content)![1]!
  expect(html).toContain(`<h1 id="doc-title">${title}</h1>`)
  expect(html).toContain('<body class="art-document">')
  expect(html).toContain('class="doc-byline"')
  expect(html).toMatch(/src: url\("?data:font\/woff2;base64,/)
  expect(html).not.toContain('href="kit:')
  expect(html).not.toMatch(/<script/i)

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1280, 390]) {
      const page = await renderArtifactPage(app, html, { width, theme })
      try {
        expect(page.findings, `${theme} ${width}`).toEqual([])
        expect(page.kitMisses).toEqual([])
        const look = await page.page.evaluate(() => ({
          title: getComputedStyle(document.querySelector('#doc-title')!).fontFamily,
          body: getComputedStyle(document.body).fontFamily,
          paper: getComputedStyle(document.body).backgroundColor,
          faces: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family),
          rail: getComputedStyle(document.querySelector('.doc-contents') ?? document.body).display,
        }))
        expect(look.title).toMatch(/^"?Fraunces/)
        expect(look.body).toMatch(/^"?IBM Plex Sans/)
        expect(look.faces).toEqual(expect.arrayContaining(['Fraunces', 'IBM Plex Sans']))
        expect(look.paper).toBe(theme === 'dark' ? 'rgb(18, 23, 22)' : 'rgb(251, 252, 251)')
        if (html.includes('class="doc-contents"')) expect(look.rail).toBe(width >= 1000 ? 'block' : 'none')
        await keep(`parity-doc-html-${width}-${theme}`, await page.screenshot())
      } finally {
        await page.close()
      }
    }
  }
  expect(pageErrors).toEqual([])
})

test('parity audit: hero stats written as a list draw no bullets, in light and dark', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window } = await launch()
  await enterWithoutConnection(window)
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="kit:styles/nordic.css"><link rel="stylesheet" href="kit:ui.css"></head>
<body class="ui"><section class="ui-hero"><div class="ui-container"><div class="ui-hero-copy">
<h1 class="ui-display">Paddle the fjords</h1>
<ul class="ui-hero-stats"><li><strong>24</strong><span>routes</span></li><li><strong>12</strong><span>guides</span></li><li><strong>4.9</strong><span>average rating</span></li></ul>
</div></div></section></body></html>`
  for (const theme of ['light', 'dark'] as const) {
    const drawn = await renderArtifactPage(app, page, { width: 1280, height: 500, theme })
    try {
      expect(drawn.kitMisses).toEqual([])
      const items = await drawn.page.evaluate(() =>
        [...document.querySelectorAll('.ui-hero-stats > li')].map(li => ({
          marker: getComputedStyle(li, '::marker').content,
          listStyle: getComputedStyle(li).listStyleType,
          indent: getComputedStyle(li.parentElement!).paddingLeft,
        })),
      )
      expect(items).toHaveLength(3)
      for (const item of items) expect(item).toEqual({ marker: 'none', listStyle: 'none', indent: '0px' })
      await keep(`parity-hero-stats-list-${theme}`, await drawn.screenshot())
    } finally {
      await drawn.close()
    }
  }
})
