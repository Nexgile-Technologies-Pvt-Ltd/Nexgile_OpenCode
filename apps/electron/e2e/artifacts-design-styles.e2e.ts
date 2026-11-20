/**
 * ART-52 (#289): a showcase page per design style. The fixture `fixtures/artifacts/style-showcase.html`
 * holds every kit:ui.css component group (navigation headers, three heroes, the KPI cards, surfaces,
 * feature grid, callouts, steps, timeline, roadmap, pricing, testimonial, FAQ, table, badges, buttons,
 * footer). Each of the twelve styles is linked in turn and the page is drawn the way the render check
 * draws it (`support/artifact-render.ts`) at 390 and 1280 px, in light and dark, with the network
 * blocked: no overflow, nothing clipped, every text AA on what is behind it, no console error, no
 * blocked load and no missing kit file. The style really applies: its `--style` name, its paper colour
 * per theme and its display font.
 *
 * Pictures are written to the test's output folder (`showcase-<style>-<width>-<theme>.png`), not kept
 * as baselines: the templates' baselines (`artifacts-templates.e2e.ts`) already pin the look.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { REPO_ROOT } from './support/app'
import { renderArtifactPage, type ArtifactTheme } from './support/artifact-render'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'

const SHOWCASE = readFileSync(join(REPO_ROOT, 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'style-showcase.html'), 'utf-8')
const WIDTHS = [390, 1280] as const
const THEMES: ArtifactTheme[] = ['light', 'dark']

/** `#RRGGBB` as the browser reports a computed colour. */
const rgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

for (const style of DESIGN_STYLES) {
  test(`ART-52: the ${style.name} showcase renders with no finding at 390 and 1280 px in light and dark`, async ({ launch }, testInfo) => {
    const { app, pageErrors } = await launch()
    const html = SHOWCASE.replaceAll('__STYLE__', style.id)
    expect(html).toContain(`<link rel="stylesheet" href="kit:styles/${style.id}.css">`)

    for (const width of WIDTHS) {
      for (const theme of THEMES) {
        const rendered = await renderArtifactPage(app, html, { width, theme })
        try {
          const where = `${style.id} at ${width} px, ${theme}`
          expect(rendered.findings, where).toEqual([])
          expect(rendered.kitMisses, where).toEqual([])
          const applied = await rendered.page.evaluate(display => ({
            style: getComputedStyle(document.documentElement).getPropertyValue('--style').trim(),
            paper: getComputedStyle(document.body).backgroundColor,
            displayFont: document.fonts.check(`700 32px "${display}"`),
            pageWidth: document.documentElement.scrollWidth,
          }), style.fonts.display)
          expect(applied.style, where).toBe(`"${style.id}"`)
          expect(applied.paper, where).toBe(rgb(style[theme].paper))
          expect(applied.displayFont, `${where}: ${style.fonts.display} loaded`).toBe(true)
          expect(applied.pageWidth, where).toBeLessThanOrEqual(width)
          const shot = `showcase-${style.id}-${width}-${theme}.png`
          const picture = await rendered.screenshot()
          await testInfo.attach(shot, { body: picture, contentType: 'image/png' })
          writeFileSync(testInfo.outputPath(shot), picture)
        } finally {
          await rendered.close()
        }
      }
    }
    expect(pageErrors).toEqual([])
  })
}
