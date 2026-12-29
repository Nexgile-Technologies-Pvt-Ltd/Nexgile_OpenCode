/**
 * Places of a long document, found by the block that holds them. ProseMirror's `resolve` and `nodeAt` walk over every block that stands
 * before a place: asked for each of the 1,900 criteria of a text of 8,000 blocks, that was a third of a second in which the page
 * stood still. This reads once where the blocks begin.
 */
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'

export interface PlaceInBlock {
  /** The place as its block sees it, whose content is depth 0; as the document sees it where it is in no block. */
  at: ResolvedPos
  /** What a position of `at` lacks to be one of the document. */
  offset: number
}

export interface TopBlocks {
  /** `doc.nodeAt(pos)`. */
  nodeAt(pos: number): ProseMirrorNode | null
  /** `doc.resolve(pos)`, from the block that `pos` is in. */
  resolve(pos: number): PlaceInBlock
}

export function topBlocks(doc: ProseMirrorNode): TopBlocks {
  const starts: number[] = []
  doc.forEach((_block, offset) => starts.push(offset))
  /** The block that holds `pos` or begins there; -1 behind the last one. */
  const indexAt = (pos: number): number => {
    if (pos < 0 || pos >= doc.content.size) return -1
    let [low, high] = [0, starts.length - 1]
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle]! <= pos) low = middle
      else high = middle - 1
    }
    return low
  }
  return {
    nodeAt(pos) {
      const index = indexAt(pos)
      if (index === -1) return null
      const block = doc.child(index)
      const start = starts[index]!
      return pos === start ? block : block.nodeAt(pos - start - 1)
    },
    resolve(pos) {
      const index = indexAt(pos)
      const start = index === -1 ? pos : starts[index]!
      return pos === start ? { at: doc.resolve(pos), offset: 0 } : { at: doc.child(index).resolve(pos - start - 1), offset: start + 1 }
    },
  }
}

/** `at.before(depth)` as a position of the document; of the block itself (depth 0 in it) where it begins. */
export const beforeOf = ({ at, offset }: PlaceInBlock, depth: number): number => (depth === 0 ? offset - 1 : at.before(depth) + offset)
