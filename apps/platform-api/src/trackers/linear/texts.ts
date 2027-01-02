/**
 * The texts of Linear: Markdown on both sides. Linear keeps a text in a form of its own and writes it as Markdown again, so one of ours
 * comes back with other signs for the same: a list with stars, one empty line between two parts, no spaces at the end of a line.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { issueTextHere, issueTextThere, outsideCode } from '../issue-texts.ts'

export const textThere = issueTextThere

/** What a text of ours can read like after it was there. */
export function thereAndBack(markdown: string): string[] {
  const back = issueTextHere(issueTextThere(markdown), TRACKER_LIMITS.bodyChars)
  const kept = outsideCode(back, (words) => words.replace(/^([^\S\n\r\u2028\u2029]*)[-+] (?=\S)/gm, '$1* ').replace(/(?<![ \t])[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n')).trim()
  return [...new Set([back, kept])]
}
