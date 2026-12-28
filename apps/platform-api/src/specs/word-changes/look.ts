/**
 * OLD-6: which texts of a project a change of words is about, and what it makes of each: the rules of its features, their names and the
 * headings in them, and its test cases. Read by the preview, which stores nothing, and by the change that is made of the same words: what
 * the one counts is what the other changes.
 *
 * - `exchange`: the rules that use one of the words. Where the new word stands in the sentence already, a person looks: two things would have
 *   one name, so the meaning changes.
 * - `rewrite`: the same rules, or all of them when a person says how rules are to be written.
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_RULE_LIMITS, WORD_CHANGE_LIMITS, type ChangedWord, type WordChangeWay, type WordTextReason } from '@nexgile/platform-client'
import type { Term } from '@nexgile/spec-model/terms'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { exchangeInHeadings, exchangeInRules, wordExchange, type Exchanged } from '@nexgile/spec-model/word-changes'
import { syncProjectRules } from '../feature-rules.ts'
import { wordingKey } from '../rule-certainty.ts'
import type { TextRow } from './store.ts'

export interface WordsAsked {
  way: WordChangeWay
  words: readonly ChangedWord[]
  writing: string
  grammar: boolean
}

/** A text before it is stored. */
export type FoundText = Omit<TextRow, 'id' | 'changeId' | 'projectId' | 'place' | 'isTrial' | 'parts' | 'suggestionId'> & {
  /** Of its document: nobody can write into it now. */
  isApproved: boolean
}

export interface Found {
  /** All rules of the project's features, and those that have one of the words. */
  rules: number
  using: number
  /** Uses that stay, for they stand in a quotation, in code or in a name. */
  left: number
  /** In the order of the documents: the rules, the names, the test cases. */
  texts: FoundText[]
}

interface DocumentText {
  id: string
  title: string
  markdown: string
  approved: boolean
}
interface RuleText {
  id: string
  documentId: string
  ref: string | null
  text: string
  textKey: string
  heading: string | null
  position: number
  isConfirmed: boolean
}

/** The parts of a test case that people read. */
export interface CaseWords {
  title: string
  description: string
  preconditions: string
  steps: Array<{ action: string; expected: string }>
}

/** Longer ones are left to a person. */
const CASE_CHARS = 190_000
const TITLE_CHARS = 400
const cut = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max).replace(/[\ud800-\udbff]$/, ''))
/** The key of a rule's words as its row has it. */
export const keyOfRule = (text: string) => wordingKey(text.slice(0, FEATURE_RULE_LIMITS.ruleChars))
/** One of a name or a test case: every sign counts. */
export const keyOfText = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

export const caseWords = (c: CaseWords): string => JSON.stringify({ title: c.title, description: c.description, preconditions: c.preconditions, steps: c.steps.map((s) => ({ action: s.action, expected: s.expected })) })

/** Other requests are answered between two documents: thousands of rules take a second. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

export async function findTexts(tx: OrgTx, projectId: string, asked: WordsAsked, terms: readonly Term[], at: Date): Promise<Found> {
  await syncProjectRules(tx, projectId, at)
  const documents = await tx.named('specs.word_changes.documents')<DocumentText>`
    select id, title, markdown, lock = 'approved' as approved from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null order by lower(title), id`
  const rules = Map.groupBy(
    await tx.named('specs.word_changes.rules')<RuleText>`
      select id, document_id as "documentId", ref, text, text_key as "textKey", heading, position, coalesce(confirmed_key = text_key, false) as "isConfirmed" from feature_rules
      where org_id = ${tx.orgId} and project_id = ${projectId} and gone_at is null and text_key is not null order by document_id, position`,
    (r) => r.documentId,
  )
  const exchange = asked.words.length > 0 ? wordExchange(asked.words, terms) : (text: string): Exchanged => ({ text, places: [], isBoth: false, left: 0 })
  const out: Found = { rules: 0, using: 0, left: 0, texts: [] }
  const names: FoundText[] = []
  for (const doc of documents) {
    const own = rules.get(doc.id) ?? []
    out.rules += own.length
    await breathe()
    const found = exchangeInRules(doc.markdown, exchange)
    for (const rule of own) {
      const made = found.get(rule.position)
      // a row that is behind its document is none of this one's: it was read up to it just now
      const uses = made !== undefined && keyOfRule(made.before) === rule.textKey
      out.left += uses ? made.left : 0
      const isUsing = uses && made.words > 0
      out.using += Number(isUsing)
      if (!isUsing && !(asked.way === 'rewrite' && asked.writing !== '')) continue
      const base = { ...textOf('rule', doc, rule.text), ruleId: rule.id, ref: rule.ref, heading: rule.heading, isConfirmed: rule.isConfirmed, beforeKey: rule.textKey }
      // what is longer than the platform keeps of a rule would lose its end
      if (rule.text.length >= FEATURE_RULE_LIMITS.ruleChars - 1) out.texts.push({ ...base, state: 'person', reason: 'in_the_way' })
      else if (asked.way === 'rewrite') out.texts.push({ ...base, sameMeaning: false, state: 'waiting', step: 'write' })
      // the word stood only where nobody reads it, as in the address of a link
      else if (made!.after !== null && keyOfRule(made!.after) === rule.textKey) continue
      else out.texts.push({ ...base, sameMeaning: true, ...madeOf(made!, keyOfRule, asked.grammar) })
    }
    const title = exchange(doc.title)
    if (title.places.length > 0 && title.text !== doc.title) names.push({ ...textOf('name', doc, doc.title), ...madeOf({ after: title.text, isBoth: title.isBoth }, keyOfText, false) })
    for (const h of exchangeInHeadings(doc.markdown, exchange)) {
      if (h.after !== h.before) names.push({ ...textOf('name', doc, h.before), heading: cut(h.before, 200), ...madeOf(h, keyOfText, false) })
    }
  }
  if (asked.words.length === 0) return out
  out.texts.push(...names)
  const cases = await tx.named('specs.word_changes.cases')<CaseWords & { id: string }>`
    select id, title, description, preconditions, steps from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null order by number`
  for (const [i, one] of cases.entries()) {
    if (i % 100 === 99) await breathe()
    let isBoth = false
    let words = 0
    const say = (text: string) => {
      const made = exchange(text)
      isBoth ||= made.isBoth
      words += made.places.length
      return made.text
    }
    const next = { title: say(one.title), description: say(one.description), preconditions: say(one.preconditions), steps: one.steps.map((s) => ({ action: say(s.action), expected: say(s.expected) })) }
    const [before, after] = [caseWords(one), caseWords(next)]
    if (words === 0 || before === after) continue
    const text = { ...textOf('test', { id: null, title: one.title, approved: false }, before), caseId: one.id }
    if (before.length > CASE_CHARS || after.length > CASE_CHARS) out.texts.push({ ...text, before: caseWords({ ...one, description: '', preconditions: '', steps: [] }), state: 'person', reason: 'in_the_way' })
    else out.texts.push({ ...text, ...madeOf({ after, isBoth }, keyOfText, false) })
  }
  return out
}

function textOf(kind: TextRow['kind'], doc: { id: string | null; title: string; approved: boolean }, before: string): FoundText {
  return {
    kind,
    documentId: doc.id,
    ruleId: null,
    caseId: null,
    title: cut(doc.title, TITLE_CHARS),
    ref: null,
    heading: null,
    isConfirmed: false,
    sameMeaning: true,
    before,
    beforeKey: keyOfText(before),
    after: null,
    afterKey: null,
    madeBy: null,
    state: 'made',
    step: null,
    reason: null,
    why: null,
    tries: 0,
    isApproved: doc.approved,
  }
}

/** What the exchange of its words makes of a text: `grammar`, and an agent reads the sentence before it counts as made. */
function madeOf(made: { after: string | null; isBoth: boolean }, keyOf: (text: string) => string, grammar: boolean): Pick<FoundText, 'after' | 'afterKey' | 'madeBy' | 'state' | 'step' | 'reason'> {
  if (made.after === null || made.after === '') return { after: null, afterKey: null, madeBy: null, state: 'person', step: null, reason: 'in_the_way' }
  const words = { after: made.after, afterKey: keyOf(made.after), madeBy: 'words' } as const
  if (made.isBoth) return { ...words, state: 'person', step: null, reason: 'both_words' }
  return { ...words, state: grammar ? 'waiting' : 'made', step: grammar ? 'read' : null, reason: null }
}

/** Why a person has to see to a text that was found; null: it gets its new words with the others. */
export const personFor = (t: Pick<FoundText, 'state' | 'reason' | 'isApproved'>): WordTextReason | null => (t.state === 'person' ? t.reason : t.isApproved ? 'approved' : null)

/** The texts of the trial: spread over all that change, so that no document is all of it. */
export function trialOf(texts: readonly Pick<FoundText, 'kind' | 'state'>[]): Set<number> {
  const rules = texts.flatMap((t, i) => (t.kind === 'rule' && t.state !== 'person' ? [i] : []))
  const n = Math.min(WORD_CHANGE_LIMITS.trial, rules.length)
  return new Set(Array.from({ length: n }, (_, i) => rules[Math.floor((i * rules.length) / n)]!))
}

/** The words of a rule as somebody reads them: without the values behind them. */
export const shownWords = (kind: TextRow['kind'], text: string): string => (kind === 'rule' ? ruleWords(text) : text)
