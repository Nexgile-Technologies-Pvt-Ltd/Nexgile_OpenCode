/**
 * The document format of Atlassian's cloud (ADF), in which Jira keeps descriptions and comments and Confluence its pages.
 * https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/, with the schema at http://go.atlassian.com/adf-json-schema
 */
import { inlineOf, joined, type Look } from '@nexgile/agent-spec/text-tree'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Format, type Holder, type Inner, NotInLine } from './kept.ts'
import { type Block, type Box, type Has, inBold, type Inline, inRuns, type ListItem, type Parts, rawOf, There, type Tone } from './there.ts'

type Node = { type?: string; text?: string; attrs?: Record<string, Json>; content?: Node[]; marks?: Array<{ type: string; attrs?: Record<string, Json> }> }
type AdfNode = JsonObject & { type: string }
/** The coloured boxes of Atlassian, by what they say. */
const PANELS: Readonly<Record<Tone, string>> = { note: 'info', tip: 'success', important: 'note', warning: 'warning', caution: 'error' }
const TONE_OF: Readonly<Record<string, Tone>> = { ...Object.fromEntries(Object.entries(PANELS).map(([tone, panel]) => [panel, tone as Tone])), tip: 'tip' }

const said = (value: Json | undefined): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
const named = (kind: string, name: string): string => (name === '' ? kind : `${kind} "${name}"`)

// ── From Atlassian ─────────────────────────────────────────────────────────────

export function readAdf(doc: Json | undefined, has: Has = {}): { blocks: Block[]; there: There<Json> } {
  const there = new There<Json>(has)
  const node = doc as Node | null | undefined
  return { blocks: node?.content ? blocksIn(node.content, there) : [], there }
}

const blocksIn = (nodes: readonly Node[] | undefined, there: There<Json>): Block[] => (nodes ?? []).flatMap((node) => blockIn(node, there))

function blockIn(node: Node, there: There<Json>): Block[] {
  const { attrs = {}, content, marks } = node
  if (marks?.some(({ type }) => type === 'alignment' || type === 'indentation')) there.lost.add('how paragraphs are set')
  switch (node.type) {
    case 'paragraph': {
      const inside = joined(inlinesIn(content, there))
      return inside.length === 0 ? [] : [{ kind: 'paragraph', inside }]
    }
    case 'heading': return [{ kind: 'heading', level: Math.min(6, Math.max(1, Number(attrs.level) || 1)) as 1, inside: inlinesIn(content, there).map((piece) => (piece.kind === 'break' ? { kind: 'text', text: ' ' } : piece)) }]
    case 'codeBlock': return [{ kind: 'code', text: (content ?? []).map(({ text = '' }) => text).join(''), language: said(attrs.language) || null }]
    case 'blockquote': return [{ kind: 'quote', blocks: blocksIn(content, there) }]
    case 'rule': return [{ kind: 'line' }]
    case 'bulletList':
    case 'orderedList': return [{ kind: 'list', isNumbered: node.type === 'orderedList', from: node.type === 'orderedList' ? (typeof attrs.order === 'number' ? attrs.order : 1) : 1, items: (content ?? []).map((item) => ({ blocks: blocksIn(item.content, there), done: null })) }]
    case 'taskList': return [{ kind: 'list', isNumbered: false, from: 1, items: tasksIn(content ?? [], there) }]
    case 'decisionList': {
      there.lost.add('decisions')
      return [{ kind: 'list', isNumbered: false, from: 1, items: (content ?? []).map((item) => ({ blocks: [{ kind: 'paragraph', inside: inlinesIn(item.content, there) }], done: null })) }]
    }
    case 'table': return [tableIn(content ?? [], there)]
    case 'panel': {
      const tone = TONE_OF[said(attrs.panelType)]
      if (tone === undefined || !there.has.boxes) there.lost.add('coloured boxes')
      if (there.has.boxes) return [{ kind: 'quote', box: { kind: 'notice', tone: tone ?? 'note', title: null }, blocks: blocksIn(content, there) }]
      return [{ kind: 'quote', blocks: blocksIn(content, there) }]
    }
    case 'expand':
    case 'nestedExpand': {
      if (there.has.boxes) return [{ kind: 'quote', box: { kind: 'fold', title: said(attrs.title) }, blocks: blocksIn(content, there) }]
      there.lost.add('parts that open and close')
      const title = said(attrs.title)
      return [...(title === '' ? [] : [{ kind: 'paragraph' as const, inside: [{ kind: 'text' as const, text: title, strong: true as const }] }]), ...blocksIn(content, there)]
    }
    case 'layoutSection': {
      there.lost.add('columns')
      return (content ?? []).flatMap((column) => blocksIn(column.content, there))
    }
    case 'blockCard':
    case 'embedCard': return said(attrs.url) === '' ? [there.part('card', node as Json, false)] : [{ kind: 'paragraph', inside: [{ kind: 'text', text: said(attrs.url), link: said(attrs.url) }] }]
    case 'mediaSingle':
    case 'mediaGroup': return [there.part(mediaName(content ?? []), node as Json, false)]
    case 'extension':
    case 'bodiedExtension': return [there.part(named('macro', said(attrs.extensionKey)), node as Json, false)]
    // a later kind of block may hold words like the ones that are known
    default: return [there.part(node.type ?? 'part', node as Json, false)]
  }
}
const mediaName = (nodes: readonly Node[]): string => named(nodes.length > 1 ? `${nodes.length} files` : 'file', nodes.length > 1 ? '' : said(nodes[0]?.attrs?.alt) || said(nodes[0]?.attrs?.__fileName))

/** A list below a thing to do stands beside it, and not inside of it. */
function tasksIn(nodes: readonly Node[], there: There<Json>): ListItem[] {
  const items: ListItem[] = []
  for (const node of nodes) {
    if (node.type === 'taskList') {
      const inner: Block = { kind: 'list', isNumbered: false, from: 1, items: tasksIn(node.content ?? [], there) }
      if (items.length === 0) items.push(...inner.items)
      else items.at(-1)!.blocks.push(inner)
    } else {
      const blocks = node.type === 'blockTaskItem' ? blocksIn(node.content, there) : [{ kind: 'paragraph' as const, inside: joined(inlinesIn(node.content, there)) }]
      items.push({ blocks, done: node.attrs?.state === 'DONE' })
    }
  }
  return items
}

function tableIn(rows: readonly Node[], there: There<Json>): Block {
  const cellsOf = (row: Node) => row.content ?? []
  const all = rows.map((row) => cellsOf(row).map((cell) => {
    const { colspan, rowspan, background } = cell.attrs ?? {}
    if ((typeof colspan === 'number' && colspan > 1) || (typeof rowspan === 'number' && rowspan > 1)) there.lost.add('joined cells')
    if (typeof background === 'string' && background !== '') there.lost.add('colours')
    if (cell.content?.some(({ type }) => type !== 'paragraph')) there.lost.add('lists and boxes in cells')
    return inlineOf(blocksIn(cell.content, there))
  }))
  const isHead = rows[0] !== undefined && cellsOf(rows[0]).length > 0 && cellsOf(rows[0]).every(({ type }) => type === 'tableHeader')
  if (rows.some((row, index) => !(isHead && index === 0) && cellsOf(row).some(({ type }) => type === 'tableHeader'))) there.lost.add('a head at the side of a table')
  return { kind: 'table', sides: [], head: isHead ? all[0]! : null, rows: isHead ? all.slice(1) : all }
}

const inlinesIn = (nodes: readonly Node[] | undefined, there: There<Json>): Inline[] => (nodes ?? []).flatMap((node) => inlineIn(node, there))

function inlineIn(node: Node, there: There<Json>): Inline[] {
  const { attrs = {} } = node
  switch (node.type) {
    case 'text': {
      const look: Look = {}
      for (const mark of node.marks ?? []) {
        if (mark.type === 'strong' || mark.type === 'em' || mark.type === 'code') look[mark.type] = true
        else if (mark.type === 'strike') look.struck = true
        else if (mark.type === 'underline') look.underlined = true
        else if (mark.type === 'subsup') look[mark.attrs?.type === 'sup' ? 'sup' : 'sub'] = true
        else if (mark.type === 'link') look.link = said(mark.attrs?.href)
        else if (mark.type === 'annotation') there.lost.add('remarks on words')
        else there.lost.add('colours')
      }
      return (node.text ?? '').split('\n').flatMap((text, index): Inline[] => [...(index > 0 ? [{ kind: 'break' as const }] : []), { kind: 'text', ...look, text }])
    }
    case 'hardBreak': return [{ kind: 'break' }]
    case 'mention': return [{ kind: 'mention', id: said(attrs.id), name: said(attrs.text).replace(/^@/, '') || said(attrs.id) }]
    case 'emoji': return [{ kind: 'text', text: said(attrs.text) || said(attrs.shortName) }]
    case 'inlineCard': return said(attrs.url) === '' ? [there.part('card', node as Json, true)] : [{ kind: 'text', text: said(attrs.url), link: said(attrs.url) }]
    case 'date': return [there.part(`date ${dayOf(said(attrs.timestamp))}`, node as Json, true)]
    case 'status': return [there.part(named('status', said(attrs.text)), node as Json, true)]
    // it asks the reader to write something, and says nothing itself
    case 'placeholder': return []
    case 'mediaInline': return [there.part(mediaName([node]), node as Json, true)]
    case 'inlineExtension': return [there.part(named('macro', said(attrs.extensionKey)), node as Json, true)]
    default: return [there.part(node.type ?? 'part', node as Json, true)]
  }
}
function dayOf(timestamp: string): string {
  const at = new Date(Number(timestamp))
  return timestamp === '' || Number.isNaN(at.getTime()) ? '' : at.toISOString().slice(0, 10)
}

// ── To Atlassian ─────────────────────────────────────────────────────────────

/** `nested`: in a part that opens and stands in another one, or in a cell. */
type Place = Holder | 'nested'
const LISTS = ['bulletList', 'orderedList', 'taskList']
const MOST = ['paragraph', ...LISTS, 'heading', 'codeBlock', 'rule', 'mediaSingle', 'mediaGroup', 'decisionList', 'extension']
/** What a place can hold, as Atlassian's schema says it. What cannot stand there is written as paragraphs. */
const FITS: Readonly<Record<Exclude<Place, 'page'>, readonly string[]>> = {
  list: ['paragraph', ...LISTS, 'codeBlock', 'mediaSingle', 'extension'],
  quote: ['paragraph', 'bulletList', 'orderedList', 'codeBlock', 'mediaSingle', 'mediaGroup', 'extension'],
  notice: [...MOST, 'blockCard'],
  nested: [...MOST, 'panel', 'blockquote'],
  cell: [...MOST, 'panel', 'blockquote', 'blockCard', 'embedCard', 'nestedExpand'],
  fold: [...MOST, 'panel', 'blockquote', 'blockCard', 'embedCard', 'table', 'nestedExpand'],
}
const fits = (place: Place, type: string): boolean => place === 'page' || FITS[place].includes(type)

/** A file that lies at the page, as a document shows it. */
export interface PictureFile { id: string; collection: string }
interface WriteHow { parts?: Parts<Json> | undefined; /** The files of the page, by their names. */ files?: ReadonlyMap<string, PictureFile> | undefined; /** In front of the numbers of things to do, so that no two of a page are the same. */ tasks?: string | undefined }

/** `parts`: those of the text that this one takes the place of. */
export function writeAdf(blocks: readonly Block[], parts?: Parts<Json>, { files, tasks }: Pick<WriteHow, 'files' | 'tasks'> = {}): JsonObject {
  return { type: 'doc', version: 1, content: new Writer({ parts, files, tasks }).blocks(blocks, 'page') }
}

class Writer {
  private readonly parts: Parts<Json> | undefined
  private readonly files: WriteHow['files']
  private readonly of: string
  private tasks = 0
  constructor({ parts, files, tasks = '' }: WriteHow) {
    this.parts = parts
    this.files = files
    this.of = tasks
  }

  blocks(blocks: readonly Block[], place: Place): AdfNode[] {
    return blocks.flatMap((block) => this.block(block, place))
  }

  private block(block: Block, place: Place): AdfNode[] {
    switch (block.kind) {
      case 'paragraph': return this.paragraph(block.inside)
      case 'heading': {
        if (!fits(place, 'heading')) return this.paragraph(inBold(block.inside))
        const content = this.inlines(block.inside)
        return content.length === 0 ? [] : [{ type: 'heading', attrs: { level: block.level }, content }]
      }
      case 'code': return [{ type: 'codeBlock', ...(block.language !== null && { attrs: { language: block.language } }), ...(block.text !== '' && { content: [{ type: 'text', text: block.text }] }) }]
      case 'quote': {
        if (block.box) return this.box(block.box, block.blocks, place)
        const content = this.blocks(block.blocks, fits(place, 'blockquote') ? 'quote' : place)
        if (!fits(place, 'blockquote')) return content
        return content.length === 0 ? [] : [{ type: 'blockquote', content }]
      }
      case 'list': return inRuns(block.items).flatMap(({ from, isTasks, items }) => {
        // a quote holds no things to do
        if (isTasks && fits(place, 'taskList')) return [this.taskList(items)]
        const content = items.map(({ blocks: some, done }): AdfNode => {
          const inner = this.blocks(done === null ? some : [{ kind: 'paragraph', inside: [{ kind: 'text', text: done ? '☑ ' : '☐ ' }, ...inlineOf(some)] }], 'list')
          return { type: 'listItem', content: inner.length === 0 ? [{ type: 'paragraph', content: [] }] : inner }
        })
        const first = block.from + from
        return [block.isNumbered ? { type: 'orderedList', ...(first !== 1 && { attrs: { order: first } }), content } : { type: 'bulletList', content }]
      })
      case 'table': return fits(place, 'table') ? [this.table(block)] : this.paragraph(inlineOf([block]))
      case 'line': return fits(place, 'rule') ? [{ type: 'rule' }] : []
      case 'part': {
        const { raw, isLine } = rawOf(this.parts, block)
        const node = raw as AdfNode
        if (isLine) return [{ type: 'paragraph', content: [node] }]
        return fits(place, node.type) ? [node] : this.paragraph([{ kind: 'text', text: rawOf(this.parts, block).what }])
      }
    }
  }

  /** Where no box can stand, its title is a line in bold letters, and what is in it stands below. */
  private box(box: Box, blocks: readonly Block[], place: Place): AdfNode[] {
    const isNotice = box.kind === 'notice'
    const type = isNotice ? 'panel' : place === 'page' ? 'expand' : 'nestedExpand'
    const isFit = fits(place, type)
    const title: Inline[] = box.title ? [{ kind: 'text', text: box.title, strong: true }] : []
    const content = this.blocks(blocks, !isFit ? place : isNotice ? 'notice' : type === 'expand' ? 'fold' : 'nested')
    if (!isFit) return [...this.paragraph(title), ...content]
    const all = isNotice ? [...this.paragraph(title), ...content] : content
    return [{ type, attrs: isNotice ? { panelType: PANELS[box.tone] } : { title: box.title }, content: all.length === 0 ? [{ type: 'paragraph', content: [] }] : all }]
  }

  /** A picture stands between two halves of a paragraph, like a macro that is a block. */
  private picture(picture: string, words: string): AdfNode {
    const alt: JsonObject = words === '' ? {} : { alt: words }
    if (/^https?:\/\//i.test(picture)) return { type: 'mediaSingle', attrs: { layout: 'center' }, content: [{ type: 'media', attrs: { type: 'external', url: picture, ...alt } }] }
    const file = this.files?.get(picture)
    if (!file) throw noFile(picture)
    return { type: 'mediaSingle', attrs: { layout: 'center' }, content: [{ type: 'media', attrs: { type: 'file', id: file.id, collection: file.collection, ...alt } }] }
  }

  paragraph(inside: readonly Inline[]): AdfNode[] {
    // a macro that is a block can stand between two halves of a paragraph, and not in it
    const nodes: AdfNode[] = []
    let line: Inline[] = []
    const end = () => {
      const content = this.inlines(joined(line))
      if (content.length > 0) nodes.push({ type: 'paragraph', content })
      line = []
    }
    for (const piece of inside) {
      if (piece.kind === 'part' && !rawOf(this.parts, piece).isLine) {
        end()
        nodes.push(rawOf(this.parts, piece).raw as AdfNode)
      } else if (piece.kind === 'text' && piece.picture !== undefined) {
        end()
        nodes.push(this.picture(piece.picture, piece.text))
      } else line.push(piece)
    }
    end()
    return nodes
  }

  private taskList(items: readonly ListItem[]): AdfNode {
    const content = items.flatMap(({ blocks, done }): AdfNode[] => {
      const isInner = (block: Block): boolean => block.kind === 'list' && block.items.every((item) => item.done !== null)
      const localId = `task-${this.of}${++this.tasks}`
      return [
        { type: 'taskItem', attrs: { localId, state: done ? 'DONE' : 'TODO' }, content: this.inlines(inlineOf(blocks.filter((block) => !isInner(block)))) },
        ...blocks.filter(isInner).map((block) => this.taskList((block as Extract<Block, { kind: 'list' }>).items)),
      ]
    })
    return { type: 'taskList', attrs: { localId: `tasks-${this.of}${++this.tasks}` }, content }
  }

  private table({ head, rows }: Extract<Block, { kind: 'table' }>): AdfNode {
    const all = [...(head ? [head] : []), ...rows]
    const width = Math.max(1, ...all.map((row) => row.length))
    const content = all.map((row, index): AdfNode => ({
      type: 'tableRow',
      content: Array.from({ length: width }, (_, at): AdfNode => {
        const inner = this.paragraph(row[at] ?? [])
        return { type: head && index === 0 ? 'tableHeader' : 'tableCell', attrs: {}, content: inner.length === 0 ? [{ type: 'paragraph', content: [] }] : inner }
      }),
    }))
    return { type: 'table', content }
  }

  inlines(inside: readonly Inline[]): AdfNode[] {
    // beside code only a link may stand, and nothing is higher and lower at once
    const simple = inside.map((piece): Inline => (piece.kind !== 'text' ? piece : piece.code ? { kind: 'text', text: piece.text, code: true, ...(piece.link !== undefined && { link: piece.link }) } : piece.sup ? { ...piece, sub: undefined } : piece))
    return joined(simple).map((piece): AdfNode => {
      switch (piece.kind) {
        case 'break': return { type: 'hardBreak' }
        case 'mention': return { type: 'mention', attrs: { id: piece.id, text: `@${piece.name}` } }
        case 'part': {
          const { raw, isLine, what } = rawOf(this.parts, piece)
          return isLine ? (raw as AdfNode) : { type: 'text', text: what }
        }
        case 'text': {
          const { strong, em, struck, underlined, code, sub, sup, link } = piece
          const names = [strong && 'strong', em && 'em', struck && 'strike', underlined && 'underline', code && 'code'].filter((name) => typeof name === 'string')
          const marks: JsonObject[] = [...(link !== undefined ? [{ type: 'link', attrs: { href: link } }] : []), ...names.map((type) => ({ type })), ...(sub || sup ? [{ type: 'subsup', attrs: { type: sup ? 'sup' : 'sub' } }] : [])]
          return { type: 'text', text: piece.text, ...(marks.length > 0 && { marks }) }
        }
      }
    })
  }
}

export const noFile = (name: string) => new BadInput(`The page has no file "${name}". Add the file to the page first, and then show it.`)

// ── A change that leaves the rest as it is ───────────────────────────────────────────

const EMPTY: AdfNode = { type: 'paragraph', content: [] }
/** `least`: whether something has to stand in it. */
const within = (node: Node, least = true): Inner<Node> => ({
  nodes: node.content ?? [],
  put: (places) => { const content = places.flat(); return { ...node, content: content.length === 0 && least ? [EMPTY as Node] : content } },
})
const HOLDERS = new Set(['listItem', 'blockTaskItem', 'tableCell', 'tableHeader'])

/** The document of a page, node by node. `tasks`: in front of the numbers of new things to do. */
export function adfFormat(parts: Parts<Json>, has: Has, how: Pick<WriteHow, 'files' | 'tasks'>): Format<Node> {
  const writer = new Writer({ parts, ...how })
  return {
    read(nodes) {
      const there = new There<Json>(has)
      return { blocks: blocksIn(nodes, there), there }
    },
    write: (blocks, holder) => writer.blocks(blocks, holder) as Node[],
    columns: (node) => (node.type === 'layoutSection' ? within(node, false) : node.type === 'layoutColumn' ? within(node) : null),
    boxed(node, { box }) {
      if (node.type === 'blockquote') return box ? null : within(node)
      if (box?.kind === 'notice' && node.type === 'panel') {
        const isSame = (TONE_OF[said(node.attrs?.panelType)] ?? 'note') === box.tone
        // a title is nothing that such a box has
        return box.title !== null ? null : within(isSame ? node : { ...node, attrs: { panelType: PANELS[box.tone], ...(node.attrs?.localId === undefined ? {} : { localId: node.attrs.localId }) } })
      }
      return box?.kind === 'fold' && (node.type === 'expand' || node.type === 'nestedExpand') ? within(said(node.attrs?.title) === box.title ? node : { ...node, attrs: { ...node.attrs, title: box.title } }) : null
    },
    // things to do below another one stand beside it here
    entries: (node) => (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'table' || (node.type === 'taskList' && !node.content?.some(({ type }) => type === 'taskList')) ? within(node) : null),
    held: (node) => (HOLDERS.has(node.type ?? '') ? within(node) : null),
    cells: (row) => within(row),
    words: (node) => (node.type === 'paragraph' || node.type === 'heading' || node.type === 'taskItem' ? within(node, false) : null),
    readWords(node) {
      const there = new There<Json>(has)
      return { inside: inlineIn(node, there), there }
    },
    // what cannot stand between words would end the paragraph
    writeWords(inside) {
      if (inside.some((piece) => (piece.kind === 'part' && !rawOf(parts, piece).isLine) || (piece.kind === 'text' && piece.picture !== undefined))) throw new NotInLine()
      return writer.inlines(joined(inside)) as Node[]
    },
    code: (node, { text, language }) => {
      const { language: _, ...attrs } = node.attrs ?? {}
      return { ...node, attrs: { ...attrs, ...(language !== null && { language }) }, content: text === '' ? [] : [{ type: 'text', text }] }
    },
    done: (node, isDone) => (node.type === 'taskItem' || node.type === 'blockTaskItem' ? { ...node, attrs: { ...node.attrs, state: isDone ? 'DONE' : 'TODO' } } : null),
  }
}
