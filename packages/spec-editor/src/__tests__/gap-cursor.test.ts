/**
 * The caret can stand beside Markdown kept as written and beside code where they end or start a document (a new
 * tasks.md ends with its instruction, an HTML comment), so that what is typed there is a paragraph and not a part of
 * the comment.
 */
import { describe, expect, it } from 'bun:test'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { toDocumentEdge, toParagraphEdge, toTextEdge } from '../document-edges.ts'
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

  it('stands after a table, but never between its rows or cells, where typing would make one more cell', () => {
    const doc = docOf('| a | b |\n|---|---|\n| 1 | 2 |\n')
    const places: number[] = []
    for (let pos = 0; pos <= doc.content.size; pos++) if (stands(doc, pos)) places.push(pos)
    expect(places).toEqual([0, doc.content.size])
  })

  it('Ctrl+End and Ctrl+Home go beside a table, code or an instruction that ends or starts the document, and to the words elsewhere', () => {
    const go = (markdown: string, edge: 'start' | 'end') => {
      const doc = docOf(markdown)
      let state = EditorState.create({ doc })
      const applied = toDocumentEdge(edge)(state, (tr) => (state = state.apply(tr)))
      return applied ? serializeSpecDoc(state.apply(state.tr.insertText('Words')).doc) : null
    }
    for (const block of ['| a |\n| --- |\n| 1 |', '```\ncode\n```', '<!-- an instruction -->']) {
      expect(go(`Text.\n\n${block}\n`, 'end')).toBe(`Text.\n\n${block}\n\nWords\n`)
      expect(go(`${block}\n\nText.\n`, 'start')).toBe(`Words\n\n${block}\n\nText.\n`)
      expect(go(`${block}\n\nText.\n`, 'end')).toBeNull()
    }
    expect(go('- one\n- two\n', 'end')).toBeNull()
  })

  it('elsewhere the keys go to the first and the last words, below the front matter; with Shift the selection grows to there', () => {
    const markdown = '---\ninclusion: always\n---\n\n# Title\n\nLast words\n'
    const doc = specSchema('steering').nodeFromJSON(parseSpecMarkdown(markdown, 'steering').doc)
    const go = (edge: 'start' | 'end', extend = false) => {
      let state = EditorState.create({ doc })
      // the caret stands before "words"
      state = state.apply(state.tr.setSelection(TextSelection.create(doc, doc.content.size - 'words'.length - 1)))
      expect(toTextEdge(edge, { extend })(state, (tr) => (state = state.apply(tr)))).toBe(true)
      return state
    }
    const typed = (state: EditorState) => serializeSpecDoc(state.apply(state.tr.insertText('X')).doc)
    expect(typed(go('end'))).toBe('---\ninclusion: always\n---\n\n# Title\n\nLast wordsX\n')
    expect(typed(go('start'))).toBe('---\ninclusion: always\n---\n\n# XTitle\n\nLast words\n')
    const selected = (state: EditorState) => state.doc.textBetween(state.selection.from, state.selection.to, '|')
    expect(selected(go('end', true))).toBe('words')
    expect(selected(go('start', true))).toBe('Title|Last ')
    expect(go('start', true).selection.head).toBeLessThan(go('start', true).selection.anchor)
  })

  it('the keys of a paragraph go to its beginning and its end, then to the paragraph beside it; with Shift the selection grows to there', () => {
    const doc = specSchema('steering').nodeFromJSON(parseSpecMarkdown('---\ninclusion: always\n---\n\n# Title\n\n1. WHEN one THEN two\n2. WHEN three THEN four\n\nLast words\n', 'steering').doc)
    const at = (words: string) => {
      let found = -1
      doc.descendants((node, pos) => { if (node.isText && node.text!.includes(words)) found = pos + node.text!.indexOf(words) })
      return found
    }
    const pressed = (from: string, edge: 'start' | 'end', times: number, extend = false) => {
      let state = EditorState.create({ doc })
      state = state.apply(state.tr.setSelection(TextSelection.create(doc, at(from))))
      for (let i = 0; i < times; i++) expect(toParagraphEdge(edge, { extend })(state, (tr) => (state = state.apply(tr)))).toBe(true)
      return state
    }
    const around = ({ selection: { $head } }: EditorState) => `${$head.parent.textContent.slice(0, $head.parentOffset)}|${$head.parent.textContent.slice($head.parentOffset)}`
    expect([1, 2, 3, 4].map((times) => around(pressed('four', 'start', times)))).toEqual(['|WHEN three THEN four', '|WHEN one THEN two', '|Title', '|Title'])
    expect([1, 2, 3, 4].map((times) => around(pressed('one', 'end', times)))).toEqual(['WHEN one THEN two|', 'WHEN three THEN four|', 'Last words|', 'Last words|'])
    const marked = (state: EditorState) => state.doc.textBetween(state.selection.from, state.selection.to, '|')
    expect([1, 2].map((times) => marked(pressed('four', 'start', times, true)))).toEqual(['WHEN three THEN ', 'WHEN one THEN two|WHEN three THEN '])
    expect([1, 2].map((times) => marked(pressed('two', 'end', times, true)))).toEqual(['two', 'two|WHEN three THEN four'])
    const back = pressed('four', 'start', 1, true).selection
    expect(back.head).toBeLessThan(back.anchor)
  })

  it('in code the keys stay the browser\'s: a line of it is a paragraph there', () => {
    const doc = docOf('```\none\ntwo\n```\n')
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 6) })
    expect(toParagraphEdge('start')(state)).toBe(false)
    expect(toParagraphEdge('end')(EditorState.create({ doc, selection: new GapCursor(doc.resolve(doc.content.size)) }))).toBe(false)
  })
})
