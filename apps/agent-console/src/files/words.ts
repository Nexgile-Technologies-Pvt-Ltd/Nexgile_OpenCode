/** Files in words: what a file is called by what is in it, what a field takes, and why one is not taken. */
import { type KindWord, wordOfType, wordsOfTypes } from '@nexgile/agent-spec/file-kinds'
import type { Language, TextKey, Texts } from '../i18n/index.ts'
import { sizeOf } from '../ui/FormField.tsx'
import { visible } from '../ui/outside.ts'
import type { FileOfCase } from './recognised.ts'
import type { FileLimits, FileProblem, SentFile } from './sending.ts'

const KINDS: Record<KindWord, TextKey> = {
  pdf: 'files.kind.pdf', picture: 'files.kind.picture', word: 'files.kind.word', excel: 'files.kind.excel', powerpoint: 'files.kind.powerpoint', text: 'files.kind.text', csv: 'files.kind.csv',
  web: 'files.kind.web', zip: 'files.kind.zip', email: 'files.kind.email', sound: 'files.kind.sound', film: 'files.kind.film', program: 'files.kind.program', other: 'files.kind.other',
}

/** `PDF` for `application/pdf`, in the language of the person. */
export const kindName = (t: Texts['t'], type: string): string => t(KINDS[wordOfType(type)])

/** With its article, as one that somebody takes: `an Excel file`. */
const ONE: Record<KindWord, TextKey> = {
  pdf: 'files.one.pdf', picture: 'files.one.picture', word: 'files.one.word', excel: 'files.one.excel', powerpoint: 'files.one.powerpoint', text: 'files.one.text', csv: 'files.one.csv',
  web: 'files.one.web', zip: 'files.one.zip', email: 'files.one.email', sound: 'files.one.sound', film: 'files.one.film', program: 'files.one.program', other: 'files.one.other',
}

/** `a PDF, a picture or an Excel file`, for the kinds that a field takes. */
const kindsOf = ({ t, language }: Pick<Texts, 't' | 'language'>, types: readonly string[]): string =>
  new Intl.ListFormat(language, { type: 'disjunction' }).format(wordsOfTypes(types).map((word) => (typeof word === 'string' ? t(ONE[word]) : visible(word.type))))

const MB = 1024 * 1024
/** A limit is a round number in one of the two ways in which people count: `25 MB`. */
const limitOf = (language: Language, bytes: number): string => (bytes >= MB && bytes % MB === 0 ? `${bytes / MB} MB` : bytes >= 1e6 && bytes % 1e6 === 0 ? `${bytes / 1e6} MB` : sizeOf(language, bytes))

/** `A PDF, a picture or an Excel file · up to 25 MB`: what stands below the place where a file is dropped. */
export function limitsText(texts: Texts, { types, most }: FileLimits, count: number): string {
  const { t, language } = texts
  const kinds = types ? kindsOf(texts, types) : t('files.limit.any')
  return [kinds.charAt(0).toLocaleUpperCase(language) + kinds.slice(1), t('files.limit.size', { size: limitOf(language, most) }), Number.isFinite(count) && count > 1 && t('files.limit.count', { count })].filter(Boolean).join(' · ')
}

const PROBLEMS: Record<Exclude<FileProblem, 'kind' | 'too_large'>, TextKey> = {
  empty: 'files.problem.empty', two_kinds: 'files.problem.twoKinds', unreadable: 'files.problem.unreadable', name: 'files.problem.name', virus: 'files.problem.virus', changed: 'files.problem.changed',
  not_looked_at: 'files.problem.notLookedAt', not_taken: 'files.problem.notTaken', lost: 'files.problem.lost', used: 'files.problem.used', gone: 'files.problem.gone', too_many: 'files.problem.tooMany',
  may_not: 'files.problem.mayNot', way: 'files.problem.way', other: 'files.problem.other',
}

/** Why this one is not taken, and what to take instead. */
export function problemOfFile(texts: Texts, { problem, size }: Pick<SentFile, 'problem' | 'size'>, { types, most }: FileLimits): string {
  const { t, language } = texts
  if (problem === 'kind') return types ? t('files.problem.kind', { kinds: kindsOf(texts, types) }) : t('files.problem.program')
  if (problem === 'too_large') return t('files.problem.tooLarge', { size: sizeOf(language, size), most: limitOf(language, most) })
  return t(PROBLEMS[problem ?? 'other'])
}

/** What the Runtime says about a file when the run should begin, by the code of the field. */
const CODES: Readonly<Record<string, FileProblem>> = { file_unknown: 'gone', file_not_whole: 'lost', file_used: 'used', file_kind: 'kind', file_too_large: 'too_large' }
export const problemOfCode = (code: string): FileProblem => (Object.hasOwn(CODES, code) ? CODES[code]! : 'other')

/** Of a hundred words, so many are sure. With one that is not, it never says a hundred. */
export const shareSure = ({ words, unsure }: { words: number; unsure: number }): number | null => (words === 0 ? null : Math.floor(((words - unsure) / words) * 100))

/** Whether a person has something to do on a file: a word that is not sure, or a page that nobody could read. */
export const needsLook = (recognised: FileOfCase['recognised']): boolean => recognised !== null && recognised.unsure + recognised.unread > 0

/** Whether a person has to look at a file, or an agent has read it whole. Null: neither is known. */
export const standingOf = ({ recognised, state }: Pick<FileOfCase, 'recognised' | 'state'>): 'look' | 'read' | null => (state !== 'ready' || recognised === null ? null : needsLook(recognised) ? 'look' : 'read')

/** `Text recognised, 94 % sure · 1 word to check`, `Scan, 3 pages, text recognised`: what was read in a picture. Null: nobody has read a picture in it. */
export function recognisedText({ t, language }: Pick<Texts, 't' | 'language'>, { type, recognised }: Pick<FileOfCase, 'type' | 'recognised'>): string | null {
  if (recognised === null) return null
  const { pages, words, unsure, unread } = recognised
  const share = shareSure(recognised)
  const sure = share !== null && unsure > 0 ? t('files.read.sure', { share: new Intl.NumberFormat(language, { style: 'percent' }).format(share / 100) }) : ''
  const scan = wordOfType(type) === 'picture' && pages + unread <= 1 ? '' : t('files.read.scan', { count: pages + unread })
  const text = words > 0 ? t('files.read.text') : unread === 0 ? t('files.read.nothing') : ''
  const said = [scan, text, sure].filter(Boolean).join(', ')
  return [said.charAt(0).toLocaleUpperCase(language) + said.slice(1), unsure > 0 && t('files.read.unsure', { count: unsure }), unread > 0 && t('files.read.unread', { count: unread })].filter(Boolean).join(' · ')
}

/** The second line of a file in a list. */
export function aboutFileOfCase(texts: Texts, file: Pick<FileOfCase, 'type' | 'size' | 'recognised' | 'hasPassword' | 'state' | 'hasPictures'>): string {
  const { t, language } = texts
  const { type, size, recognised, hasPassword, state } = file
  if (state === 'refused') return t('files.state.refused')
  if (state !== 'ready') return t('files.state.looks')
  const isUnread = recognised === null && !hasPassword && wordOfType(type) === 'picture' && file.hasPictures
  return recognisedText(texts, file) ?? [kindName(t, type), sizeOf(language, size), hasPassword && t('files.read.password'), isUnread && t('files.read.notYet')].filter(Boolean).join(' · ')
}
