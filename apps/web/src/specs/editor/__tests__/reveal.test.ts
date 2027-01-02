/**
 * Going to a place from a button beside the text (the outline, a rule's passage, a finding): the place is selected, the
 * text gets the focus, and what scrolls around the text is moved, also for the first press on a page whose text never had
 * the focus. The page's layout is a fake: a header of 57 px and a `main` that scrolls below it.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { keepInSight, revealRange, showPlace } from '../reveal'

const HEADER = 57
const WINDOW = 860

/** An editor in a page whose `main` scrolls; every position stands `pos * 10` px below the text's start. */
function page(paragraphs: number) {
  const markdown = Array.from({ length: paragraphs }, (_, i) => `## Part ${i}\n\nWords.\n`).join('\n')
  let state = EditorState.create({ schema: specSchema('design'), doc: specSchema('design').nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc) })
  const calls: string[] = []
  const win = { innerHeight: WINDOW, getComputedStyle: () => ({ overflowY: 'auto', overflowX: 'visible' }), scrollBy: (_x: number, y: number) => calls.push(`window ${y}`) }
  const listeners = new Set<() => void>()
  const document = { defaultView: win, scrollingElement: null, body: null, addEventListener: (_: string, heard: () => void) => listeners.add(heard), removeEventListener: (_: string, heard: () => void) => listeners.delete(heard) }
  const main = { nodeType: 1, scrollTop: 0, scrollHeight: 100_000, clientHeight: WINDOW - HEADER, scrollWidth: 10, clientWidth: 10, scrollLeft: 0, parentElement: null, ownerDocument: document, getBoundingClientRect: () => ({ top: HEADER, bottom: WINDOW, left: 0, right: 10 }) }
  const top = (pos: number) => HEADER + pos * 10 - main.scrollTop
  const editor = {
    get state() {
      return state
    },
    view: {
      editable: true,
      dom: { ownerDocument: document },
      focus: () => calls.push('focus'),
      dispatch(tr: Transaction) {
        calls.push('dispatch')
        state = state.apply(tr)
      },
      domAtPos: () => ({ node: main, offset: 0 }),
      coordsAtPos: (pos: number) => ({ top: top(pos), bottom: top(pos) + 20, left: 0, right: 5 }),
    },
  }
  return { editor: editor as unknown as Parameters<typeof revealRange>[0], main, calls, top, act: () => [...listeners].forEach((heard) => heard()), selected: () => state.doc.textBetween(state.selection.from, state.selection.to) }
}

/** The start and end of the words of heading `n`. */
function heading(editor: Parameters<typeof revealRange>[0], n: number): { from: number; to: number } {
  let found = { from: 0, to: 0 }
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && node.textContent === `Part ${n}`) found = { from: pos + 1, to: pos + 1 + node.content.size }
  })
  return found
}

describe('going to a place in the text', () => {
  test('the first press scrolls to a place far below, a third down, and selects it', () => {
    const p = page(200)
    const at = heading(p.editor, 150)
    revealRange(p.editor, at)
    expect(p.selected()).toBe('Part 150')
    expect(p.calls).toEqual(['focus', 'dispatch'])
    expect(Math.round(p.top(at.from))).toBe(Math.round(HEADER + (WINDOW - HEADER) / 3))
  })

  test('a place in sight stays where it is; a heading that is chosen comes to the top, with what is below it', () => {
    const p = page(200)
    const at = heading(p.editor, 2)
    const before = p.top(at.from)
    revealRange(p.editor, at)
    expect(p.top(at.from)).toBe(before)
    revealRange(p.editor, { from: at.from, to: at.from }, { toTop: true })
    expect(p.top(at.from)).toBeGreaterThan(HEADER)
    expect(p.top(at.from)).toBeLessThan(HEADER + 80)
  })

  test('the place of what is open beside the text comes into sight, and the caret and the focus stay where they are (LNK-3)', async () => {
    const p = page(200)
    const at = heading(p.editor, 150)
    // not written in yet: the text can be edited later, and does not take the focus then either
    const view = p.editor.view as { editable: boolean }
    view.editable = false
    keepInSight(p.editor as Parameters<typeof keepInSight>[0], 2_000, { placeOf: () => at.from })
    await Bun.sleep(150)
    expect(Math.round(p.top(at.from))).toBe(Math.round(HEADER + (WINDOW - HEADER) / 3))
    view.editable = true
    p.main.scrollTop = 0
    await Bun.sleep(150)
    expect(Math.round(p.top(at.from))).toBe(Math.round(HEADER + (WINDOW - HEADER) / 3))
    expect(p.calls).toEqual([])
    // from the first thing the person does it stays where they put it
    p.act()
    p.main.scrollTop = 0
    await Bun.sleep(150)
    expect(p.main.scrollTop).toBe(0)
  })

  test('a slide to the place goes on; where it ends on its way, the place comes into sight all the same', async () => {
    const p = page(200)
    const at = heading(p.editor, 150)
    keepInSight(p.editor as Parameters<typeof keepInSight>[0], 2_000, { placeOf: () => at.from, isSliding: true })
    for (let n = 1; n <= 12; n++) {
      p.main.scrollTop = n * 30
      await Bun.sleep(25)
    }
    expect(p.main.scrollTop).toBe(360)
    await Bun.sleep(300)
    expect(Math.round(p.top(at.from))).toBe(Math.round(HEADER + (WINDOW - HEADER) / 3))
    p.act()
  })
})

describe('showing what stands at a place', () => {
  /** A text whose fifth position begins a block of `height` px, with words from the sixth on. */
  function drawn(height: number) {
    const shown: string[] = []
    const element = (name: string, high: number, parentElement: unknown = null) => ({ nodeType: 1, parentElement, getBoundingClientRect: () => ({ height: high }), scrollIntoView: (how: ScrollIntoViewOptions) => shown.push(`${name} ${how.block} ${how.behavior}`) })
    const text = element('whole text', 8_000)
    const block = element('block', height, text)
    const words = { nodeType: 3, parentElement: block }
    const view = {
      dom: { ownerDocument: { defaultView: { innerHeight: WINDOW } } },
      nodeDOM: (pos: number) => (pos === 5 ? block : pos === 6 ? words : null),
      domAtPos: (pos: number) => {
        if (pos > 100) throw new RangeError('not drawn')
        return { node: pos >= 6 ? words : text, offset: pos }
      },
    }
    return { view: view as unknown as Parameters<typeof showPlace>[0], shown }
  }

  test('a place between two blocks is the block that begins there, not the middle of the whole text', () => {
    const { view, shown } = drawn(380)
    showPlace(view, 5, 'smooth')
    expect(shown).toEqual(['block center smooth'])
  })

  test('a place in the words is the line around them', () => {
    const { view, shown } = drawn(24)
    showPlace(view, 6)
    showPlace(view, 9)
    expect(shown).toEqual(['block center auto', 'block center auto'])
  })

  test('what is higher than half of the window begins at its top', () => {
    const { view, shown } = drawn(431)
    showPlace(view, 5)
    expect(shown).toEqual(['block start auto'])
  })

  test('a place that is not drawn yet moves nothing', () => {
    const { view, shown } = drawn(24)
    showPlace(view, 101)
    expect(shown).toEqual([])
  })
})
