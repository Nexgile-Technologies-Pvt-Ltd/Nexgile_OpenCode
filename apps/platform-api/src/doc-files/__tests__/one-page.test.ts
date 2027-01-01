/** PGE-7: a file of one page, a PDF and a Word file, on A4 and on Letter: how small its type gets, and what is refused. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { documentTree, parseSpecMarkdown } from '@nexgile/spec-editor'
import { SUMMARY_PARTS, summaryMarkdown, type SummaryPart, type SummaryStatement } from '@nexgile/spec-model/one-page-summary'
import type { DocFileHead, DocFileJob } from '../content.ts'
import type { FileItem } from '../items.ts'
import { compactRoom, compactStyles, compactType, levelUnderTitle, NotOnePage, ONE_PAGE_SCALES, onePageOf, onOnePage, underTitle } from '../one-page.ts'
import { A4, LETTER } from '../page-layout.ts'
import { makePdf } from '../pdf.ts'
import { inMakerFolder, runMaker } from '../run-maker.ts'
import { makeWord } from '../word.ts'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import { pdfFile } from './pdf-files.ts'
import { GERMAN_STYLES, line, picture, PIXEL, templateFile } from './template-fixtures.ts'
import { wordFile } from './word-files.ts'

const TITLE = 'Storefront checkout on one page'
const PAPERS = [['a4', A4], ['letter', LETTER]] as const
const headOn = (paper: 'a4' | 'letter', more: Partial<DocFileHead> = {}): DocFileHead => ({
  title: TITLE,
  subtitles: ['Storefront checkout', 'Version 1 · Draft · 28 December 2026'],
  version: 'Version 1',
  state: 'Draft',
  project: 'Storefront checkout',
  date: '28 December 2026',
  label: null,
  language: 'en-US',
  words: fileWords(translator()),
  appendices: [],
  isOnePage: true,
  paper,
  ...more,
})

const WORDS = 'People who buy more than one thing leave the shop before they pay because the basket is lost when they change the device and never come back'.split(' ')
const say = (words: number, from: number) => `${Array.from({ length: words }, (_, i) => WORDS[(from + i) % WORDS.length]).join(' ')} ${from}.`
const source = (label: string) => ({ label, href: `https://app.nexgile.test/o/acme-dev/specs/SHOP/product/${encodeURIComponent(label)}` })

/** A summary of so many statements in each part, each of so many words. */
function summary({ statements, words, sources = ['Saved basket'] }: { statements: number; words: number; sources?: string[] }): string {
  const parts = Object.fromEntries(SUMMARY_PARTS.map((part, p) => [part, Array.from({ length: statements }, (_, i) => ({ text: say(words, p * 10 + i), sources: sources.map(source) }))])) as unknown as Record<SummaryPart, SummaryStatement[]>
  return summaryMarkdown({ title: TITLE, language: 'en', parts })
}
/** The most that the agent may write: 350 words in 40 statements. */
const FULL = summary({ statements: 5, words: 8, sources: ['Saved basket on every device', 'Phase Payments and refunds'] })
const SHORT = summary({ statements: 1, words: 12 })

const itemOf = (markdown: string, title = TITLE): FileItem => ({
  id: 'd0',
  group: null,
  title,
  revision: 1,
  line: null,
  blocks: async () => documentTree(parseSpecMarkdown(markdown, 'product').doc),
  parts: async () => ({ comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set<string>() }),
})
const pdf = async (markdown: string, head: DocFileHead, template: Uint8Array | null = null) => pdfFile((await makePdf(head, [itemOf(markdown)], template)).bytes)
const word = async (markdown: string, head: DocFileHead, template: Uint8Array | null = null) => wordFile((await makeWord(head, [itemOf(markdown)], template)).bytes)
const count = (text: string, part: string) => text.split(part).length - 1
/** The height of the letters of a run of words, in points. */
const textHeight = (page: Awaited<ReturnType<typeof pdf>>['pages'][number], words: string) => {
  const box = page.boxes.find((b) => b.words?.includes(words))!
  return box.top - box.bottom
}
const normalSize = (file: ReturnType<typeof wordFile>) => Number(/<w:docDefaults>[\s\S]*?<w:sz w:val="(\d+)"\/>/.exec(file.xml('word/styles.xml'))![1])

describe('a PDF of one page', () => {
  test.each(PAPERS)('holds the whole summary on %s, the short one and the longest', async (paper, size) => {
    for (const markdown of [SHORT, FULL]) {
      const file = await pdf(markdown, headOn(paper))
      expect(file.pages).toHaveLength(1)
      const [page] = file.pages
      expect([page!.width * 20, page!.height * 20].map(Math.round)).toEqual([size.width, size.height])
      const text = page!.text.replace(/\s+/g, ' ')
      // nothing is lost at the end of the page, and each statement has the links behind it
      for (const [, statement] of markdown.matchAll(/^(?:- )?([^#\n[]+?\d\.)/gm)) expect(text).toContain(statement!)
      expect(page!.links.filter((l) => typeof l === 'string' && l.startsWith('https://app.nexgile.test/')).length).toBeGreaterThanOrEqual(markdown.split('](').length - 1)
      expect(text).toContain('Biggest risk')
      expect(text).toContain('Page 1 of 1')
      expect(text).toContain('Draft')
    }
  })

  test('says its title once in the text, and has no contents', async () => {
    const { pages, bookmarks } = await pdf(SHORT, headOn('a4'))
    // the header has it too
    expect(count(pages[0]!.text.replace(/\s+/g, ' '), TITLE)).toBe(2)
    expect(pages[0]!.text).not.toContain('Contents')
    expect(bookmarks.map((b) => b.title)).toEqual(SHORT.match(/(?<=^## ).+/gm)!)
  })

  test('keeps a heading that is another one than the title, and adds none', async () => {
    const other = await pdf(SHORT.replace(`# ${TITLE}`, '# For the board'), headOn('a4'))
    expect(other.pages[0]!.text).toContain('For the board')
    const without = await pdf(SHORT.replace(`# ${TITLE}\n\n`, ''), headOn('a4'))
    expect(count(without.pages[0]!.text.replace(/\s+/g, ' '), TITLE)).toBe(2)
  })

  test('has the largest type that fits', async () => {
    const [short, full] = [await pdf(SHORT, headOn('a4')), await pdf(FULL, headOn('a4'))]
    const [large, small] = [short, full].map((file) => textHeight(file.pages[0]!, 'People who buy'))
    expect(large!).toBeGreaterThan(small!)
  })

  test('of more text than a page is refused, and so is a table that needs a page of its own', async () => {
    await expect(pdf(say(2_500, 1), headOn('a4'))).rejects.toBeInstanceOf(NotOnePage)
    const wide = Array.from({ length: 24 }, (_, i) => `ColumnWithALongName${i}`)
    await expect(pdf(`# T\n\n| ${wide.join(' | ')} |\n|${wide.map(() => '---').join('|')}|\n| ${wide.join(' | ')} |`, headOn('a4'))).rejects.toBeInstanceOf(NotOnePage)
  })

  test("keeps the header and the colours of an organisation's template, on the paper that was asked for", async () => {
    const template = templateFile({
      styles: GERMAN_STYLES,
      header: `${picture('rId9')}${line('Acme GmbH')}`,
      footer: line('Internal', 'Fuzeile'),
      relationships: [['rId9', 'image', 'media/logo.png']],
      parts: { 'word/media/logo.png': PIXEL },
      section: '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="2835" w:right="2268" w:bottom="2268" w:left="2268" w:header="708" w:footer="708" w:gutter="0"/>',
    })
    for (const [paper, size] of PAPERS) {
      const file = await pdf(FULL, headOn(paper), template)
      expect(file.pages).toHaveLength(1)
      expect(Math.round(file.pages[0]!.width * 20)).toBe(size.width)
      expect(file.text).toContain('Acme GmbH')
      expect(file.text).toContain('Internal')
      expect(file.text).toContain('Biggest risk')
    }
  })

  test('without the wish for one page is the file of before', async () => {
    const { isOnePage: _, ...head } = headOn('a4')
    const file = await pdf(SHORT, head)
    expect(file.pages).toHaveLength(2)
    expect(file.text).toContain('Contents')
  })
})

describe('a Word file of one page', () => {
  test.each(PAPERS)('has the paper %s, narrow margins, no contents and no break before the text', async (paper, size) => {
    const file = await word(FULL, headOn(paper))
    const xml = file.xml('word/document.xml')
    expect(/<w:pgSz [^>]*>/.exec(xml)![0]).toBe(`<w:pgSz w:w="${size.width}" w:h="${size.height}"/>`)
    expect(Number(/w:top="(\d+)"/.exec(xml.slice(xml.lastIndexOf('<w:pgMar')))![1])).toBeLessThan(A4.margins.top)
    expect(xml).not.toContain('Table of Contents')
    expect(xml).not.toContain('w:pageBreakBefore')
    // the line that counts the pages is not in the file
    expect(xml).not.toContain('NUMPAGES')
    expect(file.paragraphs.filter((p) => p === TITLE)).toHaveLength(1)
    for (const [, statement] of FULL.matchAll(/^- ([^\n[]+?\d\.)/gm)) expect(file.text).toContain(statement!)
    expect(file.links).toContain(source('Saved basket on every device').href)
  })

  test('has smaller type the more it holds, and refuses what does not fit', async () => {
    const [short, full] = [await word(SHORT, headOn('letter')), await word(FULL, headOn('letter'))]
    expect(normalSize(short)).toBeGreaterThan(normalSize(full))
    expect(normalSize(full)).toBeGreaterThanOrEqual(14)
    await expect(word(say(2_500, 1), headOn('letter'))).rejects.toBeInstanceOf(NotOnePage)
    // the longest text of a document is not even laid out
    await expect(word('a\n\n'.repeat(120_000), headOn('letter'))).rejects.toBeInstanceOf(NotOnePage)
  })

  test("takes an organisation's template in smaller type", async () => {
    const styles = [...GERMAN_STYLES.map(([id, name, rest]) => (name === 'Normal' ? ([id, name, '<w:qFormat/><w:pPr><w:spacing w:before="240" w:after="240"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="28"/></w:rPr>'] as const) : ([id, name, rest] as const)))]
    const file = await word(FULL, headOn('a4'), templateFile({ styles, header: line('Acme GmbH') }))
    const normal = /<w:style [^>]*w:styleId="Standard">[\s\S]*?<\/w:style>/.exec(file.xml('word/styles.xml'))![0]
    expect(Number(/<w:sz w:val="(\d+)"\/>/.exec(normal)![1])).toBeLessThan(28)
    expect(Number(/w:after="(\d+)"/.exec(normal)![1])).toBeLessThan(240)
    expect(normal).toContain('Georgia')
  })
})

describe('the steps', () => {
  test('take the largest size of one page with few tries, and a long text ends after two', async () => {
    for (const [i, fits] of ONE_PAGE_SCALES.entries()) {
      const tried: number[] = []
      const made = await onOnePage(async (scale) => {
        tried.push(scale)
        return { pages: scale <= fits ? 1 : 2, file: scale }
      })
      expect(made).toBe(fits)
      expect(new Set(tried).size).toBe(tried.length)
      expect(tried.length).toBeLessThanOrEqual(i === 0 ? 1 : 5)
    }
    const tried: number[] = []
    await expect(onOnePage(async (scale) => (tried.push(scale), { pages: 40, file: scale }))).rejects.toBeInstanceOf(NotOnePage)
    await Bun.sleep(0)
    expect(tried).toEqual([ONE_PAGE_SCALES[0], ONE_PAGE_SCALES.at(-1)!])
  })

  test('keep a title larger than a heading and a heading larger than the text', () => {
    for (const scale of ONE_PAGE_SCALES) {
      const [title, heading, text] = [24, 14, 10.5].map((points) => compactType(points, scale))
      expect(title!).toBeGreaterThan(heading!)
      expect(heading!).toBeGreaterThan(text!)
      expect(text!).toBeGreaterThanOrEqual(6.9)
      expect(compactRoom(20, scale)).toBeLessThan(20)
    }
  })

  test('take a narrow margin of the page and make a wide one narrow', () => {
    const tight = { ...A4, margins: { ...A4.margins, left: 300, top: 5_000 } }
    expect(onePageOf(tight, 'letter')).toMatchObject({ width: LETTER.width, height: LETTER.height, margins: { left: 300, top: 1077, gutter: 0 } })
    expect(onePageOf(LETTER, undefined)).toMatchObject({ width: A4.width, height: A4.height })
  })

  test('change sizes and the room between paragraphs in the styles, and nothing else', () => {
    const styles = '<w:sz w:val="22"/><w:szCs w:val="48"/><w:spacing w:before="240" w:after="80" w:line="264" w:lineRule="auto"/><w:spacing w:after="0"/><w:sz w:val="4"/>'
    expect(compactStyles(styles, 1)).toBe('<w:sz w:val="21"/><w:szCs w:val="31"/><w:spacing w:before="144" w:after="48" w:line="264" w:lineRule="auto"/><w:spacing w:after="0"/><w:sz w:val="12"/>')
  })

  test('leave the title out only where it is the same words', () => {
    const blocks = (markdown: string) => documentTree(parseSpecMarkdown(markdown, 'product').doc)
    expect(underTitle({ title: 'A  b' }, blocks('# A b\n\nText'))).toHaveLength(1)
    expect(underTitle({ title: 'A b' }, blocks('# A c\n\nText'))).toHaveLength(2)
    expect(underTitle({ title: 'A b' }, blocks('Text'))).toHaveLength(1)
    expect(underTitle({ title: 'A b' }, [])).toHaveLength(0)
    expect([blocks('## B\n\n### C'), blocks('# A\n\n## B'), blocks('Text'), []].map(levelUnderTitle)).toEqual([-1, 0, 0, 0])
  })
})

test('the maker says why there is no file', () =>
  inMakerFolder(async (folder) => {
    const job = (format: DocFileJob['format']): DocFileJob => ({ format, head: headOn('a4'), items: [{ id: 'd0', group: null, title: TITLE, kind: 'product', revision: 1, line: null, file: 'd0.json' }], template: null })
    const write = (markdown: string) => Bun.write(join(folder, 'd0.json'), JSON.stringify({ text: { markdown }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }))
    for (const format of ['pdf', 'docx'] as const) {
      await Bun.write(join(folder, 'job.json'), JSON.stringify(job(format)))
      await write(SHORT)
      expect(await runMaker<unknown>(folder, 'make')).toHaveProperty('ok')
      await write(say(2_500, 1))
      expect(await runMaker<unknown>(folder, 'make')).toEqual({ refused: 'not_one_page' })
    }
    // four programs, one after the other
  }), 30_000)
