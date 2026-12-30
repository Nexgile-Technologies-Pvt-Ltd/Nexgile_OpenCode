/**
 * The text of a Notion page (SRC-12, #915) as plain Markdown. Notion answers it in "Notion-flavored Markdown" (its
 * `markdown_version` v2): Markdown with tags for what Markdown has not
 * (https://developers.notion.com/guides/data-apis/notion-flavored-markdown). Pure: `notion.ts` asks for the text.
 *
 * - **What stays:** headings, paragraphs, lists, tables, code, quotes, callouts, toggles with what is folded in them, columns
 *   and tabs one below the other, synced blocks where they are shown, equations, and the notes and summary of a meeting.
 * - **What is only named:** a picture, a PDF or another file, with its name; the transcript of a meeting; and whatever
 *   Notion itself did not write down. Each says "not included", so that nobody takes the text for the whole page.
 * - **Links:** a sub-page, a database, a bookmark and an embed are links. The address of an uploaded file is not written:
 *   it is signed, and ends after an hour.
 * - **People** are their initials, as everywhere in what the connectors write. Colours, comments and addresses of mail are
 *   left out.
 *
 * A tag we do not know stays as it is, as text. A tag that is not closed ends with what it is in.
 */
import { decodeEntities } from './entities.ts'
import { cellOf, initialsOf } from './sharepoint-list-text.ts'

/** What of Notion a tag of a page leads to. */
export interface NotionLink {
  /** A `database` has an id of its own; its tables come from it. */
  kind: 'page' | 'database' | 'folder'
  /** A UUID with its dashes. */
  id: string
  title: string
  url: string | null
}

/** What `page` in the address of a page or a database says: the last 32 digits of its path, with the dashes of a UUID. */
export function notionIdOf(address: string): string | null {
  const path = address.split(/[?#]/)[0]!
  const hex = /([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})\/?$/i.exec(path)
  return hex ? hex.slice(1).join('-').toLowerCase() : null
}
/** The block that an address leads to (`…#<id>`). */
export const notionBlockOf = (address: string): string | null => (address.includes('#') ? notionIdOf(address.slice(address.indexOf('#') + 1)) : null)

// ── reading ──────────────────────────────────────────────────────────────────

interface Tag {
  name: string
  attributes: Map<string, string>
  children: Array<string | Tag>
}

/** Every tag of the syntax; anything else in angle brackets is text. */
const TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'quote', 'callout', 'toggle', 'ul', 'ol', 'li', 'todo', 'columns', 'column', 'tabs', 'tab', 'synced-block', 'synced-block-reference', 'mail', 'equation', 'table-of-contents',
  'meeting-notes', 'meeting-notes-section-notes', 'meeting-notes-section-summary', 'meeting-notes-section-transcript', 'image', 'pdf', 'file', 'audio', 'video', 'bookmark', 'embed', 'external_object_instance', 'page', 'folder',
  'database', 'custom-block', 'unknown', 'table', 'colgroup', 'col', 'tr', 'th', 'td', 'b', 'i', 's', 'u', 'code', 'span', 'mention', 'date', 'link-preview', 'br',
])
/** These have nothing in them, however they are written. */
const EMPTY = new Set(['br', 'date', 'link-preview', 'table-of-contents', 'col', 'custom-block', 'unknown'])
/** What is in them is text, and no tag. */
const LITERAL = new Set(['code', 'mention', 'equation'])

const TAG = /^<(\/?)([a-z][a-z0-9_-]*)((?:\s+[a-z][a-z0-9_-]*(?:="[^"]{0,8000}")?)*)\s*(\/?)>/i
const ATTRIBUTE = /([a-z][a-z0-9_-]*)(?:="([^"]*)")?/gi
/** `![caption](address)`; an address may have brackets of its own. */
const PICTURE = /^!\[((?:\\.|[^\]\\]){0,2000})\]\((<[^>]{0,8000}>|(?:[^()\s]|\([^()\s]{0,200}\)){0,8000})(?:\s+"[^"]{0,2000}")?\)/

/** Code in a line ends within this many characters, or was a backtick. */
const INLINE_CODE_MAX = 2_000
/** Code, which is kept as it is, stands in the text as one of these with its number between them. */
const [CODE, END] = ['\uE000', '\uE001']

/** Tags inside each other; what is deeper stands in the last of them. */
const DEPTH_MAX = 50

function parse(text: string, code: string[]): Tag {
  const root: Tag = { name: '', attributes: new Map(), children: [] }
  const open = [root]
  let literal = ''
  let at = 0
  const say = (part: string) => void (literal += part)
  const flush = () => {
    if (literal !== '') open.at(-1)!.children.push(literal)
    literal = ''
  }
  const keep = (part: string) => say(`${CODE}${code.push(part) - 1}${END}`)
  const add = (tag: Tag) => {
    flush()
    open.at(-1)!.children.push(tag)
  }
  while (at < text.length) {
    const next = text.slice(at).search(/[\\`~<!]/)
    if (next < 0) {
      say(text.slice(at))
      break
    }
    say(text.slice(at, at + next))
    at += next
    const rest = text.slice(at)
    if (rest[0] === '\\') {
      say(rest.slice(0, 2))
      at += 2
      continue
    }
    const fence = (at === 0 || /\n[ \t]*$/.test(text.slice(Math.max(0, at - 40), at))) && /^(`{3,}|~{3,})/.exec(rest)?.[1]
    if (fence) {
      const end = new RegExp(`\\n[ \\t]*${fence[0]}{${fence.length},}[ \\t]*(?=\\n|$)`).exec(rest)
      const whole = end ? rest.slice(0, end.index + end[0].length) : rest
      keep(whole)
      at += whole.length
      continue
    }
    if (rest[0] === '`') {
      const run = /^`+/.exec(rest)![0]
      const end = new RegExp(`(?<!\`)${run}(?!\`)`).exec(rest.slice(run.length, INLINE_CODE_MAX))
      const whole = end ? rest.slice(0, run.length + end.index + run.length) : run
      if (end) keep(whole)
      else say(whole)
      at += whole.length
      continue
    }
    const picture = PICTURE.exec(rest)
    if (picture) {
      add({ name: 'image', attributes: new Map([['source', picture[2]!.replace(/^<|>$/g, '')]]), children: [picture[1]!] })
      at += picture[0].length
      continue
    }
    const tag = TAG.exec(rest)
    const name = tag?.[2]!.toLowerCase()
    if (!tag || !name || !TAGS.has(name)) {
      say(rest[0]!)
      at++
      continue
    }
    at += tag[0].length
    if (tag[1]) {
      const from = open.findLastIndex((t) => t.name === name)
      if (from > 0) {
        flush()
        open.length = from
      }
      continue
    }
    const made: Tag = { name, attributes: new Map([...tag[3]!.matchAll(ATTRIBUTE)].map((a) => [a[1]!.toLowerCase(), decodeEntities(a[2] ?? '')])), children: [] }
    add(made)
    if (tag[4] || EMPTY.has(name)) continue
    if (LITERAL.has(name)) {
      const end = new RegExp(`</${name}\\s*>`, 'i').exec(text.slice(at))
      made.children.push(text.slice(at, end ? at + end.index : text.length))
      at = end ? at + end.index + end[0].length : text.length
      continue
    }
    if (open.length < DEPTH_MAX) open.push(made)
  }
  flush()
  return root
}

// ── writing ──────────────────────────────────────────────────────────────────

const LINKS: Readonly<Record<string, NotionLink['kind'] | undefined>> = { page: 'page', folder: 'folder', database: 'database' }
const SHOWN_AS = { page: 'Page', folder: 'Folder', database: 'Table' } as const
const FILES: Readonly<Record<string, string | undefined>> = { image: 'Picture', pdf: 'PDF', file: 'File', audio: 'Audio', video: 'Video' }

/** Where Notion keeps what people upload: the address is signed for an hour. */
const isUploaded = (address: string): boolean => /[?&]X-Amz-/i.test(address) || /^https?:\/\/(?:[^/]+\.)?(?:amazonaws\.com|notion\.so|notion\.com|notion-static\.com|notionusercontent\.com)(?:[:/]|$)/i.test(address)
function fileNameOf(address: string): string {
  const last = address.split(/[?#]/)[0]!.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

const isWeb = (address: string) => /^https?:\/\//i.test(address)
/** A text inside the brackets of a link. */
const label = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/(?<!\\)[[\]]/g, '\\$&')
const linkTo = (text: string, address: string) => (isWeb(address) ? `[${label(text) || address}](${address.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)})` : text)
/** A signed address that stands in a text all the same, without its signature: it changes with every answer. */
const SIGNATURE = /(https?:\/\/[^\s?#()<>"\]]+)\?[^\s()<>"\]]*X-Amz-[^\s()<>"\]]*/gi
/** Notion writes the words in its tags as HTML ("R&amp;D"). In the text they stand as people wrote them, or nobody finds them. */
const SIGNS: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' }
const asWritten = (text: string) => text.replace(/&(?:lt|gt|quot|amp);/g, (sign) => SIGNS[sign]!)
const block = (text: string) => (text.trim() === '' ? '' : `\n\n${text.trimEnd().replace(/^(?:[ \t]*\n)+/, '')}\n\n`)

export interface NotionText {
  markdown: string
  /** The sub-pages, databases and folders whose tags are in it. */
  links: NotionLink[]
  /** The pages it mentions without their title. */
  unnamed: string[]
}

/** `titles`: of pages by their id, for a mention that has no text. */
export function notionMarkdown(source: string, titles: ReadonlyMap<string, string> = new Map()): NotionText {
  const code: string[] = []
  const links: NotionLink[] = []
  const unnamed: string[] = []

  const textIn = (tag: Tag) => tag.children.map((c) => (typeof c === 'string' ? c : write(c))).join('')
  const said = (tag: Tag, name: string) => tag.attributes.get(name)?.trim() ?? ''

  /** The words right after the opening tag, and what is below them after a blank line. */
  function titled(tag: Tag): { title: string; rest: string } {
    const first = tag.children.find((c) => typeof c !== 'string' || c.trim() !== '')
    // `<p />` says that there are none
    if (first !== undefined && typeof first !== 'string' && first.name === 'p' && first.children.length === 0) return { title: '', rest: textIn(tag) }
    const [title = '', ...rest] = textIn(tag).replace(/^\s*\n|^[ \t]+/, '').split(/\n[ \t]*\n/)
    return { title: title.trim(), rest: rest.join('\n\n') }
  }
  const under = (first: string, tag: Tag) => {
    const { title, rest } = titled(tag)
    return `${title ? block(`${first}${title.replace(/(?<!\s)\s*\n\s*/g, ' ')}`) : ''}${block(rest)}`
  }

  function fileText(tag: Tag, what: string): string {
    const address = said(tag, 'source')
    const caption = textIn(tag).replace(/\s+/g, ' ').trim()
    const uploaded = isUploaded(address)
    const name = tag.name === 'image' || !uploaded ? '' : fileNameOf(address)
    const words = [name, caption === name ? '' : caption].filter(Boolean).join('. ')
    const where = !uploaded && isWeb(address) ? ` ${linkTo(address, address)}` : ''
    return `(${what}, not included${words || where ? ':' : ''}${words ? ` ${words.replace(/\.$/, '')}` : ''}${where}.)`
  }

  const withCode = (text: string) => text.replace(new RegExp(`${CODE}(\\d+)${END}`, 'g'), (_, n: string) => code[Number(n)]!)
  /** Around the words themselves: Markdown takes `** word **` for text. */
  const marked = (mark: string, text: string) => (text.trim() ? text.replace(text.trim(), (words) => `${mark}${words}${mark}`) : text)

  function list(tag: Tag): string {
    let n = 0
    const items = tag.children.flatMap((c) => {
      if (typeof c === 'string') return []
      const mark = tag.name === 'ol' ? `${++n}. ` : '- '
      const text = write({ ...c, name: 'li' }).trim()
      return [`${mark}${text.replace(/\n(?!\n|$)/g, `\n${' '.repeat(mark.length)}`)}`]
    })
    return block(items.join('\n'))
  }

  function table(tag: Tag): string {
    const rows = tag.children.flatMap((row) => (typeof row !== 'string' && row.name === 'tr' ? [row.children.filter((c): c is Tag => typeof c !== 'string').map((cell) => cellOf(withCode(textIn(cell)).replaceAll('\\|', '|')))] : []))
    const width = Math.max(0, ...rows.map((r) => r.length))
    if (width === 0) return ''
    const line = (cells: readonly string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`
    const [first, ...rest] = said(tag, 'header-row') === 'false' ? [[], ...rows] : rows
    return block([line(first!), line(Array<string>(width).fill('---')), ...rest.map(line)].join('\n'))
  }

  function mention(tag: Tag): string {
    const [address, name] = [said(tag, 'url'), decodeEntities(textIn(tag)).trim().replace(/^@/, '')]
    if (/^user:/i.test(address)) return name ? initialsOf(name) : 'somebody'
    if (!isWeb(address)) return name || 'a mention'
    const id = notionIdOf(address)
    if (!name && id && !titles.has(id)) unnamed.push(id)
    return linkTo(name || titles.get(id ?? '') || 'a page', address)
  }

  function date(tag: Tag): string {
    const at = (day: string, time: string) => [said(tag, day), said(tag, time)].filter(Boolean).join(' ')
    const zone = said(tag, 'time-zone')
    return `${[at('start', 'start-time'), at('end', 'end-time')].filter(Boolean).join(' to ')}${zone ? ` (${zone})` : ''}`
  }

  function write(tag: Tag): string {
    const { name } = tag
    const what = FILES[name]
    // a picture can stand in a line, and in a cell of a table
    if (what) return name === 'image' ? fileText(tag, what) : block(fileText(tag, what))
    const kind = LINKS[name]
    if (kind) {
      const url = said(tag, 'url')
      const title = textIn(tag).replace(/\s+/g, ' ').trim()
      const id = notionIdOf(url)
      if (id) links.push({ kind, id, title: decodeEntities(title.replace(/\\(.)/g, '$1')), url: isWeb(url) ? url : null })
      return block(`${SHOWN_AS[kind]}: ${linkTo(title || 'Untitled', url)}`)
    }
    switch (name) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
        return under(`${'#'.repeat(Number(name[1]))} `, tag)
      case 'toggle': {
        const level = /^h([1-4])$/.exec(said(tag, 'heading'))?.[1]
        return under(level ? `${'#'.repeat(Number(level))} ` : '', tag)
      }
      case 'tab':
      case 'meeting-notes':
        return under('', tag)
      case 'quote':
        return block(textIn(tag).trim().replace(/\n{3,}/g, '\n\n').replace(/^/gm, '> ').replace(/^> $/gm, '>'))
      case 'ul':
      case 'ol':
        return list(tag)
      case 'todo':
        return block(`- [${said(tag, 'checked') === 'true' ? 'x' : ' '}] ${textIn(tag).trim()}`)
      case 'table':
        return table(tag)
      case 'mail':
        return `${block(`E-mail: ${said(tag, 'subject') || 'without a subject'}`)}${block(textIn(tag))}`
      case 'equation':
        return block(`$$\n${textIn(tag).trim()}\n$$`)
      case 'meeting-notes-section-transcript':
        return block('(Transcript, not included.)')
      case 'bookmark':
      case 'embed':
        return block(linkTo(textIn(tag).trim(), said(tag, 'source')))
      case 'external_object_instance':
        return block(`(${said(tag, 'integration').replace(/_/g, ' ') || 'Another program'}, not included: ${textIn(tag).trim()}.)`)
      case 'link-preview':
        return linkTo('', said(tag, 'url'))
      case 'custom-block':
        return block('(A block of a program, not included.)')
      case 'unknown': {
        const alt = said(tag, 'alt').replace(/_/g, ' ')
        return block(`(Not included: ${alt.startsWith('child ') ? `a ${alt.slice(6)} that this connection does not see` : alt || 'a part of the page'}.)`)
      }
      case 'table-of-contents':
      case 'colgroup':
      case 'col':
        return ''
      case 'br':
        return '\n'
      case 'date':
        return date(tag)
      case 'mention':
        return mention(tag)
      case 'code':
        return textIn(tag).trim() === '' ? '' : `${CODE}${code.push(`\`${textIn(tag).replaceAll('`', "'")}\``) - 1}${END}`
      case 'b':
        return marked('**', textIn(tag))
      case 'i':
        return marked('*', textIn(tag))
      case 's':
        return marked('~~', textIn(tag))
      case 'u':
      case 'span':
        return textIn(tag)
      default:
        // a paragraph, a callout, columns, a synced block: what is in them
        return block(textIn(tag))
    }
  }

  const written = textIn(parse(source.replace(/\r\n?/g, '\n').replaceAll(CODE, '').replaceAll(END, ''), code))
  const lines = written.replace(/(?<![ \t])[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { markdown: withCode(asWritten(lines.replace(SIGNATURE, '$1'))), links, unnamed: [...new Set(unnamed)] }
}
