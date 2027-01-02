/**
 * What the texts of all systems share. A text that a system wrote is read into the tree of `@nexgile/agent-spec/text-tree`. What Markdown cannot say,
 * such as a macro or a file between two paragraphs, stands there by its name and its number, and goes back to where it was when the text is written.
 */
import { type Block, type Box, elsewhere, type Has, type Inline, type ListItem, markdownOf, meantMarkdown, meantTree, partOf, partText, type Tone, treeOf } from '@nexgile/agent-spec/text-tree'
import { BadInput } from '../../calls/fill.ts'

export type { Block, Box, Has, Inline, ListItem, Tone }
export { markdownOf, meantMarkdown, meantTree, treeOf }
/** Most systems have nothing above or below the line. */
export const LETTERS_ONLY = { littleAsLetters: true } as const satisfies Has

/** `raw`: as the system wrote it. `isLine`: it stands between words, and not between paragraphs. */
export interface Part<Raw> { raw: Raw; isLine: boolean; what: string }

/** A text while it is read. */
export class There<Raw> {
  readonly parts = new Map<string, Part<Raw>>()
  /** What a text cannot say and cannot name either, in the words of people: "colours". It is gone when somebody writes the whole text anew. */
  readonly lost = new Set<string>()
  /** What this system has beside the usual, in our words. */
  readonly has: Has
  constructor(has: Has = {}) {
    this.has = has
  }

  /** `known`: by what it is known again, where the system writes the same thing in another way each time, such as with a new link for an hour. */
  part(what: string, raw: Raw, isLine: boolean, known?: string): Inline & Block {
    const part = partOf(what, known ?? (typeof raw === 'string' ? raw : JSON.stringify(raw)))
    this.parts.set(part.id, { raw, isLine, what: part.what })
    return part
  }
}
export type Parts<Raw> = ReadonlyMap<string, Part<Raw>>

/** The part of this number as the system wrote it. */
export function rawOf<Raw>(parts: Parts<Raw> | undefined, { what, id }: { what: string; id: string }): Part<Raw> {
  const part = parts?.get(id)
  if (!part) throw new BadInput(`The text names "${partText({ what, id })}", which is not there. Such a part can only stay in the text that it was read from.`)
  return part
}

/** What would be gone if this text took the place of the one that is there. `BadInput` says so, unless somebody wants it. */
export function losesNothing<Raw>(there: Pick<There<Raw>, 'parts' | 'lost'>, blocks: readonly Block[], { isAllowed, instead }: { isAllowed: boolean; instead: string }): void {
  if (isAllowed) return
  const named = new Set(partsIn(blocks))
  const gone = [...[...there.parts].filter(([id]) => !named.has(id)).map(([, { what }]) => what), ...there.lost]
  if (gone.length === 0) return
  const words = [...new Set(gone)]
  throw new BadInput(`The text that is there has something that would be gone: ${words.slice(0, 10).join(', ')}${words.length > 10 ? ` and ${words.length - 10} more` : ''}. ${instead}`)
}
function partsIn(blocks: readonly Block[]): string[] {
  const inside = (pieces: readonly Inline[]) => pieces.flatMap((piece) => (piece.kind === 'part' ? [piece.id] : []))
  return blocks.flatMap((block): string[] => {
    switch (block.kind) {
      case 'paragraph':
      case 'heading': return inside(block.inside)
      case 'quote': return partsIn(block.blocks)
      case 'list': return block.items.flatMap((item) => partsIn(item.blocks))
      case 'table': return [...(block.head ?? []), ...block.rows.flat()].flatMap(inside)
      case 'part': return [block.id]
      default: return []
    }
  })
}

/** A link that shows another address than the one it opens says where it leads: strangers read the text, and they know the writer. */
function saysWhere(blocks: readonly Block[]): Block[] {
  const inside = (pieces: readonly Inline[]): Inline[] => pieces.flatMap((piece) => {
    const host = piece.kind === 'text' && piece.link !== undefined ? elsewhere(piece.text, piece.link) : null
    return host === null ? [piece] : [piece, { kind: 'text', text: ` (${host})` }]
  })
  return blocks.map((block): Block => {
    switch (block.kind) {
      case 'paragraph':
      case 'heading': return { ...block, inside: inside(block.inside) }
      case 'quote': return { ...block, blocks: saysWhere(block.blocks) }
      case 'list': return { ...block, items: block.items.map((item) => ({ ...item, blocks: saysWhere(item.blocks) })) }
      case 'table': return { ...block, head: block.head?.map(inside) ?? null, rows: block.rows.map((row) => row.map(inside)) }
      default: return block
    }
  })
}
/** Markdown for a system that reads it itself and shows it to strangers. What nothing is wrong with stays letter for letter. */
export function markdownForStrangers(text: string): string {
  const tree = meantTree(text, LETTERS_ONLY)
  const said = saysWhere(tree)
  return JSON.stringify(said) === JSON.stringify(tree) ? meantMarkdown(text, LETTERS_ONLY) : markdownOf(said)
}

/** Entries that are things to do stand in a list of their own in most systems. */
export function inRuns(items: readonly ListItem[]): Array<{ from: number; isTasks: boolean; items: ListItem[] }> {
  const runs: Array<{ from: number; isTasks: boolean; items: ListItem[] }> = []
  items.forEach((item, index) => {
    const isTasks = item.done !== null
    const last = runs.at(-1)
    if (last?.isTasks === isTasks) last.items.push(item)
    else runs.push({ from: index, isTasks, items: [item] })
  })
  return runs
}
export const inBold = (inside: readonly Inline[]): Inline[] => inside.map((piece) => (piece.kind === 'text' && !piece.code ? { ...piece, strong: true } : piece))
