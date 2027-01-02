/**
 * QAL-2: what is known of the code of today where a document says something else (docs/specs/drift-checks.md, "In files and at open points"):
 * its shape, and its words from en.json. Whole sentences, for somebody who does not know the application. Pure.
 */
import { z } from 'zod'
import { Timestamp } from './common.ts'
import { openPointKey } from './specs-open-point-kinds.ts'

/** The most sure first: `code_is_wrong`: a person decided it. `undecided`: nobody said yet which side is right. `new_words`: they wait to be accepted. `changed`: the lines were changed, and nobody compared them since. */
export const CODE_TODAY_WHYS = ['code_is_wrong', 'undecided', 'new_words', 'changed'] as const

/** What an answer has of one place; the server leaves out what is more. */
export const CODE_TODAY_LIMITS = { reasons: 10, textChars: 4_000, differences: 50, work: 20 } as const
const L = CODE_TODAY_LIMITS

export const CodeToday = z.strictObject({
  why: z.enum(CODE_TODAY_WHYS),
  /** What the code does: "more than 45 days late"; the new words of `new_words`. Null: nobody wrote it down, the reader may not open the code, or it is for a file (`forFile`). */
  does: z.string().max(L.textChars).nullable(),
  /** The words that are right, when the page still says what the code does. */
  right: z.string().max(L.textChars).nullable(),
  /** The numbers of the differences between documents and code (`DriftDifference.number`), and of the open point where it was decided. */
  differences: z.array(z.number().int().min(1)).max(L.differences),
  openPoint: z.number().int().min(1).nullable(),
  /** When it was decided, or when the lines were changed. */
  at: Timestamp.nullable(),
  /** The cards and bugs that will change the code and are not done. `isBug`: a bug; `BUG-3` can be a card too, in a project whose key is BUG. */
  work: z.array(z.strictObject({ key: z.string().max(40), title: z.string().max(4000), isBug: z.literal(true).optional() })).max(L.work),
})
export type CodeToday = z.infer<typeof CodeToday>
export const isSameWork = (a: CodeToday['work'][number], b: CodeToday['work'][number]): boolean => a.key === b.key && a.isBug === b.isBug

/** Whether the page says something else than the code does, or nobody can say that it does not. Not so of words that are what the code does and that a person called wrong. */
export const isOtherToday = (c: Pick<CodeToday, 'why' | 'right'>): boolean => !(c.why === 'code_is_wrong' && c.right !== null)

/** As a file says it that is given away: words that nobody accepted stay in the project. */
export const forFile = (c: CodeToday): CodeToday => (c.why === 'new_words' ? { ...c, does: null } : c)

/** A list as a sentence has it: "PA-1, PA-3 and BUG-1". */
const LIST = new Intl.ListFormat('en', { type: 'conjunction' })
const listed = (words: readonly string[]): string => LIST.format(words)

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Where it was found or decided: "difference 4", "differences 1 and 2, OP-13". */
const whereOf = (c: Pick<CodeToday, 'differences' | 'openPoint'>, t: Translate): string =>
  [...(c.differences.length === 0 ? [] : [t('specs.codeToday.differences', { count: c.differences.length, numbers: listed(c.differences.map(String)) })]), ...(c.openPoint === null ? [] : [openPointKey(c.openPoint)])].join(', ')

/** `day`: a moment as the file or the page writes it. */
export function codeTodayWords(c: CodeToday, t: Translate, day: (iso: string) => string): string {
  const other = c.does === null ? t('specs.codeToday.other') : t('specs.codeToday.does', { does: c.does })
  const work = c.work.length === 0 ? [] : [t('specs.codeToday.work', { keys: listed(c.work.map((w) => w.key)) })]
  switch (c.why) {
    case 'code_is_wrong':
      return [...(c.right === null ? [other, t('specs.codeToday.isWrong', { where: whereOf(c, t) })] : [t('specs.codeToday.saysWrong', { where: whereOf(c, t) }), t('specs.codeToday.right', { right: c.right })]), ...work].join(' ')
    case 'undecided':
      return [other, t('specs.codeToday.undecided', { where: whereOf(c, t) })].join(' ')
    case 'new_words':
      return c.does === null ? t('specs.codeToday.newWordsWait') : t('specs.codeToday.newWords', { words: c.does })
    case 'changed':
      return c.at === null ? t('specs.codeToday.changed') : t('specs.codeToday.changedOn', { day: day(c.at) })
  }
}
