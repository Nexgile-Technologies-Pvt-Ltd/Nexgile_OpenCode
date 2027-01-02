/**
 * OLD-7: what Excel, the pages and the PDF say of a rule, a difference and a grade: all that is known of it, in the same words, and a
 * sentence where something is not there.
 */
import { describe, expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { translator } from '../../doc-files/words.ts'
import { writeExcel } from '../excel.ts'
import type { Content, DataRule, OldSystemData } from '../form.ts'
import { pagesOf } from '../pages.ts'
import { volumesOf } from '../pdf.ts'
import { workbookOf } from '../sheets.ts'
import { headLines, labelled, ruleName, Words } from '../words.ts'
import { readExcel } from './read-excel.ts'
import { data, difference, rule, uid } from './world.ts'

const t = translator()
const w = new Words(t)
/** What somebody reads of each form, in one line. */
function read(d: OldSystemData): { excel: string; pages: string; pdf: string } {
  const flat = (text: string) => text.replace(/\s+/g, ' ')
  const pages = Object.values(unzipSync(pagesOf(d, t))).map((b) => strFromU8(b).replace(/<style>.*?<\/style>/s, '').replace(/<br>|<[^>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&'))
  const texts = (node: unknown): string => {
    const { type, text, content } = node as { type?: string; text?: string; content?: unknown[] }
    return type === 'text' ? text! : (content ?? []).map((c) => texts(c)).join((content?.[0] as { type?: string } | undefined)?.type === 'paragraph' ? ' ' : '')
  }
  const excel = [...readExcel(writeExcel(workbookOf(d, t)))].map(([name, rows]) => `[${name}] ${rows.map((r) => Object.values(r).join(' | ')).join('\n')}`).join('\n')
  return { excel: flat(excel), pages: flat(pages.join('\n')), pdf: flat(volumesOf(d, t).flatMap((v) => Object.values(v.documents).map((x) => texts((x.text as { json: unknown }).json))).join('\n')) }
}
const inAll = (d: OldSystemData, ...words: string[]) => {
  for (const [form, text] of Object.entries(read(d))) for (const word of words) expect([form, text.includes(word) ? word : `${word} is not in ${text.slice(0, 3_000)}`]).toEqual([form, word])
}
const A = uid(2, 0)
const place = (over: object = {}) => ({ repository: 'acme/policies', path: 'cobol/RATE.cbl', from: 7, to: 9, commit: 'a'.repeat(40), url: 'https://git.test/acme/policies/blob/a/cobol/RATE.cbl#L7-L9', test: false, ...over })

describe('a rule', () => {
  test('is there with all that is known of it', () => {
    const one = rule(2, A, {
      ref: 'REQ-1',
      text: 'The young pay 80 percent.',
      reason: 'Both programs say it.',
      kind: 'mixed',
      checked: 'decided',
      confirmed: { by: 'Expert 7', at: '2026-12-01T10:00:00.000Z' },
      code: [place(), place({ from: 12, to: 12 }), place({ path: 'cobol/OTHER.cbl', from: 1, to: 2, commit: null, url: null })],
      handbook: { file: 'Tariffs.docx', heading: ['Rates', 'The young'], page: 14, quote: 'Young people pay less.' },
      differences: [1],
      tests: [{ key: 'TC-9', title: 'A young driver' }],
    })
    const d = data(1, { rules: [one], differences: [difference(1, one)] })
    inAll(d, 'REQ-1', 'The young pay 80 percent.', 'Confirmed by a person', 'Expert 7', 'Both programs say it.', 'A person decided', 'cobol/RATE.cbl:7-9', 'cobol/RATE.cbl:12', 'cobol/OTHER.cbl:1-2', 'aaaaaaaaaaaa', 'Tariffs.docx, Rates, The young, page 14', 'Young people pay less.', 'Another number or value', 'TC-9 A young driver')
    // one line is one line, and one commit is named once in its cell
    for (const text of Object.values(read(d))) expect(text).not.toContain('RATE.cbl:12-12')
    const book = readExcel(writeExcel(workbookOf(d, t)))
    const [head, row] = book.get('Rules')!
    const column = (title: string) => Object.entries(head!).find(([, text]) => text === title)![0]
    expect([row![column('Commit')], row![column('About')]]).toEqual(['aaaaaaaaaaaa', w.kind('mixed')])
    expect(book.get('Evidence')!.slice(1).map((r): unknown[] => [r.B, r.C, r.D, r.E, r.F ?? null])).toEqual([['acme/policies', 'cobol/RATE.cbl', 7, 9, 'a'.repeat(40)], ['acme/policies', 'cobol/RATE.cbl', 12, 12, 'a'.repeat(40)], ['acme/policies', 'cobol/OTHER.cbl', 1, 2, null]])
  })

  test('what a meeting decided is not said to be without evidence: of what kind its other sources are, and how many', () => {
    const [decided, bare] = [rule(0, A, { ref: 'REQ-1', state: 'without_evidence', code: [], sources: [{ kind: 'knowledge', count: 2 }, { kind: 'statement', count: 1 }] }), rule(1, A, { ref: 'REQ-2', state: 'without_evidence', code: [] })]
    inAll(data(1, { rules: [decided] }), 'Not from the code', 'Also rests on', 'Knowledge: 2, Statement: 1')
    inAll(data(1, { rules: [bare] }), 'Without evidence')
    for (const text of [...Object.values(read(data(1, { rules: [decided] }))).map((x) => x.split('REQ-1').slice(1).join('')), read(data(1, { rules: [bare] })).pages]) expect(text).not.toMatch(/Without evidence.*Knowledge/)
    // a rule of the code can have them too: its state is that of the code
    inAll(data(1, { rules: [rule(0, A, { ref: 'REQ-3', state: 'read', sources: [{ kind: 'web', count: 1 }] })] }), 'Web page: 1')
  })

  test('that somebody calls it wrong stands with it in every form, with their words, and how many there are at the beginning', () => {
    const said = [
      { by: 'Expert 3', at: '2026-12-02T09:30:00.000Z', right: '=Late from day 16', codeWrong: false },
      { by: 'Expert 4', at: '2026-12-03T09:30:00.000Z', right: null, codeWrong: false },
      { by: null, at: '2026-12-04T09:30:00.000Z', right: '<b>90</b> percent', codeWrong: true },
    ]
    const d = data(1, { rules: [rule(0, A, { ref: 'REQ-1', checked: 'agrees', otherwise: said })], differences: [] })
    inAll(d, 'Somebody says otherwise', 'Expert 3, 2026-12-02 09:30 UTC: This rule is not right. Right is: =Late from day 16', 'Expert 4, 2026-12-03 09:30 UTC: This rule is not right.', 'The code does it wrong. Right is: <b>90</b> percent')
    for (const [form, text] of Object.entries(read(d))) expect([form, /Rules that somebody calls wrong\W+1\b/.test(text)]).toEqual([form, true])
    // nobody: not a word of it
    const nobody = read(data(1, { rules: [rule(0, A, { ref: 'REQ-1', otherwise: [] })], differences: [] }))
    for (const text of [nobody.pages, nobody.pdf]) expect(text).not.toMatch(/says otherwise|calls wrong/)
    expect(nobody.excel).not.toContain('calls wrong')
  })

  test('that the code does something else today stands right below the rule in every form, with what is known and decided, and how many there are at the beginning', () => {
    const at = '2026-12-04T09:30:00.000Z'
    const none = { does: null, right: null, projectDifferences: [], openPoint: null, at, work: [] }
    const known: DataRule['codeToday'] = [
      { ...none, why: 'code_is_wrong', does: '=45 days (from <b>day 46</b>)', projectDifferences: [3, 5], openPoint: 13, work: [{ key: 'POL-2', title: 'The code says 45' }, { key: 'BUG-1', title: 'It should be 60' }] },
      { ...none, why: 'code_is_wrong', right: 'After 60 days.', openPoint: 14 },
      { ...none, why: 'undecided', projectDifferences: [7] },
      { ...none, why: 'new_words', at: null },
      { ...none, why: 'changed' },
      { ...none, why: 'changed', at: null },
    ]
    const d = data(2, { rules: [rule(0, A, { ref: 'REQ-1', text: 'A contract lapses after 60 days.', checked: 'decided', codeToday: known }), rule(1, A, { ref: 'REQ-2' })], differences: [] })
    const said = [
      'The code does something else today: “=45 days (from <b>day 46</b>)”. A person decided that the code is wrong (differences 3 and 5 on the page “Code and documents”, OP-13). It is to be changed with POL-2 and BUG-1.',
      'This is what the code does today, and a person decided that it is wrong (OP-14). Right is: “After 60 days.”',
      'The code does something else today. Nobody has decided yet which of the two is right (difference 7 on the page “Code and documents”).',
      'This was read beside the code again, and the code does not do exactly this today. New words wait in the project, and nobody has accepted them yet.',
      'Its lines of code were changed on 2026-12-04 09:30 UTC, and nobody has compared them with this text since.',
      'Its lines of code were changed, and nobody has compared them with this text since.',
    ]
    expect(w.codeToday(d.rules[0]!)).toEqual(said)
    inAll(d, ...said, 'Not what the code does today', '1 rule. The file says so beside it, and what is known of the code.')
    // it is the first thing after the words of the rule
    for (const [form, text] of Object.entries(read(d))) expect([form, text.slice(text.indexOf('A contract lapses after 60 days.')).indexOf('Careful') < 45 || form === 'excel']).toEqual([form, true])
    const book = readExcel(writeExcel(workbookOf(d, t)))
    const [head, first, second] = book.get('Rules')!
    const [letter] = Object.entries(head!).find(([, text]) => text === 'Careful: the code today')!
    expect([String(first![letter]), String(second![letter] ?? '')]).toEqual([said.join('\n'), ''])
    expect(w.stateOf({ ...d.rules[0]!, state: 'read' })).toBe('Read earlier in the code')
    expect([w.stateOf({ ...d.rules[0]!, state: 'read', codeToday: [known[1]!] }), w.stateOf({ ...d.rules[0]!, state: 'confirmed' })]).toEqual(['Read in the code', 'Confirmed by a person'])
    inAll(d, 'Numbers such as POL-1, BUG-1 and OP-1 are work, bugs and questions of the project.')
    // a rule that nothing speaks against has not a word of it
    const { pages, pdf } = read(data(1, { rules: [rule(1, A, { ref: 'REQ-2' })], differences: [] }))
    for (const text of [pages, pdf]) expect(text).not.toMatch(/Careful|Not what the code does/)
  })

  test('among the differences from the handbook it stands too: their words are those of the comparison, and not what the code does today', () => {
    const known: DataRule['codeToday'] = [{ why: 'code_is_wrong', does: 'more than 45 days', right: null, projectDifferences: [3], openPoint: null, at: null, work: [] }]
    const [one, other] = [rule(0, A, { ref: 'REQ-1', text: 'It lapses after 60 days.', state: 'read', codeToday: known, differences: [1] }), rule(1, A, { ref: 'REQ-2', state: 'read', differences: [2] })]
    const d = data(2, { rules: [one, other], differences: [difference(1, one), difference(2, other), difference(3, null)] })
    expect(d.differences.map((x) => x.today.other)).toEqual([true, false, false])
    const said = 'The code does something else today: “more than 45 days”. A person decided that the code is wrong (difference 3 on the page “Code and documents”).'
    // once at the rule and once at its difference, there after the words that were compared
    for (const [form, text] of Object.entries(read(d))) {
      const parts = text.split(said)
      expect([form, parts.length, parts[1]!.includes('It lapses after 60 days.')]).toEqual([form, 3, true])
      expect([form, text.includes('Read earlier in the code'), text.includes('Differences from the handbook')]).toEqual([form, true, true])
    }
    const [head, first, second, third] = readExcel(writeExcel(workbookOf(d, t))).get('Differences from the handbook')!
    const [letter] = Object.entries(head!).find(([, text]) => text === 'Careful: the code today')!
    expect([first![letter], second![letter] ?? '', third![letter] ?? '']).toEqual([said, '', ''])
  })

  test('without a handbook that the reader may open, it says so; what is not known has no line at all', () => {
    const [closed, bare] = [rule(0, A, { ref: 'REQ-1', handbook: null, handbookLeftOut: true }), rule(1, A, { ref: 'REQ-2', text: 'It ends.', reason: null, kind: null, checked: null, state: 'read', code: [], handbook: null, tests: [] })]
    inAll(data(1, { rules: [closed], differences: [] }), 'Left out: whoever published this may not open the file')
    const { pages, pdf } = read(data(1, { rules: [bare], differences: [], sample: null }))
    for (const label of ['Why', 'Lines of code', 'Place in the handbook', 'Tests', 'What the handbook says', 'Read again beside the code']) for (const text of [pages, pdf]) expect(text).not.toContain(label)
    expect(pages).toContain('State Read in the code')
    expect(pdf).toContain('State: Read in the code')
  })

  test('the repository is named with a place only where there are several', () => {
    const one = rule(0, A, { ref: 'REQ-1', code: [place()] })
    const other = rule(1, A, { ref: 'REQ-2', code: [place({ repository: 'acme/billing', path: 'BILL.cbl' })] })
    const commits = [{ commit: 'a'.repeat(40), places: 1 }]
    const single = read(data(1, { rules: [one], differences: [], repositories: [{ name: 'acme/policies', commits }] }))
    for (const text of [single.pages, single.pdf]) expect(text).not.toContain('acme/policies, cobol/RATE.cbl')
    const both = read(data(2, { rules: [one, other], differences: [], repositories: [{ name: 'acme/billing', commits }, { name: 'acme/policies', commits }] }))
    for (const text of [both.pages, both.pdf]) for (const at of ['acme/policies, cobol/RATE.cbl:7-9', 'acme/billing, BILL.cbl:7-9']) expect(text).toContain(at)
  })

  test('without a number it is called by its words, which are there once; long ones are cut in the name alone', () => {
    const short = 'A policy ends after sixty days.'
    const long = `${'A policy that nobody paid for ends after sixty days and '.repeat(3)}is written off.`
    expect([ruleName({ ref: null, text: short }), ruleName({ ref: null, text: 'x'.repeat(60) }), ruleName({ ref: null, text: 'x'.repeat(61) }), ruleName({ ref: 'REQ-1', text: long })]).toEqual([short, 'x'.repeat(60), `${'x'.repeat(59)}…`, 'REQ-1'])
    const { pdf } = read(data(1, { rules: [rule(0, A, { ref: null, text: short, code: [] })], differences: [], sample: null }))
    expect(pdf.split(short)).toHaveLength(2)
    expect(read(data(1, { rules: [rule(0, A, { ref: null, text: long, code: [] })], differences: [], sample: null })).pdf).toContain(long)
  })

  test('of many places the PDF and the sheet of rules name the first ones and how many more; the pages and the sheet of evidence have them all', () => {
    const many = rule(0, A, { code: Array.from({ length: 30 }, (_, i) => place({ from: 100 + i, to: 100 + i })) })
    const d = data(1, { rules: [many], differences: [] })
    const { excel, pages, pdf } = read(d)
    expect(pages).toContain('RATE.cbl:129')
    expect(excel).toMatch(/RATE\.cbl:100 .*and \d+ more places, in the sheet Evidence/)
    expect(readExcel(writeExcel(workbookOf(d, t))).get('Evidence')!.slice(1).map((r) => r.D)).toEqual(many.code.map((l) => l.from))
    expect(pdf).toContain('RATE.cbl:100')
    expect(pdf).not.toContain('RATE.cbl:129')
    expect(pdf).toMatch(/and \d+ more places/)
  })
})

describe('a difference', () => {
  const one = rule(0, A, { ref: 'REQ-1' })

  test('has both sides, and what a person decided and why', () => {
    const decided = difference(1, one, { state: 'decided', openPoint: 17, amount: 1234.5, decision: { outcome: 'code', reason: 'The board decided it in 2012.', by: 'Expert 3', at: '2026-12-02T10:00:00.000Z' } })
    const d = data(1, { rules: [one], differences: [decided] })
    inAll(d, 'After how many days is a premium late?', 'Handbook 1998.docx, Premiums, page 13', '=30 days', w.decision(decided), 'The board decided it in 2012.', 'Expert 3')
    // it is asked, or an expert was asked and has not answered: then that is where it stands, whatever was said before
    expect([w.decision({ state: 'open', decision: null }), w.decision({ state: 'asked', decision: { ...decided.decision!, outcome: 'expert' } }), w.decision({ state: 'open', decision: decided.decision })]).toEqual([t('specs.oldSpecs.difference.state.open'), t('specs.oldSpecs.difference.state.asked'), t('specs.oldSpecs.difference.state.open')])
    expect([w.decision({ state: 'decided', decision: decided.decision }), w.decision({ state: 'decided', decision: { ...decided.decision!, outcome: 'handbook' } }), w.decision({ state: 'decided', decision: { ...decided.decision!, outcome: 'expert' } })]).toEqual([t('specs.oldSystemFiles.file.decided.code'), t('specs.oldSystemFiles.file.decided.handbook'), t('specs.oldSpecs.difference.state.decided')])
    // QAL-2: below a note that the code is wrong about another thing, "the code is right" was read as the opposite of it
    expect(w.decision(decided)).not.toMatch(/code is right/i)
    // settled at its open point, without a word about the two sides: where, so that somebody can look
    expect([w.decision({ state: 'decided', decision: null, openPoint: 13 }), w.decision({ state: 'open', decision: null, openPoint: 13 }), w.decision({ state: 'decided', decision: null, openPoint: null })]).toEqual(['Decided at the open point OP-13', t('specs.oldSpecs.difference.state.open'), t('specs.oldSpecs.difference.state.decided')])
  })

  test('whose handbook the reader may not open says that', () => {
    inAll(data(1, { rules: [{ ...one, handbook: null }], differences: [difference(1, one, { leftOut: true, handbook: [] })] }), 'Left out: whoever published this may not open the file')
  })

  test('there is none: Excel and the pages say so, and the PDF has no chapter of it', () => {
    const { excel, pages, pdf } = read(data(1, { rules: [one], differences: [] }))
    for (const text of [excel, pages]) expect(text).toContain('Code and handbook differ nowhere in this choice.')
    expect(pdf).not.toContain('Where the code and the old handbook do not say the same')
  })

  test('a question ends as one', () => {
    expect([labelled('How sure is it?'), labelled('Rules')]).toEqual(['How sure is it? ', 'Rules: '])
  })
})

describe('the sample', () => {
  const sample = data(2).sample!

  test('each grade with what is right instead', () => {
    const { excel, pages } = read(data(2))
    for (const text of [excel, pages]) for (const word of ['Not after 14 days.', w.answer('nearly'), 'Expert 1']) expect(text).toContain(word)
  })

  test('nobody drew one, or it is still graded: a sentence says which', () => {
    const [none, open] = [read(data(2, { sample: null })), read(data(2, { sample: { ...sample, endedAt: null, grades: [] } }))]
    for (const form of ['excel', 'pages'] as const) {
      expect(none[form]).toContain('Nobody graded a sample of the rules yet.')
      expect(open[form]).toContain('The sample is still graded, so single answers are not in this file.')
      expect(open[form]).not.toContain('Nobody graded a sample')
    }
  })

  test('too few were graded to say it: how many there were, and no number of percent', () => {
    const lines = headLines(data(2, { sample: { ...sample, figure: null } }), t)
    expect(lines.find((l) => l.label === 'How that was found')!.text).toContain('Experts graded 2 of them, which is too few')
    expect(lines.find((l) => l.label === 'How sure is it?')!.text).toBe('Not known. Experts did not grade enough rules yet.')
  })
})

describe('what stands in front', () => {
  const lines = (over: Partial<Content>, n = 12) => Object.fromEntries(headLines(data(n, over), t).map((l) => [l.label, l.text]))

  test('only the kinds of proof that there are, and whom the files name', () => {
    const d = data(1, { rules: [rule(0, A, { state: 'read' })] })
    expect(headLines(d, t).find((l) => l.label === 'What the others rest on')!.text).toBe('Read in the code: 1')
    expect(lines({ people: 'numbered' }).People).toContain('do not name people')
    expect(lines({ people: 'named' }).People).toBeUndefined()
  })

  test('the code: no more than three commits of one repository, and one without a commit by its name', () => {
    const commits = [1, 2, 3, 4].map((n) => ({ commit: String(n).repeat(40), places: 5 - n }))
    const text = lines({ repositories: [{ name: 'acme/policies', commits }, { name: 'acme/upload', commits: [] }] })['Read from the code']!
    expect(text).toBe('acme/policies at 111111111111 (4 places), acme/policies at 222222222222 (3 places), acme/policies at 333333333333 (2 places), acme/upload')
    expect(lines({ repositories: [] })['Read from the code']).toBe('No rule names lines of code.')
  })
})

test('the files hold no time of their own: whoever makes them tomorrow gets the same bytes', () => {
  const d = data(3)
  for (const zip of [writeExcel(workbookOf(d, t)), pagesOf(d, t)]) {
    const view = new DataView(zip.buffer, zip.byteOffset)
    let files = 0
    // each file in it begins with this number; its time and its day are those of the first of January 1980
    for (let at = 0; view.getUint32(at, true) === 0x04034b50; files++) {
      expect(view.getUint32(at + 10, true)).toBe(0x0021_0000)
      at += 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true) + view.getUint32(at + 18, true)
    }
    expect(files).toBeGreaterThan(3)
  }
})

test('a person with a name in Arabic keeps their place beside the day in every form, and nothing holds it in the data for other programs (#2509)', () => {
  const [name, sign] = ['كريم', '\u200e']
  const d = data(1, { rules: [rule(0, A, { ref: 'REQ-1', text: name, state: 'confirmed', confirmed: { by: name, at: '2026-12-01T10:00:00.000Z' }, otherwise: [{ by: name, at: '2026-12-02T09:30:00.000Z', right: null, codeWrong: false }] })], differences: [] })
  inAll(d, `${name}${sign}, 2026-12-02 09:30 UTC: `)
  // the table has a column for the name and one for the time
  for (const form of [read(d).pages, read(d).pdf]) expect(form).toContain(`${name}${sign}, 2026-12-01 10:00 UTC`)
  // a cell of the table takes its direction from its first letter, and a cell with the name alone is as somebody typed it
  const cells = workbookOf(d, t).sheets.flatMap((s) => s.rows.flat()).filter((cell) => typeof cell === 'string')
  expect(cells.some((cell) => cell.startsWith(`${sign}${name}${sign}, 2026-12-02`))).toBe(true)
  expect(cells).toContain(name)
  expect(JSON.stringify(d)).not.toContain(sign)
})
