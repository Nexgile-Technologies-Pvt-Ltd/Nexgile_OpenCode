/** QAL-2: what the code does today, in the words of a file: whole sentences for somebody who does not know the application. From en.json, as the words of any made file. Pure. */
import { openPointKey } from '@nexgile/platform-client'
import type { Translate } from '../doc-files/words.ts'

/** The most sure first: `code_is_wrong`: a person decided it. `undecided`: nobody said yet which side is right. `new_words`: they wait to be accepted. `changed`: the lines were changed, and nobody compared them since. */
export const CODE_TODAY_WHYS = ['code_is_wrong', 'undecided', 'new_words', 'changed'] as const
export interface CodeToday {
  why: (typeof CODE_TODAY_WHYS)[number]
  /** What the code does: "more than 45 days late"; the new words of `new_words`. Null: nobody wrote it down, or the reader may not open the code. */
  does: string | null
  /** The words that are right, when the page still says what the code does. */
  right: string | null
  /** The numbers of the differences between documents and code (`drift_differences.number`), and of the open point where it was decided. */
  differences: number[]
  openPoint: number | null
  /** When it was decided, or when the lines were changed. */
  at: string | null
  /** The cards and bugs that will change the code and are not done. */
  work: Array<{ key: string; title: string }>
}

/** A list as a sentence has it: "PA-1, PA-3 and BUG-1". */
const LIST = new Intl.ListFormat('en', { type: 'conjunction' })
const listed = (words: readonly string[]): string => LIST.format(words)

/** Where it was found or decided: "difference 4", "differences 1 and 2, OP-13". */
const whereOf = (c: Pick<CodeToday, 'differences' | 'openPoint'>, t: Translate): string =>
  [...(c.differences.length === 0 ? [] : [t('specs.codeToday.differences', { count: c.differences.length, numbers: listed(c.differences.map(String)) })]), ...(c.openPoint === null ? [] : [openPointKey(c.openPoint)])].join(', ')

/** `day`: a moment as the file writes it. */
export function codeTodayWords(c: CodeToday, t: Translate, day: (iso: string) => string): string {
  const other = c.does === null ? t('specs.codeToday.other') : t('specs.codeToday.does', { does: c.does })
  const work = c.work.length === 0 ? [] : [t('specs.codeToday.work', { keys: listed(c.work.map((w) => w.key)) })]
  switch (c.why) {
    case 'code_is_wrong':
      return [...(c.right === null ? [other, t('specs.codeToday.isWrong', { where: whereOf(c, t) })] : [t('specs.codeToday.saysWrong', { where: whereOf(c, t) }), t('specs.codeToday.right', { right: c.right })]), ...work].join(' ')
    case 'undecided':
      return [other, t('specs.codeToday.undecided', { where: whereOf(c, t) })].join(' ')
    case 'new_words':
      return t('specs.codeToday.newWords', { words: c.does ?? '' })
    case 'changed':
      return c.at === null ? t('specs.codeToday.changed') : t('specs.codeToday.changedOn', { day: day(c.at) })
  }
}
