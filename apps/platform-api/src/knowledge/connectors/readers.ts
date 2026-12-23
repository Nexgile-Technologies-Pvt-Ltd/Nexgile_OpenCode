/**
 * SRC-6.3 (#909): who may read an original at the source, as a connector finds it out (docs/adr/0026). The sync, the
 * daily reading and the check before an answer ask for it (../readers/reading.ts, ../readers/fresh.ts) and store it.
 *
 * - **What is not certain lets nobody in.** A kind of permission we do not know, a link that names no people and a group
 *   whose people we may not read add nobody. An original whose permissions cannot be told has a reason and no readers.
 * - **An original that is not in the answer was not read**: the source did not answer (`stopped` says how), and what is
 *   known of it stays as it is.
 * - A group is read once by one reader, and not at all when its people were read lately (`ReadersKnown`).
 */
import { ConnectorError } from './connector.ts'

export interface SourcePerson {
  kind: 'person'
  externalId: string
  /** By either of them people here are matched. Undefined: it was not asked for, because it is known; what is known stays. */
  address: string | null | undefined
  signIn: string | null | undefined
}
export interface SourceGroup {
  kind: 'group'
  externalId: string
  name: string | null
}
export type SourcePrincipal = SourcePerson | SourceGroup

/** Why nobody may read an original for now; the words are shown to who manages connections. */
export const CLOSED_REASONS = ['no_right', 'not_found', 'above_unknown', 'own_permissions'] as const
export type ClosedReason = (typeof CLOSED_REASONS)[number]

/** `layers`: a reader needs a place in each; one with nobody in it lets nobody in. */
export type FileReaders = { layers: ReadonlyArray<readonly SourcePrincipal[]> } | { reason: ClosedReason }

export interface GroupRead {
  name: string | null
  readAt: Date
  members: readonly SourcePrincipal[]
}

export interface ReadersAsked {
  externalId: string
  /** The original it is attached to: a file of a page has the readers of the page. */
  attachedTo: string | null
}

/** What was read lately and is not asked for again: of these ids, the groups with their people, and the people with their address. */
export interface ReadersKnown {
  groups(ids: readonly string[]): Promise<ReadonlySet<string>>
  people(ids: readonly string[]): Promise<ReadonlySet<string>>
}
const NONE: ReadonlySet<string> = new Set()
export const NOTHING_KNOWN: ReadersKnown = { groups: async () => NONE, people: async () => NONE }

export interface ReadersFound {
  files: ReadonlyMap<string, FileReaders>
  /** The groups of these files that were read, and those that are in them. */
  groups: ReadonlyMap<string, GroupRead>
  /** Why some originals are missing from `files`; null when none is. */
  stopped: ConnectorError | null
}

/** Originals asked about at the same time. */
const AT_ONCE = 8

/** One thing that several originals ask for: read once, and again only after it failed. */
export class Once<T> {
  private readonly asked = new Map<string, Promise<T>>()

  get(key: string, read: () => Promise<T>): Promise<T> {
    let found = this.asked.get(key)
    if (!found) {
      found = read()
      this.asked.set(key, found)
      found.catch(() => this.asked.delete(key))
    }
    return found
  }
}

/**
 * Asks about each original, some at a time. One that the source closes or has no more gets its reason; anything else that
 * goes wrong is about the source, so no further one is asked about.
 */
export async function readersOfEach(items: readonly ReadersAsked[], signal: AbortSignal, read: (item: ReadersAsked, groups: Map<string, GroupRead>) => Promise<FileReaders>): Promise<ReadersFound> {
  const files = new Map<string, FileReaders>()
  const groups = new Map<string, GroupRead>()
  let stopped: ConnectorError | null = null
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length && !stopped) {
        const item = items[next++]!
        // groups count once the whole of the original was read: one that stopped halfway leaves nothing behind
        const its = new Map<string, GroupRead>()
        try {
          signal.throwIfAborted()
          files.set(item.externalId, await read(item, its))
          for (const [id, group] of its) groups.set(id, group)
        } catch (err) {
          if (err instanceof ConnectorError && err.code === 'not_found') files.set(item.externalId, { reason: 'not_found' })
          else if (err instanceof ConnectorError && err.code === 'blocked') files.set(item.externalId, { reason: 'no_right' })
          else stopped ??= err instanceof ConnectorError ? err : new ConnectorError('unavailable')
        }
      }
    }),
  )
  return { files, groups, stopped }
}
