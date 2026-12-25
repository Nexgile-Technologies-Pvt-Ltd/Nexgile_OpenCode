/**
 * Growing text boxes in a browser without `field-sizing: content` (WEB-12 step 3).
 *
 * The composer, the shared `Textarea` and the task board's boxes grow with what is typed through the CSS property
 * `field-sizing: content` (Chromium 123, Firefox 152, Safari 26.2). In an older browser that property does nothing, so
 * the box would stay one line high. There this hook sets the box's height to its content after each input, whenever
 * `value` changes and when the box gets another width, never above its computed `max-height` (above it the box scrolls,
 * as with the property).
 *
 * Where the property works, which includes every desktop build (Chromium), the hook does nothing: no listener and no
 * inline style.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

type Supports = (property: string, value: string) => boolean

/** Whether the browser sizes a text box to its content itself. False without a `CSS` object (no DOM). */
export function fieldSizingSupported(supports: Supports | undefined = cssSupports()): boolean {
  try {
    return supports ? supports('field-sizing', 'content') === true : false
  } catch {
    return false
  }
}

function cssSupports(): Supports | undefined {
  const css = (globalThis as { CSS?: { supports?: Supports } }).CSS
  return css && typeof css.supports === 'function' ? css.supports.bind(css) : undefined
}

/** The parts of a text box the fallback reads and sets (a test passes a stand-in). */
export interface SizedBox {
  style: { height: string }
  scrollHeight: number
  addEventListener(type: 'input', listener: () => void): void
  removeEventListener(type: 'input', listener: () => void): void
}

type BoxStyle = Pick<CSSStyleDeclaration, 'maxHeight' | 'boxSizing' | 'borderTopWidth' | 'borderBottomWidth'>

const px = (value: string) => {
  const number = Number.parseFloat(value)
  return Number.isFinite(number) ? number : 0
}

/** Sets the box's height to its content, at most its `max-height`. */
export function fitBoxToContent(box: SizedBox, computed: (box: SizedBox) => BoxStyle): void {
  // `auto` first, so a box that got shorter shrinks: scrollHeight never reports less than the current height
  box.style.height = 'auto'
  const style = computed(box)
  // scrollHeight is the content and the padding; a border-box height also holds the borders
  const borders = style.boxSizing === 'border-box' ? px(style.borderTopWidth) + px(style.borderBottomWidth) : 0
  const content = box.scrollHeight + borders
  const max = Number.parseFloat(style.maxHeight)
  box.style.height = `${Number.isFinite(max) ? Math.min(content, max) : content}px`
}

const computedStyleOf = (box: SizedBox) => getComputedStyle(box as unknown as Element)

/** Calls `changed` each time the box has another width. Returns the cleanup. */
export type WatchWidth = (box: SizedBox, changed: () => void) => () => void

const watchWidthOf: WatchWidth = (box, changed) => {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const element = box as unknown as HTMLElement
  let width = element.offsetWidth
  let frame = 0
  const observer = new ResizeObserver(() => {
    if (element.offsetWidth === width) return
    width = element.offsetWidth
    // in the next frame: a box that changes its own size in here makes the browser report a "ResizeObserver loop"
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(changed)
  })
  observer.observe(element)
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}

/**
 * Keeps `box` sized to its content when the browser cannot: at once, when somebody types, and when the box gets
 * another width, as its lines (the placeholder's too) break elsewhere then. A page that opens is often narrow for its
 * first moment. Returns the cleanup; where `field-sizing` works it changes nothing and returns a no-op.
 */
export function installFieldSizingFallback(
  box: SizedBox,
  supported: boolean = fieldSizingSupported(),
  computed: (box: SizedBox) => BoxStyle = computedStyleOf,
  watchWidth: WatchWidth = watchWidthOf,
): () => void {
  if (supported) return () => {}
  const fit = () => fitBoxToContent(box, computed)
  fit()
  box.addEventListener('input', fit)
  const stopWatching = watchWidth(box, fit)
  return () => {
    box.removeEventListener('input', fit)
    stopWatching()
  }
}

let supportedOnce: boolean | undefined

// A layout effect, so the box has its height before the frame is painted; a plain effect where there is no DOM
const useIsomorphicLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect

/**
 * Grows the text box in `ref` with its content in a browser without `field-sizing: content`. `value` is the box's
 * value when the caller controls it: a change made without typing (cleared after sending) refits the box. The box
 * may appear after the first render (a composer that opens): it is picked up at the render that shows it.
 */
export function useFieldSizingFallback(ref: RefObject<HTMLTextAreaElement | null>, value?: string): void {
  const installed = useRef<{ box: HTMLTextAreaElement; value: string | undefined; cleanup: () => void } | null>(null)
  // After every render, cheap: where the property works it returns at once
  useIsomorphicLayoutEffect(() => {
    supportedOnce ??= fieldSizingSupported()
    if (supportedOnce) return
    const box = ref.current
    const current = installed.current
    if (current && current.box === box) {
      if (current.value !== value) {
        current.value = value
        fitBoxToContent(box, computedStyleOf)
      }
      return
    }
    current?.cleanup()
    installed.current = box ? { box, value, cleanup: installFieldSizingFallback(box, false) } : null
  })
  useEffect(() => () => {
    installed.current?.cleanup()
    installed.current = null
  }, [])
}
