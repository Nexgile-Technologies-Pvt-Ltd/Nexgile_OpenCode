/**
 * What goes along in a file and stands on none of its pages (#2215): whoever gets the file sees it with two clicks, and whoever sends it has most often not
 * thought of it. The readers have noticed all of it already. This says which of it counts, in a form that no language has written.
 */
import { isMessageType } from '@nexgile/file-readers/file-types'
import type { Holds } from '@nexgile/file-readers/notes'
import type { BesidePage, BesidePages } from '../../contracts/index.ts'
import type { Noticed } from './said.ts'

const OF_NOTES: Partial<Record<Noticed['code'], BesidePage>> = {
  open_changes: 'open_changes', comments: 'comments', hidden_sheets: 'hidden_sheets', hidden_cells: 'hidden_cells', hidden_slides: 'hidden_slides', hidden_text: 'hidden_text', unseen: 'hidden_text',
}
/** A name is enough to find it. Nobody reads a hundred of them. */
const MOST_NAMES = 10
const LONGEST_NAME = 100
/** Of an archive with a thousand files too. */
const MOST = 50

const nameIn = (code: Noticed['code'], place: string): string => (code === 'hidden_cells' ? (/^Sheet "([^]*)": (?:row|column)s? /.exec(place)?.[1] ?? place) : code === 'hidden_slides' ? place.replace(/^slide /, '') : place)
const short = (name: string): string => {
  const line = name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return line.length > LONGEST_NAME ? `${line.slice(0, LONGEST_NAME).toWellFormed()}…` : line
}

/**
 * `seenAnyway`: hidden sheets that hide nothing (`ReadPart.seenAnyway`). A page of the web and an email have no pages of which somebody has to open something: nearly each of them
 * has a line for the list of emails that nobody sees in the email itself.
 */
export function besideOf(type: string, noticed: readonly Noticed[], holds: Holds, seenAnyway: readonly string[] = []): BesidePages[] {
  if (type.startsWith('text/') || isMessageType(type)) return []
  const found = new Map<BesidePage, BesidePages>()
  const add = (what: BesidePage, count: number, names: readonly string[]): void => {
    const before = found.get(what)
    if (count > 0) found.set(what, { what, count: count + (before?.count ?? 0), names: [...(before?.names ?? []), ...names.map(short)].slice(0, MOST_NAMES) })
  }
  const anyway = new Set(seenAnyway)
  for (const { code, count, places } of noticed) {
    const what = OF_NOTES[code]
    if (what === 'hidden_sheets') add(what, count - anyway.size, places.filter((name) => !anyway.has(name)))
    else if (what) add(what, count, places.map((place) => nameIn(code, place)))
  }
  add('speaker_notes', holds.notes ?? 0, [])
  return [...found.values()]
}

/** Of an archive, and of an email or a PDF with files: what stands beside the pages of each of them, with its name. */
export const besideInside = (own: readonly BesidePages[], files: ReadonlyArray<{ name: string; beside: readonly BesidePages[] }>): BesidePages[] =>
  [...own, ...files.flatMap(({ name, beside }) => beside.map((one) => ({ ...one, inside: short(name) })))].slice(0, MOST)
