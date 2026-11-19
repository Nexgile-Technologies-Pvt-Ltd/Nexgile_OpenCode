/**
 * ART-28 (#261): gallery cards and thumbnails, end to end.
 *
 * - Creating an html, data, slides and whiteboard artifact captures its thumbnail in the main process
 *   (light and dark; slides light only), and `artifacts:thumbnailChanged` tells the windows.
 * - An update that changes the content gets a new thumbnail within 5 s; an update with the same
 *   content captures nothing (the thumbnail keeps its version, no push).
 * - `doc` and `code` get no thumbnail: their cards draw the content live.
 * - The playground's gallery sheet draws the cards with those real thumbnails: names, the doc's own
 *   title in the serif face, badges, axe, and visual baselines in light and dark.
 *
 * Baselines live in artifacts-gallery-cards.e2e.ts-snapshots/ per platform. A platform without its
 * baselines yet writes them on its first run and says so in the test's annotations.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '../src/shared/types'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PLAYGROUND = pathToFileURL(join(HERE, '..', 'dist', 'renderer', 'playground.html')).toString()

type Api = ElectronAPI
type Thumb = { version: number; digest: string; light?: string; dark?: string }

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Menu</title><style>
  :root { color-scheme: light dark; --bg: #fbf7f0; --ink: #2b2118; --accent: #b45309; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1d1915; --ink: #f3ece2; --accent: #f59e0b; } }
  body { margin: 0; padding: 48px 64px; background: var(--bg); color: var(--ink); font: 22px/1.4 Georgia, serif; }
  h1 { font-size: 64px; margin: 0 0 12px; color: var(--accent); }
  li { margin: 6px 0; }
</style></head><body><h1>Harbour Street</h1><p>Today's bakes</p><ul><li>Sourdough loaf</li><li>Cardamom bun</li><li>Rye with seeds</li></ul></body></html>`

const DATA = (title: string) =>
  JSON.stringify({
    title,
    tiles: [
      { kind: 'kpi', label: 'Signups in June', table: 'monthly', column: 'signups', agg: 'last', delta: '+18%' },
      { kind: 'kpi', label: 'Signups this year', table: 'monthly', column: 'signups', agg: 'sum' },
      { kind: 'chart', chart: 'line', title: 'Signups by month', takeaway: 'Up every month since February.', table: 'monthly', x: 'month', y: ['signups'], xLabel: 'Month', yLabel: 'Signups' },
    ],
    data: { tables: { monthly: { columns: ['month', 'signups'], rows: [['Jan', 120], ['Feb', 110], ['Mar', 150], ['Apr', 190], ['May', 230], ['Jun', 272]] } } },
  })

const SLIDES = JSON.stringify({
  title: 'Quarterly plan',
  slides: [
    { layout: 'title', title: 'Quarterly plan', subtitle: 'What we ship by September' },
    { title: 'Goals', bullets: ['Faster sign-in', 'Two new markets'] },
  ],
})

const WHITEBOARD = JSON.stringify({
  title: 'Sprint retro',
  layout: 'columns',
  items: [
    { id: 'f1', type: 'frame', label: 'Went well' },
    { id: 's1', type: 'sticky', frame: 'f1', text: 'Feature flags let us roll back in 2 minutes', tone: 'good' },
    { id: 's2', type: 'sticky', frame: 'f1', text: 'Pairing on the release checklist' },
    { id: 'f2', type: 'frame', label: 'To change' },
    { id: 's3', type: 'sticky', frame: 'f2', text: 'Flaky e2e on Windows', tone: 'bad' },
    { id: 's4', type: 'sticky', frame: 'f2', text: 'Review queue over two days' },
  ],
})

async function workspaceId(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return workspace.id
  })
}

async function seed(window: Page, ws: string, type: string, name: string, content: string, language?: string): Promise<string> {
  return window.evaluate(
    async ({ ws, type, name, content, language }) => {
      const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
      const created = await api.createArtifact(ws, { type: type as never, name, description: `A ${type} artifact for the gallery test.`, icon: 'page', language, content })
      return created.id
    },
    { ws, type, name, content, language },
  )
}

async function update(window: Page, ws: string, id: string, base: number, content: string): Promise<void> {
  await window.evaluate(
    async ({ ws, id, base, content }) => {
      const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
      await api.updateArtifact(ws, id, { base, content })
    },
    { ws, id, base, content },
  )
}

async function thumbnailOf(window: Page, ws: string, id: string): Promise<Thumb | null> {
  return window.evaluate(
    async ({ ws, id }) => {
      const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
      return api.getArtifactThumbnail(ws, id)
    },
    { ws, id },
  )
}

/** Waits for a thumbnail of at least `version`; returns it and how long it took. */
async function waitForThumbnail(window: Page, ws: string, id: string, version: number, timeout = 30_000): Promise<{ thumb: Thumb; ms: number }> {
  const start = Date.now()
  let thumb: Thumb | null = null
  await expect
    .poll(
      async () => {
        thumb = await thumbnailOf(window, ws, id)
        return thumb?.version ?? 0
      },
      { timeout, intervals: [100] },
    )
    .toBeGreaterThanOrEqual(version)
  return { thumb: thumb!, ms: Date.now() - start }
}

async function pushesFor(window: Page, id: string): Promise<number[]> {
  return window.evaluate(id => ((globalThis as any).__thumbPushes as Array<{ id: string; version: number }>).filter(p => p.id === id).map(p => p.version), id)
}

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

test('ART-28: thumbnails are captured per version, light and dark, and the gallery cards draw them', async ({ launch }, testInfo) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'light'
  })
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  await window.evaluate(() => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    ;(globalThis as any).__thumbPushes = []
    api.onArtifactThumbnailChanged((_ws, event) => (globalThis as any).__thumbPushes.push(event))
  })

  const ids = {
    html: await seed(window, ws, 'html', 'Harbour Street menu', HTML),
    data: await seed(window, ws, 'data', 'Signups dashboard view', DATA('Signups')),
    slides: await seed(window, ws, 'slides', 'Quarterly plan deck', SLIDES),
    whiteboard: await seed(window, ws, 'whiteboard', 'Sprint retro board', WHITEBOARD),
    doc: await seed(window, ws, 'doc', 'Bakery opening plan', '# Bakery opening plan\n\nOpen at 7:00.\n'),
    code: await seed(window, ws, 'code', 'Proof time helper', 'export const minutes = 45\n', 'typescript'),
  }

  // Each visual type gets its thumbnail; html, data and whiteboard in both schemes, slides once
  const thumbs: Record<string, Thumb> = {}
  for (const type of ['html', 'data', 'slides', 'whiteboard'] as const) {
    thumbs[type] = (await waitForThumbnail(window, ws, ids[type], 1)).thumb
    expect(thumbs[type]!.light, `${type} light`).toMatch(/^data:image\/jpeg;base64,/)
    if (type === 'slides') expect(thumbs[type]!.dark).toBeUndefined()
    else expect(thumbs[type]!.dark, `${type} dark`).toMatch(/^data:image\/jpeg;base64,/)
    await expect.poll(() => pushesFor(window, ids[type])).toEqual([1])
  }
  // The html page draws its own dark scheme
  expect(thumbs.html!.dark).not.toBe(thumbs.html!.light)
  // Live cards: never captured
  expect(await thumbnailOf(window, ws, ids.doc)).toBeNull()
  expect(await thumbnailOf(window, ws, ids.code)).toBeNull()

  // A changed version: a new thumbnail within 5 s
  await update(window, ws, ids.data, 1, DATA('Signups this quarter'))
  const changed = await waitForThumbnail(window, ws, ids.data, 2, 10_000)
  expect(changed.ms).toBeLessThan(5_000)
  expect(changed.thumb.light).not.toBe(thumbs.data!.light)
  await expect.poll(() => pushesFor(window, ids.data)).toEqual([1, 2])

  // The same content again: version 3, but nothing captured
  await update(window, ws, ids.data, 2, DATA('Signups this quarter'))
  await window.waitForTimeout(3_000)
  const same = await thumbnailOf(window, ws, ids.data)
  expect(same?.version).toBe(2)
  expect(same?.light).toBe(changed.thumb.light)
  expect(await pushesFor(window, ids.data)).toEqual([1, 2])

  // The gallery sheet with these thumbnails
  const forSheet = { html: thumbs.html, data: changed.thumb, slides: thumbs.slides, whiteboard: thumbs.whiteboard }
  await window.evaluate(t => {
    localStorage.setItem('artifact-gallery-thumbnails', JSON.stringify(t))
    localStorage.setItem('playground-selected-component', 'artifact-gallery-cards')
  }, forSheet)
  await window.goto(PLAYGROUND)
  await window.setViewportSize({ width: 1200, height: 1500 }).catch(() => {})
  const sheet = window.getByTestId('artifact-gallery-sheet')
  await expect(sheet).toBeVisible({ timeout: 30_000 })
  await window.evaluate(() => document.fonts.ready)

  for (const theme of ['light', 'dark'] as const) {
    const section = window.getByTestId(`artifact-gallery-${theme}`)
    // One button per card, named by name, type and date
    await expect(section.getByRole('button', { name: 'Bakery opening plan, Document, updated 2 days ago' })).toBeVisible()
    await expect(section.getByRole('button', { name: /^Proof time helper, Code, updated 3 hours ago$/ })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Harbour Street menu page, HTML, updated Nov 12, Pinned' })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Signups dashboard, Data, updated Nov 12, 2025' })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Quarterly plan deck, Slides, updated 5 minutes ago, Shared' })).toBeVisible()
    for (const card of await section.getByTestId('artifact-gallery-well').all()) await expect(card).toHaveAttribute('data-art-theme', theme)

    // The doc's own title, in the serif face; code highlighted; the others their thumbnail
    const title = section.getByTestId('gallery-doc-title')
    await expect(title).toHaveText('Bakery opening plan')
    await expect(title).toBeVisible()
    expect((await title.boundingBox())!.height).toBeGreaterThan(12)
    expect(await title.evaluate(el => getComputedStyle(el).fontFamily)).toContain('Fraunces')
    await expect(section.locator('[data-artifact-type="code"] [data-preview="code"] pre.shiki')).toBeVisible()
    for (const type of ['html', 'data', 'slides', 'whiteboard']) {
      const img = section.locator(`[data-artifact-type="${type}"] img[data-preview="thumbnail"]`)
      await expect(img).toBeVisible()
      expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
    }
    const expectedSrc = theme === 'dark' ? forSheet.html!.dark : forSheet.html!.light
    expect(await section.locator('[data-artifact-type="html"] img').getAttribute('src')).toBe(expectedSrc)

    // Badges
    await expect(section.locator('[data-artifact-type="html"] [data-badge="pinned"]')).toHaveText('Pinned')
    await expect(section.locator('[data-artifact-type="slides"] [data-badge="shared"]')).toHaveText('Shared')
    await expect(section.locator('[data-artifact-type="whiteboard"] [data-badge="beta"]')).toHaveText('Beta')
  }

  // Keyboard: every card is one tab stop
  await window.getByTestId('artifact-gallery-light').getByRole('button').first().focus()
  await window.keyboard.press('Tab')
  await expect(window.getByTestId('artifact-gallery-light').getByRole('button').nth(1)).toBeFocused()

  const violations = (await scanAccessibility(window, '[data-testid="artifact-gallery-sheet"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(formatViolations(violations)).toBe('')

  await window.mouse.move(0, 0)
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  for (const theme of ['light', 'dark'] as const) {
    await matchBaseline(window.getByTestId(`artifact-gallery-${theme}`), `gallery-cards-${theme}.png`, testInfo)
  }
  // Hover lifts a card
  const card = window.getByTestId('artifact-gallery-light').getByTestId('artifact-gallery-card').first()
  await card.hover()
  await window.waitForTimeout(250)
  expect(await card.evaluate(el => getComputedStyle(el).translate)).toMatch(/-2px/)
  await window.getByTestId('artifact-gallery-light').screenshot({ path: testInfo.outputPath('gallery-cards-hover-light.png') })

  expect(pageErrors).toEqual([])
})
