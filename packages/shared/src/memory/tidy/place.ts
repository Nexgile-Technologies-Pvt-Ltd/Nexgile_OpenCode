/** The two memories that can be tidied (WIS-7): the notes of a workstream (MEMORY.md) and those about the person or the team (the account memory). */

import { join } from 'path'
import { CONFIG_DIR } from '../../config/paths.ts'
import { loadPreferences, savePreferences } from '../../config/preferences.ts'
import { projectMemoryNoteText } from '../../projects/memory-note.ts'
import { getProjectMemoryPath, getProjectPath } from '../../projects/storage.ts'
import type { LoadedProject } from '../../projects/types.ts'
import { getProjectThreadsPath } from '../../threads/storage.ts'
import { entryId, listGlobalMemoryEntries, parseProjectMemory, readFileOrEmpty, splitSections, userEditHeading, writeMemoryFile } from '../store.ts'
import type { TidyNote } from './types.ts'

export const TIDY_FILE = 'memory-tidy.json'

/** A note as it stands in the file, and its place among the others. */
export interface Piece { raw: string; at: number }

export interface MemoryPlace {
  key: string
  /** Whose windows hear of a change. */
  workspaceId?: string
  statePath: string
  /** The folder that the links of an index start from. */
  beside: string
  /** The folder of the workstream; absent: there is nothing to look into. */
  folder?: string
  read(): (Piece & { note: TidyNote })[]
  /** A text of a person as it will stand in the file. */
  written(text: string, now: number, before: readonly Piece[]): string
  /** Takes the first note of each text out and puts these in, in one write. A note that is not there any more is passed over. */
  change(out: readonly Piece[], put: readonly Piece[]): void
}

/** Two notes with the same words have the same id: the second one gets another. */
function told<T extends { note: TidyNote }>(list: T[]): T[] {
  const seen = new Map<string, number>()
  return list.map((one) => {
    const count = (seen.get(one.note.id) ?? 0) + 1
    seen.set(one.note.id, count)
    return count === 1 ? one : { ...one, note: { ...one.note, id: `${one.note.id}#${count}` } }
  })
}

/** The list without these, and with those at their places. */
function swapped(list: readonly string[], out: readonly Piece[], put: readonly Piece[]): string[] {
  const left = [...list]
  for (const { raw } of [...out].sort((a, b) => b.at - a.at)) {
    const index = left.lastIndexOf(raw)
    if (index >= 0) left.splice(index, 1)
  }
  for (const { raw, at } of [...put].sort((a, b) => a.at - b.at)) {
    // Text above the first heading stays above it, else it would belong to the note before
    const first = raw.startsWith('## ') && left[0] !== undefined && !left[0].startsWith('## ') && !left[0].startsWith('- ') ? 1 : 0
    left.splice(Math.min(Math.max(at, first), left.length), 0, raw)
  }
  return left
}

/** The notes of MEMORY.md as they stand there. Only the empty lines around them go: a line "##  " is a note without its spaces no more. */
export const rawNotes = (content: string): string[] => splitSections(content).map(({ raw }) => raw.replace(/^(?:[^\S\n]*\n)+|(?:\n[^\S\n]*)+$/g, ''))

export function workstreamPlace(workspaceRootPath: string, project: LoadedProject): MemoryPlace {
  const { slug, id, workingDirectory } = project.config
  const path = getProjectMemoryPath(workspaceRootPath, slug)
  const sections = () => rawNotes(readFileOrEmpty(path))
  return {
    key: id,
    statePath: join(getProjectThreadsPath(workspaceRootPath, slug), TIDY_FILE),
    beside: getProjectPath(workspaceRootPath, slug),
    ...(workingDirectory && workingDirectory !== 'none' ? { folder: workingDirectory } : {}),
    read: () => {
      const raws = sections()
      return told(parseProjectMemory(readFileOrEmpty(path)).map((entry, at) => ({
        raw: raws[at]!,
        at,
        note: {
          id: entry.id,
          text: entry.content || entry.title,
          ...(entry.writtenBy === 'unknown' && entry.title && entry.content ? { title: entry.title } : {}),
          ...(entry.createdAt ? { writtenAt: entry.createdAt } : {}),
          ...(entry.writtenBy === 'user' ? { writer: 'user' } : entry.source ? { writer: entry.source } : {}),
        },
      })))
    },
    written: (text, now, before) => {
      const type = parseProjectMemory(before.at(-1)?.raw ?? '')[0]?.type
      return `## ${userEditHeading(new Date(now), type && type !== 'note' && type !== 'profile' && type !== 'preference' ? type : undefined)}\n\n${projectMemoryNoteText(text)}`.trim()
    },
    change: (out, put) => writeMemoryFile(path, swapped(sections(), out, put).join('\n\n')),
  }
}

export function accountPlace(): MemoryPlace {
  const lines = () => (loadPreferences().notes ?? '').split('\n').map(line => line.trim()).filter(Boolean)
  return {
    key: 'account',
    statePath: join(CONFIG_DIR, TIDY_FILE),
    beside: CONFIG_DIR,
    read: () => {
      const entries = new Map(listGlobalMemoryEntries().map(entry => [entry.id, entry]))
      return told(lines().flatMap((raw, at) => {
        const entry = entries.get(entryId('note', raw))
        // The time of the settings says nothing about one line of them
        return entry ? [{ raw, at, note: { id: entry.id, text: entry.content } }] : []
      }))
    },
    written: text => `- ${text.trim().replace(/\s*\n\s*/g, ' ')}`,
    change: (out, put) => {
      const prefs = loadPreferences()
      const notes = swapped(lines(), out, put).join('\n')
      if (notes) prefs.notes = notes
      else delete prefs.notes
      savePreferences(prefs)
    },
  }
}
