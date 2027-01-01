/**
 * What the Terms tab of a project's settings works with (DSI-4), without React: a term's fields as typed, what is wrong
 * with them before they are sent (the server checks the same), the list as it is shown, and the words of a refusal.
 */
import { SPEC_TERM_LIMITS, type CreateSpecTermBody, type SpecTerm, type SpecTermLanguage, type SpecTermList, type SpecTermState, type SpecTermWord } from '@nexgile/platform-client'
import { hasWords, termKey, termLanguageOf } from '@nexgile/spec-model/terms'
import { codeOf, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** Whose list the tab shows: this project's (with the organisation's under it), or the organisation's own. */
export type TermsScope = 'project' | 'organisation'

export const TERM_LANGUAGE_KEYS: Record<SpecTermLanguage, string> = {
  en: 'specs.terms.language.en',
  de: 'specs.terms.language.de',
  fr: 'specs.terms.language.fr',
}

/** A term's fields as typed: a list of words is one word or phrase a line. */
export interface TermValues {
  term: string
  meaning: string
  allowed: string
  avoid: string
  exceptions: string
  codeName: string
  language: SpecTermLanguage
  state: SpecTermState
  ownerUserId: string | null
}

export const EMPTY_TERM: TermValues = { term: '', meaning: '', allowed: '', avoid: '', exceptions: '', codeName: '', language: 'en', state: 'agreed', ownerUserId: null }

export function valuesOfTerm(term: SpecTerm): TermValues {
  return {
    term: term.term,
    meaning: term.meaning,
    allowed: term.allowed.join('\n'),
    avoid: term.avoid.join('\n'),
    exceptions: term.exceptions.join('\n'),
    codeName: term.codeName ?? '',
    language: term.language,
    state: term.state,
    ownerUserId: term.ownerUserId,
  }
}

/**
 * The words of a list as typed: one a line, or several with commas (also the Chinese and Japanese ones), without the empty lines and a word written twice.
 * `phrases` keep their commas.
 */
export function wordsOf(text: string, phrases = false): string[] {
  const seen = new Set<string>()
  return text
    .split(phrases ? /\r?\n/ : /\r?\n|[,，、]/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !seen.has(line) && Boolean(seen.add(line)))
}

export function bodyOf(values: TermValues): CreateSpecTermBody & Pick<TermValues, 'language'> {
  return {
    term: values.term.trim(),
    meaning: values.meaning.trim(),
    allowed: wordsOf(values.allowed),
    avoid: wordsOf(values.avoid),
    exceptions: wordsOf(values.exceptions, true),
    codeName: values.codeName.trim() || null,
    language: values.language,
    state: values.state,
    ownerUserId: values.ownerUserId,
  }
}

export type TermField = 'term' | 'meaning' | 'allowed' | 'avoid' | 'exceptions' | 'codeName' | 'ownerUserId'
export type TermFaults = Partial<Record<TermField, { key: string; values?: Record<string, string | number> }>>

/** What is wrong with the fields, by field, as i18n keys. */
export function checkTerm(values: TermValues): TermFaults {
  const out: TermFaults = {}
  const body = bodyOf(values)
  const max = SPEC_TERM_LIMITS.wordChars
  if (!body.term) out.term = { key: 'specs.terms.form.termRequired' }
  else if (body.term.length > max || !hasWords(body.term)) out.term = { key: 'specs.terms.form.wordRule', values: { max } }
  if (body.meaning.length > SPEC_TERM_LIMITS.meaningChars) out.meaning = { key: 'specs.terms.form.tooLong', values: { max: SPEC_TERM_LIMITS.meaningChars } }
  for (const field of ['allowed', 'avoid', 'exceptions'] as const) {
    if (body[field].length > SPEC_TERM_LIMITS.words) out[field] = { key: 'specs.terms.form.tooManyWords', values: { max: SPEC_TERM_LIMITS.words } }
    else if (body[field].some((word) => word.length > max || !hasWords(word))) out[field] = { key: 'specs.terms.form.wordRule', values: { max } }
  }
  if ((body.codeName?.length ?? 0) > SPEC_TERM_LIMITS.codeNameChars) out.codeName = { key: 'specs.terms.form.tooLong', values: { max: SPEC_TERM_LIMITS.codeNameChars } }
  // the word itself, or a word that is fine for it, cannot also be one not to use
  const fine = new Set([body.term, ...body.allowed].map(termKey))
  if (!out.avoid && body.term) {
    const both = body.avoid.find((word) => fine.has(termKey(word)))
    if (both !== undefined) out.avoid = { key: 'specs.terms.form.bothWays', values: { word: both } }
  }
  return out
}

/** A refusal of a save as the form says it: under its field when it is about one. */
export interface TermProblem extends Omit<SpecsProblem, 'field'> {
  term?: TermField
  /** Somebody changed the term meanwhile: the list is read again, and the next save is made from it. */
  stale?: boolean
}

const MAP_CONFLICTS: Readonly<Record<string, string>> = { not_on_map: 'specs.terms.errors.notOnMap', on_map: 'specs.terms.errors.onMap', not_taken: 'specs.terms.errors.notTaken' }

export function termProblem(error: unknown): TermProblem {
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'specs.terms.errors.taken', term: 'term' }
  if (code === 'stale_revision') return { key: 'specs.terms.errors.stale', stale: true }
  // somebody took its meaning over into the company map while the form was open
  if (reasonOf(error) === 'in_company_map') return { key: 'specs.terms.errors.inMap', term: 'meaning', stale: true }
  // USE-5: the map changed since the list was read
  const reason = reasonOf(error) ?? ''
  if (code === 'conflict' && Object.hasOwn(MAP_CONFLICTS, reason)) return { key: MAP_CONFLICTS[reason]!, stale: true }
  if (code === 'limit_reached') return { key: 'specs.terms.errors.full', values: { max: SPEC_TERM_LIMITS.perList } }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    for (const field of ['term', 'meaning', 'allowed', 'avoid', 'exceptions', 'codeName', 'ownerUserId'] as const) {
      if (fields.includes(field)) return { key: field === 'ownerUserId' ? 'specs.terms.errors.owner' : 'specs.terms.errors.invalid', term: field }
    }
    return { key: 'specs.terms.errors.invalid' }
  }
  const { field: _field, ...problem } = specsProblem(error)
  return problem
}

/** The same word in the same language, in either list. */
export const sameWord = (a: Pick<SpecTerm, 'term' | 'language'>, b: Pick<SpecTerm, 'term' | 'language'>): boolean => a.language === b.language && termKey(a.term) === termKey(b.term)

/** Whether a list read again says the same: nobody changed, added or deleted a term. */
export function sameList(a: SpecTermList, b: SpecTermList): boolean {
  const said = (list: SpecTermList) => list.items.map((item) => `${item.id}:${item.revision}:${item.ownerName ?? ''}:${item.map ? JSON.stringify(item.map) : ''}`).join('\n')
  return a.enabled === b.enabled && said(a) === said(b)
}

export interface ShownTerm {
  term: SpecTerm
  /** The project defines the organisation's word its own way: this row is not used here. */
  replaced: boolean
  /** The project's own meaning of a word the organisation has too. */
  overrides: boolean
}

/** The rows of the list: proposals first (somebody has to decide), then by word; those that `query` finds. */
export function shownTerms(items: readonly SpecTerm[], query: string): ShownTerm[] {
  const own = items.filter((item) => item.scope === 'project')
  const base = items.filter((item) => item.scope === 'organisation')
  const wanted = query.normalize('NFC').trim().toLowerCase()
  const matches = (item: SpecTerm) => !wanted || [item.term, item.meaning, item.codeName ?? '', ...item.allowed, ...item.avoid].some((text) => text.normalize('NFC').toLowerCase().includes(wanted))
  return items
    .filter(matches)
    .map((term) => ({
      term,
      replaced: term.scope === 'organisation' && own.some((item) => item.state === 'agreed' && sameWord(item, term)),
      overrides: term.scope === 'project' && base.some((item) => item.state === 'agreed' && sameWord(item, term)),
    }))
    .sort((a, b) => Number(b.term.state === 'proposed') - Number(a.term.state === 'proposed'))
}

/**
 * What **Use this meaning** saves for a word the documents define: the project's own term with that meaning, the
 * organisation's term copied into the project with it, or a new term in the language of the meaning (`language`, the
 * project's, where that does not show).
 */
export function decisionOf(word: SpecTermWord, meaning: string, items: readonly SpecTerm[], language: SpecTermLanguage): { update: SpecTerm; values: TermValues } | { create: TermValues } {
  const text = meaning.slice(0, SPEC_TERM_LIMITS.meaningChars)
  const listed = items.find((item) => item.id === word.termId)
  if (listed?.scope === 'project') return { update: listed, values: { ...valuesOfTerm(listed), meaning: text, state: 'agreed' } }
  if (listed) return { create: { ...valuesOfTerm(listed), meaning: text, state: 'agreed', ownerUserId: null } }
  return { create: { ...EMPTY_TERM, term: word.word, meaning: text, language: termLanguageOf(text, language) } }
}
