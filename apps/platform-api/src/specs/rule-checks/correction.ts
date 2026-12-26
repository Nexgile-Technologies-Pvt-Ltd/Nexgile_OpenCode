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
import { proposeSuggestion, suggestionMark, suggestionPartKind, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { typedCodeNames } from '@nexgile/spec-model/code-names'
import { plainRuleText, splitRuleRef } from '@nexgile/spec-model/feature-rules'
import { rewordedRule, rulesWithValues, ruleWords } from '@nexgile/spec-model/rule-values'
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
interface Letter {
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

/** A rule's line in the live document: where its text starts, its letters, and where a suggestion waits to add some. */
interface RuleLine {
  start: number
  letters: Letter[]
  inserted: number[]
}

type LiveWriter = (live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind) => SuggestionWriter

/** Writes on the rule's own line. The writer answers false when the rule is not there with these words, or its line is being taken away. */
function onRuleLine(rule: RuleInText, write: (tr: Parameters<SuggestionWriter>[0], id: string, line: RuleLine) => boolean): LiveWriter {
  return (live, adapter, kind) => {
    const { markdown, of } = textBlocks(live, adapter, kind)
    const line = rulesWithValues(markdown).filter((r) => r.ref === rule.ref && wordingKey(r.text.slice(0, FEATURE_RULE_LIMITS.ruleChars)) === rule.key)[rule.nth]
    const block = line ? of(line.line) : null
    return (tr, id) => {
      if (!block || block.leaving) return false
      const $at = tr.doc.resolve(block.pos)
      if (!$at.parent.isTextblock) return false
      const letters: Letter[] = []
      const inserted: number[] = []
      $at.parent.forEach((node, offset) => {
        const pos = block.pos + offset
        const parts = node.marks.map(suggestionPartKind)
        if (parts.includes('insert')) inserted.push(pos)
        else if (!node.isText) letters.push({ char: '\ufffc', pos, fixed: true })
        // by code units, as the document counts its places
        else for (let i = 0; i < node.text!.length; i++) letters.push({ char: node.text![i]!, pos: pos + i, fixed: parts.includes('delete') })
      })
      return write(tr, id, { start: block.pos, letters, inserted })
    }
  }
}

/** Writes `right` as a suggestion on the rule's line. The writer answers false also when its words are being changed already. */
export const correctRule = (rule: RuleInText, right: string): LiveWriter =>
  onRuleLine(rule, (tr, id, { start: lineStart, letters, inserted }) => {
    const text = letters.map((l) => l.char).join('')
    const start = text.length - splitRuleRef(text.trimStart()).rest.length
    const change = changedWords(text.slice(start), ruleWords(right))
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
  })

/** Puts a line in italics that says why in the place of the rule, its id included. The writer answers false also when anything on the line waits for a decision. */
export const takeRuleOut = (rule: RuleInText, why: string): LiveWriter =>
  onRuleLine(rule, (tr, id, { letters, inserted }) => {
    if (letters.length === 0 || inserted.length > 0 || letters.some((l) => l.fixed && l.char !== '\ufffc')) return false
    const { schema } = tr.doc.type
    const to = letters.at(-1)!.pos + 1
    tr.addMark(letters[0]!.pos, to, suggestionMark(schema, 'delete', id))
    tr.insert(to, schema.text(removedRuleNote(why).slice(1, -1), [schema.marks.italic!.create(), suggestionMark(schema, 'insert', id)]))
    return true
  })
