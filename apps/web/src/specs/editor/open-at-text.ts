/**
 * Opening a document at its text (#1324): the title, the steps, the repositories and the pages a spec is published to can
 * fill the first screen, above all on a phone, so whoever opened a document saw no line of it; on a phone that is so for a
 * design and a feature too. When the text would be below the window, the page opens with what stands above it (the steps
 * of the spec, or the controls of the editor) at the top. What is further up keeps loading for a while and moves the text,
 * so the place is held until the person does something. A link to a place in the text goes there instead.
 */
import { useEffect, type RefObject } from 'react'

/** How long a page that is being opened may still move its text. */
export const OPENING_MS = 5_000
/** What a person does with the page: from then on it stays where they put it. */
export const ACTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

const LOOK_MS = 100
/** The room above the steps. */
const GAP = 8
/** What stands before the first line while the text is still loading: the controls of the editor. */
const BEFORE_TEXT = 240
/** The same below the steps of a spec: what the open one waits for and what can be done with the spec come before the controls. */
const BELOW_STEPS = { wide: 380, narrow: 540 }
const NARROW = 700
/** How much of the first line has to be in the window: all of it, or this much of a picture or a long paragraph. */
const LINE = { least: 24, most: 96 }

/** What scrolls around `element`; null when the window does. */
export function scrollerOf(element: Element): HTMLElement | null {
  const win = element.ownerDocument.defaultView
  for (let up = element.parentElement; win && up && up !== up.ownerDocument.body; up = up.parentElement) {
    if (up.scrollHeight > up.clientHeight && /auto|scroll/.test(win.getComputedStyle(up).overflowY)) return up
  }
  return null
}

/** How far to scroll so that the text is seen: 0 when its first line is in the window, else what brings the place above it to the top. */
export function scrollToText(at: { top: number; bottom: number; tabs: number; line: { top: number; height: number } | null }, before = BEFORE_TEXT): number {
  const line = at.line?.top ?? at.tabs + before
  const tall = Math.min(LINE.most, Math.max(LINE.least, at.line?.height ?? 0))
  return line >= at.top && line + tall <= at.bottom ? 0 : Math.round(at.tabs - at.top - GAP)
}

/** Opens the page with `place` (what stands above the text) at the top, and holds it there while the page loads. Returns what ends it. */
export function openAtText(page: Document, place: () => Element | null, firstLine: () => Element | null): () => void {
  const win = page.defaultView
  const look = () => {
    const top = place()
    if (!win || !top) return
    const scroller = scrollerOf(top)
    const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: win.innerHeight }
    const before = top.matches('.spec-steps') ? (win.innerWidth < NARROW ? BELOW_STEPS.narrow : BELOW_STEPS.wide) : BEFORE_TEXT
    const by = scrollToText({ top: Math.max(0, box.top), bottom: Math.min(win.innerHeight, box.bottom), tabs: top.getBoundingClientRect().top, line: firstLine()?.getBoundingClientRect() ?? null }, before)
    if (by !== 0) (scroller ?? win).scrollBy({ top: by, behavior: 'instant' })
  }
  const stop = () => {
    clearInterval(timer)
    clearTimeout(end)
    for (const act of ACTS) page.removeEventListener(act, stop, true)
  }
  const timer = setInterval(look, LOOK_MS)
  const end = setTimeout(stop, OPENING_MS)
  for (const act of ACTS) page.addEventListener(act, stop, true)
  look()
  return stop
}

/**
 * `openAtText` for each `shown` document of a page (`around`): the steps in the page's header come to the top, or the
 * controls of the editor where there are none. Not for an address that names a place of its own.
 */
export function useOpenAtText(around: RefObject<HTMLElement | null>, shown: string | null): void {
  useEffect(() => {
    if (!shown || window.location.hash || window.location.search) return
    const find = (what: string) => (around.current?.closest('[data-project-page]') ?? around.current)?.querySelector(what) ?? null
    return openAtText(document, () => find('.spec-steps, [data-spec-documents], [data-spec-editor]'), () => find('.ProseMirror > *'))
  }, [shown, around])
}

/** On a phone the links below the steps are one line that moves sideways: the one that is open is in sight there. `count`: how many there are. */
export function useCurrentTabInSight(tabs: RefObject<HTMLElement | null>, shown: string | null, count: number): void {
  useEffect(() => {
    const current = shown ? tabs.current?.querySelector('[aria-current]') : null
    const line = tabs.current
    if (!current || !line) return
    const [tab, box] = [current.getBoundingClientRect(), line.getBoundingClientRect()]
    if (tab.left < box.left || tab.right > box.right) line.scrollLeft += tab.left - box.left
  }, [shown, tabs, count])
}
