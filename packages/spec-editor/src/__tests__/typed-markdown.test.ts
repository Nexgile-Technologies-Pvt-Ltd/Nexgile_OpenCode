/**
 * Markdown as it is typed: a link and a block of code, which a design cannot do without. Typed one character at a time
 * through the editor's input rules, as the browser hands them over (the character is not in the document yet).
 */
import { describe, expect, it } from 'bun:test'
import { Editor, type JSONContent } from '@tiptap/core'
import { serializeSpecDoc } from '../codec.ts'
import { N } from '../nodes.ts'
import { specEditorExtensions } from '../schema.ts'

const paragraph = (words = ''): JSONContent => ({ type: N.paragraph, ...(words ? { content: [{ type: N.text, text: words }] } : {}) })

/** What the document reads as after `keys` were typed at the end of `content`'s first block (`\n` is Enter). */
function typed(keys: string, content: JSONContent[] = [paragraph()]): { markdown: string; editor: Editor } {
  const editor = new Editor({ extensions: specEditorExtensions('design'), content: { type: N.doc, content } })
  editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
  // no page, so no view: the plugins that a view would ask
  const plugins = editor.extensionManager.plugins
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
