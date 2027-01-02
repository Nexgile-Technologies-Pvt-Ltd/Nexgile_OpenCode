/** What is in a file, and what of it an agent did not get, in words. Most of them come late (`src/i18n/late.ts`): only the pages of a run and of a base of knowledge say so much about a file. */
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import { keyNamed, type TextKey, type Texts } from '../i18n/index.ts'
import { sizeOf } from '../ui/size.ts'
import type { FileOfCase } from './recognised.ts'
import { kindName, needsLook, recognisedText, upper } from './words.ts'

type Reading = Pick<NonNullable<FileOfCase['read']>, 'why' | 'holds' | 'noticed'>

/** An agent lacks more than a drawing or what the file itself hides: somebody has to look what stands there. */
const LACKING = ['files_password', 'files_refused', 'files_damaged', 'files_left_out', 'files_other', 'cells_left_out', 'attachments_left_out', 'macros']
/** `pages_missing`: a paper counts more pages than are there. The agent has read all of the file, and somebody has to look for the page. */
const isLacking = (read: Reading): boolean => read.why !== null || read.noticed.some(({ code }) => code === 'pages_missing' || LACKING.includes(code))

/** What of the file is not in the text that an agent gets. The Runtime calls the file read in part because of the same ones (`packages/agent-runtime/src/documents/whole/said.ts`), and `scripts/__tests__/knowledge-base-page.test.ts` compares the two. */
export const NOT_IN_TEXT: readonly string[] = [...LACKING, 'hidden_text', 'pictures', 'charts', 'unseen']
export const isNotInText = ({ code }: Reading['noticed'][number]): boolean => NOT_IN_TEXT.includes(code)

/** Whether a person has to look at a file, or an agent has read it whole. Null: neither is known. */
export function standingOf({ recognised, read, state }: Pick<FileOfCase, 'recognised' | 'read' | 'state'>): 'look' | 'read' | null {
  if (state !== 'ready' || (recognised === null && read === null)) return null
  return needsLook(recognised) || (read !== null && isLacking(read)) ? 'look' : 'read'
}

const counted = ({ t }: Pick<Texts, 't'>, name: string, count: number): string[] => {
  const key = keyNamed(name) ?? (keyNamed(`${name}_other`) && (name as TextKey))
  return key ? [t(key, { count })] : []
}

/** `4 sheets, 212 rows, formulas read as values`: what is in a file. */
export const holdsText = (texts: Pick<Texts, 't'>, holds: Reading['holds']): string => holds.flatMap(({ what, count }) => (count > 0 ? counted(texts, `inside.holds.${what}`, count) : [])).join(', ')

/** `2 pictures without a text`: what of it an agent did not get, or gets with a word beside it. */
export const noticedTexts = (texts: Pick<Texts, 't'>, noticed: Reading['noticed']): string[] => noticed.flatMap(({ code, count }) => counted(texts, `inside.noticed.${code}`, count))

/** `opens only with a password`: why an agent has no text of a file. */
export const whyText = ({ t }: Pick<Texts, 't'>, why: string): string => t(keyNamed(`inside.why.${why}`) ?? 'inside.why.other')

/** What of a file is not in its text at all, and what is not in the file, in the second line of a list. The page beside it says the rest. */
const IN_A_LIST = [...NOT_IN_TEXT, 'hidden_sheets', 'hidden_slides', 'pages_missing']

/** An archive, or an email with something attached. */
export const holdsFiles = (read: Pick<Reading, 'holds'> | null): boolean => read?.holds.some(({ what }) => what === 'files') === true

/** The second line of a file in a list. */
export function aboutFileOfCase(texts: Texts, file: Pick<FileOfCase, 'type' | 'size' | 'read' | 'recognised' | 'hasPassword' | 'state' | 'hasPictures' | 'madeBy' | 'papersLeft'>): string {
  const { t, language } = texts
  const { type, size, read, recognised, hasPassword, state } = file
  // what a step or an agent has made is only refused because it does not fit
  if (state === 'refused') return t(file.madeBy === null ? 'files.state.refused' : 'files.state.unfit')
  if (state !== 'ready') return t('files.state.looks')
  const lacks = read === null ? [] : noticedTexts(texts, read.noticed.filter(({ code }) => IN_A_LIST.includes(code)))
  const isInside = holdsFiles(read)
  const seen = recognisedText(texts, file, isInside)
  const left = file.papersLeft?.length ? counted(texts, 'inside.papers.left', file.papersLeft.length) : []
  const holds = read === null || (read.why !== null && !isInside) ? '' : holdsText(texts, read.holds)
  if (isInside && seen !== null) return [upper(language, holds), ...left, seen, ...lacks].filter(Boolean).join(' · ')
  // the scan of a pile: how many papers are in it, and that nothing was done with some of them, says more than how well they were read
  if (seen !== null) return [upper(language, holdsText(texts, (read?.holds ?? []).filter(({ what }) => what === 'documents'))), ...left, seen, ...lacks].filter(Boolean).join(' · ')
  if (holds !== '' && read?.why === null) return [upper(language, holds), ...left, ...lacks].join(' · ')
  const isUnread = read === null && !hasPassword && wordOfType(type) === 'picture' && file.hasPictures
  return [kindName(t, type), sizeOf(language, size), read !== null && read.why !== null ? whyText(texts, read.why) : hasPassword && t('files.read.password'), isUnread && t('files.read.notYet'), ...lacks].filter(Boolean).join(' · ')
}
