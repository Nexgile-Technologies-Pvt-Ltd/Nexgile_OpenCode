/**
 * The format in which Confluence Data Center keeps its pages: XHTML with tags of its own for macros, links, pictures and things to do.
 * https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html
 */
import { joined, type Look } from '@nexgile/agent-spec/text-tree'
import { asHtmlText, HtmlReader, isTag, type Tag, tagOf, tagsIn, wordsIn } from './html.ts'
import { type Block, type Inline, inRuns, type ListItem, type Parts, rawOf, There } from './there.ts'

// ── From Confluence ───────────────────────────────────────────────────────────

/** Macros that show their text in a box and say nothing more. */
const BOXES = new Set(['info', 'note', 'tip', 'warning', 'panel'])
const EMOTICONS: Readonly<Record<string, string>> = { smile: '🙂', sad: '🙁', cheeky: '😛', laugh: '😀', wink: '😉', 'thumbs-up': '👍', 'thumbs-down': '👎', information: 'ℹ️', tick: '✅', cross: '❌', warning: '⚠️', plus: '➕', minus: '➖', question: '❓', 'light-on': '💡', 'yellow-star': '⭐', heart: '❤️' }

export function readStorage(text: string | null | undefined): { blocks: Block[]; there: There<string> } {
  const there = new There<string>()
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
  private tasks = 0
  constructor(parts: Parts<string> | undefined) {
    this.parts = parts
  }

  blocks(blocks: readonly Block[]): string {
    return blocks.map((block) => this.block(block)).join('')
  }

  private block(block: Block): string {
    switch (block.kind) {
      case 'paragraph': return this.paragraph(block.inside)
      case 'heading': return `<h${block.level}>${this.line(block.inside)}</h${block.level}>`
      case 'code': return `<ac:structured-macro ac:name="code">${block.language === null ? '' : `<ac:parameter ac:name="language">${asHtmlText(block.language)}</ac:parameter>`}<ac:plain-text-body>${asData(block.text)}</ac:plain-text-body></ac:structured-macro>`
      case 'quote': return `<blockquote>${this.blocks(block.blocks)}</blockquote>`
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

  private line(inside: readonly Inline[]): string {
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
          const names = LOOKS.filter(([look]) => piece[look]).map(([, name]) => name)
          const text = `${names.map((name) => `<${name}>`).join('')}${asHtmlText(piece.text)}${names.toReversed().map((name) => `</${name}>`).join('')}`
          return piece.link === undefined ? text : `<a href="${asHtmlText(piece.link)}">${text}</a>`
        }
      }
    }).join('')
  }
}
