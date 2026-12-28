/** Markdown as paragraphs, lists and tables of Word. */
import type { InRun } from './flow.ts'
import { blocksOf, plainWords, runsLeft, type Block, type Words } from './markdown.ts'
import type { OfficeFile } from './office-file.ts'
import { PARAGRAPH_ORDER, RUN_ORDER, withProperties } from './properties.ts'
import { attributeIn, childNamed, elementsNamed, escapeXml, mapXml } from './xml-map.ts'

const NAMESPACE = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MONO = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>'
/** A twentieth of a point is the unit of Word. */
const INDENT = 360
const SIZES = [32, 28, 26, 24, 22, 22]
const DEEPEST = 8

/** A text in a run that is open: a new line and a tab are elements in Word. */
export const inRun = (text: string): string => escapeXml(text).replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">').replaceAll('\t', '</w:t><w:tab/><w:t xml:space="preserve">')

interface Numbering {
  /** The list with points, and what the lists with numbers are made of. */
  points: number
  numbers: number
  next: number
  /** The definitions of both, and the lists that use them. */
  definitions: string
  added: string[]
}

/** The styles and lists of one file. What the file does not have is added when somebody needs it. */
export class WordStyles {
  private readonly file: OfficeFile
  private readonly document: string
  private readonly styles: string
  private readonly byName = new Map<string, string>()
  private readonly ids = new Set<string>()
  private readonly added: string[] = []
  private numbering: Numbering | null = null

  constructor(file: OfficeFile, document: string) {
    this.file = file
    this.document = document
    this.styles = file.relationsOf(document).find(({ kind }) => kind === 'styles')?.target ?? 'word/styles.xml'
    const xml = file.text(this.styles)
    const root = xml === '' ? null : mapXml(xml)
    for (const style of root?.children.filter(({ name }) => name === 'w:style') ?? []) {
      const [id, name] = [attributeIn(xml, style, 'w:styleId'), childNamed(style, 'w:name')]
      if (id === null) continue
      this.ids.add(id)
      if (name) this.byName.set(`${attributeIn(xml, style, 'w:type') ?? 'paragraph'} ${attributeIn(xml, name, 'w:val')?.toLowerCase()}`, id)
    }
  }

  /** The style of the headings of the file, whatever its language calls it. */
  heading(level: number): string {
    return this.byName.get(`paragraph heading ${level}`) ?? this.make(`paragraph heading ${level}`, `Heading${level}`, (id) =>
      `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="heading ${level}"/><w:next w:val="${this.byName.get('paragraph normal') ?? id}"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${SIZES[level - 1]}"/><w:szCs w:val="${SIZES[level - 1]}"/></w:rPr></w:style>`)
  }
  /** "Table Grid" of Word, or null: then the lines stand at the table itself. */
  get table(): string | null {
    return this.byName.get('table table grid') ?? null
  }

  private make(name: string, wanted: string, write: (id: string) => string): string {
    let id = wanted
    for (let number = 1; this.ids.has(id); number++) id = `${wanted}${number}`
    this.ids.add(id)
    this.byName.set(name, id)
    this.added.push(write(id))
    return id
  }

  /** The number of a list that counts for itself. */
  list(isNumbered: boolean, from: number): number {
    const lists = (this.numbering ??= this.startNumbering())
    if (!isNumbered) return lists.points
    const number = lists.next++
    lists.added.push(`<w:num w:numId="${number}"><w:abstractNumId w:val="${lists.numbers}"/>${Array.from({ length: 9 }, (_, level) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${level === 0 ? from : 1}"/></w:lvlOverride>`).join('')}</w:num>`)
    return number
  }

  private startNumbering(): Numbering {
    const xml = this.file.text(this.numberingPart ?? '')
    const root = xml === '' ? null : mapXml(xml)
    const most = (element: string, id: string) => Math.max(0, ...(root ? elementsNamed(root, element).map((one) => Number(attributeIn(xml, one, id)) || 0) : []))
    const [abstract, number] = [most('w:abstractNum', 'w:abstractNumId') + 1, most('w:num', 'w:numId') + 1]
    // the points of a list are signs that every font has
    const level = (index: number, sign: string, format: string) => `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${sign}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${INDENT * (index + 1)}" w:hanging="${INDENT}"/></w:pPr></w:lvl>`
    const levels = (write: (index: number) => string) => Array.from({ length: 9 }, (_, index) => write(index)).join('')
    const before = [
      `<w:abstractNum w:abstractNumId="${abstract}"><w:multiLevelType w:val="hybridMultilevel"/>${levels((index) => level(index, ['•', '–', '·'][index % 3]!, 'bullet'))}</w:abstractNum>`,
      `<w:abstractNum w:abstractNumId="${abstract + 1}"><w:multiLevelType w:val="hybridMultilevel"/>${levels((index) => level(index, `%${index + 1}.`, ['decimal', 'lowerLetter', 'lowerRoman'][index % 3]!))}</w:abstractNum>`,
    ]
    return { points: number, numbers: abstract + 1, next: number + 1, definitions: before.join(''), added: [`<w:num w:numId="${number}"><w:abstractNumId w:val="${abstract}"/></w:num>`] }
  }
  private get numberingPart(): string | undefined {
    return this.file.relationsOf(this.document).find(({ kind }) => kind === 'numbering')?.target
  }

  /** Writes what was added into the file. */
  save(): void {
    if (this.added.length > 0) {
      const xml = this.file.text(this.styles)
      if (xml !== '') this.file.write(this.styles, xml.replace('</w:styles>', () => `${this.added.join('')}</w:styles>`))
      else this.file.add(this.styles, `${DECLARATION}<w:styles ${NAMESPACE}>${this.added.join('')}</w:styles>`, { type: 'wordprocessingml.styles+xml', kind: 'styles', of: this.document })
    }
    if (!this.numbering) return
    const { definitions, added } = this.numbering
    const part = this.numberingPart
    if (part === undefined) {
      this.file.add('word/numbering.xml', `${DECLARATION}<w:numbering ${NAMESPACE}>${definitions}${added.join('')}</w:numbering>`, { type: 'wordprocessingml.numbering+xml', kind: 'numbering', of: this.document })
      return
    }
    const xml = this.file.text(part)
    // first all definitions, then all lists, and behind them only a note for cleaning up
    const at = (...places: RegExp[]) => places.map((place) => xml.search(place)).find((index) => index >= 0)!
    const [first, last] = [at(/<w:num[ >]/, /<w:numIdMacAtCleanup/, /<\/w:numbering>/), at(/<w:numIdMacAtCleanup/, /<\/w:numbering>/)]
    this.file.write(part, `${xml.slice(0, first)}${definitions}${xml.slice(first, last)}${added.join('')}${xml.slice(last)}`)
  }
}

const letters = (runHead: string, { bold, italic, struck, code }: Omit<Words, 'text'>, isLeft: boolean): string =>
  withProperties(runHead, 'w:rPr', RUN_ORDER, {
    ...(bold && { 'w:b': '<w:b/>', 'w:bCs': '<w:bCs/>' }), ...(italic && { 'w:i': '<w:i/>', 'w:iCs': '<w:iCs/>' }), ...(struck && { 'w:strike': '<w:strike/>' }), ...(code && { 'w:rFonts': MONO }), ...(isLeft && { 'w:rtl': '<w:rtl/>' }),
  })
const runs = (words: readonly Words[], runHead: string, more: Omit<Words, 'text'> = {}): string =>
  words.map(({ text, ...how }) => `<w:r>${letters(runHead, { ...how, ...more }, runsLeft(text))}<w:t xml:space="preserve">${inRun(text)}</w:t></w:r>`).join('')

/** `width`: of the text on the page, in twentieths of a point. */
export function markdownInWord(markdown: string, { runHead, paragraphHead }: InRun, styles: WordStyles, width: number): string {
  const section = /<w:sectPr\b[\s\S]*<\/w:sectPr>|<w:sectPr\b[^>]*\/>/.exec(paragraphHead)?.[0]
  const head = withProperties(paragraphHead, 'w:pPr', PARAGRAPH_ORDER, { 'w:sectPr': null, 'w:pPrChange': null })
  const paragraph = (changes: Record<string, string | null>, words: readonly Words[], { from = head, letters: how = runHead } = {}) => {
    const isLeft = runsLeft(plainWords(words))
    return `<w:p>${withProperties(from, 'w:pPr', PARAGRAPH_ORDER, { ...(isLeft && { 'w:bidi': '<w:bidi/>' }), ...changes })}${runs(words, how)}</w:p>`
  }
  const lists = new Map<number, number>()
  const write = (block: Block): string => {
    switch (block.kind) {
      case 'heading':
        return paragraph({ 'w:pStyle': `<w:pStyle w:val="${styles.heading(block.level)}"/>` }, block.words, { from: '', letters: '' })
      case 'paragraph': {
        const left = INDENT * (block.depth + block.quoted)
        return paragraph({ ...(left > 0 && { 'w:ind': `<w:ind w:left="${left}"/>` }), ...(block.quoted > 0 && { 'w:pBdr': '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="A6A6A6"/></w:pBdr>' }) }, block.words)
      }
      case 'entry': {
        let list = lists.get(block.list)
        if (list === undefined) lists.set(block.list, (list = styles.list(block.isNumbered, block.from)))
        return paragraph({ 'w:numPr': `<w:numPr><w:ilvl w:val="${Math.min(block.depth, DEEPEST)}"/><w:numId w:val="${list}"/></w:numPr>`, 'w:ind': null, 'w:contextualSpacing': '<w:contextualSpacing/>' }, block.words)
      }
      case 'code':
        return paragraph({ 'w:shd': '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>', 'w:jc': '<w:jc w:val="left"/>' }, [{ text: block.text, code: true }])
      case 'line':
        return paragraph({ 'w:pBdr': '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="A6A6A6"/></w:pBdr>' }, [])
      case 'table':
        return `${table(block, styles, width, runHead)}<w:p>${head}</w:p>`
    }
  }
  const blocks = blocksOf(markdown).map(write).join('')
  return `${blocks || `<w:p>${head}</w:p>`}${section ? `<w:p><w:pPr>${section}</w:pPr></w:p>` : ''}`
}

const LINES = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('')

function table({ sides, head, rows }: Extract<Block, { kind: 'table' }>, styles: WordStyles, width: number, runHead: string): string {
  const widths = widthsOf([head, ...rows].map((cells) => cells.map(plainWords)), sides.length, width)
  const isLeft = runsLeft(head.map(plainWords).join(' '))
  const cell = (words: readonly Words[], column: number, isHead: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="${widths[column]}" w:type="dxa"/>${isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr><w:p><w:pPr>${isHead ? '<w:keepNext/>' : ''}${runsLeft(plainWords(words)) ? '<w:bidi/>' : ''}<w:spacing w:before="40" w:after="40"/><w:jc w:val="${sides[column]}"/></w:pPr>${runs(words, runHead, isHead ? { bold: true } : {})}</w:p></w:tc>`
  const row = (cells: readonly (readonly Words[])[], isHead: boolean) => `<w:tr><w:trPr><w:cantSplit/>${isHead ? '<w:tblHeader/>' : ''}</w:trPr>${sides.map((_, column) => cell(cells[column] ?? [], column, isHead)).join('')}</w:tr>`
  const style = styles.table
  return `<w:tbl><w:tblPr>${style === null ? '' : `<w:tblStyle w:val="${escapeXml(style)}"/>`}${isLeft ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${width}" w:type="dxa"/>${style === null ? `<w:tblBorders>${LINES}</w:tblBorders>` : ''}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((one) => `<w:gridCol w:w="${one}"/>`).join('')}</w:tblGrid>${row(head, true)}${rows.map((cells) => row(cells, false)).join('')}</w:tbl>`
}

/** How wide the columns are: as their texts need it, and none so narrow that a word has no room. */
export function widthsOf(rows: readonly (readonly string[])[], columns: number, width: number): number[] {
  const needs = Array.from({ length: columns }, (_, column) => {
    let [longest, word] = [1, 1]
    for (const cells of rows) {
      const text = cells[column] ?? ''
      longest = Math.max(longest, text.length)
      for (const one of text.split(/\s+/)) word = Math.max(word, one.length)
    }
    // a long text can go over several lines, a word cannot
    return Math.max(Math.min(longest, 40), Math.min(word, 30), 4) + 2
  })
  const sum = needs.reduce((all, one) => all + one, 0)
  const widths = needs.map((need) => Math.floor((need / sum) * width))
  widths[widths.length - 1]! += width - widths.reduce((all, one) => all + one, 0)
  return widths
}
