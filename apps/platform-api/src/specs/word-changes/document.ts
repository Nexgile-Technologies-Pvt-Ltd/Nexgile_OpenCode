/**
 * OLD-6: other words in the live text of a feature document (docs/specs/terms.md, "Change a word everywhere").
 *
 * A rule is found again by its id and by the words it had, for somebody may have typed since. Only the words that differ are
 * written, one by one, so everything else keeps its marks, and comments stay where they are. Nothing is written where a
 * suggestion waits on one of these words.
 *
 * After the change the document has the same rules as before, those of the change with their new words and all others with their
 * old ones: `SpoiledDocument` else, and then nothing of the change is kept.
 */
import { FEATURE_RULE_LIMITS } from '@nexgile/platform-client'
import { N, suggestionPartKind, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { splitRuleRef, type FeatureRule } from '@nexgile/spec-model/feature-rules'
import { rulesWithValues, ruleWords } from '@nexgile/spec-model/rule-values'
import { wordHunks } from '@nexgile/spec-model/word-changes'
import { wordingKey } from '../rule-certainty.ts'
import { lineAt, type Letter, type RuleInText } from '../rule-checks/correction.ts'
import { textBlocks, type LiveDoc } from '../rule-ids.ts'

type Transaction = Parameters<Parameters<CollabDocAdapter['edit']>[2]>[0]
type LiveText = { doc: LiveDoc; adapter: CollabDocAdapter; kind: SpecDocumentKind }

/** A line as it was, for one whose words had marks of their own that the new ones cannot have. */
export type SavedLine = unknown[]

export interface LineEdit {
  id: string
  /** The words that shall stand there. */
  right: string
  /** The line as it was before the change that is taken back. */
  saved: SavedLine | null
}
export interface RuleEdit extends LineEdit, RuleInText {}
export interface HeadingEdit extends LineEdit {
  /** What the heading says now. */
  now: string
}

export interface Written {
  /** What was written, with the line as it was where that is needed to bring it back. */
  done: Map<string, SavedLine | null>
  /** Where something waits on the words, or the line is not there. */
  refused: string[]
}

/** The document would have other rules than it should: `ids` are those of the change that did not come out right; none: it cannot be told which. */
export class SpoiledDocument extends Error {
  constructor(readonly ids: readonly string[]) {
    super('the change of words would change more than the words')
  }
}

const keyOf = (rule: Pick<FeatureRule, 'text'>) => wordingKey(rule.text.slice(0, FEATURE_RULE_LIMITS.ruleChars))
const rulesIn = ({ doc, adapter, kind }: LiveText): FeatureRule[] => rulesWithValues(adapter.toMarkdown(doc, kind))

/** Writes `right` on the line that starts at `pos`, its id left as it is. False when it cannot be; the line's old content when the new words lose marks. */
function writeLine(tr: Transaction, pos: number, right: string, saved: SavedLine | null, isRule: boolean): { saved: SavedLine | null } | false {
  const line = lineAt(tr.doc, pos)
  if (!line || line.letters.length === 0) return false
  const { parent } = tr.doc.resolve(pos)
  if (saved) {
    // nothing may wait on a line whose every sign is written again
    let waits = false
    parent.descendants((node) => void (waits ||= node.marks.some((m) => suggestionPartKind(m) !== null)))
    if (waits) return false
    tr.replaceWith(pos, pos + parent.content.size, tr.doc.type.schema.nodeFromJSON({ type: parent.type.name, attrs: parent.attrs, content: saved }).content)
    return { saved: null }
  }
  const { letters, inserted } = line
  const text = letters.map((l) => l.char).join('')
  const start = isRule ? text.length - splitRuleRef(text.trimStart()).rest.length : 0
  const hunks = wordHunks(text.slice(start), right)
  if (hunks.length === 0) return false
  const old = parent.content.toJSON() as SavedLine
  let isMixed = false
  for (const hunk of hunks.toReversed()) {
    const gone = letters.slice(start + hunk.from, start + hunk.to)
    const before = letters[start + hunk.from - 1]
    const from = gone[0]?.pos ?? (before ? before.pos + 1 : letters[start + hunk.from]!.pos)
    const to = gone.length > 0 ? gone.at(-1)!.pos + 1 : from
    const near: Letter | undefined = gone[0] ?? before ?? letters[start + hunk.from]
    if (gone.some((l) => l.fixed) || near?.fixed || inserted.some((at) => at >= from && at <= to && (gone.length > 0 ? at > from && at < to : true))) return false
    const marksAt = (l: Letter) => tr.doc.nodeAt(l.pos)!.marks
    const marks = marksAt(near!)
    if (gone.some((l) => !sameMarks(marksAt(l), marks))) isMixed = true
    if (hunk.text === '') tr.delete(from, to)
    else tr.replaceWith(from, to, tr.doc.type.schema.text(hunk.text, marks))
  }
  return { saved: isMixed ? old : null }
}

const sameMarks = (a: ReturnType<Transaction['doc']['resolve']>['parent']['marks'], b: typeof a) => a.length === b.length && a.every((m, i) => m.eq(b[i]!))

/** Writes other words on these rules' lines. To be called inside a change of the document. */
export function writeRules(live: LiveText, edits: readonly RuleEdit[]): Written {
  const { markdown, of } = textBlocks(live.doc, live.adapter, live.kind)
  const before = rulesWithValues(markdown)
  const placesOf = Map.groupBy(before.map((rule, i) => ({ rule, i })), ({ rule }) => JSON.stringify([rule.ref, keyOf(rule)]))
  const out: Written = { done: new Map(), refused: [] }
  const found: Array<{ edit: RuleEdit; i: number; pos: number }> = []
  for (const edit of edits) {
    const place = placesOf.get(JSON.stringify([edit.ref, edit.key]))?.[edit.nth]
    const block = place ? of(place.rule.line) : null
    if (!place || !block || block.leaving) out.refused.push(edit.id)
    else found.push({ edit, i: place.i, pos: block.pos })
  }
  if (found.length === 0) return out
  // from the end, so that the places before stay as they are
  found.sort((a, b) => b.pos - a.pos)
  const rightAt = new Map<number, RuleEdit>()
  live.adapter.edit(
    live.doc,
    live.kind,
    (tr) => {
      for (const { edit, i, pos } of found) {
        const written = writeLine(tr, pos, ruleWords(edit.right), edit.saved, true)
        if (written === false) out.refused.push(edit.id)
        else {
          out.done.set(edit.id, written.saved)
          rightAt.set(i, edit)
        }
      }
    },
    'word-changes',
  )
  const after = rulesIn(live)
  const spoiled = after.length === before.length ? [...rightAt].filter(([i, e]) => keyOf(after[i]!) !== wordingKey(e.right) || after[i]!.ref !== before[i]!.ref).map(([, e]) => e.id) : []
  const others = after.length !== before.length || after.some((r, i) => !rightAt.has(i) && (keyOf(r) !== keyOf(before[i]!) || r.ref !== before[i]!.ref))
  if (spoiled.length > 0 || others) throw new SpoiledDocument(spoiled)
  return out
}

/** Writes other words into headings: every heading that says exactly this, or with `first` only the one the text begins with. To be called inside a change of the document. */
export function writeHeadings(live: LiveText, edits: readonly HeadingEdit[], opts: { first?: boolean } = {}): Written {
  const before = rulesIn(live)
  const out: Written = { done: new Map(), refused: [] }
  const places: Array<{ edit: HeadingEdit; pos: number }> = []
  let isFirst = true
  live.adapter.read(live.doc, live.kind).descendants((node, pos) => {
    if (opts.first && !isFirst) return false
    if (node.type.name !== N.heading) {
      if (node.isTextblock && node.childCount > 0) isFirst = false
      return !node.isTextblock
    }
    isFirst = false
    const edit = edits.find((e) => e.now === node.textContent.replace(/\s+/g, ' ').trim())
    if (edit) places.push({ edit, pos: pos + 1 })
    return false
  })
  out.refused.push(...edits.filter((e) => !places.some((p) => p.edit === e)).map((e) => e.id))
  if (places.length === 0) return out
  live.adapter.edit(
    live.doc,
    live.kind,
    (tr) => {
      for (const { edit, pos } of places.toReversed()) {
        if (out.refused.includes(edit.id)) continue
        const written = writeLine(tr, pos, edit.right, edit.saved, false)
        // one of two headings with the same words that cannot be written leaves the other one as it is, too
        if (written === false) throw new SpoiledDocument([edit.id])
        out.done.set(edit.id, written.saved ?? out.done.get(edit.id) ?? null)
      }
    },
    'word-changes',
  )
  const after = rulesIn(live)
  if (after.length !== before.length || after.some((r, i) => keyOf(r) !== keyOf(before[i]!) || r.section !== before[i]!.section)) throw new SpoiledDocument([])
  return out
}
