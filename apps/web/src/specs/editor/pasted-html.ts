/**
 * What ProseMirror's reading of pasted HTML would lose, put into its text first (EDT-5), on the clipboard's string:
 *
 * - **Raised and lowered text** (`m<sup>2</sup>`, `H<sub>2</sub>O`, Google Docs' styles for them): the schema has no mark for it, so
 *   10⁶ would paste as 106. Digits and signs become Unicode's (`m²`, `10⁶`, `H₂O`), anything else keeps `^` or `_`
 *   before it (`x_max`). An ordinal (`5th`), a trademark sign and a footnote mark in brackets stay as they are.
 * - **The lists of Word**, which are paragraphs with a style and a typed bullet or number: lists, one in the other as
 *   their levels say. A heading's own number stays its text, and links to the anchors of the Word file go.
 * - **The boxes of a task list** (GitHub, Google Docs, Confluence): `[x]` and `[ ]` before the item's text, as Markdown
 *   has them.
 * - **An emoji drawn as a picture** (GitHub, Slack, Teams): its character, from the picture's alternative text.
 * - **The line of a folded section** (`<summary>`): a paragraph of its own, not run together with what it folds.
 *
 * And what else a paste asks of its HTML: whether it holds text (`htmlHasText`), and how many pictures of it are only
 * addresses the editor cannot read (`picturesLeftOut`).
 */

const RAISED: Readonly<Record<string, string>> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' }
const LOWERED: Readonly<Record<string, string>> = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎' }

/** Raised text that means the same on the line: ordinals, trademark signs, a footnote mark in brackets, a character already raised. */
const SAME_ON_THE_LINE = /^(?:st|nd|rd|th|er|re|e|ème|eme|o|a|º|ª|°|®|©|™|TM|SM|\[[^\]]*\]|[\u00b9\u00b2\u00b3\u2070-\u209c]+)$/iu

const TAGS = /<[^>]*>/g

/** The characters of an HTML text: tags out, the few entities that matter here read. */
function textOf(html: string): string {
  return html.replace(TAGS, '').replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').replace(/&minus;|&#8722;/gi, '−')
}

/** Raised or lowered `content` as text of the line, or `whole` (its tag included) where that says the same already. */
function shifted(whole: string, content: string, characters: Readonly<Record<string, string>>, sign: '^' | '_'): string {
  const text = textOf(content).trim()
  if (!text || (sign === '^' && SAME_ON_THE_LINE.test(text))) return whole
  const letters = [...text]
  if (letters.every(letter => characters[letter] !== undefined)) return letters.map(letter => characters[letter]).join('')
  // an address in it (a footnote's) or several words: not a power or an index
  if (/<a\b/i.test(content) || /\s/.test(text)) return whole
  return `${sign}${content}`
}

const attributes = `(?:"[^"]*"|'[^']*'|[^>"'])*`

/** Word's typed bullet or number of a list paragraph, between its conditional comments or in its "Ignore" span. */
const WORD_MARKER = /<!(?:--)?\[if !supportLists\](?:--)?>([\s\S]*?)<!(?:--)?\[endif\](?:--)?>/i
const WORD_LIST = /\bmso-list:\s*l\d+\s+level(\d)\b/i
const WORD_PARAGRAPH = new RegExp(`<(p|h[1-6])\\b(${attributes})>([\\s\\S]*?)</\\1>`, 'gi')

interface WordItem {
  level: number
  /** The number it starts with, or null for a bullet. */
  number: number | null
  html: string
}

/** The items from `from` at `level` or deeper as lists, and where the next one is. */
function wordList(items: readonly WordItem[], from: number, level: number): { html: string; next: number } {
  let html = ''
  let at = from
  while (at < items.length && items[at]!.level >= level) {
    const first = items[at]!
    const tag = first.number === null ? 'ul' : 'ol'
    html += first.number !== null && first.number !== 1 ? `<ol start="${first.number}">` : `<${tag}>`
    while (at < items.length && items[at]!.level >= level && (items[at]!.level > level || (items[at]!.number === null) === (first.number === null))) {
      html += `<li><p>${items[at]!.html}</p>`
      at += 1
      if (at < items.length && items[at]!.level > level) {
        const inner = wordList(items, at, items[at]!.level)
        html += inner.html
        at = inner.next
      }
      html += '</li>'
    }
    html += `</${tag}>`
  }
  return { html, next: at }
}

/** Word's list paragraphs as lists; see the file's comment. */
function wordLists(html: string): string {
  let read = ''
  let end = 0
  let items: WordItem[] = []
  const flush = () => {
    for (let at = 0; at < items.length; ) {
      const list = wordList(items, at, items[at]!.level)
      read += list.html
      at = list.next
    }
    items = []
  }
  for (const match of html.matchAll(WORD_PARAGRAPH)) {
    const [whole, tag, attrs, content] = match as unknown as [string, string, string, string]
    const level = WORD_LIST.exec(attrs)?.[1]
    if (level === undefined) continue
    const marker = textOf(WORD_MARKER.exec(content)?.[1] ?? '').replace(/\s+/g, ' ').trim()
    const text = content.replace(WORD_MARKER, '')
    const between = html.slice(end, match.index)
    if (/\S/.test(between.replace(/<!--[\s\S]*?-->/g, ''))) {
      flush()
      read += between
    }
    end = match.index + whole.length
    if (tag.toLowerCase() !== 'p') {
      flush()
      read += `<${tag}>${marker ? `${marker} ` : ''}${text}</${tag}>`
      continue
    }
    // "1.", "2)", "a.", "iv." and "1.2" are numbers; "o" is the bullet of Word's second level
    const number = /^\(?(?:(\d+)|[a-z]{1,5})[.)]|^\d+(?:\.\d+)+$/i.exec(marker)
    items.push({ level: Number(level), number: number ? Number(number[1] ?? 1) || 1 : null, html: text })
  }
  flush()
  return (read + html.slice(end)).replace(new RegExp(`<a\\b(?=${attributes}\\shref\\s*=\\s*["']?#_)${attributes}>([\\s\\S]*?)</a>`, 'gi'), '$1')
}

/** Google Docs writes raised and lowered text as a style. */
const SHIFTED_SPAN = new RegExp(`<span\\b(${attributes})>([^<]*)</span>`, 'gi')

const EMOJI_ALT = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\u{1f1e6}-\u{1f1ff}]*$|^[\u{1f1e6}-\u{1f1ff}]{2}$/u
const IMG = /<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi

function attributeOf(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i').exec(tag)
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : ''
}

/** The pasted HTML with what the schema cannot hold written as text; see the file's comment. */
export function readablePaste(html: string): string {
  if (!html.includes('<')) return html
  let read = html
  if (/mso-list:/i.test(read)) read = wordLists(read)
  if (/vertical-align:\s*su/i.test(read)) {
    read = read.replace(SHIFTED_SPAN, (whole, attrs: string, content: string) => {
      const to = /\bvertical-align:\s*(super|sub)\b/i.exec(attrs)?.[1]?.toLowerCase()
      return to === undefined ? whole : to === 'super' ? shifted(whole, content, RAISED, '^') : shifted(whole, content, LOWERED, '_')
    })
  }
  if (/<su[pb]\b/i.test(read)) {
    read = read
      .replace(/<sup\b[^>]*>((?:(?!<\/?sup\b)[\s\S])*)<\/sup>/gi, (whole, content: string) => shifted(whole, content, RAISED, '^'))
      .replace(/<sub\b[^>]*>((?:(?!<\/?sub\b)[\s\S])*)<\/sub>/gi, (whole, content: string) => shifted(whole, content, LOWERED, '_'))
  }
  if (/<input\b/i.test(read)) {
    // only in front of an item's text: a box elsewhere on a page is a control, not a task
    read = read.replace(/(<li\b[^>]*>(?:\s|<(?:p|div|span|label)\b[^>]*>)*)<input\b((?:"[^"]*"|'[^']*'|[^>"'])*)>(?:&nbsp;|\s)*/gi, (whole, before: string, attributes: string) =>
      attributeOf(` ${attributes}`, 'type').toLowerCase() === 'checkbox' ? `${before}${/\schecked\b/i.test(attributes) ? '[x]' : '[ ]'} ` : whole,
    )
  }
  if (/\brole=["']?checkbox/i.test(read)) {
    // Google Docs: the item says whether it is ticked, and draws its box as a picture
    read = read.replace(new RegExp(`(<li\\b(?=${attributes}\\brole=["']?checkbox)(${attributes})>)(?:\\s*<img\\b${attributes}>)?((?:\\s*<(?:p|div|span)\\b${attributes}>)*)`, 'gi'), (_whole, item: string, attrs: string, inner: string) => `${item}${inner}${/\baria-checked=["']?true/i.test(attrs) ? '[x]' : '[ ]'} `)
  }
  if (/\binline-task-list\b/i.test(read)) {
    // Confluence: a ticked item has a class, the others have none
    read = read.replace(new RegExp(`(<ul\\b(?=[^>]*\\binline-task-list\\b)${attributes}>)([\\s\\S]*?)(?=</ul>)`, 'gi'), (_whole, list: string, inner: string) => list + inner.replace(new RegExp(`(<li\\b(${attributes})>)`, 'gi'), (_item, item: string, attrs: string) => `${item}${/\bclass\s*=\s*["']?[^"']*\bchecked\b/i.test(attrs) ? '[x]' : '[ ]'} `))
  }
  if (/<img\b/i.test(read)) read = read.replace(IMG, tag => (EMOJI_ALT.test(attributeOf(tag, 'alt')) ? attributeOf(tag, 'alt') : tag))
  if (/<summary\b/i.test(read)) read = read.replace(/<summary\b[^>]*>/gi, '<p>').replace(/<\/summary>/gi, '</p>')
  return read
}

/** Whether HTML holds text, and not only a picture (as "Copy image" puts on the clipboard) or nothing. */
export function htmlHasText(html: string): boolean {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, '')
  return textOf(body).trim() !== ''
}

/**
 * The pictures of pasted HTML that are only an address: of a web page, or of a file on the person's machine (Word, a
 * PDF reader). The editor is not given their bytes. One without an address or of one pixel (a page's counter) is none,
 * nor is one whose address stays in the text (`keep`: a picture of a document).
 */
export function picturesLeftOut(html: string, keep: (src: string) => boolean = () => false): number {
  let count = 0
  for (const [tag] of html.matchAll(IMG)) {
    const src = attributeOf(tag, 'src')
    if (!src || /^data:/i.test(src) || keep(src) || EMOJI_ALT.test(attributeOf(tag, 'alt'))) continue
    if (['width', 'height'].some(side => /^[01](?:px)?$/.test(attributeOf(tag, side)))) continue
    count += 1
  }
  return count
}
