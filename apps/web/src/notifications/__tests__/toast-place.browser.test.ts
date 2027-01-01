/**
 * Where a notice stands (`ShellToaster.tsx`): at the lower right, and at the top in the middle where the box of an agent's chat is there, so that nobody
 * who writes to the agent presses a notice in place of **Send**. Over anything else that stands at the foot, such as that of the map with **Download**,
 * it stands right above it. Which place is free is tested in `free-place.browser.test.ts`.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/toast-place-entry.tsx'))
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 3_000 })

/** Waits until every notice stands in the upper or in the lower part of the window: they slide in. */
const stand = (page: Page, where: 'above' | 'below') => page.waitForFunction((isAbove) => {
  const all = [...document.querySelectorAll('[data-sonner-toast]')].map((one) => one.getBoundingClientRect())
  return all.length > 0 && all.every(({ top, bottom }) => (isAbove ? top >= 100 && bottom < innerHeight / 2 : bottom <= innerHeight && top > innerHeight / 2))
}, where === 'above', { timeout: 3_000 })

describe.skipIf(fixture.isMissing)('where a notice stands', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  for (const width of [1280, 390]) {
    test(`at ${width} pixels: three notices leave the box of the chat free, and Send sends`, () => fixture.open(async (page) => {
      await page.setViewportSize({ width, height: 800 })
      await press(page, 'Agent')
      for (let n = 0; n < 3; n++) await press(page, 'Notice')
      await page.locator('[data-sonner-toast]').nth(2).waitFor()
      await stand(page, 'above')
      await press(page, 'Send')
      expect(await page.locator('output').textContent()).toBe('1')
    }), 60_000)
  }

  test('it leaves the column over the chat free, where the cards say what comes next', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await press(page, 'Agent')
    await press(page, 'Notice')
    await stand(page, 'above')
    const [form, notice] = await Promise.all([page.locator('form').boundingBox(), page.locator('[data-sonner-toast]').boundingBox()])
    expect(notice!.x + notice!.width).toBeLessThanOrEqual(form!.x)
    // in the middle of the page
    expect(Math.abs(notice!.x + notice!.width / 2 - 640)).toBeLessThan(5)
  }), 60_000)

  for (const width of [1280, 390]) {
    test(`at ${width} pixels: right above anything else that stands at the foot, also when that comes later`, () => fixture.open(async (page) => {
      await page.setViewportSize({ width, height: 800 })
      await page.locator('form').evaluate((box) => { box.removeAttribute('data-chat-form'); box.setAttribute('data-connections-evidence', '') })
      const standsOnIt = () => page.waitForFunction(() => {
        const foot = document.querySelector('form')!.getBoundingClientRect()
        const all = [...document.querySelectorAll('[data-sonner-toast]')].map((one) => one.getBoundingClientRect())
        return all.length > 0 && Math.abs(Math.max(...all.map((one) => one.bottom)) - (foot.top - 8)) < 1
      }, undefined, { timeout: 3_000 })
      await press(page, 'Notice')
      await stand(page, 'below')
      await press(page, 'Agent')
      await standsOnIt()
      await press(page, 'Notice')
      await page.locator('[data-sonner-toast]').nth(1).waitFor()
      await standsOnIt()
      await press(page, 'Send')
      expect(await page.locator('output').textContent()).toBe('1')
      await press(page, 'Agent')
      await stand(page, 'below')
    }), 60_000)
  }

  test('it is looked up as the person presses, types and goes into a field', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.locator('form').evaluate((box) => { box.removeAttribute('data-chat-form'); box.setAttribute('data-connections-evidence', '') })
    const show = (isShown: boolean) => page.locator('form').evaluate((box, hidden) => { (box as HTMLElement).hidden = hidden }, !isShown)
    const agent = page.getByRole('button', { name: 'Agent' })
    // each alone, and before the notice goes by itself after 4 seconds, which is looked at too
    for (const [what, act] of [
      ['a press on what has the focus', async () => agent.click()],
      ['a key', async () => { await show(true); await page.keyboard.press('Shift') }],
      ['a field', async () => { await show(true); await page.locator('textarea').evaluate((field) => field.focus()) }],
    ] as const) {
      await agent.focus()
      await page.getByRole('button', { name: 'Notice' }).evaluate((one: HTMLButtonElement) => one.click())
      await stand(page, 'below')
      await act()
      const isOnIt = await page.waitForFunction(() => document.querySelector('[data-sonner-toast]')!.getBoundingClientRect().bottom <= document.querySelector('form')!.getBoundingClientRect().top, undefined, { timeout: 1_000 }).then(() => true, () => false)
      expect(isOnIt, what).toBe(true)
      if (what.startsWith('a press')) await agent.click()
      await show(false)
      await page.locator('[data-sonner-toast] [data-close-button]').click()
      await page.locator('[data-sonner-toast]').waitFor({ state: 'detached' })
    }
  }), 60_000)

  test('the press that was meant for what stands there does not go to a notice that has just come; a moment later its button answers', () => fixture.open(async (page) => {
    const base = await Bun.file(join(import.meta.dir, '../../../../../packages/ui/src/styles/base.css')).text()
    await page.addStyleTag({ content: base.slice(base.indexOf('@keyframes notice-comes')) })
    // as the pages do for whoever wants less motion (index.css)
    await page.addStyleTag({ content: '@media (prefers-reduced-motion: reduce) { * { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition: none !important } }' })
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.emulateMedia({ reducedMotion })
      await page.getByRole('button', { name: 'Notice' }).waitFor()
      const under = await page.evaluate(async () => {
        const seen: { after: number; isNotice: boolean }[] = []
        let came = 0
        ;[...document.querySelectorAll('button')].find((one) => one.textContent === 'Notice')!.click()
        for (;;) {
          await new Promise(requestAnimationFrame)
          const box = document.querySelector('[data-sonner-toast]')?.getBoundingClientRect()
          if (!box) continue
          came ||= performance.now()
          const after = performance.now() - came
          if (box.bottom <= innerHeight) seen.push({ after, isNotice: !!document.elementFromPoint(box.left + 40, box.top + 20)?.closest('[data-sonner-toast]') })
          if (after > 1200) return seen
        }
      })
      expect(under.filter(({ after }) => after < 500).length, reducedMotion).toBeGreaterThan(5)
      expect(under.filter(({ after, isNotice }) => after < 500 && isNotice), reducedMotion).toEqual([])
      expect(under.at(-1)!.isNotice, reducedMotion).toBe(true)
      await page.locator('[data-sonner-toast] [data-close-button]').click()
      await page.locator('[data-sonner-toast]').waitFor({ state: 'detached' })
    }
  }), 60_000)

  for (const isOn of [true, false]) {
    test(`the next one comes as the person presses View${isOn ? ', with the mouse on it' : ''}: the press reaches neither the page nor the new one`, () => fixture.open(async (page) => {
      const base = await Bun.file(join(import.meta.dir, '../../../../../packages/ui/src/styles/base.css')).text()
      await page.addStyleTag({ content: base.slice(base.indexOf('@keyframes notice-comes')) })
      await page.setViewportSize({ width: 1280, height: 800 })
      await press(page, 'Answer')
      await stand(page, 'below')
      // it stands still, and its button answers
      await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-sonner-toast] [data-button]')!).pointerEvents === 'auto')
      const view = await page.locator('[data-sonner-toast] [data-button]').boundingBox()
      const at = { x: view!.x + view!.width / 2, y: view!.y + view!.height / 2 }
      if (isOn) {
        await page.mouse.move(at.x, at.y)
        await page.locator('[data-sonner-toast][data-expanded="true"]').waitFor()
      }
      // what a press meets at the place of that View, in each picture from the moment that the next notice is there
      const met = await page.evaluate(async ({ x, y }) => {
        const seen: { after: number; what: string }[] = []
        let came = 0
        ;[...document.querySelectorAll('button')].find((one) => one.textContent === 'Answer')!.click()
        for (;;) {
          await new Promise(requestAnimationFrame)
          if (document.querySelectorAll('[data-sonner-toast]').length < 2) continue
          came ||= performance.now()
          const after = performance.now() - came
          const one = document.elementFromPoint(x, y)
          seen.push({ after, what: !one?.closest('[data-sonner-toaster]') ? 'page' : one.closest('[data-index="0"]') && one.closest('button') ? 'new' : 'notice' })
          if (after > 1200) return seen
        }
      }, at)
      const first = met.filter(({ after }) => after < 600)
      expect(first.length).toBeGreaterThan(10)
      expect(new Set(first.map(({ what }) => what))).toEqual(new Set(['notice']))
      // a moment later the one in front answers
      expect(met.at(-1)!.what).toBe('new')
      await page.mouse.click(at.x, at.y)
      await page.waitForFunction(() => document.querySelector('[data-seen]')!.textContent === '1', undefined, { timeout: 3_000 })
    }), 60_000)
  }

  test('coming and going it never crosses the buttons and tabs above it', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addStyleTag({ path: join(import.meta.dir, '../toast-place.css') })
    await press(page, 'Agent')
    // the highest place that a notice had in any picture
    await page.evaluate(() => {
      const seen = Object.assign(window, { highest: Infinity, pictures: 0 })
      const look = () => {
        for (const one of document.querySelectorAll('[data-sonner-toast]')) {
          seen.highest = Math.min(seen.highest, one.getBoundingClientRect().top)
          seen.pictures++
        }
        requestAnimationFrame(look)
      }
      look()
    })
    for (let n = 0; n < 3; n++) await press(page, 'Notice')
    await page.locator('[data-sonner-toast]').nth(2).waitFor()
    await stand(page, 'above')
    for (let left = 2; left >= 0; left--) {
      await page.locator('[data-sonner-toast] [data-close-button]').first().click()
      await page.waitForFunction((n) => document.querySelectorAll('[data-sonner-toast]').length === n, left)
    }
    const { highest, pictures } = await page.evaluate(() => {
      const seen = window as unknown as { highest: number; pictures: number }
      return { highest: seen.highest, pictures: seen.pictures }
    })
    expect(pictures).toBeGreaterThan(10)
    expect(highest).toBeGreaterThanOrEqual(110)
  }), 60_000)

  test('without the box it stands at the lower right; opened while it stands there, the box is free once the person is in it', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await press(page, 'Notice')
    await stand(page, 'below')
    await press(page, 'Agent')
    await page.getByRole('textbox').focus()
    await stand(page, 'above')
    await press(page, 'Send')
    expect(await page.locator('output').textContent()).toBe('1')
    // closed again, the next one is where it was
    await press(page, 'Agent')
    await press(page, 'Notice')
    await stand(page, 'below')
  }), 60_000)
})
