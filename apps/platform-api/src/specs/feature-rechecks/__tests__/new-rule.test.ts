/** #1234: where a new rule goes when the document has only one of the two sections of rules. */
import { describe, expect, test } from 'bun:test'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { withNewRule } from '../findings.ts'

const headings = (markdown: string) => markdown.split('\n').filter((l) => l.startsWith('#'))
const refs = (markdown: string) => parseFeatureRules(markdown).map((r) => [r.section, r.ref])

describe('a new rule as a suggestion of its own', () => {
  test('a document with Requirements only: the rule goes there, and no section is added, however many rules come', () => {
    const before = '# Interest\n\n## Requirements\n\n- **REQ-INT-001 — Rate.** The rate is read.\n\n## Behaviour and data\n\nIt reads five files.\n\n## Source map\n\n- INTCALC\n'
    const one = withNewRule(before, 'behaviour', 'REQ-INT-002: A missing rate ends the job.')
    const two = withNewRule(before, 'behaviour', 'REQ-INT-003: A missing account ends the job.')
    for (const after of [one, two]) expect(headings(after)).toEqual(headings(before))
    expect(refs(one)).toEqual([['requirements', 'REQ-INT-001'], ['requirements', 'REQ-INT-002']])
    expect(refs(two)).toEqual([['requirements', 'REQ-INT-001'], ['requirements', 'REQ-INT-003']])
  })

  test('the other way round, and a document with both sections: each rule in its own', () => {
    expect(headings(withNewRule('## Behaviour and rules\n\n- It counts.\n', 'requirements', 'It adds.'))).toEqual(['## Behaviour and rules'])
    const both = '## Requirements\n\n- It adds.\n\n## Behaviour and rules\n\n- It counts.\n'
    expect(parseFeatureRules(withNewRule(both, 'behaviour', 'It ends.')).map((r) => [r.section, r.text])).toEqual([['requirements', 'It adds.'], ['behaviour', 'It counts.'], ['behaviour', 'It ends.']])
    expect(parseFeatureRules(withNewRule(both, 'requirements', 'It ends.')).map((r) => [r.section, r.text])).toEqual([['requirements', 'It adds.'], ['requirements', 'It ends.'], ['behaviour', 'It counts.']])
  })

  test('a document with neither gets the section', () => {
    expect(headings(withNewRule('# Interest\n\nText.\n', 'behaviour', 'It ends.'))).toEqual(['# Interest', '## Behaviour and rules'])
  })
})
