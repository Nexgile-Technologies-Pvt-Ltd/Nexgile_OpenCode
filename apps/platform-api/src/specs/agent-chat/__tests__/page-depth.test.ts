/** DPH-4: which requirements of a text that an agent handed in say too little, and what it is told of them. */
import { describe, expect, test } from 'bun:test'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { FEW_CRITERIA, FEW_REASONS, shallowNote, shallowOf, suggestedPage } from '../page-depth.ts'
import { unansweredCases } from '../said-cases.ts'

const criteria = (n: number, of = 'match') => Array.from({ length: n }, (_, i) => `${i + 1}. WHEN step ${i + 1} of ${of} ends THEN THE product SHALL write line ${i + 1}.`).join('\n')
const deep = (id: string, title: string, n: number) => `### ${id}: ${title}\n\n**User Story:** As a clerk, I want ${title.toLowerCase()}, so that I am quick.\n\n#### Acceptance Criteria\n\n${criteria(n, title)}`
const feature = (...parts: string[]) => `# Match invoices\n\n## Overview\n\nInvoices and orders.\n\n## Requirements\n\n${parts.join('\n\n')}\n`
const NOTHING = { few: [], open: [], excused: [], unsaid: [], lines: [], vague: [] }
const CASES = ['Usual way', 'Wrong input', 'No right']

describe('what says too little', () => {
  test('a requirement with fewer criteria than are usual; one that has them is not named', () => {
    const text = feature(deep('REQ-MAT-001', 'Compare', FEW_CRITERIA - 1), deep('REQ-MAT-002', 'Send', FEW_CRITERIA), deep('REQ-MAT-003', 'Decide', 1))
    expect(shallowOf(text, 'feature')).toEqual({ ...NOTHING, few: [{ title: 'Compare', criteria: 7 }, { title: 'Decide', criteria: 1 }] })
  })

  test('a requirement that has a story and no criterion yet', () => {
    const text = feature('### REQ-MAT-001: Compare\n\n**User Story:** As a clerk, I want to compare, so that I am quick.')
    expect(shallowOf(text, 'feature').few).toEqual([{ title: 'Compare', criteria: 0 }])
  })

  test('a requirement that stood on the page already is not named again, whatever its number is now', () => {
    const before = feature(deep('REQ-MAT-001', 'Compare', 3))
    const after = feature(deep('REQ-MAT-004', 'Compare', 4), deep('REQ-MAT-002', 'Send', 2))
    expect(shallowOf(after, 'feature', before).few).toEqual([{ title: 'Send', criteria: 2 }])
  })

  test('a rule of one line beside requirements is named; a page that has only such lines keeps its form', () => {
    const lines = '## Rules\n\n- REQ-MAT-009: The picture of an invoice is kept for 10 years.\n'
    expect(shallowOf(`${feature(deep('REQ-MAT-001', 'Compare', 9))}\n${lines}`, 'feature')).toEqual({ ...NOTHING, lines: ['The picture of an invoice is kept for 10 years.'] })
    expect(shallowOf(`# Match invoices\n\n${lines}`, 'feature')).toEqual(NOTHING)
  })

  test('words that no test can check are named once for each requirement, in the language of the documents; other vague words are not', () => {
    const text = (...lines: string[]) => feature(deep('REQ-MAT-001', 'Compare', 9), `### REQ-MAT-002: Send\n\n**User Story:** As a clerk, I want to send, so that I am quick.\n\n#### Acceptance Criteria\n\n${criteria(8)}\n${lines.map((l, i) => `${i + 9}. ${l}`).join('\n')}`)
    const used = text('THE product SHALL write days and amounts as the person is used to.', 'THE product SHALL show the list as people are used to it.', 'THE product SHALL send it quickly, as the clerk is used to.')
    expect(shallowOf(used, 'feature')).toEqual({ ...NOTHING, vague: [{ title: 'Send', words: ['is used to', 'are used to', 'quickly'] }] })
    // the requirement stood there already: nothing to say of it again
    expect(shallowOf(used, 'feature', used)).toEqual(NOTHING)
    expect(shallowOf(text('WHEN an order has several invoices THEN THE product SHALL compare each with its part.', 'WHEN a clerk opens an invoice to correct it THEN THE product SHALL show the key that is used to sign it.', 'THE product SHALL show the button "Easy".'), 'feature')).toEqual(NOTHING)
    const german = text('Das System MUSS Beträge so schreiben, wie die Person es gewohnt ist.')
    expect(shallowOf(german, 'feature')).toEqual(NOTHING)
    expect(shallowOf(german, 'feature', null, null, 'de').vague).toEqual([{ title: 'Send', words: ['gewohnt'] }])
  })

  test('a requirements document in its own form; a page of another kind and an empty text say nothing', () => {
    const doc = `## Requirements\n\n### Requirement 1: Compare\n\n**User Story:** As a clerk, I want to compare, so that I am quick.\n\n#### Acceptance Criteria\n\n${criteria(5)}\n`
    expect(shallowOf(doc, 'requirements').few).toEqual([{ title: 'Compare', criteria: 5 }])
    for (const kind of ['design', 'system_design', 'product', 'note']) expect(shallowOf(doc, kind)).toEqual(NOTHING)
    expect(shallowOf('', 'feature')).toEqual(NOTHING)
  })
})

describe('what the agent is told', () => {
  test('nothing where nothing is shallow, and nothing where the project asks for no case', () => {
    expect(shallowNote({ ...NOTHING, few: [], lines: [] }, CASES, 'pieces')).toBe('')
    expect(shallowNote({ ...NOTHING, few: [{ title: 'Compare', criteria: 2 }], lines: ['One'] }, [], 'pieces')).toBe('')
  })

  test('which requirements, all cases of the project, and how to add what is missing', () => {
    const few = [{ title: 'Compare', criteria: 1 }, { title: 'Send', criteria: 5 }]
    const pieces = shallowNote({ ...NOTHING, few, lines: [] }, CASES, 'pieces')
    expect(pieces).toStartWith(' This page is not in full depth yet. "Compare" has 1 criterion, "Send" has 5 criteria; 8 to 15 are usual.')
    expect(pieces).toContain('through all 3 cases of the project: "Usual way", "Wrong input", "No right".')
    expect(pieces).toContain('with goesOn: true and the same type and title')
    expect(pieces).toContain('say in cases why')
    expect(shallowNote({ ...NOTHING, few }, CASES, 'page')).toContain('say in cases why')
    expect(shallowNote({ ...NOTHING, few, lines: [] }, CASES, 'page')).toContain('name this suggestion in insteadOf')
    const whole = shallowNote({ ...NOTHING, few, lines: ['Kept for 10 years.'] }, CASES, 'whole')
    expect(whole).toContain('This rule stands as a line of its own: "Kept for 10 years.".')
    expect(whole).toContain('goesOn: false')
    expect(whole).not.toContain('goesOn: true')
    expect(whole).not.toContain('undefined')
  })

  test('words that no test can check: which, where, and what to write in their place', () => {
    const vague = [{ title: 'Send', words: ['is used to', 'quickly'] }]
    for (const where of ['pieces', 'page'] as const) {
      const note = shallowNote({ ...NOTHING, vague }, CASES, where)
      expect(note).toStartWith(' This page is not in full depth yet. No test can check these words: of "Send" "is used to" and "quickly". Write in their place the number, the setting')
      expect(note).toContain(where === 'page' ? 'insteadOf' : 'with goesOn: true and the same type and title')
      expect(note).not.toContain('Take each of them now')
      expect(note).not.toContain('without those lines')
    }
    expect(shallowNote({ ...NOTHING, vague }, [], 'pieces')).toBe('')
    expect(shallowNote({ ...NOTHING, vague, lines: ['Kept for 10 years.'] }, CASES, 'whole')).toContain('goesOn: false')
  })

  test('three short ones of a page may be one requirement, whether the agent said something of their cases or not', () => {
    const short = (title: string) => ({ title, criteria: 2 })
    const [few, excused] = [[short('One approval'), short('Two approvals')], [{ ...short('Three approvals'), cases: ['No right'] }]]
    const note = shallowNote({ ...NOTHING, few, excused }, CASES, 'pieces')
    expect(note).toContain('limits, rights or errors of the same action? Then they are one requirement: hand in the whole page once more with goesOn: false')
    expect(note).toContain('If not: hand in each requirement that changes once more, whole, with goesOn: true')
    // two are not many, and a page that exists is not cut anew
    expect(shallowNote({ ...NOTHING, few }, CASES, 'pieces')).not.toContain('the same action')
    expect(shallowNote({ ...NOTHING, few, excused }, CASES, 'page')).not.toContain('the same action')
  })

  test('many requirements and long titles stay a short note', () => {
    const few = Array.from({ length: 60 }, (_, i) => ({ title: `${i} ${'very long title '.repeat(20)}`, criteria: 3 }))
    const note = shallowNote({ ...NOTHING, few, lines: [] }, CASES, 'pieces')
    expect(note).toContain('and 48 more')
    expect(note.length).toBeLessThan(3_000)
  })

  test('a page with one shallow rule of one line and nothing else is handed in whole', () => {
    expect(shallowNote({ ...NOTHING, few: [], lines: ['Kept for 10 years.'] }, CASES, 'whole')).toContain('without those lines')
  })
})

describe('what the agent says of the cases', () => {
  const cases = [{ id: 'normal_way', name: 'Usual way' }, { id: 'limits', name: 'Below and above each limit' }, { id: 'taken_back', name: 'Taken back' }]
  const all = { normal_way: '1', limits: '?', taken_back: 'a sent letter stays sent' }
  const page = feature(deep('REQ-MAT-001', 'Compare', 3), deep('REQ-MAT-002', 'Send', FEW_CRITERIA), deep('REQ-MAT-003', 'Decide', FEW_CRITERIA + 1))
  const of = (said?: Record<string, unknown>) => shallowOf(page, 'feature', null, { said, cases })

  test('a requirement whose cases are answered, asked or, a few of them, not needed is not named, however short it is', () => {
    expect(of({ Compare: all, 'REQ-MAT-002: Send': all, 'req-mat-003': all })).toEqual(NOTHING)
  })

  test('the cases that nothing answers are named with their requirement; a word about a requirement that is not there does no harm', () => {
    expect(of({ Compare: { ...all, limits: '' }, Send: { normal_way: '1' }, Decide: all, Unknown: {} })).toEqual({ ...NOTHING, open: [{ title: 'Compare', cases: ['Below and above each limit'] }, { title: 'Send', cases: ['Below and above each limit', 'Taken back'] }] })
  })

  test('a short requirement with many reasons is named with the cases that it leaves out; a few reasons, and a long one, are fine', () => {
    const many = Array.from({ length: FEW_REASONS + 3 }, (_, i) => ({ id: `case_${i}`, name: `Case ${i}` }))
    const reasons = (n: number) => ({ normal_way: '1', ...Object.fromEntries(many.map((c, i) => [c.id, i < n ? 'the product does it by itself' : '2'])) })
    const about = (said: Record<string, unknown>) => shallowOf(page, 'feature', null, { said, cases: [cases[0]!, ...many] })
    expect(about({ Compare: reasons(FEW_REASONS), Send: reasons(FEW_REASONS + 3), Decide: reasons(FEW_REASONS + 3) })).toEqual(NOTHING)
    const found = about({ Compare: reasons(FEW_REASONS + 1), Send: reasons(0), Decide: reasons(0) })
    expect(found).toEqual({ ...NOTHING, excused: [{ title: 'Compare', criteria: 3, cases: ['Case 0', 'Case 1', 'Case 2', 'Case 3'] }] })
    const note = shallowNote(found, CASES, 'pieces')
    expect(note).toContain('You left out as not needed: of "Compare", which has 3 criteria, "Case 0", "Case 1", "Case 2", "Case 3". Look at each of them once more')
    expect(note).toContain('through those cases.')
    expect(note).toContain('with goesOn: true and the same type and title')
    // it is named once: with the page as it was, nothing more is said
    expect(shallowOf(page, 'feature', page, { said: { Compare: reasons(FEW_REASONS + 3) }, cases: [cases[0]!, ...many] })).toEqual(NOTHING)
  })

  test('without a word about the cases the short ones are counted and the others are asked for', () => {
    for (const said of [undefined, {}, { Compare: 'all of them' }]) expect(of(said)).toEqual({ ...NOTHING, few: [{ title: 'Compare', criteria: 3 }], unsaid: ['Send', 'Decide'] })
    // where nobody could say it (a suggestion to a page), only the short ones
    expect(shallowOf(page, 'feature').unsaid).toEqual([])
  })

  test('each way to write it down, and what does not count', () => {
    const [requirement] = casedRequirementsOf(page, 'feature')
    const says = (value: unknown, id = 'limits') => unansweredCases(requirement!, { Compare: { ...all, [id]: value } }, cases)!.unsaid.length === 0
    for (const good of [1, '3', '1, 2', '2 and 3', [1, 2], ['AC-MAT-001.3'], 'criterion 2', 'criteria 1-3', '1.3', '2: refuses it', '?', '? how many', 'a question asks it', '- no number here', 'es gibt keine Grenze', '制限のない一覧を表示するだけ']) expect([good, says(good)]).toEqual([good, true])
    for (const bad of ['', ' ', null, undefined, 0, '4', '1, 9', '-', 'n/a', 'no', {}, [], [['1']], true]) expect([bad, says(bad)]).toEqual([bad, false])
    // the usual way always applies
    expect([says('does not apply here', 'normal_way'), says('2', 'normal_way')]).toEqual([false, true])
    // by the name of the case instead of its id
    expect(unansweredCases(requirement!, { compare: { 'Usual way': '1', 'below and above each limit': '?', 'Taken back': '3' } }, cases)).toEqual({ unsaid: [], excused: [] })
    // a reason is no answer, unless it names the rule that holds the case
    const excused = (value: unknown) => unansweredCases(requirement!, { Compare: { ...all, taken_back: value } }, cases)!.excused.length === 1
    for (const reason of ['a sent letter stays sent', 'not needed: nobody decides anything', 'nicht nötig: niemand entscheidet etwas']) expect([reason, excused(reason)]).toEqual([reason, true])
    for (const held of ['not here: REQ-MAT-009 holds it for every step', 'AC-MAT-009.2 says it', 'siehe REQ-9', '2', '?']) expect([held, excused(held)]).toEqual([held, false])
  })

  test('a very long word is read at once', () => {
    const [requirement] = casedRequirementsOf(page, 'feature')
    const started = performance.now()
    for (const long of ['1'.repeat(200_000), `${'a-'.repeat(100_000)}!`, '1,'.repeat(100_000), ' '.repeat(200_000), 'AB-'.repeat(100_000)]) unansweredCases(requirement!, { Compare: { ...all, limits: long } }, cases)
    expect(performance.now() - started).toBeLessThan(500)
  })

  test('what it is told: the cases without an answer, and only those', () => {
    const note = shallowNote(of({ Compare: { ...all, limits: '' }, Send: all, Decide: all }), CASES, 'pieces')
    expect(note).toContain('Nothing answers these cases: of "Compare" "Below and above each limit". Take each of them now, before another page, through those cases.')
    expect(note).toContain('hand in each requirement that changes once more, whole, with goesOn: true')
    expect(note).not.toContain('are usual')
    expect(shallowNote(of({ Compare: all }), CASES, 'pieces')).toContain('You did not say in cases what answers the cases of "Send", "Decide". Take each of them now, before another page, through all 3 cases of the project')
  })
})

describe('the requirements that a suggestion brings into a page', () => {
  const few = (text: string, replaced: string | null = null, kind = 'feature') => {
    const page = suggestedPage(text, kind, replaced)
    return page === null ? null : shallowOf(page, kind).few.map((r) => [r.title, r.criteria])
  }
  const [one, two] = [deep('REQ-MAT-002', 'Send', 4), deep('REQ-MAT-003', 'Decide', 3)]
  const more = '\n2. WHEN the amount differs THEN THE product SHALL say so.\n3. IF there is no order THEN THE product SHALL say so.\n\n'

  test('each of them is counted: alone, behind further criteria of the one before, with a section behind them, and as a whole page', () => {
    const both = [['Send', 4], ['Decide', 3]]
    expect(few(`${one}\n\n${two}`)).toEqual(both)
    expect(few(`${more}${one}\n\n${two}`)).toEqual(both)
    expect(few(`${one}\n\n${two}\n\n## Not part of this\n\nPaying.`)).toEqual(both)
    expect(few(feature(`${one}\n\n${two}`))).toEqual(both)
    // further criteria alone, words alone, and a section behind which something else has such a heading
    for (const text of [more, 'Clerks compare invoices.', '## Words\n\n### Order\n\n1. What was ordered.']) expect(few(text)).toEqual([])
  })

  test('in the place of another text: what stands for the example of a template is new, what stands for criteria is not', () => {
    expect(few(one, '### REQ-MAT-001: <title>')).toEqual([['Send', 4]])
    expect(few(one, '')).toEqual([['Send', 4]])
    expect(few(one, `### REQ-MAT-002: Send\n\n1. WHEN a day ends THEN THE product SHALL send it.`)).toBeNull()
    // a heading for a heading is a new name
    expect(few('### REQ-MAT-002: Send to the ledger', '### REQ-MAT-002: Send')).toBeNull()
  })

  test('a kind without cases has none', () => {
    expect(few(one, null, 'design')).toBeNull()
  })
})
