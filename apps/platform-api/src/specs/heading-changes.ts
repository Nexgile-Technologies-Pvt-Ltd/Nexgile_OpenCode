/**
 * What an agent offers to change at a heading (#2231). The text of a new page waits as suggestions, so of a section an agent can often quote
 * nothing but its heading, and "The opening hours are those on the door." would take the place of "Architecture". A sentence never does: it
 * stands below the heading. Another name still replaces one, except a heading that the documents of a spec begin with (`starterHeadings`, in every
 * language), by which people, links and other agents find the section.
 */
import type { CollabDocAdapter } from '@nexgile/spec-editor'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { starterHeadings } from '@nexgile/spec-model/starter-texts'

type Doc = ReturnType<CollabDocAdapter['read']>

const keyOf = (heading: string) => heading.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
const GIVEN: ReadonlySet<string> = new Set(SPEC_LANGUAGES.flatMap((language) => starterHeadings(language)).map(keyOf))

const ENDS_A_SENTENCE = /[.!?。！？][\p{Pf}\p{Pe}"']*$/u
const BEGINS_A_LINE = /^(?:\d{1,3}[.)]|[-*+|>])\s/

/** The change as it is made: below the heading when its text is no name for one. `heading`: the whole heading that the passage is, null for any other passage. */
export function belowHeading<C extends { change: string; text: string }>(change: C, heading: string | null): C {
  const text = change.text.trim()
  if (heading === null || change.change !== 'replace' || text === '' || /^#{1,6}\s/.test(text) || GIVEN.has(keyOf(text))) return change
  const isText = text.includes('\n') || BEGINS_A_LINE.test(text) || (ENDS_A_SENTENCE.test(text) && !ENDS_A_SENTENCE.test(heading.trim()))
  return isText || GIVEN.has(keyOf(heading)) ? { ...change, change: 'insert' } : change
}

/** The words of the heading that the passage is, all of it; null for a part of one, and for any other passage. */
export function headingOf(doc: Doc, { from, to }: { from: number; to: number }): string | null {
  const $from = doc.resolve(from)
  const { parent } = $from
  if (parent.type.name !== 'heading' || !$from.sameParent(doc.resolve(to))) return null
  const words = parent.textBetween(0, parent.content.size, '\n', '\n')
  return doc.textBetween(from, to, '\n', '\n').trim() === words.trim() ? words : null
}

/** Whether a text that is added at `to` would go on in the line of a heading, where only the rest of its name belongs (`: paid by card`). */
export const goesOnInHeading = (doc: Doc, to: number, text: string): boolean => doc.resolve(to).parent.type.name === 'heading' && !text.includes('\n') && !/^\s*[:,;(–—]/.test(text)
