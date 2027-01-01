import type { Page } from '@playwright/test'

/**
 * What a phone shows wrong: things that reach past the edge of the window, and things that a thumb does not hit.
 *
 * Past the edge is every visible thing that no box of its own scrolls sideways (a table, a block of code, a row of
 * chips) and that is not shortened with "…". A column that scrolls up and down is no such box: moved sideways, a page is
 * wider than its window. What stands left of a box cannot be reached by scrolling at all. A thing to touch is measured by where a finger hits it, so that an area made
 * larger by its styles counts; a link in the middle of a text has the height of its line (WCAG 2.2, 2.5.8).
 */
export interface OnPhone { wide: string[]; small: string[] }

/** At least as high and as wide as this many pixels, or as the room between its neighbours. */
export const THUMB = 40

export function onPhone(page: Page, thumb = THUMB): Promise<OnPhone> {
  return page.evaluate((min) => {
    const width = window.innerWidth
    const nameOf = (el: Element) => {
      const said = (el.getAttribute('aria-label') || (el instanceof HTMLInputElement ? el.placeholder || el.type : '') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)
      const data = [...el.attributes].filter(a => a.name.startsWith('data-') && !/^data-(state|side|align|slot|radix)/.test(a.name)).slice(0, 2).map(a => `${a.name}${a.value ? `=${a.value.slice(0, 24)}` : ''}`).join(' ')
      return `${el.tagName.toLowerCase()} "${said}"${data ? ` [${data}]` : ''}`
    }
    const isSeen = (el: Element) => {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
      const box = el.getBoundingClientRect()
      return box.width > 1 && box.height > 1 && box.bottom > 0 && box.top < window.innerHeight
    }
    const wide: string[] = []
    const reported: Element[] = []
    for (const el of document.body.querySelectorAll('*')) {
      if (reported.some(up => up.contains(el)) || el.closest('svg') !== null && el.tagName !== 'svg') continue
      const box = el.getBoundingClientRect()
      if (box.right <= width + 1 && box.left >= -1) continue
      // Something to read, to press or to look at, not the empty edge of a box around it
      const isThing = el.matches('a, button, input, select, textarea, img, svg, canvas, video, table, pre, [role=button]') || [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.nodeValue!.trim())
      if (!isThing || !isSeen(el)) continue
      // Under another one: the list that a phone keeps behind an open chat
      const at = document.elementFromPoint((Math.max(box.left, 0) + Math.min(box.right, width)) / 2, Math.min(Math.max((box.top + box.bottom) / 2, 0), window.innerHeight - 1))
      if (at && !el.contains(at) && !at.contains(el)) continue
      let isInOwnBox = false
      for (let up = el.parentElement; up && up !== document.documentElement; up = up.parentElement) {
        const style = getComputedStyle(up)
        const at = up.getBoundingClientRect()
        const isInside = at.right <= width + 1 && at.left >= -1
        // A column with room left for its content has no height to scroll either: what is as high as half the window is one, unless it says that it scrolls sideways
        const isColumn = up.scrollHeight > up.clientHeight + 1 || up.clientHeight > window.innerHeight / 2 && !/overflow-x-(auto|scroll)/.test(up.getAttribute('class') ?? '')
        const isRow = /auto|scroll/.test(style.overflowX) && !isColumn && box.left >= at.left - up.scrollLeft - 1
        if (isInside && (isRow || style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none')) isInOwnBox = true
        // Off the screen as a whole: a list or a sheet that waits beside the window
        if (box.left >= width - 1 || box.right <= 1) isInOwnBox = true
      }
      if (isInOwnBox) continue
      reported.push(el)
      wide.push(`${nameOf(el)} ${Math.round(box.left)} to ${Math.round(box.right)} of ${width}`)
    }
    const small: string[] = []
    const targets = document.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=link], [contenteditable=true]')
    for (const el of targets) {
      if (!isSeen(el) || (el as HTMLButtonElement).disabled || el.closest('[aria-hidden=true], [inert]')) continue
      const box = el.getBoundingClientRect()
      if (box.left >= width - 1 || box.right <= 1) continue
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue
      if (box.width >= min && box.height >= min) continue
      const x = (Math.max(box.left, 0) + Math.min(box.right, width)) / 2, y = (box.top + box.bottom) / 2
      if (y < 0 || y > window.innerHeight) continue
      const label = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null)
      const hits = (dx: number, dy: number) => {
        const at = document.elementFromPoint(x + dx, y + dy)
        return !!at && (el.contains(at) || at.contains(el) && at.matches('label') || !!label?.contains(at))
      }
      if (!hits(0, 0)) continue
      // Half behind the edge of what it is scrolled in: it is measured where it can be scrolled to
      const room = Math.max(0, (min - box.height) / 2)
      let isCut = false
      for (let up = el.parentElement; up && !isCut; up = up.parentElement) {
        if (up.scrollHeight <= up.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(up).overflowY)) continue
        const at = up.getBoundingClientRect()
        isCut = (box.bottom + room > at.bottom && up.scrollTop + up.clientHeight < up.scrollHeight - 1) || (box.top - room < at.top && up.scrollTop > 1)
      }
      if (isCut) continue
      // Half under a bar that stays in the window, and the page can go on in that direction: the same. At the end of the page it is measured
      const isUnderBar = (to: -1 | 1) => {
        const over = document.elementFromPoint(x, y + to * (min / 2))
        let bar: Element | null = over
        while (bar && !/sticky|fixed/.test(getComputedStyle(bar).position)) bar = bar.parentElement
        if (!bar || bar.contains(el)) return false
        let up = el.parentElement
        while (up && up !== document.scrollingElement && !(up.scrollHeight > up.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(up).overflowY))) up = up.parentElement
        return !!up && (to < 0 ? up.scrollTop > 1 : up.scrollTop + up.clientHeight < up.scrollHeight - 1)
      }
      if (isUnderBar(-1) || isUnderBar(1)) continue
      // How far a finger may be from the middle and still hit it
      const reach = (sx: number, sy: number) => { let n = 0; while (n < min && hits(sx * (n + 1), sy * (n + 1))) n++; return n }
      const w = Math.max(box.width, reach(-1, 0) + reach(1, 0) + 1), h = Math.max(box.height, reach(0, -1) + reach(0, 1) + 1)
      if (w >= min && h >= min) continue
      small.push(`${nameOf(el)} ${Math.round(w)}×${Math.round(h)}`)
    }
    return { wide, small: [...new Set(small)] }
  }, thumb)
}
