/**
 * SRC-6.3 (#909): who may read an original at the source, as a connector finds it out (docs/adr/0026). The sync, the
 * daily reading and the check before an answer of each product ask for it and store it.
 *
 * - **What each kind of permission does here** is one table (SRC-7, reader-rules.ts), and a connector says of each permission
 *   only which kind it is (`letIn`).
 * - **What is not certain lets nobody in.** A kind of permission we do not know closes the original (`UnknownKind`); a link
 *   that names no people and a group whose people we may not read add nobody. An original whose permissions cannot be told
 *   has a reason and no readers.
 * - **An original that is not in the answer was not read**: the source did not answer (`stopped` says how), and what is
 *   known of it stays as it is.
 * - A group is read once by one reader, and not at all when its people were read lately (`ReadersKnown`). The groups in it are
 *   read as deep as the rule goes; how deep they are, whether they form a ring and how many people they have together is
 *   worked out where they are stored, because one that is known is not in the answer.
 */
import { ConnectorError } from './connector.ts'
import { GROUP_LEVELS_MAX, READER_RULES, type ReaderRuleId } from './reader-rules.ts'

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
/** Whoever sees the place the original is copied to. */
export interface SourceEveryone {
  kind: 'everyone'
  externalId: 'everyone'
}
export type SourcePrincipal = SourcePerson | SourceGroup | SourceEveryone

export const EVERYONE: SourceEveryone = { kind: 'everyone', externalId: 'everyone' }
/** The members of the company at the source: a group that the source has no id for. */
export const COMPANY: SourceGroup = { kind: 'group', externalId: 'company', name: null }
/** The same where a source names the company, because it knows several: by its domain, or its id there. */
export const companyNamed = (name: string): SourceGroup => ({ kind: 'group', externalId: `${COMPANY.externalId}:${name}`, name })
export const isCompany = (externalId: string): boolean => externalId === COMPANY.externalId || externalId.startsWith(`${COMPANY.externalId}:`)

/** Why nobody may read an original for now; the words are shown to who manages connections. */
export const CLOSED_REASONS = [
  'no_right', 'not_found', 'above_unknown', 'own_permissions',
  // SRC-7: the first three close the original whoever else may read it; with the others there is nobody who could
  'unknown_kind', 'group_too_large', 'group_levels', 'only_anyone_link', 'groups_unread', 'company_unread', 'nobody_named',
] as const
export type ClosedReason = (typeof CLOSED_REASONS)[number]

/** `layers`: a reader needs a place in each; one with nobody in it lets nobody in. `anyoneLink`: a link that anybody may use leads to it. */
export type FileReaders = { layers: ReadonlyArray<readonly SourcePrincipal[]>; anyoneLink?: boolean } | { reason: ClosedReason }

/** What is wrong with a group that then has no `members`: the first two close every original it is named in. */
export type GroupProblem = 'unknown_kind' | 'group_too_large' | 'unread'
export interface GroupRead {
  name: string | null
  readAt: Date
  members: readonly SourcePrincipal[]
  problem?: GroupProblem
  /** The source's word for the kind that we do not know. */
  word?: string
}

/** A permission of a kind that reader-rules.ts has no row for. `word`: the source's name of the kind, and nothing of who it is for. */
export class UnknownKind extends Error {
  readonly word: string
  constructor(word: string) {
    super('A kind of permission that has no rule')
    this.word = word.slice(0, 60).replace(/[^\w .:()!+%-]/g, '_')
  }
}

/**
 * Whom a permission of this kind lets in, by its rule. `them`: those it names; of a kind for a company, the company when the
 * permission says which. `wide`: whether what is open to a company or to everybody counts (`specs.knowledge_company_readers`).
 */
export function letIn(kind: ReaderRuleId, them: readonly SourcePrincipal[], wide: boolean, word: string = kind): readonly SourcePrincipal[] {
  const { lets } = READER_RULES[kind]
  if (lets === 'closes') throw new UnknownKind(word)
  if (lets === 'them') return them
  if (lets === 'nobody' || !wide) return []
  if (lets === 'everyone') return [EVERYONE]
  return them.length > 0 ? them : [COMPANY]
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
  /** The source's words for the kinds of permission that we do not know: for the log, so that a rule is written for them. */
  unknownKinds?: ReadonlySet<string>
  /** Why some originals are missing from `files`; null when none is. */
  stopped: ConnectorError | null
  /** Of those that are missing, the ones that were asked about and got no good answer. The others were not asked about any more. */
  broken?: ReadonlySet<string>
}

/** Originals asked about at the same time, and the groups of one. */
const AT_ONCE = 8
const GROUPS_AT_ONCE = 6
/** One original can be broken at the source while all the others are fine. After so many in a row, it is the source. */
const BROKEN_IN_A_ROW = 5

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

/** Does it for each, some at a time; the first that fails ends it. */
async function eachOf<T>(items: readonly T[], atOnce: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length) await run(items[next++]!)
    }),
  )
}

/**
 * Reads these groups and those in them into `into`, one level after the other, so each is found on its shortest way. It ends
 * at the last level that counts, and each group is read once, so a ring of groups ends too.
 */
export async function readGroups(tops: readonly SourceGroup[], known: ReadersKnown, into: Map<string, GroupRead>, read: (group: SourceGroup) => Promise<GroupRead>): Promise<void> {
  let level = tops
  for (let depth = 1; depth <= GROUP_LEVELS_MAX && level.length > 0; depth++) {
    const wanted = [...new Map(level.map((g) => [g.externalId, g])).values()].filter((g) => !into.has(g.externalId))
    const there = wanted.length === 0 ? NONE : await known.groups(wanted.map((g) => g.externalId))
    const inside: SourceGroup[] = []
    await eachOf(wanted.filter((g) => !there.has(g.externalId)), GROUPS_AT_ONCE, async (group) => {
      const found = await read(group)
      into.set(group.externalId, found)
      inside.push(...found.members.filter((m) => m.kind === 'group'))
    })
    level = inside
  }
}

/**
 * Asks about each original, some at a time. One that the source closes or has no more gets its reason. One without a good
 * answer is `broken`, and the others are asked about all the same, until several in a row got none; anything else that goes
 * wrong is about the source, so no further one is asked about.
 */
export async function readersOfEach(items: readonly ReadersAsked[], signal: AbortSignal, read: (item: ReadersAsked, groups: Map<string, GroupRead>) => Promise<FileReaders>): Promise<ReadersFound> {
  const files = new Map<string, FileReaders>()
  const groups = new Map<string, GroupRead>()
  const unknownKinds = new Set<string>()
  const broken = new Set<string>()
  let stopped: ConnectorError | null = null
  let isOver = false
  let inARow = 0
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length && !isOver) {
        const item = items[next++]!
        // groups count once the whole of the original was read: one that stopped halfway leaves nothing behind
        const its = new Map<string, GroupRead>()
        try {
          signal.throwIfAborted()
          files.set(item.externalId, await read(item, its))
          for (const [id, group] of its) {
            groups.set(id, group)
            if (group.word) unknownKinds.add(group.word)
          }
          inARow = 0
        } catch (err) {
          if (err instanceof UnknownKind) {
            files.set(item.externalId, { reason: 'unknown_kind' })
            unknownKinds.add(err.word)
          } else if (err instanceof ConnectorError && err.code === 'not_found') files.set(item.externalId, { reason: 'not_found' })
          else if (err instanceof ConnectorError && err.code === 'blocked') files.set(item.externalId, { reason: 'no_right' })
          else {
            const problem = err instanceof ConnectorError ? err : new ConnectorError('unavailable')
            const isOfOne = problem.code === 'unavailable' && !signal.aborted
            if (isOfOne) broken.add(item.externalId)
            if (isOver) continue
            isOver = !isOfOne || ++inARow >= BROKEN_IN_A_ROW
            // what ended it says more than one that was broken before
            stopped = isOver ? problem : (stopped ?? problem)
          }
        }
      }
    }),
  )
  return { files, groups, unknownKinds, stopped, broken }
}
