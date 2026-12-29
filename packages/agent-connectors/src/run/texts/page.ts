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

/** Links keep where they lead, because a page can show another address than the one behind it. */
export function textOfPage(html: string): string {
  const parts: string[] = []
  let link: { to: string; from: number } | null = null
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
  return withoutNames(parts.join('')).split('\n').map((line) => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
