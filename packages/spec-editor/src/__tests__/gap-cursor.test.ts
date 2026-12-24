/**
 * The caret can stand beside Markdown kept as written and beside code where they end or start a document (a new
 * tasks.md ends with its instruction, an HTML comment), so that what is typed there is a paragraph and not a part of
 * the comment.
 */
import { describe, expect, it } from 'bun:test'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { EditorState } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { N } from '../nodes.ts'
import { specSchema } from '../schema.ts'

const schema = specSchema('tasks')

function docOf(markdown: string) {
  return schema.nodeFromJSON(parseSpecMarkdown(markdown, 'tasks').doc)
}

/** `GapCursor.valid` is what its keys and its click ask; the package's types leave it out. */
const stands = (doc: ReturnType<typeof docOf>, pos: number) => (GapCursor as unknown as { valid(at: unknown): boolean }).valid(doc.resolve(pos))

describe('the caret beside a block that keeps it', () => {
  it('stands after an instruction or code that ends the document, and typing there is a paragraph', () => {
    for (const last of ['<!-- Numbered tasks, e.g. "- [ ] 1. Set up" -->', '```ts\nconst a = 1\n```']) {
      const markdown = `# Implementation Plan\n\n${last}\n`
      const doc = docOf(markdown)
      expect(stands(doc, doc.content.size)).toBe(true)
      const state = EditorState.create({ doc, selection: new GapCursor(doc.resolve(doc.content.size)) })
      const typed = state.apply(state.tr.insertText('Words'))
      expect(typed.doc.lastChild!.type.name).toBe(N.paragraph)
      expect(serializeSpecDoc(typed.doc)).toBe(`${markdown}\nWords\n`)
    }
  })

  it('stands before one that starts the document and between two, but not beside a paragraph', () => {
    const doc = docOf('<!-- one -->\n\n```\ntwo\n```\n\nWords.\n')
    const second = doc.child(0).nodeSize
    expect(stands(doc, 0)).toBe(true)
    expect(stands(doc, second)).toBe(true)
    expect(stands(doc, second + doc.child(1).nodeSize)).toBe(false)
    expect(stands(doc, doc.content.size)).toBe(false)
  })
})
