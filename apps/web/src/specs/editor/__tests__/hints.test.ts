/**
 * What is written in place of a starting document's hint (`hints.ts`) is plain text: a document in italics counts as one
 * nobody wrote in, and its requirements as no rules. The plugin's handlers run on a state without a page; the browser test
 * types, pastes and composes for real.
 */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { newFeatureMarkdown } from '@nexgile/spec-model/features'
import { Slice } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Plugin, type Transaction } from '@tiptap/pm/state'
import { atEndOfHint, SpecHints, typeOverHint } from '../hints'

const schema = specSchema('feature')
const stateOf = (markdown: string): EditorState => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc) })

/** The first and last place of the paragraph that starts with `text`. */
function placeOf(state: EditorState, text: string): { from: number; to: number } {
  let at: { from: number; to: number } | null = null
  state.doc.descendants((node, pos) => {
    if (!at && node.isTextblock && node.textContent.startsWith(text)) at = { from: pos + 1, to: pos + 1 + node.content.size }
    return at === null
  })
  if (!at) throw new Error(`no paragraph starts with ${text}`)
  return at
}
const select = (state: EditorState, from: number, to = from): EditorState => state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))

describe('what is written in place of a hint', () => {
  const HINT = 'What the feature does today'

  test('typed over the whole hint it is plain, and a rule of the feature', () => {
    let state = stateOf(newFeatureMarkdown('Booking'))
    const { from, to } = placeOf(state, HINT)
    state = select(state, from, to)
    state = state.apply(typeOverHint(state, from, to, 'A')!)
    state = state.apply(state.tr.insertText(' guest books a room.'))
    const markdown = serializeSpecDoc(state.doc)
    expect(markdown).toContain('\nA guest books a room.\n')
    expect(parseFeatureRules(markdown).map(rule => rule.text)).toEqual(['A guest books a room.'])
  })

  test('typed before its first character it is plain', () => {
    const state = stateOf(newFeatureMarkdown('Booking'))
    const { from } = placeOf(state, HINT)
    expect(serializeSpecDoc(state.apply(typeOverHint(state, from, from, 'Rooms. ')!).doc)).toContain('\nRooms. _What the feature does today')
  })

  test('at the end of a hint Enter starts a paragraph of its own; elsewhere it is the editor\'s', () => {
    const state = stateOf(newFeatureMarkdown('Booking'))
    const { from, to } = placeOf(state, HINT)
    expect(atEndOfHint(select(state, to))).toBe(true)
    expect(atEndOfHint(select(state, from + 3))).toBe(false)
    expect(atEndOfHint(select(state, from, to))).toBe(false)
  })

  test('text with a word that is not in italics is no hint, nor a part of a hint, nor text the person asked italics for', () => {
    const state = stateOf('## Overview\n\n_Guests_ book rooms.\n\n_Removed by "Booking": nobody used it._\n')
    const mixed = placeOf(state, 'Guests')
    expect(typeOverHint(state, mixed.from, mixed.to, 'x')).toBeNull()
    expect(atEndOfHint(select(state, mixed.to))).toBe(false)
    const note = placeOf(state, 'Removed by')
    expect(typeOverHint(state, note.from + 2, note.to, 'x')).toBeNull()
    expect(typeOverHint(state, note.from, note.to - 1, 'x')).toBeNull()
    expect(typeOverHint(state, note.to, note.to, 'x')).toBeNull()
    const asked = state.apply(state.tr.setSelection(TextSelection.create(state.doc, note.from)).setStoredMarks([schema.marks.italic!.create()]))
    expect(typeOverHint(asked, note.from, note.from, 'x')).toBeNull()
  })

  /** The plugin's handlers with a view that has a state and no page. */
  const handlers = () => (SpecHints.config.addProseMirrorPlugins!.call({ editor: { isEditable: true } } as never) as Plugin[])[0]!.props as unknown as {
    transformPastedText(text: string, plain: boolean, view: unknown): string
    transformPasted(slice: Slice, view: unknown, plain: boolean): Slice
    handleDOMEvents: { compositionstart(view: unknown): boolean }
  }

  test('a paste that was read as text is plain over a hint, once; one with formats keeps them', () => {
    const state = stateOf('## Overview\n\n_Who uses it._\n\nThis is _his own_ text.\n')
    const hint = placeOf(state, 'Who uses it.')
    const view = { state: select(state, hint.from, hint.to) }
    // As ProseMirror reads text without HTML: in the format of the place it goes to. It says `plain` only with Shift.
    const inItalics = new Slice(state.schema.nodes.paragraph!.create(null, schema.text('All year.', [schema.marks.italic!.create()])).content, 0, 0)
    const marksOf = (slice: Slice) => slice.content.firstChild!.marks.map(mark => mark.type.name)
    const { transformPasted, transformPastedText } = handlers()
    expect(transformPastedText('All year.', false, view)).toBe('All year.')
    expect(marksOf(transformPasted(inItalics, view, false))).toEqual([])
    // The next one came with HTML.
    expect(marksOf(transformPasted(inItalics, view, false))).toEqual(['italic'])
    // Not over a hint: the text keeps the format of its place.
    const own = placeOf(state, 'This is')
    transformPastedText('All year.', false, view)
    expect(marksOf(transformPasted(inItalics, { state: select(state, own.from, own.to) }, false))).toEqual(['italic'])
  })

  test('before an input method composes over a hint, the hint is gone and no format is left for the text', () => {
    let state = stateOf('## Overview\n\n_Who uses it._\n\n_Guests_ book.\n')
    const view = { get state() { return state }, dispatch: (tr: Transaction) => void (state = state.apply(tr)) }
    const { from, to } = placeOf(state, 'Who uses it.')
    state = select(state, from, to)
    expect(handlers().handleDOMEvents.compositionstart(view)).toBe(false)
    expect(state.storedMarks).toEqual([])
    expect(serializeSpecDoc(state.apply(state.tr.insertText('東京')).doc)).toContain('\n東京\n')
    // Text that is not all in italics is left to the editor.
    const own = placeOf(state, 'Guests')
    state = select(state, own.from, own.to)
    handlers().handleDOMEvents.compositionstart(view)
    expect([state.storedMarks, state.doc.textContent.includes('Guests book.')]).toEqual([null, true])
  })
})
