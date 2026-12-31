import { describe, expect, test } from 'bun:test'
import { amountsIn, boxOfPage, boxOfWords, lineOf, placesOf, valuesIn, wordAt, wordsOf, type PageView, type Value } from '../recognised.ts'
import { needsLook, shareSure } from '../words.ts'

/** A page whose lines are these texts. A word that ends with `?` is not sure. */
function page(...lines: string[]): PageView {
  let number = 0
  const word = (text: string, x: number, y: number) => ({ number: ++number, text: text.replace(/(?<=.)\?$/, ''), x: 100 + x * 100, y: 100 + y * 50, w: 80, h: 20, isSure: !/.\?$/.test(text), isReplaced: false, corrected: null })
  return { page: 1, state: 'read', words: number, unsure: 0, width: 1000, height: 1400, angle: 0, mayCorrect: true, found: null, everything: null, text: lines, lines: lines.map((line, y) => [line.split(' ').map((text, x) => word(text, x, y))]) }
}
const textsAt = (view: PageView, value: Value['value']): string[] => {
  const words = wordsOf(view)
  return placesOf(view, [{ name: 'one', value }]).flatMap(({ places }) => places.map((place) => place.map((number) => words[number - 1]!.text).join(' ')))
}

describe('how sure a file is', () => {
  test('one word that is not sure is never a hundred of a hundred', () => {
    expect([shareSure({ words: 1000, unsure: 1 }), shareSure({ words: 17, unsure: 1 }), shareSure({ words: 12, unsure: 0 }), shareSure({ words: 0, unsure: 0 })]).toEqual([99, 94, 100, null])
  })
  test('a person looks at a word that is not sure, and at a page that nobody could read', () => {
    const read = { pages: 1, words: 9, unsure: 0, unread: 0 }
    expect([needsLook(null), needsLook(read), needsLook({ ...read, unsure: 1 }), needsLook({ ...read, unread: 1 })]).toEqual([false, false, true, true])
  })
})

describe('where a word is on a page that is shown upright', () => {
  test('a page that lies on its side stands up', () => {
    const lying = { ...page('Invoice'), angle: 90 }
    const box = boxOfPage(lying)
    expect([box.width, box.height].map(Math.round)).toEqual([1400, 1000])
    // what is at the top on the right was at the top on the left before the page fell over to the right
    const word = boxOfWords(lying, [{ x: 1000, y: 0, w: 0, h: 0 }])
    expect([word.x - box.x, word.y - box.y].map(Math.round)).toEqual([0, 0])
  })
  test('a page that is a little askew still shows all four corners', () => {
    const box = boxOfPage({ width: 1000, height: 1400, angle: 15 })
    expect(box.width).toBeCloseTo(1000 * Math.cos(Math.PI / 12) + 1400 * Math.sin(Math.PI / 12), 6)
    expect(box.x + box.width / 2).toBeCloseTo(500, 6)
  })
  test('around a word there is a part of what stands beside it', () => {
    expect(boxOfWords(page('x'), [{ x: 500, y: 700, w: 200, h: 20 }])).toEqual({ x: 360, y: 674, width: 280, height: 52 })
    // a short one is not as large as a house
    expect(boxOfWords(page('x'), [{ x: 500, y: 700, w: 5, h: 20 }])).toEqual({ x: 396, y: 674, width: 208, height: 52 })
    // a value of two words in two lines
    expect(
      boxOfWords(page('x'), [
        { x: 500, y: 700, w: 200, h: 20 },
        { x: 100, y: 730, w: 100, h: 20 },
      ]),
    ).toEqual({ x: 10, y: 674, width: 630, height: 82 })
  })
})

describe('a click on the picture', () => {
  const view = page('Total 704,31', 'Thank you')
  test('hits the word that lies there, with a little room around it', () => {
    expect([wordAt(view, 210, 105)?.text, wordAt(view, 100, 118)?.text, wordAt(view, 149, 100)?.text, wordAt(view, 500, 100)?.text, wordAt(view, 100, 124)?.text]).toEqual(['704,31', 'Total', 'Total', undefined, undefined])
  })
  test('hits it on a page that lies on its side too', () => {
    const lying = { ...page('Total'), angle: 90 }
    expect([wordAt(lying, 100, 138)?.text, wordAt(lying, 138, 100)?.text]).toEqual(['Total', undefined])
  })
  test('the line is told to somebody who does not see the picture', () => {
    expect([lineOf(view, 2), lineOf(view, 3), lineOf(view, 9)]).toEqual([{ line: 1, text: 'Total 704,31' }, { line: 2, text: 'Thank you' }, null])
  })
})

describe('an amount on paper', () => {
  test.each<[string, string[]]>([
    ['704,31', ['704.31']],
    ['704.31', ['704.31']],
    ['1.800,00', ['1800']],
    ['1,800.00', ['1800']],
    ["1'800.50", ['1800.5']],
    ['1.234.567,8', ['1234567.8']],
    ['1.250', ['1.25', '1250']],
    ['1,250,000', ['1250000']],
    ['€704,31', ['704.31']],
    ['704,31€', ['704.31']],
    ['EUR704,31', ['704.31']],
    ['(12.50)', ['12.5']],
    ['-12.50', ['12.5']],
    ['12,50-', ['12.5']],
    ['19%', ['19']],
    ['0012', ['12']],
    ['12.', ['12']],
    ['INV-2026-3464', []],
    ['28.12.2026', []],
    ['1.23.456', []],
    ["1'2", []],
    ['P-20', []],
    ['12x', []],
    ['pump', []],
    ['', []],
  ])('%s', (text, amounts) => expect(amountsIn(text)).toEqual(amounts))
})

describe('where a value stands', () => {
  const invoice = page('Nordwerk GmbH', 'Invoice no. INV-2026-3464', 'Date 28.12.2026', 'IBAN DE89 3704 0044 0532 0130 00', 'Pump P-20 12 58,69', 'Total: 1 704,31 EUR')
  test.each<[string, Value['value'], string[]]>([
    ['a number of an invoice', 'INV-2026-3464', ['INV-2026-3464']],
    ['the same without its lines', 'inv 2026 3464', ['INV-2026-3464']],
    ['a name of two words', 'Nordwerk GmbH', ['Nordwerk GmbH']],
    ['an amount as a text', '58.69', ['58,69']],
    ['an amount as a number', 58.69, ['58,69']],
    ['an amount with more zeros', '58.690', ['58,69']],
    ['an amount with its thousands in a word of their own', '1704.31', ['1 704,31']],
    ['an amount with its currency', '58,69', ['58,69']],
    ['a day', '2026-12-28', ['28.12.2026']],
    ['a moment', '2026-12-28T00:00:00Z', ['28.12.2026']],
    ['an IBAN without its gaps', 'DE89370400440532013000', ['DE89 3704 0044 0532 0130 00']],
    ['a part of a word', 'INV-2026', []],
    ['a part of an amount', '704.3', []],
    ['another day', '2026-12-08', []],
    ['one sign', '1', []],
    ['one digit as an amount', '7.00', []],
    ['nothing', '', []],
    ['signs alone', '--', []],
    ['something else', 'Südwerk AG', []],
  ])('%s', (_, value, texts) => expect(textsAt(invoice, value)).toEqual(texts))

  test.each([
    ['28 December 2026'], ['December 28, 2026'], ['28th December 2026'], ['28. Dezember 2026'], ['28 Dec 2026'], ['28.12.26'], ['2026-12-28'], ['12/28/2026'], ['28/12/2026'], ['28 décembre 2026'], ['28 de diciembre de 2026'], ['28 dicembre 2026'], ['28 december 2026'],
    ['28 grudnia 2026'], ['28 DEZ. 2026'],
  ])('the 28th of December 2026 is found in: %s', (text) => expect(textsAt(page(`Date ${text} Page`), '2026-12-28')).toEqual([text]))
  test('a day with points between is never read as if the month came first', () => {
    expect([textsAt(page('03.04.2026'), '2026-03-04'), textsAt(page('3/4/2026'), '2026-03-04'), textsAt(page('03.04.2026'), '2026-04-03')]).toEqual([[], ['3/4/2026'], ['03.04.2026']])
  })
  test('accents and the way in which they are written make no difference', () => {
    expect(textsAt(page('Müller & Söhne'), 'Mu\u0308ller & So\u0308hne')).toEqual(['Müller & Söhne'])
    expect(textsAt(page('شركة النور'), 'شركة النور')).toEqual(['شركة النور'])
  })
  test('each place counts, and what stands everywhere says nothing', () => {
    expect(textsAt(page('19 % 19 %', 'net 100,00 19'), 19)).toEqual(['19', '19', '19'])
    // six places are the most: each of them is found, and the seventh makes it a value that says nothing
    for (const [value, text] of [[10, '10'], ['Hose', 'Hose']] as const) expect([6, 7].map((many) => textsAt(page(Array(many).fill(text).join(' ')), value).length)).toEqual([6, 0])
  })
  test('a word that is not sure says so in the value', () => {
    const [one, two] = placesOf(page('88213? 88213', '704,31'), [{ name: 'number', value: '88213' }, { name: 'total', value: 704.31 }])
    expect([one, two]).toEqual([{ name: 'number', value: '88213', places: [[1], [2]], pieces: [], isSure: false }, { name: 'total', value: 704.31, places: [[3]], pieces: [], isSure: true }])
  })
  test('a value into which a model has copied that a word was not sure is found, also when it is one digit', () => {
    const note = page('Pump 12 3?', 'Hose 3 3')
    expect(placesOf(note, [{ name: 'came', value: '3 [not sure: 3]' }])).toEqual([{ name: 'came', value: '3 [not sure: 3]', places: [[3]], pieces: [], isSure: false }])
    expect(textsAt(page('Order PO-88213?'), 'PO-88213 [not sure: PO-88213]')).toEqual(['PO-88213'])
    // without that mark one digit stands anywhere, and no word is looked for
    expect(placesOf(note, [{ name: 'came', value: '3' }, { name: 'number', value: 3 }])).toEqual([])
    // a person has looked at it since
    note.lines[0]![0]![2]! = { ...note.lines[0]![0]![2]!, text: '10', isSure: true, corrected: { was: '3', by: 'Adam Admin', at: '2026-12-28T09:00:00Z' } }
    expect(textsAt(note, '3 [not sure: 3]')).toEqual(['10'])
  })
  test('a short number on a page on which none of the longer values stands is there by chance', () => {
    const given = [{ name: 'number', value: '88213' }, { name: 'came', value: 12 }]
    expect(placesOf(page('Invoice 4711', 'Pump 12'), given)).toEqual([])
    expect(placesOf(page('Order 88213', 'Pump 12'), given).map(({ name }) => name)).toEqual(['number', 'came'])
    // three signs are still short, four are not
    for (const [number, there] of [['471', ['came']], ['4712', []]] as const) expect(placesOf(page('Invoice 88', 'Pump 12'), [{ name: 'number', value: number }, given[1]!]).map(({ name }) => name)).toEqual([...there])
    // an action that has nothing but the short one
    expect(placesOf(page('Invoice 4711', 'Pump 12'), given.slice(1)).map(({ name }) => name)).toEqual(['came'])
  })
  test('a number that is a name is found in groups too, and an amount only as one is written', () => {
    expect([textsAt(page('Account 37 04 0044'), '37040044'), textsAt(page('Account 37 04 0044'), 37040044)]).toEqual([['37 04 0044'], []])
  })
  test('a value that two steps have given stands there once, with the name of the first', () => {
    expect(placesOf(page('88213'), [{ name: 'Read › number', value: '88213' }, { name: 'Check › number', value: 88213 }]).map(({ name }) => name)).toEqual(['Read › number'])
  })
  test('a word that a person has corrected is found by what was read before, and by what stands there', () => {
    const view = page('Order 88218')
    view.lines[0]![0]![1]! = { ...view.lines[0]![0]![1]!, text: '88213', corrected: { was: '88218', by: 'Adam Admin', at: '2026-12-28T09:00:00Z' } }
    expect([textsAt(view, '88218'), textsAt(view, '88213')]).toEqual([['88213'], ['88213']])
    const none = page('Order x')
    none.lines[0]![0]![1]! = { ...none.lines[0]![0]![1]!, text: '', corrected: { was: 'xy', by: null, at: '2026-12-28T09:00:00Z' } }
    expect(placesOf(none, [{ name: 'a', value: 'Order' }])[0]!.places).toEqual([[1]])
  })
  test('a thousand values on a page of a thousand words are found in a moment', () => {
    const large = page(...Array.from({ length: 100 }, (_, line) => Array.from({ length: 10 }, (_, at) => `w${line}-${at}`).join(' ')))
    const values = Array.from({ length: 1000 }, (_, index) => ({ name: String(index), value: index % 3 === 0 ? '2026-12-28' : index % 3 === 1 ? `w${index % 100}-3` : index + 0.5 }))
    const began = performance.now()
    expect(placesOf(large, values)).toHaveLength(100)
    expect(performance.now() - began).toBeLessThan(1500)
  })
})

describe('the values in what somebody has written into a form', () => {
  test('each text and number has its way', () => {
    expect(valuesIn({ number: 'A1', total: 7.5, paid: true, none: null, lines: [{ price: '2.00' }, 'x'] }, (way) => way.join('/'))).toEqual([
      { name: 'number', value: 'A1' }, { name: 'total', value: 7.5 }, { name: 'lines/1/price', value: '2.00' }, { name: 'lines/2', value: 'x' },
    ])
    expect(valuesIn('A1', (way) => way.join('/'))).toEqual([{ name: '', value: 'A1' }])
    expect(valuesIn(null, String)).toEqual([])
  })
  test('a list without an end has one here', () => {
    expect(valuesIn(Array.from({ length: 5000 }, (_, index) => index), String)).toHaveLength(1000)
  })
})
