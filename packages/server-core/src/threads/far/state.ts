/**
 * What the machine of a thread keeps beside the engine's own records (MCH-2): which thread it is for, what it did of what the workspace
 * handed on, and what it has to tell once. Written before the step that it stands for counts, so a stop of the machine at any place loses
 * nothing and does nothing twice.
 */
import { mkdirSync, readFileSync } from 'fs'
import { dirname } from 'path'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import type { FileStamps } from './files'
import type { Happening, Heard, Note } from './protocol'

export interface GuestRecord {
  version: 1
  threadId: string
  workspaceId: string
  projectId: string
  slug: string
  workspaceRoot: string
  /** The settings of the workspace that are here (`KitHead.id`). */
  kit: string
  /** The folder of the data in the workspace. */
  homeFolder: string
  /** The number of the last note that is done. */
  done: number
  /** Those that are not done yet: the workspace may be gone when their turn comes. */
  notes: Note[]
  heard?: Heard
  /** Told until the workspace says yes. */
  happenings: Happening[]
  /** Reports and questions that were told already, by their time. */
  reportedAt?: string
  budgetAt?: string
  /** The entries of the project chat that came with the thread: they are not told. */
  entries: string[]
  /** Notes of the workstream's memory that were here before, or are told, by their id. */
  memory: string[]
  /** The last turn whose cost is told, by its time. */
  usageAt: number
  files: FileStamps
  /** Of each repository, by its folder: what was handed over last, and the commits that the workspace has. */
  work: Record<string, { state?: string; has: string[] }>
}

export class GuestState {
  private constructor(private readonly file: string, private record: GuestRecord) {}

  /** Undefined: no thread was brought here yet. */
  static read(file: string): GuestState | undefined {
    try {
      const record = JSON.parse(readFileSync(file, 'utf-8')) as GuestRecord
      return record.version === 1 && record.threadId ? new GuestState(file, record) : undefined
    } catch {
      return undefined
    }
  }

  static begin(file: string, record: GuestRecord): GuestState {
    const state = new GuestState(file, record)
    state.write()
    return state
  }

  get now(): Readonly<GuestRecord> {
    return this.record
  }

  change(patch: Partial<GuestRecord>): void {
    this.record = { ...this.record, ...patch }
    this.write()
  }

  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    atomicWriteFileSync(this.file, JSON.stringify(this.record))
  }
}
