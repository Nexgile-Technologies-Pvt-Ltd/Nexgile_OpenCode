/**
 * RPO-12: what the pages say of code owners (docs/specs/code-owners.md): which owners the areas of a recovery run have, who
 * they are here, and what the API refuses. No React. An owner's name is text from a file of a repository.
 */
import type { CodeCoverageError, CodeOwner, CodeOwnerRepository, CodeOwners, RecoveryArea, SpecCodeOwners } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The same owner written in another case. */
export const ownerKey = (name: string): string => name.toLowerCase()

export interface OwnedFiles {
  name: string
  files: number
}

/** The owners of an area's files, whoever has the most of them first. */
export function ownersOfArea({ paths }: Pick<RecoveryArea, 'paths'>): OwnedFiles[] {
  const by = new Map<string, OwnedFiles>()
  for (const { owners = [] } of paths) {
    for (const { name, files } of owners) {
      const known = by.get(ownerKey(name))
      if (known) known.files += files
      else by.set(ownerKey(name), { name, files })
    }
  }
  return [...by.values()].sort((a, b) => b.files - a.files || (a.name < b.name ? -1 : 1))
}

/** What an owner has in a run. */
export interface InRun {
  name: string
  areas: number
  files: number
}

export function ownersOfRun(areas: ReadonlyArray<Pick<RecoveryArea, 'paths'>>): Map<string, InRun> {
  const by = new Map<string, InRun>()
  for (const area of areas) {
    for (const { name, files } of ownersOfArea(area)) {
      const known = by.get(ownerKey(name)) ?? { name, areas: 0, files: 0 }
      by.set(ownerKey(name), { ...known, areas: known.areas + 1, files: known.files + files })
    }
  }
  return by
}

/** The owners of what a run works on: nobody has to say who the owner of an area is that was left out. */
export const ownersAtWork = (areas: ReadonlyArray<Pick<RecoveryArea, 'paths' | 'state'>>): Map<string, InRun> => ownersOfRun(areas.filter((a) => a.state !== 'left_out'))

/** The filter for areas that nobody is named for. */
export const NO_OWNER = '-'
export const isOwnedBy = (area: Pick<RecoveryArea, 'paths'>, owner: string): boolean =>
  owner === NO_OWNER ? area.paths.every((p) => !p.owners?.length) : area.paths.some((p) => p.owners?.some((o) => ownerKey(o.name) === ownerKey(owner)))

/** The owners to show: of a run those that it has; whoever has nobody here comes first, for that is what there is to do. */
export function shownOwners(owners: readonly CodeOwner[], run: ReadonlyMap<string, InRun> | null): CodeOwner[] {
  const files = (o: CodeOwner) => run?.get(ownerKey(o.name))?.files ?? 0
  return owners.filter((o) => !run || run.has(ownerKey(o.name))).sort((a, b) => Number(a.match !== null) - Number(b.match !== null) || files(b) - files(a))
}

/** Who each owner is here, in a word, by the owner's name; null: nobody. */
/** What a row says after a choice was saved: the person who was added or taken off. */
export interface SaidOfChoice {
  key: 'specs.codeOwners.added' | 'specs.codeOwners.removed'
  personId: string
  person: string
}
/**
 * The words for it. When the last chosen person is taken off, the linked account or the address of the file counts again
 * (docs/specs/code-owners.md) and can find the same person: "is not … any more" would then say what the row does not show.
 */
export function saidOfChoice(owner: Pick<CodeOwner, 'name' | 'match' | 'people'>, said: SaidOfChoice | null): { key: string; values: Record<string, string> } | null {
  if (said === null) return null
  const again = said.key === 'specs.codeOwners.removed' && (owner.match === 'account' || owner.match === 'email') && owner.people.some((p) => p.id === said.personId)
  return { key: again ? (owner.match === 'account' ? 'specs.codeOwners.againByAccount' : 'specs.codeOwners.againByEmail') : said.key, values: { person: said.person, owner: owner.name } }
}

export const peopleByOwner = (view: CodeOwners | null): ReadonlyMap<string, CodeOwner['people']> => new Map((view?.owners ?? []).map((o) => [ownerKey(o.name), o.people]))

/** For a request for review: which owners each person is, by their id, and the first owners that nobody here is known for. */
export function reviewOwners(owners: SpecCodeOwners['owners']): { owns: Map<string, string[]>; withoutPeople: string[] } {
  const owns = new Map<string, string[]>()
  for (const { name, people } of owners) {
    for (const { id } of people) {
      const known = owns.get(id) ?? []
      // the owners come with the most links of the spec first
      if (known.length < 3) owns.set(id, [...known, name])
    }
  }
  return { owns, withoutPeople: owners.filter((o) => o.people.length === 0).slice(0, 5).map((o) => o.name) }
}

/** Why the file could not be read now: a string's key. The files of a Git server with no interface of its own are never read. */
export const UNREAD_KEYS: Record<CodeCoverageError, string> = {
  paused: 'specs.codeOwners.unread.paused',
  not_supported: 'specs.codeOwners.unread.notSupported',
  github_unavailable: 'specs.codeOwners.unread.hostUnavailable',
  host_unavailable: 'specs.codeOwners.unread.hostUnavailable',
  rate_limited: 'specs.codeOwners.unread.hostUnavailable',
  installation_suspended: 'specs.codeOwners.unread.installation',
  installation_removed: 'specs.codeOwners.unread.installation',
  repository_removed: 'specs.codeOwners.unread.repositoryRemoved',
  access_refused: 'specs.codeOwners.unread.accessRefused',
  missing_scope: 'specs.codeOwners.unread.missingScope',
  reading_files: 'specs.codeOwners.unread.readingFiles',
}
export const canBeRead = (r: Pick<CodeOwnerRepository, 'provider'>): boolean => r.provider !== 'generic'

/** Which of a repository's files the owners are from, or why there are none; only who may have it read hears of the button. */
export function fileText(r: CodeOwnerRepository, mayRead: boolean): { key: string; values: Record<string, string | number> } {
  if (r.state === 'none') return { key: 'specs.codeOwners.file.none', values: {} }
  if (r.state === 'not_read' && !canBeRead(r)) return { key: UNREAD_KEYS.not_supported, values: {} }
  // nobody pushes to an uploaded copy: its next version is a new upload
  if (r.state === 'not_read' && r.provider === 'import') return { key: mayRead ? 'specs.codeOwners.file.notReadCopy' : 'specs.codeOwners.file.notReadCopyYet', values: {} }
  if (r.state === 'not_read') return { key: mayRead ? 'specs.codeOwners.file.notRead' : 'specs.codeOwners.file.notReadYet', values: {} }
  if (r.state === 'too_large') return { key: 'specs.codeOwners.file.tooLarge', values: { path: r.path ?? '' } }
  return { key: 'specs.codeOwners.file.read', values: { path: r.path ?? '', count: r.rules } }
}

export type OwnersProblem = SpecsProblem & { stale?: boolean }

export function ownersProblem(error: unknown): OwnersProblem {
  const code = codeOf(error)
  // the file names it no more, or the person left meanwhile: what is there now is read again
  if (code === 'validation_failed') return { key: 'specs.codeOwners.errors.changed', stale: true }
  if (code === 'conflict') return { key: 'specs.codeOwners.errors.others', stale: true }
  return { ...specsProblem(error), ...(code === 'feature_disabled' ? { stale: true } : {}) }
}
