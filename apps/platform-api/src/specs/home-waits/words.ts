/** The words of a comment as one line, of the list "Waits for you" (SHL-3) and of the reasons on a skill's page (LRN-2): without its Markdown, cut at a word. */

/** `@[Olivia Owner](user:…)` → `@Olivia Owner`. */
const MENTION = /@\[((?:(?!@\[)[^\]])*)\]\(user:[^()]*\)/g
const LINK = /!?\[([^[\]]*)\]\((?:(?!\]\()[^)])*\)/g
/** What begins a line: a heading, a quote, a point of a list, a box to tick. */
const LINE_START = /^\s*(?:>\s?|#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+)+/
const EMPHASIS = /(^|[\s("'])([*_]{1,3}|~~)(?=\S)(.+?)(?<=\S)\2(?=$|[\s.,;:!?)"'])/g

export function firstLine(markdown: string, max: number): string {
  const lines = markdown.replace(/^```.*$/gm, '').split('\n')
  // what somebody quotes is what the other one said, so their own words come first
  const own = [...lines.filter((l) => !/^\s*>/.test(l)), ...lines]
  // what is cut off below needs no look for its marks, and a comment has lines of 50,000 signs
  const line = (own.map((l) => l.replace(LINE_START, '').trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '').slice(0, max + 2_000)
  const plain = line
    .replace(MENTION, '@$1')
    .replace(LINK, '$1')
    .replace(EMPHASIS, '$1$3')
    .replace(/`+/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return cut(plain, max)
}

/** At most `max` characters, cut at a word when there is one, with "…". */
export function cut(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  const room = chars.slice(0, max - 1).join('')
  const at = room.lastIndexOf(' ')
  return `${(at > max / 2 ? room.slice(0, at) : room).trimEnd()}…`
}
