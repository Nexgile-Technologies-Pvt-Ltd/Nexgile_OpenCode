/**
 * RUL-3: what an expert says is right, as a suggestion on the rule's own line. Only the words that differ are marked: a
 * number that is wrong is one word to accept. The words are plain text, so nothing an expert types becomes a heading, a
 * link or another rule, and the rule's id stays as it is.
 *
 * The rule is found again in the live document, for somebody may have typed since: by its id and the words the expert
 * saw. Where another suggestion changes the same words already, none is written; the answer keeps what is right.
 *
 * `takeRuleOut` (RUL-7) does the same with a rule that is gone from the product: a line in italics says why, as after an
 * urgent fix, and is no rule itself.
 */
import { FEATURE_RULE_LIMITS } from '@nexgile/platform-client'
import { N, proposeSuggestion, suggestionMark, suggestionPartKind, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { typedCodeNames } from '@nexgile/spec-model/code-names'
import { plainRuleText, splitRuleRef } from '@nexgile/spec-model/feature-rules'
import { rewordedRule, rulesWithValues, ruleWords } from '@nexgile/spec-model/rule-values'
import { featureHeadingLanguage } from '@nexgile/spec-model/features'
import { removedRuleNote } from '@nexgile/spec-model/urgent-fix'
import { wordingKey } from '../rule-certainty.ts'
import { textBlocks, type LiveDoc } from '../rule-ids.ts'
import type { SuggestionWriter } from '../suggestions.ts'

/** What an expert typed as a rule's words: on one line, without Markdown marks and without the rule's own id. A name such as `__init__` stays one. */
export function rightWords(typed: string, ref: string | null): string {
  const { ref: named, rest } = splitRuleRef(typed.trim())
  return plainRuleText(typedCodeNames(ref !== null && named === ref ? rest : typed))
}

/** What somebody typed as the right words of a rule, as the platform keeps the rule once they are in the document: with the rule's own values. */
export const rightRule = (typed: string, rule: { ref: string | null; text: string }): string => rewordedRule(rule.text, rightWords(typed, rule.ref))

export interface WordChange {
  /** The part of the words before that goes: from here to here; the same place twice when nothing goes. */
  from: number
  to: number
  /** What comes instead. */
  text: string
}

/** The words that differ between two wordings, whole ones: what they begin and end with alike stays. Null when only spaces differ. */
export function changedWords(before: string, after: string): WordChange | null {
  const words = (s: string) => s.match(/\s+|[^\s]+/g) ?? []
  const same = (a: string, b: string) => a === b || (/^\s/.test(a) && /^\s/.test(b))
  const old = words(before)
  const next = words(after)
  let start = 0
  while (start < old.length && start < next.length && same(old[start]!, next[start]!)) start++
  let end = 0
  while (end < old.length - start && end < next.length - start && same(old[old.length - 1 - end]!, next[next.length - 1 - end]!)) end++
  const from = old.slice(0, start).join('').length
  const gone = old.slice(start, old.length - end).join('')
  const text = next.slice(start, next.length - end).join('')
  return gone === '' && text === '' ? null : { from, to: from + gone.length, text }
}

/** A character of a block as it reads without the pending suggestions, and where it is. `fixed`: a suggestion takes it away, or it is no text. */
export interface Letter {
  char: string
  pos: number
  fixed: boolean
}

export interface RuleInText {
  ref: string | null
  /** `wordingKey` of the words the expert saw. */
  key: string
  /** Which of the rules with this id and these words it is, from 0. */
  nth: number
}

/** A line of the live document: where its text starts, its letters, and where a suggestion waits to add some. */
export interface TextLine {
  start: number
  letters: Letter[]
  inserted: number[]
}

export type LiveWriter = (live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind) => SuggestionWriter

/** The text that begins at `start`; null where no text does. */
export function lineAt(doc: ReturnType<CollabDocAdapter['read']>, start: number): TextLine | null {
  const $at = doc.resolve(start)
  if (!$at.parent.isTextblock) return null
  const letters: Letter[] = []
  const inserted: number[] = []
  $at.parent.forEach((node, offset) => {
    const pos = start + offset
    const parts = node.marks.map(suggestionPartKind)
    if (parts.includes('insert')) inserted.push(pos)
    // a line break inside a rule reads as a space
    else if (!node.isText) letters.push({ char: node.type.name === N.hardBreak ? '\n' : '\ufffc', pos, fixed: true })
    // by code units, as the document counts its places
    else for (let i = 0; i < node.text!.length; i++) letters.push({ char: node.text![i]!, pos: pos + i, fixed: parts.includes('delete') })
  })
  return { start, letters, inserted }
}

/** Writes on the line `lineOf` of the text (from 0). The writer answers false when there is none, or the line is being taken away. */
export function onLine(lineOf: (markdown: string) => number | null | undefined, write: (tr: Parameters<SuggestionWriter>[0], id: string, line: TextLine, markdown: string) => boolean): LiveWriter {
  return (live, adapter, kind) => {
    const { markdown, of } = textBlocks(live, adapter, kind)
    const line = lineOf(markdown) ?? null
    const block = line === null ? null : of(line)
    return (tr, id) => {
      const text = block && !block.leaving ? lineAt(tr.doc, block.pos) : null
      return text !== null && write(tr, id, text, markdown)
    }
  }
}

/** The line of the rule with these words. */
const ruleLine = (rule: RuleInText) => (markdown: string) => rulesWithValues(markdown).filter((r) => r.ref === rule.ref && wordingKey(r.text.slice(0, FEATURE_RULE_LIMITS.ruleChars)) === rule.key)[rule.nth]?.line

/** Suggests `right` for the letters `start` to `end` of a line, only where the words differ. False when they do not, or are being changed already. */
export function rewordLine(tr: Parameters<SuggestionWriter>[0], id: string, { start: lineStart, letters, inserted }: TextLine, { start, end }: { start: number; end: number }, right: string): boolean {
  const change = changedWords(letters.slice(start, end).map((l) => l.char).join(''), right)
  if (!change) return false
  const gone = letters.slice(start + change.from, start + change.to)
  if (gone.length === 0) {
    const before = letters[start + change.from - 1]
    const after = letters[start + change.from]
    if (before?.fixed && after?.fixed) return false
    const at = after?.pos ?? (before ? before.pos + 1 : lineStart)
    proposeSuggestion(tr, { id, kind: 'insert', from: at, to: at, text: change.text })
    return true
  }
  const range = { from: gone[0]!.pos, to: gone.at(-1)!.pos + 1 }
  if (gone.some((l) => l.fixed) || inserted.some((pos) => pos > range.from && pos < range.to)) return false
  proposeSuggestion(tr, { id, kind: change.text === '' ? 'delete' : 'replace', ...range, ...(change.text === '' ? {} : { text: change.text }) })
  return true
}

/** Writes `right` as a suggestion on the rule's line. The writer answers false also when its words are being changed already. */
export const correctRule = (rule: RuleInText, right: string): LiveWriter =>
  onLine(ruleLine(rule), (tr, id, line) => {
    const text = line.letters.map((l) => l.char).join('')
    return rewordLine(tr, id, line, { start: text.length - splitRuleRef(text.trimStart()).rest.length, end: text.length }, ruleWords(right))
  })

/** Puts a line in italics that says why in the place of the rule, its id included. The writer answers false also when anything on the line waits for a decision. */
export const takeRuleOut = (rule: RuleInText, why: string): LiveWriter =>
  onLine(ruleLine(rule), (tr, id, { letters, inserted }, markdown) => {
    if (letters.length === 0 || inserted.length > 0 || letters.some((l) => l.fixed && l.char !== '\ufffc' && l.char !== '\n')) return false
    const { schema } = tr.doc.type
    const to = letters.at(-1)!.pos + 1
    tr.addMark(letters[0]!.pos, to, suggestionMark(schema, 'delete', id))
    tr.insert(to, schema.text(removedRuleNote(why, featureHeadingLanguage(markdown, 'en')).slice(1, -1), [schema.marks.italic!.create(), suggestionMark(schema, 'insert', id)]))
    return true
  })
