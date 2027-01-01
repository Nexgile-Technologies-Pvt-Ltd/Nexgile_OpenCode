/**
 * Ctrl+F of the browser in a run (#2215). It finds only what is in the page: of a long list its beginning and its end were there, and a fold was
 * empty until somebody opened it. With the keys of the search all of it is there, the folds stay closed (the browser opens the one in which it
 * finds something), and whoever reads the last lines still sees them.
 */
import type { Page } from '@playwright/test'
import { expect, test, type Bench } from './support/bench.ts'

type Event = { type: string; v: 1; [name: string]: unknown }
const begin = (step: string, kind: string): Event => ({ type: 'step.started', v: 1, step, kind })
const end = (step: string, output: unknown = null): Event => ({ type: 'step.finished', v: 1, step, result: 'done', output, problem: null, observationIds: [] })
const started: Event = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: { invoiceId: 'INV-1' } }
const finished: Event = { type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.0123' }
const several = <T>(count: number, make: (n: number) => T[]): T[] => Array.from({ length: count }, (_, n) => make(n + 1)).flat()

const holds = (page: Page, words: string) => page.getByRole('main').evaluate((main, text) => main.textContent!.includes(text), words)
const open = (page: Page, bench: Bench, run: string, depth = '') => page.goto(`${bench.address}/areas/finance/runs/${run}${depth}`)

test('Ctrl+F finds each step of a long run, and what is in its folds', async ({ page, context, bench }) => {
  const { id } = await bench.tell('run', {
    caseKey: 'INV-searched',
    events: [started, ...several(600, (n) => [begin(`s-${n}`, 'agent'), end(`s-${n}`)]), begin('orders', 'each'), ...several(40, (n) => [begin(`orders/${n}`, 'agent'), end(`orders/${n}`, { lamp: `shade-${n}` })]), end('orders'), finished],
  })
  await bench.signInAs(context, 'Rita auditor', { finance: ['auditor'] })

  await page.setViewportSize({ width: 1280, height: 400 })
  await open(page, bench, id)
  const last = page.getByText('The run is done.')
  await last.scrollIntoViewIfNeeded()
  const top = async () => Math.round((await last.boundingBox())!.y)
  for (const words of ['“s-300” is done.', 'Item 33']) expect(await holds(page, words), words).toBe(false)
  const before = await top()
  await page.keyboard.press('Control+f')
  for (const words of ['“s-300” is done.', 'Item 33']) expect(await holds(page, words), words).toBe(true)
  await expect(page.getByText('Item 33', { exact: true })).toBeHidden()
  await expect.poll(top).toBe(before)

  // everything that was written down, as it was written down
  await open(page, bench, id, '/events')
  await expect(last).toBeVisible()
  for (const words of ['"step": "s-300"', '"lamp": "shade-20"']) expect(await holds(page, words), words).toBe(false)
  await page.keyboard.press('Control+f')
  for (const words of ['"step": "s-300"', '"lamp": "shade-20"']) expect(await holds(page, words), words).toBe(true)
  await expect(page.getByText('"lamp": "shade-20"')).toBeHidden()
})
