/**
 * The files that become documents of the made-up Google Workspace, and those that documents become (BAS-3, #1982): text, Markdown,
 * HTML and Word. Pictures, colours and columns are lost: it is for made-up files, never for a real one.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { EMPTY, lookOf, NORMAL, OBJECT, PLAIN, type Block, type Look, type Paragraph, type Part, type Prose } from './prose.ts'

export interface List { ordered: boolean; preset: string }
export const BULLETS = 'BULLET_DISC_CIRCLE_SQUARE'
export const NUMBERS = 'NUMBERED_DECIMAL_ALPHA_ROMAN'
/** What a file holds. */
export interface Sheaf { parts: Part[]; lists: Map<string, List>; pictures?: Map<string, Uint8Array>; header: Part[] | null; footer: Part[] | null }
export interface Written { body: Prose; lists: Map<string, List>; header: Prose | null; footer: Prose | null }
type ParagraphPart = Extract<Part, { kind: 'paragraph' }>
type ParagraphBlock = Extract<Block, { kind: 'paragraph' }>
type Style = { bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; link?: { url?: string }; weightedFontFamily?: { fontFamily?: string }; fontSize?: { magnitude?: number } }

const styled = (name: string): Paragraph => ({ style: lookOf({ namedStyleType: name }), bullet: null })
export const styleOf = (paragraph: Paragraph) => JSON.parse(paragraph.style) as { namedStyleType?: string; alignment?: string }
const lookIn = (look: Look) => JSON.parse(look) as Style
export const linked = (url: string) => ({ link: { url }, underline: true, foregroundColor: { color: { rgbColor: { red: 0.06666667, green: 0.33333334, blue: 0.8 } } } })
const MONO = { weightedFontFamily: { fontFamily: 'Roboto Mono', weight: 400 } }

// ── Text and Markdown that come in ────────────────────────────────────────────────────────────────

export const readPlain = (text: string): Sheaf => ({ parts: text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/).map(line => ({ ...(EMPTY as ParagraphPart), runs: line === '' ? [] : [[line, PLAIN] as const] })), lists: new Map(), header: null, footer: null })

const INLINE = /\\([\\`*_{}[\]()#+\-.!|~<>])|\*\*(.+?)\*\*|~~(.+?)~~|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)|`([^`]+)`|\[([^\]]*)\]\(([^)\s]+)\)|(?: {2,}|\\)\n/g
function inline(text: string, style: Record<string, unknown> = {}): [string, Look][] {
  const runs: [string, Look][] = []
  let at = 0
  const plain = (to: number) => {
    if (to > at) runs.push([text.slice(at, to).replaceAll('\n', ' '), lookOf(style)])
  }
  for (const found of text.matchAll(INLINE)) {
    plain(found.index)
    at = found.index + found[0].length
    const [, sign, bold, strike, star, line, code, name, url] = found
    if (sign !== undefined) runs.push([sign, lookOf(style)])
    else if (code !== undefined) runs.push([code, lookOf({ ...style, ...MONO })])
    else if (url !== undefined) runs.push(...inline(name!, { ...style, ...linked(url) }))
    else if (found[0].endsWith('\n')) runs.push(['\u000B', lookOf(style)])
    else runs.push(...inline((bold ?? strike ?? star ?? line)!, { ...style, ...(bold !== undefined ? { bold: true } : strike !== undefined ? { strikethrough: true } : { italic: true }) }))
  }
  plain(text.length)
  // `\*` alone is no run of its own
  return runs.reduce<[string, Look][]>((out, [piece, look]) => {
    const last = out.at(-1)
    if (last?.[1] === look) last[0] += piece
    else out.push([piece, look])
    return out
  }, [])
}
const cellsOf = (line: string) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim())
const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/
const RULE = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$/
export function readMarkdown(text: string, idOf: (n: number) => string): Sheaf {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const parts: Part[] = []
  const lists = new Map<string, List>()
  let list: { id: string; preset: string } | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    const item = ITEM.exec(line)
    if (line.trim() === '' || RULE.test(line)) {
      if (!ITEM.test(lines[i + 1] ?? '')) list = null
      continue
    }
    if (item && !heading) {
      const ordered = item[2] !== undefined
      const box = ordered ? null : /^\[[ xX]\]\s+/.exec(item[3]!)
      const preset = ordered ? NUMBERS : box ? 'BULLET_CHECKBOX' : BULLETS
      if (!list || (item[1] === '' && list.preset !== preset)) lists.set((list = { id: idOf(lists.size), preset }).id, { ordered, preset })
      parts.push({ kind: 'paragraph', runs: inline(item[3]!.slice(box?.[0].length ?? 0)), paragraph: { style: NORMAL.style, bullet: { list: list.id, level: Math.min(8, Math.floor(item[1]!.replaceAll('\t', '    ').length / 2)) } } })
      continue
    }
    list = null
    if (heading) parts.push({ kind: 'paragraph', runs: inline(heading[2]!), paragraph: styled(`HEADING_${heading[1]!.length}`) })
    else if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      const rows = [cellsOf(line)]
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(cellsOf(lines[i]!))
      i--
      parts.push({ kind: 'table', rows: rows.map(row => rows[0]!.map((_, c) => [{ kind: 'paragraph', runs: inline(row[c] ?? ''), paragraph: NORMAL }])) })
    } else {
      // Lines that follow each other are one paragraph
      let whole = line
      while (i + 1 < lines.length && lines[i + 1]!.trim() !== '' && !/^#{1,6}\s/.test(lines[i + 1]!) && !ITEM.test(lines[i + 1]!)) whole += `\n${lines[++i]!}`
      parts.push({ kind: 'paragraph', runs: inline(whole.trimEnd()), paragraph: NORMAL })
    }
  }
  return { parts, lists, header: null, footer: null }
}

// ── What goes out ────────────────────────────────────────────────────────────────────────

const lineOf = (block: ParagraphBlock) => block.runs.map(run => (run.text === OBJECT ? '' : run.text)).join('').replace(/\n$/, '')
/** The number of each entry of a numbered list, and the sign of the others. */
function marks(lists: Map<string, List>): (block: ParagraphBlock) => string | null {
  const counts = new Map<string, number[]>()
  return ({ paragraph: { bullet } }) => {
    if (!bullet) return null
    const count = counts.get(bullet.list) ?? []
    count.length = Math.max(count.length, bullet.level + 1)
    count[bullet.level] = (count[bullet.level] ?? 0) + 1
    count.length = bullet.level + 1
    counts.set(bullet.list, count)
    return lists.get(bullet.list)?.ordered ? `${count[bullet.level]}.` : '*'
  }
}
export function plainOf({ body, lists }: Written): string {
  const mark = marks(lists)
  const lines = (blocks: readonly Block[]): string[] => blocks.flatMap(block => {
    if (block.kind === 'section') return []
    if (block.kind === 'table') return block.rows.flatMap(row => row.cells.flatMap(cell => lines(cell.blocks)))
    const sign = mark(block)
    return [`${sign === null ? '' : `${'   '.repeat(block.paragraph.bullet!.level)}${sign} `}${lineOf(block).replaceAll('\u000B', '\r\n').replaceAll('\u000C', '')}`]
  })
  return lines(body.blocks()).join('\r\n')
}
export function markdownOf({ body, lists }: Written): string {
  const mark = marks(lists)
  const safe = (text: string) => text.replace(/[\\`*_[\]#|~<>]/g, '\\$&').replaceAll('\u000C', '')
  const words = (block: ParagraphBlock) => block.runs.map(run => {
    const text = run.text === OBJECT ? '' : run.text.replace(/\n$/, '')
    if (text.trim() === '') return text.replaceAll('\u000C', '')
    const style = lookIn(run.look)
    const [, before, inner, after] = /^(\s*)(.*?)(\s*)$/s.exec(safe(text))!
    const wrapped = [style.strikethrough ? '~~' : '', style.italic ? '*' : '', style.bold ? '**' : ''].reduceRight((all, sign) => `${sign}${all}${sign}`, inner!)
    return `${before}${style.link?.url ? `[${wrapped}](${style.link.url})` : wrapped}${after}`
  }).join('').replaceAll('\u000B', '  \n')
  const one = (block: Block): string | null => {
    if (block.kind === 'section') return null
    if (block.kind === 'table') {
      const rows = block.rows.map(row => `| ${row.cells.map(cell => cell.blocks.flatMap(inner => (inner.kind === 'paragraph' ? words(inner) : [])).join(' ').replace(/\s*\n/g, ' ')).join(' | ')} |`)
      return [rows[0], `| ${block.rows[0]!.cells.map(() => ':----').join(' | ')} |`, ...rows.slice(1)].join('\n')
    }
    const sign = mark(block)
    const level = /^HEADING_(\d)$/.exec(styleOf(block.paragraph).namedStyleType ?? '')?.[1] ?? (styleOf(block.paragraph).namedStyleType === 'TITLE' ? '1' : null)
    return `${sign === null ? '' : `${'  '.repeat(block.paragraph.bullet!.level)}${sign} `}${level ? `${'#'.repeat(Number(level))} ` : ''}${words(block)}`
  }
  const blocks = body.blocks().flatMap(block => {
    const text = one(block)
    return text === null || text === '' ? [] : [{ text, listed: block.kind === 'paragraph' && block.paragraph.bullet !== null }]
  })
  return `${blocks.map(({ text, listed }, i) => (i === 0 ? text : `${listed && blocks[i - 1]!.listed ? '\n' : '\n\n'}${text}`)).join('')}\n`
}
/** One page after the other, in one letter of the PDF itself: enough to see which text a document had. */
export function pdfOf(written: Written, title: string): Uint8Array {
  const letters = (text: string) => [...text].map(sign => (sign.charCodeAt(0) < 256 && sign.length === 1 ? sign : '?')).join('').replace(/[\\()]/g, '\\$&')
  const lines = plainOf(written).split('\r\n').flatMap(line => line.match(/.{1,90}/gu) ?? [''])
  const pages = Array.from({ length: Math.max(1, Math.ceil(lines.length / 50)) }, (_, n) => lines.slice(n * 50, n * 50 + 50))
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, n) => `${5 + 2 * n} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Title (${letters(title)}) /Producer (made-up Google Docs) >>`,
    ...pages.flatMap((page, n) => {
      const text = `BT /F1 11 Tf 14 TL 72 770 Td ${page.map(line => `(${letters(line)}) Tj T*`).join(' ')} ET`
      return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + 2 * n} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`]
    }),
  ]
  let file = '%PDF-1.4\n'
  const places = objects.map((object, n) => {
    const at = file.length
    file += `${n + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const table = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${table}\n%%EOF\n`
  return Buffer.from(file, 'latin1')
}
const escaped = (text: string) => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`)
export function htmlOf({ body, lists }: Written, title: string): string {
  const mark = marks(lists)
  const words = (block: ParagraphBlock) => block.runs.map(run => {
    const style = lookIn(run.look)
    const css = [style.bold && 'font-weight:700', style.italic && 'font-style:italic', (style.underline || style.strikethrough) && `text-decoration:${style.strikethrough ? 'line-through' : 'underline'}`].filter(Boolean).join(';')
    const span = `<span${css ? ` style="${css}"` : ''}>${escaped(run.text === OBJECT ? '' : run.text.replace(/\n$/, '')).replaceAll('\u000B', '<br>').replaceAll('\u000C', '<hr style="page-break-before:always;display:none;">')}</span>`
    return style.link?.url ? `<a href="${escaped(style.link.url)}">${span}</a>` : span
  }).join('')
  const every = (blocks: readonly Block[]): string => blocks.map((block, i) => {
    if (block.kind === 'section') return ''
    if (block.kind === 'table') return `<table>${block.rows.map(row => `<tr>${row.cells.map(cell => `<td>${every(cell.blocks)}</td>`).join('')}</tr>`).join('')}</table>`
    const sign = mark(block)
    if (sign !== null) {
      const { list, level } = block.paragraph.bullet!
      const same = (other: Block | undefined) => other?.kind === 'paragraph' && other.paragraph.bullet?.list === list && other.paragraph.bullet.level === level
      const tag = sign === '*' ? 'ul' : 'ol'
      return `${same(blocks[i - 1]) ? '' : `<${tag} class="lst-${list}-${level}"${tag === 'ol' && sign !== '1.' ? ` start="${parseInt(sign)}"` : ''}>`}<li>${words(block)}</li>${same(blocks[i + 1]) ? '' : `</${tag}>`}`
    }
    const name = styleOf(block.paragraph).namedStyleType ?? ''
    const tag = /^HEADING_\d$/.test(name) ? `h${name.at(-1)}` : 'p'
    return `<${tag}${name === 'TITLE' || name === 'SUBTITLE' ? ` class="${name.toLowerCase()}"` : ''}>${words(block)}</${tag}>`
  }).join('')
  return `<html><head><meta content="text/html; charset=UTF-8" http-equiv="content-type"><title>${escaped(title)}</title></head><body class="doc-content">${every(body.blocks())}</body></html>`
}

// ── Word ───────────────────────────────────────────────────────────────────────────────

const MAIN = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const NAMES: Record<string, string> = { TITLE: 'Title', SUBTITLE: 'Subtitle', ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`HEADING_${n}`, `Heading${n}`])) }
const ALIGNED: Record<string, string> = { CENTER: 'center', END: 'right', JUSTIFIED: 'both' }
export function wordOf({ body, lists, header, footer }: Written): Uint8Array {
  const ids = [...lists.keys()]
  const parts: Record<string, string> = {}
  const one = (blocks: readonly Block[], links: string[]): string => blocks.map((block, i) => {
    if (block.kind === 'section') return ''
    if (block.kind === 'table') {
      const width = Math.floor(9000 / block.rows[0]!.cells.length)
      const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('')
      // Word wants a paragraph between two tables and at the end of a cell
      const next = blocks[i + 1]?.kind
      return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${block.rows[0]!.cells.map(() => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${block.rows.map(row => `<w:tr>${row.cells.map(cell => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${one(cell.blocks, links)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>${next === 'paragraph' ? '' : '<w:p/>'}`
    }
    const { namedStyleType, alignment } = styleOf(block.paragraph)
    const { bullet } = block.paragraph
    const about = `${NAMES[namedStyleType ?? ''] ? `<w:pStyle w:val="${NAMES[namedStyleType!]}"/>` : ''}${bullet ? `<w:numPr><w:ilvl w:val="${bullet.level}"/><w:numId w:val="${ids.indexOf(bullet.list) + 1}"/></w:numPr>` : ''}${ALIGNED[alignment ?? ''] ? `<w:jc w:val="${ALIGNED[alignment!]}"/>` : ''}`
    return `<w:p>${about && `<w:pPr>${about}</w:pPr>`}${block.runs.map(run => {
      const style = lookIn(run.look)
      const font = style.weightedFontFamily?.fontFamily
      const how = `${font ? `<w:rFonts w:ascii="${escaped(font)}" w:hAnsi="${escaped(font)}"/>` : ''}${style.bold ? '<w:b/>' : ''}${style.italic ? '<w:i/>' : ''}${style.strikethrough ? '<w:strike/>' : ''}${style.link ? '<w:color w:val="1155CC"/>' : ''}${style.fontSize?.magnitude ? `<w:sz w:val="${Math.round(style.fontSize.magnitude * 2)}"/>` : ''}${style.underline ? '<w:u w:val="single"/>' : ''}`
      const inner = (run.text === OBJECT ? '' : run.text.replace(/\n$/, '')).split(/([\t\u000B\u000C])/).map(piece => (piece === '\t' ? '<w:tab/>' : piece === '\u000B' ? '<w:br/>' : piece === '\u000C' ? '<w:br w:type="page"/>' : piece && `<w:t xml:space="preserve">${escaped(piece)}</w:t>`)).join('')
      if (!inner) return ''
      const made = `<w:r>${how && `<w:rPr>${how}</w:rPr>`}${inner}</w:r>`
      if (!style.link?.url) return made
      links.push(style.link.url)
      return `<w:hyperlink r:id="link${links.length}">${made}</w:hyperlink>`
    }).join('')}</w:p>`
  }).join('')
  const kinds: [string, string][] = [['document', 'document.main'], ['styles', 'styles']]
  const targets: string[] = ['<Relationship Id="styles" Type="' + OFFICE + '/styles" Target="styles.xml"/>']
  const relate = (file: string, links: readonly string[], more: readonly string[] = []) => {
    const all = [...more, ...links.map((url, i) => `<Relationship Id="link${i + 1}" Type="${OFFICE}/hyperlink" Target="${escaped(url)}" TargetMode="External"/>`)]
    if (all.length > 0) parts[`word/_rels/${file}.xml.rels`] = `<Relationships xmlns="${PACKAGE}/relationships">${all.join('')}</Relationships>`
  }
  if (ids.length > 0) {
    kinds.push(['numbering', 'numbering'])
    targets.push(`<Relationship Id="numbering" Type="${OFFICE}/numbering" Target="numbering.xml"/>`)
    const level = (ordered: boolean, n: number) => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][n % 3] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${n + 1}.` : '●○■'[n % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (n + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
    parts['word/numbering.xml'] = `<w:numbering xmlns:w="${MAIN}">${ids.map((id, i) => `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="multilevel"/>${Array.from({ length: 9 }, (_, n) => level(lists.get(id)!.ordered, n)).join('')}</w:abstractNum>`).join('')}${ids.map((_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join('')}</w:numbering>`
  }
  const edges = ([['header', 'hdr', header], ['footer', 'ftr', footer]] as const).flatMap(([name, tag, prose]) => {
    if (!prose) return []
    const links: string[] = []
    parts[`word/${name}1.xml`] = `<w:${tag} xmlns:w="${MAIN}" xmlns:r="${OFFICE}">${one(prose.blocks(), links)}</w:${tag}>`
    relate(`${name}1`, links)
    kinds.push([`${name}1`, name])
    targets.push(`<Relationship Id="${name}" Type="${OFFICE}/${name}" Target="${name}1.xml"/>`)
    return [`<w:${name}Reference w:type="default" r:id="${name}"/>`]
  })
  const links: string[] = []
  parts['word/document.xml'] = `<w:document xmlns:w="${MAIN}" xmlns:r="${OFFICE}"><w:body>${one(body.blocks(), links)}<w:sectPr>${edges.join('')}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`
  relate('document', links, targets)
  const heading = (name: string, size: number, level: number | null) => `<w:style w:type="paragraph" w:styleId="${name}"><w:name w:val="${name.replace(/^H(\D+)(\d)$/, 'h$1 $2')}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/>${level === null ? '' : `<w:outlineLvl w:val="${level}"/>`}</w:pPr><w:rPr><w:sz w:val="${size}"/></w:rPr></w:style>`
  parts['word/styles.xml'] = `<w:styles xmlns:w="${MAIN}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading('Title', 52, null)}${heading('Subtitle', 30, null)}${[40, 32, 28, 24, 22, 22].map((size, i) => heading(`Heading${i + 1}`, size, i)).join('')}</w:styles>`
  parts['_rels/.rels'] = `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`
  parts['[Content_Types].xml'] = `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${kinds.map(([file, type]) => `<Override PartName="/word/${file}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`).join('')}</Types>`
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`)])))
}

interface Tag { name: string; attributes: Record<string, string>; inside: (Tag | string)[] }
const plainXml = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, ten?: string, hex?: string, name?: string) => (ten ? String.fromCodePoint(Number(ten)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }) as Record<string, string>)[name!] ?? all))
function treeOf(xml: string): Tag {
  const root: Tag = { name: '', attributes: {}, inside: [] }
  const open = [root]
  for (const [all, closes, name, rest] of xml.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?)>|<[?!][^>]*>|[^<]+/g)) {
    if (name === undefined) {
      if (!all.startsWith('<')) open.at(-1)!.inside.push(plainXml(all))
    } else if (closes) {
      if (open.length > 1) open.pop()
    } else {
      const tag: Tag = { name, attributes: Object.fromEntries([...rest!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, key, a, b]) => [key!, plainXml(a ?? b!)])), inside: [] }
      open.at(-1)!.inside.push(tag)
      if (!rest!.endsWith('/')) open.push(tag)
    }
  }
  return root
}
const tagsIn = (tag: Tag | undefined, name?: string): Tag[] => (tag?.inside ?? []).filter((one): one is Tag => typeof one !== 'string' && (name === undefined || one.name === name))
const down = (tag: Tag | undefined, ...names: string[]): Tag | undefined => names.reduce<Tag | undefined>((at, name) => tagsIn(at, name)[0], tag)
const deep = (tag: Tag, name: string): Tag[] => tagsIn(tag).flatMap(one => (one.name === name ? [one] : deep(one, name)))

/** Null when it is not a file of Word. */
export function readWord(bytes: Uint8Array, idOf: (n: number) => string): Sheaf | null {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    return null
  }
  const file = (name: string) => (files[name] ? treeOf(strFromU8(files[name]!)) : undefined)
  const body = down(file('word/document.xml'), 'w:document', 'w:body')
  if (!body) return null
  const relations = (of: string) => new Map(tagsIn(down(file(`word/_rels/${of}.rels`), 'Relationships')).map(({ attributes }) => [attributes.Id!, attributes.Target!]))
  const numbering = down(file('word/numbering.xml'), 'w:numbering')
  const numbered = (number: string, level: string): boolean => {
    const kind = down(tagsIn(numbering, 'w:num').find(one => one.attributes['w:numId'] === number), 'w:abstractNumId')?.attributes['w:val']
    const format = down(tagsIn(tagsIn(numbering, 'w:abstractNum').find(one => one.attributes['w:abstractNumId'] === kind), 'w:lvl').find(one => one.attributes['w:ilvl'] === level), 'w:numFmt')?.attributes['w:val']
    return format !== undefined && format !== 'bullet' && format !== 'none'
  }
  const called = new Map(tagsIn(down(file('word/styles.xml'), 'w:styles'), 'w:style').map(one => [one.attributes['w:styleId']!, down(one, 'w:name')?.attributes['w:val'] ?? '']))
  const lists = new Map<string, List>()
  const listOf = new Map<string, string>()
  const pictures = new Map<string, Uint8Array>()
  const read = (from: Tag, links: Map<string, string>): Part[] => tagsIn(from).flatMap((tag): Part[] => {
    if (tag.name === 'w:tbl') return [{ kind: 'table', rows: tagsIn(tag, 'w:tr').map(row => tagsIn(row, 'w:tc').map(cell => read(cell, links))) }]
    if (tag.name === 'w:sdt') return read(down(tag, 'w:sdtContent') ?? tag, links)
    if (tag.name !== 'w:p') return []
    const about = down(tag, 'w:pPr')
    const name = called.get(down(about, 'w:pStyle')?.attributes['w:val'] ?? '') ?? ''
    const level = /^heading (\d)$/i.exec(name)?.[1]
    const [number, depth] = [down(about, 'w:numPr', 'w:numId')?.attributes['w:val'], down(about, 'w:numPr', 'w:ilvl')?.attributes['w:val'] ?? '0']
    if (number && number !== '0' && !listOf.has(number)) {
      const ordered = numbered(number, '0')
      listOf.set(number, idOf(lists.size))
      lists.set(listOf.get(number)!, { ordered, preset: ordered ? NUMBERS : BULLETS })
    }
    const turned = Object.entries(ALIGNED).find(([, word]) => word === down(about, 'w:jc')?.attributes['w:val'])?.[0]
    const runs = (inside: Tag, link: string | null): [string, Look][] => tagsIn(inside).flatMap((one): [string, Look][] => {
      if (one.name === 'w:hyperlink') return runs(one, links.get(one.attributes['r:id'] ?? '') ?? null)
      if (one.name === 'w:ins' || one.name === 'w:smartTag' || one.name === 'w:sdt' || one.name === 'w:sdtContent') return runs(one, link)
      if (one.name !== 'w:r') return []
      const picture = deep(one, 'a:blip')[0]?.attributes['r:embed']
      const bytes = picture === undefined ? undefined : files[`word/${links.get(picture) ?? ''}`]
      if (bytes) {
        const id = idOf(1000 + pictures.size)
        pictures.set(id, bytes)
        return [[OBJECT, lookOf({ _image: id })]]
      }
      const on = (what: string) => down(one, 'w:rPr', what) !== undefined && !['0', 'false', 'none'].includes(down(one, 'w:rPr', what)!.attributes['w:val'] ?? '')
      const text = tagsIn(one).map(part => (part.name === 'w:t' ? part.inside.join('') : part.name === 'w:tab' ? '\t' : part.name === 'w:br' ? (part.attributes['w:type'] === 'page' ? '\u000C' : '\u000B') : '')).join('')
      return text === '' ? [] : [[text, lookOf({ ...(link ? linked(link) : {}), bold: on('w:b'), italic: on('w:i'), strikethrough: on('w:strike'), ...(on('w:u') ? { underline: true } : {}) })]]
    })
    return [{
      kind: 'paragraph', runs: runs(tag, null),
      paragraph: { style: lookOf({ namedStyleType: level ? `HEADING_${Math.min(6, Number(level))}` : /^(sub)?title$/i.test(name) ? name.toUpperCase() : 'NORMAL_TEXT', alignment: turned }), bullet: number && number !== '0' ? { list: listOf.get(number)!, level: Math.min(8, Number(depth)) } : null },
    }]
  })
  const links = relations('document.xml')
  const edge = (name: 'header' | 'footer', tag: string): Part[] | null => {
    const reference = deep(body, `w:${name}Reference`).find(one => (one.attributes['w:type'] ?? 'default') === 'default')
    const target = reference && links.get(reference.attributes['r:id'] ?? '')
    const inner = target ? down(file(`word/${target}`), tag) : undefined
    return inner ? read(inner, relations(target!)) : null
  }
  return { parts: read(body, links), lists, pictures, header: edge('header', 'w:hdr'), footer: edge('footer', 'w:ftr') }
}
