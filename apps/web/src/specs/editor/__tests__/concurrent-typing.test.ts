/**
 * SPC-03 (COL-009, COL-010): two people editing the same paragraph while each other's changes are still on the way.
 * y-tiptap's sync plugin puts the person's caret back after each change that arrives; up to @tiptap/y-tiptap 3.3.1 it
 * took any change of the caret's paragraph text for a moved block and put the caret back at its old offset, so a word
 * typed at the same place as someone else's came out backwards ("ahpla"), and a selection that the other person's
 * deletion shortened deleted the wrong text. Two sync plugins on two Yjs documents, without a DOM, with the updates
 * delivered in batches as the socket does: in a paragraph read from Markdown, one typed in the editor, a table cell, a
 * list item and a task.
 */
import { expect, test } from 'bun:test'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { initProseMirrorDoc, prosemirrorJSONToYXmlFragment, ySyncPlugin } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { parseSpecMarkdown, SPEC_COLLAB_FIELD, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'

const KIND: SpecDocumentKind = 'requirements'
const schema = specSchema(KIND)

/** A ProseMirror view stand-in bound to `doc` by y-tiptap's sync plugin, as the browser's Collaboration binds one. */
function boundView(doc: Y.Doc) {
  const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
  const { doc: pmDoc, mapping } = initProseMirrorDoc(fragment, schema)
  const plugin = ySyncPlugin(fragment, { mapping })
  const view = {
    state: EditorState.create({ schema, doc: pmDoc, plugins: [plugin] }),
    hasFocus: () => true,
    dispatch(tr: Transaction) {
      const prev = view.state
      view.state = view.state.apply(tr)
      for (const pv of pluginViews) pv.update?.(view as never, prev)
    },
  }
  const pluginViews = view.state.plugins.filter((p) => p.spec.view).map((p) => p.spec.view!(view as never))
  return view
}

function textEnd(view: ReturnType<typeof boundView>, text: string): number {
  let found = -1
  view.state.doc.descendants((node, pos) => {
    if (found >= 0) return false
    if (node.isTextblock && node.textContent.startsWith(text)) found = pos + 1 + node.content.size
    return found < 0
  })
  return found
}

test('two people type at the end of the same paragraph while each other\'s keystrokes are in flight: each word stays whole', () => {
  const a = new Y.Doc()
  const b = new Y.Doc()
  prosemirrorJSONToYXmlFragment(schema, parseSpecMarkdown('# Requirements\n\nIntroduction\n\nOther paragraph.\n', KIND).doc, a.getXmlFragment(SPEC_COLLAB_FIELD))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  const va = boundView(a)
  const vb = boundView(b)
  // updates in flight: each side's are delivered to the other in a batch
  const toB: Uint8Array[] = []
  const toA: Uint8Array[] = []
  a.on('update', (u: Uint8Array, origin: unknown) => origin !== 'peer' && toB.push(u))
  b.on('update', (u: Uint8Array, origin: unknown) => origin !== 'peer' && toA.push(u))
  const deliver = () => {
    for (const u of toB.splice(0)) Y.applyUpdate(b, u, 'peer')
    for (const u of toA.splice(0)) Y.applyUpdate(a, u, 'peer')
  }
  for (const v of [va, vb]) v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, textEnd(v, 'Introduction'))))
  const type = (v: typeof va, ch: string) => v.dispatch(v.state.tr.insertText(ch))
  const wa = ' alpha'
  const wb = ' bravo'
  for (let i = 0; i < wa.length; i++) {
    type(va, wa[i]!)
    type(vb, wb[i]!)
    deliver()
  }
  const line = (v: typeof va) => v.state.doc.child(1).textContent
  expect(line(va)).toBe(line(vb))
  expect(line(va)).toContain('alpha')
  expect(line(va)).toContain('bravo')
})

function pair(md: string) {
  const a = new Y.Doc()
  const b = new Y.Doc()
  prosemirrorJSONToYXmlFragment(schema, parseSpecMarkdown(md, KIND).doc, a.getXmlFragment(SPEC_COLLAB_FIELD))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  const va = boundView(a)
  const vb = boundView(b)
  const toB: Uint8Array[] = []
  const toA: Uint8Array[] = []
  a.on('update', (u: Uint8Array, origin: unknown) => origin !== 'peer' && toB.push(u))
  b.on('update', (u: Uint8Array, origin: unknown) => origin !== 'peer' && toA.push(u))
  const deliver = (to: 'a' | 'b' | 'both' = 'both') => {
    if (to !== 'a') for (const u of toB.splice(0)) Y.applyUpdate(b, u, 'peer')
    if (to !== 'b') for (const u of toA.splice(0)) Y.applyUpdate(a, u, 'peer')
  }
  return { va, vb, deliver }
}

/** The positions of `from`'s start and `to`'s end in the paragraph that holds both. */
function rangeOf(v: ReturnType<typeof boundView>, from: string, to: string): [number, number] {
  let out: [number, number] | null = null
  v.state.doc.descendants((node, pos) => {
    if (out || !node.isTextblock) return !out
    const t = node.textContent
    if (t.includes(from) && t.includes(to)) out = [pos + 1 + t.indexOf(from), pos + 1 + t.indexOf(to) + to.length]
    return false
  })
  if (!out) throw new Error('not found')
  return out
}

const WORDS = Array.from({ length: 12 }, (_, i) => `w${i + 1}x`)

for (const order of ['in flight', 'A first'] as const) {
  test(`overlapping deletions (${order}): A deletes words 2-6, B words 4-9; both tabs end with words 2-9 gone`, () => {
    const { va, vb, deliver } = pair(`# Requirements\n\n${WORDS.join(' ')}\n\nOther paragraph.\n`)
    const sel = (v: typeof va, from: string, to: string) => {
      const [f, t] = rangeOf(v, from, to)
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, f, t)))
    }
    sel(va, WORDS[1]!, WORDS[5]!)
    sel(vb, WORDS[3]!, WORDS[8]!)
    va.dispatch(va.state.tr.deleteSelection())
    if (order === 'A first') deliver('b')
    vb.dispatch(vb.state.tr.deleteSelection())
    deliver()
    const line = (v: typeof va) => v.state.doc.child(1).textContent
    expect(line(va)).toBe(line(vb))
    for (const w of WORDS.slice(1, 9)) expect(line(va)).not.toContain(w)
    for (const w of [WORDS[0]!, ...WORDS.slice(9)]) expect(line(va)).toContain(w)
  })
}

test('the same in a paragraph typed in the editor (no Markdown source attributes): each word stays whole', () => {
  const { va, vb, deliver } = pair('# Requirements\n\nIntroduction\n\nOther paragraph.\n')
  // A makes a new paragraph after Introduction and types its first word; B gets it
  const after = textEnd(va, 'Introduction') + 1
  va.dispatch(va.state.tr.insert(after, schema.nodes.paragraph!.create(null, schema.text('Fresh'))))
  expect(va.state.doc.child(2).attrs.src).toBeNull()
  deliver()
  for (const v of [va, vb]) v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, textEnd(v, 'Fresh'))))
  const wa = ' alpha'
  const wb = ' bravo'
  for (let i = 0; i < wa.length; i++) {
    va.dispatch(va.state.tr.insertText(wa[i]!))
    vb.dispatch(vb.state.tr.insertText(wb[i]!))
    deliver()
  }
  const line = (v: typeof va) => v.state.doc.child(2).textContent
  expect(line(va)).toBe(line(vb))
  expect(line(va)).toContain('alpha')
  expect(line(va)).toContain('bravo')
})

for (const [what, md, start] of [
  ['a table cell', '# Requirements\n\n| Name | Note |\n| --- | --- |\n| Ann | Cell |\n\nOther paragraph.\n', 'Cell'],
  ['a list item', '# Requirements\n\n- First item\n- Item\n\nOther paragraph.\n', 'Item'],
  ['a task', '# Requirements\n\n- [ ] 1. Task\n- [ ] 2. Other task\n', 'Task'],
] as const) {
  test(`the same in ${what}: each word stays whole`, () => {
    const { va, vb, deliver } = pair(md)
    for (const v of [va, vb]) v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, textEnd(v, start))))
    const wa = ' alpha'
    const wb = ' bravo'
    for (let i = 0; i < wa.length; i++) {
      va.dispatch(va.state.tr.insertText(wa[i]!))
      vb.dispatch(vb.state.tr.insertText(wb[i]!))
      deliver()
    }
    expect(va.state.doc.textContent).toBe(vb.state.doc.textContent)
    expect(va.state.doc.textContent).toContain('alpha')
    expect(va.state.doc.textContent).toContain('bravo')
  })
}
