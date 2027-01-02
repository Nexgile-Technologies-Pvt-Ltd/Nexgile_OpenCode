/**
 * Real rich text as a page: what a person has written in Outlook with "Rich Text" switched on, and what calendars, tasks and old programs write. Only what a
 * reader of the page needs is taken: bold, crossed out and hidden words, light ones with what lies behind them, links, lists, tables, pictures, and where each
 * attached file stands. `html.ts` reads the page as it reads every other one.
 */
import { signsIn } from '@nexgile/agent-spec/page-looks'
import { type CellPlan, type Line, Part, Table } from './rich-text-blocks.ts'
import { isOfTheFile, readRich } from './rich-text.ts'

interface Look {
  isBold: boolean
  isItalic: boolean
  isStruck: boolean
  isHidden: boolean
  level: 'sup' | 'sub' | null
  colour: number
  behind: number
  /** Of its letters, in halves of a point. */
  size: number
  link: string | null
}
interface Paragraph {
  /** In how many tables it stands. */
  tables: number
  isInTable: boolean
  isApart: boolean
  heading: number | null
  /** Of a list, as the file counts it, and how far it stands in. */
  level: number | null
  indent: number
  behind: number
}
/** Where the letters of a group belong. */
type Place = 'text' | 'instruction' | 'marker' | 'colours' | 'picture' | 'name' | 'value' | 'nowhere'
interface State {
  look: Look
  paragraph: Paragraph
  place: Place
  isNestedRow: boolean
  /** What happens when this group ends. */
  atEnd: (() => void) | null
}

const PLAIN: Look = { isBold: false, isItalic: false, isStruck: false, isHidden: false, level: null, colour: 0, behind: 0, size: 24, link: null }
const NORMAL: Paragraph = { tables: 1, isInTable: false, isApart: false, heading: null, level: null, indent: 0, behind: 0 }
/** So much room, in twentieths of a point, is an empty line. */
const ROOM = 80
/** Letters that are smaller, in halves of a point, are there so that nobody sees them. */
const TINY = 8
/** Nobody puts tables into each other so often. */
const MOST_TABLES = 20
/** How many pixels a twentieth of a point is. */
const PIXELS = 1 / 15

/** Drawings of Windows are pictures too: nobody here can look into them, and the text says that there is one. */
const PICTURES: Readonly<Record<string, string>> = { pngblip: 'png', jpegblip: 'jpeg', emfblip: 'x-emf', wmetafile: 'x-wmf', dibitmap: 'bmp' }

const escaped = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
const isOn = (value: number | null): boolean => value !== 0
const LOOKS: Readonly<Record<string, (value: number | null) => Partial<Look>>> = {
  b: (value) => ({ isBold: isOn(value) }),
  i: (value) => ({ isItalic: isOn(value) }),
  strike: (value) => ({ isStruck: isOn(value) }),
  striked: (value) => ({ isStruck: isOn(value) }),
  deleted: (value) => ({ isStruck: isOn(value) }),
  v: (value) => ({ isHidden: isOn(value) }),
  super: (value) => ({ level: isOn(value) ? 'sup' : null }),
  sub: (value) => ({ level: isOn(value) ? 'sub' : null }),
  nosupersub: () => ({ level: null }),
  cf: (value) => ({ colour: value ?? 0 }),
  cb: (value) => ({ behind: value ?? 0 }),
  chcbpat: (value) => ({ behind: value ?? 0 }),
  highlight: (value) => ({ behind: value ?? 0 }),
  fs: (value) => ({ size: value ?? 24 }),
}
const PARAGRAPHS: Readonly<Record<string, (value: number | null, paragraph: Paragraph) => Partial<Paragraph>>> = {
  intbl: () => ({ isInTable: true }),
  itap: (value) => (value ? { isInTable: true, tables: Math.min(value, MOST_TABLES) } : { tables: 1 }),
  sb: (value, { isApart }) => ({ isApart: isApart || (value ?? 0) >= ROOM }),
  sa: (value, { isApart }) => ({ isApart: isApart || (value ?? 0) >= ROOM }),
  outlinelevel: (value) => ({ heading: value !== null && value >= 0 && value < 9 ? Math.min(value + 1, 6) : null }),
  ilvl: (value) => ({ level: value ?? 0 }),
  li: (value) => ({ indent: value ?? 0 }),
  cbpat: (value) => ({ behind: value ?? 0 }),
}

/** A file on the message, where the text shows it. */
export interface PlacedFile {
  name: string
  isPicture?: boolean
  /** A picture that is no file for the sender: it stands in the text itself. */
  address?: string
  shown?: { width: number; height: number } | null
}

/** The text with everything that belongs to it, and whether all of it is there. `files`: those that stand in the text, in their order. */
export function wordsOfRich(bytes: Uint8Array, files: readonly PlacedFile[] = []): { html: string; isWhole: boolean } {
  const page = new Page(files)
  const isWhole = readRich(bytes, page)
  return { html: page.end(), isWhole }
}

/** What is written at the moment: a text box stands in the middle of a sentence, and has sentences of its own. */
interface Sheet {
  body: Part
  tables: Table[]
  line: string[]
  /** The tags that are open in the line. */
  tags: string[]
  isSeen: boolean
  marker: string | null
}
const newSheet = (): Sheet => ({ body: new Part(), tables: [], line: [], tags: [], isSeen: false, marker: null })

interface Picture {
  /** As an address in a page says it. Null: one that no program writes any more. */
  type: string | null
  hex: string[]
  bytes: Uint8Array | null
  width: number
  height: number
  across: number
  down: number
  /** Names and values of what is known of it. */
  name: string
  value: string
  words: string
}

class Page {
  #state: State = { look: PLAIN, paragraph: NORMAL, place: 'text', isNestedRow: false, atEnd: null }
  readonly #states: State[] = []
  #sheet = newSheet()
  readonly #colours: Array<string | null> = []
  #colour: [red: number, green: number, blue: number] | null = null
  #plans: CellPlan[] = []
  #nested: CellPlan[] = []
  #plan: Omit<CellPlan, 'right'> = { across: null, down: null, behind: null }
  /** The fields around these words: the instruction of each, and whether something of it can be seen. */
  readonly #fields: Array<{ said: string; isSeen: boolean }> = []
  #picture: Picture | null = null
  #file = 0

  constructor(private readonly files: readonly PlacedFile[]) {}

  readonly open = (): void => {
    this.#states.push(this.#state)
    this.#state = { ...this.#state, atEnd: null }
  }

  readonly close = (): void => {
    const { atEnd } = this.#state
    this.#state = this.#states.pop()!
    atEnd?.()
  }

  readonly text = (words: string): void => {
    const { place } = this.#state
    if (place === 'text') this.#write(words)
    else if (place === 'instruction') {
      const field = this.#fields.at(-1)
      if (field) field.said += words
    } else if (place === 'marker') this.#sheet.marker += words
    else if (place === 'colours') {
      for (const _ of words.matchAll(/;/g)) {
        this.#colours.push(this.#colour && `#${this.#colour.map((part) => part.toString(16).padStart(2, '0')).join('')}`)
        this.#colour = null
      }
    } else if (this.#picture) {
      if (place === 'picture') this.#picture.hex.push(words)
      else if (place === 'name') this.#picture.name += words
      else if (place === 'value') this.#picture.value += words
    }
  }

  readonly data = (bytes: Uint8Array): void => {
    if (this.#state.place === 'picture' && this.#picture) this.#picture.bytes = bytes
  }

  readonly word = (name: string, value: number | null, isExtra: boolean): 'skip' | undefined => {
    const state = this.#state
    const group = this.#groups[name]
    if (group) {
      group()
      return undefined
    }
    if (isExtra || isOfTheFile(name) || /^m[a-zA-Z]+Pr$/.test(name)) return 'skip'
    if (state.place === 'colours') this.#ofColour(name, value)
    else if (state.place === 'picture') this.#ofPicture(name, value)
    else if (name === 'plain') state.look = { ...PLAIN, link: state.look.link }
    else if (name === 'pard') state.paragraph = NORMAL
    else if (Object.hasOwn(LOOKS, name)) state.look = { ...state.look, ...LOOKS[name]!(value) }
    else if (Object.hasOwn(PARAGRAPHS, name)) state.paragraph = { ...state.paragraph, ...PARAGRAPHS[name]!(value, state.paragraph) }
    else if (!this.#ofRow(name, value) && state.place === 'text') this.#ofText(name)
    return undefined
  }

  end(): string {
    if (this.#sheet.line.length > 0) this.#endLine(0)
    this.#tablesDownTo(0)
    return this.#sheet.body.end()
  }

  /** Groups with a meaning of their own, whether programs must know them or not. */
  readonly #groups: Readonly<Record<string, (() => void) | undefined>> = Object.assign(Object.create(null) as Record<string, () => void>, {
    colortbl: () => {
      this.#state.place = 'colours'
    },
    field: () => {
      const field = { said: '', isSeen: false }
      this.#fields.push(field)
      this.#state.atEnd = () => {
        this.#fields.pop()
        // Word writes a smiley as an instruction that has no words of its own
        const [, code, font] = /^\s*SYMBOL\s+(\d{1,5})\b(?:.{0,200}?\\f\s*"?([^"\\]{1,60}))?/is.exec(field.said) ?? []
        if (code !== undefined && !field.isSeen && this.#state.place === 'text') this.#write(signsIn(font?.trim() ?? '', String.fromCharCode(Number(code)).toWellFormed()))
      }
    },
    fldinst: () => {
      this.#state.place = 'instruction'
    },
    fldrslt: () => {
      const link = linkOf(this.#fields.at(-1)?.said ?? '')
      if (link) this.#state.look = { ...this.#state.look, link }
    },
    pntext: () => this.#beginMarker(),
    listtext: () => this.#beginMarker(),
    nesttableprops: () => {
      this.#state.isNestedRow = true
    },
    pict: () => this.#beginPicture(),
    sp: () => {
      if (this.#picture) this.#picture.name = this.#picture.value = ''
      const picture = this.#picture
      this.#state.atEnd = () => {
        if (picture && picture.name.trim() === 'wzDescription') picture.words = picture.value.trim()
      }
    },
    sn: () => {
      this.#state.place = this.#picture ? 'name' : 'nowhere'
    },
    sv: () => {
      this.#state.place = this.#picture ? 'value' : 'nowhere'
    },
    picprop: () => {
      this.#state.place = 'nowhere'
    },
    shppict: () => undefined,
    shpinst: () => {
      this.#state.place = 'nowhere'
    },
    shptxt: () => this.#beginBox(),
    footnote: () => this.#beginNote(),
    upr: () => {
      this.#state.place = 'nowhere'
    },
    ud: () => {
      this.#state.place = 'text'
    },
    moMathPara: () => undefined,
    moMath: () => undefined,
  })

  #beginMarker(): void {
    if (this.#state.place !== 'text') return
    this.#state.place = 'marker'
    this.#sheet.marker = ''
  }

  /** A box with words of its own stands in front of the sentence that holds it. */
  #beginBox(): void {
    const around = this.#sheet
    const own = newSheet()
    this.#sheet = own
    Object.assign(this.#state, { place: 'text', look: PLAIN, paragraph: NORMAL, atEnd: () => {
      const html = this.end()
      this.#sheet = around
      if (html) this.#partAt(this.#depth()).block(html)
    } } satisfies Partial<State>)
  }

  /** A note at the foot of a page, where its number stands: an email has no foot. */
  #beginNote(): void {
    if (this.#state.place !== 'text') return
    const around = this.#sheet
    this.#sheet = newSheet()
    this.#state.atEnd = () => {
      const html = this.end().replace(/<\/?(?:p|br|table|tr|td|ul|ol|li)\b[^>]*>/g, ' ').trim()
      this.#sheet = around
      if (html) {
        this.#sheet.line.push(` [${html}]`)
        this.#sheet.isSeen = true
      }
    }
  }

  // ── pictures and files ──

  #beginPicture(): void {
    const picture: Picture = { type: null, hex: [], bytes: null, width: 0, height: 0, across: 100, down: 100, name: '', value: '', words: '' }
    const around = this.#picture
    // a picture can stand in what is known of a shape, where no words of the text are
    const isShown = this.#state.place !== 'instruction' && !this.#state.look.isHidden
    this.#picture = picture
    this.#state.place = 'picture'
    this.#state.atEnd = () => {
      this.#picture = around
      if (!isShown || !picture.type) return
      const own = picture.bytes ?? bytesOfHex(picture.hex.join(''))
      if (own.length === 0) return
      const data = base64(picture.type === 'bmp' ? withHead(own) : own)
      const side = (length: number, times: number) => Math.round((length * PIXELS * times) / 100)
      const [width, height] = [side(picture.width, picture.across), side(picture.height, picture.down)]
      this.#show(`<img src="data:image/${picture.type};base64,${data}"${width && height ? ` width="${width}" height="${height}"` : ''} alt="${escaped(picture.words)}">`)
    }
  }

  #ofPicture(name: string, value: number | null): void {
    const picture = this.#picture!
    if (Object.hasOwn(PICTURES, name)) picture.type = PICTURES[name]!
    else if (name === 'picwgoal') picture.width = value ?? 0
    else if (name === 'pichgoal') picture.height = value ?? 0
    else if (name === 'picscalex') picture.across = value ?? 100
    else if (name === 'picscaley') picture.down = value ?? 100
  }

  #show(html: string): void {
    this.#sheet.line.push(html)
    this.#seen()
  }
  #seen(): void {
    this.#sheet.isSeen = true
    for (const field of this.#fields) field.isSeen = true
  }

  // ── words ──

  #write(words: string): void {
    const sheet = this.#sheet
    const { look, paragraph } = this.#state
    const tags = this.#tagsOf(look, paragraph)
    let same = 0
    while (same < tags.length && tags[same] === sheet.tags[same]) same++
    this.#closeTags(same)
    sheet.line.push(...tags.slice(same), escaped(words))
    sheet.tags = tags
    if (/\S/.test(words) && !look.isHidden) this.#seen()
  }
  #closeTags(from: number): void {
    const { line, tags } = this.#sheet
    while (tags.length > from) line.push(`</${/^<([a-z]+)/.exec(tags.pop()!)![1]}>`)
  }

  #tagsOf({ isBold, isItalic, isStruck, isHidden, level, colour, behind, size, link }: Look, paragraph: Paragraph): string[] {
    const tags: string[] = []
    if (link) tags.push(`<a href="${escaped(link)}">`)
    if (isStruck) tags.push('<s>')
    const own = this.#colourAt(colour)
    const ground = this.#colourAt(behind || paragraph.behind)
    const style: string[] = []
    if (isHidden) style.push('display:none')
    if (size < TINY) style.push(`font-size:${size / 2}pt`)
    if (own && (isLight(own) || ground)) style.push(`color:${own}`)
    if (ground) style.push(`background-color:${ground}`)
    if (style.length > 0) tags.push(`<span style="${style.join(';')}">`)
    if (isBold) tags.push('<b>')
    if (isItalic) tags.push('<i>')
    if (level) tags.push(`<${level}>`)
    return tags
  }

  /** The first one is what the program of the reader takes by itself. */
  #colourAt(number: number): string | null {
    return number === 0 ? null : (this.#colours[number] ?? null)
  }
  #ofColour(name: string, value: number | null): void {
    const at = { red: 0, green: 1, blue: 2 }[name]
    if (at === undefined) return
    this.#colour ??= [0, 0, 0]
    this.#colour[at] = Math.min(255, Math.max(0, value ?? 0))
  }

  // ── lines and tables ──

  #ofText(name: string): void {
    if (name === 'par' || name === 'sect' || name === 'page') this.#endLine()
    else if (name === 'line') {
      this.#closeTags(0)
      this.#sheet.line.push('<br>')
    }
    else if (name === 'tab') {
      // in front of a line it is room, and between words it keeps the columns apart
      if (this.#sheet.isSeen) this.#write('\u00a0\u00a0\u00a0\u00a0')
    } else if (name === 'objattph') this.#placeFile()
    else if (name === 'cell') this.#endCell(1)
    else if (name === 'nestcell') this.#endCell(Math.max(2, this.#state.paragraph.tables))
    else if (name === 'row') this.#endRow(1, this.#plans)
    else if (name === 'nestrow') this.#endRow(Math.max(2, this.#state.paragraph.tables), this.#nested)
  }

  #placeFile(): void {
    const file = this.files[this.#file++]
    if (file?.address) this.#show(`<img src="${escaped(file.address)}"${file.shown ? ` width="${file.shown.width}" height="${file.shown.height}"` : ''} alt="">`)
    else if (file) this.#show(`<img alt="${escaped(`[${file.isPicture ? 'Picture' : 'File'}: ${file.name}, attached]`)}">`)
  }

  /** The words of a description of a row; false: this is none. */
  #ofRow(name: string, value: number | null): boolean {
    const plans = this.#state.isNestedRow ? this.#nested : this.#plans
    if (name === 'trowd') {
      plans.length = 0
      this.#plan = { across: null, down: null, behind: null }
    } else if (name === 'clmgf') this.#plan.across = 'first'
    else if (name === 'clmrg') this.#plan.across = 'next'
    else if (name === 'clvmgf') this.#plan.down = 'first'
    else if (name === 'clvmrg') this.#plan.down = 'next'
    else if (name === 'clcbpat') this.#plan.behind = this.#colourAt(value ?? 0)
    else if (name === 'cellx') {
      plans.push({ right: value ?? 0, ...this.#plan })
      this.#plan = { across: null, down: null, behind: null }
    } else return false
    return true
  }

  #depth(): number {
    const { isInTable, tables } = this.#state.paragraph
    return isInTable ? tables : 0
  }

  #partAt(depth: number): Part {
    const { tables, body } = this.#sheet
    this.#tablesDownTo(depth)
    while (tables.length < depth) tables.push(new Table())
    return tables.at(-1)?.cell ?? body
  }
  #tablesDownTo(depth: number): void {
    const { tables, body } = this.#sheet
    while (tables.length > depth) {
      const html = tables.pop()!.end()
      if (html) (tables.at(-1)?.cell ?? body).block(html)
    }
  }

  #endLine(depth = this.#depth()): void {
    const sheet = this.#sheet
    this.#closeTags(0)
    const { heading, isApart, level, indent } = this.#state.paragraph
    const line: Line = { html: sheet.line.join(''), isSeen: sheet.isSeen, isApart, heading: depth > 0 ? null : heading, marker: sheet.marker?.trim() || null, depth: level ?? indent }
    // hidden words are counted by who reads the page
    if (!line.isSeen && line.html.includes('display:none')) Object.assign(line, { isSeen: true, marker: null, heading: null })
    this.#partAt(depth).line(line)
    Object.assign(sheet, { line: [], isSeen: false, marker: null } satisfies Partial<Sheet>)
  }

  #endCell(depth: number): void {
    if (this.#sheet.line.length > 0) this.#endLine(depth)
    this.#partAt(depth)
    this.#sheet.tables.at(-1)!.endCell()
  }

  #endRow(depth: number, plans: readonly CellPlan[]): void {
    this.#tablesDownTo(depth)
    if (this.#sheet.tables.length === depth) this.#sheet.tables.at(-1)!.endRow([...plans])
  }
}

/** Letters of such a colour are seen only where something dark lies behind them. */
function isLight(colour: string): boolean {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16)) as [number, number, number]
  return red * 0.3 + green * 0.59 + blue * 0.11 > 170
}

/** Where a field leads: `HYPERLINK "https://nexgile.test" \t "_blank"`. Null: it is none, or leads to a place in the text itself. */
function linkOf(said: string): string | null {
  const [, rest] = /^\s*HYPERLINK\b(.*)$/is.exec(said) ?? []
  if (rest === undefined) return null
  const [, quoted, bare] = /^\s*(?:"([^"]{1,4000})"|([^\s"\\]{1,4000}))/.exec(rest) ?? []
  const address = (quoted ?? bare)?.trim()
  const [, mark] = /\\l\s*"([^"]{1,500})"/.exec(rest) ?? []
  return address ? `${address}${mark && !address.includes('#') ? `#${mark}` : ''}` : null
}

function bytesOfHex(text: string): Uint8Array {
  const digits = text.replace(/[^0-9a-f]+/gi, '')
  return Uint8Array.from({ length: digits.length >> 1 }, (_, at) => Number.parseInt(digits.slice(at * 2, at * 2 + 2), 16))
}
/** The bytes of a picture of Windows with the head that it has as a file. */
function withHead(bytes: Uint8Array): Uint8Array {
  const [HEAD, OF_PICTURE] = [14, 40]
  if (bytes.length < OF_PICTURE) return bytes
  const own = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const [size, bits, kind, colours] = [own.getUint32(0, true), own.getUint16(14, true), own.getUint32(16, true), own.getUint32(32, true)]
  const out = new Uint8Array(HEAD + bytes.length)
  const head = new DataView(out.buffer)
  head.setUint16(0, 0x4d42, true)
  head.setUint32(2, out.length, true)
  head.setUint32(10, HEAD + size + 4 * (colours || (bits <= 8 ? 1 << bits : 0)) + (kind === 3 && size === OF_PICTURE ? 12 : 0), true)
  out.set(bytes, HEAD)
  return out
}
/** A page in a browser has no other way, and takes the bytes in pieces. */
function base64(bytes: Uint8Array): string {
  let letters = ''
  for (let at = 0; at < bytes.length; at += 0x8000) letters += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(letters)
}
