/**
 * Going to a place from a button beside the text (the outline, a rule's passage, a finding): the place is selected, the
 * text gets the focus, and what scrolls around the text is moved, also for the first press on a page whose text never had
 * the focus. The page's layout is a fake: a header of 57 px and a `main` that scrolls below it.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { keepInSight, revealRange } from '../reveal'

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
})
