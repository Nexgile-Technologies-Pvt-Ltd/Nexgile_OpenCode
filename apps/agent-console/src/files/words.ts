/** Files in words: what a file is called by what is in it, what a field takes, and why one is not taken. */
import { type KindWord, wordOfType, wordsOfTypes } from '@nexgile/agent-spec/file-kinds'
import { keyNamed, type Language, type TextKey, type Texts } from '../i18n/index.ts'
import { sizeOf } from '../ui/FormField.tsx'
import type { IconName } from '../ui/Icon.tsx'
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

/** The drawing beside its name. */
export const iconOf = (type: string | null): IconName => {
  const kind = type === null ? 'other' : wordOfType(type)
  return kind === 'picture' ? 'picture' : kind === 'zip' ? 'archive' : 'file'
}

/** One file in it that is locked says nothing about the others. */
export const isArchive = ({ type }: Pick<FileOfCase, 'type'>): boolean => wordOfType(type) === 'zip'

/** Of a hundred words, so many are sure. With one that is not, it never says a hundred. */
export const shareSure = ({ words, unsure }: { words: number; unsure: number }): number | null => (words === 0 ? null : Math.floor(((words - unsure) / words) * 100))

/** Whether a person has something to do on a file: a word that is not sure, or a page that nobody could read. */
export const needsLook = (recognised: FileOfCase['recognised']): boolean => recognised !== null && recognised.unsure + recognised.unread > 0

type Reading = Pick<NonNullable<FileOfCase['read']>, 'why' | 'holds' | 'noticed'>

/** An agent lacks more than a drawing or what the file itself hides: somebody has to look what stands there. */
const LACKING = ['files_password', 'files_damaged', 'files_left_out', 'files_other', 'cells_left_out', 'attachments_left_out', 'macros']
const isLacking = (read: Reading): boolean => read.why !== null || read.noticed.some(({ code }) => LACKING.includes(code))

/** What of the file is not in the text that an agent gets. The Runtime calls the file read in part because of the same ones (`packages/agent-runtime/src/documents/whole/said.ts`), and `scripts/__tests__/knowledge-base-page.test.ts` compares the two. */
export const NOT_IN_TEXT: readonly string[] = [...LACKING, 'hidden_text', 'pictures', 'charts', 'unseen']
export const isNotInText = ({ code }: Reading['noticed'][number]): boolean => NOT_IN_TEXT.includes(code)

/** Whether a person has to look at a file, or an agent has read it whole. Null: neither is known. */
export function standingOf({ recognised, read, state }: Pick<FileOfCase, 'recognised' | 'read' | 'state'>): 'look' | 'read' | null {
  if (state !== 'ready' || (recognised === null && read === null)) return null
  return needsLook(recognised) || (read !== null && isLacking(read)) ? 'look' : 'read'
}

const counted = ({ t }: Pick<Texts, 't'>, group: 'holds' | 'noticed', code: string, count: number): string[] => {
  const key = keyNamed(`files.${group}.${code}`) ?? (keyNamed(`files.${group}.${code}_other`) && (`files.${group}.${code}` as TextKey))
  return key ? [t(key, { count })] : []
}

/** `4 sheets, 212 rows, formulas read as values`: what is in a file. */
export const holdsText = (texts: Pick<Texts, 't'>, holds: Reading['holds']): string => holds.flatMap(({ what, count }) => (count > 0 ? counted(texts, 'holds', what, count) : [])).join(', ')

/** `2 pictures without a text`: what of it an agent did not get, or gets with a word beside it. */
export const noticedTexts = (texts: Pick<Texts, 't'>, noticed: Reading['noticed']): string[] => noticed.flatMap(({ code, count }) => counted(texts, 'noticed', code, count))

/** `opens only with a password`: why an agent has no text of a file. */
export const whyText = ({ t }: Pick<Texts, 't'>, why: string): string => t(keyNamed(`files.why.${why}`) ?? 'files.why.other')

const upper = (language: Language, text: string): string => text.charAt(0).toLocaleUpperCase(language) + text.slice(1)

/** `Text recognised, 94 % sure · 1 word to check`, `Scan, 3 pages, text recognised`: what was read in a picture. Null: nobody has read a picture in it. */
export function recognisedText({ t, language }: Pick<Texts, 't' | 'language'>, { type, recognised }: Pick<FileOfCase, 'type' | 'recognised'>, isInside = false): string | null {
  if (recognised === null) return null
  const { pages, words, unsure, unread } = recognised
  const share = shareSure(recognised)
  const sure = share !== null && unsure > 0 ? t('files.read.sure', { share: new Intl.NumberFormat(language, { style: 'percent' }).format(share / 100) }) : ''
  const scan = wordOfType(type) === 'picture' && pages + unread <= 1 ? '' : t('files.read.scan', { count: pages + unread })
  const text = words > 0 ? t('files.read.text') : unread === 0 ? t('files.read.nothing') : ''
  // in an archive, pictures stand beside files that are none
  const said = (isInside ? [pages > 0 ? t('files.read.inside', { count: pages }) : '', sure] : [scan, text, sure]).filter(Boolean).join(', ')
  return [upper(language, said), unsure > 0 && t('files.read.unsure', { count: unsure }), unread > 0 && t('files.read.unread', { count: unread })].filter(Boolean).join(' · ')
}

/** What of a file is not in its text at all, in the second line of a list. The page beside it says the rest. */
const IN_A_LIST = [...NOT_IN_TEXT, 'hidden_sheets', 'hidden_slides']

/** The second line of a file in a list. */
export function aboutFileOfCase(texts: Texts, file: Pick<FileOfCase, 'type' | 'size' | 'read' | 'recognised' | 'hasPassword' | 'state' | 'hasPictures'>): string {
  const { t, language } = texts
  const { type, size, read, recognised, hasPassword, state } = file
  if (state === 'refused') return t('files.state.refused')
  if (state !== 'ready') return t('files.state.looks')
  const lacks = read === null ? [] : noticedTexts(texts, read.noticed.filter(({ code }) => IN_A_LIST.includes(code)))
  const isInside = read?.holds.some(({ what }) => what === 'files') === true
  const seen = recognisedText(texts, file, isInside)
  const holds = read === null || (read.why !== null && !isInside) ? '' : holdsText(texts, read.holds)
  if (isInside && seen !== null) return [upper(language, holds), seen, ...lacks].filter(Boolean).join(' · ')
  if (seen !== null) return [seen, ...lacks].join(' · ')
  if (holds !== '' && read?.why === null) return [upper(language, holds), ...lacks].join(' · ')
  const isUnread = read === null && !hasPassword && wordOfType(type) === 'picture' && file.hasPictures
  return [kindName(t, type), sizeOf(language, size), read !== null && read.why !== null ? whyText(texts, read.why) : hasPassword && t('files.read.password'), isUnread && t('files.read.notYet'), ...lacks].filter(Boolean).join(' · ')
}
