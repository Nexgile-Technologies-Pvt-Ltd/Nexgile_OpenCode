/** RPO-15 with SCP-10: what the shared feature has to say for one customer, from what the agent found in their fork (`../variants.ts`). */
import { describe, expect, test } from 'bun:test'
import { compareCopies } from '@nexgile/spec-model/variant-copies'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { ApiError } from '../../../http/errors.ts'
import type { StoredFinding } from '../store.ts'
import { variantCalled } from '../../variants/store.ts'
import { canBeSaid, forkText, isWithout, reworded, whatToSay, withOpenMarks } from '../variants.ts'

const VARIANTS: ProjectVariants = [
  { name: 'Customer', variants: [{ code: 'NORD', name: 'Nordwind' }, { code: 'SUED', name: 'Südhafen' }] },
  { name: 'Edition', variants: [{ code: 'Nordwind', name: 'Professional' }] },
]
const DOC = ['# Refunds', '', '## Requirements', '', '- REQ-REF-001: A refund over 500 EUR waits for a manager.', '- REQ-REF-002: The customer gets a mail about the refund.', '  - The mail names the order.', '', '## Notes', '', '- Nobody asked for this.', ''].join('\n')
const code = { path: 'a.ts', from: 1, to: 1 }
const finding = (f: { ref?: string | null; rule: string | null; fork: string | null; ruleText?: string; valueName?: string; kind?: StoredFinding['kind'] }): StoredFinding => ({
  kind: f.kind ?? (f.fork === null ? 'missing' : f.rule === null ? 'only' : 'different'),
  cause: 'fork',
  title: 'T',
  ref: f.ref ?? null,
  rule: f.rule,
  ruleText: f.ruleText ?? null,
  valueName: f.valueName ?? null,
  suggestionId: null,
  base: { says: null, code },
  fork: { says: f.fork, code },
})
const LIMIT = finding({ ref: 'REQ-REF-001', rule: 'A refund over 500 EUR waits for a manager.', fork: 'It waits from 200 EUR.', ruleText: 'REQ-REF-001: A refund over 200 EUR waits for a manager.' })
/** What the marks would be: the kinds, the lines of marks, and what is added. */
function marks(markdown: string, code: string, f: StoredFinding | null) {
  const { copy, wanted } = whatToSay(markdown, VARIANTS, code, f)
  return compareCopies(markdown, copy.copy, 'feature', VARIANTS, code, copy.names ? { names: copy.names } : {})!
    .differences.filter((d) => wanted.includes(d.id))
    .map((d) => ({ kind: d.kind, rule: d.rule, values: d.values, marks: d.edits.map((e) => e.mark), addition: d.addition?.markdown ?? null }))
}
const refusal = (run: () => unknown) => {
  try {
    run()
  } catch (err) {
    return ((err as ApiError).details as { reason: string }).reason
  }
  return null
}

describe('the variant that a fork is for', () => {
  test('by its name first, then by its code, whatever the capitals and spaces', () => {
    expect([' nordwind ', 'NORD', 'sued', 'Südhafen', 'Altstadt'].map((name) => variantCalled(VARIANTS, name)?.code ?? null)).toEqual(['NORD', 'NORD', 'SUED', 'SUED', null])
    // decomposed letters, as a Mac writes them
    expect(variantCalled(VARIANTS, 'Südhafen'.normalize('NFD'))?.code).toBe('SUED')
    expect(variantCalled([], 'Nordwind')).toBeNull()
  })
})

describe('a rule with other words', () => {
  test('keeps what is not changed as it is written: code, bold words, links and line breaks', () => {
    const rule = 'A caller waits up to the `connection_timeout`\n  of **the queue** (3600 when unset), see [the table](t.md).'
    const plain = 'A caller waits up to the connection_timeout of the queue (3600 when unset), see the table.'
    expect(reworded(rule, plain, plain.replace('3600', '900'))).toBe(rule.replace('3600', '900'))
    expect(reworded(rule, plain, plain.replace('A caller', 'Each caller of a shop').replace('3600', '900'))).toBe(rule.replace('A caller', 'Each caller of a shop').replace('3600', '900'))
    expect(reworded(rule, plain, plain.replace('the queue', 'the old queue'))).toBe(rule.replace('**the queue**', '**the old queue**'))
    expect(reworded(rule, plain, plain.replace(', see the table.', '.'))).toBeNull()
    expect(reworded('It waits **60** days', 'It waits 60 days', 'It waits 30 days at most')).toBe('It waits **30** days at most')
    expect(reworded('It waits 60 days, or more', 'It waits 60 days, or more', 'It waits 60 days,')).toBe('It waits 60 days,')
    expect(reworded('It waits', 'Something else', 'It goes')).toBeNull()
  })
})

describe('one difference in the text of the feature', () => {
  test('another number in a rule with code in it is a value, and the rule keeps its code', () => {
    const doc = DOC.replace('A refund over 500 EUR waits for a manager.', 'A refund over `refund_limit` (500 when unset; 0 means no limit) waits for a manager.')
    const f = finding({ ref: 'REQ-REF-001', rule: 'A refund over refund_limit (500 when unset; 0 means no limit) waits for a manager.', fork: 'It waits from 200.', ruleText: 'A refund over refund_limit (200 when unset; 0 means no limit) waits for a manager.', valueName: 'Limit when unset' })
    expect(marks(doc, 'NORD', f)).toEqual([{ kind: 'value', rule: 'REQ-REF-001', values: [{ name: 'Limit when unset', base: '500', copy: '200' }], marks: [null], addition: null }])
  })

  test('a rule with another value: the value, and nothing else', () => {
    const named = (name: string) => marks(DOC, 'NORD', { ...LIMIT, valueName: name })
    expect(named('Refund limit')).toEqual([{ kind: 'value', rule: 'REQ-REF-001', values: [{ name: 'Refund limit', base: '500 EUR', copy: '200 EUR' }], marks: [null], addition: null }])
    // without a name, or with one that no value can have, it is a word of the rule
    for (const m of [marks(DOC, 'NORD', LIMIT), named('Limit: {x}'), named('')]) expect(m).toMatchObject([{ kind: 'value', values: [{ name: 'Waits', base: '500 EUR', copy: '200 EUR' }] }])
  })

  test('an open question in the rule stays: an answer without it still says one other number', () => {
    const rule = 'A refund over 500 EUR waits for a manager. [open: which day counts, OP-14]'
    const doc = DOC.replace('A refund over 500 EUR waits for a manager.', rule)
    const said = finding({ ref: 'REQ-REF-001', rule, fork: 'It waits from 200 EUR.', ruleText: 'A refund over 200 EUR waits for a manager.', valueName: 'Refund limit' })
    expect(marks(doc, 'NORD', said)).toEqual([{ kind: 'value', rule: 'REQ-REF-001', values: [{ name: 'Refund limit', base: '500 EUR', copy: '200 EUR' }], marks: [null], addition: null }])
    // in the middle it goes before the word that follows it; one that the answer has is not there twice
    expect(withOpenMarks('A refund over 500 [open: or 400?] EUR waits.', 'A refund over 200 EUR waits.')).toBe('A refund over 200 [open: or 400?] EUR waits.')
    expect(withOpenMarks('[open: who?] A refund waits. [open: how long?]', 'A refund waits a day. [open: how long?]')).toBe('[open: who?] A refund waits a day. [open: how long?]')
    expect(withOpenMarks('A refund waits.', 'A refund  waits.')).toBe('A refund  waits.')
  })

  test('a rule that reads otherwise is not for the customer, and theirs is added', () => {
    const own = finding({ ref: 'REQ-REF-002', rule: 'The customer gets a mail about the refund.', fork: 'The shop calls the customer.' })
    // the rule has another one inside: no mark can take only its words away
    expect(marks(DOC, 'NORD', own).map((m) => m.kind)).toEqual(['other'])
    const flat = DOC.replace('  - The mail names the order.\n', '')
    expect(marks(flat, 'NORD', own)).toEqual([{ kind: 'wording', rule: 'REQ-REF-002', values: [], marks: [{ kind: 'not', codes: ['NORD'] }], addition: expect.stringContaining('The shop calls the customer.') }])
  })

  test('a rule that the fork does not have is not for the customer, with what is inside it', () => {
    expect(marks(DOC, 'NORD', finding({ ref: 'REQ-REF-002', rule: 'The customer gets a mail about the refund.', fork: null }))).toEqual([{ kind: 'missing', rule: 'REQ-REF-002', values: [], marks: [{ kind: 'not', codes: ['NORD'] }], addition: null }])
  })

  test('something that only the fork does comes after the last rule, not below other lists', () => {
    const only = finding({ rule: null, fork: 'Refunds are **exported** for DATEV.' })
    expect(marks(DOC, 'SUED', only)).toEqual([{ kind: 'added', rule: null, values: [], marks: [], addition: expect.stringMatching(/^- Refunds are exported for DATEV\.\n+ *_Variants: SUED_\n$/) }])
    const { text } = forkText(DOC, only) as { text: string }
    expect(text.indexOf('DATEV')).toBeGreaterThan(text.indexOf('names the order'))
    expect(text.indexOf('DATEV')).toBeLessThan(text.indexOf('## Notes'))
    // a feature without rules gets the section
    expect(forkText('# Refunds\n', only)).toEqual({ text: '# Refunds\n\n## Requirements\n\n- Refunds are exported for DATEV.\n' })
    expect(marks('# Refunds\n', 'SUED', only)[0]).toMatchObject({ kind: 'added', addition: expect.stringContaining('_Variants: SUED_') })
  })

  test('a new feature has the section already, without a rule in it: the rule goes there', () => {
    const only = finding({ rule: null, fork: 'Refunds are exported for DATEV.' })
    const fresh = '# Refunds\n\n## Requirements\n\n*What the feature does today.*\n\n## Behaviour and rules\n\n*How it behaves.*\n'
    expect(forkText(fresh, only)).toEqual({ text: fresh.replace('today.*\n', 'today.*\n\n- Refunds are exported for DATEV.\n') })
    expect(marks(fresh, 'SUED', only)).toEqual([{ kind: 'added', rule: null, values: [], marks: [], addition: expect.stringMatching(/^- Refunds are exported for DATEV\.\n+ *_Variants: SUED_\n$/) }])
    expect(forkText('# Refunds\n\n## Requirements\n', only)).toEqual({ text: '# Refunds\n\n## Requirements\n\n- Refunds are exported for DATEV.\n' })
  })

  test('with requirements in full depth: a new rule is no criterion of one of them, and a rule that is missing takes its own lines only (DPH-1)', () => {
    const only = finding({ rule: null, fork: 'Refunds are exported for DATEV.' })
    const deep = '### REQ-REF-001: Refund\n\n**User Story:** As a customer, I want my money back.\n\n#### Acceptance Criteria\n\n1. A refund over 500 EUR waits for a manager.\n2. The customer gets a mail.\n'
    const alone = `# Refunds\n\n## Requirements\n\n${deep}\n## Notes\n\nNone.\n`
    expect(forkText(alone, only)).toEqual({ text: alone.replace('### REQ', '- Refunds are exported for DATEV.\n\n### REQ') })
    const both = alone.replace('### REQ', '- REQ-REF-009 A refund has a number.\n\n### REQ')
    expect(forkText(both, only)).toEqual({ text: both.replace('has a number.\n', 'has a number.\n- Refunds are exported for DATEV.\n') })
    // one criterion with another value: a value in its line, and the number stays
    const limit = finding({ ref: 'AC-REF-001.1', rule: 'A refund over 500 EUR waits for a manager.', fork: 'It waits from 200 EUR.', ruleText: 'A refund over 200 EUR waits for a manager.', valueName: 'Refund limit' })
    expect(marks(alone, 'NORD', limit)).toMatchObject([{ kind: 'value', values: [{ name: 'Refund limit', base: '500 EUR', copy: '200 EUR' }] }])
    const without = forkText(alone, finding({ ref: 'AC-REF-001.2', rule: 'The customer gets a mail.', fork: null })) as { text: string }
    expect(without.text).toContain('1. A refund over 500 EUR waits for a manager.')
    expect(without.text).not.toContain('gets a mail')
    // the whole requirement: its story and its criteria go with it
    const gone = forkText(both, finding({ ref: 'REQ-REF-001', rule: 'Refund', fork: null })) as { text: string }
    expect(gone.text.replace(/\n{3,}/g, '\n\n')).toBe('# Refunds\n\n## Requirements\n\n- REQ-REF-009 A refund has a number.\n\n## Notes\n\nNone.\n')
  })

  test('two rules that only the fork has are two differences, also where each brings the section', () => {
    const ids = (text: string) => whatToSay('# Refunds\n', VARIANTS, 'SUED', finding({ rule: null, fork: text })).wanted
    expect(ids('Refunds are exported for DATEV.')).toHaveLength(1)
    expect(ids('Refunds are exported for DATEV.')).toEqual(ids('Refunds are exported for DATEV.'))
    expect(ids('Refunds are exported for DATEV.')).not.toEqual(ids('A refund can be split.'))
  })

  test('a feature that the fork does not have at all: one mark at its title', () => {
    expect(marks(DOC, 'NORD', null)).toEqual([{ kind: 'missing', rule: 'Refunds', values: [], marks: [{ kind: 'not', codes: ['NORD'] }], addition: null }])
  })

  test('after another customer has a value for the same rule', () => {
    const valued = DOC.replace('A refund over 500 EUR waits for a manager.', 'A refund over {Limit} waits for a manager.\n\n  _Value: Limit: 500 EUR; NORD: 200 EUR_\n')
    const theirs = finding({ ref: 'REQ-REF-001', rule: 'A refund over 500 EUR waits for a manager.', fork: 'x', ruleText: 'A refund over 900 EUR waits for a manager.' })
    expect(marks(valued, 'SUED', theirs)).toEqual([expect.objectContaining({ kind: 'value', values: [{ name: 'Limit', base: '500 EUR', copy: '900 EUR' }] })])
    // and for the one who has it, it is said
    expect(refusal(() => whatToSay(valued, VARIANTS, 'NORD', LIMIT))).toBe('said')
  })

  test('a rule that names a value of its own already: the other number of it, for each customer', () => {
    // read by the agent as it stands for everybody: "waits {Days to answer} days"
    const rule = 'REQ-REF-001: A refund over 500 EUR waits {Days} days for a manager.'
    const words = rule.slice('REQ-REF-001: '.length)
    const valued = DOC.replace('REQ-REF-001: A refund over 500 EUR waits for a manager.', `${rule}\n  _Value: Days: 2; SUED: 10_`)
    const limit = (ruleText: string) => finding({ ref: 'REQ-REF-001', rule: words, fork: 'It waits from 200 EUR.', ruleText, valueName: 'Refund limit' })
    for (const customer of ['NORD', 'SUED']) {
      expect(marks(valued, customer, limit(words.replace('500', '200')))).toMatchObject([{ kind: 'value', rule: 'REQ-REF-001', values: [{ name: 'Refund limit', base: '500 EUR', copy: '200 EUR' }], addition: null }])
    }
    // the value itself is another one in the fork: said for the one without it, and already said for the one with it
    expect(marks(valued, 'NORD', limit(words.replace('{Days}', '10')))).toMatchObject([{ kind: 'value', values: [{ name: 'Days', base: '2', copy: '10' }] }])
    expect(refusal(() => whatToSay(valued, VARIANTS, 'SUED', limit(words.replace('{Days}', '10'))))).toBe('said')
    // a rule that the fork does not have
    expect(marks(valued, 'SUED', finding({ ref: 'REQ-REF-001', rule: words, fork: null }))).toMatchObject([{ kind: 'missing', rule: 'REQ-REF-001', marks: [{ kind: 'not', codes: ['SUED'] }] }])
  })

  test('what the feature says already, and a rule that somebody changed since', () => {
    const missing = finding({ ref: 'REQ-REF-001', rule: 'A refund over 500 EUR waits for a manager.', fork: null })
    const marked = DOC.replace('waits for a manager.', 'waits for a manager.\n\n  _Variants: not NORD_\n')
    expect(refusal(() => whatToSay(marked, VARIANTS, 'NORD', missing))).toBe('said')
    expect(refusal(() => whatToSay(marked, VARIANTS, 'SUED', missing))).toBeNull()
    expect(refusal(() => whatToSay(DOC.replace('# Refunds\n', '# Refunds\n\n_Variants: not NORD_\n'), VARIANTS, 'NORD', null))).toBe('said')
    const only = finding({ rule: null, fork: 'The mail names the order.' })
    expect(refusal(() => whatToSay(DOC, VARIANTS, 'NORD', only))).toBe('said')
    for (const changed of [DOC.replace('500', '600'), DOC.replace('REQ-REF-001', 'REQ-REF-009'), '# Refunds\n']) {
      expect(refusal(() => whatToSay(changed, VARIANTS, 'NORD', LIMIT))).toBe('rule_changed')
      expect(refusal(() => whatToSay(changed, VARIANTS, 'NORD', missing))).toBe('rule_changed')
    }
  })

  test('what only the fork does is added for it, and a rule that the agent named with it stays as it is', () => {
    const added = finding({ kind: 'only', ref: 'REQ-REF-001', rule: 'A refund over 500 EUR waits for a manager.', fork: 'A refund is paid at most once a day.' })
    expect(marks(DOC, 'NORD', added)).toEqual(marks(DOC, 'NORD', finding({ rule: null, fork: 'A refund is paid at most once a day.' })))
    expect(marks(DOC, 'NORD', added).map((m) => m.kind)).toEqual(['added'])
  })

  test('a value that nobody gave for the customer is not suggested along', () => {
    const open = DOC.replace('A refund over 500 EUR waits for a manager.', 'A refund over {Limit} waits for a manager.\n\n  _Value: Limit: SUED: 200 EUR_\n')
    expect(marks(open, 'NORD', finding({ rule: null, fork: 'Refunds are exported.' })).map((m) => m.kind)).toEqual(['added'])
  })
})

test('what can be said: a rule that differs or is missing, something only the fork does, a feature that is missing as a whole', () => {
  expect([LIMIT, finding({ ref: 'R', rule: 'x', fork: null }), finding({ rule: null, fork: 'x' }), finding({ rule: null, fork: null }), finding({ rule: 'x', fork: 'y', kind: 'only' }), finding({ rule: null, fork: 'x', kind: 'different' })].map(canBeSaid)).toEqual([true, true, true, false, true, true])
  expect([isWithout({ verdict: 'missing', findings: [] }), isWithout({ verdict: 'missing', findings: [LIMIT] }), isWithout({ verdict: 'unknown', findings: [] })]).toEqual([true, false, false])
})
