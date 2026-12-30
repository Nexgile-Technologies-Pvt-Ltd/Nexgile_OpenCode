/**
 * What a person who may only suggest types in the text itself (QAL). They correct themselves: a word that they suggested a moment
 * or a day ago gets another letter, loses its end or goes. That changes the suggestion it stands in; it is no second one beside
 * it, which somebody would have to decide as well. A writer's editor does the same with its own marks
 * (`apps/web/src/specs/suggestions/suggest-plugin.ts`); here the service writes them for whoever has no right to.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { ReplaceStep, Transform, type Step } from '@tiptap/pm/transform'
import { proposeSuggestion, replacementOf, suggestionIdOf, suggestionMark, suggestionPartKind, suggestionsIn, SuggestionTargetError, type SuggestionInDoc, type SuggestionPartKind } from './suggestions.ts'

/** What is typed at the edge of the words that this person suggested goes on with them when they wrote these less than this ago. */
export const TYPED_ON_MS = 30_000

export interface TypedSuggestion {
  /** The id of the suggestion that it becomes when it belongs to none of theirs. */
  id: string
  /** What is deleted; `from === to` for none. */
  from: number
  to: number
  /** What is typed in its place. */
  text?: string
  /** This person's own suggestions that nobody decided yet. */
  own: ReadonlySet<string>
  /** Those of `own` that they wrote in less than `TYPED_ON_MS` ago. */
  recent: ReadonlySet<string>
}

const idsOf = (node: ProseMirrorNode | null | undefined, kinds: readonly SuggestionPartKind[]): string[] =>
  (node?.marks ?? []).flatMap((mark) => {
    const kind = suggestionPartKind(mark)
    const id = kind && kinds.includes(kind) ? suggestionIdOf(mark) : null
    return id ? [id] : []
  })

/** The pieces of text in `from..to`: whose suggestion put each in, or strikes it, when it is one of `own`. */
export function ownTextIn(doc: ProseMirrorNode, from: number, to: number, own: Pick<ReadonlySet<string>, 'has'>): { from: number; to: number; put: string | null; struck: string | null }[] {
  const out: { from: number; to: number; put: string | null; struck: string | null }[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true
    const [start, end] = [Math.max(from, pos), Math.min(to, pos + node.nodeSize)]
    const one = (kind: SuggestionPartKind) => (node.isText ? (idsOf(node, [kind]).find((id) => own.has(id)) ?? null) : null)
    if (end > start) out.push({ from: start, to: end, put: one('insert'), struck: one('delete') })
    return false
  })
  return out
}

const lastOf = (pieces: ReturnType<typeof ownTextIn>): string | null => pieces.findLast((piece) => piece.put !== null)?.put ?? pieces.at(-1)?.struck ?? null
const isTheirs = (pieces: ReturnType<typeof ownTextIn>): boolean => pieces.length > 0 && pieces.every((piece) => piece.put !== null || piece.struck !== null)

/** The suggestion of `own` that `from..to` stands in, however long ago it was written: between its letters, or nothing but letters of theirs. */
export function ownAround(doc: ProseMirrorNode, from: number, to: number, own: Pick<ReadonlySet<string>, 'has'>): string | null {
  if (from < to) {
    const pieces = ownTextIn(doc, from, to, own)
    return isTheirs(pieces) ? lastOf(pieces) : null
  }
  const { nodeBefore, nodeAfter } = doc.resolve(from)
  const after = idsOf(nodeAfter, ['insert', 'delete'])
  return idsOf(nodeBefore, ['insert', 'delete']).find((id) => own.has(id) && after.includes(id)) ?? null
}

/** Whether it is one place in the text: its words in one piece, and what it strikes right beside them. */
const isOnePlace = (s: SuggestionInDoc | undefined): boolean =>
  s !== undefined && s.parts.filter((part) => part.kind === 'insert').length < 2 && s.parts.every((part, i) => !part.block && (i === 0 || s.parts[i - 1]!.to === part.from))

/** Where suggestion `id` gets the text that is typed for `from..to`: with its other words when only what it strikes stands between, else behind that. */
function placeOfWords(doc: ProseMirrorNode, id: string, from: number, to: number): number {
  const s = suggestionsIn(doc, id).get(id)
  const words = isOnePlace(s) ? s!.parts.find((part) => part.kind === 'insert') : undefined
  if (words && s!.from <= from && to <= s!.to) return words.to <= from ? words.to : words.from >= to ? words.from : to
  let at = to
  for (let next = doc.resolve(at).nodeAfter; next && idsOf(next, ['delete']).includes(id); next = doc.resolve(at).nodeAfter) at += next.nodeSize
  return at
}

/** The suggestion of theirs that a text typed at `pos` belongs to: the one it stands in, or one it stands at the edge of that they wrote just now. */
function goesInto(doc: ProseMirrorNode, pos: number, { own, recent }: Pick<TypedSuggestion, 'own' | 'recent'>): string | null {
  const { nodeBefore, nodeAfter } = doc.resolve(pos)
  return ownAround(doc, pos, pos, own) ?? [nodeBefore, nodeAfter].flatMap((node) => idsOf(node, ['insert', 'delete'])).find((id) => recent.has(id)) ?? null
}

/**
 * Strikes and writes `input` in `tr` for suggestion `id`. What this person put in goes, and what they struck is not struck twice:
 * a suggestion of theirs that stands wholly in `from..to` has nothing left to say, and `id` strikes its words instead.
 */
function write(tr: Transform, { id, from, to, text = '' }: Pick<TypedSuggestion, 'id' | 'from' | 'to' | 'text'>, pieces: ReturnType<typeof ownTextIn>): void {
  const before = tr.steps.length
  for (const piece of pieces.toReversed()) if (piece.put !== null) tr.delete(piece.from, piece.to)
  const moved = tr.mapping.slice(before)
  const isReplaced = (one: string) => suggestionsIn(tr.docs[before] ?? tr.doc, one).get(one)!.parts.every((part) => !part.block && part.from >= from && part.to <= to)
  const struck = pieces.flatMap((piece) => (piece.put === null && piece.struck !== null && piece.struck !== id ? [{ from: moved.map(piece.from, 1), to: moved.map(piece.to, -1), less: isReplaced(piece.struck) ? piece.struck : id }] : []))
  const end = moved.map(to, -1)
  const start = Math.min(moved.map(from, 1), end)
  const isStriking = pieces.some((piece) => piece.put === null && piece.struck === null)
  // it reads like the words that it replaces
  const nodes = isStriking && text !== '' ? replacementOf(tr.doc, { from: start, to: end, text }) : undefined
  if (isStriking) proposeSuggestion(tr as Transaction, { id, kind: 'delete', from: start, to: end })
  for (const piece of struck) tr.removeMark(piece.from, piece.to, suggestionMark(tr.doc.type.schema, 'delete', piece.less))
  if (text === '') return
  const at = placeOfWords(tr.doc, id, start, end)
  proposeSuggestion(tr as Transaction, { id, kind: 'insert', from: at, to: at, text, ...(nodes ? { nodes } : {}) })
}

/**
 * Writes what they typed: their own suggested words that they delete go, and what they write in or right behind their own words
 * belongs to these. So does what they strike beside a suggestion of a moment ago, letter by letter for example, as long as that
 * stays one place. Anything else is a new suggestion of `id`. The ids whose marks are others now, the one that `text` is in last
 * (`id`, or one of `own`); one of `own` may have no marks any more. Throws `SuggestionTargetError` as `proposeSuggestion` does.
 */
export function proposeTyped(tr: Transform, input: TypedSuggestion): string[] {
  const { id, from, to, own, recent, text = '' } = input
  const { doc } = tr
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > doc.content.size) throw new SuggestionTargetError('range')
  if (from === to && text === '') throw new SuggestionTargetError('empty')
  const pieces = ownTextIn(doc, from, to, own)
  const theirs = pieces.flatMap((piece) => piece.put ?? [])
  const all = suggestionsIn(doc)
  const into = pieces.length === 0 ? goesInto(doc, to, input) : isTheirs(pieces) ? lastOf(pieces) : beside()
  write(tr, { id: into ?? id, from, to, text }, pieces)
  const now = suggestionsIn(tr.doc)
  const changed = new Set([...theirs, ...pieces.flatMap((piece) => (piece.struck !== null && !now.has(piece.struck) ? piece.struck : []))])
  changed.delete(into ?? id)
  return [...changed, into ?? id]

  /** One of a moment ago in the range or at its edges that stays one place with this in it. */
  function beside(): string | null {
    const near = [...pieces.flatMap((piece) => [piece.put, piece.struck]), ...idsOf(doc.resolve(from).nodeBefore, ['insert', 'delete']), ...idsOf(doc.resolve(to).nodeAfter, ['insert', 'delete'])]
    for (const one of new Set(near)) {
      if (one === null || !recent.has(one) || !isOnePlace(all.get(one))) continue
      const trial = new Transform(doc)
      write(trial, { id: one, from, to, text }, pieces)
      if (isOnePlace(suggestionsIn(trial.doc, one).get(one))) return one
    }
    return null
  }
}

/**
 * Writes a change of a shared document one text edit at a time. The shared document compares a line before with the line after, and
 * takes everything between two edits in it for new: a letter that stood between two that went is another letter then, and what
 * was pinned to it (a comment, the caret of somebody else, the place of a word that Undo brings back) stands somewhere else.
 */
export function editInTurn<D, K>(adapter: { read(doc: D, kind: K): ProseMirrorNode; edit(doc: D, kind: K, change: (tr: Transaction) => void, origin: unknown): void }, doc: D, kind: K, change: (tr: Transform) => void, origin: unknown): void {
  const all = new Transform(adapter.read(doc, kind))
  change(all)
  const turns: Step[][] = []
  for (const step of all.steps) {
    const last = turns.at(-1)
    if (last && !(step instanceof ReplaceStep)) last.push(step)
    else turns.push([step])
  }
  for (const steps of turns) adapter.edit(doc, kind, (tr) => steps.forEach((step) => tr.step(step)), origin)
}
