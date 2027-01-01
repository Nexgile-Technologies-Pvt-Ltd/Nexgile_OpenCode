/**
 * What a workspace keeps for the machine of one of its threads (MCH-2), in `projects/{slug}/threads/machines/{threadId}.json`: what it hands
 * on and the machine did not do yet, and which of the machine's happenings it has worked on. Written before anything is sent, so a stop of
 * either machine loses nothing and does nothing twice.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { getProjectThreadsPath } from '@nexgile/shared/threads'
import type { Note, NoteBody } from './protocol'

/** Of the machine's happenings, how many names are kept: many more than it can still tell again. */
const HAPPENINGS_KEPT = 300
/** More than this waits only when a machine cannot start for days. */
const NOTES_MAX = 500
/** One note, and all that go in one message: with what is around them, under what the line takes. */
export const NOTE_CHARS_MAX = 5 * 1024 * 1024

interface Kept { next: number; notes: Note[]; happened: string[]; /** The branch and the changes of the thread that are here (`work.ts`). */ files?: Record<string, string> }

export class NotesForMachine {
  private readonly dir: string
  private readonly file: string
  private kept: Kept

  constructor(workspaceRoot: string, slug: string, readonly threadId: string) {
    this.dir = join(getProjectThreadsPath(workspaceRoot, slug), 'machines')
    this.file = join(this.dir, `${threadId}.json`)
    this.kept = this.read()
  }

  private read(): Kept {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf-8')) as Partial<Kept>
      return { next: Number(raw.next) || 1, notes: Array.isArray(raw.notes) ? raw.notes : [], happened: Array.isArray(raw.happened) ? raw.happened : [], ...(raw.files ? { files: raw.files } : {}) }
    } catch {
      return { next: 1, notes: [], happened: [] }
    }
  }

  private write(): void {
    mkdirSync(this.dir, { recursive: true })
    atomicWriteFileSync(this.file, JSON.stringify(this.kept))
  }

  get waiting(): readonly Note[] {
    return this.kept.notes
  }

  add(body: NoteBody, now = Date.now()): Note {
    if (this.kept.notes.length >= NOTES_MAX) throw new Error('Too much waits for this thread. Wait until its machine runs.')
    const note = { n: this.kept.next, at: new Date(now).toISOString(), id: randomUUID(), ...body } as Note
    if (JSON.stringify(note).length > NOTE_CHARS_MAX) throw new Error('This is too large to be sent to a thread on a machine of its own. Send it in parts.')
    this.kept.next++
    this.kept.notes.push(note)
    this.write()
    return note
  }

  /** The oldest ones, as many as go in one message. */
  first(): Note[] {
    let chars = 0
    const { notes } = this.kept
    const end = notes.findIndex((note, index) => (chars += JSON.stringify(note).length) > NOTE_CHARS_MAX && index > 0)
    return end < 0 ? [...notes] : notes.slice(0, end)
  }

  /** The machine did all up to `n`. */
  done(n: number): boolean {
    const left = this.kept.notes.filter(note => note.n > n)
    if (left.length === this.kept.notes.length) return false
    this.kept.notes = left
    this.write()
    return true
  }

  /** A note that is not to be done any more. */
  drop(id: string): boolean {
    const left = this.kept.notes.filter(note => note.id !== id)
    if (left.length === this.kept.notes.length) return false
    this.kept.notes = left
    this.write()
    return true
  }

  /** A new machine has done nothing: its count starts where the notes are. */
  before(): number {
    return (this.kept.notes[0]?.n ?? this.kept.next) - 1
  }

  isNew(happening: string): boolean {
    return !this.kept.happened.includes(happening)
  }

  happened(happening: string): void {
    this.kept.happened = [...this.kept.happened, happening].slice(-HAPPENINGS_KEPT)
    this.write()
  }

  forget(): void {
    rmSync(this.file, { force: true })
    this.kept = { next: 1, notes: [], happened: [] }
  }

  /** The threads of a project that something is kept for. */
  static threadsOf(workspaceRoot: string, slug: string): string[] {
    const dir = join(getProjectThreadsPath(workspaceRoot, slug), 'machines')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter(name => name.endsWith('.json')).map(name => name.slice(0, -'.json'.length))
  }
}
