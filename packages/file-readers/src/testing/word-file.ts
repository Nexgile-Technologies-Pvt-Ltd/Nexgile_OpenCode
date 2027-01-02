/**
 * Made-up Word files for the converter's tests (DRD-2): `wordFile` packs the XML of a document as Word does, and the
 * small functions write its pieces. Run it to write the files of `fixtures/` again:
 * `bun packages/file-readers/src/testing/word-file.ts`.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const NAMESPACES = [
  `xmlns:w="${W}"`,
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"',
].join(' ')
const TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
/** A run; `properties` is the inside of its `w:rPr`. */
export const run = (text: string, properties = '') => `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}<w:t xml:space="preserve">${escaped(text)}</w:t></w:r>`
/** A paragraph of runs, or of plain text. */
export const p = (content: string, properties = '') => `<w:p>${properties && `<w:pPr>${properties}</w:pPr>`}${content.startsWith('<') ? content : run(content)}</w:p>`
export const heading = (text: string, level = 1) => p(text, `<w:pStyle w:val="Heading${level}"/>`)
/** A cell of paragraphs, or of plain text; `properties` is the inside of its `w:tcPr`. */
export const cell = (content: string, properties = '') => `<w:tc>${properties && `<w:tcPr>${properties}</w:tcPr>`}${content.startsWith('<') ? content : p(content)}</w:tc>`
export const row = (cells: string[], properties = '') => `<w:tr>${properties && `<w:trPr>${properties}</w:trPr>`}${cells.map((c) => (c.startsWith('<w:tc>') ? c : cell(c))).join('')}</w:tr>`
export const table = (rows: Array<string[] | string>) => `<w:tbl>${rows.map((r) => (typeof r === 'string' ? r : row(r))).join('')}</w:tbl>`

/** An open tracked change of `w:ins`, `w:del`, `w:moveFrom` or `w:moveTo` around text or runs. */
export const change = (kind: 'ins' | 'del' | 'moveFrom' | 'moveTo', content: string, author = 'Ada Example') => {
  const runs = content.startsWith('<') ? content : run(content)
  return `<w:${kind} w:id="${content.length}" w:author="${author}" w:date="2026-01-02T03:04:05Z">${kind === 'del' ? runs.replaceAll('<w:t ', '<w:delText ').replaceAll('</w:t>', '</w:delText>') : runs}</w:${kind}>`
}
/** The mark in the text that a comment belongs to. */
export const commentHere = (id: number) => `<w:r><w:commentReference w:id="${id}"/></w:r>`
/** One comment of `comments.xml`; its last paragraph has the id `P<id>`. */
export const comment = (id: number, text: string, author = 'Ada Example') =>
  `<w:comment w:id="${id}" w:author="${author}" w:initials="AE" w:date="2026-01-02T03:04:05Z">${text
    .split('\n')
    .map((line, i, all) => p(line).replace('<w:p>', `<w:p w14:paraId="${i === all.length - 1 ? 'P' : `X${i}_`}${id}">`))
    .join('')}</w:comment>`
/** What `commentsExtended.xml` says about a comment: what it answers, and whether it is resolved. */
export const commentState = (id: number, state: { answers?: number; resolved?: boolean }) => `<w15:commentEx w15:paraId="P${id}"${state.answers === undefined ? '' : ` w15:paraIdParent="P${state.answers}"`} w15:done="${state.resolved ? 1 : 0}"/>`
/** A field that Word works out, such as the page number, with the result it had. */
export const field = (code: string, result: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(result)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
export const section = (content: string) => `<w:sectPr>${content}</w:sectPr>`

const STYLES = `${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/></w:style>`).join('')}
  <w:style w:type="paragraph" w:styleId="Withdrawn"><w:name w:val="Withdrawn"/><w:rPr><w:strike/></w:rPr></w:style>
  <w:style w:type="character" w:styleId="Gone"><w:name w:val="Gone"/><w:rPr><w:dstrike/></w:rPr></w:style>
  <w:style w:type="character" w:styleId="GoneToo"><w:name w:val="Gone too"/><w:basedOn w:val="Gone"/></w:style>`

export interface WordParts {
  body: string
  /** More parts of `word/`, by their name without `.xml` (`footnotes`, `header1`), each the inside of its root element. */
  parts?: Record<string, string>
  /** Files to add as they are, by path. */
  files?: Record<string, string | Uint8Array>
  /** Files that the document leads to: their path in `word/`, by the id and the kind of the relationship (`chunk aFChunk`). */
  leadsTo?: Record<string, string>
}

/** What each part's root element is called, and the kind of its relationship. */
const partKind = (name: string) => {
  const kind = name.replace(/\d+$/, '')
  const root = { styles: 'w:styles', footnotes: 'w:footnotes', endnotes: 'w:endnotes', comments: 'w:comments', commentsExtended: 'w15:commentsEx', header: 'w:hdr', footer: 'w:ftr', settings: 'w:settings', numbering: 'w:numbering' }[kind]!
  return { kind, root }
}

export function wordFile({ body, parts = {}, files = {}, leadsTo = {} }: WordParts): Uint8Array {
  const xml = (root: string, inside: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${root} ${NAMESPACES}>${inside}</${root}>`)
  const all: Record<string, string> = { styles: STYLES, ...parts }
  const packed: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${TYPE}.document.main+xml"/>${Object.keys(all)
        .map((name) => `<Override PartName="/word/${name}.xml" ContentType="${TYPE}.${partKind(name).kind}+xml"/>`)
        .join('')}</Types>`,
    ),
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml': xml('w:document', `<w:body>${body}</w:body>`),
    'word/_rels/document.xml.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Object.keys(all)
        .map((name) => `<Relationship Id="${name}" Type="${REL}/${partKind(name).kind}" Target="${name}.xml"/>`)
        .join('')}${Object.entries(leadsTo).map(([of, path]) => `<Relationship Id="${of.split(' ')[0]}" Type="${REL}/${of.split(' ')[1]}" Target="${path}"/>`).join('')}</Relationships>`,
    ),
  }
  for (const [name, inside] of Object.entries(all)) packed[`word/${name}.xml`] = xml(partKind(name).root, inside)
  for (const [path, content] of Object.entries(files)) packed[path] = typeof content === 'string' ? strToU8(content) : content
  // a fixed time, so that the same document gives the same bytes; without a zone, because a zip holds the time of the machine
  return zipSync(packed, { mtime: '2026-01-01T00:00:00' })
}

/** One level of a list in `numbering.xml`: its format, and the text around its counts (`%1.%2`). */
export const listLevel = (level: number, format: string, text: string, more = '') => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`
/** A list with the id `id`; `overrides` is the inside of its `w:num` after the list it is of. */
export const listOf = (id: number, levels: string[]) => `<w:abstractNum w:abstractNumId="${id}">${levels.join('')}</w:abstractNum>`
export const listNamed = (id: number, kind = id, overrides = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${kind}"/>${overrides}</w:num>`
/** What puts a paragraph into a list. */
export const inList = (id: number, level = 0) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`

/** The files of `fixtures/` this module writes. */
export const WORD_FIXTURES: Record<string, () => Uint8Array> = {
  'word-table.docx': () =>
    wordFile({
      body: [
        heading('Service levels'),
        p('The answer times of each plan:'),
        table([
          ['Plan', 'First answer', 'Hours', 'Notes'],
          ['Team', '2 days', '', cell(p('Weekdays only.') + p('Not on public holidays.'))],
          ['Enterprise', '4 hours', 'All day', 'By phone | email'],
        ]),
        p('Merged and nested:'),
        table([
          [cell('Region', '<w:vMerge w:val="restart"/>'), cell('Both columns', '<w:gridSpan w:val="2"/>')],
          [cell('', '<w:vMerge/>'), 'North', cell(p('South') + table([['Port', 'Fee'], ['Lisbon', '4711']]) + p(''))],
        ]),
      ].join(''),
    }),
  'word-struck.docx': () =>
    wordFile({
      body: [
        heading('Refunds'),
        p(run('Refunds within 14 days', '<w:strike/>') + run(' Refunds within 30 days of the purchase.')),
        p(run('Underlined words', '<w:u w:val="single"/>') + run(' and ') + run('words struck no more', '<w:strike w:val="0"/>') + run(' still hold.')),
        p('Vouchers are valid for one year.', '<w:pStyle w:val="Withdrawn"/>'),
      ].join(''),
    }),
  'word-changes.docx': () =>
    wordFile({
      body: [heading('Answer times'), p(run('We answer within ') + change('del', '2 days') + change('ins', '5 days') + run('.')), p('Everything else stays.')].join(''),
    }),
  'word-comments.docx': () =>
    wordFile({
      body: [heading('Answer times'), p(run('We answer within 2 days.') + commentHere(0) + commentHere(1)), p(run('By email only.') + commentHere(2)), p('Everything else stays.')].join(''),
      parts: {
        comments: comment(0, 'Operations says 5 days, not 2', 'Ada Example') + comment(1, 'Agreed, change it', 'Ben Sample') + comment(2, 'And by phone?', 'Ben Sample'),
        commentsExtended: commentState(0, {}) + commentState(1, { answers: 0 }) + commentState(2, { resolved: true }),
      },
    }),
  'word-header.docx': () =>
    wordFile({
      body: [heading('Refund policy'), p('Refunds within 14 days.'), section('<w:headerReference w:type="default" r:id="header1"/><w:footerReference w:type="default" r:id="footer1"/>')].join(''),
      parts: { header1: p('DRAFT, superseded by policy 12'), footer1: p(run('Internal | Page ') + field('PAGE', '1') + run(' of ') + field('NUMPAGES', '1')) },
    }),
  // REG-3: its page header says what it is, its text does not
  'word-draft.docx': () =>
    wordFile({
      body: [heading('Price list'), p('A licence costs 40 euros for each person and year. This price list is not a draft agreement.'), section('<w:headerReference w:type="default" r:id="header1"/>')].join(''),
      parts: { header1: p('DRAFT') },
    }),
  // JSY-5: three signatures, with a line nobody filled in between them, and a day that can be read in two ways
  'signatures.docx': () =>
    wordFile({
      body: [
        heading('Refund rules'),
        p('Version 2.0, valid from 1 April 2023.'),
        table([
          ['Role', 'Name', 'Date', 'Signature'],
          ['Released for production', 'K. Weber', '12 March 2023', 'signed'],
          ['Product owner', 'Amélie O’Brien-Şahin', '14.03.2023', 'signed'],
          ['', '', '', ''],
          ['Works council', 'J. Moreau', '03/04/2023', 'signed'],
        ]),
      ].join(''),
    }),
}

if (import.meta.main) for (const [name, make] of Object.entries(WORD_FIXTURES)) writeFileSync(join(import.meta.dir, '../__tests__/fixtures', name), make())
