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
 * - 100 visual artifacts with no thumbnail yet, in the Artifacts gallery (#260's grid): the cards
 *   drawn ask for their thumbnails, the captures run one at a time (never two capture windows at
 *   once), every card gets one, and scrolling through them has no long task over 50 ms.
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
import { useInterFont } from './support/settings-dialog'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { ArtifactType } from '@nexgile/core/types'
import { createArtifact as writeArtifactRecord } from '@nexgile/shared/artifacts/store'
import { readdirSync } from 'node:fs'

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
  // Its baselines draw the app's text in Inter: pick the font the app ships, so the machine's system font does not count
  await useInterFont(window)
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
    await expect(section.getByRole('button', { name: 'Harbour Street menu page, HTML, updated Nov 12, Favorite' })).toBeVisible()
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
    await expect(section.locator('[data-artifact-type="html"] [data-badge="pinned"]')).toHaveText('Favorite')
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

test('ART-28: 100 cards in the gallery queue their captures one at a time and scroll smoothly', async ({ launch }, testInfo) => {
  test.setTimeout(420_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return { id: workspace!.id as string, rootPath: workspace!.rootPath as string }
  })

  // 100 drawings written straight to the store: none has a thumbnail yet
  const base = Date.parse('2026-11-19T08:00:00.000Z')
  for (let i = 0; i < 100; i++) {
    const hue = (i * 37) % 360
    await writeArtifactRecord(ws.rootPath, {
      type: 'svg' as ArtifactType,
      name: `Badge ${String(i).padStart(3, '0')}`,
      description: 'A round badge.',
      icon: 'image',
      content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect width="160" height="100" fill="hsl(${hue} 60% 92%)"/><circle cx="80" cy="50" r="34" fill="hsl(${hue} 55% 38%)"/><text x="80" y="57" font-size="20" text-anchor="middle" fill="#fff">${i}</text></svg>`,
      provenance: { sessionId: '', turnId: '', place: 'chat', createdBy: 'user' },
      owner: { kind: 'user' },
    }, { now: () => new Date(base + i * 60_000).toISOString() })
  }
  const thumbnailsWritten = () => readdirSync(join(ws.rootPath, 'artifacts'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(ws.rootPath, 'artifacts', entry.name, 'thumbnail.json'))).length
  expect(thumbnailsWritten()).toBe(0)

  // Every capture is an offscreen window: count how many are open at once
  await app.evaluate(({ app, BrowserWindow }) => {
    const g = globalThis as unknown as { __captures: { open: number; most: number; made: number } }
    g.__captures = { open: 0, most: 0, made: 0 }
    const shown = new Set(BrowserWindow.getAllWindows().map(w => w.id))
    app.on('browser-window-created', (_event, win) => {
      if (shown.has(win.id) || win.isVisible()) return
      g.__captures.made++
      g.__captures.open++
      g.__captures.most = Math.max(g.__captures.most, g.__captures.open)
      win.once('closed', () => { g.__captures.open-- })
    })
  })

  await window.reload()
  await window.getByRole('button', { name: 'Creations', exact: true }).first().click()
  await expect(window.getByTestId('artifacts-gallery-count')).toHaveText('100')
  const items = window.getByTestId('artifacts-gallery').getByTestId('artifacts-gallery-item')
  await expect(items.first()).toBeVisible()

  // Scroll through all 100 while the captures run: no long task over 50 ms
  await window.evaluate(() => {
    const w = window as unknown as { __longTasks: number[] }
    w.__longTasks = []
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) w.__longTasks.push(entry.duration)
    }).observe({ type: 'longtask', buffered: false })
  })
  const scroller = window.getByTestId('artifacts-gallery-scroll')
  for (let step = 0; step < 200; step++) {
    const done = await scroller.evaluate(el => {
      el.scrollBy(0, 300)
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && !document.querySelector('[data-testid="artifacts-gallery-more"]')
    })
    if (done) break
    await window.waitForTimeout(16)
  }
  await expect(items).toHaveCount(100)
  await window.waitForTimeout(500)
  const longTasks = await window.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks)
  console.log(`ART-28 100 cards: long tasks while scrolling: ${JSON.stringify(longTasks.map(d => Math.round(d)))}`)
  expect(longTasks.filter(d => d > 50)).toEqual([])

  // Every card asked once and got its thumbnail, captured one at a time
  await expect.poll(thumbnailsWritten, { timeout: 300_000, intervals: [2_000] }).toBe(100)
  const captures = await app.evaluate(() => (globalThis as unknown as { __captures: { open: number; most: number; made: number } }).__captures)
  console.log(`ART-28 100 cards: ${captures.made} capture windows, at most ${captures.most} open at once`)
  expect(captures.made).toBeGreaterThanOrEqual(100)
  expect(captures.most).toBe(1)
  // The cards show the captures they were told about
  await scroller.evaluate(el => el.scrollTo(0, 0))
  await expect(items.first().locator('[data-preview="thumbnail"]')).toHaveCount(1, { timeout: 30_000 })
  await window.waitForTimeout(500)
  await window.screenshot({ path: testInfo.outputPath('gallery-100-cards.png') })
  expect(pageErrors).toEqual([])
})
