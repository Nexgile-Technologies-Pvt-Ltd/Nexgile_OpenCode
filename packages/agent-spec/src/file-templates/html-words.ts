/**
 * HTML between Markdown. Models write `<br>` in the cells of a table, `<sup>2</sup>`, and `<details>` around a part. Here this becomes what it means, and
 * only words come out: no address is followed, no look and no script is taken over, and a tag that is not known here stays there as it was written.
 */
import type { Letters } from './markdown.ts'

/** What a tag makes of the words between it and its end. */
const LETTERS: Readonly<Record<string, Letters>> = {
  b: { bold: true }, strong: { bold: true }, i: { italic: true }, em: { italic: true }, cite: { italic: true }, u: { underlined: true }, ins: { underlined: true }, s: { struck: true }, del: { struck: true }, strike: { struck: true },
  sup: { up: true }, sub: { down: true }, code: { code: true }, kbd: { code: true }, samp: { code: true }, tt: { code: true },
  // a look that no file here has
  span: {}, font: {}, small: {}, big: {}, mark: {}, center: {}, abbr: {}, p: {}, div: {}, label: {}, a: {},
}

export type TagSays = { is: 'nothing' } | { is: 'break' } | { is: 'picture' } | { is: 'begin' | 'end'; name: string; letters: Letters }

const COMMENT = /^<!--[\s\S]*-->$/
const TAG = /^<(\/?)([a-z][a-z0-9]*)(?:\s[^<>]*|\/)?>$/i

/** Null: it is a text like every other one. */
export function saysTag(raw: string): TagSays | null {
  const text = raw.trim()
  if (COMMENT.test(text)) return { is: 'nothing' }
  const [, end, tag] = TAG.exec(text) ?? []
  const name = tag?.toLowerCase()
  if (name === undefined) return null
  if (name === 'br') return { is: 'break' }
  if (name === 'wbr') return { is: 'nothing' }
  if (name === 'img') return { is: 'picture' }
  return Object.hasOwn(LETTERS, name) ? { is: end ? 'end' : 'begin', name, letters: LETTERS[name]! } : null
}

/** Which beginnings and ends belong together, by their places. One that has no other half stays what somebody has typed. */
export function pairsOfTags(tags: ReadonlyArray<TagSays | null>): Set<number> {
  const pairs = new Set<number>()
  const open: Array<{ at: number; name: string }> = []
  const waiting = new Map<string, number>()
  const close = (): { at: number; name: string } => {
    const one = open.pop()!
    waiting.set(one.name, waiting.get(one.name)! - 1)
    return one
  }
  for (const [at, tag] of tags.entries()) {
    if (tag?.is === 'begin') {
      open.push({ at, name: tag.name })
      waiting.set(tag.name, (waiting.get(tag.name) ?? 0) + 1)
    } else if (tag?.is === 'end' && (waiting.get(tag.name) ?? 0) > 0) {
      let one = close()
      while (one.name !== tag.name) one = close()
      pairs.add(one.at).add(at)
    }
  }
  return pairs
}

const ALL_TAGS = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*|\/)?>/gi
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'center', 'figure', 'figcaption', 'details', 'blockquote', 'address', 'dl', 'dd', 'tbody', 'thead', 'tfoot', 'colgroup', 'caption'])
/** What a list or a table may be made of, so that a text with a `<` does not get lost in one. */
const MOST_COLUMNS = 100

function withoutComments(html: string): string {
  let [words, at] = ['', 0]
  for (let from = html.indexOf('<!--'); from >= 0; from = html.indexOf('<!--', at)) {
    const end = html.indexOf('-->', from + 4)
    if (end < 0) break
    words += html.slice(at, from)
    at = end + 3
  }
  return words + html.slice(at)
}

/** So many lists stand in each other. What lies deeper stands at the last of them. */
const MOST_LISTS = 20

/** What `<pre>` holds. Null: this is none. */
export function codeInHtml(html: string): string | null {
  const [, code] = /^\s*<pre\b[^<>]*>([\s\S]*?)<\/pre>\s*$/i.exec(html) ?? []
  return code === undefined ? null : withoutEntities(code.replace(/<\/?[a-z][^<>]*>/gi, '')).replace(/^\n|\s+$/g, '')
}

/** A block of HTML as Markdown, which is read again after that. Null: there is nothing in it that is known here. */
export function markdownOfHtml(typed: string): string | null {
  const html = withoutComments(typed)
  let out = ''
  let isKnown = html !== typed
  const lists: Array<{ isNumbered: boolean; count: number }> = []
  /** The rows of the table that is open, and the cell in which the words go. */
  let table: string[][] | null = null
  let span = 1
  const put = (text: string): void => {
    const row = table?.at(-1)
    if (!table) out += text
    else if (row && row.length > 0) row[row.length - 1] += text
  }
  const block = (): void => put(table ? ' ' : lists.length > 0 ? ' ' : '\n\n')
  const words = (text: string): void => put(text.replace(/\s+/g, ' ').replace(/\|/g, table ? '\\|' : '|'))

  let at = 0
  for (const { 0: raw, index } of html.matchAll(ALL_TAGS)) {
    words(html.slice(at, index))
    at = index + raw.length
    const [, end, tag] = TAG.exec(raw) ?? []
    const name = tag?.toLowerCase() ?? ''
    const isEnd = end === '/'
    const level = /^h([1-6])$/.exec(name)?.[1]
    if (level) {
      block()
      if (!isEnd && !table && lists.length === 0) put(`${'#'.repeat(Number(level))} `)
    } else if (name === 'summary' || name === 'dt' || name === 'legend') {
      if (!isEnd) block()
      put(isEnd ? '</b>' : '<b>')
      if (isEnd) block()
    }
    else if (name === 'hr') put(table ? ' ' : '\n\n---\n\n')
    else if (name === 'ul' || name === 'ol') {
      if (isEnd) lists.pop()
      else lists.push({ isNumbered: name === 'ol', count: Number(/\sstart\s*=\s*["']?(\d{1,9})/i.exec(raw)?.[1] ?? 1) })
      if (lists.length === (isEnd ? 0 : 1)) put(table ? ' ' : '\n\n')
    } else if (name === 'li') {
      const list = lists.at(-1)
      if (!isEnd) put(table ? '<br>• ' : `\n${'    '.repeat(Math.min(MOST_LISTS, Math.max(0, lists.length - 1)))}${list?.isNumbered ? `${list.count++}.` : '-'} `)
    } else if (name === 'table') {
      if (!isEnd) table ??= []
      else if (table) {
        const rows = table.filter((row) => row.length > 0)
        table = null
        out += tableOf(rows)
      }
    } else if (name === 'tr' && table) {
      if (!isEnd) table.push([])
    } else if ((name === 'td' || name === 'th') && table) {
      if (isEnd) for (; span > 1; span--) table.at(-1)?.push('')
      else {
        if (table.length === 0) table.push([])
        span = Math.min(MOST_COLUMNS, Number(/\scolspan\s*=\s*["']?(\d{1,4})/i.exec(raw)?.[1] ?? 1))
        table.at(-1)!.push('')
      }
    } else if (BLOCKS.has(name)) block()
    else {
      // what stands between words is read with the words, and a tag that nobody knows stays there
      put(raw)
      if (saysTag(raw) === null) continue
    }
    isKnown = true
  }
  words(html.slice(at))
  if (table) out += tableOf(table)
  if (!isKnown) return null
  // a line that holds only room, and new lines at the edge of a paragraph, are nothing that somebody sees
  return out.replace(/(?:^|(?<=\n))[ \t]*(?:<br\s*\/?>[ \t]*)+(?=\n|$)/gi, '').replace(/(?<![ \t])[ \t]+$/gm, '').replace(/^ (?=\S)/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}

function tableOf(rows: readonly (readonly string[])[]): string {
  const columns = Math.min(MOST_COLUMNS, Math.max(0, ...rows.map((row) => row.length)))
  if (columns === 0) return ''
  const line = (row: readonly string[]) => `| ${Array.from({ length: columns }, (_, at) => (row[at] ?? '').replace(/\s*\n\s*/g, ' ').trim()).join(' | ')} |`
  const [head, ...others] = rows
  return `\n\n${[line(head!), `|${' --- |'.repeat(columns)}`, ...others.map(line)].join('\n')}\n\n`
}

/** The address of a link or the words of a picture, where a tag names them. */
export const attributeOfTag = (raw: string, name: 'href' | 'alt' | 'src'): string | null => {
  const [, double, single, bare] = new RegExp(String.raw`\s${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))`, 'i').exec(raw) ?? []
  return double ?? single ?? bare ?? null
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', shy: '\u00ad', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', prime: '′', Prime: '″',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', deg: '°', ordm: 'º', ordf: 'ª', dagger: '†', Dagger: '‡', permil: '‰', numero: '№', check: '✓', cross: '✗', star: '☆',
  euro: '€', pound: '£', yen: '¥', cent: '¢', curren: '¤', times: '×', divide: '÷', plusmn: '±', minus: '−', frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³', micro: 'µ', infin: '∞', asymp: '≈', ne: '≠', le: '≤', ge: '≥', sum: '∑', radic: '√', fnof: 'ƒ',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', rArr: '⇒', hArr: '⇔',
  Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß', Euml: 'Ë', euml: 'ë', Iuml: 'Ï', iuml: 'ï', yuml: 'ÿ',
  Agrave: 'À', agrave: 'à', Aacute: 'Á', aacute: 'á', Acirc: 'Â', acirc: 'â', Atilde: 'Ã', atilde: 'ã', Aring: 'Å', aring: 'å', AElig: 'Æ', aelig: 'æ', OElig: 'Œ', oelig: 'œ', Ccedil: 'Ç', ccedil: 'ç',
  Egrave: 'È', egrave: 'è', Eacute: 'É', eacute: 'é', Ecirc: 'Ê', ecirc: 'ê', Igrave: 'Ì', igrave: 'ì', Iacute: 'Í', iacute: 'í', Icirc: 'Î', icirc: 'î', Ntilde: 'Ñ', ntilde: 'ñ',
  Ograve: 'Ò', ograve: 'ò', Oacute: 'Ó', oacute: 'ó', Ocirc: 'Ô', ocirc: 'ô', Otilde: 'Õ', otilde: 'õ', Oslash: 'Ø', oslash: 'ø', Ugrave: 'Ù', ugrave: 'ù', Uacute: 'Ú', uacute: 'ú', Ucirc: 'Û', ucirc: 'û', Scaron: 'Š', scaron: 'š', Zcaron: 'Ž', zcaron: 'ž', iexcl: '¡', iquest: '¿',
}
/** `&copy;` and `&#8364;` as the letters that they stand for. */
export const withoutEntities = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z][a-z0-9]{1,8}));/gi, (raw, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name) ? NAMED[name]! : raw
    const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hex!, 16)
    // signs that no file may hold, and halves of a letter
    return code < 32 && code !== 9 && code !== 10 ? '' : code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code)
  })
