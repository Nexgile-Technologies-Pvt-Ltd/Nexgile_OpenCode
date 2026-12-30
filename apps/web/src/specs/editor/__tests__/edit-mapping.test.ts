/**
 * What somebody else changes comes as a whole block in the place of the one before (y-tiptap): the mapping for the decorations has only
 * what differs, so the numbers of the criteria, their tests and the marks of the checks stay while others write.
 */
import { describe, expect, test } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { initProseMirrorDoc, prosemirrorJSONToYXmlFragment, ySyncPlugin } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { parseSpecMarkdown, SPEC_COLLAB_FIELD, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { editMapping, isFirstText, waitAfter } from '../edit-mapping'

const KIND: SpecDocumentKind = 'requirements'
const schema = specSchema(KIND)
const TEXT = '# Requirements\n\n## Requirements\n\n### Requirement 1: Keep\n\n#### Acceptance Criteria\n\n1. Alpha is kept\n2. Bravo is kept\n3. Charlie is kept\n4. Delta is kept\n\n### Requirement 2: Empty\n\n#### Acceptance Criteria\n\n1. Echo is emptied\n'

/** A ProseMirror view stand-in bound to `doc`; `seen` has each change of the text that it applied. */
function boundView(doc: Y.Doc) {
  const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
  const { doc: pmDoc, mapping } = initProseMirrorDoc(fragment, schema)
  const seen: Transaction[] = []
  const view = {
    state: EditorState.create({ schema, doc: pmDoc, plugins: [ySyncPlugin(fragment, { mapping })] }),
    hasFocus: () => false,
    dispatch(tr: Transaction) {
      const prev = view.state
      view.state = view.state.apply(tr)
      if (tr.docChanged) seen.push(tr)
      for (const pv of pluginViews) pv.update?.(view as never, prev)
    },
  }
  const pluginViews = view.state.plugins.filter((p) => p.spec.view).map((p) => p.spec.view!(view as never))
  return { view, seen }
}

/** One person's editor, and the changes that arrive in it when the other one does `change`. */
function whenTheOther(change: (tr: Transaction, at: (words: string) => number, item: (words: string) => { from: number; to: number }) => Transaction): Transaction[] {
  const [mine, theirs] = [new Y.Doc(), new Y.Doc()]
  prosemirrorJSONToYXmlFragment(schema, parseSpecMarkdown(TEXT, KIND).doc, mine.getXmlFragment(SPEC_COLLAB_FIELD))
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine))
  const here = boundView(mine)
  const there = boundView(theirs)
  const { doc } = there.view.state
  there.view.dispatch(change(there.view.state.tr, (words) => placeOf(doc, words)!, (words) => itemOf(doc, words)!))
  Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs, Y.encodeStateVector(mine)), 'peer')
  expect(here.view.state.doc.eq(there.view.state.doc)).toBe(true)
  return here.seen
}

function placeOf(doc: ProseMirrorNode, words: string): number | null {
  let found: number | null = null
  doc.descendants((node, pos) => {
    if (found === null && node.isText && node.text!.includes(words)) found = pos + node.text!.indexOf(words)
    return found === null
  })
  return found
}

function itemOf(doc: ProseMirrorNode, words: string): { from: number; to: number } | null {
  const at = placeOf(doc, words)
  if (at === null) return null
  const $at = doc.resolve(at)
  for (let depth = $at.depth; depth > 0; depth--) if ($at.node(depth).type.name === 'listItem') return { from: $at.before(depth), to: $at.after(depth) }
  return null
}

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']
/** The items whose start is still theirs after `tr`, and the ones that lost it. */
function followed(tr: Transaction): { kept: string[]; lost: string[] } {
  const mapping = editMapping(tr)
  const kept: string[] = []
  const lost: string[] = []
  for (const name of NAMES) {
    const was = itemOf(tr.before, name)
    if (!was) continue
    const at = mapping.mapResult(was.from, 1)
    const now = itemOf(tr.doc, name)
    if (at.deletedAfter) lost.push(name)
    else {
      expect(now, `${name}, which the mapping says is there`).not.toBeNull()
      expect([name, at.pos]).toEqual([name, now!.from])
      kept.push(name)
    }
  }
  return { kept, lost }
}

describe('a change of somebody else', () => {
  test('one letter in a criterion: the block comes whole, and every criterion keeps its place', () => {
    const seen = whenTheOther((tr, at) => tr.insertText('x', at('is kept')))
    expect(seen).toHaveLength(1)
    // what the mapping of the step itself would say
    const item = itemOf(seen[0]!.before, 'Delta')!
    expect(seen[0]!.mapping.mapResult(item.from, 1).deletedAfter).toBe(true)
    expect(followed(seen[0]!)).toEqual({ kept: NAMES, lost: [] })
    // a place in the words, on either side of the letter
    const mapping = editMapping(seen[0]!)
    for (const words of ['Alpha', 's kept', 'Bravo is kept']) expect([words, mapping.map(placeOf(seen[0]!.before, words)!, 1)]).toEqual([words, placeOf(seen[0]!.doc, words)!])
  })

  test('words taken out and others written in their place', () => {
    const seen = whenTheOther((tr, at) => tr.replaceWith(at('Bravo is kept'), at('Bravo is kept') + 'Bravo is kept'.length, schema.text('Bravo is shown greyed out, and kept')))
    for (const tr of seen) expect(followed(tr)).toEqual({ kept: NAMES, lost: [] })
  })

  test('the same letter once more, beside its like: what was before and after it stays', () => {
    const seen = whenTheOther((tr, at) => tr.insertText('ll', at('lpha is kept')))
    const mapping = editMapping(seen[0]!)
    expect(mapping.map(placeOf(seen[0]!.before, 'pha is kept')!, 1)).toBe(placeOf(seen[0]!.doc, 'pha is kept')!)
    const back = whenTheOther((tr, at) => tr.delete(at('pt'), at('pt') + 1))
    expect(followed(back[0]!)).toEqual({ kept: NAMES, lost: [] })
  })

  test('a criterion that is deleted goes alone, also the first and the last one', () => {
    for (const name of ['Alpha', 'Bravo', 'Delta']) {
      const seen = whenTheOther((tr, _at, item) => tr.delete(item(name).from, item(name).to))
      expect(followed(seen.at(-1)!)).toEqual({ kept: NAMES.filter((one) => one !== name), lost: [name] })
    }
  })

  test('a new criterion between two, while another one changes', () => {
    const line = (words: string) => schema.nodes.listItem!.create(null, schema.nodes.paragraph!.create(null, schema.text(words)))
    const seen = whenTheOther((tr, at, item) => tr.insert(item('Delta').from, line('Foxtrot is kept')).insertText('x', at('Alpha')))
    const last = seen.at(-1)!
    // Alpha has a letter before it now, and Foxtrot stands before Delta: nothing else moved against its neighbours
    const { kept } = followed(last)
    expect(kept).toEqual(expect.arrayContaining(['Bravo', 'Charlie', 'Delta', 'Echo']))
  })

  test('a criterion that is split in two, and two that become one: what stands at its end stays at its words, and the others stay', () => {
    const endOf = (doc: ProseMirrorNode, words: string) => placeOf(doc, words)! + words.length
    for (const name of ['Alpha', 'Bravo', 'Delta']) {
      const split = whenTheOther((tr, at) => tr.split(at(`${name} is kept`) + name.length, 2)).at(-1)!
      expect(split.doc.nodeSize).toBe(split.before.nodeSize + 4)
      expect(followed(split)).toEqual({ kept: NAMES, lost: [] })
      const at = editMapping(split).mapResult(endOf(split.before, `${name} is kept`), 1)
      expect([name, at.deleted, at.pos]).toEqual([name, false, endOf(split.doc, name)])
    }
    const joined = whenTheOther((tr, _at, item) => tr.join(item('Charlie').from, 2)).at(-1)!
    expect(followed(joined)).toEqual({ kept: ['Alpha', 'Bravo', 'Delta', 'Echo'], lost: ['Charlie'] })
  })

  test('two criteria changed at once, and one of the other requirement', () => {
    const seen = whenTheOther((tr, at) => tr.insertText('yy', at('Echo') + 4).insertText('x', at('Charlie') + 7).insertText('z', at('Alpha') + 5))
    for (const tr of seen) expect(followed(tr)).toEqual({ kept: NAMES, lost: [] })
    const mapping = editMapping(seen.at(-1)!)
    expect(mapping.map(placeOf(seen.at(-1)!.before, 'Bravo')!, 1)).toBe(placeOf(seen.at(-1)!.doc, 'Bravo')!)
  })

  test('a list that becomes a paragraph is another block: nothing of it is kept, and the rest is', () => {
    const seen = whenTheOther((tr, _at, item) => {
      const list = tr.doc.resolve(item('Alpha').from)
      return tr.replaceWith(list.before(), list.after(), schema.nodes.paragraph!.create(null, schema.text('No criteria.')))
    })
    expect(followed(seen.at(-1)!)).toEqual({ kept: ['Echo'], lost: ['Alpha', 'Bravo', 'Charlie', 'Delta'] })
  })

  test('the same text drawn again, by objects that are all new: nothing moves', () => {
    const { view, seen } = boundView(new Y.Doc())
    expect(seen).toHaveLength(0)
    const doc = schema.nodeFromJSON(parseSpecMarkdown(TEXT, KIND).doc)
    const state = EditorState.create({ schema, doc, plugins: view.state.plugins })
    const tr = state.tr.replaceWith(0, doc.content.size, schema.nodeFromJSON(doc.toJSON()).content)
    expect(tr.docChanged).toBe(true)
    expect(followed(tr)).toEqual({ kept: NAMES, lost: [] })
    const key = view.state.plugins[0]!.spec.key!
    expect(editMapping(tr.setMeta(key, { isChangeOrigin: true })).maps).toEqual([])
  })
})

test('a change of one\'s own has the mapping of its steps', () => {
  const doc = schema.nodeFromJSON(parseSpecMarkdown(TEXT, KIND).doc)
  const state = EditorState.create({ schema, doc })
  const tr = state.tr.insertText('x', placeOf(doc, 'Bravo')!)
  expect(editMapping(tr)).toBe(tr.mapping)
  expect(editMapping(state.tr).maps).toEqual([])
})

test('the text comes: from nothing or an empty line to words, and not when somebody goes on writing or empties it', () => {
  const doc = schema.nodeFromJSON(parseSpecMarkdown(TEXT, KIND).doc)
  const empty = EditorState.create({ schema, doc: schema.topNodeType.createAndFill()! })
  const comes = empty.tr.replaceWith(0, empty.doc.content.size, doc.content)
  expect([isFirstText(comes), isFirstText(empty.tr)]).toEqual([true, false])
  const there = empty.apply(comes)
  expect(isFirstText(there.tr.insertText('x', placeOf(there.doc, 'Bravo')!))).toBe(false)
  expect(isFirstText(there.tr.delete(0, there.doc.content.size))).toBe(false)
  expect([waitAfter({ transaction: comes }, 400), waitAfter({ transaction: there.tr.insertText('x', 3) }, 400), waitAfter({}, 400), waitAfter(undefined, 400)]).toEqual([0, 400, 400, 400])
})

test('after any change of the text, each place outside of what differs is where its words are', () => {
  let seed = 11
  const random = (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
  }
  let changes = 0
  for (let round = 0; round < 150; round++) {
    const seen = whenTheOther((tr) => {
      const from = 1 + random(tr.doc.content.size - 2)
      const to = Math.min(tr.doc.content.size - 1, from + random(random(3) === 0 ? 80 : 6))
      const what = random(4)
      try {
        if (what === 0) return tr.insertText('words', from)
        if (what === 1) return tr.delete(from, to)
        if (what === 2) return tr.split(from, 1 + random(2))
        return tr.insertText('kept', from, to)
      } catch {
        return tr
      }
    })
    for (const tr of seen) {
      changes++
      const [map] = editMapping(tr).maps
      const ranges: [number, number, number, number][] = []
      map?.forEach((a, b, c, d) => ranges.push([a, b, c, d]))
      // the parts between the ranges are the same in both documents
      let [was, is] = [0, 0]
      for (const [from, to, now, until] of [...ranges, [tr.before.content.size, 0, tr.doc.content.size, 0] as const]) {
        expect(tr.before.textBetween(was, from, '|', '*')).toBe(tr.doc.textBetween(is, now, '|', '*'))
        expect(from - was).toBe(now - is)
        ;[was, is] = [to, until]
      }
    }
  }
  expect(changes).toBeGreaterThan(80)
})
