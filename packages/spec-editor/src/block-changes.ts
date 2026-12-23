/**
 * SGN-6: one suggestion that turns top-level blocks into others, as small as the change is: where only words of a block
 * change, those words are suggested in their place (`12` struck through, `14` beside it), and a block that changes in any
 * other way is suggested whole (`proposeBlockSuggestion`). Whoever reads a list of ten criteria sees the one number that
 * is new in it.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { serializeSpecDoc } from './codec.ts'
import { blockSuggestionOf, decideSuggestion, proposeBlockSuggestion, proposeSuggestion, type ProposedBlockSuggestion, type SuggestionKind } from './suggestions.ts'

/** A piece of a text block's words, by positions in the document. */
interface WordChange {
  kind: SuggestionKind
  from: number
  to: number
  text: string
}

/** What a block remembers of the text it was read from, and of a suggestion. */
const OF_THE_TEXT = new Set(['src', 'srcHash', 'gap', 'srcNext', 'suggestion'])
const sameAttrs = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => OF_THE_TEXT.has(k) || JSON.stringify(a[k]) === JSON.stringify(b[k]))

/** What stands in a text for what is no text: every position of a block is one character of `textOf`. */
const OBJECT = '\ufffc'
const textOf = (block: ProseMirrorNode) => block.textBetween(0, block.content.size, undefined, OBJECT)
/** Whether a word goes on across the place `at` of a text: `1.2`, `sign-in` and `don't` are one. */
const inWord = (text: string, at: number) => /[\p{L}\p{M}\p{N}_][.,'’-]?$/u.test(text.slice(Math.max(0, at - 3), at)) && /^[.,'’-]?[\p{L}\p{M}\p{N}_]/u.test(text.slice(at, at + 3)) && !/[.,'’-]{2}/.test(text.slice(Math.max(0, at - 1), at + 1))

/** The changed words between two blocks of the same shape, from the first; null when more than words changed. */
function wordChanges(a: ProseMirrorNode, b: ProseMirrorNode, at: number): WordChange[] | null {
  if (a.type.name !== b.type.name || !sameAttrs(a.attrs, b.attrs)) return null
  if (!a.isTextblock) {
    if (a.childCount !== b.childCount) return null
    const out: WordChange[] = []
    let refused = false
    a.forEach((child, offset, i) => {
      const inside = refused ? null : wordChanges(child, b.child(i), at + 1 + offset)
      if (inside) out.push(...inside)
      else refused = true
    })
    return refused ? null : out
  }
  const start = a.content.findDiffStart(b.content)
  if (start === null) return []
  const ends = a.content.findDiffEnd(b.content)!
  // repeated letters can make the two ends pass the start (`11` and `111`)
  const passed = Math.max(0, start - Math.min(ends.a, ends.b))
  let [from, toA, toB] = [start, ends.a + passed, ends.b + passed]
  // whole words: `12` and `14`, not `2` and `4`
  const [was, now] = [textOf(a), textOf(b)]
  while (inWord(was, from) || inWord(now, from)) from--
  while (inWord(was, toA) || inWord(now, toB)) {
    toA++
    toB++
  }
  const added = now.slice(from, toB)
  if (added.includes(OBJECT)) return null
  return [{ kind: from === toA ? 'insert' : added === '' ? 'delete' : 'replace', from: at + 1 + from, to: at + 1 + toA, text: added }]
}

const markdownOf = (block: ProseMirrorNode) => serializeSpecDoc({ type: 'doc', content: [block.toJSON()] }, { eol: '\n', finalNewline: true }).trimEnd()

/** Whether `changes`, once accepted, make `block` say `wanted`: marks that stand differently, or a mark of somebody else, do not. */
function comesTo(block: ProseMirrorNode, changes: readonly WordChange[], from: number, wanted: ProseMirrorNode, id: string): boolean {
  const { schema } = block.type
  const tr = EditorState.create({ doc: schema.topNodeType.create(null, [block]) }).tr
  try {
    for (const c of [...changes].reverse()) proposeSuggestion(tr, { ...c, id, from: c.from - from, to: c.to - from })
    decideSuggestion(tr, id, 'accept')
    return tr.doc.childCount === 1 && markdownOf(tr.doc.child(0)) === markdownOf(wanted)
  } catch {
    return false
  }
}

/**
 * Suggests under `id` that the top-level blocks between `from` and `to` become `blocks`. Throws `SuggestionTargetError` as
 * `proposeBlockSuggestion` does; `tr` may have some of the change then.
 */
export function proposeBlocksChange(tr: Transaction, { id, from, to, blocks }: ProposedBlockSuggestion): void {
  const old: Array<{ node: ProseMirrorNode; pos: number }> = []
  if (from < to) tr.doc.nodesBetween(from, to, (node, pos) => (old.push({ node, pos }), false))
  const changes = old.length === blocks.length ? old.map(({ node, pos }, i) => {
    const found = blockSuggestionOf(node) ? null : wordChanges(node, blocks[i]!, pos)
    return found && comesTo(node, found, pos, blocks[i]!, id) ? found : null
  }) : [null]
  if (changes.some((c) => c === null)) return proposeBlockSuggestion(tr, { id, from, to, blocks })
  // from the end, so that the earlier positions stay right
  for (const change of changes.flatMap((c) => c!).reverse()) proposeSuggestion(tr, { ...change, id })
}
