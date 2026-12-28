// DRD-8: what a person confirmed about the pictures of a file, put into its text and its report.
import { describe, expect, test } from 'bun:test'
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { pictureWords, type FilePicture } from '@nexgile/file-readers/pictures'
import { parseExtractAnswer } from '../extractor.ts'
import { describedWords, withDescriptions } from '../pictures/text.ts'

const [A, B] = ['a'.repeat(32), 'b'.repeat(32)]
const TEXT = '# Returns\n\n[Picture 1: not read]\n\nThe till [Picture 2: not read] is at the door.'
const PICTURES: FilePicture[] = [
  { key: A, number: 1, place: 'on page 1', at: TEXT.indexOf('[Picture 1'), viewable: true },
  { key: B, number: 2, place: 'on page 2', at: TEXT.indexOf('[Picture 2'), viewable: true },
]
const PICTURES_NOTE: KnowledgeReadingNote = { code: 'pictures', count: 2, places: ['picture 1 on page 1', 'picture 2 on page 2'] }
const read = (report: KnowledgeReadingNote[] = [PICTURES_NOTE]) => ({ markdown: TEXT, report, pictures: PICTURES })

describe('the descriptions in the text of a file', () => {
  test('one stands where its picture does and says who wrote it; the note counts the others', () => {
    expect(withDescriptions(read(), new Map([[B, { text: 'A till with a card reader', byAgent: true }]]))).toEqual({
      markdown: '# Returns\n\n[Picture 1: not read]\n\nThe till [Picture 2, described by the agent, confirmed by a person: A till with a card reader] is at the door.',
      report: [{ code: 'pictures', count: 1, places: ['picture 1 on page 1'] }],
      keys: [B],
    })
  })

  test('with all of them described nothing is left to say, not even that the file has no text', () => {
    const both = new Map([[A, { text: 'Customer -> Till', byAgent: false }], [B, { text: 'A till', byAgent: false }]])
    const answer = withDescriptions(read([{ code: 'no_text', count: 1, places: [] }, PICTURES_NOTE, { code: 'low_text', count: 1, places: ['page 3'] } as unknown as KnowledgeReadingNote]), both)
    expect(answer.markdown).toBe('# Returns\n\n[Picture 1, described by a person: Customer -> Till]\n\nThe till [Picture 2, described by a person: A till] is at the door.')
    expect(answer.report.map((note) => note.code as string)).toEqual(['low_text'])
    expect(answer.keys).toEqual([A, B])
  })

  test('a description of a picture the file no longer has changes nothing', () => {
    expect(withDescriptions(read(), new Map([['c'.repeat(32), { text: 'Gone', byAgent: true }]]))).toEqual({ markdown: TEXT, report: [PICTURES_NOTE], keys: [] })
    expect(withDescriptions({ markdown: 'Text', report: [] }, new Map([[A, { text: 'x', byAgent: true }]]))).toEqual({ markdown: 'Text', report: [], keys: [] })
  })

  test('nothing in a description ends its brackets, its line or its cell, or passes for another picture', () => {
    const words = describedWords(3, { text: 'Clerk -> [approved] -> Till\n\n# New heading\n| a | b |] [Picture 9: not read]', byAgent: false })
    expect(words).toBe('[Picture 3, described by a person: Clerk -> (approved) -> Till # New heading / a / b /) (Picture 9: not read)]')
    expect(words.match(/[[\]\n|]/g)).toEqual(['[', ']'])
  })
})

test('the marks of the pictures move with the characters U+0000 that are left out before them', () => {
  const markdown = `Pa\u0000ge\u0000 one ${pictureWords(1)} and\u0000 ${pictureWords(2)}`
  const pictures = [1, 2].map((number) => ({ key: String(number).repeat(32), number, place: '', at: markdown.indexOf(pictureWords(number)), viewable: true }))
  const answer = parseExtractAnswer({ markdown, report: [], converterVersion: 12, pictures })!
  expect(answer.markdown).toBe('Page one [Picture 1: not read] and [Picture 2: not read]')
  expect(answer.pictures!.map(({ number, at }) => answer.markdown.startsWith(pictureWords(number), at))).toEqual([true, true])
})
