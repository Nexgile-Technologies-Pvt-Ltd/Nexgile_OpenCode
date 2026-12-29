/**
 * What still moves on a page although the person asked the system for less motion (`prefers-reduced-motion: reduce`):
 *
 * - Something that slides, turns, grows or shrinks for longer than a moment, on its own or after a press. A colour or a fade may change.
 * - Something that goes round for ever, a fade too: a sign that work is going on says so in words.
 * - A place that is scrolled to in a slide.
 * - Something that a script moves step by step.
 * - A change that is not seen to move, but comes late: a transition of a hundredth of a millisecond ends with the next picture, and for what
 *   is inherited with one more at each level. What measures the page meanwhile measures it wrong.
 *
 * It watches from the first moment on, so what moves while a page is loading, or only while something opens, is noticed as well.
 */
import type { Page } from '@playwright/test'

/** Asks for less motion and watches this page from now on. The answer tells what has moved since it was asked the last time. */
export async function watchMotion(page: Page): Promise<() => Promise<string[]>> {
  const moved = new Set<string>()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.exposeBinding('tellMotion', (_, what: string) => { moved.add(what) })
  await page.addInitScript(watch)
  await page.evaluate(watch)
  return async () => {
    await page.evaluate(() => (window as InPage).lookAtMotion?.())
    const all = [...moved]
    moved.clear()
    return all
  }
}

type InPage = typeof window & { tellMotion(what: string): Promise<void>; lookAtMotion?(): void }

/** Runs in the page. */
function watch(): void {
  const page = window as InPage
  if (page.lookAtMotion) return
  /** Shorter than this nobody sees a movement. */
  const MOMENT = 20
  const LENGTHS = ['left', 'right', 'top', 'bottom', 'width', 'height', 'max-width', 'max-height', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right', 'grid-template-rows', 'grid-template-columns', 'flex-basis', 'flex-grow', 'background-position-x', 'background-position-y', 'stroke-dashoffset', 'translate', 'rotate', 'scale']
  const name = (one: Element, pseudo?: string | null) => `${one.tagName.toLowerCase()}${pseudo ?? ''} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (.${(one.getAttribute('class') ?? '').split(' ').slice(0, 5).join('.')}) in ${[...(function* () { for (let at: Element | null = one; at; at = at.parentElement) for (const key of Object.keys((at as HTMLElement).dataset ?? {})) yield key })()].slice(0, 3).join(' < ')}`
  const tell = (what: string) => void page.tellMotion(what)
  const numbers = (value: string) => (value.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
  /** Where a thing stands and how large it is, by its own styles. */
  const place = (one: Element, pseudo?: string | null): Map<string, number[]> => {
    const style = getComputedStyle(one, pseudo)
    const all = new Map(LENGTHS.map((key) => [key, numbers(style.getPropertyValue(key))]))
    const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
    all.set('transform', [matrix.m41, matrix.m42, ...[matrix.a, matrix.b, matrix.c, matrix.d].map((part) => part * 100)])
    return all
  }
  /** More than a pixel, a degree or a hundredth. */
  const apart = (one: Map<string, number[]>, other: Map<string, number[]>) => [...one].filter(([key, now]) => {
    const then = other.get(key)!
    return Math.max(now.length, then.length) > 0 && Array.from({ length: Math.max(now.length, then.length) }, (_, i) => Math.abs((now[i] ?? (key === 'scale' ? 1 : 0)) - (then[i] ?? (key === 'scale' ? 1 : 0)))).some((by) => by > (key === 'scale' ? 0.01 : 1))
  }).map(([key]) => key)
  const known = new WeakSet<Animation>()
  const check = (one: Animation) => {
    if (known.has(one) || !(one.effect instanceof KeyframeEffect) || !(one.timeline instanceof DocumentTimeline) || !one.effect.target) return
    known.add(one)
    const { target, pseudoElement } = one.effect
    const time = one.effect.getComputedTiming()
    const [length, delay, rounds] = [Number(time.duration), Number(time.delay), Number(time.iterations)]
    const what = one instanceof CSSAnimation ? one.animationName : one instanceof CSSTransition ? one.transitionProperty : 'a script'
    if (rounds === Infinity && length > 0) return tell(`goes round for ever, ${what}: ${name(target, pseudoElement)}`)
    if (length * rounds <= MOMENT) return
    const now = one.currentTime
    const places = [0, 0.5, 0.999].map((part) => { one.currentTime = delay + length * part; return place(target, pseudoElement) })
    one.currentTime = now
    const by = [...new Set([...apart(places[0]!, places[1]!), ...apart(places[0]!, places[2]!)])]
    if (by.length > 0) tell(`moves for ${Math.round(length * rounds)} ms, ${what} (${by.join(', ')}): ${name(target, pseudoElement)}`)
  }
  page.lookAtMotion = () => {
    const late = [...document.querySelectorAll('*')].filter((one) => getComputedStyle(one).transitionDuration.split(',').some((time) => Number.parseFloat(time) > 0 && Number.parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000) < 1))
    if (late.length > 0) tell(`each change comes a picture late: ${late.length} elements, first ${name(late[0]!)}`)
    for (const one of document.getAnimations()) check(one)
    for (const one of document.querySelectorAll('*')) if (getComputedStyle(one).scrollBehavior === 'smooth') tell(`scrolls in a slide: ${name(one)}`)
  }
  // a thousand elements may begin at the same time, each with its own event: one look in a picture sees all of them
  let hasLooked = false
  const look = () => {
    if (hasLooked) return
    hasLooked = true
    requestAnimationFrame(() => { hasLooked = false })
    for (const one of document.getAnimations()) check(one)
  }
  for (const kind of ['transitionrun', 'animationstart']) document.addEventListener(kind, look, true)
  const { animate } = Element.prototype
  Element.prototype.animate = function (...given) {
    const one = animate.apply(this, given)
    check(one)
    return one
  }
  for (const kind of [Element.prototype, window] as unknown as Record<string, (...given: unknown[]) => void>[]) {
    for (const how of ['scrollIntoView', 'scrollTo', 'scrollBy', 'scroll']) {
      const before = kind[how]
      if (!before) continue
      kind[how] = function (this: unknown, ...given: unknown[]) {
        if ((given[0] as ScrollToOptions | undefined)?.behavior === 'smooth') tell(`scrolls in a slide (${how}): ${this instanceof Element ? name(this) : 'the window'}`)
        return before.apply(this, given)
      }
    }
  }
  // a script that writes another place into the element at every picture
  const steps = new WeakMap<Element, { count: number; at: number; last: string }>()
  new MutationObserver((all) => {
    for (const { target } of all) {
      if (!(target instanceof HTMLElement || target instanceof SVGElement)) continue
      const { transform, translate, scale, rotate, left, top, width, height } = target.style
      const now = [transform, translate, scale, rotate, left, top, width, height].join('|')
      const before = steps.get(target)
      if (before?.last === now) continue
      const count = before && performance.now() - before.at < 100 ? before.count + 1 : 0
      steps.set(target, { count, at: performance.now(), last: now })
      if (count === 5) tell(`a script moves it step by step: ${name(target)}`)
    }
  }).observe(document, { attributes: true, attributeFilter: ['style'], subtree: true })
}
