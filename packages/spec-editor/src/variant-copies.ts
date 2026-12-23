/**
 * SCP-10: the differences between a copy of a document and the common text (`@nexgile/spec-model/variant-copies`),
 * written into the common one: the marks and values of its rules, the words that become a value's name, and the copy's
 * own rules.
 */
import type { Transaction } from '@tiptap/pm/state'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import type { CopyDifference, CopyEdit, CopyTextChange } from '@nexgile/spec-model/variant-copies'
import { parseSpecMarkdown } from './codec.ts'
import type { SpecDocumentKind } from './kinds.ts'
import { N } from './nodes.ts'
import { blockSuggestionOf, proposeBlockSuggestion } from './suggestions.ts'
import { blockChanges, setVariantLines, suggestBlockWith, type RuleChange, type TextChange, type VariantRule, type VariantRules } from './variant-lines.ts'

/** Where the words are in the rule's text block; null when they are not all in it, or another suggestion stands on them. */
function placeOf({ node }: VariantRule, { old, nth, of, text }: CopyTextChange): TextChange | null {
  // the text of the Markdown: without what waits to be inserted
  let words = ''
  const at: number[] = []
  const taken = new Set<number>()
  node.forEach((child, offset) => {
    if (child.marks.some((m) => m.type.name === N.suggestionInsert)) return
    const deleted = child.marks.some((m) => m.type.name === N.suggestionDelete)
    for (let i = 0; i < child.nodeSize; i++) {
      if (deleted) taken.add(offset + i)
      at.push(offset + i)
    }
    words += child.isText ? child.text! : '\ufffc'.repeat(child.nodeSize)
  })
  const places: number[] = []
  for (let i = words.indexOf(old); i >= 0; i = words.indexOf(old, i + 1)) places.push(i)
  // the number and the id before the text can hold the words too
  const place = places[places.length - of + nth]
  if (places.length < of || place === undefined) return null
  const from = at[place]!
  const to = from + old.length
  if (at[place + old.length - 1] !== to - 1 || at.slice(place, place + old.length).some((p) => taken.has(p))) return null
  return { from, to, text }
}

/** Two changes of the marks of one rule as one: two criteria can have their values at their requirement. */
function both(rules: VariantRules, a: CopyEdit, b: CopyEdit): CopyEdit {
  const { mark, values } = rules.units[a.at]!
  const was = values.map((v) => v.value)
  const changed = (e: CopyEdit) => JSON.stringify(e.mark) !== JSON.stringify(mark?.mark ?? null)
  return {
    at: a.at,
    mark: changed(b) ? b.mark : a.mark,
    values: [...was.map((v, i) => (b.values[i] === v ? a.values[i]! : b.values[i]!)), ...a.values.slice(was.length), ...b.values.slice(was.length)],
    texts: [...a.texts, ...b.texts],
  }
}

/** Differences that must be one suggestion: a list of criteria with marks can only be replaced as a whole. The others are alone. */
export function togetherInCopy(rules: VariantRules, differences: readonly CopyDifference[]): CopyDifference[][] {
  const group = differences.map((_, i) => i)
  const edits = differences.flatMap((d, i) => d.edits.map(({ at }) => ({ at, i })))
  for (const places of blockChanges(rules, edits).values()) {
    const mine = new Set(places.map((p) => group[edits[p]!.i]!))
    const first = Math.min(...mine)
    group.forEach((g, i) => {
      if (mine.has(g)) group[i] = first
    })
  }
  return [...Map.groupBy(differences, (_, i) => group[i]!).values()]
}

/**
 * Writes some differences; `suggestion`: the id of the one suggestion that all of it is then. `rules`: those of the
 * document as it is (`variantRules`), which the differences were made from. False when they do not fit, or another
 * suggestion has the block already; nothing is written then.
 */
export function writeCopyDifferences(tr: Transaction, kind: SpecDocumentKind, rules: VariantRules, differences: readonly CopyDifference[], options: { language: SpecLanguage; suggestion?: string }): boolean {
  const { language, suggestion } = options
  const edits = [...Map.groupBy(differences.flatMap((d) => d.edits), (e) => e.at).values()].map((all) => all.reduce((a, b) => both(rules, a, b)))
  const changes: RuleChange[] = []
  for (const edit of edits) {
    const rule = rules.rules[edit.at]
    const texts = edit.texts.map((t) => (rule ? placeOf(rule, t) : null))
    if (!rule || texts.includes(null) || blockSuggestionOf(rule.top.node)) return false
    changes.push({ at: edit.at, lines: edit, texts: texts as TextChange[] })
  }
  const additions = differences.flatMap((d) => d.addition ?? [])
  if (changes.length === 0 && additions.length === 0) return false

  const writes: Array<{ pos: number; new?: true; run: () => void }> = []
  const whole = new Set<number>()
  if (suggestion !== undefined)
    for (const [top, places] of blockChanges(rules, changes)) {
      for (const i of places) whole.add(i)
      writes.push({ pos: top.pos, run: () => suggestBlockWith(tr, kind, rules, places.map((i) => changes[i]!), { language, suggestion }) })
    }
  changes.forEach((c, i) => {
    if (!whole.has(i)) writes.push({ pos: rules.rules[c.at]!.pos, run: () => void setVariantLines(tr, kind, rules, c.at, c.lines, { ...options, ...(c.texts ? { texts: c.texts } : {}) }) })
  })
  for (const { before, markdown } of additions) {
    const pos = rules.tops.find((t) => t.line >= before)?.pos ?? tr.doc.content.size
    const blocks = (parseSpecMarkdown(markdown, kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json))
    writes.push({ pos, new: true, run: () => void (suggestion === undefined ? tr.insert(pos, blocks) : proposeBlockSuggestion(tr, { id: suggestion, from: pos, to: pos, blocks })) })
  }
  // from the end, so that the places before stay right: a block first, then what comes in front of it, the last of it first
  for (const w of writes.map((w, i) => ({ ...w, i })).sort((a, b) => b.pos - a.pos || Number(a.new ?? false) - Number(b.new ?? false) || b.i - a.i)) w.run()
  return true
}
