import { describe, expect, test } from 'bun:test'
import { changedPieces, exampleSays, isBeside, isBetweenAt, namesBoth, piecesWith, placesBetween, placesOfValue, placeSays, refsOf, sentenceAt, swappedValues, textPieces, valueLanguageOf, type ValuePlace } from '../value-places.ts'
import { betweenPattern } from '../value-search.ts'
import { valuesIn } from '../written-values.ts'

const first = (text: string) => valuesIn(text)[0]!
const LIMIT = first('5,000 euros')
const NEW = first('10,000 euros')
const PAGE = `---
title: Approval
limit: 5000
---
# Invoices above 5,000 euros

An invoice above **5,000** euros needs a second approval. The hosting costs 5,000 euros a month.

## Limits

| Limit | Value (EUR) | Note |
| --- | --- | --- |
| One approval | 5000 | up to 4,999.99 |
| Rows per file | 5,000 rows | no money |
| Two \\| three | 7 | 5.000,00 € |

- **002.1** WHEN an invoice is above EUR 5k
  THE SYSTEM SHALL ask for five thousand
  euros.
- 003.1 A person has 14 days.

\`\`\`yaml
limit_eur: 5000
rows: 5000
\`\`\`

~~~mermaid
A -->|over 5,000 euros| B
~~~

> A note says 5'000 € as well.
`
const found = (text: string, was = LIMIT, isTest = false) => placesOfValue(textPieces(text), was, { isTest })
const short = (p: ValuePlace) => [p.fit, p.piece.kind, p.written, p.piece.line]

describe('the pieces of a page', () => {
  test('are its headings, paragraphs, items, cells and lines of code, with their lines', () => {
    const pieces = textPieces(PAGE)
    expect(pieces.map((p) => `${p.kind} ${p.line}-${p.endLine} ${p.text}`)).toEqual([
      'heading 5-5 Invoices above 5,000 euros',
      'text 7-7 An invoice above 5,000 euros needs a second approval. The hosting costs 5,000 euros a month.',
      'heading 9-9 Limits',
      'cell 11-11 Limit', 'cell 11-11 Value (EUR)', 'cell 11-11 Note',
      'cell 13-13 One approval', 'cell 13-13 5000', 'cell 13-13 up to 4,999.99',
      'cell 14-14 Rows per file', 'cell 14-14 5,000 rows', 'cell 14-14 no money',
      'cell 15-15 Two | three', 'cell 15-15 7', 'cell 15-15 5.000,00 €',
      'text 17-19 002.1 WHEN an invoice is above EUR 5k THE SYSTEM SHALL ask for five thousand euros.',
      'text 20-20 003.1 A person has 14 days.',
      'code 23-23 limit_eur: 5000', 'code 24-24 rows: 5000',
      'drawing 28-28 A -->|over 5,000 euros| B',
      "text 31-31 A note says 5'000 € as well.",
    ])
    expect(pieces[7]).toMatchObject({ row: 'One approval', column: 'Value (EUR)', headings: ['Invoices above 5,000 euros', 'Limits'] })
  })
  test('two pieces of code beside each other, one that is never closed, and nothing at all', () => {
    expect(textPieces('```\na 5\n```\n```sql\nb 6\n```\nc').map((p) => [p.kind, p.text])).toEqual([['code', 'a 5'], ['code', 'b 6'], ['text', 'c']])
    expect(textPieces('```\n5 days').map((p) => p.text)).toEqual(['5 days'])
    expect(textPieces('')).toEqual([])
    expect(textPieces('---\ntitle: x\n---')).toEqual([])
  })
  test('only those that may say the value, when it is asked so', () => {
    const only = placesOfValue(textPieces(PAGE, piecesWith(LIMIT)), LIMIT)
    expect(only.map(short)).toEqual(found(PAGE).map(short))
    expect(textPieces(PAGE, piecesWith(first('400 rows')))).toEqual([])
  })
  test('the sentence around a place', () => {
    const text = 'One. An invoice, e.g. of Art. 5, is due. It ends then! 終わり。次の文です。'
    const of = (words: string) => {
      const at = text.indexOf(words)
      const s = sentenceAt(text, at, at + words.length)
      return text.slice(s.from, s.to)
    }
    expect(of('due')).toContain('is due.')
    expect(of('ends')).toBe('It ends then!')
  })
})

describe('where a page says a value', () => {
  test('in each kind of place, and how sure it is', () => {
    expect(found(PAGE).map(short)).toEqual([
      ['same', 'heading', '5,000 euros', 5],
      ['same', 'text', '5,000 euros', 7],
      ['same', 'text', '5,000 euros', 7],
      ['same', 'cell', '5000', 13],
      ['near', 'cell', '4,999.99', 13],
      ['bare', 'cell', '5,000', 14],
      ['same', 'cell', '5.000,00 €', 15],
      ['same', 'text', 'EUR 5k', 17],
      ['same', 'text', 'five thousand euros', 17],
      ['same', 'code', '5000', 23],
      ['bare', 'code', '5000', 24],
      ['same', 'drawing', '5,000 euros', 28],
      ['same', 'text', "5'000 €", 31],
    ])
  })
  test('each has its sentence, with the value in it', () => {
    const places = found(PAGE)
    for (const p of places) expect(p.sentence.slice(p.at, p.at + p.written.length)).toBe(p.written)
    expect(places.map((p) => p.sentence)).toEqual(expect.arrayContaining(['The hosting costs 5,000 euros a month.', 'One approval, Value (EUR): 5000', 'WHEN an invoice is above EUR 5k THE SYSTEM SHALL ask for five thousand euros.', 'limit_eur: 5000']))
  })
  test('each says the new value in its own way', () => {
    expect(found(PAGE).map((p) => placeSays(p, LIMIT, NEW)?.text)).toEqual(['10,000 euros', '10,000 euros', '10,000 euros', '10000', '9,999.99', '10,000', '10.000,00 €', 'EUR 10k', 'ten thousand euros', '10000', '10000', '10,000 euros', "10'000 €"])
    // data stays data
    const [data] = found('```\nlimit: 500\n```', first('500 euros'))
    expect(placeSays(data!, first('500 euros'), first('1,500 euros'))?.text).toBe('1500')
  })
  test.each([
    // a time in other words
    ['It ends after two weeks.', '14 days', 'same'], ['nach 14 bis 28 Tagen', '14 days', 'same'], ['within 14 working days', '14 days', 'like'], ['within a month', '30 days', null], ['within one month', '30 days', 'like'], ['after 30 days', '1 month', 'like'], ['3 days', '3 working days', 'like'], ['one year', '365 days', 'like'],
    ['14 months', '14 days', null], ['14 people', '14 days', null], ['14', '14 days', null], ['14 hours', '14 days', null], ['28 days', '14 days', null],
    // the unit stands before it
    ['payment_days: 14', '14 days', 'same'], ['| Term (days) | 14 |', '14 days', 'same'], ['maxAttempts = 5', '5 attempts', 'same'], ['5 failed sign-in attempts', '5 attempts', 'same'], ['5 rows', '5 attempts', null],
    // the same number of another thing is asked about, and another currency is none
    ['5,000 rows in one file', '5,000 euros', 'bare'], ['5,000 dollars', '5,000 euros', null], ['5,001 euros', '5,000 euros', 'near'], ['5,100 euros', '5,000 euros', null], ['REQ-APR-5000', '5,000 euros', null], ['since 2026', '2,026 euros', null],
    // a day with its year, and without
    ['on 10 December', '10 December 2026', 'same'], ['on 10.12.2026', '10 December 2026', 'same'], ['on 10 December 2025', '10 December 2026', null], ['at 6 p.m.', '18:00', 'same'], ['at 17:59', '18:00', null],
    ['20 % off', '20%', 'same'], ['21 % off', '20%', null],
  ])('%s for %s: %s', (text, was, fit) => {
    const places = found(text, first(was))
    expect(places.map((p) => p.fit)).toEqual(fit === null ? [] : ([fit] as ValuePlace['fit'][]))
    // whatever is found here is found by the database, too
    if (fit) expect(text).toMatch(piecesWith(first(was)))
  })
  test('a test goes to the edge of a limit', () => {
    const steps = 'Pay after 13 days, after 14 days and after 15 days.'
    expect(found(steps, first('14 days'), true).map((p) => [p.fit, placeSays(p, first('14 days'), first('21 days'))?.text])).toEqual([['near', '20 days'], ['same', '21 days'], ['near', '22 days']])
    expect(found(steps, first('14 days')).map((p) => p.fit)).toEqual(['same'])
    expect(found('at 17:59', first('18:00'), true).map((p) => placeSays(p, first('18:00'), first('20:00'))?.text)).toEqual(['19:59'])
    expect(found('Enter 4 wrong passwords', first('5 passwords'), true).map((p) => p.fit)).toEqual(['near'])
  })
  test('about the same time follows as a count, or as the new value is written', () => {
    const says = (text: string, was: string, now: string) => placeSays(found(text, first(was))[0]!, first(was), first(now))?.text
    expect(says('within 3 working days', '3 days', '5 days')).toBe('5 working days')
    expect(says('within three days', '3 working days', '5 working days')).toBe('five days')
    expect(says('within one month', '30 days', '60 days')).toBe('sixty days')
    expect(says('within one month', '30 days', '2 months')).toBe('two months')
  })
  test('the language of a page says how a number is written', () => {
    expect(valueLanguageOf('Die Rechnung wird nach der Prüfung bezahlt, und der Kunde bekommt eine Nachricht.')).toBe('de')
    expect(valueLanguageOf('5000')).toBeNull()
  })
})

describe('an example that was chosen beside the old limit', () => {
  test.each([
    // 6,000 euros needed two approvals with a limit of 5,000, and needs one with a limit of 10,000
    ['WHEN a clerk corrects an invoice from 4,000 euros to 6,000 euros THEN THE product SHALL ask for two approvers.', '5,000 euros', '10,000 euros', ['6,000 euros']],
    ['An invoice of 5,000 euros, one of 10,000 euros, one of 12,000 euros and one of 400 euros.', '5,000 euros', '10,000 euros', []],
    ['Refuse 5,000.01 euros, 5,001 euros and 9,999.99 euros.', '5,000 euros', '10,000 euros', []],
    ['EUR 7.500,50 oder 9 999 €', '5,000 euros', '10,000 euros', ['EUR 7.500,50']],
    ['an order of 7k euros', '5,000 euros', '10,000 euros', ['7k euros']],
    ['six thousand euros and sechstausend Euro', '5,000 euros', '10,000 euros', ['six thousand euros', 'sechstausend Euro']],
    ['fifteen thousand dollars', '$10,000', '$20,000', ['fifteen thousand dollars']],
    // the limit went down
    ['An invoice of €6,000 needs one approval.', '10,000 euros', '5,000 euros', ['€6,000']],
    ['a parcel sent back after 21 days, or after 5 weeks, or after 14 days', '14 days', '60 days', ['21 days', '5 weeks']],
    ['a discount of 15 %', '10%', '20%', ['15 %']],
    ['a file with 7,200 rows, 7,200 euros, 7,200 times', '5,000 rows', '10,000 rows', ['7,200']],
    // another thing, or nothing that has a side
    ['6,000 rows in one file, and 6,000 dollars', '5,000 euros', '10,000 euros', []],
    ['on 14 December', '10 December', '20 December', []], ['at 17:30', '17:00', '18:00', []], ['after 6 days', '5 days', '6 days', []], ['REQ-INV-6000 since 2026', '1,000 euros', '9,000 euros', []],
  ])('%s, when %s is %s', (text, was, now, written) => {
    const [a, b] = [first(was), first(now)]
    const places = placesBetween(textPieces(text), a, b)
    expect(places.map((p) => p.written)).toEqual(written)
    for (const p of places) {
      expect(p.sentence.slice(p.at, p.at + p.written.length)).toBe(p.written)
      expect(isBetweenAt(p.sentence, p.at, a, b)).toBe(true)
      // the database finds each alone
      expect(` ${p.sentence.slice(p.at)} `).toMatch(new RegExp(betweenPattern(a, b)!, 'iu'))
    }
    if (written.length > 0) expect(text).toMatch(piecesWith(a, b))
  })
  test('of a table the whole row is read: what an example needs stands in its other cells', () => {
    const [a, b] = [first('5,000 euros'), first('10,000 euros')]
    const table = '| Invoice | Approvals | Who |\n| --- | --- | --- |\n| 3,000 euros | 1 | a clerk |\n| 9,000 euros | 2 | |\n| Large | 2 | from 8,000 euros |\n'
    const places = placesBetween(textPieces(table, piecesWith(a, b)), a, b)
    expect(places.map((p) => [p.sentence, p.sentence.slice(p.at, p.at + p.written.length)])).toEqual([['Invoice: 9,000 euros; Approvals: 2', '9,000 euros'], ['Large, Who: from 8,000 euros; Approvals: 2', '8,000 euros']])
  })
  test.each([
    // what the sentence says about it stays true: it is on the same side of the limit, as far from it as before
    ['an invoice of 6,000 euros', '5,000 euros', '10,000 euros', '12,000 euros'],
    ['EUR 7.500,50', '5,000 euros', '10,000 euros', 'EUR 15.001,00'],
    ['an order of 7k euros', '5,000 euros', '10,000 euros', '14k euros'],
    ['six thousand euros', '5,000 euros', '10,000 euros', 'twelve thousand euros'],
    ['€6,000', '10,000 euros', '5,000 euros', '€3,000'],
    // no digits that nobody would have chosen
    ['6,000 euros', '5,000 euros', '7,000 euros', '8,400 euros'], ['5,500 euros', '5,000 euros', '12,345 euros', '14,000 euros'], ['8 days', '10 days', '3 days', '2 days'],
    ['after 21 days', '14 days', '30 days', '45 days'], ['after 5 weeks', '14 days', '60 days', '22 weeks'], ['16 days', '14 days', '30 days', '35 days'],
    ['a discount of 15 %', '10%', '20%', '30 %'], ['7,200 rows', '5,000 rows', '10,000 rows', '14,400'], ['7200 rows', '5,000 rows', '10,000 rows', '14400'],
    // there is none: more than everything, less than one
    ['a discount of 60 %', '50%', '90%', null], ['after 5 days', '10 days', '1 day', null], ['3 approvals', '5 approvals', '1 approval', null],
  ])('%s, with %s that is %s now, becomes %s', (text, was, now, says) => {
    const [a, b] = [first(was), first(now)]
    const [place] = placesBetween(textPieces(text), a, b)
    expect(exampleSays(place!, a, b)?.text ?? null).toBe(says)
  })
  test('whatever the numbers are, the example stays on its side of the limit', () => {
    for (const [was, now] of [[5000, 10_000], [10_000, 5000], [14, 30], [30, 7], [999, 12_345], [3, 20], [48, 47_000]] as const) {
      const [a, b] = [first(`${was} euros`), first(`${now} euros`)]
      const [low, high] = [Math.min(was, now), Math.max(was, now)]
      for (let i = 1; i < 60; i++) {
        const n = Math.round(low + ((high - low) * i) / 60)
        const [place] = placesBetween(textPieces(`an invoice of ${n} euros`), a, b)
        const says = place && exampleSays(place, a, b)
        if (says) expect(first(says.text).amount > now, `${n} beside ${was}, which is ${now}: ${says.text}`).toBe(n > was)
      }
    }
  })
  test('the database is asked for every number between two values, and for hardly any other', () => {
    for (const [low, high] of [[5, 10], [9, 12], [30, 90], [95, 1005], [999, 1001], [4999, 10_000], [12_345, 67_890], [100_000, 2_000_000]] as const) {
      const pattern = new RegExp(betweenPattern(first(`${low.toLocaleString('en')} euros`), first(`${high.toLocaleString('en')} euros`))!, 'iu')
      for (let i = 0; i <= 400; i++) {
        const n = Math.floor(low + ((high - low) * i) / 400)
        if (n > low && n < high) expect(`x ${n.toLocaleString('en')} euros`, `${low} to ${high}`).toMatch(pattern)
      }
      for (const n of [low - 1, high + 1, high * 10, Math.floor(low / 10)]) expect(`x ${n.toLocaleString('de')} euros`, `${low} to ${high}`).not.toMatch(pattern)
    }
    for (const [was, now] of [['10 December', '20 December'], ['17:00', '18:00'], ['5,000 euros', '10 days'], ['5000', '10000']]) expect(betweenPattern(first(was!), first(now!)), `${was}, ${now}`).toBeNull()
  })
})

describe('a place is found again by its words', () => {
  test('two places with the same words are told apart by their number', () => {
    const marks = found('- Up to 5,000 euros.\n- Up to 5,000 euros.\n- Not up to 5,000 euros.').map((p) => p.mark)
    expect(marks.map((m) => m.nth)).toEqual([0, 1, 0])
    expect(isBeside(marks[0]!, marks[1]!)).toBe(true)
    expect(isBeside(marks[0]!, { before: '002', after: '' })).toBe(false)
  })
  test('an id at the start of the line and marks of Markdown make no difference', () => {
    const [a] = found('- **002.1** An invoice above **5,000** euros is held.')
    const [b] = found('An invoice above 5,000 euros is held.')
    expect(isBeside(a!.mark, b!.mark)).toBe(true)
  })
  test('the criterion or the rule that a place belongs to', () => {
    const text = '# Requirements\n\n### REQ-APR-002: Limit\n\n#### Acceptance Criteria\n\n1. WHEN an invoice is above 5,000 euros THE SYSTEM SHALL ask.\n2. IF it is not THEN THE SYSTEM SHALL pay it.\n'
    const ref = refsOf(text, 'requirements')
    expect(found(text).map((p) => ref(p.piece.line))).toEqual([ref(7)])
    expect(ref(7)).not.toBeNull()
    expect(ref(1)).toBeNull()
  })
})

describe('what changed', () => {
  const pairs = (was: string, now: string) => swappedValues(was, now).map((s) => [s.was.written, s.now?.written ?? null])
  test.each([
    ['above 5,000 euros', 'above 10,000 euros', [['5,000 euros', '10,000 euros']]],
    ['above 5,000 euros', 'above EUR 5k', []],
    ['after two weeks', 'after 14 days', []],
    ['5 euros after 28 days', '7 euros after 30 days', [['5 euros', '7 euros'], ['28 days', '30 days']]],
    ['5 euros after 28 days', 'after 30 days it is 7 euros', [['5 euros', '7 euros'], ['28 days', '30 days']]],
    ['14 days', '2 months', [['14 days', '2 months']]],
    ['5,000 euros', '8,000 dollars', [['5,000 euros', '8,000 dollars']]],
    ['5 attempts in 10 minutes', '3 attempts in 10 minutes', [['5', '3']]],
    ['at most 80% is lent', 'a loan needs an approval', [['80%', null]]],
    ['a loan needs an approval', 'at most 80% is lent', []],
    // the edge of a limit is no limit of its own
    ['above 5,000 euros; 4,999.99 is fine', 'above 10,000 euros; 9,999.99 is fine', [['5,000 euros', '10,000 euros']]],
    ['5,000 euros and 5,000 euros', '5,000 euros and 6,000 euros', [['5,000 euros', '6,000 euros']]],
    ['until 18:00', 'until 19:30', [['18:00', '19:30']]],
    ['until 10 December 2026', 'until 1 February 2027', [['10 December 2026', '1 February 2027']]],
    ['', '5 days', []],
  ])('%s, and now %s', (was, now, expected) => expect(pairs(was, now)).toEqual(expected as Array<[string, string]>))

  test('#2288: the number of an open point is no place of a limit, although "open" stands before both', () => {
    const page = '## Decisions\n\nD5. The limit is a constant #[[file:shop//src/loans.ts#L7]] (open point 3).\n\nA member with 3 open loans gets no other tool.'
    const [change] = swappedValues('A member has 3 open loans.', 'A member has 2 open loans.')
    expect(placesOfValue(textPieces(page), change!.was).map((p) => p.sentence)).toEqual(['A member with 3 open loans gets no other tool.'])
  })

  test('one number under two names in a sentence: the one that changed is told by what it counts, and both names are looked for', () => {
    const [swap, ...more] = swappedValues('Who has 4 open loans is refused with "Nobody can have more than 4 tools at once."', 'Who has 3 open loans is refused with "Nobody can have more than 4 tools at once."')
    expect([more, swap!.was.from, swap!.now!.from]).toEqual([[], 8, 8])
    const said = textPieces('Who has 3 open loans is refused with "Nobody can have more than 4 tools at once."\n\nWith the third one a member has 4 open loans.\n\nThe shed has 4 doors.')
    expect(placesOfValue(said, swap!.was).map((p) => `${p.written} ${p.piece.text.slice(p.to, p.to + 6).trim()} ${p.fit}`)).toEqual(['4 tools same', '4 open same'])
  })
  test.each([
    ['Should a member hold at most 3 or 4 tools at once?', true],
    ['A member holds 3/4 tools.', true],
    ['Between 3 and 4 tools are lent.', true],
    ['WHEN the member has 3 open loans THE SYSTEM SHALL lend the tool, which makes 4 open loans.', true],
    ['Nobody can have more than 4 tools at once.', false],
    ['After 3 days a member with 4 tools is asked.', false],
    ['3 volunteers lend 4 tools.', false],
  ])('a sentence with the new value beside the old one is for a person: %s', (sentence, expected) => {
    const [{ was, now }] = swappedValues('at most 4 tools', 'at most 3 tools') as [ReturnType<typeof swappedValues>[number]]
    expect(namesBoth(sentence, was, now!)).toBe(expected)
  })
  test('the same of amounts, in one form or another', () => {
    const [{ was, now }] = swappedValues('above 5,000 euros', 'above 10,000 euros') as [ReturnType<typeof swappedValues>[number]]
    expect(['Is the limit 5,000 or 10,000 euros?', 'from €5,000 to €10,000', 'above 5,000 euros, or EUR 10k with two signatures', 'above 5,000 euros', '10,000 rows for 5,000 euros'].map((text) => namesBoth(text, was, now!))).toEqual([true, true, true, false, false])
  })
  test('the pieces of a page that are other ones now, each with what it was', () => {
    const now = PAGE.replace('**5,000** euros', '**10,000** euros').replace('| 5000 |', '| 10000 |').replace('- 003.1 A person has 14 days.\n', '').replace('> A note', '- A new rule is here.\n\n> A note')
    const changed = changedPieces(textPieces(PAGE), textPieces(now))
    expect(changed.map((c) => [c.before?.text ?? null, c.after?.text ?? null])).toEqual([
      ['An invoice above 5,000 euros needs a second approval. The hosting costs 5,000 euros a month.', 'An invoice above 10,000 euros needs a second approval. The hosting costs 5,000 euros a month.'],
      ['5000', '10000'],
      ['003.1 A person has 14 days.', null],
      [null, 'A new rule is here.'],
    ])
  })
  test('nothing changed when pieces only moved, and a text that is written anew has no pairs', () => {
    expect(changedPieces(textPieces('a day of 5 hours\n\nb of 6'), textPieces('b of 6\n\na day of 5 hours'))).toEqual([])
    const long = (n: number) => textPieces(Array.from({ length: 500 }, (_, i) => `- Line ${i} of text ${n}.`).join('\n'))
    expect(changedPieces(long(1), long(2))).toEqual([])
  })
  test('a page of 200 pages is read in a second', () => {
    const page = Array.from({ length: 4_000 }, (_, i) => `- **${i}.1** WHEN an invoice is above ${i} euros THE SYSTEM SHALL ask within ${i % 30} days.`).join('\n')
    const started = performance.now()
    expect(placesOfValue(textPieces(page, piecesWith(first('700 euros'))), first('700 euros')).map((p) => p.fit)).toEqual(['near', 'same', 'near'])
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
