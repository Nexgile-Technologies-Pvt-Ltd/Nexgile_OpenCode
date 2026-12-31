/**
 * The rich text of Contentful: a tree of nodes, and each of them says with "nodeType" what it is.
 * https://www.contentful.com/developers/docs/concepts/rich-text/, and what may stand in what: https://github.com/contentful/rich-text
 */
import { inlineOf, isSameLook, joined, type Look, lookOf } from '@nexgile/agent-spec/text-tree'
import type { Json, JsonObject } from '../../json.ts'
import { type Block, inBold, type Inline, inRuns, type Parts, rawOf, There } from './there.ts'
import { type TextWay, wayOf } from './way.ts'

type Node = { nodeType?: string; value?: string; marks?: Array<{ type?: string }>; data?: JsonObject; content?: Node[] }

/** An entry and an asset have a page each, and a link in a text that leads to one of them is written with the address of that page. */
export interface Pages {
  addressOf(kind: 'Entry' | 'Asset', id: string): string
  /** Null: the address leads to another place. */
  linkOf(address: string): { kind: 'Entry' | 'Asset'; id: string } | null
}

// ── From Contentful ─────────────────────────────────────────────────────────────

const MARKS: Readonly<Record<string, Exclude<keyof Look, 'link' | 'picture'>>> = { bold: 'strong', italic: 'em', underline: 'underlined', code: 'code', superscript: 'sup', subscript: 'sub', strikethrough: 'struck' }
const NAMED: Readonly<Record<string, string>> = { 'embedded-entry-block': 'entry', 'embedded-entry-inline': 'entry', 'embedded-asset-block': 'asset', 'embedded-resource-block': 'entry of another space', 'embedded-resource-inline': 'entry of another space' }

const targetOf = ({ data }: Node): string => {
  const { sys } = (data?.target ?? {}) as { sys?: { id?: string; urn?: string } }
  return sys?.id ?? sys?.urn ?? ''
}

export function readRichText(doc: Json | undefined, pages: Pages): { blocks: Block[]; there: There<Json> } {
  const there = new There<Json>()
  const read = new Reader(there, pages)
  return { blocks: read.blocks((doc as Node | null | undefined)?.content), there }
}

class Reader {
  private readonly there: There<Json>
  private readonly pages: Pages
  constructor(there: There<Json>, pages: Pages) {
    this.there = there
    this.pages = pages
  }

  blocks(nodes: readonly Node[] | undefined): Block[] {
    return (nodes ?? []).flatMap((node) => this.block(node))
  }

  private block(node: Node): Block[] {
    const { nodeType = 'part', content } = node
    if (nodeType === 'paragraph') {
      const inside = joined(this.inlines(content))
      return inside.length === 0 ? [] : [{ kind: 'paragraph', inside }]
    }
    if (/^heading-[1-6]$/.test(nodeType)) {
      const inside = joined(this.inlines(content).map((piece): Inline => (piece.kind === 'break' ? { kind: 'text', text: ' ' } : piece)))
      return inside.length === 0 ? [] : [{ kind: 'heading', level: Number(nodeType.at(-1)) as 1, inside }]
    }
    switch (nodeType) {
      case 'blockquote': return [{ kind: 'quote', blocks: this.blocks(content) }]
      case 'hr': return [{ kind: 'line' }]
      case 'unordered-list':
      case 'ordered-list': return [{ kind: 'list', isNumbered: nodeType === 'ordered-list', from: 1, items: (content ?? []).map((item) => ({ blocks: this.blocks(item.content), done: null })) }]
      case 'table': return [this.table(content ?? [])]
      // a later kind of block may hold words like the ones that are known
      default: return [this.there.part(this.nameOf(node), node as Json, false)]
    }
  }

  private table(rows: readonly Node[]): Block {
    const all = rows.map(({ content = [] }) => content.map((cell) => {
      if (Number(cell.data?.colspan ?? 1) > 1 || Number(cell.data?.rowspan ?? 1) > 1) this.there.lost.add('joined cells')
      if (cell.content?.some(({ nodeType }) => nodeType !== 'paragraph')) this.there.lost.add('lists and pictures in cells')
      return inlineOf(this.blocks(cell.content))
    }))
    const isHeadCell = ({ nodeType }: Node): boolean => nodeType === 'table-header-cell'
    const isHead = (rows[0]?.content?.length ?? 0) > 0 && rows[0]!.content!.every(isHeadCell)
    if (rows.some(({ content = [] }, index) => !(isHead && index === 0) && content.some(isHeadCell))) this.there.lost.add('a head at the side of a table')
    return { kind: 'table', sides: [], head: isHead ? all[0]! : null, rows: isHead ? all.slice(1) : all }
  }

  private inlines(nodes: readonly Node[] | undefined, link?: string): Inline[] {
    return (nodes ?? []).flatMap((node) => this.inline(node, link))
  }

  private inline(node: Node, link: string | undefined): Inline[] {
    const { nodeType, value = '', marks = [], data, content } = node
    switch (nodeType) {
      case 'text': {
        const look: Look = { ...(link !== undefined && { link }) }
        for (const { type = '' } of marks) {
          const name = MARKS[type]
          if (name) look[name] = true
          else this.there.lost.add('how some letters look')
        }
        return value.split('\n').flatMap((text, index): Inline[] => [...(index > 0 ? [{ kind: 'break' as const }] : []), ...(text === '' ? [] : [{ kind: 'text' as const, ...look, text }])])
      }
      case 'hyperlink': return this.inlines(content, typeof data?.uri === 'string' ? data.uri : link)
      case 'entry-hyperlink': return this.inlines(content, this.pages.addressOf('Entry', targetOf(node)))
      case 'asset-hyperlink': return this.inlines(content, this.pages.addressOf('Asset', targetOf(node)))
      default: return [this.there.part(this.nameOf(node), node as Json, true)]
    }
  }

  private nameOf(node: Node): string {
    const [name, id] = [NAMED[node.nodeType ?? ''] ?? node.nodeType ?? 'part', targetOf(node)]
    return id === '' ? name : `${name} "${id}"`
  }
}

// ── To Contentful ─────────────────────────────────────────────────────────────

type Place = 'page' | 'list' | 'quote'
const LOOKS = Object.entries(MARKS).map(([type, name]) => ({ type, name }))
const text = (value: string, marks: string[] = []): JsonObject => ({ nodeType: 'text', value, marks: marks.map((type) => ({ type })), data: {} })
const node = (nodeType: string, content: Json[], data: JsonObject = {}): JsonObject => ({ nodeType, data, content })

/** `parts`: those of the text that this one takes the place of. */
export function writeRichText(blocks: readonly Block[], pages: Pages, parts?: Parts<Json>): JsonObject {
  const content = new Writer(pages, parts).blocks(blocks, 'page')
  return node('document', content.length > 0 ? content : [node('paragraph', [text('')])])
}

class Writer {
  private readonly pages: Pages
  private readonly parts: Parts<Json> | undefined
  constructor(pages: Pages, parts: Parts<Json> | undefined) {
    this.pages = pages
    this.parts = parts
  }

  blocks(blocks: readonly Block[], place: Place): JsonObject[] {
    return blocks.flatMap((block) => this.block(block, place))
  }

  private block(block: Block, place: Place): JsonObject[] {
    // a quote holds nothing but paragraphs
    if (place === 'quote' && block.kind !== 'paragraph' && block.kind !== 'quote') {
      if (block.kind === 'heading') return this.paragraph(inBold(block.inside))
      return block.kind === 'part' ? this.paragraph([{ kind: 'text', text: rawOf(this.parts, block).what }]) : this.paragraph(inlineOf([block]))
    }
    switch (block.kind) {
      case 'paragraph': return this.paragraph(block.inside)
      case 'heading': {
        const content = this.inlines(block.inside)
        return content.length === 0 ? [] : [node(`heading-${block.level}`, content)]
      }
      // it has no block for code, and letters of the same width stand in a line
      case 'code': return block.text === '' ? [] : [node('paragraph', [text(block.text, ['code'])])]
      case 'quote': {
        const content = this.blocks(block.blocks, 'quote')
        return place === 'quote' ? content : content.length === 0 ? [] : [node('blockquote', content)]
      }
      case 'list': return [node(block.isNumbered ? 'ordered-list' : 'unordered-list', inRuns(block.items).flatMap(({ items }) => items).map(({ blocks: some, done }) => {
        const inner = this.blocks(done === null ? some : [{ kind: 'paragraph', inside: [{ kind: 'text', text: done ? '☑ ' : '☐ ' }, ...inlineOf(some)] }], 'list')
        return node('list-item', inner.length === 0 ? [node('paragraph', [text('')])] : inner)
      }))]
      case 'table': return place === 'page' ? [this.table(block)] : this.paragraph(inlineOf([block]))
      case 'line': return [node('hr', [])]
      case 'part': {
        const { raw, isLine } = rawOf(this.parts, block)
        return isLine ? [node('paragraph', [raw])] : [raw as JsonObject]
      }
    }
  }

  private paragraph(inside: readonly Inline[]): JsonObject[] {
    // an entry that is a block can stand between two halves of a paragraph, and not in it
    const nodes: JsonObject[] = []
    let line: Inline[] = []
    const end = () => {
      const content = this.inlines(joined(line))
      if (content.length > 0) nodes.push(node('paragraph', content))
      line = []
    }
    for (const piece of inside) {
      if (piece.kind === 'part' && !rawOf(this.parts, piece).isLine) {
        end()
        nodes.push(rawOf(this.parts, piece).raw as JsonObject)
      } else line.push(piece)
    }
    end()
    return nodes
  }

  private table({ head, rows }: Extract<Block, { kind: 'table' }>): JsonObject {
    const all = [...(head ? [head] : []), ...rows]
    const width = Math.max(1, ...all.map((row) => row.length))
    return node('table', all.map((row, index) => node('table-row', Array.from({ length: width }, (_, at) => {
      const inner = this.paragraph((row[at] ?? []).map((piece): Inline => (piece.kind === 'part' && !rawOf(this.parts, piece).isLine ? { kind: 'text', text: rawOf(this.parts, piece).what } : piece)))
      return node(head && index === 0 ? 'table-header-cell' : 'table-cell', inner.length === 0 ? [node('paragraph', [text('')])] : inner)
    }))))
  }

  private inlines(inside: readonly Inline[]): JsonObject[] {
    const nodes: JsonObject[] = []
    let link: { to: string; content: JsonObject[] } | null = null
    const put = (one: JsonObject, to: string | undefined) => {
      if (to === undefined) {
        link = null
        nodes.push(one)
      } else if (link?.to === to) link.content.push(one)
      else {
        link = { to, content: [one] }
        nodes.push(this.link(to, link.content))
      }
    }
    // a line break is a sign of the text that stands before it
    let breaks = ''
    let last: JsonObject | null = null
    let look: Look = {}
    // it knows no people, so a name is a word
    for (const piece of joined(inside.map((one): Inline => (one.kind === 'mention' ? { kind: 'text', text: `@${one.name}` } : one)))) {
      if (piece.kind === 'break') {
        if (last !== null) last.value = `${String(last.value)}\n`
        else breaks += '\n'
        continue
      }
      if (piece.kind === 'part') {
        const { raw, isLine, what } = rawOf(this.parts, piece)
        if (isLine) {
          if (breaks !== '') put(text(breaks), undefined)
          put(raw as JsonObject, undefined)
          breaks = ''
          last = null
          continue
        }
        last = text(`${breaks}${what}`)
        put(last, undefined)
      } else if (piece.kind === 'text') {
        // the same letters go on in the next line
        if (last !== null && isSameLook(look, lookOf(piece))) last.value = `${String(last.value)}${piece.text}`
        else {
          last = text(`${breaks}${piece.text}`, LOOKS.filter(({ name }) => piece[name] === true).map(({ type }) => type))
          put(last, piece.link)
        }
      }
      look = piece.kind === 'text' ? lookOf(piece) : {}
      breaks = ''
    }
    if (breaks !== '' && nodes.length > 0) put(text(breaks), undefined)
    return nodes
  }

  private link(to: string, content: JsonObject[]): JsonObject {
    const known = this.pages.linkOf(to)
    return known ? node(`${known.kind.toLowerCase()}-hyperlink`, content, { target: { sys: { type: 'Link', linkType: known.kind, id: known.id } } }) : node('hyperlink', content, { uri: to })
  }
}

export const richTextOf = (pages: Pages): TextWay =>
  wayOf<Json>({
    parsed: (value) => readRichText(value, pages),
    write: (blocks, parts) => writeRichText(blocks, pages, parts),
    joined: (before, added) => {
      const [there, more] = [((before ?? {}) as JsonObject).content, (added as JsonObject).content] as [Json[] | undefined, Json[]]
      return { ...(before as JsonObject | undefined), ...(added as JsonObject), content: [...(there ?? []), ...more] }
    },
  })
