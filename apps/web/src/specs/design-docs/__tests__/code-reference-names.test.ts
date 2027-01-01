/** DGN-3: a reference to code reads as its file and its lines, and the document keeps all of it. */
import { describe, expect, test } from 'bun:test'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { codeReferenceNamesKey, codeReferenceNamesPlugin, openReference, referencesOf } from '../CodeReferenceNames'
import { shortNames, withShortReferences } from '../code-reference-text'
import { shownText } from '../../editor/shown-text'

const docOf = (markdown: string) => ProseMirrorNode.fromJSON(specSchema('system_design'), parseSpecMarkdown(markdown, 'system_design').doc)
const stateOf = (markdown: string) => EditorState.create({ doc: docOf(markdown), plugins: [codeReferenceNamesPlugin()] })

interface Drawn { from: number; to: number; type: { attrs: Record<string, string> } }
const drawn = (state: EditorState) => codeReferenceNamesKey.getState(state)!.decorations.find() as unknown as Drawn[]
/** The text as somebody reads it: without what is cut, with the signs that the style sheet draws. */
function read(state: EditorState): string {
  const { doc } = state
  const at = new Map<number, string[]>()
  for (const d of drawn(state)) for (let pos = d.from; pos < d.to; pos++) at.set(pos, [...(at.get(pos) ?? []), ...(d.type.attrs.class ?? '').split(' ').map((c) => `${c}${pos === d.from ? '<' : ''}${pos === d.to - 1 ? '>' : ''}`)])
  let out = ''
  doc.descendants((node, pos) => {
    if (node.isTextblock && out !== '') out += '\n'
    if (!node.isText) return
    for (const [i, sign] of [...node.text!].entries()) {
      const classes = at.get(pos + i) ?? []
      const has = (name: string, edge = '') => classes.some((c) => c.startsWith(name) && c.slice(name.length).includes(edge) && /^[<>]*$/.test(c.slice(name.length)))
      if (has('spec-code-ref-cut')) continue
      if (has('spec-code-ref-to', '<')) out += '-'
      else if (has('spec-code-ref-line', '<')) out += ':'
      out += sign
      if (has('spec-code-ref-folder', '>')) out += '/'
    }
  })
  return out
}
const shown = (markdown: string) => read(stateOf(markdown))

describe('how a reference reads', () => {
  test('its file, with its lines where it names some', () => {
    expect(shown('Refused #[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]], and more.')).toBe('Refused cancel-order.ts:7-14, and more.')
    expect(shown('Kept #[[file:acme/shop//db/001-tables.sql#L6]]')).toBe('Kept 001-tables.sql:6')
    expect(shown('One line as a range #[[file:src/a.ts#L6-L6]]')).toBe('One line as a range a.ts:6')
    expect(shown('Own repository #[[file:src/pay.ts]] and #[[folder:acme/shop//packages/common/]]')).toBe('Own repository pay.ts and common/')
    expect(shown('A folder in brackets #[[file:app/[slug]/page.tsx#L3]], a name with a space #[[file: src/Größe der Liste.ts ]]')).toBe('A folder in brackets page.tsx:3, a name with a space Größe der Liste.ts')
  })

  test('two files of one name say what tells them apart, the same file twice does not', () => {
    expect(shown('#[[file:apps/desk/src/main.ts#L1]] #[[file:apps/shop/src/main.ts#L2]] #[[file:src/a.ts]] #[[file:src/a.ts#L9]]')).toBe('desk/src/main.ts:1 shop/src/main.ts:2 a.ts a.ts:9')
    expect(Object.fromEntries(shortNames(['a.ts', 'src/a.ts', 'lib/src/a.ts']))).toEqual({ 'a.ts': 'a.ts', 'src/a.ts': 'src/a.ts', 'lib/src/a.ts': 'lib/src/a.ts' })
  })

  test('one path in two repositories says the repository, as much of it as it takes', () => {
    expect(shown('#[[file:acme/shop//src/a.ts#L1]] #[[file:acme/api//src/a.ts#L2]] #[[file:src/a.ts]] #[[file:acme/api//src/b.ts]]')).toBe('shop//src/a.ts:1 api//src/a.ts:2 src/a.ts b.ts')
    expect(shown('#[[file:acme/shop//src/a.ts]] #[[file:acme/shop//src/a.ts#L9]] #[[file:src/a.ts]]')).toBe('a.ts a.ts:9 a.ts')
  })

  test('the title has the repository and the whole path', () => {
    const titles = drawn(stateOf('#[[file:acme/shop//src/a.ts#L7-L14]] #[[folder:src]]')).flatMap((d) => d.type.attrs.title ?? [])
    expect(titles).toEqual(['acme/shop: src/a.ts:7-14', 'src'])
  })

  test('in a list, a table, bold and a heading too; code, a link and what is no reference stay as they are', () => {
    expect(shown('- **D1** Refused #[[file:src/a.ts#L7]]\n\n| Name | Where |\n| --- | --- |\n| `X` | **#[[file:src/b.ts]]** |\n')).toMatch(/Refused a\.ts:7[^]*X\nb\.ts/)
    for (const same of ['`#[[file:src/a.ts]]`', '```\n#[[file:src/a.ts]]\n```', '#[[file:src/a.ts', '#[[page:src/a.ts]]', '#[[file:/]]']) expect(shown(same)).not.toMatch(/^a\.ts/)
    expect(shown('`#[[file:src/a.ts]]`')).toBe('#[[file:src/a.ts]]')
  })

  test('a document of 1,500 references is read again in a moment, and one without any costs nothing', () => {
    const state = stateOf(Array.from({ length: 1_500 }, (_, i) => `Line ${i} #[[file:acme/shop//services/orders/src/part-${i % 300}.ts#L${i + 1}-L${i + 9}]].`).join('\n\n'))
    const began = performance.now()
    let typed = state
    for (let n = 0; n < 10; n++) typed = typed.apply(typed.tr.insertText('x', 1))
    expect((performance.now() - began) / 10).toBeLessThan(60)
    expect(drawn(stateOf('No reference.'))).toHaveLength(0)
  })
})

describe('the same words in a list beside the document', () => {
  const t = (key: string) => key
  test('a text without a reference is the same text, and one with some reads as the page does', () => {
    for (const text of ['', 'No reference.', '#[[ left open', '#[[page:src/a.ts]]', 'cut off #[[file:acme/shop//src/a']) expect(withShortReferences(text)).toBe(text)
    const TEXT = 'Refused #[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]], in #[[folder:packages/common/]] and #[[file:src/a.ts#L6-L6]].'
    expect(shownText(TEXT, t)).toBe('Refused cancel-order.ts:7-14, in common/ and a.ts:6.')
    expect(shownText(TEXT, t)).toBe(shown(TEXT))
    expect(shownText('\ufffc #[[file:src/a.ts]]', t)).toBe('specs.editor.pictureInText a.ts')
  })
  test('what a change takes away and what it puts in never read alike when they are not', () => {
    const both = (a: string, b: string) => [shownText(a, t, b), shownText(b, t, a)]
    expect(both('See #[[file:apps/desk/main.ts#L1]]', 'See #[[file:apps/shop/main.ts#L1]]')).toEqual(['See desk/main.ts:1', 'See shop/main.ts:1'])
    expect(both('See #[[file:acme/api//main.ts]]', 'See #[[file:acme/shop//main.ts]]')).toEqual(['See api//main.ts', 'See shop//main.ts'])
    expect(both('See #[[file:src/main.ts#L1]]', 'See #[[file:src/main.ts#L2]]')).toEqual(['See main.ts:1', 'See main.ts:2'])
  })
})

describe('the document', () => {
  const TEXT = 'Refused #[[file:acme/shop//src/a.ts#L7-L14]] today.\n'
  test('holds the whole reference, also after somebody typed around it', () => {
    let state = stateOf(TEXT)
    const [reference] = referencesOf(state.doc)
    state = state.apply(state.tr.insertText('!', reference!.to))
    state = state.apply(state.tr.insertText('(', reference!.from))
    expect(serializeSpecDoc(state.doc.toJSON())).toBe('Refused (#[[file:acme/shop//src/a.ts#L7-L14]]! today.\n')
    expect(read(state)).toBe('Refused (a.ts:7-14! today.')
  })
  test('a reference that is taken apart is text again', () => {
    const state = stateOf(TEXT)
    const [reference] = referencesOf(state.doc)
    expect(read(state.apply(state.tr.delete(reference!.to - 1, reference!.to)))).toBe('Refused #[[file:acme/shop//src/a.ts#L7-L14] today.')
  })
  test('a caret inside opens it, one beside it does not, and neither does a selection over it', () => {
    const state = stateOf(TEXT)
    const references = referencesOf(state.doc)
    const { from, to } = references[0]!
    const at = (anchor: number, head = anchor) => openReference(state.apply(state.tr.setSelection(TextSelection.create(state.doc, anchor, head))), references)
    expect([at(from), at(to), at(from - 2, to + 1), at(from, to)]).toEqual([undefined, undefined, undefined, undefined])
    expect([at(from + 1), at(to - 1), at(from + 3, to - 3)].map((r) => r?.from)).toEqual([from, from, from])
  })
})
