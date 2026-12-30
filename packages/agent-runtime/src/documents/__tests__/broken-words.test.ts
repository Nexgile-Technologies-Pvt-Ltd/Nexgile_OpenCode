/** Words that a line of a PDF breaks: with the stroke that belongs to them, and without the one that a program has put there. */
import { describe, expect, test } from 'bun:test'
import { drawnPdf, pdfFile } from '../../testing/made-up-documents.ts'
import { mended } from '../broken-words.ts'
import { convertPdf } from '../pdf.ts'

/** `|` is where a line breaks a word, as PDFium says it. */
const whole = (...texts: string[]): string[] => mended(texts.map((text) => text.replaceAll('|', '\uFFFE\n')))
const ENGLISH = 'The rules of the office say what is to be done, and who is to do it. '

describe('a word that a line has broken', () => {
  test('is written as it stands elsewhere in the document', () => {
    expect(whole(`${ENGLISH}Most middle-income countries.`, 'For middle|income ones.')[1]).toBe('For middle-income ones.')
    expect(whole(`${ENGLISH}The information is free.`, 'More infor|mation.')[1]).toBe('More information.')
    // in both ways: as it stands more often
    expect(whole('sub-paragraph, subparagraph, sub-paragraph', 'a sub|paragraph')[1]).toBe('a sub-paragraph')
    expect(whole('sub-paragraph, subparagraph, Subparagraph', 'a sub|paragraph')[1]).toBe('a subparagraph')
    // a broken one proves nothing for another broken one
    expect(whole(`${ENGLISH}self|evident`, 'self|evident')).toEqual([`${ENGLISH}self-evident`, 'self-evident'])
  })

  test('keeps the stroke beside a number, in front of a name and in an address', () => {
    const others = 'infor|mation regu|lation deci|sion information regulation decision '
    expect(whole(`${others}covid|19 in 2024|25, INV|2041 and 12|month`)[0]).toEndWith('covid-19 in 2024-25, INV-2041 and 12-month')
    expect(whole('Die Bestellung und die Online|Bestellung sind eine Bestellung.')[0]).toContain('Online-Bestellung')
    expect(whole(`${ENGLISH}See www.example.test/open|hours and anna@front|desk.test`)[0]).toEndWith('www.example.test/open-hours and anna@front-desk.test')
    // capitals only: a title that a program has broken
    expect(whole('INFORMATION', 'INFOR|MATION')[1]).toBe('INFORMATION')
  })

  test('follows the program that broke many of them, and else the language', () => {
    const many = Array.from({ length: 20 }, (_, i) => `the line ${i} of the text has a regu|lation number`).join('\n')
    expect(whole(many)[0]).not.toContain('-')
    expect(whole(`${ENGLISH}\n`.repeat(100), 'a well|founded claim')[1]).toBe('a well-founded claim')
    expect(whole('Les règles des bureaux et des écoles : une personne peut|être.')[0]).toContain('peut-être')
    expect(whole('Die Frist für eine Rücksen|dung beginnt mit dem Tag, an dem die Ware ankommt.')[0]).toContain('Rücksendung')
  })

  test('whatever stands there, only the breaks change', () => {
    expect(whole('', 'no break')).toEqual(['', 'no break'])
    expect(whole('|', 'a|', '|b', 'a||b')).toEqual(['-', 'a-', '-b', 'a--b'])
    const long = `${'word '.repeat(200_000)}mid|dle`
    const begun = performance.now()
    expect(whole(long)[0]).toEndWith('middle')
    expect(whole(`${'x'.repeat(1_000_000)}|${'y'.repeat(1_000_000)}`)[0]).toHaveLength(2_000_000)
    expect(performance.now() - begun).toBeLessThan(5_000)
  })

  test('in a real file, over all of its pages', async () => {
    const read = await convertPdf(pdfFile([{ lines: ['The rules of the office are for middle-', 'income countries and the well-', 'being of all.'] }, { lines: ['A middle-income country is one of the many.'] }]))
    expect(read.kind === 'text' && read.blocks.map(({ text, page }) => `${page}: ${text}`)).toEqual(['1: The rules of the office are for middle-income countries and the well-being of all.', '2: A middle-income country is one of the many.'])
  })
})

test('the signs of a font for signs are the ones that a person sees', async () => {
  const line = (text: string) => [...text].map((sign, i) => ({ text: sign, at: 60 + i * 7.2, width: 600 }))
  const read = await convertPdf(drawnPdf([line('\uF0B7 one'), line('\uF0A7 two\uF02A'), line('\uF0E3 2026'), line('a \uF0E0 b')]))
  expect(read.kind === 'text' && read.blocks[0]!.text).toBe('• one\n• two*\n© 2026\na → b')
})
