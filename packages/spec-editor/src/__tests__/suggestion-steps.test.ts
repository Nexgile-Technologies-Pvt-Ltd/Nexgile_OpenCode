/**
 * SPC-04: a suggestion that the app wrote as a whole, sent as the steps of its change (`suggestion-steps.ts`): it reaches
 * the same document unchanged, and steps that do anything but suggest are refused.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { readVariantMark, readVariantValue } from '@nexgile/spec-model/variant-marks'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { applySuggestionSteps, documentSign, suggestionSteps, type SuggestionSteps } from '../suggestion-steps.ts'
import { decideSuggestion, proposeBlockSuggestion, proposeSuggestion, suggestionMark, suggestionsIn } from '../suggestions.ts'
import { setVariantLines, variantRules, type VariantLines } from '../variant-lines.ts'

const ID = '01a2273d-97a2-7000-9e62-918f72541c90'
const OTHER = '01a2273d-97a2-7000-9e62-918f72541c91'
const TEXT = `# Requirements: Returns

### Requirement 1: Send back

#### Acceptance Criteria

1. WHEN a THEN THE shop SHALL b
2. WHEN c THEN THE shop SHALL wait 14 days

### Requirement 2: Pay

_Variants: not FR_

#### Acceptance Criteria

1. THE shop SHALL answer
   _Variants: DE_

| a | b |
| --- | --- |
| 1 | 2 |
`
const open = (markdown = TEXT, kind: SpecDocumentKind = 'requirements') => {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc) })
}
/** As it travels. */
const sent = (tr: Transaction): SuggestionSteps => JSON.parse(JSON.stringify(suggestionSteps(tr)))
const blocks = (state: EditorState, markdown: string) => (parseSpecMarkdown(markdown, 'requirements').doc.content ?? []).map((json) => state.schema.nodeFromJSON(json))
const mark = (rule: string, change: VariantLines, state = open()) => {
  const rules = variantRules(state.doc, 'requirements')!
  const tr = state.tr
  setVariantLines(tr, 'requirements', rules, rules.units.findIndex((u) => (u.id ?? u.text) === rule), change, { language: 'en', suggestion: ID })
  return tr
}
const not = (codes: string) => readVariantMark(`_Variants: not ${codes}_`)!
const value = (text: string) => readVariantValue(`_Value: ${text}_`)!

const WRITTEN: Array<[string, () => Transaction]> = [
  ['for whom a requirement is', () => mark('1', { mark: not('DE'), values: [] })],
  ['for whom a criterion is, with a value', () => mark('1.2', { mark: not('DE'), values: [value('Days: 14; DE: 30')] })],
  ['another mark in place of a line that is there', () => mark('2.1', { mark: not('AT'), values: [] })],
  ['a mark taken out', () => mark('2', { mark: null, values: [] })],
  [
    'blocks at two places',
    () => {
      const state = open()
      const tr = state.tr
      proposeBlockSuggestion(tr, { id: ID, from: state.doc.content.size, to: state.doc.content.size, blocks: blocks(state, '## Quality\n\n- Fast\n') })
      proposeBlockSuggestion(tr, { id: ID, from: 0, to: 0, blocks: blocks(state, 'First.\n') })
      return tr
    },
  ],
]

describe.each(WRITTEN)('%s', (_name, write) => {
  test('reaches a document that is the same, and waits there as one suggestion', () => {
    const tr = write()
    const there = open().tr
    expect(applySuggestionSteps(there, ID, sent(tr))).toBeNull()
    expect(there.doc.eq(tr.doc)).toBe(true)
    expect([...suggestionsIn(there.doc).keys()]).toEqual([ID])
    expect(serializeSpecDoc(there.doc)).toBe(TEXT)
    decideSuggestion(there, ID, 'accept')
    expect(serializeSpecDoc(there.doc)).not.toBe(TEXT)
  })
})

test('a suggestion that waits already stays as it is beside the new one', () => {
  const state = open()
  const first = state.tr
  proposeSuggestion(first, { id: OTHER, kind: 'insert', from: 3, to: 3, text: 'x' })
  const waiting = state.apply(first)
  const tr = mark('1', { mark: not('DE'), values: [] }, waiting)
  const there = waiting.tr
  expect(applySuggestionSteps(there, ID, sent(tr))).toBeNull()
  expect([...suggestionsIn(there.doc).keys()].sort()).toEqual([ID, OTHER])
})

describe('refused', () => {
  const on = documentSign(open().doc)
  const state = open()
  const refused = (tr: Transaction, id = ID) => applySuggestionSteps(open().tr, id, sent(tr))

  test('another document: a word more, and one of the same length', () => {
    for (const markdown of [TEXT.replace('Send back', 'Send it back'), TEXT.replace('Send back', 'Take back')]) {
      expect(applySuggestionSteps(open(markdown).tr, ID, sent(mark('1', { mark: not('DE'), values: [] })))).toBe('changed')
    }
  })

  test('a change of the text itself, alone and hidden beside a suggestion', () => {
    expect(refused(state.tr.insertText('x', 3))).toBe('no_suggestion')
    expect(refused(state.tr.delete(3, 5))).toBe('no_suggestion')
    expect(refused(mark('1', { mark: not('DE'), values: [] }).insertText('x', 3))).toBe('no_suggestion')
    expect(refused(mark('1', { mark: not('DE'), values: [] }).setNodeMarkup(0, undefined, { ...state.doc.firstChild!.attrs, level: 2 }))).toBe('no_suggestion')
  })

  test('a suggestion with another id, two of them, one of somebody else decided', () => {
    expect(refused(mark('1', { mark: not('DE'), values: [] }), OTHER)).toBe('no_suggestion')
    const two = mark('1', { mark: not('DE'), values: [] })
    two.insert(3, state.schema.text('x', [suggestionMark(state.schema, 'insert', OTHER)]))
    expect(refused(two)).toBe('no_suggestion')
    const waiting = open()
    const first = waiting.tr
    proposeSuggestion(first, { id: OTHER, kind: 'insert', from: 3, to: 3, text: 'x' })
    const before = waiting.apply(first)
    const tr = mark('1', { mark: not('DE'), values: [] }, before)
    decideSuggestion(tr, OTHER, 'accept')
    expect(applySuggestionSteps(before.tr, ID, sent(tr))).toBe('no_suggestion')
    // an id that is there already
    expect(applySuggestionSteps(before.tr, OTHER, sent(before.tr.insertText('y', 4)))).toBe('no_suggestion')
  })

  test('nothing, and what is no step', () => {
    for (const steps of [[], [{}], [{ stepType: 'nothing' }], [{ stepType: 'replace', from: 1, to: 99_999 }], [null], ['x'], [{ stepType: 'replace', from: 0, to: 0, slice: { content: [{ type: 'nothing' }] } }]]) {
      expect([steps, applySuggestionSteps(open().tr, ID, { on, steps })]).toEqual([steps, 'no_suggestion'])
    }
  })
})
