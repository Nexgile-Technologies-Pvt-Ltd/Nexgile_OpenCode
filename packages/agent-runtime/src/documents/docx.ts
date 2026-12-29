/**
 * From a Word file (`.docx`) to text: headings by the styles of the document, paragraphs, lists, the rows of tables, text boxes and
 * footnotes. What somebody deleted while changes are recorded, and what is formatted as hidden, is left out, because it is not on the page.
 *
 * Only the XML parts that are needed are unpacked, and none that would be larger than `MOST_XML_BYTES`. The numbers that Word counts by
 * itself ("3.2") are not in the file, and so they are not in the text.
 */
import { strFromU8 } from 'fflate'
import { openPackage, xmlSize } from '@nexgile/file-readers/office-package'
import { Parser } from 'htmlparser2'
import { Blocks, unreadable, type Converted } from '@nexgile/agent-spec/documents'
import { plainWords, struck } from '@nexgile/agent-spec/documents'
import { Tables } from './tables.ts'

const MOST_XML_BYTES = 200_000_000
const STYLES = 'word/styles.xml'
const FOOTNOTES = 'word/footnotes.xml'
const RELATIONS = '_rels/.rels'

/** The names of elements without the prefix, which a program may choose. */
const bare = (name: string) => name.slice(name.indexOf(':') + 1)
type Attributes = Record<string, string>
const valueOf = (attributes: Attributes, name: string): string | undefined => Object.entries(attributes).find(([key]) => bare(key) === name)?.[1]
const isOn = (attributes: Attributes) => !['0', 'false', 'off', 'none'].includes(valueOf(attributes, 'val') ?? '')

function read(xml: string, handler: { open?(name: string, attributes: Attributes): void; close?(name: string): void; text?(text: string): void }): void {
  const parser = new Parser({ onopentag: (name, attributes) => handler.open?.(bare(name), attributes), onclosetag: (name) => handler.close?.(bare(name)), ontext: (text) => handler.text?.(text) }, { xmlMode: true, decodeEntities: true })
  parser.write(xml)
  parser.end()
}

/** What the styles of a document say, by their ids. */
interface Styles {
  /** The level of a heading. */
  headings: ReadonlyMap<string, number>
  /** Those of a quote. */
  quotes: ReadonlySet<string>
  /** Those whose words nobody sees, and those with a line through them. */
  hidden: ReadonlySet<string>
  struck: ReadonlySet<string>
}

/** Words that nobody sees, and one or two lines through them. */
type Look = 'vanish' | 'strike' | 'dstrike'
type Style = { level?: number; from?: string; isQuote?: boolean } & { [look in Look]?: boolean }

/** A style takes over from the one that it is made from. */
function stylesOf(styles: string): Styles {
  const own = new Map<string, Style>()
  let id: string | undefined
  /** The rows and corners of a table have looks of their own. */
  let isOfTable = false
  read(styles, {
    open(name, attributes) {
      if (name === 'style') {
        id = valueOf(attributes, 'styleId') ?? ''
        own.set(id, {})
      }
      const style = id === undefined ? undefined : own.get(id)
      if (name === 'tblStylePr') isOfTable = true
      if (!style || isOfTable) return
      const value = valueOf(attributes, 'val') ?? ''
      if (name === 'name') {
        const heading = /^heading ([1-9])$/i.exec(value)
        if (heading) style.level = Number(heading[1])
        else if (/^title$/i.test(value)) style.level = 1
        // Word keeps the English names of its own styles in the file, whatever language it shows them in
        else if (/^(?:intense )?quote$/i.test(value)) style.isQuote = true
      } else if (name === 'outlineLvl') style.level = Number(value) + 1
      else if (name === 'basedOn') style.from = value
      else if (name === 'vanish' || name === 'strike' || name === 'dstrike') style[name] = isOn(attributes)
    },
    close(name) {
      if (name === 'style') id = undefined
      else if (name === 'tblStylePr') isOfTable = false
    },
  })
  const headings = new Map<string, number>()
  const [quotes, hidden, struck] = [new Set<string>(), new Set<string>(), new Set<string>()]
  for (const start of own.keys()) {
    const line: Style[] = []
    const seen = new Set<string>()
    for (let at: string | undefined = start; at !== undefined && !seen.has(at); at = own.get(at)?.from) {
      seen.add(at)
      line.push(own.get(at) ?? {})
    }
    const level = line.find((style) => style.level !== undefined)?.level
    // 10 is the text itself
    if (level !== undefined && level <= 9) headings.set(start, level)
    if (line.some(({ isQuote }) => isQuote)) quotes.add(start)
    const has = (look: Look) => line.find((style) => style[look] !== undefined)?.[look]
    if (has('vanish')) hidden.add(start)
    if (has('strike') || has('dstrike')) struck.add(start)
  }
  return { headings, quotes, hidden, struck }
}

/** Deleted, moved to another place, and the older form of a drawing that stands beside its new one. */
const LEFT = new Set(['del', 'moveFrom', 'Fallback', 'pPrChange', 'rPrChange', 'tblPrChange', 'tblPrExChange', 'trPrChange', 'tcPrChange'])

const markOf = (attributes: Attributes) => `[footnote ${plainWords(valueOf(attributes, 'id') ?? '')}]`

/** What is open while the document is read. A text box stands in the middle of another paragraph. */
interface Paragraph {
  text: string
  level: number | undefined
  isQuoted: boolean
  /** What its style says about its words. */
  isHidden: boolean
  isStruck: boolean
}

function addDocument(xml: string, styles: Styles, blocks: Blocks): void {
  const paragraphs: Paragraph[] = []
  const tables = new Tables(blocks)
  /** How deep it is in something that is not on the page. */
  let left = 0
  /** What is said about a row, before its first cell. */
  let isAboutRow = false
  let isRun = false
  let isText = false
  let isHidden = false
  /** One line through the words, or two: Word writes about each of them. */
  let [isStruck, isTwice] = [false, false]
  let isProperties = false
  /** What stands in front of the next paragraph: the mark of a footnote. */
  let mark = ''

  read(xml, {
    open(name, attributes) {
      if (isAboutRow && left === 0 && name === 'del') tables.setRow({ isGone: true })
      if (LEFT.has(name)) left++
      if (left > 0) return
      const paragraph = paragraphs.at(-1)
      switch (name) {
        case 'p':
          paragraphs.push({ text: mark, level: undefined, isQuoted: false, isHidden: false, isStruck: false })
          mark = ''
          return
        case 'pPr':
          isProperties = true
          return
        case 'pStyle':
          if (paragraph) {
            const style = valueOf(attributes, 'val') ?? ''
            paragraph.level = styles.headings.get(style)
            paragraph.isQuoted = styles.quotes.has(style)
            paragraph.isHidden = styles.hidden.has(style)
            paragraph.isStruck = styles.struck.has(style)
          }
          return
        case 'outlineLvl':
          if (paragraph && Number(valueOf(attributes, 'val')) < 9) paragraph.level = Number(valueOf(attributes, 'val')) + 1
          return
        case 'numPr':
          if (paragraph && paragraph.text === '') paragraph.text = '- '
          return
        case 'r':
          isRun = true
          isHidden = paragraph?.isHidden ?? false
          isStruck = paragraph?.isStruck ?? false
          isTwice = false
          return
        case 'rStyle': {
          if (!isRun || isProperties) return
          // the look of a paragraph and the same look of its words cancel each other out
          const style = valueOf(attributes, 'val') ?? ''
          if (styles.hidden.has(style)) isHidden = !isHidden
          if (styles.struck.has(style)) isStruck = !isStruck
          return
        }
        case 'vanish':
          if (isRun && !isProperties) isHidden = isOn(attributes)
          return
        case 'strike':
          if (isRun && !isProperties) isStruck = isOn(attributes)
          return
        case 'dstrike':
          if (isRun && !isProperties) isTwice = isOn(attributes)
          return
        case 'tbl':
          tables.openTable()
          return
        case 'tr':
          tables.openRow()
          return
        case 'trPr':
          isAboutRow = true
          return
        case 'tblHeader':
          tables.setRow({ isHead: isOn(attributes) })
          return
        case 'gridBefore':
          tables.setRow({ before: Number(valueOf(attributes, 'val')) || 0 })
          return
        case 'tc':
          tables.openCell()
          return
        case 'gridSpan':
          tables.setCell({ across: Number(valueOf(attributes, 'val')) || 1 })
          return
        case 'vMerge':
          tables.setCell({ merged: valueOf(attributes, 'val') === 'restart' ? 'first' : 'below' })
          return
        case 'footnote':
          // the line above the footnotes stands among them
          if (valueOf(attributes, 'type') === undefined) mark = `${markOf(attributes)} `
          return
        case 't':
          isText = true
          return
      }
      if (!paragraph || !isRun || isProperties || isHidden) return
      if (name === 'tab') paragraph.text += ' '
      else if (name === 'br' || name === 'cr') paragraph.text += '\n'
      else if (name === 'noBreakHyphen') paragraph.text += '-'
      else if (name === 'footnoteReference') paragraph.text += ` ${markOf(attributes)}`
    },
    text(text) {
      const paragraph = paragraphs.at(-1)
      if (isText && left === 0 && paragraph && !isHidden) paragraph.text += isStruck || isTwice ? struck(plainWords(text)) : plainWords(text)
    },
    close(name) {
      if (LEFT.has(name)) left--
      if (left > 0) return
      if (name === 'pPr') isProperties = false
      else if (name === 'trPr') isAboutRow = false
      else if (name === 'r') isRun = false
      else if (name === 't') isText = false
      else if (name === 'p') {
        const done = paragraphs.pop()
        if (!done) return
        const text = done.text === '- ' ? '' : done.text
        tables.add({ text: done.level === undefined ? text : text.replace(/^- /, ''), ...(done.level === undefined ? {} : { level: done.level }), ...(done.isQuoted ? { isQuoted: true } : {}) })
      } else if (name === 'tc') tables.closeCell()
      else if (name === 'tr') tables.closeRow()
      else if (name === 'tbl') tables.closeTable()
    },
  })
}

/** A Word file with a password, or one from before 2007, is another kind of file inside: an OLE file. */
function oldKind(bytes: Uint8Array): Converted | null {
  if (!(bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)) return null
  return unreadable(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(Buffer.from('EncryptedPackage', 'utf16le')) ? 'password' : 'old_word')
}

export function convertDocx(bytes: Uint8Array): Converted {
  const old = oldKind(bytes)
  if (old) return old
  let parts: Record<string, Uint8Array>
  let main = 'word/document.xml'
  let total = 0
  const unpacked = (names: readonly string[]) => {
    total += xmlSize(bytes, (path) => names.some((name) => name.toLowerCase() === path))
    if (total > MOST_XML_BYTES) throw new TooMuch()
    return openPackage(bytes, (name) => names.includes(name))
  }
  try {
    const relations = unpacked([RELATIONS])[RELATIONS]
    // some programs give the main part another name
    if (relations) read(strFromU8(relations), { open: (name, { Type = '', Target = '' }) => { if (name === 'Relationship' && Type.endsWith('/officeDocument')) main = Target.replace(/^\//, '') } })
    parts = unpacked([main, STYLES, FOOTNOTES])
  } catch (error) {
    return unreadable(error instanceof TooMuch ? 'too_much' : 'damaged')
  }
  const document = parts[main]
  if (!document) return unreadable('damaged')
  const blocks = new Blocks()
  addDocument(strFromU8(document), stylesOf(parts[STYLES] ? strFromU8(parts[STYLES]) : ''), blocks)
  if (parts[FOOTNOTES]) addDocument(strFromU8(parts[FOOTNOTES]), stylesOf(''), blocks)
  return blocks.result()
}

class TooMuch extends Error {}
