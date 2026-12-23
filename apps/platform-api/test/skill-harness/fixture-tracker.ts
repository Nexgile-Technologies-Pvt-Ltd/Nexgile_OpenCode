/**
 * JSY-1.2 (#1088): a Jira project copied into a fixture project: `jira/<key>.json`, one ticket a line. The nightly suite
 * reads it under Node, so nothing of the server is imported here; copied-tickets.ts answers about it.
 */
import type { TrackerCategory, TrackerFieldRef } from '@nexgile/platform-client'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FoundStatus, FoundType } from '../../src/trackers/mapping.ts'

/** A ticket of a fixture's Jira project. `type` and `status` are ids of the lists beside it. */
export interface FixtureTicket {
  id: number
  key: string
  title: string
  type: string
  status: string
  resolution: string | null
  /** The key of the epic or the ticket it is in. */
  parent: string | null
  labels: string[]
  components: string[]
  /** The day of its last change. */
  changed: string
  text: string
  /** The copied own fields, by their id. */
  fields?: Record<string, string | number>
  leftOut?: 'secret' | 'personal_data'
  /** JSY-3: its comments, the oldest first. */
  comments?: FixtureComment[]
  files?: FixtureFile[]
}

export interface FixtureComment {
  id: number
  by: string
  at: string
  text: string
  /** An app wrote it. */
  app?: boolean
  /** Only a group sees it in Jira. */
  limited?: boolean
}

/** A file attached to a ticket. `text`: what Knowledge makes of it. */
export interface FixtureFile {
  id: number
  name: string
  type: string
  size: number
  by: string
  at: string
  text: string
}

export interface FixtureTracker {
  id: string
  key: string
  name: string
  /** Where its tickets are opened. */
  address: string
  readAt: string
  types: FoundType[]
  statuses: Array<FoundStatus & { category: TrackerCategory }>
  fields: TrackerFieldRef[]
  tickets: FixtureTicket[]
}

/** The Jira project of `dir` (one file), or null; every ticket has a type, a status and a parent that are there. */
export function copiedProjectOf(folder: string, dir: string): Omit<FixtureTracker, 'id'> | null {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []
  if (files.length === 0) return null
  if (files.length > 1) throw new Error(`${folder}/jira: one Jira project a fixture`)
  const tracker = JSON.parse(readFileSync(join(dir, files[0]!), 'utf8')) as Omit<FixtureTracker, 'id'>
  if (files[0] !== `${tracker.key}.json`) throw new Error(`${folder}/jira/${files[0]}: is named after its key`)
  const keys = new Set(tracker.tickets.map((t) => t.key))
  if (keys.size !== tracker.tickets.length) throw new Error(`${folder}/jira/${files[0]}: a key is there twice`)
  for (const t of tracker.tickets) {
    const ok = tracker.types.some((x) => x.id === t.type) && tracker.statuses.some((x) => x.id === t.status) && (t.parent === null || keys.has(t.parent)) && Object.keys(t.fields ?? {}).every((id) => tracker.fields.some((f) => f.id === id))
    if (!ok) throw new Error(`${folder}/jira/${files[0]}: ${t.key} names a type, status, parent or field that is not there`)
  }
  return tracker
}
