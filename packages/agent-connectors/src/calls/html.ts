/** The text that a person sees where a system writes HTML: a mail, a note, an answer to a customer. Nothing of it is ever shown as HTML. */

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', copy: '©', reg: '®', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bdquo: '„', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', middot: '·', bull: '•', times: '×', laquo: '«', raquo: '»', rarr: '→', larr: '←', deg: '°', sect: '§', para: '¶', trade: '™', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', aacute: 'á', acirc: 'â', aring: 'å', Aring: 'Å', ccedil: 'ç', iacute: 'í', ntilde: 'ñ', oacute: 'ó', ocirc: 'ô', oslash: 'ø', uacute: 'ú', aelig: 'æ', frac12: '½', plusmn: '±', shy: '\u00ad', zwnj: '\u200c' }
const LAST_SIGN = 0x10_ffff

/** Once, and never again: "&amp;lt;" is the text "&lt;". */
export const decoded = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (all, number?: string, hex?: string, name?: string) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name) ? NAMED[name]! : all
    const sign = number === undefined ? Number.parseInt(hex!, 16) : Number(number)
    return sign > 0 && sign <= LAST_SIGN && !(sign >= 0xd800 && sign <= 0xdfff) ? String.fromCodePoint(sign) : all
  })

const linesOf = (text: string, between: string): string => text.split('\n').map((line) => line.trim()).join(between)

/** Stands for the edge of a block: however many of them meet, there is one line break. */
const EDGE = '\u0001'

/** What a line is on a page stays a line, a point of a list begins with "- ", and what nobody sees is left out. A text without a tag is one already. */
export function asText(html: string): string {
  if (!/<[A-Za-z!/]/.test(html)) return decoded(html).trim()
  // what a mail says to programs: which HTML it is, and what only Word reads, such as "<![if !supportLists]>"
  const seen = html.replaceAll(EDGE, '').replace(/<!--[^]*?(?:-->|$)/g, '').replace(/<!(?:doctype\b|\[)[^<>]*>|<\?[a-z][^<>]*>/gi, '').replace(/<(style|script|head|title)\b[^<>]*>[^]*?(?:<\/\1\s*>|$)/gi, '')
  // a line break within the HTML is only a space on the page
  const inLines = linesOf(seen, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^<>]*>/gi, `${EDGE}- `)
    .replace(/<\/?(?:p|div|h[1-6]|tr|ul|ol|li|table|blockquote)\b[^<>]*>/gi, EDGE)
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<\/?[A-Za-z][^<>]*>/g, '')
    .replace(new RegExp(` ?(?:${EDGE} ?)+`, 'g'), '\n')
  return linesOf(decoded(inLines), '\n').replace(/\n{3,}/g, '\n\n').trim()
}
