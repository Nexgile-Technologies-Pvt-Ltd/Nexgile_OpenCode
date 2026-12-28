/**
 * What people write to each other on the pictures of a package (FLW-8, docs/agents/notes.md): which notes are there, what a change does to them,
 * and whom they name. The kind of file is in `../schema/notes.ts`. Nothing of it is in a release (`withoutNotes`).
 */
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { NoteSchema, type PackageNote } from '../schema/notes.ts'
import { isNotePath } from '../schema/package.ts'
import { readPart } from '../schema/problems.ts'

/** The notes that can be read, by the day on which they were written, and those of one day by their ids. One with a mistake is not among them: the check of the files names it. */
export function notesIn(files: PackageFiles): PackageNote[] {
  const notes = [...files.keys()].filter(isNotePath).flatMap((path) => {
    const note = readPart(NoteSchema, lookAt(files, path)?.value)
    return note.ok ? [note.value] : []
  })
  return notes.sort((a, b) => (a.on === b.on ? (a.id < b.id ? -1 : 1) : a.on < b.on ? -1 : 1))
}

/** `[Olivia Owner](user:…)` after an "@": the person whom a text names. */
const MENTION = /@\[((?:[^\]\\]|\\.){1,400})\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi
/** The ids of the people whom a text names, each once. */
export const namedIn = (text: string): string[] => [...new Set([...text.matchAll(MENTION)].map(([, , id]) => id!.toLowerCase()))]

export interface NoteText {
  note: string
  text: string
  by: string
}
export interface NoteChanges {
  written: PackageNote[]
  /** An answer, and the note that it stands at. */
  answered: Array<{ note: PackageNote; answers: number }>
  closed: PackageNote[]
  opened: PackageNote[]
  /** Another text, colour or place, or an answer that is another one or gone. */
  changed: PackageNote[]
  deleted: PackageNote[]
}

const textsOf = (note: PackageNote): NoteText[] => [note, ...(note.answers ?? [])].map(({ text, by }) => ({ note: note.id, text, by }))
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What was done with the notes from one version to another. A note can be answered and closed at once. */
export function changesOfNotes(before: PackageFiles, after: PackageFiles): NoteChanges {
  const [was, is] = [new Map(notesIn(before).map((note) => [note.id, note])), new Map(notesIn(after).map((note) => [note.id, note]))]
  const changes: NoteChanges = { written: [], answered: [], closed: [], opened: [], changed: [], deleted: [...was.values()].filter(({ id }) => !is.has(id) && !after.has(`notes/${id}.yaml`)) }
  for (const note of is.values()) {
    const old = was.get(note.id)
    if (!old) {
      changes.written.push(note)
      continue
    }
    const [had, has] = [old.answers ?? [], note.answers ?? []]
    const more = has.length - had.length
    if (more > 0) changes.answered.push({ note, answers: more })
    if (note.closed && !old.closed) changes.closed.push(note)
    if (!note.closed && old.closed) changes.opened.push(note)
    if (note.text !== old.text || (note.colour ?? 'yellow') !== (old.colour ?? 'yellow') || !isSame(note.at, old.at) || more < 0 || !isSame(has.slice(0, had.length), had)) changes.changed.push(note)
  }
  return changes
}

export interface NoteLine {
  what: 'written' | 'answered' | 'closed' | 'opened' | 'changed' | 'deleted'
  id: string
  workflow: string
  step: string | null
  /** Who did it. Null: the note does not say it, but the version does. */
  by: string | null
  text: string
}
/** The same as short lines for a page: `most` of them, with the first characters of each text. */
export function noteLines(before: PackageFiles, after: PackageFiles, { most, chars }: { most: number; chars: number }): { total: number; changes: NoteLine[] } {
  const { written, answered, closed, opened, changed, deleted } = changesOfNotes(before, after)
  const line = (what: NoteLine['what'], { id, at, text }: PackageNote, by: string | null, said = text): NoteLine =>
    ({ what, id, workflow: at.workflow, step: 'step' in at ? at.step : null, by, text: [...said].slice(0, chars).join('') })
  const all = [
    ...written.map((note) => line('written', note, note.by)),
    ...answered.map(({ note }) => line('answered', note, note.answers!.at(-1)!.by, note.answers!.at(-1)!.text)),
    ...closed.map((note) => line('closed', note, note.closed!.by)),
    ...opened.map((note) => line('opened', note, null)),
    ...changed.map((note) => line('changed', note, null)),
    ...deleted.map((note) => line('deleted', note, null)),
  ]
  return { total: all.length, changes: all.slice(0, most) }
}

export interface NewlyNamed extends NoteText {
  /** The people whom the note did not name before. */
  people: string[]
  /** The text itself is new: a note or an answer that was not there. It says by whom it is, and only a file that somebody took in can say another person. */
  isNew: boolean
}
/** The texts of notes and answers that name somebody whom the note did not name before. */
export function newlyNamed(before: PackageFiles, after: PackageFiles): NewlyNamed[] {
  const was = new Map(notesIn(before).map((note) => [note.id, textsOf(note)]))
  return notesIn(after).flatMap((note) => {
    const old = was.get(note.id) ?? []
    const known = new Set(old.flatMap(({ text }) => namedIn(text)))
    return textsOf(note).flatMap((one, index) => {
      const people = namedIn(one.text).filter((id) => !known.has(id))
      for (const id of people) known.add(id)
      return people.length > 0 ? [{ ...one, people, isNew: index >= old.length }] : []
    })
  })
}
