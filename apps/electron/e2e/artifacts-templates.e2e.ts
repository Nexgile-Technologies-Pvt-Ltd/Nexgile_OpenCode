/**
 * ART-15 (#248): the five starter templates of the artifacts guide render with no
 * finding at 390 and 1280 px, in light and dark, with the network blocked, and open
 * in the app's Pages viewer. Visual baselines (Linux) are in
 * `artifacts-templates.e2e.ts-snapshots/`; other systems attach their pictures.
 *
 * The check is `support/artifact-render.ts`, which draws the page as the render check
 * (ART-20, #253) will: overflow, clipped text, contrast, body background, empty render,
 * console errors and blocked requests. The static half of the page contract (tokens in
 * both dark blocks, no colour written in place, kit-only loads, name and description)
 * is the unit test `packages/shared/src/artifacts/__tests__/guides.test.ts`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { renderArtifactPage, type ArtifactTheme } from './support/artifact-render'
import { enterWithoutConnection } from './support/setup'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { openPageByName } from './support/artifacts'
import { DESIGN_TEMPLATES } from '@nexgile/shared/artifacts/design-templates'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const TEMPLATES = DESIGN_TEMPLATES.map(template => template.id)
const WIDTHS = [390, 1280] as const
const THEMES: ArtifactTheme[] = ['light', 'dark']
const templateHtml = (name: string) =>
  readFileSync(join(AGENT_RESOURCES_ROOT, 'resources', 'docs', 'artifact-templates', `${name}.html`), 'utf-8')

for (const name of TEMPLATES) {
  test(`ART-15: the ${name} template renders with no finding at 390 and 1280 px in light and dark`, async ({ launch }, testInfo) => {
    const { app, pageErrors } = await launch()
    const html = templateHtml(name)
    const backgrounds: Record<string, string> = {}

    for (const width of WIDTHS) {
      for (const theme of THEMES) {
        const rendered = await renderArtifactPage(app, html, { width, theme })
        try {
          expect(rendered.findings, `${name} at ${width} px, ${theme}`).toEqual([])
          expect(rendered.kitMisses, `${name} at ${width} px, ${theme}`).toEqual([])
          expect(await rendered.page.evaluate(() => window.innerWidth)).toBe(width)
          backgrounds[`${width}-${theme}`] = await rendered.page.evaluate(() => getComputedStyle(document.body).backgroundColor)
          const shot = `${name}-${width}-${theme}.png`
          if (process.platform === 'linux') {
            expect(await rendered.screenshot()).toMatchSnapshot(shot, { maxDiffPixelRatio: 0.02 })
          } else {
            await testInfo.attach(shot, { body: await rendered.screenshot(), contentType: 'image/png' })
          }
        } finally {
          await rendered.close()
        }
      }
    }

    // The page follows the theme: dark is not light, and the viewer's data-theme overrides the system's.
    expect(backgrounds['1280-dark']).not.toBe(backgrounds['1280-light'])
    const overridden = await renderArtifactPage(app, html, { width: 1280, theme: 'light', dataTheme: 'dark' })
    try {
      expect(await overridden.page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(backgrounds['1280-dark'])
      expect(overridden.findings).toEqual([])
    } finally {
      await overridden.close()
    }
    const forcedLight = await renderArtifactPage(app, html, { width: 1280, theme: 'dark', dataTheme: 'light' })
    try {
      expect(await forcedLight.page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(backgrounds['1280-light'])
    } finally {
      await forcedLight.close()
    }
    expect(pageErrors).toEqual([])
  })
}

test('ART-15: the starter templates open in the Pages viewer', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)

  const names: Record<string, string> = {}
  for (const name of TEMPLATES) {
    const html = templateHtml(name)
    const title = /<title>([^<]+)<\/title>/.exec(html)![1]!
    names[name] = title
    const kind = /<script>/.test(html.replace(/<script type="application\/json"[\s\S]*?<\/script>/g, '')) ? 'interactive' : 'static'
    await window.evaluate(async ({ title, html, kind }) => {
      const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
      const [workspace] = await api.getWorkspaces()
      await api.createPage(workspace.id, { name: title, kind: kind as 'static' | 'interactive', content: html })
    }, { title, html, kind })
  }

  for (const name of TEMPLATES) {
    await openPageByName(window, names[name]!)
    const frame = window.frameLocator(`iframe[title="${names[name]}"]`)
    await expect(frame.getByRole('heading', { level: 1 })).toBeVisible()
    await window.screenshot({ path: test.info().outputPath(`viewer-${name}.png`) })
    await window.getByRole('button', { name: 'Back to creations', exact: true }).click()
    await expect(window.getByTestId('artifacts-gallery')).toBeVisible()
  }
  expect(pageErrors).toEqual([])
})
