/**
 * EDT-4's tables on the page: each table's box as the keyboard reaches it (`markScrollRegion`), and what the table menu
 * offers for a state (`tableMenuState`, without an editor area: the browser test places it). The editing itself is
 * tested in `@nexgile/spec-editor` (tables.test.ts) and in the browser (specs-tables.e2e.ts).
 */
import { describe, expect, test } from 'bun:test'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { parseSpecMarkdown, setColumnAlign, specSchema, TABLE_COMMANDS, type TableCommandId } from '@nexgile/spec-editor'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { markScrollRegion } from '../extensions'
import { TABLE_ACTION_LABELS, TABLE_MENU_GROUPS, tableMenuState, tablePosAt } from '../tables/TableMenu'

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>
const schema = specSchema('design')

/** An element's attributes, as the browser keeps them. */
function fakeElement() {
  const attributes = new Map<string, string>()
  const writes: string[] = []
  const element = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      writes.push(name)
      attributes.set(name, value)
    },
    removeAttribute: (name: string) => {
      attributes.delete(name)
    },
  }
  return { element: element as unknown as HTMLElement, attributes, writes }
}

describe("a table's box", () => {
  test('while editing it says it is editable (the caret reaches every cell and the box scrolls to it), with no tab stop of its own', () => {
    const { element, attributes } = fakeElement()
    markScrollRegion(element, true, 'Table')
    expect(Object.fromEntries(attributes)).toEqual({ contenteditable: 'true' })
  })

  test('read-only it is a region named by the label, in the tab order, so the arrow keys scroll it', () => {
    const { element, attributes } = fakeElement()
    markScrollRegion(element, false, 'Table')
    expect(Object.fromEntries(attributes)).toEqual({ tabindex: '0', role: 'region', 'aria-label': 'Table' })
  })

  test('changes back and forth when the editor does, and writes nothing that is already there', () => {
    const { element, attributes, writes } = fakeElement()
    markScrollRegion(element, false, 'Table')
    markScrollRegion(element, true, 'Table')
    expect(Object.fromEntries(attributes)).toEqual({ contenteditable: 'true' })
    markScrollRegion(element, false, 'Table')
    expect(Object.fromEntries(attributes)).toEqual({ tabindex: '0', role: 'region', 'aria-label': 'Table' })
    writes.length = 0
    markScrollRegion(element, false, 'Table')
    expect(writes).toEqual([])
  })

  test('its name is in the English messages', () => {
    expect(messages['specs.editor.table.region']).toBe('Table')
  })
})

describe('the table menu', () => {
  test('every command is in exactly one group, and every item and the menu have a name', () => {
    const ids = TABLE_MENU_GROUPS.flat()
    expect([...ids].sort()).toEqual((Object.keys(TABLE_COMMANDS) as TableCommandId[]).sort())
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(messages[TABLE_ACTION_LABELS[id]], id).toBeTruthy()
    for (const key of ['specs.editor.table.menu', 'specs.editor.table.menuButton', 'specs.editor.table.insert']) expect(messages[key], key).toBeTruthy()
  })

  /** A design document with the caret before the first `find` in its text. */
  function editorAt(markdown: string, find: string): { state: EditorState; view: EditorView; isDestroyed: boolean } {
    const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc)
    let at = -1
    doc.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text!.includes(find)) at = pos + node.text!.indexOf(find)
    })
    if (at < 0) throw new Error(`no ${find}`)
    const state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, at) })
    return { state, view: { nodeDOM: () => null } as unknown as EditorView, isDestroyed: false }
  }

  const MD = '# T\n\nIntro.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n'

  test('is not shown outside a table, nor for an editor that was destroyed', () => {
    expect(tableMenuState(editorAt(MD, 'Intro'), null)).toBeNull()
    expect(tablePosAt(editorAt(MD, 'Intro'))).toBeNull()
    expect(tableMenuState({ ...editorAt(MD, '1'), isDestroyed: true }, null)).toBeNull()
  })

  test('in a cell it offers what applies there, and shows the column’s alignment', () => {
    const editor = editorAt(MD, '2')
    expect(tablePosAt(editor)).toBe(editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize)
    const state = tableMenuState(editor, null)!
    expect(state.align).toBeNull()
    expect(Object.values(state.enabled).every(Boolean)).toBe(true)
    let aligned = editor.state
    setColumnAlign('right')(aligned, tr => {
      aligned = aligned.apply(tr)
    })
    expect(tableMenuState({ ...editor, state: aligned }, null)!.align).toBe('right')
  })

  test('a table of one row and one column cannot lose its last row or column', () => {
    const editor = editorAt('| only |\n| --- |\n', 'only')
    const { enabled } = tableMenuState(editor, null)!
    expect(enabled.deleteRow).toBe(false)
    expect(enabled.deleteColumn).toBe(false)
    expect(enabled.deleteTable).toBe(true)
    expect(enabled.addRowAfter && enabled.addColumnAfter).toBe(true)
  })
})
