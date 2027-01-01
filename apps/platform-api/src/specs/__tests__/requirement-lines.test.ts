/**
 * DPH-1: what the platform writes on the lines of a requirement in full depth, in a feature: a rule that is worded anew or
 * taken out, a decision of a meeting, and what **Number the rules** finds. Each is a suggestion: nothing changes while it
 * waits, and nothing after somebody refused it.
 */
import { describe, expect, test } from 'bun:test'
import { decideSuggestion, yjsAdapter } from '@nexgile/spec-editor'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { withRulesBelow } from '../agent-chat/with-text.ts'
import { pageEdit, statementsOf, type PageChange } from '../meetings/edits.ts'
import { wordingKey } from '../rule-certainty.ts'
import { correctRule, takeRuleOut } from '../rule-checks/correction.ts'
import { unnumberedRules } from '../rule-ids.ts'

const ID = '0195c1d2-0000-7000-8000-000000000001'
const PAGE = `# Match

## Requirements

- REQ-MAT-009: A line has one order at most.

### REQ-MAT-001: Match a line to an order

**User Story:** As a clerk, I want each line matched, so that I look at the rest only.

#### Acceptance Criteria

1. WHEN a line has the number of an order THEN THE system SHALL match it
2. WHEN the amounts differ THEN THE system SHALL show:

   - the amount of the line
   - the amount of the order
3. REQ-MAT-004: A closed order is never matched.

### REQ-MAT-002: Say what is left over

**User Story:** As a clerk, I want to see what is left.
`

type Write = ReturnType<typeof correctRule>

/** The page once somebody accepts what `write` suggests; null when nothing was written. */
function accepted(markdown: string, write: Write): string | null {
  const after = (decision: 'accept' | 'reject') => {
    const doc = yjsAdapter.fromMarkdown(markdown, 'feature')
    const writer = write(doc, yjsAdapter, 'feature')
    let ok = false
    yjsAdapter.edit(doc, 'feature', (tr) => void (ok = writer(tr, ID, 'feature')), 'test')
    if (!ok) return null
    expect(yjsAdapter.toMarkdown(doc, 'feature')).toBe(markdown)
    yjsAdapter.edit(doc, 'feature', (tr) => void decideSuggestion(tr, ID, decision), 'test')
    return yjsAdapter.toMarkdown(doc, 'feature')
  }
  if (after('reject') !== null) expect(after('reject')).toBe(markdown)
  return after('accept')
}

const rule = (ref: string | null, markdown = PAGE) => {
  const found = parseFeatureRules(markdown).find((r) => r.ref === ref)!
  return { ref, key: wordingKey(found.text), nth: 0, text: found.text }
}
const read = (markdown: string) => parseFeatureRules(markdown).map((r) => [r.ref, r.text])
/** The rules of the page with the words of one changed, or without it. */
const readWith = (ref: string, text: string | null) => read(PAGE).flatMap(([r, t]) => (r === ref ? (text === null ? [] : [[r, text]]) : [[r, t]]))

describe('a rule worded anew', () => {
  const words = (ref: string, from: string, to: string) => {
    const known = rule(ref)
    expect(known.text).toContain(from)
    const after = accepted(PAGE, correctRule(known, known.text.replace(from, to)))
    expect(after && read(after)).toEqual(readWith(ref, known.text.replace(from, to)))
    return after
  }
  test('a criterion: its number and the others stay', () => {
    expect(words('AC-MAT-001.1', 'the number of an order', 'the number of one open order')).toBe(PAGE.replace('the number of an order', 'the number of one open order'))
  })
  test('in the list inside a criterion, and before it', () => {
    expect(words('AC-MAT-001.2', 'the amount of the order', 'the amount and the date of the order')).toBe(PAGE.replace('the amount of the order', 'the amount and the date of the order'))
    expect(words('AC-MAT-001.2', 'WHEN the amounts differ', 'IF the amounts differ')).toBe(PAGE.replace('WHEN the amounts differ', 'IF the amounts differ'))
  })
  test('words over two lines of the list are not written in one of them', () => {
    const known = rule('AC-MAT-001.2')
    expect(accepted(PAGE, correctRule(known, 'WHEN the amounts differ THEN THE system SHALL say so'))).toBeNull()
  })
  test('a criterion that kept the id of its rule, and the title of a requirement', () => {
    expect(words('REQ-MAT-004', 'never matched', 'matched by a person only')).toBe(PAGE.replace('never matched', 'matched by a person only'))
    expect(words('REQ-MAT-001', 'an order', 'its order')).toBe(PAGE.replace('Match a line to an order', 'Match a line to its order'))
  })
  test('a criterion that writes its number, and a heading that is numbered as in a change', () => {
    const page = '## Requirements\n\n### Requirement 1: Match\n\n#### Acceptance Criteria\n\n- **AC-MAT-001.1:** One line has one order\n'
    const criterion = rule('AC-MAT-001.1', page)
    expect(accepted(page, correctRule(criterion, 'One line has two orders'))).toBe(page.replace('one order', 'two orders'))
    expect(accepted(page, correctRule(rule(null, page), 'Match them all'))).toBe(page.replace('1: Match', '1: Match them all'))
  })
})

describe('a rule taken out', () => {
  test('a criterion leaves a note, and the numbers after it stay', () => {
    const after = accepted(PAGE, takeRuleOut(rule('AC-MAT-001.1'), 'the code is gone'))!
    expect(after).toContain('1. _Removed: the code is gone._')
    expect(read(after)).toEqual(readWith('AC-MAT-001.1', null))
  })
  test('a criterion with a list goes with its list', () => {
    const after = accepted(PAGE, takeRuleOut(rule('AC-MAT-001.2'), 'the code is gone'))!
    expect(after).not.toContain('the amount of')
    expect(read(after)).toEqual(readWith('AC-MAT-001.2', null))
  })
  test('the title of a requirement goes this way only when it has no criteria', () => {
    expect(accepted(PAGE, takeRuleOut(rule('REQ-MAT-001'), 'gone'))).toBeNull()
    expect(read(accepted(PAGE, takeRuleOut(rule('REQ-MAT-002'), 'gone'))!).some(([ref]) => ref === 'REQ-MAT-002')).toBe(false)
  })
})

describe('a decision of a meeting', () => {
  const decided = (change: Partial<PageChange>, ruleId: string | null = 'REQ-MAT-010') => {
    let source: unknown = null
    const after = accepted(PAGE, (live, adapter, kind) => {
      const edit = pageEdit(live, adapter, kind, { kind: 'change', at: null, was: null, text: '', title: '', ...change }, { requirementIds: 'stable', language: 'en', ruleId })
      if (typeof edit === 'string') return () => false
      source = edit.source?.anchor ?? null
      return edit.write
    })
    return { after, source }
  }
  test('the criteria are what the page says, and a title is a place', () => {
    expect(statementsOf(PAGE, 'feature').map((s) => [s.id, s.isHeading])).toEqual([
      ['#match', true],
      ['#requirements', true],
      ['REQ-MAT-009', false],
      ['REQ-MAT-001', true],
      ['#acceptance-criteria', true],
      ['AC-MAT-001.1', false],
      ['AC-MAT-001.2', false],
      ['REQ-MAT-004', false],
      ['REQ-MAT-002', false],
    ])
  })
  test('a new one at a requirement, or at one of its criteria, is its next criterion', () => {
    const text = 'WHEN a line is a refund THEN THE system SHALL leave it out'
    for (const at of ['REQ-MAT-001', 'AC-MAT-001.1', 'REQ-MAT-004']) {
      const { after, source } = decided({ kind: 'add', at, text })
      expect(source).toBe('AC-MAT-001.4')
      expect(read(after!)).toEqual([...read(PAGE).slice(0, 5), ['AC-MAT-001.4', text], ...read(PAGE).slice(5)])
    }
  })
  test('a requirement with a story only gets its first criterion', () => {
    const { after, source } = decided({ kind: 'add', at: 'REQ-MAT-002', text: 'WHEN a line is left over THEN THE system SHALL list it' })
    expect(source).toBe('AC-MAT-002.1')
    expect(read(after!).at(-1)).toEqual(['AC-MAT-002.1', 'WHEN a line is left over THEN THE system SHALL list it'])
  })
  test('at a rule of one line, or at the heading of such rules, it is a rule of its own', () => {
    for (const at of ['REQ-MAT-009', '#requirements']) {
      const { after, source } = decided({ kind: 'add', at, text: 'A match can be taken back.' })
      expect(source).toBe('REQ-MAT-010')
      expect(read(after!)).toEqual([read(PAGE)[0]!, ['REQ-MAT-010', 'A match can be taken back.'], ...read(PAGE).slice(1)])
    }
  })
  test('at no place, on a page whose requirements have criteria, it is a requirement of its own with its first criterion', () => {
    const { after, source } = decided({ kind: 'add', at: null, text: 'A match can be taken back.', title: 'take a match back' })
    expect(source).toBe('AC-MAT-010.1')
    expect(read(after!).filter(([ref]) => ref?.includes('MAT-010'))).toEqual([['REQ-MAT-010', 'Take a match back'], ['AC-MAT-010.1', 'A match can be taken back.']])
    // and nothing else of the page is another one
    expect(read(after!).filter(([ref]) => !ref?.includes('MAT-010'))).toEqual(read(PAGE))
  })
  test('one that changes, and one that goes', () => {
    const was = rule('AC-MAT-001.1').text
    expect(read(decided({ at: 'AC-MAT-001.1', was, text: `${was} at once` }).after!)).toEqual(readWith('AC-MAT-001.1', `${was} at once`))
    expect(read(decided({ kind: 'remove', at: 'AC-MAT-001.1', was }).after!)).toEqual(readWith('AC-MAT-001.1', null))
  })
})

describe('Number the rules', () => {
  const found = (markdown: string) => {
    const { at, criteria, waiting, ids } = unnumberedRules(yjsAdapter.fromMarkdown(markdown, 'feature'), yjsAdapter, 'feature')
    return { rules: at.map((r) => r.drop), criteria: criteria.map((c) => [c.of, c.item]), waiting, ids }
  }
  test('a requirement waits for an id, and its numbered criteria for none', () => {
    expect(found('## Requirements\n\n### Requirement 2: Match\n\n#### Acceptance Criteria\n\n1. One\n2. Two\n')).toEqual({ rules: ['Requirement 2: '.length], criteria: [], waiting: 0, ids: [] })
    expect(found(PAGE)).toEqual({ rules: [], criteria: [], waiting: 0, ids: ['REQ-MAT-009', 'REQ-MAT-001', 'REQ-MAT-004', 'REQ-MAT-002'] })
  })
  test('a bullet among the criteria gets the next number of its requirement', () => {
    expect(found('## Requirements\n\n### REQ-MAT-001: Match\n\n#### Acceptance Criteria\n\n- One\n- AC-MAT-001.3: Three\n- Two\n\n### Later\n\n**User Story:** As a clerk, I want X\n\n#### Acceptance Criteria\n\n- One\n\n- A note.\n').criteria).toEqual([
      ['REQ-MAT-001', 4],
      ['REQ-MAT-001', 5],
      [0, 1],
      [0, 2],
    ])
  })
})

test('a new page as suggestions: the requirements stay with the heading of their section', () => {
  expect(withRulesBelow(['## Requirements', '### REQ-MAT-001: One', '### REQ-MAT-002: Two'])).toEqual(['## Requirements\n\n### REQ-MAT-001: One\n\n### REQ-MAT-002: Two'])
  expect(withRulesBelow(['## Overview', '### Why', '### How'])).toEqual(['## Overview', '### Why', '### How'])
  expect(withRulesBelow(['## Overview\n\nText.', '## Verhalten und Regeln\n\n- One.', '## Out of scope'])).toHaveLength(3)
  expect(withRulesBelow([])).toEqual([])
})
