/** The kinds of files that few people ask Google Docs for: OpenDocument, Rich Text and EPUB. Titles, words, their looks, lists and tables are in them. */
import { strToU8, zipSync } from 'fflate'
import { OBJECT, type Block } from './prose.ts'
import { htmlOf, styleOf, type Written } from './prose-files.ts'

type ParagraphBlock = Extract<Block, { kind: 'paragraph' }>
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n'
const escaped = (text: string) => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`)
const headingOf = (block: ParagraphBlock): number | null => { const name = styleOf(block.paragraph).namedStyleType ?? ''; return name === 'TITLE' ? 1 : /^HEADING_\d$/.test(name) ? Number(name.at(-1)) : null }
const runsOf = (block: ParagraphBlock) => block.runs.map(({ text, look }) => ({ text: text === OBJECT ? '' : text.replace(/\n$/, '').replaceAll('\u000C', ''), style: JSON.parse(look) as { bold?: boolean; italic?: boolean; link?: { url?: string } } })).filter(({ text }) => text !== '')
/** The first file of such a package says what it is, and is not packed. */
const packed = (type: string, files: Record<string, string>): Uint8Array => zipSync({ mimetype: [strToU8(type), { level: 0 }], ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])) })

export function openDocumentOf({ body, lists }: Written): Uint8Array {
  const spaces = (text: string) => escaped(text).replace(/ {2,}/g, all => ` <text:s text:c="${all.length - 1}"/>`).replaceAll('\t', '<text:tab/>').replaceAll('\u000B', '<text:line-break/>')
  const words = (block: ParagraphBlock) => runsOf(block).map(({ text, style }) => {
    const look = `${style.bold ? 'B' : ''}${style.italic ? 'I' : ''}`
    const span = look ? `<text:span text:style-name="${look}">${spaces(text)}</text:span>` : spaces(text)
    return style.link?.url ? `<text:a xlink:type="simple" xlink:href="${escaped(style.link.url)}">${span}</text:a>` : span
  }).join('')
  let tables = 0
  const every = (blocks: readonly Block[]): string => blocks.map(block => {
    if (block.kind === 'section') return ''
    if (block.kind === 'table') return `<table:table table:name="Table${++tables}"><table:table-column table:number-columns-repeated="${block.rows[0]!.cells.length}"/>${block.rows.map(row => `<table:table-row>${row.cells.map(cell => `<table:table-cell office:value-type="string">${every(cell.blocks)}</table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table>`
    const level = headingOf(block)
    if (level !== null) return `<text:h text:outline-level="${level}">${words(block)}</text:h>`
    const { bullet } = block.paragraph
    const deep = bullet ? bullet.level + 1 : 0
    const style = bullet && lists.get(bullet.list)?.ordered ? 'N' : 'D'
    return `${`<text:list text:style-name="${style}"><text:list-item>`.repeat(deep)}<text:p>${words(block)}</text:p>${'</text:list-item></text:list>'.repeat(deep)}`
  }).join('')
  const names = ['office', 'text', 'table', 'style', 'fo:xsl-fo-compatible'].map(name => { const [short, long = short] = name.split(':'); return `xmlns:${short}="urn:oasis:names:tc:opendocument:xmlns:${long}:1.0"` }).join(' ')
  const looks = [['B', 'fo:font-weight="bold"'], ['I', 'fo:font-style="italic"'], ['BI', 'fo:font-weight="bold" fo:font-style="italic"']].map(([name, how]) => `<style:style style:name="${name}" style:family="text"><style:text-properties ${how}/></style:style>`).join('')
  const levels = (kind: string, how: string) => Array.from({ length: 9 }, (_, i) => `<text:list-level-style-${kind} text:level="${i + 1}" ${how}/>`).join('')
  const kinds = `<text:list-style style:name="D">${levels('bullet', 'text:bullet-char="•"')}</text:list-style><text:list-style style:name="N">${levels('number', 'style:num-format="1" style:num-suffix="."')}</text:list-style>`
  const TYPE = 'application/vnd.oasis.opendocument.text'
  return packed(TYPE, {
    'META-INF/manifest.xml': `${XML}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="${TYPE}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
    'styles.xml': `${XML}<office:document-styles ${names} office:version="1.2"><office:styles/></office:document-styles>`,
    'content.xml': `${XML}<office:document-content ${names} xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.2"><office:automatic-styles>${looks}${kinds}</office:automatic-styles><office:body><office:text>${every(body.blocks())}</office:text></office:body></office:document-content>`,
  })
}

export function richTextOf({ body }: Written): Uint8Array {
  const signs = (text: string) => Array.from({ length: text.length }, (_, i) => {
    const code = text.charCodeAt(i)
    const sign = text[i]!
    return '\\{}'.includes(sign) ? `\\${sign}` : sign === '\t' ? '\\tab ' : sign === '\u000B' ? '\\line ' : code < 128 ? sign : `\\u${code > 32767 ? code - 65536 : code}?`
  }).join('')
  const words = (block: ParagraphBlock) => runsOf(block).map(({ text, style }) => `{${style.bold ? '\\b' : ''}${style.italic ? '\\i' : ''}${style.bold || style.italic ? ' ' : ''}${signs(text)}}`).join('')
  const every = (blocks: readonly Block[]): string => blocks.map(block => {
    if (block.kind === 'section') return ''
    if (block.kind === 'table') return block.rows.map(row => `\\trowd${row.cells.map((_, i) => `\\cellx${(i + 1) * Math.floor(9000 / row.cells.length)}`).join('')}\n${row.cells.map(cell => `\\intbl ${cell.blocks.flatMap(one => (one.kind === 'paragraph' ? [words(one)] : [])).join('\\par ')}\\cell`).join('\n')}\\row\n`).join('')
    const level = headingOf(block)
    const { bullet } = block.paragraph
    return `\\pard${level === null ? '' : `\\outlinelevel${level - 1}\\b\\fs${40 - level * 3}`}${bullet ? `\\li${360 * (bullet.level + 1)}` : ''} ${bullet ? '\\bullet  ' : ''}${words(block)}${level === null ? '' : '\\b0\\fs22'}\\par\n`
  }).join('')
  return strToU8(`{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Arial;}}\\fs22\n${every(body.blocks())}}`)
}

export function bookOf(written: Written, title: string): Uint8Array {
  const page = (inside: string, more = '') => `${XML}<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${escaped(title)}</title>${more}</head><body>${inside}</body></html>`
  const text = /<body[^>]*>(.*)<\/body>/s.exec(htmlOf(written, title))![1]!.replaceAll('<br>', '<br/>').replace(/<hr[^>]*>/g, '<hr/>')
  return packed('application/epub+zip', {
    'META-INF/container.xml': `${XML}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'book.opf': `${XML}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">made-up</dc:identifier><dc:title>${escaped(title)}</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2027-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="text" href="text.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="text"/></spine></package>`,
    'nav.xhtml': page(`<nav epub:type="toc"><ol><li><a href="text.xhtml">${escaped(title)}</a></li></ol></nav>`),
    'text.xhtml': page(text || '<p></p>'),
  })
}
