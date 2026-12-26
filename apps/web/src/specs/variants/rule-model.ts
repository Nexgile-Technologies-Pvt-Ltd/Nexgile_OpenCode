/**
 * **Variants and values** for one rule (SCP-10), without React: what its lines say as a form, the numbers of its text that
 * can become a value, what is wrong with the form, and the change of the document it makes
 * (`@nexgile/spec-editor/variant-lines`).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { blockSuggestionOf, N, type SpecDocumentKind } from '@nexgile/spec-editor'
import { setVariantLines, variantRuleAt, type TextChange, type VariantRule, type VariantRules } from '@nexgile/spec-editor/variant-lines'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { isValueName } from '@nexgile/spec-model/variant-copies'
import { formatVariantValue, markText, readVariantMark, readVariantValue, UNSPACED_LETTERS, VARIANT_LIMITS, VariantIndex, variantKey, type ProjectVariants, type VariantValue, type VariantValueEntry } from '@nexgile/spec-model/variant-marks'
import { placeholdersIn } from '@nexgile/spec-model/variant-view'
import { SUGGEST_TRACKED_META } from '../suggestions/suggest-plugin'
import { lostIn, markFormOf, markOfForm, type MarkForm } from './fields'

/** Words of the rule, from the beginning of its text block. */
export interface RulePlace {
  from: number
  to: number
  text: string
  /** The words with those around them, for a number that the rule says more than once: "at most 60 different". */
  around: string
}

export interface ValueRow {
  key: number
  /** One code of each dimension at most. */
  codes: string[]
  text: string
}
export interface ValueForm {
  key: number
  name: string
  /** What stands there for everybody without a value of their own. */
  base: string
  rows: ValueRow[]
  /** As the document has it; null for a new one. */
  old: VariantValue | null
  /** A new one: the words of the rule that its name takes the place of; null: it stands under the rule alone. */
  place: RulePlace | null
  /** The same words elsewhere in the rule that its name takes the place of too: a limit, and the message that says it. */
  also: RulePlace[]
  /** Its words were typed and not chosen in the rule: where the rule says them. Null: they were chosen, or it is no new value. */
  typed: RulePlace[] | null
}
export interface RuleForm {
  mark: MarkForm
  values: ValueForm[]
  /** Values of the document that go, with their lines. */
  removed: VariantValue[]
}

let keys = 0
export const newValueRow = (codes: string[] = [], text = ''): ValueRow => ({ key: ++keys, codes, text })

/**
 * Each choice of one variant of each dimension that an entry names: `DE, AT, PRO` is Germany with PRO, and Austria with
 * PRO. A code that the project lost counts for the first dimension without another one (`lostIn`): `XX, PRO` stays one
 * choice, and is not a value for everybody with PRO.
 */
function choicesOf(entry: VariantValueEntry, index: VariantIndex): string[][] {
  const named = index.variants.map((_, d) => entry.codes.filter((c) => index.find(c)?.dimension === d))
  const lost = entry.codes.filter((c) => !index.find(c))
  if (lost.length > 0) named[Math.max(0, lostIn(entry.codes, index))]!.push(...lost)
  return named.filter((codes) => codes.length > 0).reduce<string[][]>((all, codes) => all.flatMap((a) => codes.map((c) => [...a, c])), [[]]).filter((c) => c.length > 0)
}
const rowsOf = (value: VariantValue, index: VariantIndex): ValueRow[] => value.entries.flatMap((e) => choicesOf(e, index).map((codes) => newValueRow(codes, e.text)))

export const newValue = (place: RulePlace | null, name = '', also: RulePlace[] = []): ValueForm => ({ key: ++keys, name, base: place?.text ?? '', rows: [newValueRow()], old: null, place, also, typed: null })
/** One that names no words of the rule yet: it takes their place as soon as they are typed (`withTypedPlaces`). */
export const newTypedValue = (): ValueForm => ({ ...newValue(null), typed: [] })

/** The places that no value took yet. */
export const freePlaces = (places: readonly RulePlace[], values: readonly ValueForm[]): RulePlace[] => {
  const taken = values.flatMap((v) => (v.place ? [v.place, ...v.also] : []))
  return places.filter((p) => !taken.some((v) => v.from < p.to && p.from < v.to))
}

export type RuleAt =
  | { status: 'none' }
  /** A suggestion for its variants or values waits, or one has its whole list. Null: the rule itself is only suggested, and is none of the text yet. */
  | { status: 'waiting'; rule: VariantRule | null }
  | { status: 'ready'; rules: VariantRules; rule: VariantRule; form: RuleForm; places: RulePlace[] }

const isMark = (text: string) => readVariantMark(`_${text}_`) !== undefined || readVariantValue(`_${text}_`) !== undefined

/** Whether a suggestion waits that says something of the rule's variants. */
function waits({ node, top }: VariantRule): boolean {
  if (blockSuggestionOf(top.node)) return true
  let found = false
  node.descendants((child) => {
    if (!found && child.isText && child.marks.some((m) => m.type.name === N.suggestionInsert || m.type.name === N.suggestionDelete)) found = child.text!.split('\n').some((line) => isMark(line.trim()))
    return !found
  })
  return found
}

/** A number that stands alone: not `001` of an id, nor a part of one. In Chinese the words beside it have no space. */
const NUMBER = new RegExp(`(?<!(?![${UNSPACED_LETTERS}])[\\p{L}\\p{N}_{.,:-])\\d+(?:[.,:]\\d+)*(?!(?![${UNSPACED_LETTERS}])[\\p{L}\\p{N}_}-])`, 'gu')
const UNSPACED = new RegExp(`[${UNSPACED_LETTERS}]`, 'u')
const PLACES = 8
/** How many words before and after a place say which one it is. */
const WORDS_AROUND = 2
/** For a language without spaces between its words. */
const SIGNS_AROUND = 24

/** The text of the rule that nobody suggests to change, and no code. */
const isFree = (child: ProseMirrorNode) => child.isText && !child.marks.some((m) => m.type.name === N.suggestionInsert || m.type.name === N.suggestionDelete || m.type.name === N.code)

/** `text` of the block's part, and where the words of a place begin in it. */
function withWordsAround(text: string, start: number, place: Omit<RulePlace, 'around'>): RulePlace {
  const before = text.slice(0, start).split('\n').at(-1)!.split(/(?<=\s)/).slice(-WORDS_AROUND).join('').slice(-SIGNS_AROUND)
  const after = text.slice(start + place.text.length).split('\n')[0]!.split(/(?=\s)/).slice(0, WORDS_AROUND).join('').slice(0, SIGNS_AROUND)
  return { ...place, around: `${before}${place.text}${after}`.trim() }
}

/** Where the rule's own text, without the lines of its marks, has the pattern. */
function matchesIn({ node }: VariantRule, pattern: RegExp): RulePlace[] {
  const out: RulePlace[] = []
  node.forEach((child, offset) => {
    if (!isFree(child)) return
    let at = 0
    for (const line of child.text!.split(/(\n)/)) {
      if (!isMark(line)) for (const m of line.matchAll(pattern)) out.push(withWordsAround(child.text!, at + m.index, { from: offset + at + m.index, to: offset + at + m.index + m[0].length, text: m[0] }))
      at += line.length
    }
  })
  return out
}

/** Whether a rule begins with a word and its own number, as the heading "Requirement 2: Pay" does. */
export const saysItsNumber = ({ node, unit }: Pick<VariantRule, 'node' | 'unit'>): boolean =>
  node.type.name === N.heading && unit.id !== null && /^\p{L}+\s+(\S+?):/u.exec(node.textContent)?.[1] === unit.id
/** That number is no value of the rule. */
const isItsNumber = (rule: VariantRule, { from, text }: RulePlace): boolean => saysItsNumber(rule) && text === rule.unit.id && from < rule.node.textContent.indexOf(':')

/** What a value can take the place of: the words that are selected in the rule, then its numbers. */
function placesIn(rule: VariantRule, selection: { from: number; to: number }): RulePlace[] {
  const out: RulePlace[] = []
  const [from, to] = [selection.from - rule.pos - 1, selection.to - rule.pos - 1]
  rule.node.forEach((child, offset) => {
    if (!isFree(child) || from < offset || to > offset + child.nodeSize || from >= to) return
    const text = child.text!.slice(from - offset, to - offset)
    const [start, end] = [text.length - text.trimStart().length, text.trimEnd().length]
    const words = text.trim()
    if (words !== '' && !/[{}\n]/.test(words) && words.length <= VARIANT_LIMITS.valueChars) out.push(withWordsAround(child.text!, from - offset + start, { from: from + start, to: from + end, text: words }))
  })
  const numbers = matchesIn(rule, NUMBER).filter((n) => !isItsNumber(rule, n) && !out.some((p) => p.from < n.to && n.from < p.to))
  return [...out, ...numbers].slice(0, PLACES)
}

/** Where the rule says these words as whole words. */
function placesOfWords(rule: VariantRule, words: string): RulePlace[] {
  const text = markText(words)
  if (text === '') return []
  const literal = text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
  // no border between words is seen where one of the two is written without spaces
  const beside = (own: string, brace: string) => (UNSPACED.test(own) ? `[${brace}]` : `(?![${UNSPACED_LETTERS}])[\\p{L}\\p{N}_${brace}]`)
  const chars = [...text]
  return matchesIn(rule, new RegExp(`(?<!${beside(chars[0]!, '{')})${literal}(?!${beside(chars.at(-1)!, '}')})`, 'gu')).slice(0, PLACES)
}

/** The form after a change: a value whose words were typed takes their place in the rule, where the rule has them. */
export function withTypedPlaces(form: RuleForm, rule: VariantRule): RuleForm {
  const values = form.values.map((value) => {
    if (value.typed === null || (value.place !== null && value.place.text === markText(value.base))) return value
    const typed = freePlaces(placesOfWords(rule, value.base), form.values.filter((v) => v !== value))
    return { ...value, typed, place: typed[0] ?? null, also: typed.slice(1) }
  })
  return { ...form, values }
}

/** The rule at the caret, as a form. */
export function ruleAt(state: EditorState, kind: SpecDocumentKind, variants: ProjectVariants): RuleAt {
  const { $from } = state.selection
  if ($from.depth > 0 && blockSuggestionOf($from.node(1))?.kind === 'insert') return { status: 'waiting', rule: null }
  const found = variantRuleAt(state.doc, kind, state.selection.from)
  if (!found) return { status: 'none' }
  const { rules, rule } = found
  if (waits(rule)) return { status: 'waiting', rule }
  const index = new VariantIndex(variants)
  const values = rule.unit.values.map(({ value }) => ({ key: ++keys, name: value.name, base: value.base ?? '', rows: rowsOf(value, index), old: value, place: null, also: [], typed: null }))
  // a name in braces that nobody gave a value for yet
  const defined = new Set(rules.units.flatMap((u) => u.values).map((v) => variantKey(v.value.name)))
  const open = [...new Set(placeholdersIn(rule.node.textBetween(0, rule.node.content.size, '\n', ' ')))].filter((name) => !defined.has(variantKey(name)) && isValueName(name))
  return {
    status: 'ready',
    rules,
    rule,
    form: { mark: markFormOf(rule.unit.mark?.mark ?? null, variants), values: [...values, ...open.map((name) => newValue(null, name))], removed: [] },
    places: placesIn(rule, state.selection),
  }
}

/** The rows that say something. */
const saidIn = (value: ValueForm) => value.rows.filter((r) => r.text.trim() !== '' || r.codes.length > 0)

/** The value's line: codes of the first dimension with the same text and the same others are one entry. */
export function valueOf(form: ValueForm, variants: ProjectVariants): VariantValue {
  const index = new VariantIndex(variants)
  const entries: VariantValueEntry[] = []
  const groups = new Map<string, VariantValueEntry>()
  for (const row of saidIn(form)) {
    const text = markText(row.text)
    const first = row.codes.filter((c) => index.find(c)?.dimension === 0)
    const rest = row.codes.filter((c) => index.find(c)?.dimension !== 0)
    const key = first.length === 0 ? '' : JSON.stringify([text, rest.map(variantKey)])
    const same = key === '' ? undefined : groups.get(key)
    if (same) {
      same.codes = index.inOrder([...same.codes, ...first])
      continue
    }
    const entry = { codes: index.inOrder(row.codes), text }
    entries.push(entry)
    if (key !== '') groups.set(key, entry)
  }
  const base = markText(form.base)
  return { name: markText(form.name), base: base === '' ? null : base, entries }
}

/** Whether the form says what the document has: its line then stays as somebody wrote it. */
function unchanged(form: ValueForm, variants: ProjectVariants): boolean {
  const { old } = form
  if (!old || (old.base ?? '') !== markText(form.base)) return false
  const said = (rows: readonly ValueRow[]) => rows.map((r) => JSON.stringify([r.codes.map(variantKey), markText(r.text)])).sort().join()
  return said(rowsOf(old, new VariantIndex(variants))) === said(saidIn(form))
}

export interface RuleFault {
  /** `mark`; `name`, `base` or `value` of a value, with its key; `text` or `codes` of a row, with its key. */
  field: string
  key: string
  values?: Record<string, string | number>
}

/** What keeps the form from being written. */
export function faultsOf(form: RuleForm, rules: VariantRules, rule: VariantRule, variants: ProjectVariants): RuleFault[] {
  const faults: RuleFault[] = []
  if (markOfForm(form.mark) === undefined) faults.push({ field: 'mark', key: 'specs.variants.for.empty' })
  // a name that stands somewhere in the document already means what is there
  const own = new Set(form.values.map((v) => v.old).filter((v) => v !== null))
  const taken = new Set(rules.units.flatMap((u) => u.values).filter((v) => !own.has(v.value) && !(form.removed.includes(v.value))).map((v) => variantKey(v.value.name)))
  const max = VARIANT_LIMITS.valueChars
  for (const value of form.values) {
    const name = markText(value.name)
    if (value.old === null) {
      if (name === '') faults.push({ field: `name${value.key}`, key: 'specs.variants.rule.nameMissing' })
      else if (!isValueName(name)) faults.push({ field: `name${value.key}`, key: 'specs.variants.rule.nameSigns', values: { max: VARIANT_LIMITS.valueNameChars } })
      else if (taken.has(variantKey(name))) faults.push({ field: `name${value.key}`, key: 'specs.variants.rule.nameTaken' })
    }
    taken.add(variantKey(name))
    if (unchanged(value, variants)) continue
    const rows = saidIn(value)
    if (value.base.trim().length > max) faults.push({ field: `base${value.key}`, key: 'specs.variants.form.tooLong', values: { max } })
    if (value.base.trim() === '' && rows.length === 0) faults.push({ field: `base${value.key}`, key: 'specs.variants.rule.valueMissing' })
    const seen = new Set<string>()
    for (const row of rows) {
      const codes = JSON.stringify([...row.codes.map(variantKey)].sort())
      if (row.codes.length === 0) faults.push({ field: `codes${row.key}`, key: 'specs.variants.rule.whom' })
      else if (seen.has(codes)) faults.push({ field: `codes${row.key}`, key: 'specs.variants.rule.twice' })
      seen.add(codes)
      if (row.text.trim() === '') faults.push({ field: `text${row.key}`, key: 'specs.variants.rule.valueMissing' })
      else if (row.text.trim().length > max) faults.push({ field: `text${row.key}`, key: 'specs.variants.form.tooLong', values: { max } })
    }
    // read as it would be written: a `;` or a colon at the wrong place says something else
    const line = valueOf(value, variants)
    const readsBack = (v: VariantValue) => {
      const back = readVariantValue(formatVariantValue(v, 'en'))
      return back !== undefined && back.base === v.base && JSON.stringify(back.entries) === JSON.stringify(v.entries)
    }
    if (faults.length === 0 && !readsBack(line)) {
      const wrong = rows.find((r) => !readsBack({ name: 'x', base: null, entries: [{ codes: r.codes, text: markText(r.text) }] }))
      faults.push({ field: wrong ? `text${wrong.key}` : `base${value.key}`, key: 'specs.variants.rule.valueSigns' })
    }
  }
  return faults
}

/**
 * The change of the document that a form makes; null when it says what the document has. `suggestion`: the id of the
 * suggestion it is then (Suggesting). The rule is found by the form's own document: it must not have changed since.
 */
export function writeRule(state: EditorState, kind: SpecDocumentKind, rules: VariantRules, rule: VariantRule, form: RuleForm, variants: ProjectVariants, options: { language: SpecLanguage; suggestion?: string }): Transaction | null {
  const tr = state.tr
  const texts: TextChange[] = form.values.flatMap((v) => (v.old === null && v.place ? [v.place, ...v.also].map(({ from, to }) => ({ from, to, text: `{${markText(v.name)}}` })) : []))
  // a value that goes leaves what holds for all in the text
  for (const value of form.removed) {
    if (value.base === null) continue
    rule.node.forEach((child, offset) => {
      if (!child.isText || child.marks.some((m) => m.type.name === N.suggestionInsert || m.type.name === N.suggestionDelete)) return
      for (const m of child.text!.matchAll(/\{([^{}\n]{1,200})\}/g)) if (variantKey(m[1]!) === variantKey(value.name)) texts.push({ from: offset + m.index, to: offset + m.index + m[0].length, text: value.base! })
    })
  }
  const mark = markOfForm(form.mark) ?? null
  const was = markFormOf(rule.unit.mark?.mark ?? null, variants)
  const lines = {
    mark: mark === null || JSON.stringify(markFormOf(mark, variants)) !== JSON.stringify(was) ? mark : (rule.unit.mark?.mark ?? null),
    values: form.values.map((v) => (unchanged(v, variants) ? v.old! : valueOf(v, variants))),
  }
  if (setVariantLines(tr, kind, rules, rule.at, lines, { ...options, texts }) === 'none') return null
  if (options.suggestion !== undefined) tr.setMeta(SUGGEST_TRACKED_META, options.suggestion)
  return tr.scrollIntoView()
}
