/**
 * SPC-03 (COL-009, COL-010): two people editing the same paragraph while each other's changes are still on the way.
 * y-tiptap's sync plugin puts the person's caret back after each change that arrives; up to @tiptap/y-tiptap 3.3.1 it
 * took any change of the caret's paragraph text for a moved block and put the caret back at its old offset, so a word
 * typed at the same place as someone else's came out backwards ("ahpla"), and a selection that the other person's
 * deletion shortened deleted the wrong text. Two sync plugins on two Yjs documents, without a DOM, with the updates
 * delivered in batches as the socket does: in a paragraph read from Markdown, one typed in the editor, a table cell, a
 * list item and a task. And an empty line two or three people are in and start typing in at the same moment (NFR-012):
 * each makes a text of their own there, and up to 3.3.3 unpatched a letter, a word or a caret went astray
 * (patches/@tiptap%2Fy-tiptap@3.3.3.patch).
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

test('two people in the same empty line: the first word typed there stays whole when the other types next (NFR-012)', () => {
  // A made a new empty line (Enter on an empty list item, as at the end of a document); B went to the end and is in it too
  const { va, vb, deliver } = pair('# Requirements\n\nIntroduction\n\nOther paragraph.\n')
  va.dispatch(va.state.tr.insert(textEnd(va, 'Introduction') + 1, schema.nodes.paragraph!.create()))
  deliver()
  const inside = (v: typeof va) => {
    let at = 0
    v.state.doc.forEach((node, offset, index) => {
      if (index === 2) at = offset + 1
    })
    return at
  }
  for (const v of [va, vb]) v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, inside(v))))
  for (const ch of 'bravo ') {
    vb.dispatch(vb.state.tr.insertText(ch))
    deliver()
  }
  // A's caret stays where A put it, before B's word (as for any caret: what others type there goes after it)
  expect(va.state.selection.from).toBe(inside(va))
  for (const ch of 'alpha ') {
    va.dispatch(va.state.tr.insertText(ch))
    deliver()
  }
  const line = (v: typeof va) => v.state.doc.child(2).textContent
  expect(line(va)).toBe(line(vb))
  // up to @tiptap/y-tiptap 3.3.3 unpatched: "balpha ravo " (the caret moved after B's first letter)
  expect(line(va)).toBe('alpha bravo ')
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

/** Three people in the line after "Introduction", which A has just made, each with the caret in it. */
function emptyLineOfThree() {
  const docs = [new Y.Doc(), new Y.Doc(), new Y.Doc()]
  prosemirrorJSONToYXmlFragment(schema, parseSpecMarkdown('# Requirements\n\nIntroduction\n\nOther paragraph.\n', KIND).doc, docs[0]!.getXmlFragment(SPEC_COLLAB_FIELD))
  for (const d of docs.slice(1)) Y.applyUpdate(d, Y.encodeStateAsUpdate(docs[0]!))
  const views = docs.map(boundView)
  // what each one sent that each other one has not had yet
  const queues = docs.map(() => docs.map(() => [] as Uint8Array[]))
  docs.forEach((d, i) => d.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'peer') docs.forEach((_, j) => j !== i && queues[i]![j]!.push(u))
  }))
  const deliver = (from: number, to: number) => { for (const u of queues[from]![to]!.splice(0)) Y.applyUpdate(docs[to]!, u, 'peer') }
  const deliverAll = () => { for (let k = 0; k < 2; k++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) deliver(i, j) }
  views[0]!.dispatch(views[0]!.state.tr.insert(textEnd(views[0]!, 'Introduction') + 1, schema.nodes.paragraph!.create()))
  deliverAll()
  for (const v of views) v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, v.state.doc.child(0).nodeSize + v.state.doc.child(1).nodeSize + 1)))
  const line = (i: number) => views[i]!.state.doc.child(2).textContent
  return { views, deliver, deliverAll, line }
}

test('two people type the first letter of an empty line at the same moment: both words stay whole (NFR-012)', () => {
  const { views, deliver, deliverAll, line } = emptyLineOfThree()
  const [va, vb] = views as [ReturnType<typeof boundView>, ReturnType<typeof boundView>]
  // each makes a text of their own in the line; B's arrives after A has typed two more letters
  va.dispatch(va.state.tr.insertText('a'))
  vb.dispatch(vb.state.tr.insertText('b'))
  deliver(1, 0)
  for (const ch of 'lp') va.dispatch(va.state.tr.insertText(ch))
  deliver(0, 1)
  for (const ch of 'ravo ') vb.dispatch(vb.state.tr.insertText(ch))
  for (const ch of 'ha ') va.dispatch(va.state.tr.insertText(ch))
  deliverAll()
  expect(line(0)).toBe(line(1))
  // up to 3.3.3 unpatched, for example "bravo alpaha " (A's letters went where the merge left the caret) or a word lost
  expect(['alpha bravo ', 'bravo alpha ']).toContain(line(0))
})

test('three people type and delete in the same empty line at once, the updates in any order: each one\'s text stays whole, in every tab', () => {
  // 300 runs with their own order of keystrokes and deliveries; up to 3.3.3 unpatched, most lost or moved letters
  let seed = 0
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const failures: string[] = []
  for (let run = 1; run <= 300; run++) {
    seed = run * 7919
    const { views, deliver, deliverAll, line } = emptyLineOfThree()
    // each person types four words; some type a wrong letter and delete it ("X<")
    const scripts = ['a', 'b', 'c'].map(t => { let out = ''; for (let w = 0; w < 4; w++) out += `${t}${w}${w}${rand() < 0.4 ? 'X<' : ''} `; return out })
    const at = [0, 0, 0]
    const typed = ['', '', '']
    while (at.some((p, i) => p < scripts[i]!.length)) {
      const who = Math.floor(rand() * 3)
      if (rand() < 0.6 && at[who]! < scripts[who]!.length) {
        const v = views[who]!
        const ch = scripts[who]![at[who]!++]!
        if (ch === '<') {
          v.dispatch(v.state.tr.delete(v.state.selection.from - 1, v.state.selection.from))
          typed[who] = typed[who]!.slice(0, -1)
        } else {
          v.dispatch(v.state.tr.insertText(ch))
          typed[who] += ch
        }
      } else {
        const to = Math.floor(rand() * 3)
        if (to !== who) deliver(who, to)
      }
    }
    deliverAll()
    const ok = line(1) === line(0) && line(2) === line(0) && typed.every(t => line(0).includes(t)) && line(0).length === typed.join('').length
    if (!ok) failures.push(`run ${run}: ${JSON.stringify([line(0), line(1), line(2)])}`)
  }
  expect(failures).toEqual([])
}, 30_000) // 300 runs take three to seven seconds
