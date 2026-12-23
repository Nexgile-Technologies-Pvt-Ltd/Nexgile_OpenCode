/**
 * RPO-3.3, RPO-4: the branches and tags that one push message moved, for the hosts whose message names many of them and none
 * of the changed files (Azure DevOps, Bitbucket). What is kept of such an event until its job ran is a `HostEvent`. Pure.
 */
import type { GitPush } from './push.ts'

/** Branches and tags of one push that are read, the default branch first: a mirrored repository moves thousands at once. */
export const REFS_MAX = 50

const COMMIT = /^[0-9a-f]{40}$/
const HEADS = 'refs/heads/'
const TAGS = 'refs/tags/'

export type Obj = Record<string, unknown>
export const objectOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
export const textOf = (v: unknown, max = 1024): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)

/** The branch of a full ref; null for any other ref. */
export function branchOfRef(ref: unknown): string | null {
  const r = textOf(ref)
  return r?.startsWith(HEADS) && r.length > HEADS.length ? r.slice(HEADS.length) : null
}

/** A commit id in lower case; `null` for the zeros that stand for "no commit" and for anything else. */
export function commitIdOf(v: unknown): string | null {
  const id = typeof v === 'string' ? v.toLowerCase() : ''
  return COMMIT.test(id) && !/^0+$/.test(id) ? id : null
}

export interface RefUpdate {
  /** The full name, `refs/heads/…` or `refs/tags/…`. */
  name: string
  before: string | null
  after: string | null
  /** Whether the push rewrote the branch; left out when the host does not say. */
  forced?: boolean
}

/** What is kept of an event. */
export interface HostEvent {
  /** The repository's id at the host. */
  repositoryId: string
  /** The repository's default branch as the event names it. */
  defaultBranch: string | null
  refs?: RefUpdate[]
  /** What it says of a pull request, in the host's own words. */
  pullRequest?: { number: number; state: string }
}

/** The updates of branches and tags, at most `REFS_MAX`, the default branch's first. */
export function refUpdates(updates: ReadonlyArray<{ name: unknown; before: unknown; after: unknown; forced?: boolean | undefined }>, defaultBranch: string | null): RefUpdate[] {
  const out: RefUpdate[] = []
  for (const u of updates) {
    const name = textOf(u.name)
    if (!name || !(name.startsWith(HEADS) || name.startsWith(TAGS))) continue
    const [before, after] = [commitIdOf(u.before), commitIdOf(u.after)]
    if (before === null && after === null) continue
    const update = { name, before, after, ...(u.forced === undefined ? {} : { forced: u.forced }) }
    if (name === HEADS + defaultBranch) out.unshift(update)
    else out.push(update)
  }
  return out.slice(0, REFS_MAX)
}

/** One push for each branch and tag an event moved, in the shape every subscriber reads (`push.ts`). */
export function refPushes(event: Pick<HostEvent, 'refs' | 'defaultBranch'>): GitPush[] {
  return (event.refs ?? []).map(({ name, before, after, forced }) => ({
    branch: name.startsWith(HEADS) ? name.slice(HEADS.length) : null,
    tag: name.startsWith(TAGS) ? name.slice(TAGS.length) : null,
    change: after === null ? 'deleted' : before === null ? 'created' : 'updated',
    // when the host does not say it, a comparison of the two commits tells
    forced: before !== null && after !== null ? (forced ?? null) : false,
    before,
    after,
    files: [],
    complete: false,
    defaultBranch: event.defaultBranch,
  }))
}
