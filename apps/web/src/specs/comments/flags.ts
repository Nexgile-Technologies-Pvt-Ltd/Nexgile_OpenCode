/**
 * SOU-2: a difference that an agent raised with the page it wrote, without React: whether the text says it in a row under its line or only on
 * the chip at its margin, the answers that a person takes with one press, and the words that ask somebody about it.
 */
import { commentMention, FLAG_LIMITS, type FindingKind, type ThreadFlag, type SpecCommentThread } from '@nexgile/platform-client'
import { isOpenFinding, type Finding } from './kinds'
import { plainSnippet } from './read-markdown'
import { choicesOf, type WalkChoice } from './walk/model'

export type Flagged = Finding & { flag: ThreadFlag }

/** An open one. Whoever may not open its other place gets it without `flag`: for them it is a comment with a kind. */
export const isFlagged = (thread: SpecCommentThread): thread is Flagged => isOpenFinding(thread) && thread.flag !== undefined

/** With more of them the text keeps only their chips at the margin, one for each kind of a line, until the person opens them all. */
export const FLAG_ROWS_MOST = 8

export const countFlags = (threads: readonly SpecCommentThread[]): number => threads.filter(isFlagged).length

/** Whether each flag of the text stands in a row of its own. */
export const hasRows = (flags: number, isUnfolded: boolean): boolean => flags <= FLAG_ROWS_MOST || isUnfolded

/** The answers of a flag as the walk shows them; none where the agent gave none. */
export function answersOf(finding: Flagged): readonly WalkChoice[] {
  const { question } = finding.flag
  if (!question) return []
  const { madeAt, text, answers, recommended } = question
  return choicesOf(finding, { madeAt, question: text, why: '', recommended, anchor: finding.anchor, answers: answers.map((answer) => ({ ...answer, settles: [] })) })
}

/** DPH-5: something that nobody says, with answers to choose from: it stands as a question under its line, and one press answers it. */
export const isOpenQuestion = (finding: Flagged): boolean => finding.kind === 'missing' && (finding.flag.question?.answers.length ?? 0) > 0

/** Whether the person who might know was asked already, in a comment under the question. */
export const wasAsked = (finding: Flagged, userId: string): boolean => finding.comments.slice(1).some((one) => one.deletedAt === null && one.mentions.includes(userId))

/** What the other place says. A review says it in the comment itself, whose words stand here as plain text. */
export const saysOf = (finding: Flagged): string => finding.flag.says || plainSnippet(finding.comments[0]?.body ?? '', FLAG_LIMITS.saysChars)

const folded = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether the same difference is about the same words in each of the other places: only then it is surely decided the same way there. */
export const isSameWords = ({ anchor, flag }: Flagged): boolean => anchor.type === 'range' && flag.alsoOn.every((one) => folded(one.quote) === folded(anchor.quote.exact.slice(0, FLAG_LIMITS.alsoQuoteChars)))

/** The first comment of a flag that came with its page is the question itself; under a review's own words it has to be asked. */
export const isAskedAbove = (finding: Flagged): boolean => finding.comments[0]?.body.trim() === finding.flag.question?.text

/** What has to be decided; a flag without answers asks it in its first comment. */
export const questionOf = (finding: Flagged): string => finding.flag.question?.text ?? finding.comments[0]?.body ?? ''

/** The answer that leaves the text as it is, which "Both are right, because …" takes; -1 without one. */
export const keepsAt = (finding: Flagged): number => answersOf(finding).findIndex((one) => one.change === null)

/** Of two sides that differ both can be right; where something is missing or unclear the text can be right as it is. */
export const bothWords = (kind: FindingKind): string => (kind === 'missing' || kind === 'unclear' ? 'specs.comments.flags.stays' : 'specs.comments.flags.both')

/** What a person is asked: the question, the answers there are, and what the asker adds. */
export const askWords = (finding: Flagged, person: { userId: string; name: string }, note: string): string =>
  [`${commentMention(person.userId, person.name)} ${questionOf(finding)}`.trim(), answersOf(finding).map((one) => `- ${one.title}`).join('\n'), note.trim()].filter(Boolean).join('\n\n')
