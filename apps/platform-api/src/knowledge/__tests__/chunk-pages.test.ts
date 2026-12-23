/** TRC-6: the page each search chunk starts on, and what a chunk repeats of the one before it. */
import { describe, expect, test } from 'bun:test'
import { withChunkPages } from '../chunk-pages.ts'
import { chunkMarkdown, joinPieces, ownPiece } from '../chunker.ts'
import { ownPages, textOfPages, textsOfPages, type KnowledgePage } from '../file-pages.ts'

const sentence = (page: number, i: number) => `On page ${page} the rule ${i} says that the clerk of office ${page * 31 + i} signs the form.`
const pageText = (page: number, sentences: number) => `${page % 5 === 1 ? `# Chapter ${page}\n\n` : ''}Manual of the office, for its clerks\n\n${Array.from({ length: sentences }, (_, i) => sentence(page, i)).join('\n')}\n\n`
const joined = (pages: string[]) => ({ text: pages.join(''), starts: pages.map((_, i) => pages.slice(0, i).join('').length) })
/** The page of the first whole sentence that the chunk says for the first time. */
const said = (before: string | null, text: string) => Number(/On page (\d+) the rule/.exec(ownPiece(before, text).text)?.[1])

describe('withChunkPages', () => {
  test('600 pages: every chunk is on the page that it starts on, also when a page is shorter or longer than a chunk', () => {
    for (const sentences of [3, 12, 60]) {
      const { text, starts } = joined(Array.from({ length: 600 }, (_, i) => pageText(i + 1, sentences)))
      const chunks = withChunkPages(chunkMarkdown(text), ownPages(text, { starts, scanned: [] }).map((p) => p.text))
      expect(chunks.length).toBeGreaterThanOrEqual(120)
      chunks.forEach((chunk, i) => {
        const before = chunks[i - 1]?.headingText === chunk.headingText ? chunks[i - 1]!.text : null
        // a chunk may begin with the last words of a page, or with the line at its top
        expect(said(before, chunk.text) - chunk.page!, `chunk ${i}`).toBeWithin(0, 2)
      })
      expect(chunks.at(-1)!.page).toBeGreaterThan(590)
    }
  })

  test('a page that was read from a scan, a picture whose description begins a chunk, and a heading that is no chunk', () => {
    const page = (n: number, text: string, readText: string | null = null): KnowledgePage => ({ page: n, state: readText === null ? 'text' : 'read', text, readText, confidence: 90, correctedText: null })
    const pages = [page(1, '# Contract\n\nThe parties agree on this.'), page(2, '', '# 12 months\nof notice are needed.'), page(3, 'Signed in Oslo.')]
    const chunks = withChunkPages(chunkMarkdown(textOfPages('', 'application/pdf', pages)), textsOfPages(pages))
    expect(chunks.map((c) => [c.headingPath.at(-1), c.page])).toEqual([[undefined, 1], ['Contract', 1], ['Page 2 (read from a scan)', 2], ['Page 3', 3]])
    const own = ['Before it.\n\n', '[Picture 1: not read]\n\nAfter the picture there is this sentence.\n\n', 'The last page.']
    const text = own.join('').replace('[Picture 1: not read]', '[Picture 1, described by a person: a lift]')
    expect(withChunkPages(chunkMarkdown(text, { maxChars: 60 }), own).map((c) => c.page)).toEqual([1, 2, 2, 3].slice(0, chunkMarkdown(text, { maxChars: 60 }).length))
  })

  test('a file without pages has none', () => {
    expect(withChunkPages(chunkMarkdown('# A\n\nSome words.'), []).map((c) => c.page)).toEqual([undefined])
  })
})

test('ownPiece: the overlap goes, the heading row of a table is told apart', () => {
  const rows = Array.from({ length: 120 }, (_, i) => `| ${i + 2} | Country ${i} | open |`).join('\n')
  const chunks = chunkMarkdown(`# Sheet\n\nSome words before the table.\n\n| Row | Country | State |\n| --- | --- | --- |\n${rows}`)
  const own = chunks.map((c, i) => ownPiece(chunks[i - 1]?.text ?? null, c.text))
  expect(own.slice(1).every((o) => o.tableHeading === '| Row | Country | State |\n| --- | --- | --- |\n')).toBe(true)
  expect(own.map((o) => o.text).join('\n')).toBe(joinPieces(chunks.map((c) => c.text)))
  const words = chunkMarkdown('The clerk signs the form. '.repeat(200)).map((c) => c.text)
  expect(words.length).toBeGreaterThan(2)
  expect(ownPiece(words[0]!, words[1]!)).toMatchObject({ tableHeading: '' })
  expect(words[1]!.endsWith(ownPiece(words[0]!, words[1]!).text)).toBe(true)
  expect(ownPiece(words[0]!, words[1]!).text.length).toBeLessThan(words[1]!.length)
})
