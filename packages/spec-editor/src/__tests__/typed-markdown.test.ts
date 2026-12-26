/**
 * Markdown as it is typed: a link and a block of code, which a design cannot do without. Typed one character at a time
 * through the editor's input rules, as the browser hands them over (the character is not in the document yet).
 */
import { describe, expect, it } from 'bun:test'
import { type AnyExtension, Editor, Extension, type JSONContent } from '@tiptap/core'
import { EditorState } from '@tiptap/pm/state'
import { serializeSpecDoc } from '../codec.ts'
import { N } from '../nodes.ts'
import { specEditorExtensions } from '../schema.ts'

const paragraph = (words = ''): JSONContent => ({ type: N.paragraph, ...(words ? { content: [{ type: N.text, text: words }] } : {}) })

/** What the document reads as after `keys` were typed at the end of `content`'s first block (`\n` is Enter). */
function typed(keys: string, content: JSONContent[] = [paragraph()], remembers = false, pageExtensions: AnyExtension[] = []): { markdown: string; editor: Editor } {
  const editor = new Editor({ extensions: [...specEditorExtensions('design'), ...pageExtensions], content: { type: N.doc, content } })
  // no page, so no view: the plugins that a view would ask
  const plugins = editor.extensionManager.plugins
  // without a page the editor's own state runs no plugins; with them it remembers what was typed a moment ago, as in a browser
  if (remembers) editor.view.updateState(EditorState.create({ doc: editor.state.doc, plugins }))
  editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
  const view = editor.view as never
  for (const key of keys) {
    const { from, to } = editor.state.selection
    const taken = plugins.some((plugin) =>
      key === '\n'
        ? plugin.props.handleKeyDown?.call(plugin, view, { key: 'Enter' } as never)
        : plugin.props.handleTextInput?.call(plugin, view, from, to, key, () => editor.state.tr),
    )
    if (taken) continue
    if (key === '\n') editor.commands.splitBlock()
    else editor.view.dispatch(editor.state.tr.insertText(key, from, to))
  }
  return { markdown: serializeSpecDoc(editor.state.doc), editor }
}

describe('a typed link', () => {
  it('becomes one at its last parenthesis, and what follows is text again', () => {
    const { markdown, editor } = typed('See [the rules](https://coral.test/a) now')
    expect(markdown).toBe('See [the rules](https://coral.test/a) now\n')
    expect(editor.state.doc.textContent).toBe('See the rules now')
  })

  it('takes parentheses in pairs, relative paths and mail addresses', () => {
    expect(typed('[Pause](https://coral.test/Pause_(contract))').editor.state.doc.textContent).toBe('Pause')
    expect(typed('[Design](design.md#pause)').markdown).toBe('[Design](design.md#pause)\n')
    expect(typed('[Mail](mailto:help@coral.test)').markdown).toBe('[Mail](mailto:help@coral.test)\n')
  })

  it('keeps the formatting of its words', () => {
    const words: JSONContent[] = [{ type: N.text, text: 'a [' }, { type: N.text, text: 'bold', marks: [{ type: N.bold }] }, { type: N.text, text: ' word](x.md' }]
    expect(typed(')', [{ type: N.paragraph, content: words }]).markdown).toBe('a [**bold** word](x.md)\n')
  })

  it('stays text for an unsafe address, a space in the address, no words, and inside code; an image stays an image', () => {
    expect(typed('![shop](shop.png)').markdown).toBe('![shop](shop.png)\n')
    for (const text of ['[x](javascript:alert(1))', '[x](two words)', '[ ](x.md)', '[](x.md)']) expect(typed(text).editor.state.doc.textContent).toBe(text)
    expect(typed(')', [{ type: N.specCodeBlock, content: [{ type: N.text, text: '[a](b' }] }]).editor.state.doc.textContent).toBe('[a](b)')
  })
})

describe('a typed block of code', () => {
  it('starts at three backticks and Enter or a space, with the language', () => {
    expect(typed('```mermaid\ngraph LR').markdown).toBe('```mermaid\ngraph LR\n```\n')
    expect(typed('``` a = 1').markdown).toBe('```\na = 1\n```\n')
    expect(typed('~~~c++\nint x;').markdown).toBe('~~~c++\nint x;\n~~~\n')
  })

  it('stays text in the middle of words and in a list', () => {
    expect(typed('x ```js ').editor.state.doc.firstChild!.type.name).toBe(N.paragraph)
    expect(typed('```js ', [{ type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('')] }] }]).editor.state.doc.firstChild!.type.name).toBe('bulletList')
  })
})

describe('typed bold, italic and struck out words', () => {
  const marksOf = (keys: string): string[] => {
    const found: string[] = []
    typed(keys).editor.state.doc.descendants((node) => void found.push(...node.marks.map((mark) => `${mark.type.name}:${node.textContent}`)))
    return found
  }

  it('need marks that touch the words', () => {
    expect(marksOf('**bold** and __too__, *slanted* and _too_, ~~gone~~')).toEqual(['bold:bold', 'bold:too', 'italic:slanted', 'italic:too', 'strike:gone'])
    expect(marksOf('a **word or two** b')).toEqual(['bold:word or two'])
    expect(typed('*a* b').markdown).toBe('_a_ b\n')
  })

  it('leave sums, ranges and names as they are typed', () => {
    for (const text of ['5 * 3 = 15 and 4 * 2 = 8 done', '2 ** 3 and 4 ** 5 done', '~~ 7 ~~ or 8 ~~ 9', 'a _ b _ c', 'snake_case_name', '5* for 6* people', '** a** b', '**a ** b']) {
      const { editor } = typed(text)
      expect(marksOf(text)).toEqual([])
      expect(editor.state.doc.textContent).toBe(text)
    }
  })
})

describe('Ctrl+Z right after typed Markdown became what it stands for', () => {
  const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform)
  /** The key as the browser hands it over; whether one of the editor's own shortcuts took it. */
  const undoKey = (editor: Editor): boolean => {
    const event = { key: 'z', keyCode: 90, ctrlKey: !mac, metaKey: mac, altKey: false, shiftKey: false }
    return editor.state.plugins.some((plugin) => plugin.props.handleKeyDown?.call(plugin, editor.view as never, event as never) === true)
  }

  /** The undo of the shared document as the page adds it: after the schema's extensions, with the priority Collaboration has. It takes the whole run of typing away. */
  const sharedUndo = (calls: string[]) =>
    Extension.create({
      name: 'collaboration',
      priority: 1000,
      addKeyboardShortcuts() {
        return { 'Mod-z': () => calls.push('undo of the document') > 0 }
      },
    })

  it('takes it back to the characters that were typed, and the words before them stay', () => {
    for (const keys of ['Plain words **bold**', 'see `code`', 'a ==marked==', 'See [the rules](https://coral.test/a)', '## ', '- ', '1. ', '> ']) {
      const calls: string[] = []
      const { editor } = typed(keys, [paragraph()], true, [sharedUndo(calls)])
      expect(editor.state.doc.textContent).not.toBe(keys)
      expect(undoKey(editor)).toBe(true)
      expect(calls).toEqual([])
      expect(editor.state.doc.childCount).toBe(1)
      expect(editor.state.doc.firstChild!.type.name).toBe(N.paragraph)
      expect(editor.state.doc.textContent).toBe(keys)
      // the second press is the document's own undo
      expect(undoKey(editor)).toBe(true)
      expect(calls).toEqual(['undo of the document'])
    }
  })

  it('is left to the undo of the document once something else was typed, and where nothing was converted', () => {
    const more = typed('a **bold** and more', [paragraph()], true).editor
    expect(undoKey(more)).toBe(false)
    expect(more.state.doc.textContent).toBe('a bold and more')
    expect(undoKey(typed('5 * 3 and 4 * 2', [paragraph()], true).editor)).toBe(false)
  })
})

it('a paste from a page keeps its stars, underscores and backticks: its formatting is in its HTML', () => {
  const text = '5 * 3 = 15 and 4 * 2 = 8, __init__, *args, `x` and ~~ 7 ~~'
  const { editor } = typed('')
  // without a page the editor's own state runs no plugins: this one does, as in a browser
  const state = EditorState.create({ doc: editor.state.doc, plugins: editor.extensionManager.plugins })
  const pasted = state.apply(state.tr.insertText(text, 1).setMeta('uiEvent', 'paste').setMeta('paste', true))
  expect(pasted.doc.textContent).toBe(text)
})

