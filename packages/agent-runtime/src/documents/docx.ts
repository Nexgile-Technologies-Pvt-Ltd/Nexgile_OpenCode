/**
 * From a Word file (`.docx`) to text: headings by the styles of the document, paragraphs, lists, the rows of tables, text boxes and
 * footnotes. What somebody deleted while changes are recorded, and what is formatted as hidden, is left out, because it is not on the page.
 *
 * Only the XML parts that are needed are unpacked, and none that would be larger than `MOST_XML_BYTES`. The numbers that Word counts by
 * itself ("3.2") are not in the file, and so they are not in the text.
 */
import { strFromU8, unzipSync } from 'fflate'
import { Parser } from 'htmlparser2'
import { Blocks, struck, unreadable, type Converted } from './blocks.ts'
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
}

/** A style takes over from the one that it is made from. */
function stylesOf(styles: string): Styles {
  const own = new Map<string, { level?: number; from?: string; isQuote?: boolean }>()
  let id: string | undefined
  read(styles, {
    open(name, attributes) {
      if (name === 'style') {
        id = valueOf(attributes, 'styleId') ?? ''
        own.set(id, {})
      }
      const style = id === undefined ? undefined : own.get(id)
      if (!style) return
      const value = valueOf(attributes, 'val') ?? ''
      if (name === 'name') {
        const heading = /^heading ([1-9])$/i.exec(value)
        if (heading) style.level = Number(heading[1])
        else if (/^title$/i.test(value)) style.level = 1
        // Word keeps the English names of its own styles in the file, whatever language it shows them in
        else if (/^(?:intense )?quote$/i.test(value)) style.isQuote = true
      } else if (name === 'outlineLvl') style.level = Number(value) + 1
      else if (name === 'basedOn') style.from = value
    },
    close(name) {
      if (name === 'style') id = undefined
    },
  })
  const headings = new Map<string, number>()
  const quotes = new Set<string>()
  for (const start of own.keys()) {
    const line: { level?: number; isQuote?: boolean }[] = []
    const seen = new Set<string>()
    for (let at: string | undefined = start; at !== undefined && !seen.has(at); at = own.get(at)?.from) {
      seen.add(at)
      line.push(own.get(at) ?? {})
    }
    const level = line.find((style) => style.level !== undefined)?.level
    // 10 is the text itself
    if (level !== undefined && level <= 9) headings.set(start, level)
    if (line.some(({ isQuote }) => isQuote)) quotes.add(start)
  }
  return { headings, quotes }
}

/** Deleted, moved to another place, and the older form of a drawing that stands beside its new one. */
const LEFT = new Set(['del', 'moveFrom', 'Fallback', 'pPrChange', 'rPrChange', 'tblPrChange', 'tblPrExChange', 'trPrChange', 'tcPrChange'])

const markOf = (attributes: Attributes) => `[footnote ${valueOf(attributes, 'id')}]`

/** What is open while the document is read. A text box stands in the middle of another paragraph. */
interface Paragraph {
  text: string
  level: number | undefined
  isQuoted: boolean
}

function addDocument(xml: string, { headings, quotes }: Styles, blocks: Blocks): void {
  const paragraphs: Paragraph[] = []
  const tables = new Tables(blocks)
  /** How deep it is in something that is not on the page. */
  let left = 0
  /** What is said about a row, before its first cell. */
  let isAboutRow = false
  let isRun = false
  let isText = false
  let isHidden = false
  let isStruck = false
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
          paragraphs.push({ text: mark, level: undefined, isQuoted: false })
          mark = ''
          return
        case 'pPr':
          isProperties = true
          return
        case 'pStyle':
          if (paragraph) {
            const style = valueOf(attributes, 'val') ?? ''
            paragraph.level = headings.get(style)
            paragraph.isQuoted = quotes.has(style)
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
          isHidden = isStruck = false
          return
        case 'vanish':
          if (isRun && !isProperties) isHidden = isOn(attributes)
          return
        case 'strike':
        case 'dstrike':
          if (isRun && !isProperties) isStruck = isOn(attributes)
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
      if (isText && left === 0 && paragraph && !isHidden) paragraph.text += isStruck ? struck(text) : text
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
  const unpacked = (names: readonly string[]) => unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (!names.includes(name)) return false
      total += originalSize
      if (total > MOST_XML_BYTES) throw new TooMuch()
      return true
    },
  })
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
