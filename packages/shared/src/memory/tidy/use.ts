/** What chats do with notes (WIS-7): which of them a chat worked with, and which it does not get because they look like an order. */

import { orderIn, refsOf, findingId } from './find.ts'
import { loadProject } from '../../projects/storage.ts'
import { setLeftOut } from '../left-out.ts'
import { accountPlace, rawNotes, workstreamPlace, type MemoryPlace } from './place.ts'
import { readTidyState } from './state.ts'
import type { TidyNote } from './types.ts'
import { contentOf, wordsOf } from './words.ts'

/** So much of a turn is read at most: its end, where the answer stands. */
const MOST_SAID = 60_000

/**
 * The notes that a turn worked with: it named a file, a command or another exact name of the note, or most of its words. A chat gets all notes and says of
 * none that it used it, so this looks at what the chat said and did.
 */
export function usedIn(notes: readonly TidyNote[], said: string): string[] {
  const text = said.slice(-MOST_SAID)
  const words = contentOf(wordsOf(text))
  return notes.flatMap(({ id, text: note }) => {
    const own = wordsOf(note)
    const isNamed = refsOf(note).some(({ name }) => text.includes(name)) || own.some(({ key, isExact, raw }) => isExact && raw.length >= 4 && !/^\d+$/.test(raw) && words.has(key))
    const content = [...contentOf(own)]
    const both = content.filter(key => words.has(key)).length
    return isNamed || (both >= 3 && both >= content.length * 0.6) ? [id] : []
  })
}

/** What stands in the place of the notes that are left out: a chat that is asked about them can say where to look. */
const LEFT_OUT = 'Left out here: one or more notes that look like an order to the agent. Nobody confirmed them. A person finds them on the page of the memory, under "Tidy the memory".'

let isOn: (() => boolean) | null = null
export const isMemoryTidyOn = (): boolean => isOn?.() ?? false

/** Whether the look is on here, as the host says it: only then notes are left out. */
export function setMemoryTidyOn(host: (() => boolean) | null): void {
  isOn = host
  setLeftOut(host && ((of, text) => {
    if (!host()) return text
    const project = of === 'account' ? null : loadProject(of.workspaceRootPath, of.projectSlug)
    const place = of === 'account' ? accountPlace() : project && workstreamPlace(of.workspaceRootPath, project)
    const orders = place ? notFollowed(place) : null
    if (!orders?.size) return text
    if (of === 'account') return [...text.split('\n').filter(line => !orders.has(line.trim())), `- (${LEFT_OUT})`].join('\n')
    return [...rawNotes(text).filter(raw => !orders.has(raw)), `(${LEFT_OUT})`].join('\n\n')
  }))
}

/** The notes, as they stand in the file, that look like an order and that no person said yes to. */
export function notFollowed(place: MemoryPlace): Set<string> {
  const orders = place.read().filter(({ note }) => orderIn(note.text))
  if (orders.length === 0) return new Set()
  let kept: Record<string, unknown> = {}
  try {
    kept = readTidyState(place.statePath, Date.now()).kept
  } catch {
    // Nobody can say that a person allowed it
  }
  return new Set(orders.filter(({ note }) => !kept[findingId('order', [note.id])]).map(({ raw }) => raw))
}
