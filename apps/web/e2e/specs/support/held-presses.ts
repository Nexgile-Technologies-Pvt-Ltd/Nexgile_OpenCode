/**
 * Somebody has written in a field and presses a button below it. The field says something as it is left, such as what is wrong with it, and the button goes
 * away from under the mouse (#2518, `@nexgile/ui/press-that-moved`): the press counts all the same. Here each field of what is open is left like this, once empty
 * and once with a letter in it, each time for the next one of the buttons below it. The clicks are only counted, so nothing is done.
 */
import type { Page } from '@playwright/test'
import { OVER, whatIsOver } from './opened.ts'

/** So many fields are left, and so long the button of the mouse is held. */
const FIELDS_MAX = 8
const HELD_MS = 90
/** A field that a press has taken away is not waited for. */
const GONE = { timeout: 1_000 }

export interface HeldPresses {
  /** Presses of which nothing came, or more than one click. */
  lost: string[]
  /** So many buttons went away from under the mouse. */
  moved: number
  all: number
}

/** Marks the fields that somebody can write in, and begins to count the clicks. */
const fieldsOf = (page: Page, root: string): Promise<number> =>
  page.evaluate(({ root, max }) => {
    for (const one of document.querySelectorAll('[data-held-field]')) one.removeAttribute('data-held-field')
    const here = window as unknown as { heldClicks?: Element[] }
    if (!here.heldClicks) {
      const clicks: Element[] = (here.heldClicks = [])
      addEventListener('click', (event) => {
        clicks.push(event.target as Element)
        event.preventDefault()
        event.stopImmediatePropagation()
      }, true)
    }
    const fields = [...document.querySelectorAll<HTMLElement>(`${root} :is(textarea, input:not([type="checkbox"], [type="radio"], [type="file"], [type="range"], [type="color"], [type="button"], [type="submit"]))`)]
      .filter((one) => one.checkVisibility({ visibilityProperty: true }) && !one.closest('[inert]') && !one.matches(':disabled, [readonly]'))
      .slice(0, max)
    for (const [nth, field] of fields.entries()) field.dataset.heldField = `${nth}`
    return fields.length
  }, { root, max: FIELDS_MAX })

export async function heldPresses(page: Page): Promise<HeldPresses> {
  const found: HeldPresses = { lost: [], moved: 0, all: 0 }
  const count = await fieldsOf(page, await whatIsOver(page) ? OVER : '#main')
  for (const [letter, nth] of ['', 'x'].flatMap((letter) => Array.from({ length: count }, (_, nth) => [letter, nth] as const))) {
    const field = page.locator(`[data-held-field="${nth}"]`)
    const isReady = await field.evaluate((one: HTMLInputElement) => {
      one.scrollIntoView({ block: 'center' })
      one.focus({ preventScroll: true })
      return document.activeElement === one
    }, null, GONE).catch(() => false)
    if (!isReady) continue
    if (letter) await page.keyboard.type(letter)
    const place = await field.evaluate((one: HTMLInputElement, turn) => {
      const around = one.closest('form, dialog, [role="dialog"], section, main')!
      const { bottom } = one.getBoundingClientRect()
      // a button that opens a menu has done so when it is pressed down
      const below = [...around.querySelectorAll<HTMLElement>('button:not([aria-haspopup]), a[href], input[type="checkbox"]')].filter((button) =>
        button.checkVisibility({ visibilityProperty: true }) && !button.matches(':disabled, [aria-disabled="true"]') && button.getBoundingClientRect().top > bottom)
      const button = below.at(-1 - (turn % Math.max(1, below.length)))
      if (!button) return null
      for (const old of document.querySelectorAll('[data-held-now]')) old.removeAttribute('data-held-now')
      button.dataset.heldNow = ''
      const { left, top, width, height } = button.getBoundingClientRect()
      const [x, y] = [left + Math.min(width / 2, 30), top + height / 2]
      ;(window as unknown as { heldClicks: Element[] }).heldClicks.length = 0
      if (!button.contains(document.elementFromPoint(x, y))) return null
      return { x, y, top, left, name: (button.getAttribute('aria-label') ?? button.innerText).trim().slice(0, 50), of: one.labels?.[0]?.innerText ?? one.getAttribute('aria-label') ?? one.name }
    }, nth, GONE).catch(() => null)
    if (!place) continue
    await page.mouse.click(place.x, place.y, { delay: HELD_MS })
    const after = await page.evaluate(async ({ x, y, left, top }) => {
      await new Promise((done) => setTimeout(done, 30))
      const button = document.querySelector<HTMLElement>('[data-held-now]')
      if (!button || button.matches(':disabled, [aria-disabled="true"]')) return null
      const now = button.getBoundingClientRect()
      const there = document.elementFromPoint(now.left + x - left, now.top + y - top)
      if (there && !button.contains(there)) return null
      const clicks = (window as unknown as { heldClicks: Element[] }).heldClicks
      return {
        by: Math.round(Math.hypot(now.left - left, now.top - top)),
        times: clicks.filter((one) => button.contains(one)).length,
        others: clicks.filter((one) => !button.contains(one) && one.closest('button, a[href], input')).length,
      }
    }, place)
    // the button is locked, gone or covered by now
    if (!after) continue
    found.all++
    if (after.by > 0) found.moved++
    if (after.times !== 1 || after.others > 0) {
      found.lost.push(`"${place.name}" after the ${letter ? 'typed in' : 'empty'} field "${place.of}", ${after.by} px away: ${after.times} clicks${after.others ? `, and ${after.others} on something else` : ''}`)
    }
  }
  return found
}
