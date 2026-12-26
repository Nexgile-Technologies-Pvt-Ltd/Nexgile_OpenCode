/**
 * ART-27 (#260): the Artifacts gallery, end to end.
 *
 * - The sidebar's Artifacts row (in Pages' place) opens it; the old `pages` route lands on it.
 * - Twelve artifacts of six types, one imported: 12 cards; All / Yours / Shared with you; the Slides
 *   type filter; search "launch" (names and descriptions); sort by name; a pin comes first.
 * - List view: the same items with type, project, thread and updated columns; the toggle is kept
 *   when the person leaves and comes back, and after a reload.
 * - The card menu: its actions; Delete asks first, then the card is gone everywhere.
 * - Three columns at 1,280 px, one at 480 px, and no horizontal scroll; axe clean.
 * - 500 artifacts: drawn 24 at a time as the list scrolls, with no long task over 50 ms.
 *
 * Baselines (Linux) are in `artifacts-gallery.e2e.ts-snapshots/`. They are the CI runner's rendering, which has no Inter
 * font (the app's first choice), so the UI falls back to DejaVu Sans: on a machine with Inter, hide it to compare or
 * write them (a fontconfig file that rejects Inter's fonts, through FONTCONFIG_FILE).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import type { ArtifactType } from '@nexgile/core/types'
import { createArtifact as writeArtifactRecord } from '@nexgile/shared/artifacts/store'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { formatViolations, scanAccessibility } from './support/axe'
import {
  artifactFixture,
  createProjectViaRpc,
  currentWorkspace,
  expectLightAndDark,
  listArtifactsViaRpc,
  navigateTo,
  seedArtifact,
  tooLongTasks,
  type ArtifactFixtureName,
  type SeedOptions,
  type WorkspaceRef,
} from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const SHOTS = process.env.E2E_SCREENSHOT_DIR
async function shot(window: Page, name: string) {
  if (SHOTS) await window.screenshot({ path: join(SHOTS, `${name}.png`) })
}

const gallery = (window: Page) => window.getByTestId('artifacts-gallery')
const items = (window: Page) => gallery(window).getByTestId('artifacts-gallery-item')
const itemNamed = (window: Page, name: string) =>
  gallery(window).locator('[data-testid="artifacts-gallery-item"]').filter({ has: window.getByTestId('artifact-gallery-name').getByText(name, { exact: true }) })
const names = async (window: Page) => (await items(window).getByTestId('artifact-gallery-name').allTextContents()).map(n => n.trim())

/** Resizes the app's window (below its minimum when asked). */
async function resizeWindow(app: ElectronApplication, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, { width, height }) => {
    for (const win of BrowserWindow.getAllWindows().filter(w => w.isVisible())) {
      win.setMinimumSize(320, 400)
      win.setSize(width, height)
    }
  }, { width, height })
}

async function gridColumns(window: Page): Promise<number> {
  return window.getByTestId('artifacts-gallery-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length)
}

async function noHorizontalScroll(window: Page) {
  const overflow = await window.evaluate(() => {
    const scroller = document.querySelector('[data-testid="artifacts-gallery-scroll"]') as HTMLElement
    const root = document.querySelector('[data-testid="artifacts-gallery"]') as HTMLElement
    return {
      scroller: scroller.scrollWidth - scroller.clientWidth,
      gallery: root.scrollWidth - root.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  expect(overflow).toEqual({ scroller: 0, gallery: 0, page: 0 })
}

/** The twelve artifacts: two of each of six types. "launch" is in three (two names, one description). */
const TWELVE: Array<{ fixture: ArtifactFixtureName; name: string; description?: string; place?: SeedOptions['place']; imported?: boolean; project?: boolean; thread?: boolean }> = [
  { fixture: 'doc', name: 'Launch plan' },
  { fixture: 'doc', name: 'Hiring notes', description: 'Two roles to fill this month.', place: 'thread', thread: true },
  { fixture: 'slides', name: 'Beta launch deck' },
  { fixture: 'slides', name: 'Quarterly review deck', description: 'Numbers for the quarter.', imported: true },
  { fixture: 'sheet', name: 'Trip budget', place: 'project', project: true },
  { fixture: 'sheet', name: 'Team rota', description: 'Who is on call each week.' },
  { fixture: 'html', name: 'Release checklist' },
  { fixture: 'html', name: 'Status page', description: 'Shows launch readiness at a glance.' },
  { fixture: 'code', name: 'Paginate helper' },
  { fixture: 'code', name: 'Retry helper', description: 'Retries a failed call with backoff.', place: 'chat' },
  { fixture: 'mermaid', name: 'Sign-in flow' },
  { fixture: 'mermaid', name: 'Deploy flow', description: 'How a build reaches people.' },
]

async function seedTwelve(window: Page, ws: WorkspaceRef) {
  const projectId = await createProjectViaRpc(window, ws, 'Offsite plans')
  const slug = await window.evaluate(async ({ ws, projectId }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const projects = (await api.getProjects(ws)) as Array<{ config: { id: string; slug: string } }>
    return projects.find(p => p.config.id === projectId)!.config.slug
  }, { ws: ws.id, projectId })
  // The thread that wrote "Hiring notes": its title is what the list view shows
  const threadsDir = join(ws.rootPath, 'projects', slug, 'threads')
  mkdirSync(threadsDir, { recursive: true })
  writeFileSync(join(threadsDir, 'threads.json'), JSON.stringify({ version: 1, threads: [{ id: 'thr_hiring00001', title: 'Write hiring notes', task: 't', createdAt: '2026-11-19T09:00:00.000Z' }] }))

  for (const seed of TWELVE) {
    if (seed.imported) {
      const base = artifactFixture(seed.fixture)
      await window.evaluate(async ({ ws, input }) => {
        const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
        await api.createArtifact(ws, input as never)
      }, { ws: ws.id, input: { type: base.type, name: seed.name, description: seed.description ?? base.description, icon: base.icon, content: base.content, origin: 'imported', importedFrom: 'quarterly-review.nexgile-artifact' } })
      continue
    }
    await seedArtifact(window, ws, seed.fixture, {
      name: seed.name,
      ...(seed.description ? { description: seed.description } : {}),
      ...(seed.place ? { place: seed.place } : {}),
      ...(seed.project || seed.thread ? { projectId } : {}),
      ...(seed.thread ? { threadId: 'thr_hiring00001' } : {}),
    })
  }
}

test('empty Creations stays centered below the quick-start tiles as the window resizes', async ({ launch }) => {
  const { app, window } = await launch()
  await enterWithoutConnection(window)
  await navigateTo(window, 'artifacts')
  const pane = window.getByTestId('artifacts-gallery-scroll')
  const header = pane.locator('[data-slot="empty-header"]')
  const action = pane.getByRole('button', { name: 'New creation' })
  await expect(action).toBeVisible()

  async function expectCentered() {
    await expect.poll(async () => {
      const [area, top, bottom] = await Promise.all([pane.boundingBox(), header.boundingBox(), action.boundingBox()])
      if (!area || !top || !bottom) return Infinity
      const centerX = area.x + area.width / 2
      return Math.max(
        Math.abs(top.x + top.width / 2 - centerX),
        Math.abs(bottom.x + bottom.width / 2 - centerX),
        Math.abs((top.y + bottom.y + bottom.height) / 2 - (area.y + area.height / 2)),
      )
    }).toBeLessThanOrEqual(2)
  }

  await resizeWindow(app, 1280, 860)
  await expectCentered()
  await resizeWindow(app, 820, 700)
  await expectCentered()
  await window.getByTestId('artifacts-make-new-toggle').click()
  await expectCentered()
  await action.click()
  await expect(window.getByRole('menuitem', { name: 'Docs' })).toBeVisible()
})

test('ART-27: the Artifacts gallery: tabs, filter, search, sort, list view, card menu, delete, layout', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  await seedTwelve(window, ws)

  // The sidebar row is Artifacts, where Pages was; Pages is gone
  const sidebarRow = window.getByRole('button', { name: 'Creations', exact: true }).first()
  await expect(window.getByRole('button', { name: 'Pages', exact: true })).toHaveCount(0)
  await sidebarRow.click()
  await expect(gallery(window)).toBeVisible()
  await expect(items(window)).toHaveCount(12)
  await expect(window.getByTestId('artifacts-gallery-count')).toHaveText('12')
  await shot(window, 'art27-1-gallery')

  // All / Yours / Shared with you
  const tab = (name: 'all' | 'yours' | 'shared') => window.getByTestId(`artifacts-gallery-tab-${name}`)
  await expect(tab('all')).toHaveAttribute('aria-pressed', 'true')
  await tab('yours').click()
  await expect(items(window)).toHaveCount(11)
  expect(await names(window)).not.toContain('Quarterly review deck')
  await tab('shared').click()
  await expect(items(window)).toHaveCount(1)
  expect(await names(window)).toEqual(['Quarterly review deck'])
  await expect(items(window).first().locator('[data-badge="shared"]')).toBeVisible()
  await shot(window, 'art27-2-shared')
  await tab('all').click()
  await expect(items(window)).toHaveCount(12)

  // Filter: Type → Slides
  await window.getByTestId('artifacts-gallery-filter').click()
  await window.getByRole('menuitem', { name: 'Type' }).click()
  await window.getByRole('menuitemcheckbox', { name: 'Slides' }).click()
  await window.keyboard.press('Escape')
  await window.keyboard.press('Escape')
  await expect(items(window)).toHaveCount(2)
  expect(await items(window).evaluateAll(els => els.map(el => el.querySelector('[data-artifact-type]')?.getAttribute('data-artifact-type')))).toEqual(['slides', 'slides'])
  await expect(window.getByTestId('artifacts-gallery-filter')).toHaveAccessibleName('Filter, 1 chosen')
  await shot(window, 'art27-3-slides')
  await window.getByTestId('artifacts-gallery-filter').click()
  await window.getByRole('menuitem', { name: 'Clear filters' }).click()
  await expect(items(window)).toHaveCount(12)

  // Search: names and descriptions
  const search = window.getByTestId('artifacts-gallery-search')
  await search.fill('launch')
  await expect(items(window)).toHaveCount(3)
  expect((await names(window)).sort()).toEqual(['Beta launch deck', 'Launch plan', 'Status page'])
  await shot(window, 'art27-4-search')
  await search.fill('zebra')
  await expect(window.getByTestId('artifacts-gallery-no-results')).toContainText('No creations match.')
  await window.getByTestId('artifacts-gallery-no-results').getByRole('button', { name: 'Clear filters' }).click()
  await expect(search).toHaveValue('')
  await expect(items(window)).toHaveCount(12)

  // Visual baselines: the Document cards (their text is drawn live), dates masked
  await window.getByTestId('artifacts-gallery-filter').click()
  await window.getByRole('menuitem', { name: 'Type' }).click()
  await window.getByRole('menuitemcheckbox', { name: 'Document' }).click()
  await window.keyboard.press('Escape')
  await window.keyboard.press('Escape')
  await expect(items(window)).toHaveCount(2)
  await expect(items(window).getByTestId('gallery-doc-title')).toHaveCount(2)
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expectLightAndDark(app, window, gallery(window), 'art27-gallery-docs', {
    mask: [gallery(window).locator('[data-preview="doc"] > div:nth-child(2)'), gallery(window).locator('[data-testid="artifact-gallery-name"] + span')],
    settleMs: 300,
  })
  await window.getByTestId('artifacts-gallery-filter').click()
  await window.getByRole('menuitem', { name: 'Clear filters' }).click()

  // Sort by name; pinned first
  await window.getByTestId('artifacts-gallery-sort').click()
  await window.getByRole('menuitemradio', { name: 'Name' }).click()
  await expect.poll(() => names(window)).toEqual([...TWELVE.map(s => s.name)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
  await itemNamed(window, 'Trip budget').hover()
  await itemNamed(window, 'Trip budget').getByTestId('artifacts-gallery-item-menu').click()
  for (const action of ['Open', 'Rename', 'Add to Favorites', 'Duplicate', 'Export', 'Delete']) {
    await expect(window.getByRole('menuitem', { name: action, exact: true })).toBeVisible()
  }
  await expect(window.getByRole('menuitem', { name: 'Open in chat', exact: true })).toBeVisible()
  await window.getByRole('menuitem', { name: 'Add to Favorites', exact: true }).click()
  await expect.poll(async () => (await names(window))[0]).toBe('Trip budget')
  await expect(itemNamed(window, 'Trip budget').locator('[data-badge="pinned"]')).toBeVisible()

  // List view: the same items, with columns; kept when leaving and after a reload
  await window.getByTestId('artifacts-gallery-view-list').click()
  await expect(gallery(window)).toHaveAttribute('data-view', 'list')
  const rows = gallery(window).getByTestId('artifacts-gallery-row')
  await expect(rows).toHaveCount(12)
  await expect(rows.first()).toContainText('Trip budget')
  await expect(rows.filter({ hasText: 'Trip budget' }).locator('[data-column="project"]')).toHaveText('Offsite plans')
  await expect(rows.filter({ hasText: 'Hiring notes' }).locator('[data-column="thread"]')).toHaveText('Write hiring notes')
  await expect(rows.filter({ hasText: 'Hiring notes' }).locator('[data-column="project"]')).toHaveText('Offsite plans')
  for (const header of ['Name', 'Type', 'Workstream', 'Thread', 'Updated']) {
    await expect(gallery(window).getByRole('columnheader', { name: header, exact: true })).toBeVisible()
  }
  await shot(window, 'art27-5-list')
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expectLightAndDark(app, window, gallery(window).getByTestId('artifacts-gallery-list'), 'art27-gallery-list', {
    mask: [rows.locator('td:nth-child(5)')],
  })
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(gallery(window)).toBeHidden()
  await sidebarRow.click()
  await expect(gallery(window)).toHaveAttribute('data-view', 'list')
  await window.reload()
  await sidebarRow.click()
  await expect(gallery(window)).toHaveAttribute('data-view', 'list')
  await expect(rows).toHaveCount(12)
  await window.getByTestId('artifacts-gallery-view-grid').click()
  await expect(gallery(window)).toHaveAttribute('data-view', 'grid')

  // Delete asks first; Cancel keeps it; Delete removes it everywhere
  const rota = itemNamed(window, 'Team rota')
  const rotaId = (await rota.getAttribute('data-artifact-id'))!
  await rota.hover()
  await rota.getByTestId('artifacts-gallery-item-menu').click()
  await window.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  const dialog = window.getByRole('dialog', { name: 'Delete this creation?' })
  await expect(dialog).toContainText('Team rota')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(items(window)).toHaveCount(12)
  await rota.hover()
  await rota.getByTestId('artifacts-gallery-item-menu').click()
  await window.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(items(window)).toHaveCount(11)
  await expect(itemNamed(window, 'Team rota')).toHaveCount(0)
  // What had the focus went with its card: the keyboard goes on at the card that stands there now
  await expect.poll(() => window.evaluate(() => !!document.activeElement?.closest('[data-testid="artifacts-gallery-item"]'))).toBe(true)
  expect((await listArtifactsViaRpc(window, ws)).map(a => a.id)).not.toContain(rotaId)
  await navigateTo(window, `artifacts/${rotaId}`)
  await expect(window.getByTestId('artifact-view-gone')).toBeVisible()

  // The old Pages route lands on Artifacts
  await navigateTo(window, 'pages')
  await expect(gallery(window)).toBeVisible()
  await expect(sidebarRow).toHaveAttribute('aria-current', /page|true/)

  // Three columns at 1,280 px, one at 480 px; never a horizontal scroll
  await resizeWindow(app, 1280, 860)
  await expect.poll(() => gridColumns(window)).toBe(3)
  await noHorizontalScroll(window)
  await shot(window, 'art27-6-1280')
  await resizeWindow(app, 480, 860)
  await expect.poll(() => gridColumns(window)).toBe(1)
  await noHorizontalScroll(window)
  await shot(window, 'art27-7-480')
  await window.getByTestId('artifacts-gallery-view-list').click()
  await noHorizontalScroll(window)
  await window.getByTestId('artifacts-gallery-view-grid').click()
  await resizeWindow(app, 1440, 900)

  const violations = await scanAccessibility(window, '[data-testid="artifacts-gallery"]')
  expect(violations, formatViolations(violations)).toEqual([])
  expect(pageErrors).toEqual([])
})

test('ART-27: 500 artifacts are drawn as the gallery scrolls, with no long task over 50 ms', async ({ launch }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const doc = artifactFixture('doc')
  const sheet = artifactFixture('sheet')
  const base = Date.parse('2026-11-19T08:00:00.000Z')
  for (let i = 0; i < 500; i++) {
    const fixture = i % 5 === 0 ? sheet : doc
    await writeArtifactRecord(ws.rootPath, {
      type: fixture.type as ArtifactType,
      name: `Weekly note ${String(i).padStart(3, '0')}`,
      description: fixture.description,
      icon: fixture.icon,
      content: fixture.content,
      provenance: { sessionId: '', turnId: '', place: 'chat', createdBy: 'user' },
      owner: { kind: 'user' },
    }, { now: () => new Date(base + i * 60_000).toISOString() })
  }
  await window.reload()
  await window.getByRole('button', { name: 'Creations', exact: true }).first().click()
  await expect(window.getByTestId('artifacts-gallery-count')).toHaveText('500')
  // Drawn a page at a time: what fills the view and a little beyond, not all 500
  await expect(items(window).first()).toBeVisible()
  await window.waitForTimeout(1500)
  const drawn = await items(window).count()
  expect(drawn % 24).toBe(0)
  expect(drawn).toBeLessThan(100)

  await window.evaluate(() => {
    const w = window as unknown as { __longTasks: number[] }
    w.__longTasks = []
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) w.__longTasks.push(entry.duration)
    }).observe({ type: 'longtask', buffered: false })
  })
  const scroller = window.getByTestId('artifacts-gallery-scroll')
  for (let step = 0; step < 400; step++) {
    const done = await scroller.evaluate(el => {
      el.scrollBy(0, 400)
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && !document.querySelector('[data-testid="artifacts-gallery-more"]')
    })
    if (done) break
    await window.waitForTimeout(16)
  }
  await expect(items(window)).toHaveCount(500)
  await window.waitForTimeout(500)
  const longTasks = await window.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks)
  console.log(`ART-27 500 artifacts: long tasks while scrolling: ${JSON.stringify(longTasks.map(d => Math.round(d)))}`)
  expect(tooLongTasks(longTasks)).toEqual([])
  expect(pageErrors).toEqual([])
})
