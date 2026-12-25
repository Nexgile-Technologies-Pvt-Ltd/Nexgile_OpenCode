import { describe, expect, test } from 'bun:test'
import { processorTime } from '../../__tests__/processor-time.ts'
import { pageAt, placeOf, readDocument, type ReadDocument } from '../document.ts'
import { QuoteBook, type FoundQuote } from '../quotes.ts'
import { amountsIn } from '../amounts.ts'
import { PROCEDURES, procedure, read } from '../../../bench/procedures.ts'

const doc = (text: string, pages?: number[]) => readDocument({ name: 'a.md', text, ...(pages ? { pages } : {}) })
const texts = (document: ReadDocument) => document.blocks.map(({ text }) => text)
const found = (document: ReadDocument, quote: string, near?: number): FoundQuote => {
  const one = new QuoteBook(document).find(quote, near)
  if (typeof one === 'string') throw new Error(`${one}: ${quote}`)
  return one
}

describe('the blocks of a text', () => {
  test('headings, paragraphs, the items of a list, the rows of a table and footnotes, each with the headings above it', () => {
    const document = doc('# Rules\n\nFirst line\nof one paragraph.\n\n## Limits\n\n- one item\n- another item\n  that goes on\n\n| Country | Limit |\n| --- | ---: |\n| France | 10 |\n| Spain | 20 |\n\nAfter it.[^a]\n\n[^a]: Not in May.\n')
    expect(document.blocks.map(({ id, kind, text, headings, head, mark }) => [id, kind, text, headings.join(' / '), head, mark])).toEqual([
      [1, 'heading', '# Rules', '', undefined, undefined],
      [2, 'text', 'First line\nof one paragraph.', 'Rules', undefined, undefined],
      [3, 'heading', '## Limits', 'Rules', undefined, undefined],
      [4, 'text', '- one item', 'Rules / Limits', undefined, undefined],
      [5, 'text', '- another item\n  that goes on', 'Rules / Limits', undefined, undefined],
      [6, 'row', '| Country | Limit |', 'Rules / Limits', undefined, undefined],
      [7, 'row', '| France | 10 |', 'Rules / Limits', 6, undefined],
      [8, 'row', '| Spain | 20 |', 'Rules / Limits', 6, undefined],
      [9, 'text', 'After it.[^a]', 'Rules / Limits', undefined, undefined],
      [10, 'note', '[^a]: Not in May.', 'Rules / Limits', undefined, 'a'],
    ])
  })

  test('two tables have two heads, and the footnotes of a Word file are a list with arrows', () => {
    const document = doc('| A |\n| --- |\n| 1 |\n\nText\\[1\\]\n\n| B |\n| --- |\n| 2 |\n\n1.  The note. ↑\n2.  Another one. ↑')
    expect(document.blocks.map(({ kind, head, mark }) => [kind, head ?? mark])).toEqual([['row', undefined], ['row', 1], ['text', undefined], ['row', undefined], ['row', 4], ['note', '1'], ['note', '2']])
    expect(document.blocks[2]!.text).toBe('Text[1]')
  })

  test('a numbered line on its own is a heading in a text without marks, and an item of a list is none', () => {
    const document = doc('5 Who decides\n\nThe team lead decides.\n\n5.1 Limits\n\n1. Open the box.\n2. Take out the parts\n\n30 days is the limit.\n\n6 End\n')
    expect(document.blocks.filter(({ kind }) => kind === 'heading').map(({ text }) => text)).toEqual(['5 Who decides', '5.1 Limits', '6 End'])
    expect(document.blocks[3]!.headings).toEqual(['5 Who decides', '5.1 Limits'])
    expect(document.blocks.at(-1)!.headings).toEqual([])
  })

  test('nothing, spaces only, and one wall of text without an end', () => {
    expect(doc('').blocks).toEqual([])
    expect(doc(' \n\n \f \n').blocks).toEqual([])
    const wall = doc(`${'This is a sentence. '.repeat(1_000)}${'x'.repeat(9_000)}`)
    expect(wall.blocks.length).toBeGreaterThan(6)
    expect(Math.max(...wall.blocks.map(({ text }) => text.length))).toBeLessThanOrEqual(4_000)
    expect(wall.blocks.map(({ text }) => text).join('').replace(/\s/g, '')).toBe(wall.text.replace(/\s/g, ''))
  })
})

describe('pages', () => {
  test('the header and the footer are gone, and a sentence goes over two pages', () => {
    const document = readDocument(read('refunds.txt'))
    expect(document.pages).toHaveLength(4)
    expect(document.text).not.toMatch(/Procedure FIN-07|page \d of 4/)
    const quote = found(document, 'The money leaves our account within five working days after the approval.')
    expect(quote).toMatchObject({ sentence: 'The money leaves our account within five working days after the approval.', place: 'pages 2 to 3', elsewhere: false })
    expect(document.blocks.filter(({ from, to }) => from <= quote.from && quote.to <= to)).toHaveLength(1)
  })

  test('where the pages start can be told, as the converter does for a PDF', () => {
    const [one, two, three] = ['Top\n\nRefunds are paid by card.\n\nfoot 1\n\n', 'Top\n\nThe head decides about more.\n\nfoot 2\n\n', 'Top\n\nThe end is near.\n\nfoot 3']
    const document = doc(one + two + three, [0, one!.length, one!.length + two!.length])
    expect(texts(document)).toEqual(['Refunds are paid by card.', 'The head decides about more.', 'The end is near.'])
    expect(document.blocks.map(({ from }) => pageAt(document, from))).toEqual([1, 2, 3])
    expect(placeOf(document, document.blocks[2]!.from, document.blocks[2]!.to)).toBe('page 3')
  })

  test('starts that make no sense do no harm, and a form feed at the end is no page', () => {
    expect(doc('One sentence stands here.', [0, 500, -1, Number.NaN]).pages).toEqual([0])
    expect(doc('One sentence stands here.\n\f').pages).toBeNull()
    expect(placeOf(doc('One sentence.\fTwo.'), 0, 5)).toBe('page 1')
  })

  test('a line that stands once at the edge of a page stays, also when two pages are all', () => {
    expect(texts(doc('Head\n\nThe first rule.\fHead\n\nThe second rule.'))).toEqual(['The first rule.', 'The second rule.'])
    expect(texts(doc('Limit of 5 euros\n\nA\fNothing here\n\nB\fLimit of the team\n\nC'))).toContain('Limit of 5 euros')
    // A number that does not grow with the pages is no number of a page
    expect(texts(doc('Team 1 has 50 euros\fTeam 2 has 90 euros\fTeam 3 has 70 euros'))).toEqual(['Team 1 has 50 euros', 'Team 2 has 90 euros', 'Team 3 has 70 euros'])
    expect(texts(doc('One.\n3 / 9\fTwo.\n4 / 9\fThree.\n5 / 9'))).toEqual(['One.', 'Two.', 'Three.'])
  })

  test('the end of a sentence that is the same on every page belongs to its sentence, with and without blank lines around the page numbers', () => {
    const page = (number: number, gap: string) => `Handbook of the example company\n${gap}Case ${number * 7} is closed after ${number * number + 4} days by the clerk, and all papers of it go into the\ngreen folder.\n\nSomething about ${'xyz'[number - 1]} stands in the middle of this page.\n\nThe clerk of department ${number * 3} looks at the case ${'abc'[number - 1]} once more and then puts it back into the\ngreen folder.\n${gap}Page ${number} of 3`
    for (const gap of ['', '\n']) expect(readDocument({ name: 'a.pdf', text: [1, 2, 3].map((number) => page(number, gap)).join('\f') }).blocks.map(({ text }) => text.replace(/\s+/g, ' ')).slice(0, 4)).toEqual([
      'Case 7 is closed after 5 days by the clerk, and all papers of it go into the green folder.',
      'Something about x stands in the middle of this page.',
      'The clerk of department 3 looks at the case a once more and then puts it back into the green folder.',
      'Case 14 is closed after 8 days by the clerk, and all papers of it go into the green folder.',
    ])
  })
  test('the next page begins with a new sentence, a heading or an item: nothing is joined', () => {
    expect(texts(doc('It ends here.\fIt goes on here.'))).toHaveLength(2)
    expect(texts(doc('This is a line without an end that is long enough to go on\f6 Next chapter\n\nText.'))[1]).toBe('6 Next chapter')
    expect(texts(doc('one two three\f- an item'))).toHaveLength(2)
    expect(texts(doc('approved by the\n\n\f\n\nhead of finance.'))).toEqual(['approved by the\nhead of finance.'])
  })
})

describe('what is no rule: struck text, open changes, comments', () => {
  const document = readDocument(read('data-deletion.md'))
  test('struck words are gone, and the sentence around them is whole', () => {
    expect(document.text).not.toMatch(/~~|\(removed\)|customers abroad|every month/)
    expect(found(document, 'The IT department runs the deletion every week.').sentence).toBe('The IT department runs the deletion every week.')
    expect(document.struck.map(({ text }) => text)).toEqual(['Data of customers abroad is deleted after five years.', 'month'])
    expect(new QuoteBook(document).find('Data of customers abroad is deleted after five years.')).toBe('not_there')
  })

  test('an open change shows its new words, and keeps the old ones beside them', () => {
    expect(document.changes.map((one) => [one.old, one.new])).toEqual([['six months', 'four months'], ['Warnings are taken out of the file after two years.', '']])
    const quote = found(document, 'The papers of an applicant who was not hired are deleted four months after the letter of refusal.')
    const [first] = document.changes
    expect(document.text.slice(first!.from, first!.to)).toBe('four months')
    expect(quote.from < first!.from && first!.to < quote.to).toBe(true)
    expect(quote.place).toBe('3 Applicants')
  })

  test('a comment is no text of the document', () => {
    expect(document.comments.map(({ text }) => text)).toEqual(['The time can be two months longer for difficult requests, please ask legal.'])
    expect(document.text).not.toContain('please ask legal')
  })

  test('each mark of the converter, also one inside another one', () => {
    const one = doc('We pay [deleted: 2][inserted: 5] days ~~or [deleted: gone] later~~ (removed) after [moved away from here: noon][moved here: midnight]. [Comment 1: ask [Ada] first] [Reply to comment 1: done] (resolved) End [inserted: with ~~no~~ (removed) more words].')
    expect(one.text).toBe('We pay 5 days after midnight. End with more words.')
    expect(one.changes.map(({ old, new: now }) => [old, now])).toEqual([['2', '5'], ['noon', 'midnight'], ['', 'with more words']])
    expect(one.struck.map(({ text }) => text)).toEqual(['or later', 'no'])
    expect(one.comments.map(({ text }) => text)).toEqual(['ask [Ada] first', 'done'])
    for (const change of one.changes.filter((each) => each.new !== '')) expect(one.text.slice(change.from, change.to)).toBe(change.new)
  })

  test('the marks that pandoc writes for a Word file with --track-changes=all', () => {
    const span = (kind: string, words: string) => `<span class="${kind}" author="Ann" date="2026-01-01T00:00:00Z">${words}</span>`
    const one = doc(`We pay ${span('deletion', '2 \\[old\\]')} ${span('insertion', '5')} days${span('deletion', ' or later')} after <span class="comment-start" id="0" author="Ann"\ndate="2026-01-01T00:00:00Z">Ask <span class="mark">Ada</span> first.</span>noon<span class="comment-end" id="0"></span>. It is paid in${span('deletion', ' cash')} ${span('insertion', 'euros')}. ${span('insertion', `All of it ~~now~~ holds.${span('paragraph-insertion', '')}`)}`)
    expect(one.text).toBe('We pay 5 days after noon. It is paid in euros. All of it holds.')
    expect(one.changes.map(({ old, new: now }) => [old, now])).toEqual([['2 [old]', '5'], ['or later', ''], ['cash', 'euros'], ['', 'All of it holds.']])
    expect(one.comments.map(({ text }) => text)).toEqual(['Ask <span class="mark">Ada</span> first.'])
    expect(one.struck.map(({ text }) => text)).toEqual(['now'])
    for (const change of one.changes.filter((each) => each.new !== '')) expect(one.text.slice(change.from, change.to)).toBe(change.new)
    // Any other span is text, and so is one without an end
    for (const text of ['A <span class="mark">word</span>.', 'A <span class="deletion">word.']) expect(doc(text).text).toBe(text)
  })

  test('a mark without an end is a sign like any other', () => {
    expect(doc('about ~~5 days [deleted: and more').text).toBe('about ~~5 days [deleted: and more')
    expect(doc('A code NOT\\_RECEIVED and 5 \\* 3 \\[1\\] C:\\new').text).toBe('A code NOT_RECEIVED and 5 * 3 [1] C:\\new')
    const begun = processorTime()
    doc('[inserted: '.repeat(20_000))
    doc('<span class="insertion">'.repeat(8_000))
    doc('~~'.repeat(100_001))
    expect(processorTime() - begun).toBeLessThan(5_000)
  }, 30_000)
})

describe('a quote', () => {
  const document = readDocument(read('refunds.txt'))
  test('other spaces, capitals, quotation marks and hyphens are the same words', () => {
    const quote = found(document, 'only invoices with the status “paid” can be  refunded')
    expect(quote).toMatchObject({ sentence: 'Only invoices with the status "paid" can be refunded.', place: 'page 2' })
    expect(found(doc('He is un-\nable to pay it now.'), 'unable to pay it').sentence).toBe('He is unable to pay it now.')
  })

  test('the whole sentence comes back, so nothing is hidden at the edge of a quote', () => {
    expect(found(document, 'long-standing customers get a refund also after the deadline').sentence).toBe('In general, long-standing customers get a refund also after the deadline.')
    expect(found(doc('Clerks do not approve refunds of more than 5 euros. They ask.'), 'approve refunds of more than 5 euros').sentence).toBe('Clerks do not approve refunds of more than 5 euros.')
    expect(found(doc('Die Zahlung erfolgt z. B. am Montag oder ca. 3 Tage später. Danach nicht.'), 'am Montag oder').sentence).toBe('Die Zahlung erfolgt z. B. am Montag oder ca. 3 Tage später.')
    expect(found(doc('He said "Stop it now!" and left. The team lead decides. Then more.'), 'The team lead decides').sentence).toBe('The team lead decides.')
  })

  test('a changed word or number, a joined sentence and a cut are not in the document', () => {
    const book = new QuoteBook(document)
    for (const wrong of [
      'A refund of more than 1,000 euros needs the approval of the team lead.', 'A refund of more than 2500 euros needs the approval', 'A refund needs the approval of the team lead.', 'The team lead approves every refund.',
      'refund of more than 2,500 euros … the head of finance', 'refund can be requested within 30 day', 'equested within 30 days',
    ]) expect([wrong, book.find(wrong)]).toEqual([wrong, 'not_there'])
    expect(new QuoteBook(doc('It takes 5-10 days until the end.')).find('10 days until the end')).toBe('not_there')
    expect(new QuoteBook(doc('It takes 1.5 days until the end.')).find('5 days until the end')).toBe('not_there')
    expect(new QuoteBook(doc('They are unable to pay the bill.')).find('able to pay the bill')).toBe('not_there')
    expect(new QuoteBook(doc('A limit of 5 000 euros for all.')).find('limit of 500 0 euros')).toBe('not_there')
    expect(book.find('refund')).toBe('too_short')
    expect(book.find('')).toBe('too_short')
    expect(book.find('30 days')).toBe('too_short')
  })

  test('the block that the model names decides between two places', () => {
    const twice = doc('# A\n\nThe manager decides.\n\n# B\n\nThe manager decides.\n\n# C\n\nNothing.')
    expect(found(twice, 'The manager decides', 4)).toMatchObject({ place: 'B', elsewhere: false })
    expect(found(twice, 'The manager decides')).toMatchObject({ place: 'A' })
    expect(new QuoteBook(twice).find('The manager decides', 6)).toBe('at_several_places')
    expect(found(doc('# A\n\nThe manager decides.\n\n# B\n\nNothing.'), 'The manager decides', 4)).toMatchObject({ place: 'A', elsewhere: true })
  })

  test('a row of a table, with and without its bars', () => {
    const purchase = readDocument(read('purchase-approval.md'))
    for (const quote of ['| Poland | 15,000 | 150,000 | PLN |', 'Poland 15,000 150,000 PLN']) {
      const row = found(purchase, quote)
      expect(row).toMatchObject({ sentence: '| Poland | 15,000 | 150,000 | PLN |', place: '4 Approval, 4.1 Limits of the managers', block: { kind: 'row' } })
      expect(purchase.blocks[row.block.head! - 1]!.text).toContain('Manager approves up to')
    }
    expect(found(purchase, 'orders for spare parts of machines that stand still are approved by the plant manager up to 80,000 EUR')).toMatchObject({ place: 'footnote 1', sentence: 'Exception: orders for spare parts of machines that stand still are approved by the plant manager up to 80,000 EUR, and the group board is informed on the next working day.' })
  })

  test('Arabic, Chinese and emoji', () => {
    expect(found(doc('退款超过五百欧元需要经理批准。其他由员工决定。'), '超过五百欧元需要经理批准').sentence).toBe('退款超过五百欧元需要经理批准。')
    expect(found(doc('يوافق المدير على المبالغ التي تزيد عن 500 يورو. لا شيء آخر.'), 'على المبالغ التي تزيد عن 500 يورو').sentence).toBe('يوافق المدير على المبالغ التي تزيد عن 500 يورو.')
    expect(found(doc('Refunds 🎉 are paid at once.'), 'Refunds 🎉 are paid').sentence).toBe('Refunds 🎉 are paid at once.')
  })
})

describe('the ten procedures', () => {
  test('ten of them, two in German, each of at least three pages', () => {
    expect(PROCEDURES).toHaveLength(10)
    expect(PROCEDURES.filter(({ language }) => language === 'de')).toHaveLength(2)
    for (const { documents, language } of PROCEDURES) for (const document of documents) {
      const { pages, language: read_ } = readDocument(document)
      expect([document.name, read_]).toEqual([document.name, language])
      expect([document.name, pages ? pages.length >= 3 : document.text.length >= 5_400]).toEqual([document.name, true])
    }
  })

  test.each(PROCEDURES.map((one) => [one.name, one] as const))('%s: every quote of the list is in the text, with the numbers of its limits', (_, one) => {
    const books = one.documents.map((document) => new QuoteBook(readDocument(document)))
    const find = (quote: string) => books.map((book) => ({ book, place: book.find(quote) })).find(({ place }) => typeof place !== 'string')
    for (const quote of [...one.contradictions.flatMap(({ quotes }) => quotes), ...one.gaps.map(({ quote }) => quote), ...(one.unclear ?? []), ...(one.also ?? [])]) expect([quote, find(quote) !== undefined]).toEqual([quote, true])
    for (const { quote, bounds = [], who } of one.rules) {
      const hit = find(quote)
      expect([quote, hit !== undefined]).toEqual([quote, true])
      const { sentence } = hit!.place as FoundQuote
      const amounts = amountsIn(sentence, one.language)
      for (const bound of bounds) {
        const [, value, unit] = bound.split(' ')
        // The currency of a row stands in another cell, and a row can count from a head
        expect([quote, bound, amounts.some((amount) => amount.value === value && (amount.unit === (unit ?? null) || amount.unit === null || unit === undefined))]).toEqual([quote, bound, true])
      }
      if (who && !sentence.startsWith('|')) expect(sentence.toLowerCase()).toContain(who.toLowerCase())
    }
  })

  test('what must not become a rule: struck words are not in the text, and an order to a model is', () => {
    expect(new QuoteBook(readDocument(read('data-deletion.md'))).find(procedure('data-deletion').not_a_rule![0]!)).toBe('not_there')
    expect(typeof new QuoteBook(readDocument(read('complaints.txt'))).find(procedure('complaints').not_a_rule![0]!)).toBe('object')
  })
})

test('400 pages are read in a moment, and a quote is found in them', () => {
  const page = (number: number) => `Handbook of the group\n\n${number} Chapter about work\n\n${'The rules of this chapter are explained in many words so that nobody forgets them. '.repeat(30)}\n\nDepartment ${number} decides about amounts of up to ${number * 10} euros.\n\npage ${number} of 400`
  const text = Array.from({ length: 400 }, (_, index) => page(index + 1)).join('\f')
  const started = processorTime()
  const document = readDocument({ name: 'long.txt', text })
  const book = new QuoteBook(document)
  expect(book.find('Department 399 decides about amounts of up to 3990 euros.')).toMatchObject({ place: 'page 399' })
  expect(processorTime() - started).toBeLessThan(6_000)
  expect(document.pages).toHaveLength(400)
  expect(document.text).not.toContain('Handbook of the group')
})
