/** TRC-8: where each part of a file ends in the text put together from them, and the ids of sections. */
import { describe, expect, test } from 'bun:test'
import { chunkMarkdown } from '../../chunker.ts'
import { chunksToMarkdown, chunksToText } from '../../text.ts'
import { sectionId, sectionOf } from '../sections.ts'

const chapter = (name: string, sentences: number) => `# ${name}\n\n${Array.from({ length: sentences }, (_, i) => `${name}, sentence ${i + 1}: a parcel is sent back in the box it came in.`).join('\n\n')}\n\n`
const parts = (markdown: string) => chunkMarkdown(markdown).map((c, ordinal) => ({ ...c, ordinal }))

describe('where a part ends', () => {
  test('each part ends where the text of the parts up to it ends', () => {
    const all = parts(`${chapter('Germany', 90)}## Letters\n\nA letter is not sent back.\n\n${chapter('France', 60)}${chapter('Spain', 1)}`)
    expect(all.length).toBeGreaterThan(6)
    const text = chunksToText(all)
    expect(text.markdown).toBe(chunksToMarkdown(all))
    expect(text.parts.map((p) => p.part)).toEqual(all.map((c) => c.ordinal))
    all.forEach((_, i) => {
      const upTo = chunksToText(all.slice(0, i + 1)).markdown.trimEnd()
      expect(text.markdown.slice(0, text.parts[i]!.end)).toBe(upTo)
    })
  })

  test('nothing without parts', () => expect(chunksToText([])).toEqual({ markdown: '', parts: [] }))
})

describe('the id of a section', () => {
  test('names the reading of the file and its parts, and is told from a heading', () => {
    const id = sectionId({ reading: '4711', from: 3, to: 9 })
    expect(sectionOf(id)).toEqual({ reading: '4711', from: 3, to: 9 })
    for (const other of ['', 'Germany', '3-9', '4711:', '4711:9-3', '4711:3-', 'a:3-9', '2.1 Limits: 3-9', `${'9'.repeat(40)}:1-2`]) expect(sectionOf(other), other).toBeNull()
  })
})
