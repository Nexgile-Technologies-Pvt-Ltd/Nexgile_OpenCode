import { describe, expect, test } from 'bun:test'
import { aroundPassage, findPassage, markedPieces, namesPassages, splitPassage, withoutPassages } from '../passage'

const CONTRACT = `14. End and renewal
This contract ends on 30 September 2027. It renews
for two years, unless one party gives notice at least six
months before the end.`

const words = (text: string, quote: string) => findPassage(text, quote)?.map(({ start, end }) => text.slice(start, end)) ?? null

describe('the address of a passage', () => {
  test('has the words of the document, its page, or both', () => {
    expect(splitPassage('contracts/Brightpack.pdf#quote=ends on 30 September 2027')).toEqual({ path: 'contracts/Brightpack.pdf', quote: 'ends on 30 September 2027' })
    expect(splitPassage('a.pdf#page=9&quote=ends%20on%2030%20September')).toEqual({ path: 'a.pdf', page: 9, quote: 'ends on 30 September' })
    expect(splitPassage('a.pdf#page=9')).toEqual({ path: 'a.pdf', page: 9 })
  })

  test('takes everything after `quote=`, also what an address means something else with', () => {
    expect(splitPassage('a.docx#quote=R&D = 5 % of sales, see #4')?.quote).toBe('R&D = 5 % of sales, see #4')
    expect(splitPassage('a.docx#quote=5%20%%20of%20sales')?.quote).toBe('5 % of sales')
  })

  test("reads the browsers' own way to name a text", () => {
    expect(splitPassage('notes.md#:~:text=ends%20on%2030%20September')?.quote).toBe('ends on 30 September')
    expect(splitPassage('notes.md#:~:text=contract-,ends%20on,before%20the%20end,-15.')?.quote).toBe('ends on … before the end')
  })

  test('is not every address with a #', () => {
    for (const target of ['a.pdf', 'src/a.ts#L10-L20', 'docs/setup.md#install', '#quote=words', 'a.pdf#quote=', 'a.pdf#', 'https://example.com/#top']) expect(splitPassage(target)).toBeNull()
  })
})

describe('the words of a quote in a document', () => {
  test('are found over a line break, whatever the spaces, capitals, quotation marks and dashes', () => {
    expect(words(CONTRACT, 'It renews for two years')).toEqual(['It renews\nfor two years'])
    expect(words(CONTRACT, 'this  contract ENDS')).toEqual(['This contract ends'])
    expect(words('The “Supplier’s” term – 2027', `the "supplier's" term - 2027`)).toEqual(['The “Supplier’s” term – 2027'])
    expect(words('| Notice | **6 months** |', 'Notice 6 months')).toEqual(['Notice | **6 months'])
  })

  test('are found where a line divides a word, or a font joins its letters', () => {
    expect(words('at the end of Septem-\nber 2027', 'end of September 2027')).toEqual(['end of Septem-\nber 2027'])
    expect(words('the ﬁrst ofﬁce', 'first office')).toEqual(['ﬁrst ofﬁce'])
    expect(words('a long-term loan', 'long-term loan')).toEqual(['long-term loan'])
  })

  test('are several places, in the order of the document', () => {
    const quote = 'ends on 30 September 2027 … unless one party gives notice at least six months before the end'
    expect(words(CONTRACT, quote)).toEqual(['ends on 30 September 2027', 'unless one party gives notice at least six\nmonths before the end'])
    expect(words(CONTRACT, quote.replace('…', '...'))).toHaveLength(2)
    expect(words(CONTRACT, quote.replace('…', '[…]'))).toHaveLength(2)
    expect(words(CONTRACT, 'before the end … ends on 30 September 2027')).toBeNull()
  })

  test('are not there when one of them is another', () => {
    expect(findPassage(CONTRACT, 'ends on 31 September 2027')).toBeNull()
    expect(findPassage(CONTRACT, 'ends on 30 September 2027 … renews for three years')).toBeNull()
    expect(findPassage(CONTRACT, ' … ')).toBeNull()
    expect(findPassage('', 'words')).toBeNull()
  })

  test('are whole words and whole numbers', () => {
    expect(findPassage('a discount of 15 %', '5 %')).toBeNull()
    expect(findPassage('a discount of 1.5 %', '5 %')).toBeNull()
    expect(findPassage('it costs 1,500', '1')).toBeNull()
    expect(findPassage('the party', 'art')).toBeNull()
    expect(words('a discount of 15 %, later 5 %', '5 %')).toEqual(['5 %'])
    expect(findPassage('a change of −5 %', 'a change of 5 %')).toBeNull()
  })

  test('are found in a PDF that runs its words together, when there are enough of them', () => {
    expect(words('Thiscontractendson30September2027and', 'contract ends on 30 September 2027')).toEqual(['contractendson30September2027'])
  })

  test('are at the right place after signs of two code units', () => {
    expect(words('📄📄 ends on 30 June 📄', 'ends on 30 June')).toEqual(['ends on 30 June'])
    expect(words('see 📄', 'see 📄')).toEqual(['see 📄'])
  })
})

test('a text comes in pieces, those of the passage marked', () => {
  const text = 'one two three four'
  const ranges = findPassage(text, 'two … four')!
  expect(markedPieces(text, ranges)).toEqual([{ text: 'one ', marked: false }, { text: 'two', marked: true }, { text: ' three ', marked: false }, { text: 'four', marked: true }])
  expect(markedPieces(text.slice(5), ranges, 5).map(piece => piece.text)).toEqual(['wo', ' three ', 'four'])
  expect(markedPieces(text, [])).toEqual([{ text, marked: false }])
})

test('of a long text, whole lines around the passage are shown', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i} of the text`)
  const text = lines.join('\n')
  const part = aroundPassage(text, findPassage(text, 'line 100 of the text')!, 100)
  const shown = text.slice(part.start, part.end).split('\n')
  expect(shown).toContain('line 100 of the text')
  expect(shown.every(line => lines.includes(line))).toBe(true)
  expect(shown.length).toBeLessThan(14)
  expect(aroundPassage('short', [])).toEqual({ start: 0, end: 5 })
  const endless = 'x'.repeat(5000) + ' here ' + 'y'.repeat(5000)
  const cut = aroundPassage(endless, findPassage(endless, 'here')!, 100)
  expect(endless.slice(cut.start, cut.end)).toBe(`${'x'.repeat(99)} here ${'y'.repeat(99)}`)
})

test('an answer that goes on elsewhere keeps the words and loses the links into documents', () => {
  const answer = 'It ends on [30 September 2027](</w/Brightpack (signed).pdf#quote=ends on 30 September (2027)>), see [the notes](notes.md) and [clause](a.pdf#quote=clause%2014).'
  expect(namesPassages(answer)).toBe(true)
  expect(withoutPassages(answer)).toBe('It ends on 30 September 2027, see [the notes](notes.md) and clause.')
  expect(namesPassages('See [the notes](notes.md#install) and [the code](src/a.ts#L4).')).toBe(false)
})
