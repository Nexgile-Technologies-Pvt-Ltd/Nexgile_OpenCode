/** Two readings of a page become one list of words. A word is sure only when both say the same (`../words.ts`). */
import { describe, expect, test } from 'bun:test'
import { agreedWords, type FoundWord, lateWords, type PageWord, settledWords, wordsOfTable } from '../words.ts'

/** Letters are 14 wide and 20 high here. */
const word = (text: string, x: number, more: Partial<FoundWord> = {}): FoundWord => ({ text, x, y: 100, w: text.length * 14, h: 20, certainty: 95, block: 0, line: 0, ...more })
const said = (words: readonly PageWord[]): string[] => words.map(({ text, isSure }) => (isSure ? text : `${text}?`))
const agree = (first: FoundWord[], second: FoundWord[]): string[] => said(agreedWords(first, second))

test('the table of the engine: only its words, with their places in the picture that came', () => {
  const table = [
    ['1', '1', '0', '0', '0', '0', '0', '0', '800', '600', '-1', ''], ['4', '1', '1', '1', '1', '0', '20', '40', '300', '20', '-1', ''],
    ['5', '1', '1', '1', '1', '1', '20', '40', '100', '20', '96.5', 'Total'], ['5', '1', '1', '1', '1', '2', '140', '40', '60', '20', '31.25', '12,50'],
    ['5', '1', '1', '1', '2', '1', '20', '80', '60', '20', '90', 'Thanks'], ['5', '1', '1', '1', '2', '2', '90', '80', '6', '20', '90', '  '],
    ['5', '1', '2', '1', '1', '1', '20', '140', '60', '20', '90', 'broken\ud800'],
  ].map((row) => row.join('\t')).join('\n')
  expect(wordsOfTable(table, 2, { x: 5, y: 7 })).toEqual([
    { text: 'Total', x: 15, y: 27, w: 50, h: 10, certainty: 96.5, block: 1, line: 0 }, { text: '12,50', x: 75, y: 27, w: 30, h: 10, certainty: 31.25, block: 1, line: 0 },
    { text: 'Thanks', x: 15, y: 47, w: 30, h: 10, certainty: 90, block: 1, line: 1 }, { text: 'broken\ufffd', x: 15, y: 77, w: 30, h: 10, certainty: 90, block: 2, line: 2 },
  ])
})

describe('what is sure', () => {
  test('a word that both readings have', () => expect(agree([word('Total', 0), word('29,240.76', 200)], [word('Total', 2), word('29,240.76', 198)])).toEqual(['Total', '29,240.76']))
  test('not one that they have in two ways, however sure each of them is', () => expect(agree([word('28,240.76', 0)], [word('29,240.76', 0)])).toEqual(['28,240.76?']))
  test('the surer one is taken', () => {
    expect(agree([word('28,240.76', 0, { certainty: 70 })], [word('29,240.76', 0)])).toEqual(['29,240.76?'])
    expect(agree([word('28,240.76', 0, { certainty: 86 })], [word('29,240.76', 0)])).toEqual(['28,240.76?'])
  })
  test('one that only one of them has is kept and is not sure', () => {
    expect(agree([word('Total', 0)], [])).toEqual(['Total?'])
    expect(agree([], [word('Total', 0)])).toEqual(['Total?'])
  })
  test('a number needs more certainty than a word', () => {
    const [name, number] = [word('Total', 0, { certainty: 70 }), word('12,50', 200, { certainty: 70 })]
    expect(agree([name, number], [name, number])).toEqual(['Total', '12,50?'])
    expect(agree([word('Total', 0, { certainty: 59 })], [word('Total', 0, { certainty: 59 })])).toEqual(['Total?'])
    expect(agree([word('Total', 0)], [word('Total', 0, { certainty: 20 })])).toEqual(['Total?'])
  })
  test('marks around a word do not count, but a minus, a brace and what stands inside a number do', () => {
    expect(agree([word('‘Netto', 0)], [word('Netto', 10)])).toEqual(['Netto'])
    expect(agree([word('Netto', 0)], [word('Netto.', 0)])).toEqual(['Netto'])
    expect(agree([word('-12,50', 0)], [word('12,50', 14)])).toEqual(['-12,50?'])
    expect(agree([word('(12,50)', 0)], [word('12,50', 14)])).toEqual(['(12,50)?'])
    expect(agree([word('1.450', 0)], [word('1450', 0)])).toEqual(['1.450?'])
  })
  test('the same letters in one piece and in two are the same word', () => {
    expect(agree([word('DE43', 0)], [word('DE', 0), word('43', 28)])).toEqual(['DE43'])
    expect(agree([word('zahlen', 0), word('Sie', 90)], [word('zahlenSie', 0)])).toEqual(['zahlen', 'Sie'])
  })
  test('a word whose box reaches over the next one does not disturb it', () => expect(agree([word('Hose,', 0), word('5m', 80)], [word('Hose,', 0, { w: 110 }), word('5m', 80)])).toEqual(['Hose,', '5m']))
  test('one word in two pieces in the first reading does not stand there twice', () => {
    expect(agree([word('3,390', 0, { certainty: 50 }), word('27', 78, { certainty: 40 })], [word('3,390.27', 0)])).toEqual(['3,390.27?'])
  })
})

describe('what both readings get wrong in the same way is never sure', () => {
  for (const text of ['DEO4', 'DES6', 'DE1S', '1O4', '2l5', '9S1', '29;240.76', 'fiir']) test(text, () => expect(agree([word(text, 0)], [word(text, 0)])).toEqual([`${text}?`]))
  for (const text of ['=', '~', '“', '..']) test(`${text} alone, which a drop on a number looks like`, () => expect(agree([word(text, 0)], [word(text, 0)])).toEqual([`${text}?`]))
  for (const text of ['-', '–', '&', '•']) test(`but ${text} alone is`, () => expect(agree([word(text, 0)], [word(text, 0)])).toEqual([text]))
  test('and not one of them that is hardly seen', () => expect(agree([word('-', 0, { certainty: 70 })], [word('-', 0, { certainty: 70 })])).toEqual(['-?']))
  for (const text of ['DE04', 'BS1', 'P-20', 'Order', '29,240.76', 'A4,', '14:30']) test(`but ${text} is`, () => expect(agree([word(text, 0)], [word(text, 0)])).toEqual([text]))
})

describe('what is no word', () => {
  test('specks and borders are left out', () => {
    expect(agree([word('|', 0, { certainty: 50 }), word('~', 50, { certainty: 80 }), word('ab', 90, { certainty: 30 })], [])).toEqual([])
    expect(agree([], [word('—', 0), word('ey', 50, { certainty: 70 }), word('eyes', 100, { certainty: 44 })])).toEqual([])
  })
  test('a digit alone is not, although it is short', () => expect(agree([], [word('4', 0, { certainty: 50 })])).toEqual(['4?']))
  test('a percent sign is a word', () => expect(agree([word('%', 0)], [])).toEqual(['%?']))
})

describe('looking once more', () => {
  const [doubt] = agreedWords([word('28,240.76', 0)], [word('29,240.76', 0)])
  test('when both sizes say the same, that counts', () => {
    const settled = settledWords([doubt!], [word('29,240.76', 0)], [word('29,240.76', 3, { certainty: 70 })])
    expect(said(settled!)).toEqual(['29,240.76'])
    expect(settled![0]).toMatchObject({ x: 3, block: 0, line: 0, certainty: 95, isLate: false })
  })
  test('when they do not, or find nothing, it stays as it is', () => {
    expect(settledWords([doubt!], [word('29,240.76', 0)], [word('28,240.76', 0)])).toBeNull()
    expect(settledWords([doubt!], [], [])).toBeNull()
    expect(settledWords([doubt!], [word('—', 0)], [word('—', 0)])).toBeNull()
  })
  test('and when they see only a piece of the word', () => expect(settledWords([doubt!], [word('240.76', 0)], [word('240.76', 0)])).toBeNull())
  test('a guess does not become sure, and neither does what is mixed up', () => {
    expect(said(settledWords([doubt!], [word('29,240.76', 0, { certainty: 60 })], [word('29,240.76', 0, { certainty: 70 })])!)).toEqual(['29,240.76?'])
    expect(said(settledWords([doubt!], [word('DEO4', 0)], [word('DEO4', 0)])!)).toEqual(['DEO4?'])
  })
})

describe('a place that no reading has seen, looked at in two sizes', () => {
  const [pump, price] = agreedWords([word('Pump', 0), word('36.90', 300)], [word('Pump', 0), word('36.90', 300)]) as [PageWord, PageWord]
  const late = (small: FoundWord[], large: FoundWord[]) => said(lateWords([pump, price], small, large))

  test('a digit that both looks say is sure, and comes as a word of no line', () => {
    expect(late([word('7', 200)], [word('7', 200)])).toEqual(['7'])
    expect(lateWords([pump, price], [word('7', 200)], [word('7', 200)])).toMatchObject([{ isLate: true, block: 1, line: 1 }])
  })
  test('one that they see in two ways, or that only one of them sees, is there and not sure', () => {
    expect(late([word('1', 200)], [word('7', 200)])).toEqual(['7?'])
    expect(late([word('7', 200)], [])).toEqual(['7?'])
    expect(late([], [word('7', 200)])).toEqual(['7?'])
    expect(late([word('7', 200, { certainty: 50 })], [word('7', 200, { certainty: 60 })])).toEqual(['7?'])
  })
  test('a speck that looks like a letter to one of them is nothing, and a letter that both see is one', () => {
    expect(late([word('i', 200)], [])).toEqual([])
    expect(late([word('i', 200, { certainty: 60 })], [word('i', 200, { certainty: 60 })])).toEqual([])
    expect(late([word('M', 200)], [word('M', 200)])).toEqual(['M'])
    expect(late([word('=', 200)], [word('=', 200)])).toEqual([])
  })
  test('what is a part of the word beside it is not said twice', () => {
    const [hose] = agreedWords([word('5m', 100, { w: 14 })], [word('5m', 100, { w: 14 })]) as [PageWord]
    expect(lateWords([hose], [word('5', 84)], [word('5', 84)])).toEqual([])
    expect(said(lateWords([hose], [word('5', 30)], [word('5', 30)]))).toEqual(['5'])
    expect(late([word('Pump', 10)], [word('Pump', 10)])).toEqual([])
  })
})
