/** What a field for files takes, and why a file is not taken, in words. They come late (`src/i18n/late.ts`): only the pages with such a field have them. */
import { type KindWord, wordsOfTypes } from '@nexgile/agent-spec/file-kinds'
import type { Language, TextKey, Texts } from '../i18n/index.ts'
import { sizeOf } from '../ui/size.ts'
import { visible } from '../ui/outside.ts'
import type { FileLimits, FileProblem, SentFile } from './sending.ts'

/** With its article, as one that somebody takes: `an Excel file`. */
const ONE: Record<KindWord, TextKey> = {
  pdf: 'sending.one.pdf', picture: 'sending.one.picture', word: 'sending.one.word', excel: 'sending.one.excel', powerpoint: 'sending.one.powerpoint', text: 'sending.one.text', csv: 'sending.one.csv',
  web: 'sending.one.web', json: 'sending.one.json', xml: 'sending.one.xml', zip: 'sending.one.zip', email: 'sending.one.email', sound: 'sending.one.sound', film: 'sending.one.film', program: 'sending.one.program', other: 'sending.one.other',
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
  const kinds = types ? kindsOf(texts, types) : t('sending.limit.any')
  return [kinds.charAt(0).toLocaleUpperCase(language) + kinds.slice(1), t('sending.limit.size', { size: limitOf(language, most) }), Number.isFinite(count) && count > 1 && t('sending.limit.count', { count })].filter(Boolean).join(' · ')
}

const PROBLEMS: Record<Exclude<FileProblem, 'kind' | 'too_large'>, TextKey> = {
  empty: 'sending.problem.empty', two_kinds: 'sending.problem.twoKinds', unreadable: 'sending.problem.unreadable', name: 'sending.problem.name', virus: 'sending.problem.virus', changed: 'sending.problem.changed',
  not_looked_at: 'sending.problem.notLookedAt', not_taken: 'sending.problem.notTaken', lost: 'sending.problem.lost', used: 'sending.problem.used', gone: 'sending.problem.gone', too_many: 'sending.problem.tooMany', full: 'sending.problem.full', runtime_full: 'sending.problem.runtimeFull',
  may_not: 'sending.problem.mayNot', way: 'sending.problem.way', other: 'sending.problem.other',
}

/** Why this one is not taken, and what to take instead. */
export function problemOfFile(texts: Texts, { problem, size }: Pick<SentFile, 'problem' | 'size'>, { types, most }: FileLimits): string {
  const { t, language } = texts
  if (problem === 'kind') return types ? t('sending.problem.kind', { kinds: kindsOf(texts, types) }) : t('sending.problem.program')
  if (problem === 'too_large') return t('sending.problem.tooLarge', { size: sizeOf(language, size), most: limitOf(language, most) })
  return t(PROBLEMS[problem ?? 'other'])
}
