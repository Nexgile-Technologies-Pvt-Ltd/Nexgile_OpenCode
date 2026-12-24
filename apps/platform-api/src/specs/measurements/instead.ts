/**
 * IMP-8: a target with new values takes the place of the one that a document has already from the same measurement: its
 * criterion keeps its number and its note, and says the new values. Pure: the Markdown of one document.
 */
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { formatQualityNote, readQualityNote } from '@nexgile/spec-model/quality-note'
import { requirementTextOf } from '@nexgile/spec-model/shared-requirements'
import { sameAnchorWords } from '@nexgile/spec-model/source-anchors'

/** A criterion that rests on a measurement: its ID, and its words as its source remembers them. */
export interface TargetPlace {
  anchor: string
  text: string
}

export interface TargetWords {
  text: string
  name: string
  measuredBy: string | null
}

const criterionOf = (markdown: string, { anchor, text }: TargetPlace) => {
  const found = parseRequirementsMd(markdown).requirements.flatMap((r) => r.criteria.flatMap((c) => (c.id === anchor ? [{ requirementId: r.id, text: c.text }] : [])))
  // an ID that is there twice does not say which
  return found.length === 1 && sameAnchorWords(found[0]!.text, text) ? found[0]! : null
}
/** What the document says at the place now; null when the place is gone, or has other words. */
export const targetAt = (markdown: string, place: TargetPlace): string | null => criterionOf(markdown, place)?.text ?? null

const ITEM = /^(\s*(?:[-*+]|\d+[.)])\s+)/

/**
 * The text of each requirement with its targets written again: the words of the criterion, and its note when it says now
 * what will measure it. A place that is not in the document is in none of them.
 */
export function targetsAgain(markdown: string, wanted: ReadonlyArray<{ place: TargetPlace; words: TargetWords }>, language: SpecLanguage): Map<string, string> {
  const out = new Map<string, string>()
  for (const { place, words } of wanted) {
    const at = criterionOf(markdown, place)
    const requirement = at && (out.get(at.requirementId) ?? requirementTextOf(markdown, at.requirementId)?.markdown)
    if (!at || !requirement) continue
    const lines = requirement.split('\n')
    const from = parseRequirementsMd(requirement).requirements[0]?.criteria.find((c) => c.id === place.anchor)?.line
    const marker = from === undefined ? null : ITEM.exec(lines[from]!)
    if (from === undefined || !marker) continue
    let to = from + 1
    while (to < lines.length && lines[to]!.trim() !== '' && !ITEM.test(lines[to]!) && !readQualityNote(lines[to]!)) to++
    let note = to
    while (note < lines.length && lines[note]!.trim() === '') note++
    if (words.measuredBy && note < lines.length && readQualityNote(lines[note]!)) lines[note] = `${/^\s*(?:[-*+]\s+)?/.exec(lines[note]!)![0]}${formatQualityNote({ name: words.name, measuredBy: words.measuredBy }, language)}`
    lines.splice(from, to - from, `${marker[1]}${words.text}`)
    out.set(at.requirementId, lines.join('\n'))
  }
  return out
}
