/**
 * The short tours of the Console (LIB-5, docs/agents/tours.md) with the real Runtime, in areas of their own that have the part `tours`.
 *
 * - Every tour from its offer to its end: each step has its place on the page, and the card hides none of it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import type { TourName } from '../src/tours/tours.ts'
import { expectAccessible } from './support/axe.ts'
import { madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/work.ts'

type Press = 'start' | 'later' | 'never' | 'back' | 'next' | 'done' | 'goOn' | 'close'
const card = (page: Page, kind?: 'offer' | 'step' | 'away') => page.locator(kind ? `[data-tour-card="${kind}"]` : '[data-tour-card]')
const button = (page: Page, name: Press) => card(page).locator(`[data-tour-press="${name}"]`)
const press = (page: Page, name: Press) => button(page, name).click()
const place = (page: Page): Locator => page.locator('[data-tour-place]')
const help = (page: Page) => page.locator('header details').filter({ hasText: /Help|Hilfe/ })
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const [en, de] = ['en', 'de'].map((language) => JSON.parse(readFileSync(join(import.meta.dirname, `../src/i18n/locales/${language}.json`), 'utf8')) as Record<string, string>) as [Record<string, string>, Record<string, string>]

/** How much of the place the card lies on, from 0 to 1. */
const covered = (page: Page): Promise<number> => page.evaluate(() => {
  const [a, b] = ['[data-tour-place]', '[data-tour-card]'].map((one) => document.querySelector(one)?.getBoundingClientRect())
  if (!a || !b) return 1
  const across = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0)
  const down = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0)
  return (Math.max(0, across) * Math.max(0, down)) / (a.width * a.height)
})
/** The step is there with its place, of which the card hides little. */
async function at(page: Page, step: string, number: number, of: number): Promise<void> {
  await expect(page.locator(`[data-tour-step="${step}"]`), `step ${step}`).toBeVisible()
  await expect(card(page).getByRole('heading')).toContainText(`${number} of ${of} · `)
  await expect(place(page), `the place of ${step}`).toHaveCount(1)
  await expect(place(page)).toBeInViewport()
  await expect.poll(() => covered(page), { message: `the card on the place of ${step}` }).toBeLessThan(0.4)
}
/** From the offer to the end, with the buttons of the card. */
async function walk(page: Page, name: TourName, steps: readonly string[]): Promise<void> {
  await expect(card(page, 'offer')).toContainText(en[`tour.${name}.about`]!)
  await expect(card(page)).toContainText(`${steps.length} short steps`)
  await shot(page, `${name}-0`)
  await press(page, 'start')
  for (const [i, step] of steps.entries()) {
    await at(page, step, i + 1, steps.length)
    await shot(page, `${name}-${i + 1}-${step}`)
    await press(page, i === steps.length - 1 ? 'done' : 'next')
  }
  await expect(card(page)).toHaveCount(0)
  await expect(place(page)).toHaveCount(0)
}

interface Options {
  path?: string
  name?: string
  roles?: string[]
}
async function open(bench: Bench, context: BrowserContext, area: string, { path = 'overview', name = 'Adam Admin', roles = ['administrator', 'operator'] }: Options = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/${path.startsWith('work') ? path : `areas/${area}/${path}`}`)
  return { page, id }
}

test('the chat of employees: from the choice of an agent to what it remembers of them', async ({ context, bench }) => {
  await bench.tell('helpDesk', { area: 'compass', isTwo: true })
  const { page } = await open(bench, context, 'compass', { path: 'work/compass/chat', roles: ['employee'] })
  await walk(page, 'chat', ['agents', 'ask', 'answer', 'talks', 'forms', 'cases', 'about_me'])
})

test('knowledge bases: from the list to the versions of one', async ({ context, bench }) => {
  await madeBase(bench, { area: 'compass', changes: [[rule('late'), rule('broken', 50)]] })
  const { page } = await open(bench, context, 'compass', { path: 'knowledge-bases' })
  await walk(page, 'knowledge', ['list', 'documents', 'how', 'test', 'who', 'versions'])
})

test('cost and budgets: what was spent, the budgets, and the stop of the whole area', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'compass', { path: 'cost' })
  await walk(page, 'budgets', ['spent', 'list', 'new', 'stop'])
})

test('quality: from the score of each agent to the tests that were made of cases', async ({ context, bench }) => {
  await bench.tell('service', { area: 'compass', version: '1.7.0', ago: 40 })
  await bench.tell('scores', { area: 'compass', days: Array.from({ length: 10 }, (_, i) => ({ ago: 11 - i, agent: 'help-desk', version: '1.7.0', runs: 50, judged: 5, average: 4.4, low: 1 })) })
  const { page } = await open(bench, context, 'compass', { path: 'quality' })
  await walk(page, 'quality', ['scores', 'days', 'low_runs', 'judged', 'tests'])
})
