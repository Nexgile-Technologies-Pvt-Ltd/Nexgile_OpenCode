/** Browser fixture of ../phone-keys.browser.test.ts: a document in the editor of its page. `window.page` opens it, puts the caret and reads it. */
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { Awareness } from 'y-protocols/awareness'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { yjsAdapter } from '@nexgile/spec-editor/collab/adapter'
import { installSuggestWriter } from '../../../suggestions/suggest-plugin'
import { specPageExtensions } from '../../extensions'

export interface PhoneKeysPage {
  /** Opens the document, with the caret behind `behind`. */
  open(work: { kind: SpecDocumentKind; markdown: string; behind: string; isSuggesting: boolean }): void
  markdown(): string
  /** The text with what is suggested, its blocks parted by '|'. */
  text(): string
  paste(text: string): void
}

const page: PhoneKeysPage = {
  open({ kind, markdown, behind, isSuggesting }) {
    const doc = yjsAdapter.fromMarkdown(markdown, kind)
    const editor = new Editor({
      element: document.getElementById('root')!,
      extensions: specPageExtensions({ kind, t: (key: string) => key, doc, provider: { awareness: new Awareness(doc) }, user: { name: 'Eddie', color: '#4b5563' }, documentId: 'document' } as unknown as Parameters<typeof specPageExtensions>[0]),
    })
    page.markdown = () => yjsAdapter.toMarkdown(doc, kind)
    page.text = () => editor.state.doc.textBetween(0, editor.state.doc.content.size, '|')
    page.paste = (text) => void editor.view.pasteText(text)
    if (isSuggesting) installSuggestWriter(editor, { mine: new Set(), onNew: () => undefined, onRefused: () => undefined, newId: () => 's1' })
    let at = -1
    editor.state.doc.descendants((node, pos) => {
      const found = node.isText ? node.text!.indexOf(behind) : -1
      if (at < 0 && found >= 0) at = pos + found + behind.length
    })
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)))
    editor.view.focus()
  },
  markdown: () => '',
  text: () => '',
  paste: () => undefined,
}
Object.assign(window, { page })
