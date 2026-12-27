/**
 * Sheet artifacts (ART-43, #276), end to end in the artifact viewer:
 * - `=SUM(B2:B10)` shows its value; editing B3 updates the total at once, and leaving the grid
 *   writes a version by the person;
 * - a 3×3 TSV paste fills the cells; fill down copies a formula with its references shifted;
 * - a circular reference shows `#CIRC!` and the app stays responsive;
 * - XLSX export reopens in openpyxl with the formula intact; CSV export of a sheet;
 * - 5,000 rows × 20 columns scroll without long tasks over 50 ms;
 * - the grid is an ARIA grid; light and dark screenshots.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { tooLongTasks } from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

async function workspaceId(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return workspace.id
  })
}

async function seed(window: Page, ws: string, name: string, content: unknown): Promise<string> {
  return window.evaluate(async ({ ws, name, content }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, { type: 'sheet', name, description: 'A sheet for the sheet test.', icon: 'table', content })
    return created.id
  }, { ws, name, content: JSON.stringify(content) })
}

async function openArtifact(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

async function versions(window: Page, ws: string, id: string): Promise<Array<{ n: number; author: string }>> {
  return window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.listArtifactVersions(ws, id)).map((v) => ({ n: v.n, author: v.author }))
  }, { ws, id })
}

async function saveDialogTo(app: ElectronApplication, target: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog
  }, target)
}

async function shoot(window: Page, name: string): Promise<void> {
  await window.screenshot({ path: test.info().outputPath(name) })
}

const ITEMS = ['Rent', 'Food', 'Transport', 'Utilities', 'Phone', 'Insurance', 'Gym', 'Books', 'Gifts']
const AMOUNTS = [1200, 450, 120, 160, 40, 90, 35, 25, 60]

function budget() {
  const cells: Record<string, { v?: string | number; f?: string; fmt?: string }> = {
    A1: { v: 'Category' },
    B1: { v: 'Amount (USD)' },
    A11: { v: 'Total' },
    B11: { f: 'SUM(B2:B10)', fmt: 'currency' },
    D1: { v: 'Paste here' },
  }
  ITEMS.forEach((item, i) => {
    cells[`A${i + 2}`] = { v: item }
    cells[`B${i + 2}`] = { v: AMOUNTS[i]!, fmt: 'currency' }
  })
  return { sheets: [{ name: 'Budget', cells, colWidths: { A: 140, B: 120 }, frozen: { rows: 1, cols: 0 } }, { name: 'Notes', cells: { A1: { v: 'Plan' } } }] }
}

const cell = (window: Page, key: string) => window.locator(`[data-sheet-grid] [data-cell="${key}"]`).first()

/** Clicks a cell where it is drawn, as a person would (a locator click scrolls the grid to it first). */
async function clickCell(window: Page, key: string, modifiers: Array<'Shift'> = []): Promise<void> {
  const box = await cell(window, key).boundingBox()
  if (!box) throw new Error(`cell ${key} is not drawn`)
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  // Nothing on top of it (the app's start-up splash fades out over the window)
  await expect.poll(() => window.evaluate(([x, y]) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest('[data-cell]')?.getAttribute('data-cell') ?? null, [x, y])).toBe(key)
  for (const modifier of modifiers) await window.keyboard.down(modifier)
  await window.mouse.click(x, y)
  for (const modifier of modifiers) await window.keyboard.up(modifier)
}

/** Opens a workbook with openpyxl and returns what the test reads from it. */
function readWorkbook(path: string): { formula: string; sheets: string[]; b2: number } {
  const script = [
    'import json, sys, openpyxl',
    'wb = openpyxl.load_workbook(sys.argv[1])',
    'ws = wb["Budget"]',
    'print(json.dumps({"formula": ws["B11"].value, "sheets": wb.sheetnames, "b2": ws["B2"].value}))',
  ].join('\n')
  let run = spawnSync('python3', ['-I', '-c', script, path], { encoding: 'utf8' })
  if (run.status !== 0) run = spawnSync('uv', ['run', '--no-project', '--with', 'openpyxl', 'python', '-I', '-c', script, path], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`openpyxl could not read the workbook: ${run.stderr}`)
  return JSON.parse(run.stdout.trim())
}

test('ART-43: formulas, an edit saved as a version on blur, paste, fill down, circular reference, exports', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, app, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, 'Monthly budget', budget())
  await openArtifact(window, id)

  const grid = window.getByRole('grid', { name: 'Monthly budget' })
  await expect(grid).toBeVisible()
  await expect(window.getByTestId('sheet-artifact')).toHaveAttribute('data-sheet-editable', 'true')
  // =SUM(B2:B10) shows its value
  await expect(cell(window, 'B11')).toHaveText('$2,180.00')
  await clickCell(window, 'B11')
  await expect(window.locator('[data-sheet-formula-bar]')).toHaveValue('=SUM(B2:B10)')
  // In a narrow panel the tools go to a line of their own and leave room to type a formula (#1113)
  const narrow = await window.locator('[data-sheet-grid]').first().evaluate((grid: HTMLElement) => {
    grid.style.width = '360px'
    const bar = grid.querySelector('[data-sheet-formula-bar]')!.getBoundingClientRect().width
    const right = Math.max(...Array.from(grid.querySelectorAll('button'), b => b.getBoundingClientRect().right)) - grid.getBoundingClientRect().right
    grid.style.width = ''
    return { bar, right }
  })
  expect(narrow.bar).toBeGreaterThan(200)
  expect(narrow.right).toBeLessThanOrEqual(0)
  // Selecting a cell already in view does not scroll the grid
  expect(await window.evaluate(() => (document.querySelector('[data-sheet-grid] [role="grid"]')?.parentElement as HTMLElement).scrollTop)).toBe(0)
  await expect(cell(window, 'B2')).toBeInViewport()
  await shoot(window, 'sheet-light.png')

  // Edit B3: the total changes at once, before anything is saved
  await clickCell(window, 'B3')
  await window.keyboard.type('500')
  await window.keyboard.press('Enter')
  await expect(cell(window, 'B3')).toHaveText('$500.00')
  await expect(cell(window, 'B11')).toHaveText('$2,230.00')
  // Ctrl+Z takes the edit back and Ctrl+Y (Ctrl+Shift+Z) puts it again, as in a spreadsheet
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await window.keyboard.press(`${mod}+Z`)
  await expect(cell(window, 'B11')).toHaveText('$2,180.00')
  await expect(cell(window, 'B3')).not.toHaveText('$500.00')
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+Z' : 'Control+Y')
  await expect(cell(window, 'B3')).toHaveText('$500.00')
  await expect(cell(window, 'B11')).toHaveText('$2,230.00')
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 1')

  // Paste of a 3×3 TSV range at D2
  await clickCell(window, 'D2')
  await app.evaluate(({ clipboard }) => clipboard.writeText('1\t2\t3\n4\t5\t6\n7\t8\t=D3+F3'))
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V')
  await expect(cell(window, 'D2')).toHaveText('1')
  await expect(cell(window, 'F3')).toHaveText('6')
  await expect(cell(window, 'F4')).toHaveText('10')
  await expect(window.locator('[data-sheet-active-cell]')).toHaveText('D2:F4')

  // Fill down: F4's formula into F5 with its references moved a row
  await clickCell(window, 'F4')
  await clickCell(window, 'F5', ['Shift'])
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+D' : 'Control+D')
  await clickCell(window, 'F5')
  await expect(window.locator('[data-sheet-formula-bar]')).toHaveValue('=D4+F4')

  // Leaving the grid saves the edits as one version by the person
  await window.getByTestId('artifact-name').click()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 10_000 })
  const written = (await versions(window, ws, id)).sort((a, b) => a.n - b.n)
  expect(written.map((v) => v.n)).toEqual([1, 2])
  expect(written[1]!.author).toBe('user')
  const saved = await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const version = await api.getArtifactVersion(ws, id)
    if ('error' in version) throw new Error('unreadable')
    return { author: version.version.author, content: JSON.parse(version.content) }
  }, { ws, id })
  expect(saved.author).toBe('user')
  expect(saved.content.sheets[0].cells.B3).toEqual({ v: 500, fmt: 'currency' })
  expect(saved.content.sheets[0].cells.F5).toEqual({ f: 'D4+F4' })
  await expect(cell(window, 'B11')).toHaveText('$2,230.00')

  // XLSX export from the grid's toolbar reopens with the formula intact
  const xlsx = join(profile.home, 'budget-e2e.xlsx')
  await saveDialogTo(app, xlsx)
  await window.getByRole('button', { name: 'Export as Excel workbook' }).click()
  await expect.poll(() => existsSync(xlsx) && readFileSync(xlsx).length > 0, { timeout: 120_000 }).toBe(true)
  const workbook = readWorkbook(xlsx)
  expect(workbook.formula).toBe('=SUM(B2:B10)')
  expect(workbook.sheets).toEqual(['Budget', 'Notes'])
  expect(workbook.b2).toBe(1200)

  // CSV of the sheet shown
  const csv = join(profile.home, 'budget-e2e.csv')
  await saveDialogTo(app, csv)
  await window.getByRole('button', { name: 'Export this sheet as CSV' }).click()
  await expect.poll(() => existsSync(csv) && readFileSync(csv, 'utf8'), { timeout: 30_000 }).toContain('Total,2230')
  // The mark in front tells Excel that the file is UTF-8
  expect(readFileSync(csv, 'utf8').split('\r\n')[0]).toBe('\uFEFFCategory,Amount (USD),,Paste here,,')

  // Sheet tabs
  await window.getByRole('tab', { name: 'Notes' }).click()
  await expect(cell(window, 'A1')).toHaveText('Plan')
  await window.getByRole('tab', { name: 'Budget' }).click()

  // An older version is read-only
  await window.getByRole('button', { name: 'Previous version' }).click()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await expect(window.getByTestId('sheet-artifact')).toHaveAttribute('data-sheet-editable', 'false')
  await expect(cell(window, 'B11')).toHaveText('$2,180.00')

  // Dark
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(window.locator('html')).toHaveClass(/dark/)
  await window.getByRole('button', { name: 'Next version' }).click()
  await expect(cell(window, 'B11')).toHaveText('$2,230.00')
  await shoot(window, 'sheet-dark.png')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // A circular reference shows an error, not a hang
  const circular = await seed(window, ws, 'Circular sheet', {
    sheets: [{ name: 'Loop', cells: { A1: { f: 'B1+1' }, B1: { f: 'A1*2' }, C1: { f: 'SUM(A1:B1)' }, A2: { v: 5 }, B2: { f: 'A2*2' } } }],
  })
  await openArtifact(window, circular)
  await expect(cell(window, 'A1')).toHaveText('#CIRC!')
  await expect(cell(window, 'B1')).toHaveText('#CIRC!')
  await expect(cell(window, 'B2')).toHaveText('10')

  // € is typed with Option on a Mac, and an input method starts with the cell: neither loses its first character (#1113)
  const keys = await window.context().newCDPSession(window)
  await clickCell(window, 'D2')
  await keys.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '€', text: '€', modifiers: 1 })
  await window.keyboard.type('12,50')
  await window.keyboard.press('Enter')
  await expect(cell(window, 'D2')).toHaveText('€12.50')
  await clickCell(window, 'E2')
  await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 })
  await keys.send('Input.imeSetComposition', { text: 'tie', selectionStart: 3, selectionEnd: 3 })
  await keys.send('Input.insertText', { text: '铁路' })
  await window.keyboard.press('Enter')
  await expect(cell(window, 'E2')).toHaveText('铁路')
  // An input method that was only switched on leaves the cell as it was
  await clickCell(window, 'E2')
  await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 })
  await clickCell(window, 'A2')
  await expect(cell(window, 'E2')).toHaveText('铁路')
  await clickCell(window, 'A2')
  await window.keyboard.type('7')
  await window.keyboard.press('Enter')
  await expect(cell(window, 'B2')).toHaveText('14')
  // A table typed with Tab and Enter: each row begins in the column the first one began in
  await clickCell(window, 'D4')
  for (const [text, key] of [['Town', 'Tab'], ['Fee', 'Enter'], ['Bern', 'Tab'], ['9', 'Enter']] as const) {
    await window.keyboard.type(text)
    await window.keyboard.press(key)
  }
  await expect(cell(window, 'E4')).toHaveText('Fee')
  await expect(cell(window, 'D5')).toHaveText('Bern')
  await expect(cell(window, 'E5')).toHaveText('9')
  await shoot(window, 'sheet-circular.png')

  expect(pageErrors).toEqual([])
})

test('a version saved while cells are typed keeps both, and cells typed last are kept when the window goes away (#1113)', async ({ launch }) => {
  test.setTimeout(240_000)
  const { window } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, 'Monthly budget', budget())
  await openArtifact(window, id)
  await expect(window.getByRole('grid', { name: 'Monthly budget' })).toBeVisible()
  const typeInto = async (key: string, text: string) => {
    await clickCell(window, key)
    await window.keyboard.type(text)
    await window.keyboard.press('Enter')
    await expect(cell(window, key)).toHaveText(text)
  }
  /** The latest version's cells, as stored. */
  const stored = () => window.evaluate(async ({ ws, id }) => {
    const version = await (globalThis as unknown as { electronAPI: Api }).electronAPI.getArtifactVersion(ws, id)
    if ('error' in version) throw new Error('unreadable')
    return { n: version.version.n, cells: JSON.parse(version.content).sheets[0].cells as Record<string, { v?: unknown }> }
  }, { ws, id })

  // Typed and not saved yet (the grid still has the keyboard) when somebody else's version comes in
  await typeInto('G2', 'mine')
  const theirs = budget()
  Object.assign(theirs.sheets[0]!.cells, { G3: { v: 'theirs' } })
  await window.evaluate(async ({ ws, id, content }) => {
    await (globalThis as unknown as { electronAPI: { updateArtifact(ws: string, id: string, input: unknown): Promise<unknown> } }).electronAPI.updateArtifact(ws, id, { base: 1, content })
  }, { ws, id, content: JSON.stringify(theirs) })
  await expect(cell(window, 'G3')).toHaveText('theirs')
  await expect(cell(window, 'G2')).toHaveText('mine')
  await window.getByTestId('artifact-name').click()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v3 of 3', { timeout: 10_000 })
  const both = await stored()
  expect([both.cells.G2?.v, both.cells.G3?.v]).toEqual(['mine', 'theirs'])

  // The window goes away right after a cell was typed
  await typeInto('G4', 'last words')
  await window.reload()
  await expect.poll(async () => (await stored()).cells.G4?.v, { timeout: 60_000 }).toBe('last words')
})

test('a comment on a cell names the cell and its tab, not a <div>', async ({ launch }) => {
  test.setTimeout(240_000)
  const { window } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, 'Monthly budget', budget())
  await openArtifact(window, id)
  await expect(window.getByRole('grid', { name: 'Monthly budget' })).toBeVisible()
  await window.getByTestId('artifact-comments-toggle').click()
  await clickCell(window, 'B5')
  await expect(window.getByTestId('artifact-comment-on')).toHaveText('B5')
  await window.getByTestId('artifact-comment-input').fill('This is too much')
  await window.getByTestId('artifact-comment-hold').click()
  const targets = () => window.evaluate(async ({ ws, id }) => {
    const found = await (globalThis as unknown as { electronAPI: Api }).electronAPI.getArtifact(ws, id) as { comments?: Array<{ target: unknown }> } | null
    return (found?.comments ?? []).map(comment => comment.target)
  }, { ws, id })
  await expect.poll(targets).toEqual([{ kind: 'part', selection: { kind: 'cells', range: 'B5', sheet: 'Budget' } }])
})

test('ART-43: 5,000 rows × 20 columns scroll without long tasks over 50 ms', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const cells: Record<string, { v?: number | string; f?: string }> = {}
  const letters = 'ABCDEFGHIJKLMNOPQRST'
  for (let c = 0; c < 20; c++) cells[`${letters[c]}1`] = { v: `Col ${letters[c]}` }
  for (let r = 2; r <= 5000; r++) {
    for (let c = 0; c < 20; c++) cells[`${letters[c]}${r}`] = c === 19 ? { f: `SUM(A${r}:S${r})` } : { v: (r * 7 + c * 13) % 1000 }
  }
  const id = await seed(window, ws, 'Large sheet', { sheets: [{ name: 'Data', cells, frozen: { rows: 1, cols: 0 } }] })
  await openArtifact(window, id)
  await expect(cell(window, 'T2')).toHaveText(/\d/, { timeout: 30_000 })

  const longTasks = await window.evaluate(async () => {
    const scroller = document.querySelector('[data-sheet-grid] [role="grid"]')?.parentElement as HTMLElement
    const seen: number[] = []
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(Math.round(entry.duration))
    })
    observer.observe({ type: 'longtask', buffered: false })
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    // A fast wheel scroll (300 px a frame) through the first 45,000 px, then jumps to the end and back
    for (let i = 0; i < 150; i++) {
      scroller.scrollTop += 300
      await frame()
    }
    scroller.scrollTop = scroller.scrollHeight
    await frame()
    await frame()
    scroller.scrollTop = 0
    await frame()
    await frame()
    await new Promise((resolve) => setTimeout(resolve, 300))
    observer.disconnect()
    return { seen, bottom: scroller.scrollHeight }
  })
  expect(longTasks.bottom).toBeGreaterThan(5000 * 26)
  expect(tooLongTasks(longTasks.seen), `long tasks while scrolling: ${longTasks.seen.join(', ')} ms`).toEqual([])
  // The last row draws after a jump to the end
  await window.evaluate(() => {
    const scroller = document.querySelector('[data-sheet-grid] [role="grid"]')?.parentElement as HTMLElement
    scroller.scrollTop = scroller.scrollHeight
  })
  await expect(cell(window, 'T5000')).toBeVisible()
  expect(pageErrors).toEqual([])
})
