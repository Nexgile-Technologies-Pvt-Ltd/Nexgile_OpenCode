/** KNW-4: the text of a meeting as it is read, piece by piece: the blocks of a transcript with their time, the sections of typed notes. */
import type { OrgTx } from '@nexgile/db'
import { saidIn, type Said } from '@nexgile/file-readers/transcript-text'
import { withoutKnowledgeImageLine } from '@nexgile/platform-client/schemas/knowledge-text'
import type { MeetingPassage } from '@nexgile/spec-model/meeting-points'
import { knowledgeFileSections } from '../../knowledge/text.ts'

/** The seconds from the beginning at which a passage of a transcript begins; null for a text without times. */
export const secondOf = (passage: MeetingPassage | undefined): number | null => {
  const heading = passage?.headingPath.at(-1)
  return heading === undefined ? null : (saidIn(heading, null, '')?.second ?? null)
}

export async function meetingPassages(tx: OrgTx, fileId: string): Promise<{ version: number; passages: MeetingPassage[] } | null> {
  const text = await knowledgeFileSections(tx, fileId)
  // of the picture of a whiteboard: what somebody wrote about it, and the words that were read on it
  return text && { version: text.version, passages: text.sections.map((s, i) => (i === 0 ? { ...s, text: withoutKnowledgeImageLine(s.text) } : s)).filter((s) => s.text.trim() !== '') }
}

/** Who said the words, and when, as the text names it now; null for a text without times. */
export function saidNow(passages: readonly MeetingPassage[], point: { heading: string | null; quote: string }): Said | null {
  if (point.heading === null) return null
  const at = secondOf({ headingPath: [point.heading], headings: [], text: '' })
  const found = passages.findIndex((p) => p.headingPath.at(-1) === point.heading)
  return saidAt(passages, found === -1 ? passages.findIndex((p) => at !== null && secondOf(p) === at) : found, point.quote)
}

/** Who says `quote` in the passage at this place, and when; null for a text without times, and for a place that is not there. */
export function saidAt(passages: readonly MeetingPassage[], at: number, quote: string): Said | null {
  const heading = passages[at]?.headingPath.at(-1)
  if (heading === undefined) return null
  const second = secondOf(passages[at])
  // a long block is several passages with one heading
  const next = passages.slice(at + 1).map(secondOf).find((s) => s !== null && second !== null && s > second)
  return saidIn(heading, passages[at]!.text, quote, next ?? undefined)
}
