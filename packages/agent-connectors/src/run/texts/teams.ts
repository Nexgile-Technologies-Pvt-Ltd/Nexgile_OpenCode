/**
 * The HTML of messages in Teams: few tags, and people who are named get told of it. Whoever is named stands in the text with a number of its own, and
 * beside it with who that is: https://learn.microsoft.com/en-us/graph/api/resources/chatmessagemention
 */
import { joined } from '@nexgile/agent-spec/text-tree'
import { asHtmlText } from './html.ts'
import { type Block, inBold, type Inline, rawOf } from './there.ts'

export interface Named { id: string; name: string }
export interface Written { html: string; mentions: Array<{ id: number; person: Named }> }

/** `whoIs`: somebody whom the text names, by what stands in it. */
export function writeTeams(blocks: readonly Block[], whoIs: (id: string) => Named): Written {
  const writer = new Writer(whoIs)
  return { html: writer.blocks(blocks, 'page'), mentions: writer.mentions }
}

type Place = 'page' | 'cell'
const LOOKS = [['strong', 'strong'], ['em', 'em'], ['underlined', 'u'], ['struck', 's'], ['sub', 'sub'], ['sup', 'sup'], ['code', 'code']] as const

class Writer {
  readonly mentions: Written['mentions'] = []
  private readonly whoIs: (id: string) => Named
  constructor(whoIs: (id: string) => Named) { this.whoIs = whoIs }

  blocks(blocks: readonly Block[], place: Place): string {
    // in a line of a list, a paragraph alone needs no mark of its own
    if (place === 'cell' && blocks.length === 1 && blocks[0]!.kind === 'paragraph') return this.line(blocks[0]!.inside)
    return blocks.map((block) => this.block(block)).join('')
  }

  private block(block: Block): string {
    switch (block.kind) {
      case 'paragraph': return `<p>${this.line(block.inside)}</p>`
      // Teams has three sizes
      case 'heading': return block.level <= 3 ? `<h${block.level}>${this.line(block.inside)}</h${block.level}>` : `<p>${this.line(inBold(block.inside))}</p>`
      case 'code': return `<pre>${asHtmlText(block.text)}</pre>`
      case 'quote': return `<blockquote>${this.blocks(block.blocks, 'page')}</blockquote>`
      case 'list': {
        const name = block.isNumbered ? 'ol' : 'ul'
        return `<${name}>${block.items.map(({ blocks, done }) => `<li>${done === null ? '' : done ? '☑ ' : '☐ '}${this.items(blocks)}</li>`).join('')}</${name}>`
      }
      case 'table': {
        const rows = [...(block.head ? [block.head.map(inBold)] : []), ...block.rows]
        const width = Math.max(1, ...rows.map((row) => row.length))
        return `<table><tbody>${rows.map((row) => `<tr>${Array.from({ length: width }, (_, at) => `<td>${this.line(row[at] ?? [])}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      }
      case 'line': return '<hr>'
      // there is nothing that a new message could keep, so this says so
      case 'part': return rawOf(undefined, block).what
    }
  }
  /** The first paragraph stands beside the mark of the list, and a list in a list below it. */
  private items(blocks: readonly Block[]): string {
    const [first, ...rest] = blocks
    if (first?.kind !== 'paragraph') return this.blocks(blocks, 'cell')
    return `${this.line(first.inside)}${this.blocks(rest, 'page')}`
  }

  private line(inside: readonly Inline[]): string {
    return joined(inside).map((piece) => {
      switch (piece.kind) {
        case 'break': return '<br>'
        case 'mention': {
          const person = this.whoIs(piece.id)
          const id = this.mentions.length
          // each place where somebody stands has a number, also when it is the same person
          this.mentions.push({ id, person })
          return `<at id="${id}">${asHtmlText(person.name)}</at>`
        }
        case 'part': return rawOf(undefined, piece).what
        case 'text': {
          const names = LOOKS.filter(([look]) => piece[look]).map(([, name]) => name)
          const text = `${names.map((name) => `<${name}>`).join('')}${asHtmlText(piece.text)}${names.toReversed().map((name) => `</${name}>`).join('')}`
          return piece.link === undefined ? text : `<a href="${asHtmlText(piece.link)}">${text}</a>`
        }
      }
    }).join('')
  }
}
