/** MSR-3: every number that rules count, against small fixed pages in three languages. */
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { codeNameIn, countByRules, runKeys } from '../specs-depth/count.ts'
import { openMarksOf, requirementsOf, statementsOf } from '../specs-depth/read-page.ts'
import { parseExport, parseSheet, readExport, ShapeError, type RunExport } from '../specs-depth/shape.ts'
import { meets, NUMBERS, TARGETS } from '../specs-depth/targets.ts'

const FOLDER = join(import.meta.dir, 'fixtures', 'specs-depth')
const text = (file: string) => readFileSync(join(FOLDER, file), 'utf8')
const page = (file: string, name = file, more: Record<string, unknown> = {}) => ({ id: file, name, kind: 'requirements', markdown: text(file), ...more })
const run = (more: Record<string, unknown> = {}): RunExport => parseExport({ format: 1, commit: 'abc1234', product: 'invoices', ...more })
const values = (r: RunExport) => Object.fromEntries(Object.values(countByRules([r]).numbers).map((n) => [n.id, n.value]))
const PRODUCT = ['inbox', 'duplicates', 'approval', 'hand-over', 'overview'].map((n) => page(`product/${n}.md`, n))

describe('the three pages of 30 December', () => {
  test('one page as the agent wrote it has 3 criteria, the deep one 23, and the whole product 27', () => {
    expect(values(run({ pages: [page('matching.md')] }))).toMatchObject({ pages: 1, requirements: 1, criteria: 3, criteriaPerRequirement: 3 })
    expect(values(run({ pages: [page('matching-deep.md')] }))).toMatchObject({ requirements: 5, criteria: 23, criteriaPerRequirement: 4.6, openQuestions: 1 })
    expect(values(run({ pages: [page('matching.md'), ...PRODUCT] }))).toMatchObject({ pages: 6, requirements: 10, criteria: 27, criteriaPerRequirement: 2.7 })
  })

  test('each number is followed to its sentences: as many counted ones as the number says, each on its line', () => {
    const { numbers } = countByRules([run({ pages: [page('matching.md'), ...PRODUCT] })])
    expect(numbers.criteria.evidence).toHaveLength(27)
    expect(numbers.criteriaPerRequirement.evidence.map((e) => e.why)).toContain('4 criteria')
    for (const n of Object.values(numbers)) {
      if (n.unit === 'share' || n.unit === 'count') expect(n.evidence.filter((e) => e.counts)).toHaveLength(n.n)
      for (const e of n.evidence.filter((x) => x.line !== undefined)) {
        const line = text(e.page!).split('\n')[e.line! - 1]!
        expect(line).toContain(e.words.split(' ').slice(0, 5).join(' '))
      }
    }
  })
})

describe('languages and forms', () => {
  test('a German page with its own words for WHEN and IF', () => {
    const [r] = requirementsOf(page('abgleich.md'))
    expect(r).toMatchObject({ id: '1', title: 'Rechnung mit der Bestellung vergleichen' })
    expect(r!.criteria.map((c) => [c.id, c.language, c.testable, c.ears?.pattern])).toEqual([['1.1', 'de', true, 'event'], ['1.2', 'de', true, 'unwanted'], ['1.3', 'de', true, 'unwanted'], ['1.4', 'de', true, 'state']])
    const { numbers } = countByRules([run({ pages: [page('abgleich.md')] })])
    expect(numbers.criteriaForErrors.evidence.filter((e) => e.counts).map((e) => e.id)).toEqual(['1.2', '1.3'])
    expect(numbers.criteriaForLimits.evidence.filter((e) => e.counts).map((e) => e.id)).toEqual(['1.3'])
  })

  test('a French one', () => {
    const [r] = requirementsOf(page('rapprochement.md'))
    expect(r!.criteria.map((c) => [c.id, c.language, c.testable, c.ears?.pattern])).toEqual([['1.1', 'fr', true, 'event'], ['1.2', 'fr', true, 'unwanted'], ['1.3', 'fr', true, 'unwanted']])
    const { numbers } = countByRules([run({ pages: [page('rapprochement.md')] })])
    expect([numbers.criteriaForErrors.n, numbers.criteriaForLimits.n]).toEqual([2, 1])
  })

  test('the page of a feature: rules of one line, lines below a rule, criteria below a heading without a number, a table', () => {
    const read = requirementsOf(page('feature.md', 'Discounts', { kind: 'feature' }))
    expect(read.map((r) => [r.id, r.title.slice(0, 12), r.criteria.length, r.oneLine])).toEqual([
      ['REQ-DIS-001', 'WHEN a custo', 1, true],
      ['REQ-DIS-002', 'IF the code ', 1, true],
      ['REQ-DIS-003', 'The shop tak', 2, false],
      [null, 'Vouchers', 3, false],
      [null, 'Staff see th', 1, true],
      ['REQ-DIS-007', 'IF a discoun', 1, true],
    ])
    expect(read[3]!.story).toStartWith('As a customer')
  })

  test('criteria in a table count, and a table that is an example does not', () => {
    const read = requirementsOf(page('table.md'))
    expect(read.map((r) => [r.id, r.criteria.map((c) => c.id)])).toEqual([['REQ-LIM-001', ['AC-LIM-001.1', 'AC-LIM-001.2']], ['REQ-LIM-002', ['AC-LIM-002.1']]])
    expect(read[0]!.criteria[1]).toMatchObject({ text: 'IF a file has more than 25 MB THEN THE system SHALL refuse it and name the limit.', testable: true })
  })

  test('what no reader sees, what the template left and the same words twice do not count', () => {
    const markdown = ['## Requirements', '### Requirement 1: Send', '#### Acceptance Criteria', '1. WHEN x is sent THEN THE system SHALL keep it.', '2. when X is  sent then the system shall KEEP it.', '3. WHEN <trigger> THEN THE system SHALL <response>', '<!--', '4. WHEN y is sent THEN THE system SHALL keep it.', '-->', '```', '5. WHEN z is sent THEN THE system SHALL keep it.', '```'].join('\n')
    expect(requirementsOf({ kind: 'requirements', markdown })[0]!.criteria.map((c) => c.line)).toEqual([4])
    expect(requirementsOf({ kind: 'design', markdown })).toEqual([])
  })

  test('a requirement without a list has the sentences that are rules, and one without any has none', () => {
    const markdown = '## Requirements\n### Requirement 1: Keep\nThe system SHALL keep each invoice for 10 years.\n### Requirement 2: Later\nTo be written.\n'
    expect(requirementsOf({ kind: 'requirements', markdown }).map((r) => r.criteria.length)).toEqual([1, 0])
    expect(values(run({ pages: [{ id: 'p', name: 'P', kind: 'requirements', markdown }] })).criteriaPerRequirement).toBe(0.5)
  })
})

describe('questions, comments, sources, names, requests', () => {
  test('a question of the list and the same one marked on a page count once', () => {
    const markdown = 'A. [open: who signs, OP-4] B. [open: which limit holds, OP-5] C. [Open: Who pays?] D. [offen: Wer zahlt?]'
    expect(openMarksOf(markdown).map((m) => [m.words, m.point])).toEqual([['who signs', 'OP-4'], ['which limit holds', 'OP-5'], ['Who pays?', null], ['Wer zahlt?', null]])
    const { openQuestions } = countByRules([run({ pages: [{ id: 'p', name: 'P', kind: 'feature', markdown }], questions: [{ id: 'OP-4', page: 'p', text: 'Who signs?' }, { id: 'OP-9', text: 'Which day?' }, { id: 'OP-10', text: 'which day?' }] })]).numbers
    expect(openQuestions).toMatchObject({ value: 5, kinds: { asked: 2, 'marked on a page': 3 } })
  })

  test('comments of the agent by kind, also by the label they begin with; those of people are left out', () => {
    const { comments } = countByRules([run({ comments: [
      { id: 'C1', kind: 'contradicts', text: 'Page 7 says 100.' },
      { id: 'C2', text: '**Gap:** nothing says what happens at night.' },
      { id: 'C3', text: 'Well done.' },
      { id: 'C4', kind: 'missing', text: 'I miss a case.', by: 'person' },
    ] })]).numbers
    expect(comments).toMatchObject({ value: 3, kinds: { contradicts: 1, missing: 1, other: 1 } })
  })

  test('a criterion has a source by its number, by its words, or in the sentence itself', () => {
    const markdown = '## Requirements\n### Requirement 1: A\n#### Acceptance Criteria\n1. THE system SHALL do one.\n2. THE system SHALL do two. (Source: Handbook, page 9)\n3. THE system SHALL do three. #[[file:src/a.ts#L10]]\n4. THE system SHALL do four.\n5. THE system SHALL do five.\n'
    const sources = [{ place: '1.1', kind: 'knowledge', name: 'brief.md', words: 'one is done' }, { place: 'THE system SHALL do four.', kind: 'code', name: 'src/b.ts', words: 'four()' }]
    const { criteriaWithSource } = countByRules([run({ pages: [{ id: 'p', name: 'P', kind: 'requirements', markdown, sources }] })]).numbers
    expect(criteriaWithSource).toMatchObject({ n: 4, of: 5, value: 0.8 })
    expect(criteriaWithSource.evidence.map((e) => e.restsOn?.where)).toEqual(['knowledge: brief.md', 'in the sentence itself', 'in the sentence itself', 'code: src/b.ts', undefined])
  })

  test('pages with the same name, and a change with three tabs is one page', () => {
    const pages = [
      { id: 'a', name: 'Matching', kind: 'requirements', of: 's1' },
      { id: 'b', name: 'Matching', kind: 'design', of: 's1' },
      { id: 'c', name: ' matching', kind: 'feature' },
      { id: 'd', name: 'Inbox', kind: 'feature' },
    ]
    expect(values(run({ pages }))).toMatchObject({ pages: 3, sameNames: 2 })
  })

  test('names of folders, files and code; a word of the business that is a folder too stays one', () => {
    const code = new Set(['orders', 'checkout-web', 'discount'])
    for (const name of ['orders', 'src/orders', 'discount.ts', 'OrderService', 'order_lines', 'apps', 'checkout-web', 'calculateDiscount', 'user-api', '`checkout-web`', 'services\\pay']) expect([name, codeNameIn(name, code)]).not.toEqual([name, null])
    for (const name of ['Orders', 'Import/Export', 'Discount', 'Sign-in', 'sign-in', 'E-mail', 'Hand-over to the ledger', 'PayPal', 'Bestellungen', 'Apps', 'Versand & Zoll', '3D view', 'B2B']) expect([name, codeNameIn(name, code)]).toEqual([name, null])
    const { customerNames } = countByRules([run({ pages: [{ id: 'a', name: 'orders', kind: 'feature', path: ['apps'] }, { id: 'b', name: 'Returns', kind: 'feature', path: ['apps'] }], material: [{ name: 'apps/shop/orders/index.ts' }] })]).numbers
    expect(customerNames).toMatchObject({ n: 1, of: 3 })
    expect(customerNames.target).toEqual({ words: '100 %', met: false })
  })

  test('requests that ended without a result, with the sentence that the person saw', () => {
    const { requestsWithoutResult, cost, time } = countByRules([run({ usd: 0.42, seconds: 600, requests: [
      { id: '1', what: 'Write the page', ended: 'written' },
      { id: '2', what: 'Write it in depth', ended: 'stopped', why: 'The answer took too long and was stopped' },
      { id: '3', what: 'What is this?', ended: 'answered' },
      { id: '4', what: 'Again', ended: 'nothing' },
    ] })]).numbers
    expect(requestsWithoutResult).toMatchObject({ value: 2, of: 4, target: { met: false } })
    expect(requestsWithoutResult.evidence.filter((e) => e.counts).map((e) => e.why)).toEqual(['stopped: The answer took too long and was stopped', 'nothing'])
    expect([cost.value, time.value]).toEqual([0.42, 10])
  })
})

describe('any export', () => {
  const pages = [page('matching-deep.md', 'Matching'), page('feature.md', 'Discounts', { kind: 'feature' }), page('abgleich.md', 'Abgleich'), page('table.md', 'Matching', { id: 'other' })]
  const requests = [{ id: '1', what: 'A', ended: 'failed' as const }, { id: '2', what: 'B', ended: 'written' as const }]

  test('pages, questions and requests in another order change no number and no piece of evidence', () => {
    const a = countByRules([run({ pages, requests })])
    const b = countByRules([run({ pages: [...pages].reverse(), requests: [...requests].reverse() })])
    expect(b).toEqual(a)
    expect(countByRules([run({ pages, requests })])).toEqual(a)
  })

  test('an empty one has no value where nothing was counted, and meets no target', () => {
    const { numbers } = countByRules([run()])
    expect(numbers.criteriaPerRequirement).toMatchObject({ value: null, why: 'there was nothing to count', target: { met: null } })
    expect(numbers.requestsWithoutResult).toMatchObject({ value: null, target: { met: null } })
    expect(numbers.pages.value).toBe(0)
  })

  test('one of 500 pages is counted within ten seconds', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ id: `p${i}`, name: `Page ${i}`, kind: 'requirements', markdown: text('matching-deep.md') }))
    const started = performance.now()
    expect(values(run({ pages: many })).criteria).toBe(500 * 23)
    expect(performance.now() - started).toBeLessThan(10_000)
  })

  test('several of one night: the sum, and each on its own', () => {
    const { numbers, runs } = countByRules([run({ part: 'new', pages: [page('matching.md')] }), run({ part: 'page', pages: [page('matching-deep.md')] })])
    expect(runs.map((r) => r.key)).toEqual(['new: invoices', 'page: invoices'])
    expect(numbers.criteriaPerRequirement).toMatchObject({ n: 26, of: 6, parts: [{ value: 3 }, { value: 4.6 }] })
    expect(runKeys([run(), run()])).toEqual(['page: invoices', 'page: invoices (2)'])
  })
})

describe('the sentences that a source has to support', () => {
  test('no headings, stories, heads of tables or guidance, and nothing that says itself that it is open', () => {
    const markdown = '# Title\n\nPeople pay within 30 days. Late ones get a letter!\n\n**User Story:** As a clerk, I want it, so that it works.\n\nThese count:\n\n- A letter costs 5 euros. [open: who pays it]\n- A second letter costs 8 euros.\n\n| Country | Days |\n| --- | --- |\n| Austria | 14 days |\n\n_Say here who pays._\n'
    expect(statementsOf(markdown)).toEqual([
      { text: 'People pay within 30 days.', line: 3 },
      { text: 'Late ones get a letter!', line: 3 },
      { text: 'A second letter costs 8 euros.', line: 10 },
      { text: 'Austria | 14 days', line: 14 },
    ])
  })
})

describe('what is read', () => {
  test('a folder with export.json and its pages; a file outside of it is refused', () => {
    const folder = mkdtempSync(join(tmpdir(), 'specs-depth-'))
    try {
      mkdirSync(join(folder, 'pages'))
      writeFileSync(join(folder, 'pages', 'm.md'), text('matching.md'))
      const write = (value: unknown) => writeFileSync(join(folder, 'export.json'), JSON.stringify(value))
      write({ format: 1, commit: 'x', pages: [{ id: 'm', name: 'Matching', kind: 'requirements', file: 'pages/m.md' }] })
      expect(values(readExport(folder)).criteria).toBe(3)
      write({ format: 1, commit: 'x', pages: [{ id: 'm', name: 'M', kind: 'requirements', file: '../../../etc/hostname' }] })
      expect(() => readExport(folder)).toThrow('is no file of this export')
      writeFileSync(join(folder, 'export.json'), '{')
      expect(() => readExport(folder)).toThrow(ShapeError)
    } finally {
      rmSync(folder, { recursive: true })
    }
    expect(() => readExport(join(folder, 'gone'))).toThrow('There is no file')
  })

  test('what is wrong is named by its place', () => {
    expect(() => parseExport({ format: 1, commit: 'x', pages: [{ id: 'a', name: 'A' }] })).toThrow('pages.0.kind')
    expect(() => parseExport({ format: 1, commit: 'x', pages: [{ id: 'a', name: 'A', kind: 'x' }, { id: 'a', name: 'B', kind: 'x' }] })).toThrow('two pages have the id a')
    expect(() => parseSheet({ product: 'p', mistakes: [{ number: 1, kind: 'trap', what: 'x', expected: 'laugh' }] })).toThrow('mistakes.0.expected')
    expect(() => parseSheet({ products: [{ product: 'a' }] }, 'b')).toThrow('no product "b"')
    expect(parseSheet({ products: [{ product: 'a' }, { product: 'b' }] }, 'b').product).toBe('b')
  })
})

describe('targets', () => {
  test('are those of the plan', () => {
    expect(Object.fromEntries(TARGETS.map((t) => [t.number, [t.is, t.value]]))).toMatchObject({ criteriaPerRequirement: ['least', 8], casesAnswered: ['least', 0.95], mistakesFound: ['least', 18 / 20], unsupported: ['under', 0.02], requestsWithoutResult: ['most', 0] })
    expect([meets('unsupported', 0.02), meets('unsupported', 0.019), meets('mistakesFound', 18 / 20), meets('mistakesFound', 17 / 20), meets('cost', null), meets('pages', 3)]).toEqual([false, true, true, false, null, null])
  })
  test('each number says in one sentence what it means', () => {
    for (const n of Object.values(NUMBERS)) expect(n.meaning).toMatch(/^[A-Z][^\n]{30,220}\.$/)
  })
})
