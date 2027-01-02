/**
 * OLD-6: the words and numbers of **Change the words and run again**, its address, its form, and what the API refuses. Apart from React and
 * requests.
 */
import {
  WORD_CHANGE_LIMITS,
  WordChangeText,
  type ChangedWord,
  type CreateWordChangeBody,
  type LookAtWordsBody,
  type WordChange,
  type WordChangeCounts,
  type WordChangeEstimate,
  type WordChangeLook,
  type WordChangeWay,
  type WordTextKind,
  type WordTextReason,
  type WordTextShow,
} from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { codeOf, detailsOf, detailString, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { errorWords, type Words } from '../old-specs/model'
import { aboutCost, amountOf } from '../recovery/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { WordsPart } from '../sources/model'

const L = WORD_CHANGE_LIMITS
const n = (count: number) => ({ count, number: formatNumber(count) })

// ---- the address ----

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The change that the address names; `new`: the form, although one is there; null: the one under way, or the form. */
export function readChangeQuery(search: string): string | 'new' | null {
  const id = new URLSearchParams(search).get('change')
  return id === 'new' ? 'new' : id && UUID.test(id) ? id.toLowerCase() : null
}
/** What is not the page's (`?chat=`) stays. */
export function changeSearch(id: string | 'new' | null, search = ''): string {
  const params = new URLSearchParams(search)
  if (id) params.set('change', id)
  else params.delete('change')
  const text = params.toString()
  return text ? `?${text}` : ''
}

export const isUnderWay = ({ state }: Pick<WordChange, 'state'>): boolean => state === 'trial' || state === 'making' || state === 'ready' || state === 'putting' || state === 'going_back'
/** Something happens to it without a person, so the page reads it often. */
export const isWorking = (c: Pick<WordChange, 'state' | 'pause' | 'trial'>): boolean => c.pause === null && ((c.state === 'trial' && c.trial.waiting > 0) || c.state === 'making' || c.state === 'putting' || c.state === 'going_back')

// ---- the form ----

export interface WordRow {
  /** Stays with the row while others come and go. */
  id: number
  from: string
  to: string
  meaning: string
}
export interface WordsForm {
  way: WordChangeWay
  language: ChangedWord['language']
  rows: readonly WordRow[]
  writing: string
  grammar: boolean
  keep: boolean
}
const rowOf = (id: number): WordRow => ({ id, from: '', to: '', meaning: '' })
export const emptyForm = (): WordsForm => ({ way: 'exchange', language: 'en', rows: [rowOf(1)], writing: '', grammar: true, keep: true })
export const withRow = (form: WordsForm): WordsForm => ({ ...form, rows: [...form.rows, rowOf(Math.max(0, ...form.rows.map((r) => r.id)) + 1)] })
export const withoutRow = (form: WordsForm, id: number): WordsForm => ({ ...form, rows: form.rows.length === 1 ? [rowOf(form.rows[0]!.id + 1)] : form.rows.filter((r) => r.id !== id) })
export const changeRow = (form: WordsForm, id: number, change: Partial<Omit<WordRow, 'id'>>): WordsForm => ({ ...form, rows: form.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) })
const isEmpty = (r: WordRow): boolean => r.from.trim() === '' && r.to.trim() === '' && r.meaning.trim() === ''

export type FormFault = 'missing' | 'too_long' | 'no_words' | 'same' | 'twice'
/** The first thing that is wrong, and at which field: a row's side, or what stands about the writing. */
export interface FormProblem {
  field: 'writing' | `from-${number}` | `to-${number}` | `meaning-${number}`
  fault: FormFault
}
const LETTER = /[\p{L}\p{N}]/u
/** What the page can say before it asks: the server looks at the forms of the words too (`problem` of the answer). */
export function formProblem(form: WordsForm): FormProblem | null {
  const rows = form.rows.filter((r) => !isEmpty(r))
  if (rows.length === 0 && !(form.way === 'rewrite' && form.writing.trim() !== '')) return { field: `from-${form.rows[0]!.id}`, fault: 'missing' }
  for (const r of rows) {
    for (const side of ['from', 'to'] as const) {
      const word = r[side].trim()
      if (word === '') return { field: `${side}-${r.id}`, fault: 'missing' }
      if (word.length > L.wordChars) return { field: `${side}-${r.id}`, fault: 'too_long' }
      if (!LETTER.test(word)) return { field: `${side}-${r.id}`, fault: 'no_words' }
    }
    if (r.meaning.trim().length > L.meaningChars) return { field: `meaning-${r.id}`, fault: 'too_long' }
  }
  return form.way === 'rewrite' && form.writing.trim().length > L.writingChars ? { field: 'writing', fault: 'too_long' } : null
}
/** The row that the server means: the empty ones were not sent. */
export function serverProblem(form: WordsForm, found: WordChangeLook['problem']): FormProblem | null {
  const row = found && form.rows.filter((r) => !isEmpty(r))[found.index]
  return found && row ? { field: `${found.problem === 'twice' ? 'from' : 'to'}-${row.id}`, fault: found.problem } : null
}

export function lookBody(form: WordsForm): LookAtWordsBody {
  const words = form.rows.filter((r) => !isEmpty(r)).map((r) => ({ from: r.from.trim(), to: r.to.trim(), meaning: r.meaning.trim(), language: form.language }))
  return form.way === 'rewrite' ? { way: 'rewrite', words, writing: form.writing.trim() } : { way: 'exchange', words, grammar: form.grammar }
}
export const createBody = (form: WordsForm): CreateWordChangeBody => ({ ...lookBody(form), keep: form.keep })

export const FAULT_KEYS = {
  missing: 'specs.wordChanges.fault.missing',
  too_long: 'specs.wordChanges.fault.tooLong',
  no_words: 'specs.wordChanges.fault.noWords',
  same: 'specs.wordChanges.fault.same',
  twice: 'specs.wordChanges.fault.twice',
} as const satisfies Record<FormFault, string>
export const faultWords = ({ field, fault }: FormProblem): Words => ({ key: FAULT_KEYS[fault], values: { max: formatNumber(field === 'writing' ? L.writingChars : field.startsWith('meaning') ? L.meaningChars : L.wordChars) } })

/** All rules that a change begins with: those that get new words by themselves, and those that a person sees to. */
export const rulesOf = (found: Pick<WordChangeLook, 'change' | 'person'>): number => found.change + personOf(found)
export const personOf = (found: Pick<WordChangeLook, 'person'>): number => found.person.reduce((sum, p) => sum + p.rules, 0)

// ---- what it costs ----

export function costWords(estimate: WordChangeEstimate | null): Words {
  if (estimate === null) return { key: 'specs.wordChanges.cost.none' }
  const [key, values] = aboutCost(estimate)
  return { key, values }
}
/** What the page offers for the agents: what was spent, and a little more than the rest may cost. */
export const budgetOffered = (c: Pick<WordChange, 'spentUsd' | 'estimate' | 'budgetUsd'>): number => Math.max(c.budgetUsd ?? 0, Math.max(L.budgetMinUsd, Math.ceil(((c.spentUsd ?? 0) + (c.estimate?.highUsd ?? 0) * 1.2) * 20) / 20))
export const budgetFault = (typed: string, spentUsd: number): 'wrong' | 'spent' | null => {
  const amount = amountOf(typed)
  if (amount === null || amount < L.budgetMinUsd || amount > L.budgetMaxUsd) return 'wrong'
  return amount <= spentUsd ? 'spent' : null
}

// ---- one change ----

/** "policy" becomes "contract", and so on; the rules another way when no word is another one. */
export function titleWords(c: Pick<WordChange, 'words' | 'way'>, t: (key: string, values?: Record<string, string | number>) => string, locale: string): string {
  if (c.words.length === 0) return t('specs.wordChanges.one.rewritten')
  return formatList(c.words.map((w) => t('specs.wordChanges.one.pair', { from: w.from, to: w.to })), { locale })
}

const PAUSE_KEYS = { budget: 'specs.wordChanges.pause.budget', daily_limit: 'specs.wordChanges.pause.dailyLimit', failures: 'specs.wordChanges.pause.failures', agent_unavailable: 'specs.wordChanges.pause.agentUnavailable' } as const
const done = (c: WordChangeCounts): number => c.changed + c.proposed

/** Where it stands, in a sentence or two. */
export function stateWords(c: Pick<WordChange, 'state' | 'pause' | 'error' | 'putting' | 'trial' | 'rules' | 'names' | 'tests' | 'terms'>): Words[] {
  const waiting = n(c.rules.waiting)
  if (c.pause !== null) return [{ key: PAUSE_KEYS[c.pause], values: waiting }, ...(c.error ? [errorWords(c.error)] : [])]
  switch (c.state) {
    case 'trial':
      return [c.trial.waiting > 0 ? { key: 'specs.wordChanges.now.trying', values: n(c.trial.waiting) } : { key: 'specs.wordChanges.now.tried', values: n(c.trial.all) }]
    case 'making':
      return [{ key: 'specs.wordChanges.now.making', values: waiting }]
    case 'ready':
      return [{ key: c.rules.made > 0 ? 'specs.wordChanges.now.ready' : 'specs.wordChanges.now.readyNone', values: n(c.rules.made) }]
    case 'putting': {
      const of = c.putting === 'name' ? c.names : c.putting === 'test' ? c.tests : c.rules
      return [{ key: 'specs.wordChanges.now.putting', values: n(of.made) }]
    }
    case 'done':
      if (c.rules.proposed > 0 && c.rules.changed === 0) return [{ key: 'specs.wordChanges.now.proposedOnly', values: n(c.rules.proposed) }]
      return [{ key: 'specs.wordChanges.now.done', values: n(c.rules.changed) }, ...(c.rules.proposed > 0 ? [{ key: 'specs.wordChanges.now.proposed', values: n(c.rules.proposed) }] : [])]
    case 'going_back':
      return [{ key: 'specs.wordChanges.now.goingBack', values: n(c.rules.changed + c.names.changed + c.tests.changed) }]
    case 'back':
      return [{ key: 'specs.wordChanges.now.back', values: n(c.rules.back) }, ...(c.rules.kept + c.names.kept + c.tests.kept > 0 ? [{ key: 'specs.wordChanges.now.kept', values: n(c.rules.kept + c.names.kept + c.tests.kept) }] : []), ...(c.terms === 'kept' ? [{ key: 'specs.wordChanges.now.termsStay' }] : [])]
    case 'stopped':
      return [done(c.rules) > 0 ? { key: 'specs.wordChanges.now.stoppedIn', values: n(done(c.rules)) } : { key: 'specs.wordChanges.now.stopped' }]
  }
}
export const STATE_KEYS = {
  trial: 'specs.wordChanges.state.trial',
  making: 'specs.wordChanges.state.making',
  ready: 'specs.wordChanges.state.ready',
  putting: 'specs.wordChanges.state.putting',
  done: 'specs.wordChanges.state.done',
  going_back: 'specs.wordChanges.state.goingBack',
  back: 'specs.wordChanges.state.back',
  stopped: 'specs.wordChanges.state.stopped',
} as const satisfies Record<WordChange['state'], string>

/** Why a rule waits for a person or stayed as it is: in a list, and as a line with a number in the preview. */
export const REASON_KEYS = {
  both_words: 'specs.wordChanges.reason.bothWords',
  grammar: 'specs.wordChanges.reason.grammar',
  against_code: 'specs.wordChanges.reason.againstCode',
  no_code: 'specs.wordChanges.reason.noCode',
  no_answer: 'specs.wordChanges.reason.noAnswer',
  approved: 'specs.wordChanges.reason.approved',
  in_the_way: 'specs.wordChanges.reason.inTheWay',
  changed_meanwhile: 'specs.wordChanges.reason.changedMeanwhile',
  gone: 'specs.wordChanges.reason.gone',
  no_right: 'specs.wordChanges.reason.noRight',
} as const satisfies Record<WordTextReason, string>

/** Which texts the list shows; the page offers those that have some. */
export const SHOW_KEYS = {
  trial: 'specs.wordChanges.show.trial',
  person: 'specs.wordChanges.show.person',
  proposed: 'specs.wordChanges.show.proposed',
  agent: 'specs.wordChanges.show.agent',
  kept: 'specs.wordChanges.show.kept',
  all: 'specs.wordChanges.show.all',
} as const satisfies Record<WordTextShow, string>
const every = (c: Pick<WordChange, 'rules' | 'names' | 'tests'>, of: (counts: WordChangeCounts) => number): number => of(c.rules) + of(c.names) + of(c.tests)
/** `agent`: the sentences whose grammar an agent changed; rules that are written again are all of an agent. */
export function countsOf(c: Pick<WordChange, 'way' | 'rules' | 'names' | 'tests' | 'trial' | 'byAgent'>): Record<WordTextShow, number> {
  return { trial: c.trial.all, person: every(c, (k) => k.person), proposed: c.rules.proposed, agent: c.way === 'rewrite' ? 0 : c.byAgent, kept: every(c, (k) => k.kept), all: every(c, (k) => k.all) }
}
/** The heading of the list: of all that changes, rules alone or with the names and test cases that follow them. */
export function listKey(c: Pick<WordChange, 'state' | 'names' | 'tests'>, kind: WordTextKind | null): string {
  if (kind === 'name') return 'specs.wordChanges.list.names'
  if (kind === 'test') return 'specs.wordChanges.list.tests'
  if (c.state === 'trial') return 'specs.wordChanges.list.trial'
  return c.names.all + c.tests.all > 0 ? 'specs.wordChanges.list.texts' : 'specs.wordChanges.list.title'
}
/** What a person has to look at first. */
export function firstShow(c: Pick<WordChange, 'state' | 'way' | 'rules' | 'names' | 'tests' | 'trial' | 'byAgent'>): WordTextShow {
  if (c.state === 'trial') return 'trial'
  const counts = countsOf(c)
  if (c.state === 'back') return counts.kept > 0 ? 'kept' : 'all'
  return (c.state === 'ready' || c.state === 'done') && counts.person > 0 ? 'person' : 'all'
}

// ---- one text ----

/** A text in parts, with the words that are others marked. */
export function partsOf(text: string, spans: WordChangeText['beforeSpans']): WordsPart[] {
  const parts: WordsPart[] = []
  let at = 0
  for (const { from, to } of spans) {
    if (from > at) parts.push({ text: text.slice(at, from), changed: false })
    if (to > from) parts.push({ text: text.slice(from, to), changed: true })
    at = Math.max(at, to)
  }
  if (at < text.length) parts.push({ text: text.slice(at), changed: false })
  return parts
}
/** The list as it is now, with those in their places that were decided here, or that somebody is writing in, although they are no longer what the list asks for. */
export function keepDecided(before: readonly WordChangeText[], now: readonly WordChangeText[], held: readonly string[]): WordChangeText[] {
  const next = new Map(now.map((t) => [t.id, t]))
  const stays = before.flatMap((t) => next.get(t.id) ?? (held.includes(t.id) ? t : []))
  const there = new Set(stays.map((t) => t.id))
  return stays.length === 0 ? [...now] : [...stays, ...now.filter((t) => !there.has(t.id))]
}
export const TEXT_STATE_KEYS = {
  waiting: 'specs.wordChanges.text.state.waiting',
  made: 'specs.wordChanges.text.state.made',
  person: 'specs.wordChanges.text.state.person',
  proposed: 'specs.wordChanges.text.state.proposed',
  changed: 'specs.wordChanges.text.state.changed',
  left: 'specs.wordChanges.text.state.left',
  back: 'specs.wordChanges.text.state.back',
  kept: 'specs.wordChanges.text.state.kept',
} as const satisfies Record<WordChangeText['state'], string>
export const isDecidable = (t: Pick<WordChangeText, 'state'>): boolean => t.state === 'made' || t.state === 'person' || t.state === 'left'
/** The words can be typed: of a test case only on its own page. */
export const isTypable = (t: Pick<WordChangeText, 'kind'>): boolean => t.kind !== 'test'
export const typedFault = (typed: string, before: string): 'missing' | 'too_long' | 'same_as_now' | null => (typed.trim() === '' ? 'missing' : typed.trim().length > L.textChars ? 'too_long' : typed.trim() === before.trim() ? 'same_as_now' : null)
export const TYPED_FAULT_KEYS = { missing: 'specs.wordChanges.fault.missing', too_long: 'specs.wordChanges.fault.tooLong', same_as_now: 'specs.wordChanges.fault.sameAsNow' } as const

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more. `isGone`: the change is. `otherId`: the one that is under way. */
export type WordsProblem = SpecsProblem & { stale?: boolean; isGone?: boolean; otherId?: string }

/** The text as it is now, when somebody else decided about it first. */
export function decidedMeanwhile(error: unknown): WordChangeText | null {
  if (reasonOf(error) !== 'decided_meanwhile') return null
  const { success, data } = WordChangeText.safeParse(detailsOf(error).text)
  return success ? data : null
}

export function wordsProblem(error: unknown): WordsProblem {
  const reason = reasonOf(error)
  if (reason === 'other_change') {
    const otherId = detailString(error, 'changeId')
    return { key: 'specs.wordChanges.error.other', stale: true, ...(otherId ? { otherId } : {}) }
  }
  if (reason === 'nothing_to_change') return { key: 'specs.wordChanges.error.nothing', stale: true }
  if (reason === 'decided_meanwhile') return { key: 'specs.wordChanges.error.decided', stale: true }
  if (reason === 'change_state') return { key: 'specs.wordChanges.error.state', stale: true }
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.wordChanges.error.off', stale: true }
  if (code === 'validation_failed') return { key: 'specs.wordChanges.error.words' }
  if (code === 'agent_not_ready') return agentProblem(error)
  const found = specsProblem(error)
  return found.gone ? { ...found, key: 'specs.wordChanges.error.gone', isGone: true } : found
}
