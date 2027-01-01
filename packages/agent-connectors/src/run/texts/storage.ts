/**
 * The format in which Confluence Data Center keeps its pages: XHTML with tags of its own for macros, links, pictures and things to do.
 * https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html
 */
import { joined, type Look } from '@nexgile/agent-spec/text-tree'
import { asHtmlText, HtmlReader, isTag, type Tag, tagOf, tagsIn, wordsIn } from './html.ts'
import { type Format, type Inner, NotInLine } from './kept.ts'
import { type Block, type Box, type Has, type Inline, inRuns, type ListItem, type Parts, rawOf, There, type Tone } from './there.ts'

// ── From Confluence ───────────────────────────────────────────────────────────

/** Macros that show their text in a box and say nothing more. */
const BOXES = new Set(['info', 'note', 'tip', 'warning', 'panel'])
/** The same words mean other colours here than in the cloud: "note" is yellow, and "warning" is red. */
const MACROS: Readonly<Record<Tone, string>> = { note: 'info', tip: 'tip', important: 'panel', warning: 'note', caution: 'warning' }
const TONE_OF: Readonly<Record<string, Tone>> = Object.fromEntries(Object.entries(MACROS).map(([tone, macro]) => [macro, tone as Tone]))
const EMOTICONS: Readonly<Record<string, string>> = { smile: '🙂', sad: '🙁', cheeky: '😛', laugh: '😀', wink: '😉', 'thumbs-up': '👍', 'thumbs-down': '👎', information: 'ℹ️', tick: '✅', cross: '❌', warning: '⚠️', plus: '➕', minus: '➖', question: '❓', 'light-on': '💡', 'yellow-star': '⭐', heart: '❤️' }

export function readStorage(text: string | null | undefined, has: Has = {}): { blocks: Block[]; there: There<string> } {
  const there = new There<string>(has)
  const reader = new HtmlReader(there, { hasLines: false, own })
  return { blocks: reader.blocks(tagsIn(text ?? '')), there }
}

const setting = (tag: Tag, name: string): string => {
  const found = tag.inside.filter(isTag).find((one) => one.name === 'ac:parameter' && one.attrs['ac:name'] === name)
  return found ? wordsIn(found.inside).trim() : ''
}
const quoted = (kind: string, name: string | undefined): string => (name ? `${kind} "${name}"` : kind)

function own(tag: Tag, look: Look, reader: HtmlReader<string>): Array<Block | Inline> | null {
  const { name, attrs, inside, raw } = tag
  const { there } = reader
  if (!name.includes(':')) return null
  switch (name) {
    case 'ac:structured-macro':
    case 'ac:macro': {
      const macro = attrs['ac:name'] ?? ''
      const plain = tagOf(tag, 'ac:plain-text-body')
      if (macro === 'code' || macro === 'noformat') return [{ kind: 'code', text: wordsIn(plain?.inside ?? []), language: setting(tag, 'language') || null }]
      const body = tagOf(tag, 'ac:rich-text-body')
      if (there.has.boxes && (BOXES.has(macro) || macro === 'expand')) {
        // what else such a box is told is gone when it is written anew
        if (inside.filter(isTag).some((one) => one.name === 'ac:parameter' && one.attrs['ac:name'] !== 'title')) there.lost.add(macro === 'expand' ? 'settings of a part that opens' : 'settings of a box')
        const title = setting(tag, 'title')
        return [{ kind: 'quote', box: macro === 'expand' ? { kind: 'fold', title } : { kind: 'notice', tone: TONE_OF[macro]!, title: title || null }, blocks: reader.blocks(body?.inside ?? []) }]
      }
      if (BOXES.has(macro) || macro === 'expand') {
        there.lost.add(macro === 'expand' ? 'parts that open and close' : 'coloured boxes')
        const title = setting(tag, 'title')
        const blocks: Block[] = [...(title === '' ? [] : [{ kind: 'paragraph' as const, inside: [{ kind: 'text' as const, text: title, strong: true as const }] }]), ...reader.blocks(body?.inside ?? [])]
        return macro === 'expand' ? blocks : [{ kind: 'quote', blocks }]
      }
      const isStatus = macro === 'status'
      return [there.part(isStatus ? quoted('status', setting(tag, 'title')) : quoted('macro', macro), raw, isStatus || macro === 'jira' || macro === 'anchor')]
    }
    case 'ac:link': {
      const page = inside.filter(isTag).find((one) => one.name.startsWith('ri:'))
      const plain = tagOf(tag, 'ac:plain-text-link-body')
      const rich = tagOf(tag, 'ac:link-body')
      const words = wordsIn((plain ?? rich)?.inside ?? []).trim()
      const user = page?.name === 'ri:user' ? (page.attrs['ri:userkey'] ?? page.attrs['ri:username'] ?? page.attrs['ri:account-id']) : undefined
      if (user !== undefined) return [{ kind: 'mention', id: user, name: words || page!.attrs['ri:username'] || user }]
      const to = page?.attrs['ri:content-title'] ?? page?.attrs['ri:filename'] ?? attrs['ac:anchor']
      return [there.part(quoted(page?.name === 'ri:attachment' ? 'file' : 'link', words || to), raw, true)]
    }
    case 'ac:image': {
      const file = inside.filter(isTag).find((one) => one.name.startsWith('ri:'))
      return [there.part(quoted('file', file?.attrs['ri:filename'] ?? file?.attrs['ri:value'] ?? attrs['ac:alt']), raw, true)]
    }
    case 'ac:emoticon':
    case 'ac:emoji': return [{ kind: 'text', ...look, text: attrs['ac:emoji-fallback'] ?? EMOTICONS[attrs['ac:name'] ?? ''] ?? `:${attrs['ac:name'] ?? ''}:` }]
    case 'ac:task-list': return [{
      kind: 'list', isNumbered: false, from: 1,
      items: inside.filter(isTag).filter((one) => one.name === 'ac:task').map((task): ListItem => ({ blocks: reader.blocks(tagOf(task, 'ac:task-body')?.inside ?? []), done: wordsIn(tagOf(task, 'ac:task-status')?.inside ?? []).trim() === 'complete' })),
    }]
    case 'ac:layout':
    case 'ac:layout-section': {
      if (name === 'ac:layout-section' && attrs['ac:type'] !== 'single') there.lost.add('columns')
      return reader.blocks(inside)
    }
    case 'ac:layout-cell':
    case 'ac:rich-text-body':
    case 'ac:link-body': return reader.all(inside, look)
    case 'ac:inline-comment-marker': {
      there.lost.add('remarks on words')
      return reader.all(inside, look)
    }
    // it asks the reader to write something, and says nothing itself
    case 'ac:placeholder': return []
    default: return [there.part(quoted(name.slice(name.indexOf(':') + 1), attrs['ac:name']), raw, false)]
  }
}

// ── To Confluence ───────────────────────────────────────────────────────────────

/** `parts`: those of the text that this one takes the place of. */
export const writeStorage = (blocks: readonly Block[], parts?: Parts<string>): string => new Writer(parts).blocks(blocks)

const LOOKS = [['strong', 'strong'], ['em', 'em'], ['underlined', 'u'], ['struck', 'del'], ['sub', 'sub'], ['sup', 'sup'], ['code', 'code']] as const
const asData = (text: string): string => `<![CDATA[${text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replaceAll(']]>', ']]]]><![CDATA[>')}]]>`

class Writer {
  private readonly parts: Parts<string> | undefined
  /** The number of the last thing to do of the page. */
  private tasks: number
  constructor(parts: Parts<string> | undefined, tasks = 0) {
    this.parts = parts
    this.tasks = tasks
  }

  blocks(blocks: readonly Block[]): string {
    return blocks.map((block) => this.block(block)).join('')
  }

  private block(block: Block): string {
    switch (block.kind) {
      case 'paragraph': return this.paragraph(block.inside)
      case 'heading': return `<h${block.level}>${this.line(block.inside)}</h${block.level}>`
      case 'code': return `<ac:structured-macro ac:name="code">${block.language === null ? '' : `<ac:parameter ac:name="language">${asHtmlText(block.language)}</ac:parameter>`}<ac:plain-text-body>${asData(block.text)}</ac:plain-text-body></ac:structured-macro>`
      case 'quote': return block.box ? this.box(block.box, block.blocks) : `<blockquote>${this.blocks(block.blocks)}</blockquote>`
      case 'list': return inRuns(block.items).map(({ from, isTasks, items }) => {
        if (isTasks) return `<ac:task-list>${items.map(({ blocks, done }) => `<ac:task><ac:task-id>${++this.tasks}</ac:task-id><ac:task-status>${done ? 'complete' : 'incomplete'}</ac:task-status><ac:task-body>${this.item(blocks)}</ac:task-body></ac:task>`).join('')}</ac:task-list>`
        const first = block.from + from
        const name = block.isNumbered ? 'ol' : 'ul'
        return `<${name}${block.isNumbered && first !== 1 ? ` start="${first}"` : ''}>${items.map(({ blocks }) => `<li>${this.item(blocks)}</li>`).join('')}</${name}>`
      }).join('')
      case 'table': {
        const width = Math.max(1, block.head?.length ?? 0, ...block.rows.map((row) => row.length))
        const row = (cells: readonly Inline[][], name: string) => `<tr>${Array.from({ length: width }, (_, at) => `<${name}>${this.paragraph(cells[at] ?? []) || '<p></p>'}</${name}>`).join('')}</tr>`
        return `<table><tbody>${block.head ? row(block.head, 'th') : ''}${block.rows.map((cells) => row(cells, 'td')).join('')}</tbody></table>`
      }
      case 'line': return '<hr />'
      case 'part': {
        const { raw, isLine } = rawOf(this.parts, block)
        return isLine ? `<p>${raw}</p>` : raw
      }
    }
  }
  private box(box: Box, blocks: readonly Block[]): string {
    const title = box.title ? `<ac:parameter ac:name="title">${asHtmlText(box.title)}</ac:parameter>` : ''
    return `<ac:structured-macro ac:name="${box.kind === 'fold' ? 'expand' : MACROS[box.tone]}">${title}<ac:rich-text-body>${this.blocks(blocks) || '<p></p>'}</ac:rich-text-body></ac:structured-macro>`
  }
  /** One paragraph alone stands in an entry without a tag of its own, as the editor writes it. */
  private item(blocks: readonly Block[]): string {
    const [first, ...rest] = blocks
    if (first?.kind === 'paragraph' && rest.every(({ kind }) => kind === 'list') && first.inside.every((piece) => piece.kind !== 'part' || rawOf(this.parts, piece).isLine)) return `${this.line(first.inside)}${this.blocks(rest)}`
    return this.blocks(blocks)
  }
  /** A macro that is a block stands between two halves of a paragraph, and not in it. */
  private paragraph(inside: readonly Inline[]): string {
    let text = ''
    let line: Inline[] = []
    const end = () => {
      const words = this.line(joined(line))
      if (words !== '') text += `<p>${words}</p>`
      line = []
    }
    for (const piece of inside) {
      if (piece.kind === 'part' && !rawOf(this.parts, piece).isLine) {
        end()
        text += rawOf(this.parts, piece).raw
      } else line.push(piece)
    }
    end()
    return text
  }

  line(inside: readonly Inline[]): string {
    return joined(inside).map((piece) => {
      switch (piece.kind) {
        case 'break': return '<br />'
        // a name is what a person types, and a key what the system says
        case 'mention': return `<ac:link><ri:user ${/^[0-9a-f]{32}$/.test(piece.id) ? 'ri:userkey' : 'ri:username'}="${asHtmlText(piece.id)}" /></ac:link>`
        case 'part': {
          const { raw, isLine, what } = rawOf(this.parts, piece)
          return isLine ? raw : asHtmlText(what)
        }
        case 'text': {
          if (piece.picture !== undefined) {
            const words = piece.text === '' ? '' : ` ac:alt="${asHtmlText(piece.text)}"`
            return `<ac:image${words}>${/^https?:\/\//i.test(piece.picture) ? `<ri:url ri:value="${asHtmlText(piece.picture)}" />` : `<ri:attachment ri:filename="${asHtmlText(piece.picture)}" />`}</ac:image>`
          }
          const names = LOOKS.filter(([look]) => piece[look]).map(([, name]) => name)
          const text = `${names.map((name) => `<${name}>`).join('')}${asHtmlText(piece.text)}${names.toReversed().map((name) => `</${name}>`).join('')}`
          return piece.link === undefined ? text : `<a href="${asHtmlText(piece.link)}">${text}</a>`
        }
      }
    }).join('')
  }
}

/** The highest number that a thing to do has there. */
export const lastTask = (text: string): number => [...text.matchAll(/<ac:task-id>\s*(\d{1,9})\s*</g)].reduce((most, [, number]) => Math.max(most, Number(number)), 0)

// ── A change that leaves the rest as it is ───────────────────────────────────────────

/** The tags that stand for themselves. Everything else is words, and what stands between two of these is one line. */
const IS_BLOCK = /^(?:p|h[1-6]|ul|ol|dl|table|blockquote|pre|hr|div|ac:task-list|ac:layout(?:-section|-cell)?|ac:adf-extension)$/
const IN_LINE = new Set(['status', 'jira', 'anchor'])
const isBlock = ({ name, attrs }: Tag): boolean => IS_BLOCK.test(name) || (name === 'ac:structured-macro' && !IN_LINE.has(attrs['ac:name'] ?? ''))
const OPENING = /^<[\w:.-]+(?:\s+[\w:.-]+\s*(?:=\s*(?:"[^"]*"|'[^']*'))?)*\s*(\/?)>/

/** The pieces of a text as they are written there. All of them together are the text again. */
export function piecesOf(text: string): string[] {
  const pieces: string[] = []
  let line = ''
  let at = 0
  for (const tag of tagsIn(text).filter(isTag)) {
    if (!isBlock(tag)) continue
    line = text.slice(at, tag.from)
    if (line !== '') pieces.push(line)
    pieces.push(tag.raw)
    at = tag.from + tag.raw.length
  }
  line = text.slice(at)
  return line === '' ? pieces : [...pieces, line]
}
/** Every tag, and the words between them. */
function wordPieces(text: string): string[] {
  const pieces: string[] = []
  let at = 0
  for (const tag of tagsIn(text).filter(isTag)) {
    if (tag.from > at) pieces.push(text.slice(at, tag.from))
    pieces.push(tag.raw)
    at = tag.from + tag.raw.length
  }
  return at < text.length ? [...pieces, text.slice(at)] : pieces
}

const onlyTag = (node: string): Tag | null => { const [tag, ...others] = tagsIn(node); return tag !== undefined && isTag(tag) && others.length === 0 && tag.raw === node ? tag : null }
/** Where the inside of a tag begins and ends in its text. Null: nothing can stand in it. */
function insideOf({ name, raw }: Tag): [from: number, to: number] | null {
  const opening = OPENING.exec(raw)
  return !opening || opening[1] === '/' || !raw.endsWith(`</${name}>`) ? null : [opening[0].length, raw.length - name.length - 3]
}
/** What stands in one tag of a node. Whatever is around it stays. */
function within(node: string, tag: Tag | undefined, piecesIn: (text: string) => string[], least = ''): Inner<string> | null {
  const place = tag && insideOf(tag)
  if (!tag || !place) return null
  const [from, to] = [tag.from + place[0], tag.from + place[1]]
  return { nodes: piecesIn(node.slice(from, to)), put: (places) => `${node.slice(0, from)}${places.flat().join('') || least}${node.slice(to)}` }
}
/** Some of the tags below a node, wherever they stand in it. What stands between them stays. */
function among(node: string, tags: readonly Tag[]): Inner<string> {
  return {
    nodes: tags.map(({ raw }) => raw),
    put([first = [], ...places]) {
      let text = tags.length === 0 ? node : node.slice(0, tags[0]!.from) + first.join('')
      tags.forEach((tag, index) => {
        text += places[index]!.join('') + node.slice(tag.from + tag.raw.length, tags[index + 1]?.from ?? node.length)
      })
      return text
    },
  }
}
const rowsOf = (table: Tag): Tag[] => table.inside.filter(isTag).flatMap((one) => (one.name === 'tr' ? [one] : one.inside.filter((inner): inner is Tag => isTag(inner) && inner.name === 'tr')))
const tagsOf = (tag: Tag, ...names: string[]): Tag[] => tag.inside.filter(isTag).filter(({ name }) => names.includes(name))

/** The box of a macro, with another sign or another title. */
function named(node: string, macro: string, title: string): string {
  const tag = onlyTag(node)!
  const own = tagsOf(tag, 'ac:parameter').find(({ attrs }) => attrs['ac:name'] === 'title')
  const [from] = insideOf(tag)!
  const written = title === '' ? '' : `<ac:parameter ac:name="title">${asHtmlText(title)}</ac:parameter>`
  const inside = own ? node.slice(from, own.from) + (setting(tag, 'title') === title ? own.raw : written) + node.slice(own.from + own.raw.length) : written + node.slice(from)
  return node.slice(0, from).replace(/(\sac:name\s*=\s*)(?:"[^"]*"|'[^']*')/, `$1"${macro}"`) + inside
}

/** The text of a page in a data center, piece by piece. */
export function storageFormat(parts: Parts<string>, has: Has, tasks: number): Format<string> {
  const writer = new Writer(parts, tasks)
  const LEAST = '<p></p>'
  return {
    read: (nodes) => readStorage(nodes.join(''), has),
    write: (blocks) => [writer.blocks(blocks)].filter((one) => one !== ''),
    columns(node) {
      const tag = onlyTag(node)
      return tag && (/^ac:layout/.test(tag.name) || (tag.name === 'div' && !/text-align|margin-left/.test(tag.attrs.style ?? ''))) ? within(node, tag, piecesOf, tag.name === 'ac:layout-cell' ? LEAST : '') : null
    },
    boxed(node, { box }) {
      const tag = onlyTag(node)
      if (tag?.name === 'blockquote') return box ? null : within(node, tag, piecesOf, LEAST)
      const macro = tag?.name === 'ac:structured-macro' ? (tag.attrs['ac:name'] ?? '') : ''
      if (!tag || !box || !(box.kind === 'fold' ? macro === 'expand' : BOXES.has(macro))) return null
      const next = named(node, box.kind === 'fold' ? macro : MACROS[box.tone], box.title ?? '')
      return within(next, tagOf(onlyTag(next)!, 'ac:rich-text-body'), piecesOf, LEAST)
    },
    entries(node) {
      const tag = onlyTag(node)
      if (tag?.name === 'table') return among(node, rowsOf(tag))
      const entry = tag?.name === 'ac:task-list' ? 'ac:task' : tag?.name === 'ul' || tag?.name === 'ol' ? 'li' : null
      return tag && entry !== null && tag.inside.every((one) => (isTag(one) ? one.name === entry : one.trim() === '')) ? among(node, tagsOf(tag, entry)) : null
    },
    held(node) {
      const tag = onlyTag(node)
      return tag ? within(node, tag.name === 'ac:task' ? tagOf(tag, 'ac:task-body') : tag, piecesOf, tag.name === 'td' || tag.name === 'th' ? LEAST : '') : null
    },
    cells: (row) => { const tag = onlyTag(row); return tag && among(row, tagsOf(tag, 'td', 'th')) },
    words(node) {
      const tag = onlyTag(node)
      if (tag && /^(?:p|h[1-6])$/.test(tag.name)) return within(node, tag, wordPieces)
      return tag && isBlock(tag) ? null : { nodes: wordPieces(node), put: (places) => places.flat().join('') }
    },
    readWords(node) {
      const there = new There<string>(has)
      const reader = new HtmlReader(there, { hasLines: false, own })
      return { inside: reader.all(tagsIn(node), {}).filter((piece): piece is Inline => piece.kind === 'text' || piece.kind === 'break' || piece.kind === 'mention' || piece.kind === 'part'), there }
    },
    writeWords(inside) {
      if (inside.some((piece) => piece.kind === 'part' && !rawOf(parts, piece).isLine)) throw new NotInLine()
      const words = writer.line(inside)
      return words === '' ? [] : [words]
    },
    code(node, { text, language }) {
      const tag = onlyTag(node)
      const body = tag && tagOf(tag, 'ac:plain-text-body')
      if (!tag || !body || (setting(tag, 'language') || null) !== language) return null
      return within(node, body, () => [])?.put([[asData(text)]]) ?? null
    },
    done(node, isDone) {
      const tag = onlyTag(node)
      return tag && (within(node, tagOf(tag, 'ac:task-status'), () => [])?.put([[isDone ? 'complete' : 'incomplete']]) ?? null)
    },
  }
}
