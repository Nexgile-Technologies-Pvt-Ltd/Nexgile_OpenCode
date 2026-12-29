/** What an action does with a text of a system: read it, write it new, write it in place of another one, and add something to it. */
import type { Json } from '../../json.ts'
import { type Block, losesNothing, markdownOf, type Parts, type There, treeOf } from './there.ts'

/** A text over there as Markdown, and the other way round. */
export interface TextWay {
  read(value: Json | undefined): string
  written(markdown: string): Json
  /** In place of the text that is there. Whatever Markdown cannot say goes back to where it was. */
  instead(before: Json | undefined, markdown: string, mayLose: boolean): Json
  /** Behind the text that is there, which stays as it is. */
  behind(before: Json | undefined, markdown: string): Json
}

const MAY_LOSE = 'Write "addText" to add something to it, or "mayLose: true" when it may go.'
export function wayOf<Raw>({ parsed, write, joined }: { parsed(value: Json | undefined): { blocks: Block[]; there: There<Raw> }; write(blocks: Block[], parts?: Parts<Raw>): Json; joined(before: Json | undefined, added: Json): Json }): TextWay {
  const written = (markdown: string) => write(treeOf(markdown))
  return {
    read: (value) => markdownOf(parsed(value).blocks),
    written,
    instead(before, markdown, mayLose) {
      const { there } = parsed(before)
      const blocks = treeOf(markdown)
      losesNothing(there, blocks, { isAllowed: mayLose, instead: MAY_LOSE })
      return write(blocks, there.parts)
    },
    behind: (before, markdown) => joined(before, written(markdown)),
  }
}
