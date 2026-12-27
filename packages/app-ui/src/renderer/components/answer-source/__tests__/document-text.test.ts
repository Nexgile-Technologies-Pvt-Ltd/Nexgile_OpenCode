import { describe, expect, test } from 'bun:test'
import { attachedDocument, documentKind, pdfPassage } from '../document-text'

test('which documents can be looked through', () => {
  expect(['a.pdf', 'b.docx', 'c.xlsx', 'd.pptx', 'e.html', 'f.md', 'g.csv', 'h.txt', 'i.json', 'j.ts'].map(documentKind)).toEqual(['pdf', 'office', 'office', 'office', 'html', 'text', 'text', 'text', 'text', 'text'])
  expect(['a.png', 'b.mp3', 'c.zip', 'd.doc', 'noextension'].map(documentKind)).toEqual([null, null, null, null, null])
})

test('a file that was sent in the chat is found by its name, the newest one first', () => {
  const file = (name: string, storedPath: string) => ({ name, storedPath }) as NonNullable<Parameters<typeof attachedDocument>[0][number]['attachments']>[number]
  const messages = [{ attachments: [file('Lease.pdf', '/s/1_Lease.pdf')] }, {}, { attachments: [file('Lease.pdf', '/s/2_Lease.pdf'), file('Plan.docx', '/s/3_Plan.docx')] }]
  expect(attachedDocument(messages, 'files/Lease.pdf')).toBe('/s/2_Lease.pdf')
  expect(attachedDocument(messages, '/elsewhere/3_Plan.docx')).toBe('/s/3_Plan.docx')
  expect(attachedDocument(messages, 'Other.pdf')).toBeNull()
})

describe('the words of a quote in the pieces of a PDF page', () => {
  /** The marked part of each piece, as the preview marks it */
  const marked = (pieces: string[], quote: string) => {
    const place = pdfPassage(quote).find(pieces)
    if (!place) return null
    return [place, ...(place.more ?? [])].map(({ start, end }) => pieces.flatMap((piece, i) => (i < start.piece || i > end.piece ? [] : [piece.slice(i === start.piece ? start.at : 0, i === end.piece ? end.at : piece.length)])).filter(Boolean))
  }

  test('go over several pieces and lines', () => {
    expect(marked(['This contract ', 'ends on 30', '', 'September 2027. It renews'], 'ends on 30 September 2027')).toEqual([['ends on 30', 'September 2027']])
  })

  test('are several places of one page', () => {
    expect(marked(['ends on 30 June 2027.', 'It renews, ', 'unless notice is given.'], 'ends on 30 June 2027 … unless notice is given')).toEqual([['ends on 30 June 2027'], ['unless notice is given']])
  })

  test('are not found when the page has other words, and every page is looked through', () => {
    expect(marked(['ends on 30 June 2027.'], 'ends on 30 July 2027')).toBeNull()
    expect(marked([], 'ends')).toBeNull()
    expect(pdfPassage('ends')).toMatchObject({ from: null, to: null })
  })

  test('cannot be looked for in a scan, whose pages have no words', () => {
    const scan = pdfPassage('ends')
    scan.find(['', ' '])
    expect(scan.isScan()).toBe(true)
    scan.find(['', 'It renews'])
    expect(scan.isScan()).toBe(false)
  })
})
