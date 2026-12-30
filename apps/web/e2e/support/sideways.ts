import type { Page } from '@playwright/test'

/**
 * What scrolls sideways: the document, one of the shell's own boxes, or the box in which a project's page or a document scrolls (each `<what> <scrollWidth>><width>`, with the
 * outermost elements that reach past its edge, for the failure's message).
 */
export function sideways(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wide: string[] = []
    const describe = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').split(' ').slice(0, 4).join('.')}`
    // Inside a box that scrolls (a table's region) an element widens only that box, unless it is placed against an
    // ancestor outside it (absolute, fixed)
    const scrolledIn = (el: Element, box: Element) => {
      for (let up = el.parentElement; up && up !== box; up = up.parentElement) {
        if (getComputedStyle(up).overflowX !== 'visible' && getComputedStyle(el).position !== 'absolute' && getComputedStyle(el).position !== 'fixed') return true
      }
      return false
    }
    // When no box reaches past the edge, something draws past its own box (WebKit's <select> draws its longest option):
    // name the innermost element that is wider inside than out, and its children
    const pastEdge = (box: Element) => {
      const edge = box.getBoundingClientRect().left + box.clientWidth + 1
      // (what a closed <details> holds is not drawn, and keeps the width of its last layout)
      const past = [...box.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > edge && el.checkVisibility() && !scrolledIn(el, box))
      if (past.length > 0) return past.slice(0, 3).map(describe).join(' ')
      const wider = [...box.querySelectorAll('*')].filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && !scrolledIn(el, box)).at(-1)
      return wider ? `inside ${describe(wider)} ${wider.scrollWidth}>${wider.clientWidth}: ${[...wider.children].map(describe).join(' ')}` : ''
    }
    const root = document.documentElement
    if (root.scrollWidth > window.innerWidth) wide.push(`html ${root.scrollWidth}>${window.innerWidth}`)
    for (const box of [document.getElementById('root'), document.querySelector('[data-shell-frame] > header'), document.getElementById('main'), document.querySelector('[data-page-scroll]'), document.querySelector('[data-frame-scroll]')]) {
      if (box && box.scrollWidth > box.clientWidth + 1) wide.push(`${box.id || describe(box)} ${box.scrollWidth}>${box.clientWidth}: ${pastEdge(box)}`)
    }
    return wide
  })
}
