/** What the review bar outlines of the suggestion it shows (`review-current.ts`): its parts, not the text between them. */
import { describe, expect, test } from 'bun:test'
import { N, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { currentDecorations } from '../review-current'

const schema = specSchema('feature')
const ID = 'ids'

/** `markdown` with `text` suggested before each paragraph's words, as one suggestion. */
function suggested(markdown: string, text: string): ProseMirrorNode {
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc) })
  const tr = state.tr
  const starts: number[] = []
  state.doc.descendants((node, pos) => void (node.type.name === N.paragraph && starts.push(pos + 1)))
  for (const at of starts.reverse()) tr.insertText(text, at).addMark(at, at + text.length, schema.marks[N.suggestionInsert]!.create({ suggestionId: ID }))
  return tr.doc
}
const outlined = (doc: ProseMirrorNode, id: string | null): string[] => currentDecorations(doc, id).find().map((d) => doc.textBetween(d.from, d.to, '|'))

describe('the suggestion the review bar shows', () => {
  test('one suggestion in several places outlines each of them and nothing between them', () => {
    const doc = suggested('- A guest books a room.\n- A room has a price.\n\n## Behaviour and rules\n\nThe first guest gets it.\n', 'REQ-HTL-001: ')
    expect(outlined(doc, ID)).toEqual(['REQ-HTL-001: ', 'REQ-HTL-001: ', 'REQ-HTL-001: '])
  })

  test('a word replaced by another is outlined as one run; no suggestion, or one that is gone, outlines nothing', () => {
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown('A guest books a room.\n', 'feature').doc) })
    const at = 1 + 'A '.length
    const tr = state.tr.addMark(at, at + 5, schema.marks[N.suggestionDelete]!.create({ suggestionId: ID }))
    tr.insert(at + 5, schema.text('person', [schema.marks[N.suggestionInsert]!.create({ suggestionId: ID })]))
    expect(outlined(tr.doc, ID).join('')).toBe('guestperson')
    expect(outlined(tr.doc, null)).toEqual([])
    expect(outlined(tr.doc, 'gone')).toEqual([])
  })
})
