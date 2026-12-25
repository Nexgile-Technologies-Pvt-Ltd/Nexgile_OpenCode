/**
 * WEB-12 step 3: growing text boxes without `field-sizing: content`. Both paths with `CSS.supports` stubbed: where the
 * property works (every desktop build) nothing is listened to and no style is set; where it does not, the box takes its
 * content's height on start, on each input, at another width and up to its computed `max-height`. The project chat's box in a real
 * browser with the property stubbed off: apps/web/e2e/browsers.e2e.ts (M4).
 */
import { describe, expect, test } from 'bun:test'
import { fieldSizingSupported, fitBoxToContent, installFieldSizingFallback, type SizedBox } from '../useFieldSizingFallback'

/** A text box whose content is `lines` lines of 24px plus 28px of padding (the composer's), in a border-box. */
function box(lines: number, style: Partial<{ maxHeight: string; boxSizing: string; borderTopWidth: string; borderBottomWidth: string }> = {}) {
  const listeners = new Set<() => void>()
  const heights: string[] = []
  let height = ''
  const element = {
    lines,
    style: {
      get height() { return height },
      set height(value: string) { height = value; heights.push(value) },
    },
    // A real box never reports less than its own height while it is taller than its content
    get scrollHeight() {
      const content = element.lines * 24 + 28
      const own = Number.parseFloat(height)
      return Number.isFinite(own) ? Math.max(own, content) : content
    },
    addEventListener: (_type: 'input', listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: 'input', listener: () => void) => void listeners.delete(listener),
  }
  const computed = () => ({ maxHeight: '192px', boxSizing: 'border-box', borderTopWidth: '0px', borderBottomWidth: '0px', ...style })
  const type = (lineCount: number) => {
    element.lines = lineCount
    for (const listener of listeners) listener()
  }
  return { element: element as SizedBox & { lines: number }, computed, heights, listeners, type }
}

describe('fieldSizingSupported', () => {
  test('asks CSS.supports for field-sizing: content', () => {
    const asked: string[] = []
    expect(fieldSizingSupported((property, value) => { asked.push(`${property}: ${value}`); return true })).toBe(true)
    expect(asked).toEqual(['field-sizing: content'])
    expect(fieldSizingSupported(() => false)).toBe(false)
  })

  test('is false without CSS.supports or when it throws', () => {
    expect(fieldSizingSupported(undefined)).toBe(false)
    expect(fieldSizingSupported(() => { throw new Error('old engine') })).toBe(false)
  })
})

describe('installFieldSizingFallback where field-sizing works (desktop)', () => {
  test('adds no style and no listener, and its cleanup does nothing', () => {
    const { element, computed, heights, listeners, type } = box(3)
    const cleanup = installFieldSizingFallback(element, true, computed)
    type(6)
    cleanup()
    expect(heights).toEqual([])
    expect(element.style.height).toBe('')
    expect(listeners.size).toBe(0)
  })
})

describe('installFieldSizingFallback without field-sizing', () => {
  test('fits the box at once, grows on each input, stops at max-height and shrinks again', () => {
    const { element, computed, listeners, type } = box(1)
    const cleanup = installFieldSizingFallback(element, false, computed)
    expect(element.style.height).toBe('52px')
    type(5)
    // Five lines show: 5 × 24 + 28
    expect(element.style.height).toBe('148px')
    type(9)
    // 9 × 24 + 28 = 244, kept at the 12rem maximum
    expect(element.style.height).toBe('192px')
    type(2)
    expect(element.style.height).toBe('76px')
    expect(listeners.size).toBe(1)
    cleanup()
    expect(listeners.size).toBe(0)
    type(8)
    expect(element.style.height).toBe('76px')
  })

  test('fits the box again when it gets another width, until it is gone', () => {
    // a page that opens is narrow for a moment: the placeholder breaks into three lines there
    const { element, computed } = box(3)
    const watching = new Set<() => void>()
    const cleanup = installFieldSizingFallback(element, false, computed, (_box, changed) => {
      watching.add(changed)
      return () => void watching.delete(changed)
    })
    expect(element.style.height).toBe('100px')
    element.lines = 1
    for (const changed of watching) changed()
    expect(element.style.height).toBe('52px')
    cleanup()
    expect(watching.size).toBe(0)
  })

  test('sets auto before measuring, so a box that got shorter shrinks', () => {
    const { element, computed, heights } = box(4)
    element.style.height = '300px'
    heights.length = 0
    fitBoxToContent(element, computed)
    expect(heights).toEqual(['auto', '124px'])
  })

  test('a border-box height holds the borders; a content-box one does not', () => {
    const bordered = box(2, { borderTopWidth: '1px', borderBottomWidth: '1px' })
    fitBoxToContent(bordered.element, bordered.computed)
    expect(bordered.element.style.height).toBe('78px')
    const content = box(2, { boxSizing: 'content-box', borderTopWidth: '1px', borderBottomWidth: '1px' })
    fitBoxToContent(content.element, content.computed)
    expect(content.element.style.height).toBe('76px')
  })

  test('without a max-height (none) the box grows with all its content', () => {
    const { element, computed, type } = box(1, { maxHeight: 'none' })
    installFieldSizingFallback(element, false, computed)
    type(20)
    expect(element.style.height).toBe('508px')
  })
})
