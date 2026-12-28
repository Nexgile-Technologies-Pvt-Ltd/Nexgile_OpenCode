/**
 * What a thumb misses on a page of a phone (390 and 320 pixels wide).
 *
 * A thumb needs 44 by 44 pixels (Apple's guideline, WCAG 2.5.5). What counts is what answers it, not what is drawn: the middle of the control and the points
 * 20 pixels above, below, left and right of it must all press this control, or the label that belongs to it. A row whose link covers all of it is as
 * large as the row, and a small mark may have a larger area around it. A link or a button in a line of text is as high as its line and does not count, nor
 * do the marks in a written text, but for the tick of a task and the number of a place. Nor does a bar of the roadmap: its size says how long the item
 * takes, and every item is in the list too.
 * It is pressed where it stands in the middle of what scrolls, or else at the upper end of it: the box of the agent lies over the lower half.
 */
import type { Page } from '@playwright/test'

export const missedByThumb = (page: Page, within = '#main'): Promise<string[]> =>
  page.locator(within).first().evaluate((root) => {
    const REACH = 20
    const isInLine = (one: HTMLElement) =>
      (getComputedStyle(one).display === 'inline' && one.textContent?.trim() !== one.parentElement?.textContent?.trim()) || one.parentElement?.tagName === 'P' || (one.closest('.spec-editor-content') !== null && !one.matches('[role="checkbox"], .spec-place-number'))
    const missed: string[] = []
    // the messages in the corner go by themselves, and lie over the page meanwhile
    const messages = [...document.querySelectorAll<HTMLElement>('[data-sonner-toaster]')]
    for (const one of messages) one.style.visibility = 'hidden'
    const seen = new Set<Element>()
    const before = new Map<Element, [number, number]>()
    for (let up: Element | null = root; up; up = up.parentElement) before.set(up, [up.scrollLeft, up.scrollTop])
    for (const one of root.querySelectorAll<HTMLElement>('button, select, input:not([type="file"], [type="hidden"]), textarea, a[href], summary, [role="button"], [role^="menuitem"], [role="option"]')) {
      if (!one.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || isInLine(one) || one.closest('[inert], [data-roadmap-bar]') !== null) continue
      const label = one instanceof HTMLInputElement ? one.labels?.[0] : undefined
      const drawn = label?.contains(one) ? label : one
      if (seen.has(drawn)) continue
      seen.add(drawn)
      const at = drawn.getBoundingClientRect()
      if (at.width <= 1 || at.height <= 1) continue
      const missedAt = (block: 'center' | 'start') => {
        one.scrollIntoView({ block, inline: 'center', behavior: 'instant' })
        const now = drawn.getBoundingClientRect()
        const [x, y] = [now.left + now.width / 2, now.top + now.height / 2]
        const press = (dx: number, dy: number) => {
          const hit = document.elementFromPoint(Math.min(Math.max(x + dx, 1), innerWidth - 1), Math.min(Math.max(y + dy, 1), innerHeight - 1))
          return hit !== null && (drawn.contains(hit) || label?.contains(hit) === true)
        }
        return ([['middle', 0, 0], ['above', 0, -REACH], ['below', 0, REACH], ['left', -REACH, 0], ['right', REACH, 0]] as const).filter(([, dx, dy]) => !press(dx, dy)).map(([side]) => side)
      }
      const sides = missedAt('center')
      if (sides.length === 0 || missedAt('start').length === 0) continue
      const name = (one.getAttribute('aria-label') ?? label?.textContent ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
      missed.push(`${one.tagName.toLowerCase()} "${name}" ${Math.round(at.width)} x ${Math.round(at.height)}, not ${sides.join(', ')} (.${(drawn.getAttribute('class') ?? '').split(' ').slice(0, 4).join('.')})`)
    }
    for (const one of messages) one.style.visibility = ''
    for (const [up, [left, top]] of before) up.scrollTo({ left, top, behavior: 'instant' })
    return missed
  })
