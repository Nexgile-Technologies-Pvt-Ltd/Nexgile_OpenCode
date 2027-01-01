/**
 * Word and PowerPoint files as artifact content (ART-44, #277: Save as artifact on an Office
 * file). Best effort, and `dropped` names what did not come across so the person is told:
 *
 * - `.docx` → a doc artifact's Markdown: headings (Title and Heading 1–6), paragraphs with bold,
 *   italic, code and links, blocks of code (in a font for it), quotes, page breaks, bulleted and
 *   numbered lists with their levels, and tables (the first row as the header). Images, comments, footnotes, tracked changes and text boxes are dropped.
 * - `.pptx` → a slides artifact's spec (`{ title, slides: [{ title, bullets, notes }] }`, the
 *   canvas engine's form): each slide's title, its body text as bullets with their levels, and
 *   its speaker notes. Images, charts, tables, shapes and the theme are dropped.
 *
 * Reads the packages' XML directly, so it runs in the app and on the server. Pure.
 */

import { strFromU8, unzipSync } from 'fflate'

export interface OfficeImport<T> {
  content: T
  /** What the file had that the artifact does not keep, in plain words */
  dropped: string[]
}

export class OfficeImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OfficeImportError'
  }
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return m ? unescapeXml(m[1]!) : undefined
}

function unzip(bytes: Uint8Array, kind: string, part: string): Record<string, Uint8Array> {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new OfficeImportError(`The file is not a ${kind} file (it is not a zip package).`)
  }
  if (!files[part]) throw new OfficeImportError(`The file is not a ${kind} file (no ${part}).`)
  return files
}

function relationships(files: Record<string, Uint8Array>, path: string): Map<string, string> {
  const rels = new Map<string, string>()
  const xml = files[path] ? strFromU8(files[path]) : ''
  for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id')
    const target = attr(m[0], 'Target')
    if (id && target) rels.set(id, target)
  }
  return rels
}

// ── Word ─────────────────────────────────────────────────────────────────────

/** A formula as a doc writes it, `$x_1$` or `$$\\int x$$`. Without a sign of one it is money: `$5 and $6`. */
const FORMULA = /(\$\$[^$]*[\\^_{][^$]*\$\$|\$(?=\S)[^$\n]*[\\^_{][^$\n]*(?<=\S)\$(?!\d))/

/** Markdown-escapes text that would otherwise read as syntax inline: `List<String>` is not a tag, a written `&lt;` stays one. */
function escapeMarkdown(text: string): string {
  return text
    .split(FORMULA)
    .map((part, at) => (at % 2 ? part : part.replace(/([\\`*_[\]])/g, '\\$1').replace(/&(?=#?\w+;)/g, '&amp;').replace(/</g, '&lt;')))
    .join('')
}

/** The fonts in which people write code. */
const CODE_FONT = /<w:rFonts\b[^>]*\sw:ascii="(?:Consolas|Courier(?: New)?|Cascadia (?:Code|Mono)|Menlo|Monaco|Lucida Console|SF Mono|Source Code Pro|JetBrains Mono|Fira (?:Code|Mono)|DejaVu Sans Mono|Liberation Mono|Roboto Mono|Ubuntu Mono)"/

function codeBlock(text: string): string {
  const fence = '`'.repeat(Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length)) + 1)
  return `${fence}\n${text}\n${fence}`
}

/** Around a code with as many signs as it needs: one that holds ` gets two. */
function codeMarkdown(text: string): string {
  const fence = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length)) + 1)
  return fence.length > 1 ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

/** The lines of a paragraph that is only code. Null: it has other text too, or nothing. */
function codeLines(p: string): string | null {
  const runs = [...p.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)].map(([, run]) => run!).filter((run) => runText(run) !== '')
  if (runs.length === 0 || !runs.every((run) => CODE_FONT.test(run))) return null
  return runs.map((run) => runText(run).replaceAll('  \n', '\n')).join('')
}

function runText(run: string): string {
  let text = ''
  for (const m of run.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:noBreakHyphen\/>/g)) {
    if (m[0] === '<w:tab/>') text += '\t'
    else if (m[0] === '<w:br/>') text += '  \n'
    else if (m[0] === '<w:noBreakHyphen/>') text += '-'
    else text += unescapeXml(m[1] ?? '')
  }
  return text
}

/** A paragraph's inline Markdown: runs with bold, italic and code, hyperlinks as links. */
function paragraphInline(p: string, links: Map<string, string>): string {
  let out = ''
  /** Word cuts a code into runs as it likes, and they are one code. */
  let code = { mark: '', text: '' }
  const write = (mark: string, text: string, inner: (core: string) => string) => {
    const core = text.trim()
    const begins = text.length - text.trimStart().length
    out += core === '' ? text : `${text.slice(0, begins)}${mark}${inner(core)}${mark}${text.slice(begins + core.length)}`
  }
  const endCode = () => {
    write(code.mark, code.text, codeMarkdown)
    code = { mark: '', text: '' }
  }
  const parts = p.matchAll(/<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)
  for (const m of parts) {
    if (m[1] !== undefined) {
      endCode()
      const rid = attr(`<x${m[1]}>`, 'r:id')
      const label = [...m[2]!.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)].map((r) => escapeMarkdown(runText(r[1]!))).join('')
      const href = rid ? links.get(rid) : undefined
      out += href && /^(https?:|mailto:)/i.test(href) ? `[${label}](${href.replace(/\)/g, '%29')})` : label
      continue
    }
    const run = m[3]!
    const text = runText(run)
    if (!text) continue
    const props = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run)?.[1] ?? ''
    const on = (tag: string) => new RegExp(`<w:${tag}(?:\\s+w:val="(?:1|true|on)")?\\s*/>`).test(props)
    const bold = on('b')
    const italic = on('i')
    const mark = bold && italic ? '***' : bold ? '**' : italic ? '*' : ''
    if (CODE_FONT.test(props) && !text.includes('\n')) {
      if (mark !== code.mark) endCode()
      code = { mark, text: code.text + text }
      continue
    }
    endCode()
    write(mark, text, escapeMarkdown)
  }
  endCode()
  // Neighbouring runs of one style read as one: **a****b** is **ab**.
  return out.replace(/\*\*\*\*/g, '')
}

function paragraphStyle(p: string): string {
  return /<w:pStyle\s+w:val="([^"]*)"/.exec(p)?.[1] ?? ''
}

function headingLevel(style: string, styleNames: Map<string, string>): number {
  const name = (styleNames.get(style) ?? style).toLowerCase().replace(/\s+/g, '')
  if (name === 'title') return 1
  const m = /^heading([1-6])$/.exec(name)
  return m ? Number(m[1]) : 0
}

/** Numbering ids whose level 0 is a bullet; the rest are numbered. */
function bulletNumberings(files: Record<string, Uint8Array>): Set<string> {
  const xml = files['word/numbering.xml'] ? strFromU8(files['word/numbering.xml']) : ''
  const bulletAbstract = new Set<string>()
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const first = /<w:lvl\b[^>]*w:ilvl="0"[^>]*>([\s\S]*?)<\/w:lvl>/.exec(m[2]!)?.[1] ?? ''
    if (/<w:numFmt\s+w:val="bullet"/.test(first)) bulletAbstract.add(m[1]!)
  }
  const bullets = new Set<string>()
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const abstract = /<w:abstractNumId\s+w:val="(\d+)"/.exec(m[2]!)?.[1]
    if (abstract && bulletAbstract.has(abstract)) bullets.add(m[1]!)
  }
  return bullets
}

/** The number with which a list of its own begins, by its numbering. */
function firstNumbers(files: Record<string, Uint8Array>): Map<string, number> {
  const xml = files['word/numbering.xml'] ? strFromU8(files['word/numbering.xml']) : ''
  return new Map([...xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)].flatMap(([, id, num]): Array<[string, number]> => {
    const first = /<w:lvlOverride\b[^>]*w:ilvl="0"[^>]*>\s*<w:startOverride\s+w:val="(\d+)"/.exec(num!)?.[1]
    return first === undefined ? [] : [[id!, Number(first)]]
  }))
}

function tableMarkdown(tbl: string, links: Map<string, string>): string {
  /** Where the cells of each column stand, by the rows below the first one. */
  const sides: Array<Set<string> | undefined> = []
  const rows = [...tbl.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map((r, row) =>
    [...r[1]!.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(([, cell], column) => {
      if (row > 0 && /<w:t[ >]/.test(cell!)) (sides[column] ??= new Set()).add(/<w:jc\s+w:val="(center|right|end)"/.exec(cell!)?.[1] ?? 'left')
      return [...cell!.matchAll(/<w:p(?:\s[^>]*[^/>])?>([\s\S]*?)<\/w:p>|<w:p\b[^>]*\/>/g)]
        .map((p) => paragraphInline(p[1] ?? '', links).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim())
        .filter(Boolean)
        .join('<br>')
    }),
  )
  if (rows.length === 0) return ''
  const width = Math.max(...rows.map((r) => r.length))
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`
  const marks = Array.from({ length: width }, (_, column) => {
    const [side, ...others] = sides[column] ?? []
    return others.length > 0 || side === undefined || side === 'left' ? '---' : side === 'center' ? ':---:' : '---:'
  })
  // the first row is the head, and a head is bold by itself
  const isBold = rows[0]!.every((cell) => cell === '' || /^\*\*[^*]+\*\*$/.test(cell))
  return [line(isBold ? rows[0]!.map((cell) => cell.replaceAll('**', '')) : rows[0]!), line(marks), ...rows.slice(1).map(line)].join('\n')
}

/** A Word document as Markdown. Throws `OfficeImportError` for a file that is not one. */
export function docxToMarkdown(bytes: Uint8Array): OfficeImport<string> {
  const files = unzip(bytes, 'Word', 'word/document.xml')
  const xml = strFromU8(files['word/document.xml']!)
  const body = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? ''
  const links = relationships(files, 'word/_rels/document.xml.rels')
  const bullets = bulletNumberings(files)
  const first = firstNumbers(files)
  const styleNames = new Map<string, string>()
  const stylesXml = files['word/styles.xml'] ? strFromU8(files['word/styles.xml']) : ''
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*w:styleId="([^"]*)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const name = /<w:name\s+w:val="([^"]*)"/.exec(m[2]!)?.[1]
    if (name) styleNames.set(m[1]!, name)
  }

  const dropped = new Set<string>()
  if (/<w:drawing\b|<w:pict\b/.test(body)) dropped.add('images and drawings')
  if (/<w:txbxContent\b/.test(body)) dropped.add('text boxes')
  if (files['word/comments.xml']) dropped.add('comments')
  if (/<w:footnoteReference\b|<w:endnoteReference\b/.test(body)) dropped.add('footnotes')
  if (/<w:ins\b|<w:del\b/.test(body)) dropped.add('tracked changes (the document is read as if accepted)')

  // Tracked deletions are not the document's text; text boxes are dropped whole.
  const cleaned = body.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '').replace(/<w:txbxContent\b[\s\S]*?<\/w:txbxContent>/g, '')
  const blocks: string[] = []
  const counters = new Map<string, number>()
  let lastWasList = false
  let lastWasQuote = false
  let lastListId = ''
  /** The paragraphs of code that stand below each other, with the empty ones between them. */
  let code: string[] = []
  /** What stands there when it was a single line. Null: it is a block in any case. */
  let alone: string | null = null
  let emptyLines = 0
  const endCode = () => {
    if (code.length > 0) blocks.push(alone !== null && code.length === 1 ? alone : codeBlock(code.join('\n')))
    code = []
    emptyLines = 0
  }
  const add = (block: string) => { endCode(); lastWasQuote = false; blocks.push(block) }
  for (const m of cleaned.matchAll(/<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>|<w:p(?:\s[^>]*[^/>])?>([\s\S]*?)<\/w:p>|<w:p\b[^>]*\/>/g)) {
    if (m[1] !== undefined) {
      const table = tableMarkdown(m[1], links)
      if (table) add(table)
      lastWasList = false
      continue
    }
    const p = m[2] ?? ''
    const text = paragraphInline(p, links).trimEnd()
    if (!text.trim()) {
      lastWasList = false
      if (/<w:br\b[^>]*w:type="page"/.test(p)) add('---')
      else if (code.length > 0) emptyLines++
      continue
    }
    const level = headingLevel(paragraphStyle(p), styleNames)
    if (level > 0) {
      add(`${'#'.repeat(level)} ${text.replace(/^\s+/, '').replace(/\*\*/g, '')}`)
      lastWasList = false
      continue
    }
    // A list is numbering on the paragraph, or a List Bullet / List Number style (its own numbering).
    const style = paragraphStyle(p)
    const listStyle = /^list(bullet|number)(\d)?$/.exec((styleNames.get(style) ?? style).toLowerCase().replace(/\s+/g, ''))
    const numId = /<w:numId\s+w:val="(\d+)"/.exec(p)?.[1] ?? (listStyle ? `style:${listStyle[1]}` : undefined)
    if (listStyle && numId === `style:${listStyle[1]}` && listStyle[1] === 'bullet') bullets.add(numId)
    if (numId && numId !== '0') {
      const ilvl = Number(/<w:ilvl\s+w:val="(\d+)"/.exec(p)?.[1] ?? (listStyle?.[2] ? Number(listStyle[2]) - 1 : 0))
      endCode()
      const key = `${numId}:${ilvl}`
      const n = (counters.get(key) ?? (ilvl === 0 || listStyle ? (first.get(numId) ?? 1) : 1) - 1) + 1
      counters.set(key, n)
      // A deeper level restarts when its parent moves on.
      for (const k of [...counters.keys()]) if (k.startsWith(`${numId}:`) && Number(k.split(':')[1]) > ilvl) counters.delete(k)
      const item = `${'   '.repeat(Math.min(ilvl, 8))}${bullets.has(numId) ? '-' : `${n}.`} ${text.trim().replace(/^([☐☒☑])\s+/, (_, box: string) => (box === '☐' ? '[ ] ' : '[x] '))}`
      if (lastWasList && (ilvl > 0 || numId === lastListId)) blocks[blocks.length - 1] += `\n${item}`
      else add(item)
      lastWasList = true
      if (ilvl === 0) lastListId = numId
      continue
    }
    lastWasList = false
    const styleName = (styleNames.get(style) ?? style).toLowerCase()
    const isCodeStyle = /^(?:html preformatted|(?:source )?code)$/.test(styleName)
    const lines = isCodeStyle ? runText(p).replaceAll('  \n', '\n') : codeLines(p)
    if (lines !== null) {
      // one line of code alone may be a code in a line of its own. A block has lines, or letters of a size of their own
      const isBlock = isCodeStyle || lines.includes('\n') || /<w:sz\s/.test(p)
      // a paragraph with lines in it is a block by itself
      if (code.length > 0 && (lines.includes('\n') || code.at(-1)!.includes('\n'))) endCode()
      if (code.length === 0) alone = isBlock ? null : text
      code.push(...Array<string>(emptyLines).fill(''), lines)
      emptyLines = 0
      lastWasQuote = false
      continue
    }
    const plain = text.replace(/^(\s*)([#>+-])(?=\s)/, '$1\\$2').replace(/^(\s*\d+)([.)])(?=\s)/, '$1\\$2')
    if (/^(?:intense )?quote$/.test(styleName)) {
      endCode()
      const quote = plain.split('\n').map((line) => `> ${line}`).join('\n')
      if (lastWasQuote) blocks[blocks.length - 1] += `\n>\n${quote}`
      else blocks.push(quote)
      lastWasQuote = true
      continue
    }
    add(plain)
  }
  endCode()
  return { content: `${blocks.join('\n\n')}\n`, dropped: [...dropped] }
}

// ── PowerPoint ───────────────────────────────────────────────────────────────

export interface ImportedSlide {
  title?: string
  bullets?: Array<{ text: string; level: number }>
  notes?: string
}

export interface ImportedSlides {
  title?: string
  slides: ImportedSlide[]
}

function shapeParagraphs(sp: string): Array<{ text: string; level: number }> {
  const body = /<p:txBody>([\s\S]*?)<\/p:txBody>/.exec(sp)?.[1] ?? ''
  const out: Array<{ text: string; level: number }> = []
  for (const p of body.matchAll(/<a:p>([\s\S]*?)<\/a:p>|<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const xml = p[1] ?? p[2] ?? ''
    let text = ''
    for (const t of xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\/>/g)) text += t[0] === '<a:br/>' ? ' ' : unescapeXml(t[1] ?? '')
    text = text.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const lvl = Number(/<a:pPr\b[^>]*\slvl="(\d+)"/.exec(xml)?.[1] ?? 0)
    out.push({ text, level: Math.min(4, lvl + 1) })
  }
  return out
}

/** A PowerPoint deck as a slides spec. Throws `OfficeImportError` for a file that is not one. */
export function pptxToSlides(bytes: Uint8Array): OfficeImport<ImportedSlides> {
  const files = unzip(bytes, 'PowerPoint', 'ppt/presentation.xml')
  const presentation = strFromU8(files['ppt/presentation.xml']!)
  const rels = relationships(files, 'ppt/_rels/presentation.xml.rels')
  const order = [...presentation.matchAll(/<p:sldId\b[^>]*>/g)]
    .map((m) => rels.get(attr(m[0], 'r:id') ?? ''))
    .filter((t): t is string => !!t)
    .map((t) => (t.startsWith('/') ? t.slice(1) : `ppt/${t.replace(/^\.\//, '')}`))
    .filter((path) => files[path])

  const dropped = new Set<string>()
  const slides: ImportedSlide[] = order.map((path) => {
    const xml = strFromU8(files[path]!)
    if (/<p:pic\b/.test(xml)) dropped.add('images')
    if (/<c:chart\b|\/chart"/.test(xml)) dropped.add('charts')
    if (/<a:tbl\b/.test(xml)) dropped.add('tables')
    let title: string | undefined
    const bullets: Array<{ text: string; level: number }> = []
    for (const sp of xml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
      const ph = /<p:ph\b[^>]*>/.exec(sp[1]!)?.[0]
      const type = ph ? attr(ph, 'type') : undefined
      const paragraphs = shapeParagraphs(sp[1]!)
      if (paragraphs.length === 0) continue
      if (!title && (type === 'title' || type === 'ctrTitle')) title = paragraphs.map((p) => p.text).join(' ')
      else if (type === 'sldNum' || type === 'dt' || type === 'ftr') continue
      else bullets.push(...(type === 'subTitle' ? paragraphs.map((p) => ({ ...p, level: 1 })) : paragraphs))
    }
    const slideRels = relationships(files, path.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels'))
    const notesTarget = [...slideRels.values()].find((t) => /notesSlide/.test(t))
    const notesPath = notesTarget ? `ppt/${notesTarget.replace(/^\.\.\//, '')}` : undefined
    let notes: string | undefined
    if (notesPath && files[notesPath]) {
      const notesXml = strFromU8(files[notesPath])
      for (const sp of notesXml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
        const ph = /<p:ph\b[^>]*>/.exec(sp[1]!)?.[0]
        if (ph && attr(ph, 'type') === 'body') notes = shapeParagraphs(sp[1]!).map((p) => p.text).join('\n') || undefined
      }
    }
    return {
      ...(title ? { title } : {}),
      ...(bullets.length > 0 ? { bullets } : {}),
      ...(notes ? { notes } : {}),
    }
  })
  if (slides.length === 0) throw new OfficeImportError('The presentation has no slides.')
  if (files['ppt/theme/theme1.xml']) dropped.add('the theme (the slides take the design system’s look)')
  const deckTitle = slides[0]?.title
  return { content: { ...(deckTitle ? { title: deckTitle } : {}), slides }, dropped: [...dropped] }
}
