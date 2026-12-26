/**
 * Where a comment's pin stands on a sheet and on a deck (#1113). Both draw only a part of what they hold: a sheet
 * scrolls in a box of its own and shows one tab, a deck shows one slide.
 *
 * - A pin goes with its cell when the sheet scrolls, and is gone while the cell is out of view or another tab is shown;
 * - a drag over cells is a comment on that range, not on "a region";
 * - a region of a slide says which slide, and its pin is on that slide only;
 * - the small slides and the tabs show another part also while commenting, and are never what a comment is on;
 * - a comment chosen in the list brings its cell, its tab or its slide back into view.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { currentWorkspace, openArtifactPage, seedArtifact, type WorkspaceRef } from './support/artifacts'

const TRAINS = {
  sheets: [
    {
      name: 'Trains',
      cells: Object.fromEntries(Array.from({ length: 80 }, (_, row) => ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].map(col => [`${col}${row + 1}`, { v: row === 0 ? `Column ${col}` : `${col} ${row + 1}` }])).flat()),
      colWidths: { A: 160, B: 160, C: 160, D: 160 },
      frozen: { rows: 1, cols: 0 },
    },
    { name: 'Rules', cells: { A1: { v: 'Rule' }, A2: { v: 'From 60 minutes on' } } },
  ],
}

const pins = (window: Page) => window.getByTestId('artifact-comment-pin')
const composer = (window: Page) => window.getByTestId('artifact-comment-composer')
const cell = (window: Page, key: string) => window.getByRole('grid', { name: 'Train list' }).locator(`[data-cell="${key}"]`)

async function box(locator: Locator) {
  const at = await locator.boundingBox()
  if (!at) throw new Error('not drawn')
  return at
}

async function drag(window: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await window.mouse.move(from.x, from.y)
  await window.mouse.down()
  await window.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2)
  await window.mouse.move(to.x, to.y)
  await window.mouse.up()
}

async function hold(window: Page, text: string) {
  await composer(window).getByTestId('artifact-comment-input').fill(text)
  await composer(window).getByTestId('artifact-comment-hold').click()
  await expect(composer(window)).toBeHidden()
}

/** What the comments of the artifact are on, as the record keeps it. */
const targets = (window: Page, ws: WorkspaceRef, id: string) =>
  window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: { listArtifacts(ws: string): Promise<Array<{ id: string; comments?: Array<{ target: unknown }> }>> } }).electronAPI
    return (await api.listArtifacts(ws)).find(artifact => artifact.id === id)?.comments?.map(comment => comment.target)
  }, { ws: ws.id, id })

test('a pin on a sheet goes with its cell, and a drag over cells is a comment on them', async ({ launch }) => {
  test.setTimeout(150_000)
  const { window } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const { config } = await seedArtifact(window, ws, { type: 'sheet', name: 'Train list', description: 'Trains and their delays.', icon: 'table', content: JSON.stringify(TRAINS) } as never)
  await openArtifactPage(window, config.id)
  const grid = window.getByRole('grid', { name: 'Train list' })
  await expect(grid).toBeVisible()
  const scrollTo = (top: number, left = 0) => grid.evaluate((node, at) => node.parentElement!.scrollTo(at.left, at.top), { top, left })

  // A click on a cell, kept for the review: its pin stands at the cell's upper right corner
  await window.getByTestId('artifact-comments-toggle').click()
  await cell(window, 'B12').click()
  await expect(composer(window).getByTestId('artifact-comment-on')).toContainText('B12')
  await hold(window, 'Is this train still in use?')
  const atItsCell = async () => {
    const pin = await box(pins(window).and(window.locator('[data-comment-number="1"]')))
    const part = await box(cell(window, 'B12'))
    return Math.abs(pin.x - (part.x + part.width)) < 4 && Math.abs(pin.y + pin.height - part.y) < 4
  }
  await expect(pins(window)).toHaveCount(1)
  await expect.poll(atItsCell).toBe(true)
  // The sheet scrolls: the pin goes with it, and does not stay beside another cell
  await scrollTo(130)
  await expect.poll(atItsCell).toBe(true)
  await scrollTo(1_300)
  await expect(pins(window)).toHaveCount(0)
  await scrollTo(0, 700)
  await expect(pins(window)).toHaveCount(0)

  // Chosen in the list, its cell comes back into view with its pin
  await window.getByTestId('artifact-comments-options').click()
  await window.getByTestId('artifact-comments-show-all').click()
  await window.getByTestId('artifact-comments-list').getByRole('button', { name: 'Show comment 1' }).click()
  await expect.poll(atItsCell).toBe(true)

  // A drag over cells names them
  await scrollTo(0)
  const from = await box(cell(window, 'A3'))
  const to = await box(cell(window, 'B5'))
  await drag(window, { x: from.x + 30, y: from.y + 10 }, { x: to.x + 40, y: to.y + 12 })
  await expect(composer(window).getByTestId('artifact-comment-on')).toContainText('A3:B5')
  await hold(window, 'These three were replaced')
  expect(await targets(window, ws, config.id)).toEqual([
    { kind: 'part', selection: { kind: 'cells', range: 'B12', sheet: 'Trains' } },
    { kind: 'part', selection: { kind: 'cells', range: 'A3:B5', sheet: 'Trains' } },
  ])

  // On another tab there is no pin of this one; the comment's row in the list goes back to it
  await window.getByRole('tab', { name: 'Rules' }).click()
  await expect(cell(window, 'A2')).toHaveText('From 60 minutes on')
  await expect(composer(window)).toBeHidden()
  await expect(pins(window)).toHaveCount(0)
  await window.getByTestId('artifact-comments-list').getByRole('button', { name: 'Show comment 1' }).click()
  await expect(window.getByRole('tab', { name: 'Trains' })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(atItsCell).toBe(true)
})

test('a comment on a region of a slide says which slide, and its pin is on that slide only', async ({ launch }) => {
  test.setTimeout(120_000)
  const { window } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const { config } = await seedArtifact(window, ws, 'slides')
  await openArtifactPage(window, config.id)
  const deck = window.getByTestId('slides-viewer')
  const first = await deck.getAttribute('data-current-slide-id')
  await deck.getByRole('button', { name: /What ships/ }).first().click()
  await expect(deck).not.toHaveAttribute('data-current-slide-id', first!)
  const second = await deck.getAttribute('data-current-slide-id')

  await window.getByTestId('artifact-comments-toggle').click()
  const stage = await box(deck.getByRole('img', { name: /What ships/ }).last())
  await drag(window, { x: stage.x + 40, y: stage.y + 40 }, { x: stage.x + 220, y: stage.y + 120 })
  await expect(composer(window)).toHaveAttribute('data-target-kind', 'region')
  await hold(window, 'Bigger, please')
  expect(await targets(window, ws, config.id)).toEqual([{ kind: 'region', shown: { slideId: second } }])
  await expect(pins(window)).toHaveCount(1)

  // On the first slide the pin would point at something else. A small slide shows its slide, and the card with the
  // words that are not sent yet goes with the part it stood beside
  await drag(window, { x: stage.x + 40, y: stage.y + 40 }, { x: stage.x + 220, y: stage.y + 120 })
  await composer(window).getByTestId('artifact-comment-input').fill('Name the owner')
  await deck.getByRole('button', { name: /Beta launch/ }).first().click()
  await expect(deck).toHaveAttribute('data-current-slide-id', first!)
  await expect(composer(window)).toBeHidden()
  await expect(pins(window)).toHaveCount(0)
  await drag(window, { x: stage.x + 40, y: stage.y + 40 }, { x: stage.x + 220, y: stage.y + 120 })
  await expect(composer(window).getByTestId('artifact-comment-input')).toHaveValue('Name the owner')
  await composer(window).getByTestId('artifact-comment-hold').click()
  await expect(composer(window)).toBeHidden()
  expect(await targets(window, ws, config.id)).toEqual([{ kind: 'region', shown: { slideId: second } }, { kind: 'region', shown: { slideId: first } }])
  await expect(pins(window)).toHaveCount(1)
  await window.getByTestId('artifact-comments-options').click()
  await window.getByTestId('artifact-comments-show-all').click()
  await window.getByTestId('artifact-comments-list').getByRole('button', { name: 'Show comment 1' }).click()
  await expect(deck).toHaveAttribute('data-current-slide-id', second!)
  await expect(pins(window)).toHaveCount(1)
})
