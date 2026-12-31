import { describe, expect, test } from 'bun:test'
import { changedInMore, changedWords, changeKeyOf, turnedFacts, whatChanged } from '../what-changed.ts'

const PAGE = `# Approve an invoice

Invoices above 5,000 euros need a second approval. The Finance Lead gives it within 14 days.

## Behaviour and rules

- **REQ-APR-001** WHEN an invoice is above 5,000 euros THE SYSTEM SHALL ask the Finance Lead for a second approval.
- **REQ-APR-002** THE SYSTEM SHALL remind the approver after 14 days and again after 21 days.
- **REQ-APR-003** A manager can skip the approval of an invoice that a customer has paid twice.

| Limit | Value |
| --- | --- |
| Rows of one import | 5,000 |
`
const says = (before: string, after: string, known: string[] = []) => whatChanged(before, after, { kind: 'feature', known }).map((c) => [c.facts.kind, c.was, c.now, c.ref])
const swap = (...pairs: Array<[string, string]>) => pairs.reduce((text, [a, b]) => {
  expect(text).toContain(a)
  return text.replace(a, b)
}, PAGE)

describe('what changed in a page (SOU-3)', () => {
  test('a value has another one, with the number of its criterion and both sentences', () => {
    const [change, ...more] = whatChanged(PAGE, swap(['above 5,000 euros THE', 'above 10,000 euros THE']), { kind: 'feature' })
    expect(more).toEqual([])
    expect(change).toMatchObject({ was: '5,000 euros', now: '10,000 euros', ref: 'REQ-APR-001' })
    expect(change!.before).toContain('WHEN an invoice is above 5,000 euros')
    expect(change!.after).toContain('WHEN an invoice is above 10,000 euros')
  })

  test('the same change in two sentences is one, and two values in one sentence are two', () => {
    expect(says(PAGE, PAGE.replaceAll('5,000 euros', '10,000 euros'))).toEqual([['value', '5,000 euros', '10,000 euros', null]])
    expect(says(PAGE, swap(['after 14 days and again after 21 days', 'after 10 days and again after 30 days']))).toEqual([['value', '14 days', '10 days', 'REQ-APR-002'], ['value', '21 days', '30 days', 'REQ-APR-002']])
  })

  test('5,000 rows are not 5,000 euros: each has a key of its own, and the way back has the turned one', () => {
    const [euros] = whatChanged(PAGE, swap(['above 5,000 euros THE', 'above 10,000 euros THE']), { kind: 'feature' })
    const [rows] = whatChanged(PAGE, swap(['| 5,000 |', '| 10,000 |']), { kind: 'feature' })
    expect(rows).toMatchObject({ was: '5,000', now: '10,000' })
    expect(rows!.key).not.toBe(euros!.key)
    const [back] = whatChanged(swap(['above 5,000 euros THE', 'above EUR 10k THE']), PAGE, { kind: 'feature' })
    expect(back!.key).toBe(changeKeyOf(turnedFacts(euros!.facts)!))
  })

  test('a name is another one now', () => {
    expect(says(PAGE, PAGE.replaceAll('Finance Lead', 'Head of Finance'))).toEqual([['name', 'Finance Lead', 'Head of Finance', null]])
    // a word that the project keeps a list of is one without a capital, too
    expect(says(PAGE, swap(['skip the approval of an invoice', 'skip the approval of a bill']), ['invoice'])).toEqual([['name', 'invoice', 'bill', 'REQ-APR-003']])
  })

  test('a rule that was taken back is gone; one that moved, or was only worded otherwise, is not', () => {
    const line = '- **REQ-APR-003** A manager can skip the approval of an invoice that a customer has paid twice.\n'
    expect(says(PAGE, PAGE.replace(line, ''))).toEqual([['rule', 'A manager can skip the approval of an invoice that a customer has paid twice.', null, 'REQ-APR-003']])
    expect(says(PAGE, PAGE.replace(line, '').replace('## Behaviour and rules\n\n', `## Business rules\n\n${line}`))).toEqual([])
    expect(says(PAGE, swap(['A manager can skip the approval of an invoice that', 'A manager may leave out the approval of an invoice that']))).toEqual([])
  })

  test('the number of a rule in a change only counts in its page', () => {
    const spec = '# Requirements\n\n### Requirement 1: Approval\n\n**User Story:** As a lead, I want to approve, so that nobody pays twice.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice is above the limit THE SYSTEM SHALL ask for a second approval.\n2. WHEN a manager asks for it THE SYSTEM SHALL skip the second approval of an invoice.\n'
    const [gone] = whatChanged(spec, spec.replace(/2\. WHEN[^\n]*\n/, ''), { kind: 'requirements' })
    expect(gone).toMatchObject({ facts: { kind: 'rule', ref: null }, ref: '1.2', now: null })
  })

  test('nothing for the same text, another wording, a new sentence, a value that went and a page that was written anew', () => {
    expect(says(PAGE, PAGE)).toEqual([])
    expect(says(PAGE, swap(['need a second approval', 'have to be approved twice']))).toEqual([])
    expect(says(PAGE, `${PAGE}\nAn invoice above 20,000 euros needs three people.\n`)).toEqual([])
    expect(says(PAGE, swap([' within 14 days', '']))).toEqual([])
    expect(says('', PAGE)).toEqual([])
    expect(says(PAGE.replaceAll(/\*\*REQ-APR-\d+\*\* /g, ''), '# Something else\n\nA page about holidays, with 30 days for everybody.\n')).toEqual([])
    const many = (n: number) => Array.from({ length: 12 }, (_, i) => `- **REQ-X-${100 + i}** THE SYSTEM SHALL keep the file number ${i} of kind ${String.fromCharCode(97 + i)}${i}x for ${n + i} days.`).join('\n')
    expect(says(many(10), '# Empty\n')).toEqual([])
    expect(whatChanged(many(10), many(300), { kind: 'feature' }).length).toBeLessThanOrEqual(8)
  })
})

describe('the blanks of a template are no rules', () => {
  // what a new page has before somebody writes in it, and what stands there afterwards
  const blank = '# Pay the deposit\n\n## Requirements\n\n### REQ-PD-001: <requirement title>\n\n**User Story:** As a <role>, I want <capability>, so that <benefit>\n\n#### Acceptance Criteria\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n2. IF <unwanted condition> THEN THE <system> SHALL <response>\n'
  const written = blank
    .replace('<requirement title>', 'Pay a deposit at pick-up')
    .replace('As a <role>, I want <capability>, so that <benefit>', 'As a clerk, I want a deposit for each tool, so that a lost tool is paid')
    .replace('WHEN <trigger> THEN THE <system> SHALL <response>', 'WHEN a customer picks up a tool THEN THE shop SHALL ask for its deposit')

  for (const kind of ['feature', 'requirements']) {
    test(`${kind}: writing over them, or taking one out, takes no rule back and swaps no name`, () => {
      expect(whatChanged(blank, written, { kind })).toEqual([])
      expect(whatChanged(blank, blank.replace(/2\. IF.*\n/, ''), { kind })).toEqual([])
      expect(whatChanged(blank, '# Pay the deposit\n', { kind })).toEqual([])
      expect(changedInMore(blank, blank.replace(/2\. IF.*\n/, ''), { kind })).toBe(false)
      expect(changedInMore(blank, written, { kind })).toBe(true)
    })
  }

  test('a rule that somebody wrote beside them is one', () => {
    expect(whatChanged(written, blank, { kind: 'feature' }).map((c) => [c.facts.kind, c.was])).toEqual([['rule', 'WHEN a customer picks up a tool THEN THE shop SHALL ask for its deposit']])
  })
})

describe('changedInMore: whether a page says more than other values and names', () => {
  const more = (after: string, before = PAGE) => changedInMore(before, after, { kind: 'feature' })
  const rule = '- **REQ-APR-003** A manager can skip the approval of an invoice that a customer has paid twice.\n'

  test('no: the same text, other values, another name, a rule that is gone, one that moved', () => {
    expect(more(PAGE)).toBe(false)
    expect(more(PAGE.replaceAll('14 days', '3 weeks'))).toBe(false)
    expect(more(PAGE.replaceAll('Finance Lead', 'Head of Finance'))).toBe(false)
    expect(more(PAGE.replaceAll('Finance Lead', 'Head of Finance').replaceAll('14 days', '21 days'))).toBe(false)
    expect(more(PAGE.replace(rule, ''))).toBe(false)
    expect(more(PAGE.replace(rule, '').replace('## Behaviour and rules\n\n', `## Behaviour and rules\n\n${rule}`))).toBe(false)
  })

  test('yes: a new rule, another wording beside the value, a value that went, and a page that was written anew', () => {
    expect(more(`${PAGE}\nAn invoice above 20,000 euros needs three people.\n`)).toBe(true)
    expect(more(PAGE.replace('need a second approval', 'have to be approved twice'))).toBe(true)
    expect(more(PAGE.replace(' within 14 days', ' within 3 weeks, and says why'))).toBe(true)
    expect(more(PAGE.replace(' within 14 days', ''))).toBe(true)
    // a paragraph that is gone is told by nobody: it has no number
    expect(more(PAGE, `${PAGE}\nThe service also looks at the invoices of the last month, every night.\n`)).toBe(true)
    expect(more(PAGE.replaceAll('14 days', '3 weeks').replace(rule, `${rule}- **REQ-APR-009** THE SYSTEM SHALL keep who skipped it.\n`))).toBe(true)
    const long = (word: string) => Array.from({ length: 450 }, (_, i) => `- **REQ-X-${100 + i}** THE SYSTEM SHALL ${word} the file of kind k${i}x.`).join('\n')
    expect(more(long('keep'), long('delete'))).toBe(true)
  })
})

describe('changedWords: the lines of a page that are other ones', () => {
  const page = (...rules: string[]) => `# Approval\n\n## Requirements\n\n${rules.map((r) => `- ${r}\n`).join('')}`
  const [one, two, three] = ['**AC-APR-001.1** WHEN an invoice comes in THE SYSTEM SHALL ask the owner within 5 days.', '**AC-APR-001.2** THE SYSTEM SHALL print a receipt.', '**AC-APR-001.3** WHEN the owner is away THE SYSTEM SHALL ask the deputy.']

  test('new, changed and gone, in the order of the page; what only moved is none', () => {
    expect(changedWords(page(one, two), page(one.replace('5 days', '10 days'), three))).toEqual([
      { was: expect.stringContaining('within 5 days'), now: expect.stringMatching(/^AC-APR-001\.1 .*within 10 days\.$/) },
      { was: expect.stringContaining('print a receipt'), now: null },
      { was: null, now: expect.stringContaining('ask the deputy') },
    ])
    expect(changedWords(page(one, two), page(two, one))).toEqual([])
    expect(changedWords(page(one), page(one))).toEqual([])
  })
  test('a page that was written anew tells no line apart', () => {
    const many = (word: string) => page(...Array.from({ length: 450 }, (_, i) => `THE SYSTEM SHALL ${word} the file of kind k${i}x.`))
    expect(changedWords(many('keep'), many('delete'))).toEqual([])
  })
})
