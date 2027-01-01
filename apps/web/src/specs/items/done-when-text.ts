/**
 * The text that somebody types or pastes for a new item. A list under "Done when" is the lines of the item itself, not a piece of its text:
 * the agents that build and check it go through them one by one, and each has its tests and its tick.
 */
import { WorkItemDescription } from '@nexgile/platform-client'

const { acceptance: Acceptance } = WorkItemDescription.shape

/** "## Done when", "**Acceptance criteria:**" or the words alone in a line. */
const LABEL = /^(?:#{1,6} +)?(?:\*\*|__)?(?:done when|acceptance criteria|akzeptanzkriterien|abnahmekriterien|crit[eè]res d['’]acceptation) ?:?(?:\*\*|__)?:?$/i
const HEADING = /^#{1,6}\s/
const FENCE = /^\s*(?:```|~~~)/
const POINT = /^ ?(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(\S.*)$/
/** The second line of a point; a point below a point is none, because a line of an item has no parts. */
const MORE = /^\s{2,}(?!(?:[-*+]|\d{1,3}[.)])\s)(\S.*)$/

type Parts = Pick<WorkItemDescription, 'purpose' | 'acceptance'>

/** The points from `from` to the next heading, and where they end; null when anything else stands between them. */
function pointsFrom(lines: readonly string[], from: number): { points: string[]; end: number } | null {
  const points: string[] = []
  let at = from
  for (; at < lines.length && !HEADING.test(lines[at]!); at++) {
    const line = lines[at]!
    if (line.trim() === '') continue
    const point = POINT.exec(line)?.[1]
    const more = MORE.exec(line)?.[1]
    if (point !== undefined) points.push(point)
    else if (more !== undefined && points.length > 0) points[points.length - 1] += ` ${more}`
    else return null
  }
  const said = points.map((point) => point.replaceAll(/\s+/g, ' ').trim())
  return Acceptance.safeParse(said).success && said.length > 0 ? { points: said, end: at } : null
}

/** What the item is for, and its own lines. A section with anything beside a list stays in the text, word for word. */
export function withDoneWhen(text: string): Parts {
  const whole = text.trim()
  const lines = whole.split(/\r?\n/)
  let isCode = false
  for (const [at, line] of lines.entries()) {
    if (FENCE.test(line)) isCode = !isCode
    if (isCode || !LABEL.test(line.trim())) continue
    const found = pointsFrom(lines, at + 1)
    if (!found) break
    const around = [lines.slice(0, at), lines.slice(found.end)].map((part) => part.join('\n').trim()).filter((part) => part !== '')
    return { purpose: around.join('\n\n'), acceptance: found.points }
  }
  return { purpose: whole, acceptance: [] }
}
