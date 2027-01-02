/** What an agent reads of the scan of a pile, in which five papers lie one behind the other (#2215). */
import { describe, expect, test } from 'bun:test'
import { NOTHING_ABOUT } from '../../documents/index.ts'
import { beginningsIn, withDocuments } from '../documents-of-file.ts'
import { type FileOfCase, type InputFile, readEvent, textFrom, textOfFile } from '../input-files.ts'

const SCAN: InputFile = { field: 'scan', id: 'file-1' }
type TextFile = Extract<FileOfCase, { kind: 'text' }>
const file = (texts: string[], more: Partial<TextFile> = {}): TextFile => ({ name: 'post.pdf', kind: 'text', parts: texts.map((text, index) => ({ place: `Page ${index + 1}`, text })), notes: [], ...more })
const PILE = ['Invoice RE-11\nEUR 5.00\nPage 1 of 2', 'Invoice RE-11\nPage 2 of 2', 'Invoice RE-12\nEUR 7.00\nPage 1 of 1']

describe('the scan of a pile', () => {
  const pile = withDocuments(file(PILE, { notes: ['The text of 3 pictures was read by a program.'] }))

  test('the agent hears first which pages belong together, and a mark stands where the next one begins', () => {
    expect(textOfFile(SCAN, pile, 40_000).text).toBe([
      '[This file holds 2 documents, one behind the other: pages 1 to 2 (RE-11); page 3 (RE-12). Keep them apart: take the values of one action or of one answer from one of them only. When you work on some of them alone, say which ones are left.]',
      '[The text of 3 pictures was read by a program.]',
      `[Page 1]\n${PILE[0]}`, `[Page 2]\n${PILE[1]}`, `[Page 3 · another document begins here: RE-12]\n${PILE[2]}`,
    ].join('\n\n'))
  })

  test('the mark is there too when an agent opens the file later on, in parts', () => {
    expect(textFrom(pile, 3, 40_000)!.text).toBe(`[Page 3 · another document begins here: RE-12]\n${PILE[2]}`)
    expect(textFrom(pile, 1, 40_000)!.text).toStartWith('[This file holds 2 documents')
  })

  test('the record says how many there are, and no number of them', () => {
    expect(readEvent('file-1', pile)).toMatchObject({ holds: [{ what: 'documents', count: 2 }], noticed: [] })
    expect(JSON.stringify(readEvent('file-1', pile))).not.toContain('RE-1')
    expect(withDocuments(file(PILE, { about: { holds: { pages: 3 }, noticed: [{ code: 'comments', count: 1 }] } })).about).toEqual({ holds: { pages: 3, documents: 2 }, noticed: [{ code: 'comments', count: 1 }] })
  })
})

test('a page that is missing is said, also when there is one document only', () => {
  const lacks = withDocuments(file(['Invoice RE-11\nPage 1 of 3', 'Invoice RE-11\nPage 3 of 3']))
  expect(lacks.notes).toEqual(['Of a document with 3 pages, page 2 is not in this file: it has pages 1 to 2 (RE-11) of it. Say so, and do not guess what stands there.'])
  expect(lacks.about).toEqual({ holds: {}, noticed: [{ code: 'pages_missing', count: 1 }] })
  expect(beginningsIn(lacks).size).toBe(0)
  const more = withDocuments(file(['Page 1 of 1\nInvoice RE-11', 'Invoice RE-12\nPage 4 of 4']))
  expect(more.notes[1]).toBe('Of a document with 4 pages, the pages 1, 2, 3 are not in this file: it has page 2 (RE-12) of it. Say so, and do not guess what stands there.')
})

test('in an archive, each file counts for itself', () => {
  const page = (name: string, number: number, text: string) => ({ place: `${name}, Page ${number}`, text })
  const parts = [{ place: '', text: 'Please book these.' }, page('a.pdf', 1, 'Invoice RE-11'), page('a.pdf', 2, 'Invoice RE-12'), page('b.pdf', 1, 'Invoice RE-13'), { place: 'c.jpg', text: 'Invoice RE-14' }]
  const mail = withDocuments({ name: 'mail.eml', kind: 'text', parts, notes: [], files: [{ name: '', parts: 1 }, { name: 'a.pdf', parts: 2 }, { name: 'b.pdf', parts: 1 }, { name: 'c.jpg', parts: 1 }] } as TextFile)
  expect(mail.notes).toEqual([expect.stringMatching(/^"a\.pdf" holds 2 documents, one behind the other: page 1 \(RE-11\); page 2 \(RE-12\)\./)])
  expect([...beginningsIn(mail)]).toEqual([['a.pdf, Page 2', 'another document begins here: RE-12']])
  expect(mail.about!.holds).toEqual({ documents: 2 })
})

test('of a very large pile the first ones are named, and every other file is as it was', () => {
  const many = withDocuments(file(Array.from({ length: 60 }, (_, index) => `Invoice RE-${1_000 + index}`)))
  expect(many.notes[0]).toContain('holds 60 documents')
  expect(many.notes[0]).toContain('page 40 (RE-1039); and 20 more. Keep')
  const usual = file(['Invoice RE-11\nPage 1 of 2', 'Page 2 of 2'], { about: NOTHING_ABOUT })
  expect(withDocuments(usual)).toBe(usual)
  const none: FileOfCase = { name: 'x.pdf', kind: 'no_text', why: 'scan' }
  expect(withDocuments(none)).toBe(none)
})
