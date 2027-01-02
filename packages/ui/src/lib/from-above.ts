/**
 * A page fills from the top down. Each of its parts asks for its own answer, and one that comes late would push down what stands below it already: the button that
 * somebody is about to press would be somewhere else. So what comes together with a part that waits for its answer, and stands below it, is not seen yet. It has its
 * place, asks for its own answer, can have the focus, and is read aloud. It appears when nothing above it waits any more, after `MOST_MS`, and as soon as the
 * person does something. What was seen once never goes away again.
 *
 * What stands in the place of an answer carries `data-answer-waits`. What is not seen yet gets `data-comes-below`, for which each application has a style:
 * `@media not print { [data-comes-below] { opacity: 0 !important; pointer-events: none } }`.
 *
 * In one line something moves to the side: the button that is there goes on when the next one comes. An empty place with `data-answer-waits="beside"`, before
 * those that would move, holds what stands after it in its line, and nothing of the page below.
 */

/** On a slow line an answer may take longer than that. Then the page jumps, and nobody has to wait for what is there. */
export const MOST_MS = 2_000
const WAITS = '[data-answer-waits]'
const IN_LINE = '[data-answer-waits="beside"]'
const BELOW = 'data-comes-below'
/** It has a place to measure, and nobody sees it. */
const CLOSED = 'details:not([open]) > :not(summary)'
/** It lies over the page. */
const OVER_IT = 'dialog, [role="dialog"]'
/** It says something at once, or it has no place among the parts of the page. */
const NOT_HELD = `[role="alert"], script, style, ${OVER_IT}`
const ACTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/**
 * The text of an editor: it changes with every letter, and the editor puts back what somebody else writes into it, also a mark of ours, again and again. What only
 * stands in the text (`contenteditable="false"`) is a part of the page as any other. A text that nobody may change is one as well.
 */
function isInText(node: Node): boolean {
  const edge = (node as Element).closest?.('[contenteditable]')
  return Boolean(edge && (edge.getAttribute('contenteditable') !== 'false' || edge.classList.contains('ProseMirror')))
}

/** What it owns is seen in it, and stands somewhere else in the page. */
const ownedBy = (part: Element): Element[] =>
  [part, ...part.querySelectorAll('[aria-owns]')].flatMap((owner) => owner.getAttribute('aria-owns')?.split(' ') ?? []).flatMap((id) => document.getElementById(id) ?? [])

/** What is drawn of it: a part with `display: contents` has no place of its own, and stands where its parts are. */
const drawnOf = (part: Element): Element[] =>
  part.getClientRects().length === 0 && getComputedStyle(part).display === 'contents' ? [...part.children].flatMap(drawnOf) : [part]

/** Whether it stands below the other one, and not beside it: in the same column, or in a later row of a grid. */
function isBelow(part: Element, other: Element): boolean {
  const [one, above] = [part.getBoundingClientRect(), other.getBoundingClientRect()]
  // an empty place has no height, and what is beside it begins where it ends
  return one.top >= above.bottom - 1 && (one.top > above.top || (one.left < above.right && one.right > above.left))
}

/** From now on, until what is returned is called: everything in `page`, with each page that somebody opens in it. */
export function fillsFromAbove(page: HTMLElement): () => void {
  /** What came since the last picture was drawn, and was therefore not seen by anybody. */
  const unseen = new Set<Node>([page])
  /** What is not seen yet, each with the clock that shows it in any case, and its time. */
  const held = new Map<Element, { clock: ReturnType<typeof setTimeout>; until: number }>()
  let frame = 0

  const show = (part: Element): void => {
    clearTimeout(held.get(part)?.clock)
    held.delete(part)
    part.removeAttribute(BELOW)
  }
  /** The part itself, or the one around it, that is not seen yet. */
  const heldAround = (part: Element): Element | null => {
    for (let up: Element | null = part; up; up = up === page ? null : up.parentElement) if (held.has(up)) return up
    return null
  }
  const isNew = (part: Element): boolean => {
    for (let up: Node | null = part; up; up = up === page ? null : up.parentNode) if (unseen.has(up)) return true
    // it came some time ago, in something that nobody sees yet
    return heldAround(part) !== null
  }
  const below = (): Set<Element> => {
    const found = new Set<Element>()
    for (const part of page.querySelectorAll(WAITS)) {
      if (part.getClientRects().length === 0 || part.closest(CLOSED)) continue
      // what waits in a dialog moves nothing of the page behind it
      const isInLine = part.matches(IN_LINE)
      let above = part
      for (let at = part; at !== page && !at.matches(OVER_IT); at = at.parentElement!) {
        if (at.getClientRects().length > 0) above = at
        for (let beside = isInText(at.parentElement!) ? null : at.nextElementSibling; beside; beside = beside.nextElementSibling) {
          for (const next of drawnOf(beside)) {
            if (found.has(next) || !(held.has(next) || (isNew(next) && !next.matches(NOT_HELD) && !['absolute', 'fixed'].includes(getComputedStyle(next).position)))) continue
            if (isInLine || isBelow(next, above)) found.add(next)
          }
        }
        if (isInLine) break
      }
    }
    for (const part of [...found].flatMap(ownedBy)) if (page.contains(part) && (held.has(part) || isNew(part))) found.add(part)
    return found
  }
  const drawn = (left: number): void => {
    frame = requestAnimationFrame(() => {
      unseen.clear()
      // what has its answer may ask for the next one right away, or for its code: so a moment later
      if (left > 0) return drawn(left - 1)
      frame = 0
      const still = held.size > 0 ? below() : null
      for (const part of held.keys()) if (!still!.has(part)) show(part)
    })
  }
  const look = (): void => {
    for (const part of below()) {
      if (held.has(part)) continue
      const around = heldAround(part)
      const until = around ? held.get(around)!.until : performance.now() + MOST_MS
      part.setAttribute(BELOW, '')
      held.set(part, { clock: setTimeout(show, until - performance.now(), part), until })
    }
    cancelAnimationFrame(frame)
    drawn(2)
  }
  const showAll = (): void => [...held.keys()].forEach(show)

  const watcher = new MutationObserver((all) => {
    const changes = all.filter(({ target }) => page.contains(target) && !isInText(target))
    if (changes.length === 0) return
    for (const { type, target, attributeName, addedNodes } of changes) {
      // a window that has just opened, or a part that is not hidden any more, was there before, and nobody saw it
      if (type === 'attributes' && (attributeName === 'hidden' ? !(target as Element).hasAttribute('hidden') : (target as Element).matches('dialog[open]'))) unseen.add(target)
      for (const node of addedNodes) unseen.add(node)
    }
    look()
  })
  look()
  watcher.observe(page, { subtree: true, childList: true, attributeFilter: ['data-answer-waits', 'open', 'hidden'] })
  for (const act of ACTS) window.addEventListener(act, showAll, { capture: true, passive: true })
  return () => {
    watcher.disconnect()
    cancelAnimationFrame(frame)
    for (const act of ACTS) window.removeEventListener(act, showAll, true)
    showAll()
  }
}
