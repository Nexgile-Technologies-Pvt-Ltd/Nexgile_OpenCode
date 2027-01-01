/**
 * An organisation's Word template (SGN-3): what is taken over from an uploaded file, what never is (its text, macros,
 * outside pictures and fields that read something), what is refused, and that a template without some styles works.
 */
import { describe, expect, test } from 'bun:test'
import { documentTree, parseSpecMarkdown } from '@nexgile/spec-editor'
import { strFromU8, unzipSync, zipSync } from 'fflate'
import type { DocFileHead } from '../content.ts'
import { makeWord } from '../word.ts'
import { WORD_PACKAGE_LIMITS, WordRefused } from '../word-package.ts'
import { cleanTemplate, readTemplate, TEMPLATE_LIMITS } from '../word-template.ts'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import { GERMAN_STYLES, line, picture, PIXEL, templateFile, type TemplateParts } from './template-fixtures.ts'
import { wordFile } from './word-files.ts'

const HEAD: DocFileHead = { title: 'Checkout: Design', subtitles: ['Shop'], version: 'Version 7', state: 'Approved', project: 'Shop & Co', date: '22 December 2026', label: null, language: 'en-US', words: fileWords(translator()), appendices: [] }

const MARKDOWN = '# Design\n\n## Limits\n\n1. one\n2. two\n\n> said\n\n```ts\nx\n```\n\n| a |\n| --- |\n| 1 |\n'

/** A file made with the template as it is stored. */
async function made(template: Uint8Array, markdown = MARKDOWN) {
  const { file, found } = cleanTemplate(template)
  const blocks = documentTree(parseSpecMarkdown(markdown, 'design').doc)
  const { bytes } = await makeWord(HEAD, [{ id: 'd0', group: null, title: 'Design', revision: 7, line: null, blocks: async () => blocks, parts: async () => ({ comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set<string>() }) }], file)
  return { found, stored: unzipSync(file), word: wordFile(bytes) }
}

const refusal = (bytes: Uint8Array): string => {
  try {
    cleanTemplate(bytes)
  } catch (err) {
    if (err instanceof WordRefused) return err.reason
    throw err
  }
  return 'accepted'
}

const edge = (word: ReturnType<typeof wordFile>, kind: 'header' | 'footer') => word.xml(word.names.find((name) => name.startsWith(`word/nexgile-${kind}-`))!)

describe('styles', () => {
  test("found by Word's name whatever their ids are called, and used as they are", async () => {
    const { found, word } = await made(templateFile())
    expect(found.styles).toBe(GERMAN_STYLES.length)
    expect(found.missingStyles).toContain('Quote')
    expect(found.missingStyles).not.toContain('heading 1')
    const xml = word.xml('word/document.xml')
    expect(xml).toMatch(/<w:pStyle w:val="berschrift1"\/>(?:(?!<\/w:p>).)*Design/)
    expect(xml).toMatch(/<w:pStyle w:val="berschrift2"\/>(?:(?!<\/w:p>).)*Limits/)
    const styles = word.xml('word/styles.xml')
    expect(styles).toContain('w:val="AA0000"')
    // the ones it lacks are added, and are based on its own
    expect(styles).toMatch(/<w:style [^>]*w:styleId="Quote"><w:name w:val="Quote"\/><w:basedOn w:val="Standard"\/>/)
    expect(styles.match(/<w:name w:val="heading 1"\/>/g)).toHaveLength(1)
  })

  test('every style the text uses is there: with a few, with none, without the part, and where an id is taken by another style', async () => {
    for (const template of [{ styles: GERMAN_STYLES.slice(0, 1) }, { styles: [] }, { styles: null }, { styles: [...GERMAN_STYLES, ['Quote', 'Zitat des Hauses'], ['NexgileCode', 'Something else']] }] as TemplateParts[]) {
      const { word } = await made(templateFile(template))
      const ids = new Set([...word.xml('word/styles.xml').matchAll(/w:styleId="([^"]+)"/g)].map((m) => m[1]!))
      const all = [...word.xml('word/styles.xml').matchAll(/w:styleId="([^"]+)"/g)].map((m) => m[1]!)
      expect(all).toHaveLength(ids.size)
      for (const [, id] of word.xml('word/document.xml').matchAll(/<w:(?:pStyle|rStyle|tblStyle) w:val="([^"]+)"/g)) expect([id, ids.has(id!)]).toEqual([id, true])
      expect(word.text).toContain('Limits')
    }
  })

  test("a style of our own names decides how its part looks, and the template's lists keep their numbers", async () => {
    const { word } = await made(
      templateFile({
        styles: [...GERMAN_STYLES, ['HausCode', 'Nexgile Code', '<w:rPr><w:color w:val="00BB00"/></w:rPr>']],
        numbering: '<w:abstractNum w:abstractNumId="4"><w:lvl w:ilvl="0"><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1"/></w:lvl></w:abstractNum><w:num w:numId="9"><w:abstractNumId w:val="4"/></w:num>',
      }),
    )
    expect(word.xml('word/document.xml')).toContain('<w:pStyle w:val="HausCode"/>')
    const numbering = word.xml('word/numbering.xml')
    expect(numbering).toContain('upperRoman')
    const ids = [...numbering.matchAll(/<w:num w:numId="(\d+)"/g)].map((m) => Number(m[1]))
    expect(new Set(ids).size).toBe(ids.length)
    expect(Math.max(...ids)).toBeGreaterThan(9)
  })
})

describe('the header, the footer and the page', () => {
  test('are taken over, with the words of the file in them', async () => {
    const { found, word } = await made(
      templateFile({
        header: `${picture('rId1')}${line('{{title}} — {{version}} — {{state}}')}`,
        footer: line('{{project}}, {{date}}{{label}}', 'Fuzeile'),
        relationships: [['rId1', 'image', 'media/logo.png']],
        parts: { 'word/media/logo.png': PIXEL, 'word/media/photo.png': PIXEL },
        section: '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="2000" w:right="1000" w:bottom="1000" w:left="1100" w:header="500" w:footer="400" w:gutter="0"/>',
      }),
    )
    expect(found).toMatchObject({ header: true, footer: true, pictures: 1 })
    expect(edge(word, 'header').replace(/<[^>]+>/g, '')).toContain('Checkout: Design — Version 7 — Approved')
    expect(edge(word, 'footer').replace(/<[^>]+>/g, '')).toContain('Shop &amp; Co, 22 December 2026')
    expect(edge(word, 'footer')).not.toContain('{{')
    // the logo comes along, a picture of the template's own text does not
    expect(word.names.filter((name) => name.startsWith('word/media/'))).toEqual(['word/media/template1.png'])
    expect(word.xml('word/document.xml')).toMatch(/<w:pgSz w:w="12240" w:h="15840"\/><w:pgMar w:top="2000" w:right="1000" w:bottom="1000" w:left="1100"/)
  })

  test('a header alone gets our footer with the page numbers; a page without room for text is not used', async () => {
    const { word } = await made(templateFile({ header: line('House'), section: '<w:pgSz w:w="3000" w:h="2000"/><w:pgMar w:top="900" w:right="900" w:bottom="900" w:left="900" w:header="1" w:footer="1" w:gutter="0"/>' }))
    expect(edge(word, 'header')).toContain('House')
    expect(edge(word, 'footer')).toContain('NUMPAGES')
    expect(word.xml('word/document.xml')).toContain('<w:pgSz w:w="11906" w:h="16838"/>')
  })
})

describe('the page numbers of the contents', () => {
  /** Styles with a font for the text and one for the headings, which have theirs from a style that they are based on. */
  const styles = (text: string, headings: string, more = ''): TemplateParts['styles'] => [
    ['Normal', 'Normal', `<w:rPr><w:rFonts w:ascii="${text}" w:hAnsi="${text}"/>${more}<w:sz w:val="22"/></w:rPr>`],
    ['Heading', 'Heading', `<w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:ascii="${headings}" w:hAnsi="${headings}"/></w:rPr>`],
    ['Heading1', 'heading 1', '<w:basedOn w:val="Heading"/>'],
    ['Heading2', 'heading 2', '<w:basedOn w:val="Heading"/>'],
  ]
  /** As the template of a current Word has it. */
  const KERNED = '<w:kern w:val="2"/><w14:ligatures xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" w14:val="standardContextual"/>'
  /** Parts of about half a page each. The contents have a line for the document too. */
  const parts = (count: number) => Array.from({ length: count }, (_, i) => `## Part ${i + 1}\n\n${'The customer chooses how to pay, and we accept cards and an invoice.\n\n'.repeat(24)}`).join('')
  const numbers = (word: ReturnType<typeof wordFile>) => [...word.xml('word/document.xml').matchAll(/PAGEREF _Toc[^<]*<\/w:instrText>.*?<\/w:p>/g)].map((m) => /<w:t\b[^>]*>(\d*)<\/w:t>/.exec(m[0])?.[1] ?? '')

  test('are there with the template of a current Word, whose text is kerned and whose headings have a font without known widths', async () => {
    const exact = numbers((await made(templateFile({ styles: styles('Aptos', 'Aptos') }), parts(16))).word)
    expect(exact).toHaveLength(17)
    expect(exact[0]).toBe('2')
    expect(Number(exact[16])).toBeGreaterThan(8)
    for (const template of [styles('Aptos', 'Aptos Display', KERNED), styles('Aptos', 'Aptos', KERNED), styles('Aptos', 'Aptos Display')]) {
      const { word } = await made(templateFile({ styles: template }), parts(16))
      expect(numbers(word)).toEqual(exact)
      // only the copy that is measured is set plainly
      if (template![0]![2]!.includes('kern')) expect(word.xml('word/styles.xml')).toContain('<w:kern w:val="2"/>')
    }
  }, 60_000)

  test('of a text in a font without known widths are there in a short file, and left for Word in a long one', async () => {
    const template = templateFile({ styles: styles('House Sans', 'House Sans') })
    expect(numbers((await made(template, parts(2))).word)).toEqual(['2', '2', expect.stringMatching(/^[23]$/)])
    expect(numbers((await made(template, parts(16))).word)).toEqual(Array.from({ length: 17 }, () => ''))
  }, 60_000)
})

describe('what never comes along', () => {
  test("the template's own text and properties", async () => {
    const { stored, word } = await made(templateFile({ body: line('Secret plan of the last project'), parts: { 'docProps/core.xml': new TextEncoder().encode('<x>Ada Author</x>'), 'customXml/item1.xml': new TextEncoder().encode('<x>secret data</x>') } }))
    const kept = Object.entries(stored).map(([name, bytes]) => name + strFromU8(bytes)).join('')
    expect(kept).not.toMatch(/Secret plan|Ada Author|secret data/)
    expect(word.text).not.toContain('Secret plan')
  })

  test('a picture, an object or a field that reads from somewhere else; what a field showed stays', async () => {
    const field = (instruction: string, shown: string) =>
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${shown}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`
    const { word } = await made(
      templateFile({
        header:
          picture('rId1', 'r:link') + picture('rId2') + picture('rId9') + field('INCLUDEPICTURE "https://spy.example/a.png" \\d', 'a') + field('INCLUDETEXT "C:\\\\secret.docx"', 'b') + field('DDEAUTO cmd "/c calc"', 'c') + field('PAGE', '1') +
          '<w:p><w:fldSimple w:instr=" DATABASE \\d x "><w:r><w:t>d</w:t></w:r></w:fldSimple></w:p>' +
          '<w:p><w:hyperlink r:id="rId3"><w:r><w:t>our site</w:t></w:r></w:hyperlink><w:hyperlink r:id="rId4"><w:r><w:t>a file</w:t></w:r></w:hyperlink></w:p>' +
          '<w:p><w:r><w:object><o:OLEObject xmlns:o="urn:schemas-microsoft-com:office:office" r:id="rId5"/></w:object></w:r></w:p>',
        relationships: [
          ['rId1', 'image', 'https://spy.example/b.png', true],
          ['rId2', 'image', 'https://spy.example/c.png', true],
          ['rId3', 'hyperlink', 'https://house.example/', true],
          ['rId4', 'hyperlink', 'file:///c:/x.docx', true],
          ['rId5', 'oleObject', 'embeddings/a.bin'],
        ],
        parts: { 'word/embeddings/a.bin': PIXEL },
      }),
    )
    const header = edge(word, 'header')
    const whole = word.names.map((name) => name + (/\.(?:xml|rels)$/.test(name) ? word.xml(name) : '')).join('')
    expect(whole).not.toMatch(/spy\.example|INCLUDE|DDEAUTO|DATABASE|secret\.docx|file:\/\/|embeddings|OLEObject/)
    expect(header).toContain('PAGE')
    expect(header).toContain('our site')
    expect(header).toContain('a file')
    expect(whole).toContain('https://house.example/')
  })
})

describe('what is refused', () => {
  test('no Word file, macros, a damaged one, and one that is too large', () => {
    expect(refusal(new TextEncoder().encode('%PDF-1.7'))).toBe('not_word')
    expect(refusal(new Uint8Array(0))).toBe('not_word')
    expect(refusal(zipSync({ 'a.txt': new Uint8Array(3) }))).toBe('not_word')
    expect(refusal(templateFile({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml' }))).toBe('not_word')
    expect(refusal(templateFile({ type: 'application/vnd.ms-word.template.macroEnabledTemplate.main+xml' }))).toBe('macros')
    expect(refusal(templateFile({ parts: { 'word/vbaProject.bin': PIXEL } }))).toBe('macros')
    expect(refusal(templateFile({ parts: { 'word/document.xml': new TextEncoder().encode('no XML') } }))).toBe('unreadable')
    expect(refusal(templateFile({ parts: { 'word/styles.xml': new Uint8Array(WORD_PACKAGE_LIMITS.partBytes + 1).fill(32) } }))).toBe('too_large')
    expect(refusal(templateFile({ parts: Object.fromEntries(Array.from({ length: WORD_PACKAGE_LIMITS.parts }, (_, i) => [`x/${i}`, new Uint8Array(0)])) }))).toBe('too_large')
    const large = new Uint8Array(TEMPLATE_LIMITS.pictureBytes - 10)
    const two = { header: picture('rId1') + picture('rId2'), relationships: [['rId1', 'image', 'media/a.png'], ['rId2', 'image', 'media/b.png']] as const, parts: { 'word/media/a.png': large, 'word/media/b.png': large } }
    expect(refusal(templateFile(two))).toBe('too_large')
  })

  test('the clean copy is a Word file that can be cleaned again to the same', () => {
    const { file, found } = cleanTemplate(templateFile({ header: line('{{title}}'), footer: line('x', 'Fuzeile') }))
    const again = cleanTemplate(file)
    expect(again.found).toEqual(found)
    expect(readTemplate(again.file)).toEqual(readTemplate(file))
  })
})
