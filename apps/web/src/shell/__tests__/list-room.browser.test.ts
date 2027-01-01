/**
 * The lists that a filter and a field of the web app open (`@nexgile/ui/use-list-room`): near the lower edge of a low window they open upwards, and the choice at
 * which the arrow keys are stays in sight. `choice-in-sight.test.ts` reads that every such list does so.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/list-room-entry.tsx'))
/** What the classes of the lists say, without the rest of the app's look. */
const STYLE = `* { box-sizing: border-box } body { margin: 0; font: 14px/20px sans-serif } .relative { position: relative } .absolute { position: absolute } .top-full { top: 100% } .mt-1 { margin-top: 4px }
  .max-h-64 { max-height: 256px } .max-h-\\[min\\(24rem\\,60vh\\)\\] { max-height: min(24rem, 60vh) } .overflow-y-auto { overflow-y: auto } .overflow-hidden { overflow: hidden }
  .flex { display: flex } .flex-col { flex-direction: column } .min-h-0 { min-height: 0 } .flex-1 { flex: 1 1 0% } ul { list-style: none; margin: 0; padding: 4px 0 } li { min-height: 32px } [hidden] { display: none }`
const LOW = { viewport: { width: 844, height: 390 } }

/** Where the open list and its chosen line stand, and how far the page was moved. */
const placeOf = (page: Page) => page.evaluate(() => {
  const list = [...document.querySelectorAll('[role=listbox]')].find((one) => one.checkVisibility())!
  const box = (list.closest('[data-registry-choices]') ?? list).getBoundingClientRect()
  const name = document.activeElement?.getAttribute('aria-activedescendant')
  const line = document.getElementById(name ?? '')?.getBoundingClientRect()
  return {
    isInWindow: box.top >= 0 && box.bottom <= innerHeight, isAbove: box.bottom <= list.closest('.relative')!.getBoundingClientRect().top,
    lineIsSeen: line !== undefined && line.top >= box.top - 1 && line.bottom <= box.bottom + 1, line: document.getElementById(name ?? '')?.textContent?.slice(0, 7), moved: scrollY,
  }
})

describe.skipIf(fixture.isMissing)('a list that opens in a low window', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (act: (page: Page) => Promise<void>) => fixture.open(async (page) => {
    await page.addStyleTag({ content: STYLE })
    await act(page)
  }, LOW)
  const shown = (page: Page) => page.getByRole('option').first().waitFor()
  const press = async (page: Page, key: string, times: number) => {
    for (let time = 0; time < times; time++) await page.keyboard.press(key)
    await Bun.sleep(250)
  }

  test('a filter opens upwards, and the page does not move', () => open(async (page) => {
    await page.getByRole('button', { name: 'Part' }).click()
    await shown(page)
    // it has as many choices as the list has room for, and says so also to whoever finds nothing in it
    expect(await page.getByText('studio.registry.filter.most').isVisible()).toBe(true)
    expect(await placeOf(page)).toMatchObject({ isInWindow: true, isAbove: true, moved: 0 })
    await press(page, 'ArrowDown', 15)
    expect(await placeOf(page)).toMatchObject({ isInWindow: true, isAbove: true, lineIsSeen: true, line: 'Part 15', moved: 0 })
  }), 60_000)

  test('a field that proposes something, also with fewer proposals while somebody writes', () => open(async (page) => {
    await page.getByRole('combobox', { name: 'Which' }).click()
    await shown(page)
    await press(page, 'ArrowDown', 14)
    expect(await placeOf(page)).toMatchObject({ isInWindow: true, isAbove: true, lineIsSeen: true, line: 'Part 15', moved: 0 })
    await page.keyboard.type('Part 1')
    await page.getByRole('option', { name: 'Part 01' }).waitFor({ state: 'detached' })
    await page.getByRole('option', { name: 'Part 10' }).waitFor()
    await page.keyboard.type('2')
    await page.getByRole('option', { name: 'Part 10' }).waitFor({ state: 'detached' })
    await shown(page)
    expect(await placeOf(page)).toMatchObject({ isInWindow: true, isAbove: true, moved: 0 })
  }), 60_000)

  test('a field for a person: the one at whom the arrow keys are is seen', () => open(async (page) => {
    await page.getByRole('combobox', { name: 'Who' }).fill('part')
    await shown(page)
    const all = await page.getByRole('option').count()
    await press(page, 'ArrowDown', all - 1)
    expect(all).toBeGreaterThan(8)
    expect(await placeOf(page)).toMatchObject({ isInWindow: true, isAbove: true, lineIsSeen: true, moved: 0 })
  }), 60_000)
})
