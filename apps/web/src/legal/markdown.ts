/**
 * The Markdown the legal texts (OPS-14) and the guides for administrators (SRC-2, src/guides) are written in, read into
 * blocks that `LegalMarkdown.tsx` draws as React elements: the pages never set HTML (the web app's Trusted Types policy,
 * WEB-10, refuses it), and a text cannot carry a script or a link to `javascript:`.
 *
 * What it reads, and nothing more: headings `##` to `####` (`#` is the page's own title, from the front matter),
 * paragraphs, `-` and `1.` lists (a line indented by two spaces continues the item), tables (`| a | b |` with a
 * `|---|---|` line under the header), `**bold**` (with code or a link in it), `` `code` ``, links `[text](href)` to a page of
 * the app (`/…`, `#…`), `https:` or `mailto:`, code blocks between lines of three backticks, and HTML comments on lines of their own (left out).
 * A guide may show a picture of `docs/specs/assets` too, on a line of its own with words for who cannot see it: `![words](assets/name.webp)`.
 * `markdownProblems` names anything else (a picture elsewhere, raw HTML, another kind of link, a `#` heading, and a code block unless
 * the text may have one), and the build fails on it (build/legal-documents.ts, build/guides.ts).
 */

export type Inline =
  | { type: 'text'; text: string }
  /** `parts`: what stands in the bold text or in the link, where that is more than words: `code`, or a link in bold text. */
  | { type: 'strong'; text: string; parts?: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string; parts?: Inline[] }

export type Block =
  | { type: 'heading'; level: 2 | 3 | 4; id: string; content: Inline[] }
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { type: 'pre'; text: string }
  /** `src`: the picture's place beside the text; the build of the guides puts its address, its width and its height there. */
  | { type: 'image'; alt: string; src: string; width?: number; height?: number }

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

/** The words of a bold text or of a link, and its parts when it is made of more than words. */
function within(text: string): { text: string; parts?: Inline[] } {
  const parts = parseInline(text)
  return parts.every((part) => part.type === 'text') ? { text } : { text: inlineText(parts), parts }
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let at = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index! > at) out.push({ type: 'text', text: text.slice(at, match.index) })
    if (match[1] !== undefined) out.push({ type: 'strong', ...within(match[1]) })
    else if (match[2] !== undefined) out.push({ type: 'code', text: match[2] })
    else out.push({ type: 'link', ...within(match[3]!), href: match[4]! })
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
const FENCE = /^```/
/** A picture of the documentation, alone on its line. The words say what is to be seen. */
const IMAGE = /^!\[([^\]]{10,})\]\((assets\/[a-z0-9-]+\.webp)\)\s*$/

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
    if (FENCE.test(line)) {
      const code: string[] = []
      for (i++; i < lines.length && !FENCE.test(lines[i]!); i++) code.push(lines[i]!)
      i++
      blocks.push({ type: 'pre', text: code.join('\n') })
      continue
    }
    const image = IMAGE.exec(line)
    if (image) {
      blocks.push({ type: 'image', alt: image[1]!, src: image[2]! })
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
    while (i < lines.length && lines[i]!.trim() !== '' && !FENCE.test(lines[i]!) && !IMAGE.test(lines[i]!) && !/^#{1,6}\s/.test(lines[i]!) && !LIST_ITEM.test(lines[i]!) && !(lines[i]!.trimStart().startsWith('|') && isTableRule(lines[i + 1]))) {
      paragraph.push(lines[i]!.trim())
      i++
    }
    blocks.push({ type: 'paragraph', content: parseInline(paragraph.join(' ')) })
  }
  return blocks
}

/** What the pages cannot show as written (see the file comment), as `line n: …`. `code`: code blocks are fine, whatever is in them. `images`: pictures of the documentation are. */
export function markdownProblems(text: string, { code = false, images = false }: { code?: boolean; images?: boolean } = {}): string[] {
  const problems: string[] = []
  let inCode = false
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((line, index) => {
      const at = `line ${index + 1}`
      if (code && FENCE.test(line)) inCode = !inCode
      else if (inCode) return
      if (/^\s*<!--.*-->\s*$/.test(line)) return
      if (/^#\s/.test(line)) problems.push(`${at}: a "#" heading (the page's title comes from the front matter; start at "##")`)
      if (/^#{5,}\s/.test(line)) problems.push(`${at}: a heading below "####"`)
      if (images && IMAGE.test(line)) return
      if (/!\[/.test(line)) problems.push(`${at}: an image${images ? ' (one of assets/ as .webp, alone on its line, with words that say what is to be seen)' : ''}`)
      if (/<\/?[a-z][^>]*>|<!--|-->/i.test(line)) problems.push(`${at}: HTML`)
      if (/^\s*>/.test(line)) problems.push(`${at}: a quote`)
      if (/^\s*```/.test(line) && !(code && FENCE.test(line))) problems.push(`${at}: a code block`)
      for (const link of line.matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)) {
        if (!isSafeHref(link[2]!.trim())) problems.push(`${at}: the link "${link[2]}" (only /…, #…, https: and mailto: links)`)
      }
    })
  if (inCode) problems.push('a code block that does not end')
  return problems
}
