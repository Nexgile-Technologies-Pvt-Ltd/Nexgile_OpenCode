/**
 * Settings tables whose rows scroll inside their card keep the header row above the scrolling rows, so the
 * scrollbar starts below the header: Appearance → Tool Icons and Permissions → Global → Global Plan-mode
 * rules (the shared Info_DataTable, DataTable `bodyMaxHeight`), and App → About → Licences. The header does
 * not move when the rows scroll, each header cell lines up with its column (also after a sideways scroll),
 * sorting from the header still works, and the fullscreen button sits in the header row.
 */
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

interface Layout {
  /** The box the rows scroll in: its top, and its scroll position */
  scrollTop: number
  boxTop: number
  /** The header row's top and bottom */
  headerTop: number
  headerBottom: number
  /** Header cells and the first visible row's cells, left and width each */
  header: Array<[number, number]>
  row: Array<[number, number]>
  headerScrollLeft: number
  bodyScrollLeft: number
}

/** `container` holds one table: scroll its rows to `top` / `left` and read where everything is. */
async function scrollAndRead(container: Locator, top: number, left = 0): Promise<Layout> {
  await container.evaluate(el => el.scrollIntoView({ block: 'center' }))
  return container.evaluate((root, [top, left]) => {
    const body = [...root.querySelectorAll('tbody tr')].find(row => (row as HTMLElement).offsetHeight > 0)!
    let box = body.parentElement
    while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement
    if (!box) throw new Error('no box scrolls the rows')
    box.scrollTop = top
    box.scrollLeft = left
    box.dispatchEvent(new Event('scroll'))
    // The header cells people see: by role, or a plain <th> outside the hidden measuring row
    const headerCells = [...root.querySelectorAll('[role="columnheader"], thead tr:not([data-measure-row]) th')]
      .filter(cell => !cell.closest('[data-measure-row]')) as HTMLElement[]
    if (!headerCells.length) throw new Error('no header cells')
    const boxRect = box.getBoundingClientRect()
    // The first row drawn inside the box after the scroll
    const rows = [...box.querySelectorAll('tbody tr')] as HTMLElement[]
    const visible = rows.find(row => row.getBoundingClientRect().bottom > boxRect.top + 4)!
    const headerRow = headerCells[0].closest('tr')!.getBoundingClientRect()
    const headerScroller = headerCells[0].closest('table')!.parentElement!
    return {
      scrollTop: box.scrollTop,
      boxTop: Math.round(boxRect.top),
      headerTop: Math.round(headerRow.top),
      headerBottom: Math.round(headerRow.bottom),
      header: headerCells.map(cell => { const r = cell.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)] as [number, number] }),
      row: [...visible.children].map(cell => { const r = cell.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)] as [number, number] }),
      headerScrollLeft: headerScroller.scrollLeft,
      bodyScrollLeft: box.scrollLeft,
    }
  }, [top, left] as const)
}

function expectHeaderAboveScrollingRows(before: Layout, after: Layout, what: string): void {
  expect(after.scrollTop, `${what}: the rows scrolled`).toBeGreaterThan(100)
  // The scroll box (and so its scrollbar) starts where the header ends
  expect(Math.abs(after.boxTop - after.headerBottom), `${what}: scroll box starts under the header (${after.boxTop} vs ${after.headerBottom})`).toBeLessThanOrEqual(2)
  expect(after.headerTop, `${what}: the header did not move`).toBe(before.headerTop)
  expectAligned(after, what)
}

function expectAligned(layout: Layout, what: string): void {
  expect(layout.header.length, `${what}: one header cell per column`).toBe(layout.row.length)
  layout.header.forEach(([left, width], index) => {
    const [rowLeft, rowWidth] = layout.row[index]!
    expect(Math.abs(left - rowLeft), `${what}: column ${index + 1} starts where its rows do`).toBeLessThanOrEqual(1)
    expect(Math.abs(width - rowWidth), `${what}: column ${index + 1} is as wide as its rows`).toBeLessThanOrEqual(1)
  })
}

function section(window: Page, title: string): Locator {
  return window.getByRole('dialog').locator('section').filter({ has: window.getByRole('heading', { name: title, exact: true }) })
}

async function picture(window: Page, name: string): Promise<void> {
  if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, name) })
}

test('settings tables keep the header above the scrolling rows, the scrollbar starting below it', async ({ launch }) => {
  test.setTimeout(120_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)

  // Appearance → Tool Icons
  await openSettingsPage(window, 'Appearance')
  const toolIcons = section(window, 'Tool Icons')
  await expect(toolIcons.getByRole('table').getByRole('row').nth(1)).toBeVisible()
  for (const name of ['Icon', 'Tool', 'Commands']) await expect(toolIcons.getByRole('columnheader', { name, exact: true })).toBeVisible()
  const iconsAtRest = await scrollAndRead(toolIcons, 0)
  expect(iconsAtRest.boxTop, 'Tool Icons: the rows start under the header').toBeGreaterThanOrEqual(iconsAtRest.headerBottom - 2)
  expectAligned(iconsAtRest, 'Tool Icons at rest')
  expectHeaderAboveScrollingRows(iconsAtRest, await scrollAndRead(toolIcons, 240), 'Tool Icons')
  await picture(window, 'table-header-tool-icons.png')
  // Sorting from the header: the Tool column, ascending
  await toolIcons.getByRole('columnheader', { name: 'Tool', exact: true }).getByRole('button').click()
  const names = await toolIcons.locator('tbody tr td:nth-child(2)').allInnerTexts()
  const lower = names.map(name => name.trim().toLowerCase())
  // TanStack's alphanumeric order: lowercase, a name led by a number after those led by a letter ("1password")
  const sortKey = (name: string) => `${/^\d/.test(name) ? 1 : 0}${name}`
  expect(lower, 'Tool Icons sorted by the Tool header').toEqual([...lower].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0)))
  expectAligned(await scrollAndRead(toolIcons, 0), 'Tool Icons after sorting')
  await closeSettings(window)

  // Permissions → Global permissions → Global Plan-mode rules, with a fullscreen button
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  const rules = section(window, 'Global Plan-mode rules')
  await expect(rules.getByRole('table').getByRole('row').nth(1)).toBeVisible()
  const rulesAtRest = await scrollAndRead(rules, 0)
  expectHeaderAboveScrollingRows(rulesAtRest, await scrollAndRead(rules, 200), 'Global Plan-mode rules')
  // Long comments break into two lines, so the rules fit their card. Rows wider than the card are scrolled sideways, and
  // the header follows them
  expect((await scrollAndRead(rules, 200, 120)).bodyScrollLeft, 'the rules table fits its card').toBe(0)
  await rules.locator('table').evaluateAll(tables => { for (const table of tables) table.style.minWidth = '1600px' })
  const sideways = await scrollAndRead(rules, 200, 120)
  expect(sideways.bodyScrollLeft, 'the rules table scrolls sideways').toBeGreaterThan(0)
  expect(sideways.headerScrollLeft, 'the header scrolled with it').toBe(sideways.bodyScrollLeft)
  expectAligned(sideways, 'Global Plan-mode rules scrolled sideways')
  await rules.locator('table').evaluateAll(tables => { for (const table of tables) table.style.minWidth = '' })
  await scrollAndRead(rules, 200, 0)
  // The fullscreen button: in the header row, at its right end
  const fullscreen = rules.getByRole('button', { name: 'View Fullscreen' })
  await rules.hover()
  await expect(fullscreen).toHaveCSS('opacity', '1')
  const button = (await fullscreen.boundingBox())!
  const card = (await rules.getByRole('table').boundingBox())!
  expect(button.y, 'fullscreen button inside the header row').toBeGreaterThanOrEqual(rulesAtRest.headerTop - 1)
  expect(button.y + button.height, 'fullscreen button inside the header row').toBeLessThanOrEqual(rulesAtRest.headerBottom + 1)
  expect(card.x + card.width - (button.x + button.width), 'fullscreen button at the right end').toBeLessThanOrEqual(12)
  await picture(window, 'table-header-permissions.png')
  await closeSettings(window)

  // App → About → Licences
  await openSettingsPage(window, 'App')
  const show = window.locator('button[aria-controls="artifact-kit-licences"]')
  await show.scrollIntoViewIfNeeded()
  await show.click()
  const licences = window.getByTestId('artifact-kit-licences')
  await expect(licences.locator('tr[data-kit-file]').first()).toBeVisible()
  for (const name of ['Component', 'Version', 'Licence', 'File']) await expect(licences.getByRole('columnheader', { name, exact: true })).toBeVisible()
  const licencesAtRest = await scrollAndRead(licences, 0)
  expectAligned(licencesAtRest, 'Licences at rest')
  expectHeaderAboveScrollingRows(licencesAtRest, await scrollAndRead(licences, 200), 'Licences')
  await picture(window, 'table-header-licences.png')

  expect(pageErrors).toEqual([])
})
