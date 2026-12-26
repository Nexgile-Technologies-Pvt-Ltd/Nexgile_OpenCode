/**
 * Personal data in markup (DSI-6.2): the text of a Word part, a PowerPoint slide or an HTML page as paragraphs and
 * tables, looked at by the finder (`@nexgile/shared/personal-data`) and written back with the chosen values hidden.
 *
 * The markup is read as a row of tags and texts, never as a tree, so everything that is not hidden keeps its bytes. A
 * value that runs over several texts (Word splits a line wherever its formatting or its spelling check changes) is
 * found in the paragraph's whole text: the marker goes where it starts, the rest of it goes. A judged column loses
 * the whole text of its cells.
 *
 * A paragraph with tracked changes holds two texts, as it was and as it is now. Both are looked at: read as one, a new
 * address behind the old one is neither.
 *
 * `hideLoose` serves the parts without paragraphs (links, charts, pivot tables, properties): a text or an attribute
 * that is one of the hidden values, or that holds an email address, an IBAN or a card number, gives way too.
 */
import { FindingList, findInText, judgeTable, PERSONAL_DATA_MARKERS, type CellTable, type JudgedTable, type PersonalDataKind } from '@nexgile/shared/personal-data'

/** What a person or the policy chose to hide. */
export interface HideChoice {
  kinds: ReadonlySet<PersonalDataKind>
  /** Columns whose values go altogether, as `<table>:<column>` of the findings. */
  leaveOut: ReadonlySet<string>
}

/** How a kind of markup writes paragraphs, texts and tables. */
export interface MarkupProfile {
  /** Tags whose text is the document's; null: every text outside `raw`. */
  textTags: ReadonlySet<string> | null
  /** A tag that ends a paragraph (opening or closing). */
  breaksParagraph: ReadonlySet<string>
  /** The tags that stand for a sign inside a paragraph: a space, a line end (read as a space) or a hyphen. */
  signs: ReadonlyMap<string, string>
  table: string
  row: string
  cells: ReadonlySet<string>
  /** Elements around text a change took away, and around text it put in. */
  gone: ReadonlySet<string>
  added: ReadonlySet<string>
  /** Elements whose content is one text of its own, without tags (`script`, `style`). */
  raw: ReadonlySet<string>
  /** Names in any case. */
  ignoreCase: boolean
  /** How many columns a cell takes: an attribute of the cell, or the value of an empty tag in it. */
  span: { attribute?: string; tag?: string }
  /** Whether an edited text tag needs `xml:space="preserve"` to keep its outer spaces. */
  preserveSpaces: boolean
  /** Whether a line end in a text is a space, so that a value may go over it. */
  wrapped: boolean
}

const set = (...names: string[]) => new Set(names)

export const WORD: MarkupProfile = {
  textTags: set('w:t', 'w:delText', 'w:instrText', 'w:delInstrText'),
  breaksParagraph: set('w:p'),
  signs: new Map([['w:tab', ' '], ['w:br', ' '], ['w:cr', ' '], ['w:noBreakHyphen', '-']]),
  table: 'w:tbl',
  row: 'w:tr',
  cells: set('w:tc'),
  gone: set('w:del', 'w:moveFrom'),
  added: set('w:ins', 'w:moveTo'),
  raw: set(),
  ignoreCase: false,
  span: { tag: 'w:gridSpan' },
  preserveSpaces: true,
  wrapped: false,
}

export const SLIDE: MarkupProfile = {
  textTags: set('a:t'),
  breaksParagraph: set('a:p'),
  signs: new Map([['a:br', ' ']]),
  table: 'a:tbl',
  row: 'a:tr',
  cells: set('a:tc'),
  gone: set(),
  added: set(),
  raw: set(),
  ignoreCase: false,
  span: { attribute: 'gridSpan' },
  preserveSpaces: false,
  wrapped: false,
}

export const HTML: MarkupProfile = {
  textTags: null,
  breaksParagraph: set(
    'address', 'article', 'aside', 'blockquote', 'body', 'caption', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'head', 'header', 'hr', 'html', 'legend', 'li', 'main', 'nav', 'ol', 'option', 'p', 'pre', 'section', 'select', 'summary', 'table', 'tbody', 'td', 'textarea', 'tfoot', 'th', 'thead', 'title', 'tr', 'ul',
  ),
  signs: new Map([['br', ' ']]),
  table: 'table',
  row: 'tr',
  cells: set('td', 'th'),
  gone: set('del', 's', 'strike'),
  added: set('ins'),
  raw: set('script', 'style'),
  ignoreCase: true,
  span: { attribute: 'colspan' },
  preserveSpaces: false,
  wrapped: true,
}

// ── entities ────────────────────────────────────────────────────────────────

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', commat: '@', period: '.', plus: '+' }

export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (all, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED[name] ?? all
    const code = dec !== undefined ? Number(dec) : parseInt(hex!, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
}

export const encodeEntities = (text: string) => text.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'))

// ── tags ────────────────────────────────────────────────────────────────────

interface Tag {
  name: string
  start: number
  end: number
  closing: boolean
  empty: boolean
}

/** Calls `onTag` and `onText` for the pieces of `markup` in order; comments, declarations and CDATA count as texts of their own. */
export function readMarkup(markup: string, on: { tag(tag: Tag): void; text(start: number, end: number, kind: 'text' | 'comment' | 'cdata'): void }, opts: { ignoreCase: boolean; raw: ReadonlySet<string> }): void {
  let at = 0
  const length = markup.length
  while (at < length) {
    const open = markup.indexOf('<', at)
    if (open === -1) {
      on.text(at, length, 'text')
      return
    }
    if (open > at) on.text(at, open, 'text')
    if (markup.startsWith('<!--', open)) {
      const close = markup.indexOf('-->', open + 4)
      const end = close === -1 ? length : close
      on.text(open + 4, end, 'comment')
      at = close === -1 ? length : close + 3
      continue
    }
    if (markup.startsWith('<![CDATA[', open)) {
      const close = markup.indexOf(']]>', open + 9)
      const end = close === -1 ? length : close
      on.text(open + 9, end, 'cdata')
      at = close === -1 ? length : close + 3
      continue
    }
    const next = markup.charCodeAt(open + 1)
    // `<` that opens no tag (HTML: `a < b`) is text
    if (!(next === 47 || next === 33 || next === 63 || (next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 95)) {
      on.text(open, open + 1, 'text')
      at = open + 1
      continue
    }
    const end = tagEnd(markup, open)
    if (next === 33 || next === 63) {
      at = end
      continue
    }
    const closing = next === 47
    let nameEnd = open + (closing ? 2 : 1)
    while (nameEnd < end && !/[\s/>]/.test(markup[nameEnd]!)) nameEnd++
    const written = markup.slice(open + (closing ? 2 : 1), nameEnd)
    const name = opts.ignoreCase ? written.toLowerCase() : written
    on.tag({ name, start: open, end, closing, empty: !closing && markup.charCodeAt(end - 2) === 47 })
    at = end
    if (!closing && opts.raw.has(name)) {
      const close = indexOfClosing(markup, name, at)
      const stop = close === -1 ? length : close
      if (stop > at) on.text(at, stop, 'comment')
      at = stop
    }
  }
}

/** The end of the tag that starts at `open`; a `>` inside quotes does not end it. */
function tagEnd(markup: string, open: number): number {
  let at = open + 1
  for (;;) {
    const close = markup.indexOf('>', at)
    if (close === -1) return markup.length
    // a quote opened before this `>` and not closed: go on behind the closing quote
    let quote = -1
    for (let i = at; i < close; i++) {
      const c = markup.charCodeAt(i)
      if (c === 34 || c === 39) {
        const pair = markup.indexOf(markup[i]!, i + 1)
        if (pair === -1) return close + 1
        if (pair > close) {
          quote = pair + 1
          break
        }
        i = pair
      }
    }
    if (quote === -1) return close + 1
    at = quote
  }
}

function indexOfClosing(markup: string, name: string, from: number): number {
  for (let at = markup.indexOf('</', from); at !== -1; at = markup.indexOf('</', at + 2)) {
    if (markup.slice(at + 2, at + 2 + name.length).toLowerCase() === name) return at
  }
  return -1
}

const ATTRIBUTE = /([^\s=<>"'/]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g

/** The value of one attribute of a tag, or null. */
export function attributeOf(tag: string, name: string): string | null {
  ATTRIBUTE.lastIndex = 0
  for (let m = ATTRIBUTE.exec(tag); m; m = ATTRIBUTE.exec(tag)) if (m[1]!.toLowerCase() === name.toLowerCase()) return decodeEntities(m[3] ?? m[4] ?? '')
  return null
}

// ── the page as paragraphs and tables ───────────────────────────────────────

/** A text of the markup by its characters; `start` -1 for a sign that stands for a tag. */
interface Piece {
  start: number
  end: number
  text: string
  /** Where its own start tag ends (for `xml:space`), or -1. */
  tagStart: number
  /** Text that knows no entities (a script, a comment, CDATA). */
  verbatim: boolean
  /** Text a tracked change took away or put in. */
  change?: 'gone' | 'added'
}

interface Paragraph {
  pieces: Piece[]
}

interface Cell {
  column: number
  paragraphs: Paragraph[]
}

class MarkupTable implements CellTable {
  readonly sheet = null
  readonly rowsOfCells: Cell[][] = []
  columns = 0
  private texts: string[][] | null = null

  get rows(): number {
    return this.rowsOfCells.length
  }

  cell(row: number, column: number): string {
    this.texts ??= this.rowsOfCells.map((cells) => {
      const out: string[] = []
      for (const c of cells) out[c.column] = c.paragraphs.map(textOf).filter((t) => t.trim() !== '').join(' ').trim()
      return out
    })
    return this.texts[row]?.[column] ?? ''
  }
}

const joined = (pieces: readonly Piece[]) => pieces.map((x) => x.text).join('')
const textOf = (p: Paragraph) => joined(p.pieces)

/** The texts of a paragraph: as it is, and with tracked changes also as it was before them. */
function viewsOf(p: Paragraph): Piece[][] {
  if (!p.pieces.some((x) => x.change)) return [p.pieces]
  return [p.pieces.filter((x) => x.change !== 'gone'), p.pieces.filter((x) => x.change !== 'added')]
}

interface Page {
  /** Every paragraph in order, those of cells too. */
  paragraphs: Paragraph[]
  tables: MarkupTable[]
}

function readPage(markup: string, profile: MarkupProfile): Page {
  const page: Page = { paragraphs: [], tables: [] }
  const open: Array<{ table: MarkupTable; row: Cell[] | null; next: number; cell: Cell | null }> = []
  let paragraph: Paragraph = { pieces: [] }
  let textTag: Tag | null = null
  // how many of these are open
  let gone = 0
  let added = 0
  const endParagraph = () => {
    if (paragraph.pieces.some((p) => p.start >= 0)) {
      page.paragraphs.push(paragraph)
      open[open.length - 1]?.cell?.paragraphs.push(paragraph)
    }
    paragraph = { pieces: [] }
  }
  readMarkup(
    markup,
    {
      tag(tag) {
        const here = open[open.length - 1]
        if (profile.textTags?.has(tag.name)) {
          textTag = tag.closing || tag.empty ? null : tag
          return
        }
        if (!tag.empty && profile.gone.has(tag.name)) gone = Math.max(0, gone + (tag.closing ? -1 : 1))
        if (!tag.empty && profile.added.has(tag.name)) added = Math.max(0, added + (tag.closing ? -1 : 1))
        const sign = profile.signs.get(tag.name)
        if (sign) {
          paragraph.pieces.push({ start: -1, end: -1, text: sign, tagStart: -1, verbatim: false })
          return
        }
        if (profile.breaksParagraph.has(tag.name)) endParagraph()
        if (tag.name === profile.table) {
          if (tag.closing) open.pop()
          else if (!tag.empty) {
            const table = new MarkupTable()
            page.tables.push(table)
            open.push({ table, row: null, next: 0, cell: null })
          }
        } else if (here && tag.name === profile.row) {
          here.cell = null
          if (tag.closing) here.row = null
          else {
            here.row = []
            here.next = 0
            here.table.rowsOfCells.push(here.row)
          }
        } else if (here && profile.cells.has(tag.name)) {
          if (tag.closing) here.cell = null
          else if (here.row) {
            here.cell = { column: here.next, paragraphs: [] }
            here.row.push(here.cell)
            here.next += profile.span.attribute ? spanOf(attributeOf(markup.slice(tag.start, tag.end), profile.span.attribute)) : 1
            here.table.columns = Math.max(here.table.columns, here.next)
            if (tag.empty) here.cell = null
          }
        } else if (here?.cell && profile.span.tag === tag.name) {
          here.next += spanOf(attributeOf(markup.slice(tag.start, tag.end), 'w:val')) - 1
          here.table.columns = Math.max(here.table.columns, here.next)
        }
      },
      text(start, end, kind) {
        if (kind === 'comment') {
          // a paragraph of its own: it belongs to no sentence
          const before = paragraph
          page.paragraphs.push({ pieces: [{ start, end, text: markup.slice(start, end), tagStart: -1, verbatim: true }] })
          paragraph = before
          return
        }
        if (profile.textTags && !textTag) return
        paragraph.pieces.push({ start, end, text: kind === 'cdata' ? markup.slice(start, end) : decodeEntities(markup.slice(start, end)), tagStart: textTag ? textTag.end : -1, verbatim: kind === 'cdata', ...(gone > 0 ? { change: 'gone' } : added > 0 ? { change: 'added' } : {}) })
      },
    },
    { ignoreCase: profile.ignoreCase, raw: profile.raw },
  )
  endParagraph()
  return page
}

const spanOf = (value: string | null) => {
  const n = Number(value ?? 1)
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1
}

/** The paragraphs that belong to a judged column, by their table and column. */
function judgedParagraphs(tables: readonly MarkupTable[], judged: readonly JudgedTable[], first: number): Map<Paragraph, { kind: PersonalDataKind; column: string }> {
  const out = new Map<Paragraph, { kind: PersonalDataKind; column: string }>()
  tables.forEach((table, t) => {
    const byColumn = new Map(judged[t]!.columns.map((c) => [c.column, c]))
    if (byColumn.size === 0) return
    for (let row = judged[t]!.firstRow; row < table.rows; row++) {
      for (const cell of table.rowsOfCells[row]!) {
        const column = byColumn.get(cell.column)
        if (column) for (const p of cell.paragraphs) out.set(p, { kind: column.kind, column: `${first + t}:${cell.column}` })
      }
    }
  })
  return out
}

/** Adds what `markup` holds to `findings`; `firstTable` is the number of its first table. Answers how many tables it has. */
export function scanMarkup(markup: string, profile: MarkupProfile, findings: FindingList, firstTable = 0): number {
  const page = readPage(markup, profile)
  const judged = page.tables.map(judgeTable)
  judged.forEach((j, t) => {
    for (const column of j.columns) findings.addColumn(firstTable + t, null, column)
  })
  const inColumns = judgedParagraphs(page.tables, judged, firstTable)
  for (const p of page.paragraphs) {
    if (inColumns.has(p)) continue
    const [now, before] = viewsOf(p)
    for (const hit of findInText(joined(now!), profile)) findings.addValue(hit.kind, () => null)
    // of the text before the changes, only what is not in the text now
    if (before) for (const hit of hitsIn(before, profile)) if (hit.pieces.some((x) => x.change === 'gone')) findings.addValue(hit.kind, () => null)
  }
  return page.tables.length
}

/** The values in the text of `pieces`, each with the pieces it stands in. */
function hitsIn(pieces: readonly Piece[], profile: MarkupProfile): Array<{ kind: PersonalDataKind; pieces: Piece[] }> {
  return findInText(joined(pieces), profile).map((h) => {
    let at = 0
    return {
      kind: h.kind,
      pieces: pieces.filter((x) => {
        const from = at
        at += x.text.length
        return from < h.end && at > h.start
      }),
    }
  })
}

/** The most words a hidden value is looked for with inside a longer text. */
const VALUE_WORDS = 8

/** What was hidden: how many of each kind, and the hidden values themselves (in memory only, for `hideLoose`). */
export class Hidden {
  readonly counts = new Map<PersonalDataKind, number>()
  readonly values = new Map<string, PersonalDataKind>()

  add(kind: PersonalDataKind, value: string): void {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1)
    const v = value.trim()
    // `1` or `no` in a judged column is no value to look for elsewhere
    if (v.length >= 5) this.values.set(v, kind)
  }

  /** Whether `text` holds a hidden value, as a whole or as some of its words. */
  mentionedIn(text: string): boolean {
    if (text.length < 5 || this.values.size === 0) return false
    if (this.values.has(text.trim())) return true
    const words = [...text.matchAll(/[^\s,;:"'()]+/g)]
    for (let from = 0; from < words.length; from++) {
      for (let to = from; to < Math.min(words.length, from + VALUE_WORDS); to++) {
        const last = words[to]!
        if (this.values.has(text.slice(words[from]!.index, last.index + last[0].length))) return true
      }
    }
    return false
  }

  byKind(): Partial<Record<PersonalDataKind, number>> {
    return Object.fromEntries(this.counts) as Partial<Record<PersonalDataKind, number>>
  }
}

/** `markup` with the chosen values hidden. */
export function hideInMarkup(markup: string, profile: MarkupProfile, choice: HideChoice, hidden: Hidden, firstTable = 0): { markup: string; tables: number } {
  const page = readPage(markup, profile)
  const inColumns = judgedParagraphs(page.tables, page.tables.map(judgeTable), firstTable)
  const edits: Array<{ at: number; end: number; text: string }> = []
  const write = (piece: Piece, text: string) => {
    if (piece.start < 0 || text === piece.text) return
    if (profile.preserveSpaces && piece.tagStart >= 0 && text !== text.trim()) {
      const open = markup.lastIndexOf('<', piece.tagStart - 1)
      if (!markup.slice(open, piece.tagStart).includes('xml:space')) edits.push({ at: piece.tagStart - 1, end: piece.tagStart - 1, text: ' xml:space="preserve"' })
    }
    edits.push({ at: piece.start, end: piece.end, text: piece.verbatim ? text : encodeEntities(text) })
  }
  for (const p of page.paragraphs) {
    const text = textOf(p)
    const column = inColumns.get(p)
    if (column && choice.leaveOut.has(column.column)) {
      if (text.trim() !== '') hidden.add(column.kind, text)
      for (const piece of p.pieces) write(piece, '')
      continue
    }
    if (column && choice.kinds.has(column.kind)) {
      if (text.trim() === '') continue
      hidden.add(column.kind, text)
      let marked = false
      for (const piece of p.pieces) {
        if (piece.start < 0) continue
        write(piece, marked ? '' : PERSONAL_DATA_MARKERS[column.kind])
        marked = true
      }
      continue
    }
    const next = new Map<Piece, string>()
    for (const view of viewsOf(p)) {
      // what the first text lost, the second one does not hold any more
      const pieces = view.map((piece) => ({ ...piece, text: next.get(piece) ?? piece.text }))
      const all = joined(pieces)
      const hits = findInText(all, profile).filter((h) => choice.kinds.has(h.kind))
      if (hits.length === 0) continue
      let from = 0
      pieces.forEach((piece, i) => {
        const to = from + piece.text.length
        let out = ''
        let at = from
        for (const h of hits) {
          if (h.end <= from || h.start >= to) continue
          out += piece.text.slice(at - from, Math.max(h.start, from) - from)
          // the marker stands in the piece where the value starts
          if (h.start >= from) out += PERSONAL_DATA_MARKERS[h.kind]
          at = Math.min(h.end, to)
        }
        next.set(view[i]!, out + piece.text.slice(at - from))
        from = to
      })
      for (const h of hits) hidden.add(h.kind, all.slice(h.start, h.end))
    }
    for (const [piece, words] of next) write(piece, words)
  }
  return { markup: applyEdits(markup, edits), tables: page.tables.length }
}

export function applyEdits(text: string, edits: Array<{ at: number; end: number; text: string }>): string {
  if (edits.length === 0) return text
  edits.sort((a, b) => a.at - b.at || a.end - b.end)
  const parts: string[] = []
  let at = 0
  for (const e of edits) {
    parts.push(text.slice(at, e.at), e.text)
    at = e.end
  }
  parts.push(text.slice(at))
  return parts.join('')
}

/** Attributes that hold an address of the web: a marker with spaces would break them. */
const ADDRESS_ATTRIBUTE = /^(?:target|href|src|action|xlink:href|r:href)$/i
/** Kinds looked for in an attribute: their shape is their own, where an attribute is full of numbers. */
const LOOSE_KINDS: ReadonlySet<PersonalDataKind> = new Set(['email', 'iban', 'card'])

/** `markup` whose texts and attributes no longer hold a hidden value. `unique` numbers the markers (a pivot table's list holds no two equal items). */
export function hideLoose(markup: string, choice: HideChoice, hidden: Hidden, opts: { ignoreCase?: boolean; raw?: ReadonlySet<string>; texts?: boolean; unique?: boolean } = {}): string {
  const edits: Array<{ at: number; end: number; text: string }> = []
  let numbered = 0
  const without = (value: string, kinds: (kind: PersonalDataKind) => boolean, marker: (kind: PersonalDataKind) => string): string => {
    const kind = hidden.values.get(value.trim())
    if (kind) return marker(kind)
    if (value.length < 5 || !/[@\d]/.test(value)) return value
    let out = ''
    let at = 0
    for (const h of findInText(value)) {
      if (!choice.kinds.has(h.kind) || !kinds(h.kind)) continue
      out += value.slice(at, h.start) + marker(h.kind)
      at = h.end
    }
    return at === 0 ? value : out + value.slice(at)
  }
  const marked = (kind: PersonalDataKind) => (opts.unique ? `${PERSONAL_DATA_MARKERS[kind]} ${++numbered}` : PERSONAL_DATA_MARKERS[kind])
  readMarkup(
    markup,
    {
      tag(tag) {
        if (tag.closing) return
        const text = markup.slice(tag.start, tag.end)
        if (!text.includes('=')) return
        ATTRIBUTE.lastIndex = 0
        for (let m = ATTRIBUTE.exec(text); m; m = ATTRIBUTE.exec(text)) {
          const raw = m[3] ?? m[4] ?? ''
          if (raw.length < 5) continue
          const value = decodeEntities(raw)
          // a number or a date of a pivot table's memory stays one
          const typed = tag.name === 'n' ? '0' : tag.name === 'd' ? '1900-01-01T00:00:00' : null
          const next = ADDRESS_ATTRIBUTE.test(m[1]!)
            ? hiddenAddress(value, choice.kinds.has('phone'), (v) => without(v, (k) => LOOSE_KINDS.has(k), () => 'hidden'))
            : without(value, (k) => LOOSE_KINDS.has(k), (k) => typed ?? marked(k))
          if (next === value) continue
          const at = tag.start + m.index + m[0].length - 1 - raw.length
          edits.push({ at, end: at + raw.length, text: encodeEntities(next).replaceAll("'", '&#39;') })
        }
      },
      text(start, end, kind) {
        if (opts.texts === false || end - start < 5) return
        const raw = markup.slice(start, end)
        const value = kind === 'text' ? decodeEntities(raw) : raw
        const next = without(value, () => true, marked)
        if (next !== value) edits.push({ at: start, end, text: kind === 'text' ? encodeEntities(next) : next })
      },
    },
    { ignoreCase: opts.ignoreCase ?? false, raw: opts.raw ?? new Set() },
  )
  return applyEdits(markup, edits)
}

/** An address without hidden values: `mailto:` and `tel:` addresses, and `%40` for the `@`. */
function hiddenAddress(value: string, phones: boolean, without: (value: string) => string): string {
  let plain = value
  try {
    if (value.includes('%')) plain = decodeURIComponent(value)
  } catch {
    // not an encoded address
  }
  if (phones && /^tel:/i.test(plain)) return 'tel:hidden'
  const next = without(plain)
  return next === plain ? value : next.replace(/[\s[\]]/g, '')
}
