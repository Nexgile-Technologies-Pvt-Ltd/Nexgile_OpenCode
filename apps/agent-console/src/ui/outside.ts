/** Texts that come from outside, such as from a server or a database: how a page writes them, so that nothing in them can hide. */

import { written } from '@nexgile/agent-spec/signs'
import { HELD, inItsPlace } from '@nexgile/ui/from-right'

/** A part of a sentence that is held in its place. Who writes the two signs around a name that needs none of them reads them on the page, like every other sign. */
function held(part: string): string {
  if (!part.startsWith('\u2068')) return `${written(part[0]!)}${held(part.slice(1))}`
  const name = part.slice(1, -1)
  return inItsPlace(name) === name ? written(part) : inItsPlace(written(name))
}

/**
 * Signs that change the direction, have no width, or are a second alphabet that nobody sees, are written out: `[U+202E]`. A name in Arabic or Hebrew
 * stays where it stands in the sentence. For the eyes only: what goes to the Runtime, into a field or into a file is the text itself.
 */
export const visible = (text: string): string =>
  HELD.test(text) ? text.split(HELD).map((part, at) => (at % 2 === 1 ? held(part) : written(part))).join('') : inItsPlace(written(text))

/** `finance-lead`, or the address of a person. */
export const ownerName = (owner: string): string => owner.replace(/^person:/, '')
