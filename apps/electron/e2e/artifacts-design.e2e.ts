/**
 * The artifact look (ART-12, #245), end to end:
 *
 * - A sample doc, sheet and slides, drawn with the `--art-*` tokens only (kit:artifact-theme.css), render in
 *   light and dark with no serious or critical axe violation (colour contrast included).
 * - Switching the app's theme switches an open artifact without a reload; the view's light/dark toggle
 *   overrides it.
 * - A page that sets its own background keeps it in both themes; an older page with dark text on no
 *   background still shows on a light canvas when the app is dark.
 * - The page view's designed states: empty and too large.
 * - The document chrome and the four states (loading, invalid, empty, too large): accessible names, axe, and
 *   visual baselines in light and dark (the playground's Artifacts sheet).
 *
 * Baselines live in artifacts-design.e2e.ts-snapshots/ per platform. A platform without its baselines yet
 * writes them on its first run and says so in the test's annotations, instead of failing.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { ElectronApplication, Frame, Locator, Page, TestInfo } from '@playwright/test'
import { ARTIFACT_DESIGN_SAMPLES } from '@nexgile/shared/artifacts/design-samples'
import { ARTIFACT_COLOR_TOKENS } from '@nexgile/shared/artifacts/design-tokens'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { AXE_TAGS, FAILING_IMPACTS, formatViolations, scanAccessibility, type AxeViolation } from './support/axe'
import type { ElectronAPI } from '../src/shared/types'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PLAYGROUND = pathToFileURL(join(HERE, '..', 'dist', 'renderer', 'playground.html')).toString()
const require = createRequire(import.meta.url)
const AXE_SOURCE: string = require('axe-core').source

/** `rgb(r, g, b)` as getComputedStyle writes a hex colour. */
function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}
const PAPER = { light: rgb(ARTIFACT_COLOR_TOKENS.light.paper), dark: rgb(ARTIFACT_COLOR_TOKENS.dark.paper) }
const INK = { light: rgb(ARTIFACT_COLOR_TOKENS.light.ink), dark: rgb(ARTIFACT_COLOR_TOKENS.dark.ink) }

async function setAppTheme(app: ElectronApplication, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
}

async function createPage(window: Page, name: string, content: string | null, kind: 'static' | 'interactive' = 'interactive'): Promise<void> {
  await window.evaluate(async ({ name, content, kind }) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.createPage(workspace.id, content === null ? { name, kind } : { name, kind, content })
  }, { name, content, kind })
}

async function openPage(window: Page, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Pages', exact: true }).click()
  await window.getByRole('button', { name, exact: true }).click()
}

async function frameOf(window: Page, title: string): Promise<Frame> {
  const handle = await window.locator(`iframe[title="${title}"]`).elementHandle()
  const frame = await handle!.contentFrame()
  return frame!
}

/** axe inside an artifact frame, failing violations only. */
async function scanFrame(frame: Frame): Promise<AxeViolation[]> {
  await frame.evaluate(source => { if (!(window as any).axe) (0, eval)(source) }, AXE_SOURCE)
  const violations: AxeViolation[] = await frame.evaluate(async tags => {
    const result = await (window as any).axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
    return result.violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((n: any) => ({ target: n.target.map(String), html: String(n.html).slice(0, 300), failureSummary: n.failureSummary })),
    }))
  }, AXE_TAGS)
  return violations.filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
}

async function bodyColours(frame: Frame): Promise<{ background: string; color: string; scheme: boolean }> {
  return frame.evaluate(() => ({
    background: getComputedStyle(document.body).backgroundColor,
    color: getComputedStyle(document.body).color,
    scheme: matchMedia('(prefers-color-scheme: dark)').matches,
  }))
}

/** Compares a screenshot with the platform's baseline, or writes the baseline when there is none yet. */
async function matchBaseline(target: Locator, name: string, testInfo: TestInfo): Promise<void> {
  const shot = await target.screenshot({ animations: 'disabled', caret: 'hide' })
  writeFileSync(testInfo.outputPath(name), shot)
  const baseline = testInfo.snapshotPath(name)
  if (!existsSync(baseline)) {
    mkdirSync(dirname(baseline), { recursive: true })
    writeFileSync(baseline, shot)
    testInfo.annotations.push({ type: 'baseline-written', description: baseline })
    return
  }
  expect(shot).toMatchSnapshot(name, { maxDiffPixelRatio: 0.01 })
}

/** The colour at the middle of an element, read from its screenshot in the app window. */
async function centrePixel(window: Page, target: Locator): Promise<[number, number, number]> {
  const shot = (await target.screenshot()).toString('base64')
  return window.evaluate(async data => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const [r, g, b] = context.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data
    return [r!, g!, b!] as [number, number, number]
  }, shot)
}

test('artifact samples: tokens only, contrast in light and dark, theme follows the app, toggle overrides', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await setAppTheme(app, 'light')
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 }).catch(() => {})
  for (const sample of Object.values(ARTIFACT_DESIGN_SAMPLES)) await createPage(window, sample.title, sample.html)

  const failures: string[] = []
  for (const [kind, sample] of Object.entries(ARTIFACT_DESIGN_SAMPLES)) {
    await setAppTheme(app, 'light')
    await openPage(window, sample.title)
    const frameElement = window.locator(`iframe[title="${sample.title}"]`)
    await expect(frameElement).toHaveAttribute('data-theme', 'light')
    const frame = await frameOf(window, sample.title)
    await expect.poll(() => bodyColours(frame)).toEqual({ background: PAPER.light, color: INK.light, scheme: false })
    // The title is set in the kit's display face
    await expect.poll(() => frame.evaluate(() => document.fonts.check('600 32px Fraunces'))).toBe(true)
    // A marker in the frame's window: still there after the theme switches means it did not reload
    await frame.evaluate(() => { (window as any).__artMarker = 'kept' })
    for (const violation of await scanFrame(frame)) failures.push(`${kind} light: ${formatViolations([violation])}`)
    await window.waitForTimeout(200)
    await window.screenshot({ path: test.info().outputPath(`sample-${kind}-light.png`) })

    // The app goes dark: the open artifact follows, without a reload
    await setAppTheme(app, 'dark')
    await expect(frameElement).toHaveAttribute('data-theme', 'dark')
    await expect.poll(() => bodyColours(frame)).toEqual({ background: PAPER.dark, color: INK.dark, scheme: true })
    expect(await frame.evaluate(() => (window as any).__artMarker)).toBe('kept')
    for (const violation of await scanFrame(frame)) failures.push(`${kind} dark: ${formatViolations([violation])}`)
    await window.waitForTimeout(200)
    await window.screenshot({ path: test.info().outputPath(`sample-${kind}-dark.png`) })

    // The view's toggle overrides the app's theme for this view
    const toggle = window.getByTestId('page-theme-toggle')
    await expect(toggle).toHaveAccessibleName('Show in light')
    await toggle.click()
    await expect(frameElement).toHaveAttribute('data-theme', 'light')
    await expect.poll(() => bodyColours(frame)).toEqual({ background: PAPER.light, color: INK.light, scheme: false })
    expect(await frame.evaluate(() => (window as any).__artMarker)).toBe('kept')
    await expect(toggle).toHaveAccessibleName('Show in dark')
    // The app's theme changing again leaves the view's choice alone
    await setAppTheme(app, 'light')
    await setAppTheme(app, 'dark')
    await window.waitForTimeout(300)
    await expect(frameElement).toHaveAttribute('data-theme', 'light')
  }
  expect(failures.join('\n')).toBe('')
  expect(pageErrors).toEqual([])
})

test('pages with their own colours keep them; the page view shows its designed states', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window } = await launch()
  await setAppTheme(app, 'light')
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 }).catch(() => {})

  await createPage(window, 'Own colours', '<!doctype html><html><head><meta charset="utf-8"><title>Own colours</title></head><body style="margin:0;padding:24px;background:#fdf2e0;color:#3b2a1a;font:16px/1.5 Georgia,serif"><h1>Harvest notes</h1><p>Our own paper and ink, in every theme.</p></body></html>')
  await createPage(window, 'Older page', '<!doctype html><html><head><meta charset="utf-8"><title>Older page</title><style>body{font-family:system-ui;margin:24px;color:#1a1a1a}</style></head><body><h1>Build Health</h1><p>Dark text, no background of its own.</p></body></html>', 'static')

  // Own background: the same in light and dark
  await openPage(window, 'Own colours')
  const own = await frameOf(window, 'Own colours')
  await expect.poll(() => bodyColours(own)).toEqual({ background: 'rgb(253, 242, 224)', color: 'rgb(59, 42, 26)', scheme: false })
  await setAppTheme(app, 'dark')
  await expect(window.locator('iframe[title="Own colours"]')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => bodyColours(own)).toEqual({ background: 'rgb(253, 242, 224)', color: 'rgb(59, 42, 26)', scheme: true })
  await window.screenshot({ path: test.info().outputPath('own-colours-dark.png') })

  // An older page (dark text on no background) still gets a light canvas while the app is dark
  await openPage(window, 'Older page')
  const older = window.locator('iframe[title="Older page"]')
  await expect(older).toHaveAttribute('data-theme', 'dark')
  await window.waitForTimeout(300)
  const [r, g, b] = await centrePixel(window, older)
  expect(Math.min(r, g, b)).toBeGreaterThan(230)
  await window.screenshot({ path: test.info().outputPath('older-page-dark.png') })

  // Designed states in the page view: empty, too large
  await setAppTheme(app, 'light')
  await createPage(window, 'No content yet', null)
  await openPage(window, 'No content yet')
  const empty = window.getByRole('region', { name: 'Nothing to show yet' })
  await expect(empty).toBeVisible()
  await expect(empty).toHaveAttribute('data-art-theme', 'light')
  await expect(empty.getByRole('button', { name: 'Design this with an agent' })).toBeVisible()

  const huge = `<!doctype html><html><head><meta charset="utf-8"><title>Huge</title></head><body><p>${'x'.repeat(5_400_000)}</p></body></html>`
  await createPage(window, 'Huge page', huge)
  await openPage(window, 'Huge page')
  const tooLarge = window.getByRole('region', { name: 'Too large to show here' })
  await expect(tooLarge).toBeVisible({ timeout: 30_000 })
  await expect(tooLarge).toContainText('more than the 5 MB this view shows')
  await expect(window.locator('iframe[title="Huge page"]')).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('page-too-large.png') })
})

test('document chrome and the four states: names, axe and baselines in light and dark', async ({ launch }, testInfo) => {
  test.setTimeout(120_000)
  const { app, window } = await launch()
  await setAppTheme(app, 'light')
  await window.evaluate(() => localStorage.setItem('playground-selected-component', 'artifact-design'))
  await window.goto(PLAYGROUND)
  await window.setViewportSize({ width: 1400, height: 1800 }).catch(() => {})
  const sheet = window.getByTestId('artifact-design-sheet')
  await expect(sheet).toBeVisible({ timeout: 30_000 })
  await window.evaluate(() => document.fonts.ready)

  for (const theme of ['light', 'dark'] as const) {
    const chrome = window.getByTestId(`artifact-chrome-${theme}`).getByTestId('artifact-chrome')
    await expect(chrome).toHaveAttribute('data-art-theme', theme)
    await expect(chrome.getByRole('heading', { name: 'Bakery opening plan' })).toBeVisible()
    await expect(chrome.getByRole('img', { name: 'Document' })).toBeVisible()
    await expect(chrome).toContainText(/Nexgile agent · (19 Nov 2026|Nov 19, 2026)/)
    expect(await chrome.getByRole('heading').evaluate(el => getComputedStyle(el).fontFamily)).toContain('Fraunces')
    expect(await chrome.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(PAPER[theme])

    await expect(window.getByTestId(`artifact-state-loading-${theme}`).getByRole('status', { name: 'Loading the artifact' })).toBeVisible()
    const invalid = window.getByTestId(`artifact-state-invalid-${theme}`).getByRole('alert', { name: 'This artifact could not be shown' })
    await expect(invalid).toBeVisible()
    await expect(invalid.getByLabel('Source')).toContainText('Dough --> Proof -->')
    await expect(window.getByTestId(`artifact-state-empty-${theme}`).getByRole('region', { name: 'Nothing to show yet' })).toBeVisible()
    const tooLarge = window.getByTestId(`artifact-state-too-large-${theme}`).getByRole('region', { name: 'Too large to show here' })
    await expect(tooLarge).toContainText('It is 7 MB, more than the 5 MB this view shows.')
  }

  const violations = (await scanAccessibility(window, '[data-testid="artifact-design-sheet"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(formatViolations(violations)).toBe('')

  for (const theme of ['light', 'dark'] as const) {
    await matchBaseline(window.getByTestId(`artifact-chrome-${theme}`), `chrome-${theme}.png`, testInfo)
    for (const kind of ['loading', 'invalid', 'empty', 'too-large']) {
      await matchBaseline(window.getByTestId(`artifact-state-${kind}-${theme}`), `state-${kind}-${theme}.png`, testInfo)
    }
  }
  await sheet.screenshot({ path: testInfo.outputPath('artifact-design-sheet.png') })
})
