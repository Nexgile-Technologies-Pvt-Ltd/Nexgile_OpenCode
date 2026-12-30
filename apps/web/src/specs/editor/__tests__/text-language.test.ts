/** The language of a document on the element of its text: there with the text, told again when the text changed, never a step of Undo. */
import { describe, expect, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { textLanguageKey, textLanguagePlugin } from '../text-language'

const schema = specSchema('design')
const docOf = (markdown: string) => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc)
const GERMAN = '# Architektur\n\nDer Dienst prüft die Größe auf dem Server, und das Ergebnis wird in der Datenbank gespeichert.\n'
const ENGLISH = '# Architecture\n\nThe service checks the size on the server, and the result is kept in the database.\n'

const plugin = textLanguagePlugin()
const stateOf = (markdown: string) => EditorState.create({ schema, doc: docOf(markdown), plugins: [plugin] })
/** What the editor writes on its element. */
const drawn = (state: EditorState) => (plugin.props.attributes as (state: EditorState) => Record<string, string>).call(plugin, state)
const all = (state: EditorState, markdown: string): Transaction => state.tr.replaceWith(0, state.doc.content.size, docOf(markdown).content)

describe('the language of the text', () => {
  test('a document that is there from the start has it at once, one without words has none', () => {
    expect(drawn(stateOf(GERMAN))).toEqual({ lang: 'de' })
    expect(drawn(stateOf(ENGLISH))).toEqual({ lang: 'en' })
    expect(drawn(stateOf(''))).toEqual({})
    expect(drawn(stateOf('OK\n'))).toEqual({})
  })
  test('it comes with the transaction that brings the text, so that the text is drawn once', () => {
    const empty = stateOf('')
    expect(drawn(empty.apply(all(empty, GERMAN).setMeta(ySyncPluginKey, { isChangeOrigin: true })))).toEqual({ lang: 'de' })
  })
  test('while somebody writes it stays, until it is told again', () => {
    const english = stateOf(ENGLISH)
    const changed = english.apply(all(english, GERMAN))
    expect(drawn(changed)).toEqual({ lang: 'en' })
    expect(drawn(changed.apply(changed.tr.setMeta(textLanguageKey, 'de')))).toEqual({ lang: 'de' })
    expect(drawn(changed.apply(changed.tr.setMeta(textLanguageKey, null)))).toEqual({})
  })
})
