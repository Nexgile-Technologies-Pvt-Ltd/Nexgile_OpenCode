/**
 * GitLab's quick actions: orders in a text. GitLab does what a line of a comment or of a description says that begins with `/merge`, `/approve` or
 * `/close`, with the rights of the token that wrote it (https://docs.gitlab.com/user/project/quick_actions/). So a text is no harmless thing there:
 * nothing that an agent wrote, or that stands in the code it read, may merge or approve.
 *
 * A description that GitLab keeps as it is when the merge request is made, because there is nothing to merge yet, does the same when it is written
 * again: with the lines of a stack, or with what a check found.
 *
 * Pure: platform-api, the cloud runner and the rules of an agent's tools use it.
 */

/** Stands behind the slash, so that the line reads the same and is no order. */
const NO_WIDTH = '\u200b'

/** White space that stays on its line. */
const SPACE = String.raw`[^\S\r\n\u2028\u2029]*`
const ORDER = new RegExp(String.raw`^(${SPACE}\/)(?=[a-z])`, 'gim')

/** The orders that a team's template may give: they describe the request. None that merges, approves or closes it. */
const HARMLESS = /^\s*\/(?:labels?|relabel|assign|reassign|assign_reviewer|reviewer|request_review|milestone|draft|due|estimate|weight|epic|iteration|cc)\b/i
export const isHarmlessAction = (line: string): boolean => HARMLESS.test(line)

/** Code is what GitLab leaves alone when it looks for orders. A longer fence ends for it at the first line with three backticks; one that never ends is none. */
function outsideCode(text: string, change: (part: string) => string): string {
  if (!text.includes('/')) return text
  const lines = text.split('\n')
  const ends: number[] = []
  for (let i = lines.length - 1, end = -1; i >= 0; i--) {
    ends[i] = end
    if (/^```\s*$/.test(lines[i]!)) end = i
  }
  const out: string[] = []
  let words: string[] = []
  const written = (): void => {
    if (words.length > 0) out.push(change(words.join('\n')))
    words = []
  }
  for (let i = 0; i < lines.length; i++) {
    const end = lines[i]!.startsWith('```') ? ends[i]! : -1
    if (end < 0) words.push(lines[i]!)
    else {
      written()
      out.push(lines.slice(i, end + 1).join('\n'))
      i = end
    }
  }
  written()
  return out.join('\n')
}

/** The text without any order, for what we or an agent wrote ourselves. */
export const withoutQuickActions = (text: string): string => outsideCode(text, (part) => part.replace(ORDER, `$1${NO_WIDTH}`))

/** The text with no order but those of `isHarmlessAction`, for a description that a team's template may have made. */
export const withoutDecidingActions = (text: string): string =>
  outsideCode(text, (part) => part.split('\n').map((line) => (isHarmlessAction(line) ? line : line.replace(ORDER, `$1${NO_WIDTH}`))).join('\n'))

/** Whether words that go to GitLab, as a command line or JSON writes them, hold an order that merges or approves. */
const said = (order: string): RegExp => new RegExp(String.raw`(?:^|["'=]|\\n)${SPACE}\/${order}(?![\w/-])`, 'im')
const MERGES = said('merge')
const APPROVES = said(String.raw`(?:approve|submit_review[\t ]+approve)`)
export const ordersMerge = (words: string): boolean => MERGES.test(words)
export const ordersApproval = (words: string): boolean => APPROVES.test(words)
