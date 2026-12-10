/**
 * The Markdown the legal texts are written in (OPS-14), read into blocks that `LegalMarkdown.tsx` draws as React
 * elements: the pages never set HTML (the web app's Trusted Types policy, WEB-10, refuses it), and a text cannot carry
 * a script or a link to `javascript:`.
 *
 * What it reads, and nothing more: headings `##` to `####` (`#` is the page's own title, from the front matter),
 * paragraphs, `-` and `1.` lists (a line indented by two spaces continues the item), tables (`| a | b |` with a
 * `|---|---|` line under the header), `**bold**`, `` `code` ``, links `[text](href)` to a page of the app (`/…`, `#…`),
 * `https:` or `mailto:`, and HTML comments on lines of their own (left out). `markdownProblems` names anything else
 * (an image, raw HTML, another kind of link, a `#` heading), and the build fails on it (build/legal-documents.ts).
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string }

export type Block =
  | { type: 'heading'; level: 2 | 3 | 4; id: string; content: Inline[] }
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }

/** A link target the pages may have. */
export function isSafeHref(href: string): boolean {
  if (/^\/(?!\/)/.test(href) || href.startsWith('#')) return true
  return /^https:\/\/[^\s/]+/i.test(href) || /^mailto:[^\s]+@[^\s]+$/i.test(href)
}

/** The id of a heading: its words, lower case, joined with `-`. */
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*[\]()]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let at = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index! > at) out.push({ type: 'text', text: text.slice(at, match.index) })
    if (match[1] !== undefined) out.push({ type: 'strong', text: match[1] })
    else if (match[2] !== undefined) out.push({ type: 'code', text: match[2] })
    else out.push({ type: 'link', text: match[3]!, href: match[4]! })
    at = match.index! + match[0].length
  }
  if (at < text.length) out.push({ type: 'text', text: text.slice(at) })
  return out
}

export const inlineText = (content: Inline[]): string => content.map((part) => part.text).join('')

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())

const isTableRule = (line: string | undefined): boolean => line !== undefined && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)
const LIST_ITEM = /^(?:([-*])|(\d+)\.)\s+(.*)$/

/** The blocks of a text (the body, without its front matter). */
export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (line.trim() === '' || /^\s*<!--.*-->\s*$/.test(line)) {
      i++
      continue
    }
    const heading = /^(#{2,4})\s+(.*)$/.exec(line)
    if (heading) {
      const content = parseInline(heading[2]!.trim())
      blocks.push({ type: 'heading', level: heading[1]!.length as 2 | 3 | 4, id: headingId(inlineText(content)), content })
      i++
      continue
    }
    if (line.trimStart().startsWith('|') && isTableRule(lines[i + 1])) {
      const head = cells(line).map(parseInline)
      const rows: Inline[][][] = []
      i += 2
      while (i < lines.length && lines[i]!.trimStart().startsWith('|')) rows.push(cells(lines[i++]!).map(parseInline))
      blocks.push({ type: 'table', head, rows })
      continue
    }
    const item = LIST_ITEM.exec(line)
    if (item) {
      const ordered = item[2] !== undefined
      const items: string[] = []
      while (i < lines.length) {
        const next = LIST_ITEM.exec(lines[i]!)
        if (next && (next[2] !== undefined) === ordered) {
          items.push(next[3]!)
          i++
        } else if (items.length > 0 && /^\s{2,}\S/.test(lines[i]!)) {
          items[items.length - 1] += ` ${lines[i]!.trim()}`
          i++
        } else break
      }
      blocks.push({ type: 'list', ordered, items: items.map((t) => parseInline(t.trim())) })
      continue
    }
    const paragraph: string[] = []
    while (i < lines.length && lines[i]!.trim() !== '' && !/^#{1,6}\s/.test(lines[i]!) && !LIST_ITEM.test(lines[i]!) && !(lines[i]!.trimStart().startsWith('|') && isTableRule(lines[i + 1]))) {
      paragraph.push(lines[i]!.trim())
      i++
    }
    blocks.push({ type: 'paragraph', content: parseInline(paragraph.join(' ')) })
  }
  return blocks
}

/** What the pages cannot show as written (see the file comment), as `line n: …`. */
export function markdownProblems(text: string): string[] {
  const problems: string[] = []
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((line, index) => {
      const at = `line ${index + 1}`
      if (/^\s*<!--.*-->\s*$/.test(line)) return
      if (/^#\s/.test(line)) problems.push(`${at}: a "#" heading (the page's title comes from the front matter; start at "##")`)
      if (/^#{5,}\s/.test(line)) problems.push(`${at}: a heading below "####"`)
      if (/!\[/.test(line)) problems.push(`${at}: an image`)
      if (/<\/?[a-z][^>]*>|<!--|-->/i.test(line)) problems.push(`${at}: HTML`)
      if (/^\s*>/.test(line)) problems.push(`${at}: a quote`)
      if (/^\s*```/.test(line)) problems.push(`${at}: a code block`)
      for (const link of line.matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)) {
        if (!isSafeHref(link[2]!.trim())) problems.push(`${at}: the link "${link[2]}" (only /…, #…, https: and mailto: links)`)
      }
    })
  return problems
}
