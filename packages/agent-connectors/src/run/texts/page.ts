/**
 * What a person reads on a page of HTML, such as the text of a mail. Whoever writes a mail writes this page, so it goes through once from its first
 * sign to its last: no page can make it slow, whatever is missing in it.
 */
const SIGN_NAMES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', copy: '©', reg: '®' }
export const withoutNames = (text: string): string => text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|\w{2,8});/gi, (all, name: string) => {
  if (!name.startsWith('#')) return Object.hasOwn(SIGN_NAMES, name) ? SIGN_NAMES[name]! : all
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all
})

/** Nobody reads what is in these. */
const UNREAD = new Set(['style', 'script', 'head', 'title'])
const ENDS_LINE = new Set(['p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table'])
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i

/** How mail programs mark the old mail in an answer: a part of its own, or a line from which on everything is older. */
const QUOTES: ReadonlyArray<[tag: string, mark: RegExp]> = [
  // not every "blockquote": Gmail moves a part of a letter to the right with one
  ['blockquote', /\b(?:type\s*=\s*["']?cite|class\s*=\s*["'][^"']*(?:quote|cite)|cite\s*=|style\s*=\s*["'][^"']*border-left)/i],
  ['div', /\b(?:class\s*=\s*["'][^"']*(?:yahoo_quoted|zmail_extra|moz-forward-container|protonmail_quote|tutanota_quote)|name\s*=\s*["']?quote\b)/i],
]
/** Outlook for a browser, a phone and a computer. The last one draws a line above who wrote the old mail. */
const OLDER_BEGINS = /\bid\s*=\s*["']?(?:x_)*(?:divRplyFwdMsg|appendonsend|mail-editor-reference-message-container|OLK_SRC_BODY_SECTION)\b|\bstyle\s*=\s*["'][^"']*border-top:\s*solid\s+#(?:E1E1E1|B5C4DF)/i
/** What `splitMail` of @nexgile/agent-spec reads as the begin of an older mail. */
const OLDER = '-----Original Message-----'

const linesOf = (parts: readonly string[]): string => withoutNames(parts.join('')).split('\n').map((line) => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()

/** Which parts of a page are an older mail. */
class Quotes {
  /** The open ones, the outermost first. `inside`: parts of the same name that are open in it. */
  private readonly open: Array<{ name: string; inside: number }> = []
  /** From this part of the text on, so many quotes stand around it. */
  private readonly from: Array<{ at: number; depth: number }> = [{ at: 0, depth: 0 }]
  /** Once is enough: everything below is older. Outlook writes two marks one after the other. */
  private isOlder = false

  tag(name: string, tag: string, isEnd: boolean, parts: string[]): void {
    const last = this.open.at(-1)
    if (isEnd) {
      if (last?.name !== name) return
      if (last.inside > 0) last.inside--
      else {
        this.open.pop()
        this.from.push({ at: parts.length, depth: this.open.length })
      }
      return
    }
    if (QUOTES.some(([of, mark]) => of === name && mark.test(tag))) {
      this.open.push({ name, inside: 0 })
      this.from.push({ at: parts.length, depth: this.open.length })
      return
    }
    if (last?.name === name) last.inside++
    if (!this.isOlder && this.open.length === 0 && OLDER_BEGINS.test(tag)) {
      this.isOlder = true
      parts.push(`\n${OLDER}\n`)
    }
  }

  written(parts: readonly string[]): string {
    const texts = this.from.map(({ at, depth }, index) => {
      const text = linesOf(parts.slice(at, this.from[index + 1]?.at))
      return depth === 0 || text === '' ? text : text.split('\n').map((line) => `${'> '.repeat(depth)}${line}`.trimEnd()).join('\n')
    })
    return texts.filter((text) => text !== '').join('\n\n')
  }
}

/**
 * Links keep where they lead, because a page can show another address than the one behind it. `marksOlder`: the old mail in an answer is marked as in
 * a mail without a page, with "> " before its lines or with a line above it.
 */
export function textOfPage(html: string, { marksOlder = false }: { marksOlder?: boolean } = {}): string {
  const parts: string[] = []
  let link: { to: string; from: number } | null = null
  const quotes = marksOlder ? new Quotes() : null
  for (let at = 0; at < html.length; ) {
    const begin = html.indexOf('<', at)
    if (begin !== at) parts.push((begin < 0 ? html.slice(at) : html.slice(at, begin)).replace(/[ \t\r\n]+/g, ' '))
    if (begin < 0) break
    if (html.startsWith('<!--', begin)) {
      const end = html.indexOf('-->', begin + 4)
      if (end < 0) break
      at = end + 3
      continue
    }
    const end = html.indexOf('>', begin)
    // no tag has an end any more, so the rest is text
    if (end < 0) {
      parts.push(html.slice(begin).replace(/[ \t\r\n]+/g, ' '))
      break
    }
    const tag = html.slice(begin + 1, end)
    const [, slash = '', written = ''] = /^(\/?)([a-z][a-z\d]*)/i.exec(tag) ?? []
    const [isEnd, name] = [slash !== '', written.toLowerCase()]
    at = end + 1
    quotes?.tag(name, tag, isEnd, parts)
    if (!isEnd && UNREAD.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'gi')
      close.lastIndex = at
      if (close.exec(html) === null) break
      at = close.lastIndex
    } else if (name === 'br' || (isEnd && ENDS_LINE.has(name))) parts.push('\n')
    else if (isEnd && (name === 'td' || name === 'th')) parts.push('\t')
    else if (name === 'a' && !isEnd) {
      const [, one, other] = HREF.exec(tag) ?? []
      const to = withoutNames((one ?? other ?? '').trim())
      link = /^https?:/i.test(to) ? { to, from: parts.length } : null
    } else if (name === 'a' && link !== null) {
      if (withoutNames(parts.slice(link.from).join('')).trim() !== link.to) parts.push(` (${link.to})`)
      link = null
    }
  }
  return quotes?.written(parts) ?? linesOf(parts)
}
