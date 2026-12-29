/** What a person who may only suggest types: a correction of their own suggestion changes it, anything else is a new one. */
import { describe, expect, it } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeSuggestion, suggestionsIn, SuggestionTargetError } from '../suggestions.ts'
import { ownTextIn, proposeTyped } from '../typed-suggestion.ts'

const TEXT = '# Requirements Document\n\n## Introduction\n\nLinks expire after 15 minutes. They are sent.\n'
const start = () => specSchema('requirements').nodeFromJSON(parseSpecMarkdown(TEXT, 'requirements').doc)
const apply = (doc: ProseMirrorNode, change: (tr: EditorState['tr']) => void): ProseMirrorNode => {
  const { tr } = EditorState.create({ doc })
  change(tr)
  return tr.doc
}
/** Where `exact` stands in the text, with what is suggested in it; `nth` of several. */
function place(doc: ProseMirrorNode, exact: string, nth = 0): { from: number; to: number } {
  let found: number | null = null
  doc.descendants((node, pos) => {
    if (!node.isTextblock || found !== null) return found === null
    let at = -1
    for (let i = 0; i <= nth; i++) at = node.textContent.indexOf(exact, at + 1)
    if (at >= 0) found = pos + 1 + at
    return false
  })
  if (found === null) throw new Error(`no "${exact}"`)
  return { from: found, to: found + exact.length }
}
const MINE = new Set(['mine', 'mine-too'])
const all = (doc: ProseMirrorNode) => [...suggestionsIn(doc).values()].map((s) => [s.id, s.kind, s.deleted, s.inserted])
const typed = (doc: ProseMirrorNode, at: { from: number; to: number }, text: string, { own = MINE, recent = own }: { own?: ReadonlySet<string>; recent?: ReadonlySet<string> } = {}) => {
  let ids: string[] = []
  const now = apply(doc, (tr) => (ids = proposeTyped(tr, { id: 'new', ...at, text, own, recent })))
  return { doc: now, ids }
}
const at = (pos: number) => ({ from: pos, to: pos })
const accepted = (doc: ProseMirrorNode) => serializeSpecDoc(apply(doc, (tr) => void [...suggestionsIn(doc).keys()].forEach((id) => decideSuggestion(tr, id, 'accept'))).toJSON(), 'requirements').trim().split('\n').at(-1)

/** "15 minutes" replaced by "30 minuts", by the person themselves. */
const replaced = () => apply(start(), (tr) => proposeSuggestion(tr, { id: 'mine', kind: 'replace', ...place(tr.doc, '15 minutes'), text: '30 minuts' }))
/** " And short." behind the sentence. */
const added = (id = 'mine') => apply(start(), (tr) => proposeSuggestion(tr, { id, kind: 'insert', ...at(place(tr.doc, 'sent.').to), text: ' And short.' }))

describe('a word of their own suggestion that a person corrects', () => {
  it('a letter taken back and others typed: one suggestion with the right word', () => {
    const doc = replaced()
    const end = place(doc, 'minuts').to
    const now = typed(doc, { from: end - 1, to: end }, 'es')
    expect(now.ids).toEqual(['mine'])
    expect(all(now.doc)).toEqual([['mine', 'replace', '15 minutes', '30 minutes']])
    expect(accepted(now.doc)).toBe('Links expire after 30 minutes. They are sent.')
  })

  it('a word typed in the middle belongs to it, a day later too', () => {
    const doc = added()
    const now = typed(doc, at(place(doc, 'short').from), 'very ', { recent: new Set() })
    expect(all(now.doc)).toEqual([['mine', 'insert', '', ' And very short.']])
  })

  it('at its edge what is typed goes on with it for a while, and is a suggestion of its own later', () => {
    const doc = added()
    const end = place(doc, 'short.').to
    expect(all(typed(doc, at(end), ' And blue.').doc)).toEqual([['mine', 'insert', '', ' And short. And blue.']])
    expect(all(typed(doc, at(end), ' And blue.', { recent: new Set() }).doc)).toEqual([['mine', 'insert', '', ' And short.'], ['new', 'insert', '', ' And blue.']])
  })

  it('typed behind a word that they struck: one replacement', () => {
    const doc = apply(start(), (tr) => proposeSuggestion(tr, { id: 'mine', kind: 'delete', ...place(tr.doc, '15') }))
    const now = typed(doc, at(place(doc, '15').to), '30')
    expect(all(now.doc)).toEqual([['mine', 'replace', '15', '30']])
  })

  it('all of its words deleted: an insertion is gone, a replacement still strikes', () => {
    const insertion = added()
    const gone = typed(insertion, place(insertion, ' And short.'), '')
    expect(gone.ids).toEqual(['mine'])
    expect(all(gone.doc)).toEqual([])
    expect(gone.doc.eq(start())).toBe(true)
    const replacement = replaced()
    const rest = typed(replacement, place(replacement, '30 minuts'), '')
    expect(all(rest.doc)).toEqual([['mine', 'delete', '15 minutes', '']])
  })

  it('all of its words typed over: it has the new ones', () => {
    const doc = added()
    expect(all(typed(doc, place(doc, ' And short.'), ' Once.', { recent: new Set() }).doc)).toEqual([['mine', 'insert', '', ' Once.']])
  })

  it('what they struck already and strike again stays as it is', () => {
    const doc = replaced()
    const now = typed(doc, place(doc, 'minutes'), '')
    expect(now.ids).toEqual(['mine'])
    expect(now.doc.eq(doc)).toBe(true)
  })
})

describe('what they strike beside their suggestion of a moment ago', () => {
  /** Strikes the letter before `exact`, and so on, each as one edit. */
  const backwards = (doc: ProseMirrorNode, from: number, letters: number, recent?: ReadonlySet<string>) => {
    let now = doc
    for (let i = 1; i <= letters; i++) now = apply(now, (tr) => void proposeTyped(tr, { id: `new${i}`, from: from - i, to: from - i + 1, own: new Set(['mine', 'new1']), recent: recent ?? new Set(['mine', 'new1']) }))
    return now
  }

  it('a word taken back letter by letter is one deletion, and one a minute later is another', () => {
    const { to } = place(start(), 'sent')
    expect(all(backwards(start(), to, 4))).toEqual([['new1', 'delete', 'sent', '']])
    expect(all(backwards(start(), to, 2, new Set()))).toEqual([['new2', 'delete', 'n', ''], ['new1', 'delete', 't', '']])
  })

  it('the letters before their insertion, and those behind it: one replacement', () => {
    const doc = added()
    expect(all(backwards(doc, place(doc, ' And').from, 5))).toEqual([['mine', 'replace', 'sent.', ' And short.']])
    const middle = apply(start(), (tr) => proposeSuggestion(tr, { id: 'mine', kind: 'insert', ...at(place(tr.doc, ' after').to), text: ' about' }))
    const { from } = place(middle, ' 15')
    expect(all(typed(middle, { from, to: from + 3 }, '').doc)).toEqual([['mine', 'replace', ' 15', ' about']])
  })

  it('from their own words on into those of the document: these are struck, and nothing of theirs is left', () => {
    const doc = added()
    const now = typed(doc, { from: place(doc, 't.').from, to: place(doc, ' And short.').to }, '')
    expect(now.ids).toEqual(['mine'])
    expect(all(now.doc)).toEqual([['mine', 'delete', 't.', '']])
  })

  it('typed over words of the document and their own: they have the new ones', () => {
    const doc = added()
    const now = typed(doc, { from: place(doc, 'sent.').from, to: place(doc, ' And').to }, 'mailed.')
    expect(now.ids).toEqual(['mine'])
    expect(all(now.doc)).toEqual([['mine', 'replace', 'sent.', 'mailed. short.']])
    expect(accepted(now.doc)).toBe('Links expire after 15 minutes. They are mailed. short.')
  })

  it('behind a replacement it belongs to it, and what is typed there stands with its other words', () => {
    const doc = replaced()
    const dot = place(doc, '. They')
    const now = typed(doc, { from: dot.from, to: dot.from + 1 }, ' or so,')
    expect(all(now.doc)).toEqual([['mine', 'replace', '15 minutes.', '30 minuts or so,']])
    expect(suggestionsIn(now.doc).get('mine')!.parts.map((part) => part.kind)).toEqual(['delete', 'insert', 'delete'])
    expect(accepted(now.doc)).toBe('Links expire after 30 minuts or so, They are sent.')
    const front = typed(doc, place(doc, 'after '), 'in ')
    expect(all(front.doc)).toEqual([['mine', 'replace', 'after 15 minutes', 'in 30 minuts']])
  })

  it('a word further on is another suggestion, and so is one that would leave two places', () => {
    const doc = replaced()
    const now = typed(doc, place(doc, 'They'), 'These')
    expect(now.ids).toEqual(['new'])
    const twice = apply(doc, (tr) => proposeSuggestion(tr, { id: 'mine', kind: 'insert', ...at(place(tr.doc, 'sent').to), text: ' too' }))
    expect(typed(twice, { from: place(twice, '. They').from, to: place(twice, '. They').from + 1 }, '').ids).toEqual(['new'])
  })

  it('what is typed over a word in bold is bold, in their own suggestion too', () => {
    const bold = apply(start(), (tr) => void tr.addMark(place(tr.doc, 'They').from, place(tr.doc, 'They').to, tr.doc.type.schema.marks.bold!.create()))
    const doc = apply(bold, (tr) => proposeSuggestion(tr, { id: 'mine', kind: 'delete', ...place(tr.doc, 'minutes. ') }))
    const now = typed(doc, place(doc, 'They'), 'These')
    expect(all(now.doc)).toEqual([['mine', 'replace', 'minutes. They', 'These']])
    expect(accepted(now.doc)).toBe('Links expire after 15 **These** are sent.')
  })

  it('written in the middle of what they struck, it stands behind that', () => {
    const doc = replaced()
    const now = typed(doc, at(place(doc, '15').to), 'about ')
    expect(all(now.doc)).toEqual([['mine', 'replace', '15 minutes', 'about 30 minuts']])
    expect(accepted(now.doc)).toBe('Links expire after about 30 minuts. They are sent.')
  })

  it('what they struck a day ago is struck once: by the larger one, where it takes the place of all of theirs', () => {
    const doc = replaced()
    const now = typed(doc, { from: place(doc, 'after').from, to: place(doc, '. They').from }, 'soon', { recent: new Set() })
    expect(now.ids).toEqual(['mine', 'new'])
    expect(all(now.doc)).toEqual([['new', 'replace', 'after 15 minutes', 'soon']])
    expect(accepted(now.doc)).toBe('Links expire soon. They are sent.')
    const struck = apply(start(), (tr) => proposeSuggestion(tr, { id: 'mine', kind: 'delete', ...place(tr.doc, '15') }))
    const larger = typed(struck, place(struck, 'after 15 minutes'), 'soon', { recent: new Set() })
    expect(larger.ids).toEqual(['mine', 'new'])
    expect(all(larger.doc)).toEqual([['new', 'replace', 'after 15 minutes', 'soon']])
    // a part of theirs stays theirs
    const part = typed(struck, { from: place(struck, 'after').from, to: place(struck, '15').from + 1 }, '', { recent: new Set() })
    expect(all(part.doc)).toEqual([['new', 'delete', 'after ', ''], ['mine', 'delete', '15', '']])
  })
})

describe('what is no correction', () => {
  it('words of the document and their own in one selection, a while later: theirs go, those of the document are struck by a new one', () => {
    const doc = added()
    const { from } = place(doc, 'sent.')
    const now = typed(doc, { from, to: place(doc, ' And').to }, 'mailed.', { recent: new Set() })
    expect(now.ids).toEqual(['mine', 'new'])
    expect(all(now.doc)).toEqual([['new', 'replace', 'sent.', 'mailed.'], ['mine', 'insert', '', ' short.']])
    expect(accepted(now.doc)).toBe('Links expire after 15 minutes. They are mailed. short.')
  })

  it("another person's words are struck and stay, and a word typed in them is a suggestion inside theirs", () => {
    const doc = added('theirs')
    const struck = typed(doc, place(doc, ' short'), '')
    expect(all(struck.doc)).toEqual([['theirs', 'insert', '', ' And short.'], ['new', 'delete', ' short', '']])
    const inside = typed(doc, at(place(doc, 'short').from), 'very ')
    expect(inside.ids).toEqual(['new'])
  })

  it('beside the suggestion of another person, and in plain text, it is new', () => {
    const doc = added('theirs')
    expect(typed(doc, at(place(doc, 'short.').to), ' More.').ids).toEqual(['new'])
    expect(all(typed(start(), place(start(), '15'), '30').doc)).toEqual([['new', 'replace', '15', '30']])
  })

  it('nothing typed and nothing deleted, or outside the text, is refused', () => {
    expect(() => typed(start(), at(5), '')).toThrow(SuggestionTargetError)
    expect(() => typed(start(), { from: 5, to: 9_999 }, 'x')).toThrow(SuggestionTargetError)
  })
})

it('ownTextIn names whose suggestion put a piece in, and whose strikes it', () => {
  const doc = replaced()
  const pieces = ownTextIn(doc, place(doc, 'after').from, place(doc, 'minuts').to, MINE).map((p) => [doc.textBetween(p.from, p.to), p.put, p.struck])
  expect(pieces).toEqual([['after ', null, null], ['15 minutes', null, 'mine'], ['30 minuts', 'mine', null]])
  expect(ownTextIn(doc, 1, 5, new Set())[0]).toMatchObject({ put: null, struck: null })
})
