/** What an action does with a text of a system: read it, write it new, write it in place of another one, and add something to it. */
import type { Json } from '../../json.ts'
import { type Block, type Has, type Inline, losesNothing, markdownOf, type Parts, type There, meantTree } from './there.ts'

/** What a text needs from the page at which it stands: its files, by their names. */
export type Files = ReadonlyMap<string, { id: string; collection: string }>
/** A text over there as Markdown, and the other way round. */
export interface TextWay {
  read(value: Json | undefined): string
  written(markdown: string, files?: Files): Json
  /** In place of the text that is there. What Markdown cannot say goes back to where it was, or stays at all where nothing else changes. */
  instead(before: Json | undefined, markdown: string, mayLose: boolean, files?: Files): Json
  /** Behind the text that is there, which stays as it is. */
  behind(before: Json | undefined, markdown: string, files?: Files): Json
  /** The files of the page that it shows, by their names. */
  shows(markdown: string): string[]
}

const MAY_LOSE = 'Write "addText" to add something to it, or "mayLose: true" when it may go.'
interface Way<Raw> {
  /** What this system has beside the usual. */
  has?: Has
  parsed(value: Json | undefined): { blocks: Block[]; there: There<Raw> }
  write(blocks: Block[], parts?: Parts<Raw>, files?: Files): Json
  joined(before: Json | undefined, added: Json): Json
  /** Block by block: whatever reads the same stays as the system wrote it. Without it, the whole text is written anew. */
  changed?(before: Json | undefined, blocks: Block[], there: There<Raw>, files?: Files): { value: Json; lost: Set<string> }
}
export function wayOf<Raw>({ has = {}, parsed, write, joined, changed }: Way<Raw>): TextWay {
  const written = (markdown: string, files?: Files) => write(meantTree(markdown, has), undefined, files)
  return {
    read: (value) => markdownOf(parsed(value).blocks),
    written,
    instead(before, markdown, mayLose, files) {
      const { there } = parsed(before)
      const blocks = meantTree(markdown, has)
      const made = changed?.(before, blocks, there, files)
      losesNothing({ parts: there.parts, lost: made?.lost ?? there.lost }, blocks, { isAllowed: mayLose, instead: MAY_LOSE })
      return made ? made.value : write(blocks, there.parts, files)
    },
    behind: (before, markdown, files) => joined(before, written(markdown, files)),
    shows: (markdown) => [...new Set(picturesIn(meantTree(markdown, has)))],
  }
}
/** The next one of a text that is changed with the same words gets the same signs, and another text others. */
export function signOf(text: string): string {
  let sum = 0x811c9dc5
  for (let i = 0; i < text.length; i++) sum = Math.imul(sum ^ text.charCodeAt(i), 0x01000193)
  return (sum >>> 0).toString(16).padStart(8, '0')
}

const picturesIn = (blocks: readonly Block[]): string[] => blocks.flatMap((block): string[] => {
  const inside = (pieces: readonly Inline[]) => pieces.flatMap((piece) => (piece.kind === 'text' && piece.picture !== undefined && !/^https?:\/\//i.test(piece.picture) ? [piece.picture] : []))
  switch (block.kind) {
    case 'paragraph':
    case 'heading': return inside(block.inside)
    case 'quote': return picturesIn(block.blocks)
    case 'list': return block.items.flatMap((item) => picturesIn(item.blocks))
    case 'table': return [...(block.head ?? []), ...block.rows.flat()].flatMap(inside)
    default: return []
  }
})
