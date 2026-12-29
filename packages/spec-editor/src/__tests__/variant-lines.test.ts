/**
 * SCP-10: for whom a rule holds and what differs, written into an open document: directly, and as a suggestion.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { readVariantMark, readVariantValue, type VariantMark, type VariantValue } from '@nexgile/spec-model/variant-marks'
import { variantUnits } from '@nexgile/spec-model/variant-view'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, suggestionsIn } from '../suggestions.ts'
import { setVariantLines, variantRuleAt, variantRules, type VariantLines } from '../variant-lines.ts'

const ID = '01a2273d-97a2-7000-9e62-918f72541c90'
const open = (markdown: string, kind: SpecDocumentKind) => {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc) })
}
const m = (text: string): VariantMark => readVariantMark(`_Variants: ${text}_`)!
const v = (text: string): VariantValue => readVariantValue(`_Value: ${text}_`)!
const lines = (mark: string | null, ...values: string[]): VariantLines => ({ mark: mark === null ? null : m(mark), values: values.map(v) })

/** What the document says of each rule: its name, for whom it is, its values. */
const said = (markdown: string, kind: string) => variantUnits(markdown, kind).map((u) => [u.id ?? u.text, u.mark?.mark ?? null, u.values.map((x) => x.value)])

const REQUIREMENTS = `# Requirements: Returns

### Requirement 1: Send back

**User Story:** As a customer, I want to send goods back, so that I get my money

#### Acceptance Criteria

1. WHEN a THEN THE shop SHALL b
2. WHEN c THEN THE shop SHALL wait 14 days
3. THE shop SHALL answer

### Requirement 2: Pay

1. Not a criterion
`
const MARKED = REQUIREMENTS.replace('wait 14 days\n', 'wait {Days} days\n   _Variants: DE_\n\n   _Value: Days: 14; DE: 30_\n').replace('### Requirement 2: Pay\n', '### Requirement 2: Pay\n\n_Variants: not FR_\n')
const FEATURE = `# Returns

## Requirements

- REQ-RET-001: Refunds within 14 days.
  - a nested one
- REQ-RET-002: A receipt.

A paragraph is a rule too.

### REQ-RET-003: A heading

| a | b |
| --- | --- |
| 1 | 2 |
`
/** As the editor writes the lines that somebody typed below the rule with Shift and Enter. */
const TYPED = REQUIREMENTS.replace('wait 14 days\n', 'wait {Days} days\\\n   _Variants: DE_\\\n   _Value: Days: 14; DE: 30_\n')
const LOOSE = `## Requirements

- REQ-RET-001: Refunds.

  _Variants: DE_

- REQ-RET-002: A receipt.
  *Value: Hours: 5*

A paragraph.
_Variants: AT_

End.
`

const CASES: Array<[name: string, markdown: string, kind: SpecDocumentKind, rule: string, change: VariantLines]> = [
  ['a criterion of a list without marks', REQUIREMENTS, 'requirements', '1.1', lines('DE, AT')],
  ['a criterion with a mark and two values', REQUIREMENTS, 'requirements', '1.2', lines('not CH', 'Days: 14; DE: 30', 'Hours: 5; DE, PRO: 9')],
  ['the last criterion', REQUIREMENTS, 'requirements', '1.3', lines(null, 'Hours: DE: 5')],
  ['a whole requirement', REQUIREMENTS, 'requirements', '1', lines('DE')],
  ['another criterion of a list with marks', MARKED, 'requirements', '1.1', lines('AT', 'Hours: 5')],
  ['a mark changed and a value taken out', MARKED, 'requirements', '1.2', lines('AT')],
  ['everything taken out', MARKED, 'requirements', '1.2', lines(null)],
  ['a value changed, and one added', MARKED, 'requirements', '1.2', lines('DE', 'Days: 14; DE: 60', 'Hours: 5')],
  ['the mark of a requirement changed', MARKED, 'requirements', '2', lines('DE', 'Hours: 5')],
  ['the mark of a requirement taken out', MARKED, 'requirements', '2', lines(null)],
  ['an item of a requirement without a heading for its criteria', REQUIREMENTS, 'requirements', 'Not a criterion', lines('DE', 'Hours: 5')],
  ['the same, where the requirement has a mark', MARKED, 'requirements', 'Not a criterion', lines('not CH')],
  ['a rule with another one inside it', FEATURE, 'feature', 'REQ-RET-001', lines('DE', 'Days: 14; DE: 30')],
  ['a rule inside another one', FEATURE, 'feature', 'a nested one', lines('DE')],
  ['the last item of a list', FEATURE, 'feature', 'REQ-RET-002', lines('not DE')],
  ['a paragraph', FEATURE, 'feature', 'A paragraph is a rule too.', lines('DE', 'Hours: 5')],
  ['a heading', FEATURE, 'feature', 'REQ-RET-003', lines('DE')],
  ['a table', FEATURE, 'feature', '| a | b |', lines('DE')],
  ['marks between blank lines', LOOSE, 'feature', 'REQ-RET-001', lines('AT', 'Hours: 5')],
  ['marks between blank lines taken out', LOOSE, 'feature', 'REQ-RET-001', lines(null)],
  ['a value with stars', LOOSE, 'feature', 'REQ-RET-002', lines(null, 'Hours: 5; DE: 6')],
  ['a paragraph with its mark on the next line', LOOSE, 'feature', 'A paragraph.', lines(null)],
  ['the mark of a paragraph changed', LOOSE, 'feature', 'A paragraph.', lines('DE, FR', 'Tax: 19 %; AT: 20 %')],
  ['marks typed after line breaks, changed', TYPED, 'requirements', '1.2', lines('AT', 'Days: 14; DE: 60')],
  ['marks typed after line breaks, one taken out', TYPED, 'requirements', '1.2', lines('DE')],
  ['marks typed after line breaks, taken out', TYPED, 'requirements', '1.2', lines(null)],
  ['a value with an underline and stars in it', REQUIREMENTS, 'requirements', '1.1', lines(null, 'Key: a_b*c; DE: d_e')],
]

describe.each(CASES)('%s', (_name, markdown, kind, rule, change) => {
  const state = open(markdown, kind)
  const rules = variantRules(state.doc, kind)!
  const at = rules.units.findIndex((u) => (u.id ?? u.text) === rule)
  const expected = said(markdown, kind).map((s, i) => (i === at ? [s[0], change.mark, [...change.values]] : s))

  test('directly', () => {
    const tr = state.tr
    expect(setVariantLines(tr, kind, rules, at, change, { language: 'en' })).toBe('lines')
    const now = serializeSpecDoc(tr.doc)
    expect(said(now, kind)).toEqual(expected as ReturnType<typeof said>)
    // and it is the same document when it is read again
    expect(said(serializeSpecDoc(open(now, kind).doc), kind)).toEqual(expected as ReturnType<typeof said>)
    // saying it a second time changes nothing
    expect(setVariantLines(tr, kind, variantRules(tr.doc, kind)!, at, change, { language: 'en' })).toBe('none')
  })

  test('as a suggestion: nothing until it is accepted, all of it then, and nothing after it is rejected', () => {
    const made = state.apply((() => {
      const tr = state.tr
      expect(['lines', 'block']).toContain(setVariantLines(tr, kind, rules, at, change, { language: 'en', suggestion: ID }))
      return tr
    })())
    made.doc.check()
    expect([...suggestionsIn(made.doc).keys()]).toEqual([ID])
    expect(serializeSpecDoc(made.doc)).toBe(markdown)
    const after = (decision: 'accept' | 'reject', isPersons = false) => {
      const tr = made.tr
      expect(decideSuggestion(tr, ID, decision, isPersons)).toBe(true)
      return serializeSpecDoc(tr.doc)
    }
    expect(after('reject')).toBe(markdown)
    expect(said(after('accept'), kind)).toEqual(expected as ReturnType<typeof said>)
    // a person's: the lines belong to the rule, and are no rules of their own as other new lines are
    expect(after('accept', true)).toBe(after('accept'))
  })
})

test('typed below a rule with Shift and Enter, in the open document: found, changed and taken out', () => {
  for (const [markdown, kind, rule] of [[REQUIREMENTS, 'requirements', '1.2'], [FEATURE, 'feature', 'REQ-RET-002'], [FEATURE, 'feature', 'A paragraph is a rule too.']] as const) {
    const state = open(markdown, kind)
    const { schema } = state
    const name = (u: { id: string | null; text: string }) => u.id ?? u.text
    const at = (s: EditorState) => variantRules(s.doc, kind)!.units.findIndex((u) => name(u) === rule)
    const { pos, node } = variantRules(state.doc, kind)!.rules[at(state)]!
    const typed = state.apply(state.tr.insert(pos + 1 + node.content.size, ['Variants: DE', 'Value: Days: 14; DE: 30'].flatMap((line) => [schema.nodes.hardBreak!.create(), schema.text(line, [schema.marks.italic!.create({ delim: '_' })])])))
    const saidOf = (s: EditorState) => variantRules(s.doc, kind)!.units.filter((u) => name(u) === rule).map((u) => [u.mark?.mark.codes, u.values.map((x) => x.value.entries[0]!.text)])
    expect([rule, saidOf(typed)]).toEqual([rule, [[['DE'], ['30']]]])
    const write = (change: VariantLines) => {
      const tr = typed.tr
      setVariantLines(tr, kind, variantRules(typed.doc, kind)!, at(typed), change, { language: 'en' })
      return typed.apply(tr)
    }
    expect(saidOf(write(lines('AT', 'Days: 14; DE: 60')))).toEqual([[['AT'], ['60']]])
    expect(serializeSpecDoc(write(lines(null)).doc)).toBe(markdown)
  }
})

test('the sign of the line break in front of a mark is not one of the rule’s words', () => {
  const typed = '1. THE shop SHALL answer.\\\n   _Variants: XX_\n2. THE shop SHALL keep a \\\\\n   _Variants: DE_\n3. THE shop SHALL pay.\\\n   the same day\n'
  const doc = open(typed, 'feature').doc
  const texts: string[] = []
  doc.descendants((node) => void (node.type.name === 'specListLine' && texts.push(node.textContent)))
  expect(texts).toEqual(['THE shop SHALL answer.', 'THE shop SHALL keep a \\', 'THE shop SHALL pay.\\', 'the same day'])
  // what nobody changed is written as it was
  expect(serializeSpecDoc(doc)).toBe(typed)
})

test('words of a rule become the name of its value, together with the value', () => {
  for (const [markdown, kind, rule] of [[REQUIREMENTS, 'requirements', '1.2'], [FEATURE, 'feature', 'REQ-RET-001'], [MARKED.replace('{Days}', '14'), 'requirements', '1.2']] as const) {
    for (const suggestion of [undefined, ID]) {
      const state = open(markdown, kind)
      const rules = variantRules(state.doc, kind)!
      const at = rules.units.findIndex((u) => u.id === rule)
      const from = rules.rules[at]!.node.textContent.indexOf('14')
      const tr = state.tr
      setVariantLines(tr, kind, rules, at, lines(null, 'Days: 14; AT: 21'), { language: 'en', ...(suggestion ? { suggestion } : {}), texts: [{ from, to: from + 2, text: '{Days}' }] })
      if (suggestion) {
        expect(serializeSpecDoc(tr.doc)).toBe(markdown)
        decideSuggestion(tr, ID, 'accept')
      }
      const now = serializeSpecDoc(tr.doc)
      expect(now.split('\n').find((l) => l.includes('{Days}'))).toMatch(/\{Days\} days\.?$/)
      expect(variantUnits(now, kind)[at]!.values.map((x) => x.value)).toEqual([v('Days: 14; AT: 21')])
    }
  }
})

test('in the language of the document', () => {
  const state = open(REQUIREMENTS, 'requirements')
  const tr = state.tr
  setVariantLines(tr, 'requirements', variantRules(state.doc, 'requirements')!, variantUnits(REQUIREMENTS, 'requirements').findIndex((u) => u.id === '1.1'), lines('not DE', 'Tage: 14; DE: 30'), { language: 'de' })
  expect(serializeSpecDoc(tr.doc)).toContain('1. WHEN a THEN THE shop SHALL b\n   _Varianten: nicht DE_\n   _Wert: Tage: 14; DE: 30_\n2. ')
})

test('the rule at the caret: a criterion, its marks, the story of a requirement, an item in an item', () => {
  const state = open(MARKED, 'requirements')
  const at = (words: string) => {
    let pos = -1
    state.doc.descendants((node, p) => {
      if (pos < 0 && node.isTextblock && node.textContent.includes(words)) pos = p + 2
    })
    return variantRuleAt(state.doc, 'requirements', pos)?.rule.unit.id
  }
  expect([at('Send back'), at('User Story'), at('Acceptance'), at('WHEN a'), at('WHEN c'), at('THE shop SHALL answer'), at('Pay'), at('Returns')]).toEqual(['1', '1', '1', '1.1', '1.2', '1.3', '2', null])
  const feature = open(FEATURE, 'feature')
  let nested = -1
  feature.doc.descendants((node, p) => void (node.isTextblock && node.textContent === 'a nested one' && (nested = p + 1)))
  expect(variantRuleAt(feature.doc, 'feature', nested)!.rule.unit.text).toBe('a nested one')
})

test('a rule with a waiting suggestion is not marked yet, and a second one finds its place', () => {
  const state = open(REQUIREMENTS, 'requirements')
  const tr = state.tr
  const at = (doc = tr.doc) => variantRules(doc, 'requirements')!
  setVariantLines(tr, 'requirements', at(), at().units.findIndex((u) => u.id === '1.1'), lines('DE'), { language: 'en', suggestion: ID })
  expect(at().units.every((u) => u.mark === null)).toBe(true)
  setVariantLines(tr, 'requirements', at(), at().units.findIndex((u) => u.id === '1.3'), lines('AT'), { language: 'en', suggestion: ID.replace('90', '91') })
  setVariantLines(tr, 'requirements', at(), at().units.findIndex((u) => u.id === '2'), lines('FR'), { language: 'en', suggestion: ID.replace('90', '92') })
  expect(suggestionsIn(tr.doc).size).toBe(3)
  for (const id of [...suggestionsIn(tr.doc).keys()]) decideSuggestion(tr, id, 'accept')
  expect(said(serializeSpecDoc(tr.doc), 'requirements').filter((s) => s[1]).map((s) => [s[0], (s[1] as VariantMark).codes])).toEqual([['1.1', ['DE']], ['1.3', ['AT']], ['2', ['FR']]])
})
