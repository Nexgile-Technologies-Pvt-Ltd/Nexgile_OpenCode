/** TRC-6: the page each search chunk starts on, and what a chunk repeats of the one before it. */
import { describe, expect, test } from 'bun:test'
import { pageOfWords, signsOf, withChunkPages, type ChunkOnPages } from '../chunk-pages.ts'
import { chunkMarkdown, joinPieces, ownPiece, type Chunk } from '../chunker.ts'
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

  test('five pages that say the same are five pages', () => {
    const pages = Array.from({ length: 5 }, () => 'The clerk signs the form and puts it into the green folder.\n\n')
    const chunks = chunkMarkdown(pages.join(''), { maxChars: 70, overlap: 0 })
    expect(withChunkPages(chunks, pages).map((c) => c.page)).toEqual([1, 2, 3, 4, 5])
  })

  test('of a chunk whose words stand on no page nobody knows where the next pages begin in it', () => {
    const chunk = (text: string): Chunk => ({ ...chunkMarkdown(text)[0]! })
    const chunks = withChunkPages([chunk('Page one says this.'), chunk('A picture of a harbour.'), chunk('Page two says that.')], ['Page one says this.', 'Page two says that.'])
    expect(chunks.map((c) => [c.page, c.pageStarts])).toEqual([[1, []], [1, null], [2, []]])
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

describe('the page of a sentence', () => {
  const known = (chunks: Chunk[], pages: string[]): ChunkOnPages[] => withChunkPages(chunks, pages).map((c) => ({ signs: signsOf(c.text), page: c.page!, pageStarts: c.pageStarts! }))
  const read = (pages: string[]) => {
    const { text, starts } = joined(pages)
    return known(chunkMarkdown(text), ownPages(text, { starts, scanned: [] }).map((p) => p.text))
  }
  const part = (page: number, text: string, pageStarts: number[] | null = [], ...headingPath: string[]) => ({ page, signs: signsOf(text), pageStarts, headingPath })

  test('every sentence of 200 pages is on its page, when a page is a third of a chunk, as long as one, and much longer', () => {
    for (const sentences of [1, 3, 12, 60]) {
      const chunks = read(Array.from({ length: 200 }, (_, i) => pageText(i + 1, sentences)))
      for (let page = 1; page <= 200; page++) for (const i of [0, sentences - 1]) expect(pageOfWords(chunks, sentence(page, i)), `${sentences} sentences, page ${page}, sentence ${i}`).toBe(page)
    }
  })
  test('pages without a word between them are counted', () => {
    const chunks = read(['The first page says one thing.\n\n', '', '', 'The fourth page says another thing.\n\n', '', 'The sixth page ends it.'])
    expect(chunks).toHaveLength(1)
    expect(['The first page says', 'The fourth page', 'The sixth page ends it.'].map((words) => pageOfWords(chunks, words))).toEqual([1, 4, 6])
  })
  test('a description of a picture that stands in no page moves nothing', () => {
    const pages = ['Harbour Life pays claims.\n\n', 'A claim is paid within three weeks.\n\n', 'Nobody is paid twice for one claim.']
    const written = `${pages[0]}[Picture: a harbour with four ships, a lighthouse and a long pier, seen from the hill]\n\n${pages[1]}${pages[2]}`
    const chunks = known(chunkMarkdown(written), pages)
    expect(pages.map((words) => pageOfWords(chunks, words))).toEqual([1, 2, 3])
  })
  test('under its heading first, whatever its lines, spaces and capitals; a sentence that the end of a chunk cuts is where it begins', () => {
    const chunks = [part(4, 'A policy ends\nin May.', [], 'Old'), part(9, 'So it is. A  policy ends in May.', [7], 'New')]
    const under = (heading: string) => (c: { headingPath: string[] }) => c.headingPath[0] === heading
    expect(pageOfWords(chunks, 'a policy ends in may.', under('New'))).toBe(10)
    expect(pageOfWords(chunks, 'A policy ends in May.', under('Other'))).toBe(4)
    expect(pageOfWords(chunks, 'A policy ends in May.')).toBe(4)
    expect(pageOfWords(chunks, 'It is not there.')).toBeNull()
    expect(pageOfWords(chunks, ' ')).toBeNull()
    expect(pageOfWords([], 'A policy ends in May.')).toBeNull()
    const long = 'Whoever takes out a policy in the last week of a year pays from the first day of the next one, and not before.'
    const cut = `One page. ${long.slice(0, 40)}`
    expect(pageOfWords([part(3, cut, [signsOf('One').length]), part(5, `${long.slice(0, 40)}${long.slice(40)}`)], long)).toBe(4)
  })
  test('of a file that was read before: the page of the chunk when the next one begins on it too, else nobody says one', () => {
    const chunks = [part(4, 'The first rule.', null), part(4, 'The second rule.', null), part(6, 'The third rule.', null)]
    expect(['The first rule.', 'The second rule.', 'The third rule.'].map((words) => pageOfWords(chunks, words))).toEqual([4, null, null])
  })
})
