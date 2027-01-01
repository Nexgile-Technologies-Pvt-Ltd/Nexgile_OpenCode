/** What the pages of these checks say (RDY-4, docs/agents/check-a-connection.md): in the words of the reader, and without a value, a text or a name of the company. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { lengthIn } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'
import { longDateIn } from '../ui/time.ts'
import type { ProofKind } from './address.ts'

export type Look = Answer<'proofs.look'>
export type CanProve = Look['can']
export type LastProof = NonNullable<Look['last']>
export type Found = NonNullable<LastProof['now']>
export type Result = Found['results'][number]
type State = Result['state']
type Why = NonNullable<Result['why']>
type Apart = Result['differs'][number]

export function countsOf(results: readonly Result[]): Record<State, number> {
  const counts = { works: 0, refused: 0, differs: 0, not_tried: 0 }
  for (const { state } of results) counts[state]++
  return counts
}
/** What somebody has to look at stands first: what is not as it should be, and an account that is not let in. The others as they came. */
export const inOrder = (results: readonly Result[]): Result[] => results.toSorted((a, b) => Number(isBad(b)) - Number(isBad(a)))
export const isBad = ({ state, step }: Pick<Result, 'state' | 'step'>): boolean => state === 'differs' || (state === 'refused' && step === 'sign_in')

/** The words of its own. All others have a check of a ready connection too. */
const MORE_WHYS = ['not_there', 'no_place', 'only_reads', 'has_key', 'costs', 'not_busy', 'not_said', 'takes_long', 'own_index', 'not_set', 'keeps_files'] as const satisfies readonly Why[]
type MoreWhy = (typeof MORE_WHYS)[number]
const isMore = (why: Why): why is MoreWhy => (MORE_WHYS as readonly Why[]).includes(why)

const RULES = ['hate', 'threats', 'sexual', 'self_harm', 'orders', 'email', 'iban', 'card', 'phone'] as const
const isOneOf = <const T extends string>(all: readonly T[], value: string): value is T => (all as readonly string[]).includes(value)
/** What a step is about: a language, a rule or a type, which stays as the database writes it. */
function aboutWords({ t }: Texts, about: string): string {
  if (about === 'en' || about === 'de') return t(`proofs.language.${about}`)
  return isOneOf(RULES, about) ? t(`proofs.rule.${about}`) : visible(about)
}
export function stepWords(texts: Texts, { step, about }: Pick<Result, 'step' | 'about'>): string {
  const { t } = texts
  if (step === 'zone' && about !== null) return t(about === 'with its zone' ? 'proofs.step.zone.with' : 'proofs.step.zone.without')
  return t(`proofs.step.${step}`, about === null ? { about: '' } : { about: aboutWords(texts, about) })
}

/** Codes for which somebody can do something. Another one stays as it is: whoever knows the system can look it up. */
const CODES = ['model_gone', 'no_access', 'no_connection', 'no_field', 'no_index', 'no_login', 'no_secret', 'not_allowed', 'not_encrypted', 'not_reachable', 'not_trusted', 'sign_in_needed'] as const
/** With the last step of a model, the day on which its maker takes it away stands here. */
const codeWords = ({ t, language }: Texts, code: string): string => (isOneOf(CODES, code) ? t(`proofs.because.${code}`) : /^\d{4}-\d{2}-\d{2}$/.test(code) ? longDateIn(language, Date.parse(code), 'UTC') : visible(code))

/** Why it was refused or not tried. Beside "something before it did not work" stands which step that was. */
export function whyWords(texts: Texts, { step, why, because }: Pick<Result, 'step' | 'why' | 'because'>): string | null {
  const { t } = texts
  const words = why === null ? null : why === 'sign_in' && step === 'sign_in' ? t('proofs.why.sign_in') : isMore(why) ? t(`proofs.why.${why}`) : t(`connections.check.why.${why}`)
  if (because === null) return words
  const said = why === 'before' ? stepWords(texts, { step: because as Result['step'], about: null }) : codeWords(texts, because)
  return words === null ? said : t('connections.check.why.about', { why: words, about: said })
}

// --- In what it is not as it should be ----------------------------------------------------------------------------------------------------------

/** The phrases that the program writes, in English, because the report is for an issue. */
const PHRASES: Readonly<Record<string, TextKey>> = {
  'at least 1': 'proofs.said.at_least', 'no number': 'proofs.said.no_number', 'a field with a text': 'proofs.said.field_with_text', 'whether there are more': 'proofs.said.whether_more',
  nothing: 'proofs.said.nothing', 'yes or no': 'proofs.said.yes_no', 'only reads': 'proofs.said.only_reads', everything: 'proofs.said.everything', 'an index of its own': 'proofs.said.own_index', 'an answer': 'proofs.said.an_answer',
  'another answer': 'proofs.said.another_answer', 'an answer after a while': 'proofs.said.answer_later', 'an answer while it is written': 'proofs.said.answer_while', timeout: 'proofs.said.timeout', canceled: 'proofs.said.canceled',
  too_long: 'proofs.said.too_long', too_large: 'proofs.said.too_large', found: 'proofs.said.found', 'a word from the beginning of the text': 'proofs.said.first_word', 'that there are more': 'proofs.said.more',
  'nothing about it': 'proofs.said.no_more', 'it still runs': 'proofs.said.runs', 'a field': 'proofs.said.a_field', 'some parts': 'proofs.said.some_parts', 'a text': 'proofs.said.a_text', 'something else': 'proofs.said.other',
  'a part by one of its words': 'proofs.said.by_word', 'the nearest parts': 'proofs.said.nearest', 'a likeness from -1 to 1': 'proofs.said.likeness', 'another number': 'proofs.said.another_number', 'a part by its id': 'proofs.said.by_id',
  'the same text': 'proofs.said.same_text', 'another one': 'proofs.said.another_text', 'a new index': 'proofs.said.new_index', 'one that was there': 'proofs.said.old_index', 'no part of others': 'proofs.said.no_other_parts', no: 'proofs.said.no',
  yes: 'proofs.said.yes', 'no index': 'proofs.said.no_index', 'the index is still there': 'proofs.said.index_there', 'a file of text': 'proofs.said.text_file', 'a file that it cannot read': 'proofs.said.unreadable',
  'the 3 files with their marks': 'proofs.said.three_files', 'the file that was taken out': 'proofs.said.out_file', 'a part of the many files': 'proofs.said.of_many', none: 'proofs.said.none', 'a look at the whole text': 'proofs.said.whole_text',
  'at a part of it': 'proofs.said.a_part_of_it', fewer: 'proofs.said.fewer', 'no row of others': 'proofs.said.no_other_rows', 'not that': 'proofs.said.not_that',
  'the nearest part, and all 5': 'proofs.said.nearest_and_all', 'the changed part in place of the old one': 'proofs.said.changed_part', 'the old one': 'proofs.said.old_part', 'the part that was taken out': 'proofs.said.out_part', 'the last part': 'proofs.said.last_part',
}
const COUNTED: ReadonlyArray<readonly [RegExp, TextKey]> = [
  [/^text of (\d+) signs$/, 'proofs.said.text_of'], [/^number of (\d+) digits$/, 'proofs.said.number_of'], [/^list of (\d+)$/, 'proofs.said.list_of'], [/^record of (\d+) fields$/, 'proofs.said.record_of'], [/^(\d+) wrong rows$/, 'proofs.said.wrong_rows'],
  [/^(\d+) rows?$/, 'proofs.said.rows'], [/^(\d+) lines?$/, 'proofs.said.lines'], [/^(\d+) numbers$/, 'proofs.said.numbers'], [/^(\d+) files$/, 'proofs.said.files'], [/^(\d+) days$/, 'proofs.said.days'], [/^more than (\d+) days$/, 'proofs.said.more_days'],
  [/^(\d+) own parts$/, 'proofs.said.own_parts'], [/^(\d+) parts of others$/, 'proofs.said.other_parts'], [/^(\d+) other parts$/, 'proofs.said.found_parts'], [/^(\d+) own rows$/, 'proofs.said.own_rows'], [/^(\d+) rows of others$/, 'proofs.said.other_rows'],
  [/^(\d+) questions without an answer$/, 'proofs.said.no_answers'], [/^over after (\d+) s$/, 'proofs.said.over_after'], [/^(\d+) of 100 of the nearest$/, 'proofs.said.near_of_100'], [/^(\d+) of 100$/, 'proofs.said.of_100'],
]
/** Null: the program has written something that these pages do not know, such as a code of the system. */
export function phraseWords({ t, language }: Texts, said: string): string | null {
  if (Object.hasOwn(PHRASES, said)) return t(PHRASES[said]!)
  if (/^\d+$/.test(said)) return new Intl.NumberFormat(language).format(Number(said))
  const time = /^(\d+) ms$/.exec(said)
  if (time) return lengthIn(language, Number(time[1]))
  for (const [pattern, key] of COUNTED) {
    const found = pattern.exec(said)
    if (found) return t(key, { count: Number(found[1]) })
  }
  if (!PLACES.test(said)) return null
  return [...said.matchAll(PLACE)].map(([, from, to]) => t('proofs.said.place', { from: Number(from), to: Number(to) })).join(', ')
}
const PLACES = /^(?:the place )?\d+ to \d+(?:, \d+ to \d+)*$/
const PLACE = /(\d+) to (\d+)/g
const AT: Readonly<Record<string, TextKey>> = {
  smallest: 'proofs.at.smallest', largest: 'proofs.at.largest', empty: 'proofs.at.empty', 'the end': 'proofs.at.the_end', 'the beginning': 'proofs.at.the_beginning', calls: 'proofs.at.calls', write: 'proofs.at.write', search: 'proofs.at.search',
}
/** Where it was not right: an own word, a language, a rule, or a name out of the settings, which stays as it is. */
function atWords(texts: Texts, at: string): string {
  if (Object.hasOwn(AT, at)) return texts.t(AT[at]!)
  const call = /^call (\d+)$/.exec(at)
  return call ? texts.t('proofs.at.call', { number: Number(call[1]) }) : aboutWords(texts, at)
}
export function apartWords(texts: Texts, kind: ProofKind, { what, at, ours, theirs }: Apart): string {
  const { t } = texts
  const [its, others] = [phraseWords(texts, ours) ?? visible(ours), phraseWords(texts, theirs) ?? visible(theirs)]
  const words = t(what === 'right' && kind === 'index' ? 'proofs.apart.right.index' : `proofs.apart.${what}`, { ours: its, theirs: others })
  return at === null ? words : t('proofs.apart.at', { at: atWords(texts, at), words })
}

// --- What it measured ---------------------------------------------------------------------------------------------------------------------------

const COUNTS = ['answers', 'calls', 'characters', 'days', 'digits', 'fields', 'files', 'noted', 'numbers', 'parts', 'reads', 'rows', 'texts', 'times', 'tokens', 'values'] as const
const TIMES = ['asked_to_wait_ms', 'ended_after_ms', 'found_after_ms', 'slowest_ms', 'waited_ms', 'written_ms'] as const
/** `10,000 parts, 98 of 100 found`. Null: it has measured nothing that somebody would like to know. */
export function factWords({ t, language }: Texts, { ours, theirs, apart = 0, found_of_100: found, statement, ...others }: Result['facts']): string | null {
  const said = Object.entries(others).flatMap(([name, value]) => (isOneOf(COUNTS, name) ? [t(`proofs.fact.${name}`, { count: value })] : isOneOf(TIMES, name) ? [t(`proofs.fact.${name}`, { time: lengthIn(language, value) })] : []))
  if (statement !== undefined) said.push(t('proofs.fact.statement', { number: statement }))
  if (ours !== undefined && theirs !== undefined) said.push(t(apart === 0 ? 'proofs.fact.tokens.same' : 'proofs.fact.tokens.apart', { ours, theirs, apart }))
  if (found !== undefined) said.push(t('proofs.fact.found_of_100', { number: found }))
  return said.length === 0 ? null : said.join(', ')
}

// --- How it ended, and what the Runtime did not do ------------------------------------------------------------------------------------------------

const MORE_ENDS = ['gone', 'changed', 'stop'] as const
export function endWords({ t }: Texts, { why }: Pick<LastProof, 'why'>, system: string): string {
  if (why === null) return t('connections.check.end.done')
  return isOneOf(MORE_ENDS, why) ? t(`proofs.end.${why}`) : t(`connections.check.end.${why}`, { system })
}

const OWN = ['at_work', 'only_reads', 'not_its_place', 'bad_schema', 'is_stopped'] as const
const SHARED = ['is_over', 'not_over', 'nothing_left', 'area_not_for_tests', 'connection_not_for_tests'] as const
/** Why the Runtime did not do it. Null: it is no reason of a check. */
export const refusedKey = (reason: string | null): TextKey | null => (reason === null ? null : isOneOf(OWN, reason) ? `proofs.no.${reason}` : isOneOf(SHARED, reason) ? `connections.check.no.${reason}` : null)
