/**
 * RPO-7.1: the areas of a long recovery run, from the lists of files of the project's repositories. Pure, so that a plan of
 * 90,000 files is one pass over each list and is tested without a database.
 *
 * Every file that counts as code (`specs/design-docs/coverage.ts`) goes to exactly one place: an area, or a reason why
 * it is in none: it is a test, a document describes it already or it is probably never used (DBR-8; unless the run was asked
 * to take those too), or the plan is full.
 * What does not count as code keeps the reason the coverage gives.
 *
 * An area is a folder with everything below it, as long as it has at most `filesPerArea` files. A folder with more is
 * divided into its folders and its own files, and so on; more own files than an area takes are divided by name.
 * Neighbours are put together when one of them is small (less than a quarter of an area), since an area costs something
 * however few files it has; two folders of a fair size stay two areas, for a folder is most often one part of the product.
 *
 * RPO-12: where the repository says who owns its code (CODEOWNERS), a folder is divided along the folders of its owners as
 * well, and neighbours are put together only when the same people own most of both, or one is very small (less than a
 * tenth of an area). Each place says who owns how many of its files.
 */
import type { RecoveryLeftOut, RecoveryLeftOutReason, RecoveryPath } from '@nexgile/platform-client'
import { RECOVERY_LIMITS } from '@nexgile/platform-client'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'

/**
 * Tests and what belongs to them: a recovery run describes the product, and its tests say what it does only by name.
 * The rule is the one of the code coverage (`isTestPath`), so that the plan and the Code coverage panel count the same
 * files: a rule of its own once planned the settings of Storybook and a folder of test helpers as code, left a picture
 * called `more-stories.svg` out as a test, and would have left out a product's folder `spec`.
 */
export const isTestFile = (path: string): boolean => isTestPath(path)

export interface PlannedArea {
  name: string
  paths: RecoveryPath[]
  files: number
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/**
 * What an area is called until a person names it: its largest place, the next one when that is of a similar size, and how
 * many more there are; the first and the last of the files of one folder.
 */
export function areaName(paths: readonly RecoveryPath[], repository: string): string {
  const say = ({ path }: RecoveryPath) => (path === '/' ? repository : path === '*' ? 'Files at the root' : path.replace(/\/$/, ''))
  const [first, second] = [...paths].sort((a, b) => b.files - a.files)
  const folder = parentOf(first!.path)
  const last = paths.at(-1)!
  let name: string
  if (paths.length > 2 && paths.every((p) => !/[/*]$/.test(p.path) && parentOf(p.path) === folder)) name = `${say(paths[0]!)} … ${last.path.slice(folder.length)}`
  else {
    const said = second && second.files * 4 >= first!.files ? [first!, second] : [first!]
    const more = paths.length - said.length
    name = `${said.map(say).join(', ')}${more > 0 ? ` +${more}` : ''}`
  }
  return name.length <= RECOVERY_LIMITS.nameChars ? name : `…${name.slice(-(RECOVERY_LIMITS.nameChars - 1))}`
}

/** Finds the area of one repository that has a file; null when none has. */
export function areaFinder<A extends { paths: readonly RecoveryPath[] }>(areas: readonly A[]): (file: string) => A | null {
  const places = new Map(areas.flatMap((a) => a.paths.map((p) => [p.path, a] as const)))
  return (file) => {
    let folder = parentOf(file)
    const own = places.get(file) ?? places.get(`${folder}*`)
    if (own) return own
    for (; folder; folder = parentOf(folder.slice(0, -1))) {
      const area = places.get(folder)
      if (area) return area
    }
    return places.get('/') ?? null
  }
}

/** Who owns a file: names from the repository's CODEOWNERS file; none: nobody is named. */
export type OwnersOf = (path: string) => readonly string[]

const keys = new WeakMap<readonly string[], string>()

/** Some owners as one word, in whatever order a line names them. The lines of a file are few, its files many. */
function keyOf(owners: readonly string[]): string {
  let key = keys.get(owners)
  if (key === undefined) keys.set(owners, (key = [...owners].sort(byName).join(' ')))
  return key
}

/** Files by who owns them: each set of owners is one entry, so that an area of two teams together is not one of either. */
class Owned {
  readonly files = new Map<string, { owners: readonly string[]; files: number }>()

  add(owners: readonly string[], files = 1): void {
    const key = keyOf(owners)
    const known = this.files.get(key)
    if (known) known.files += files
    else this.files.set(key, { owners, files })
  }

  addAll(other: Owned): void {
    for (const { owners, files } of other.files.values()) this.add(owners, files)
  }

  /** Who owns the most of them, as one word; empty: nobody. */
  most(): string {
    let most = ''
    let files = -1
    for (const [key, o] of this.files) if (o.files > files || (o.files === files && key < most)) [most, files] = [key, o.files]
    return most
  }

  /** Each owner with how many files are theirs, the most first. */
  names(): Pick<RecoveryPath, 'owners'> {
    const each = new Map<string, number>()
    for (const { owners, files } of this.files.values()) for (const o of owners) each.set(o, (each.get(o) ?? 0) + files)
    const owners = [...each].map(([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files || byName(a.name, b.name))
    return owners.length > 0 ? { owners: owners.slice(0, RECOVERY_LIMITS.areaOwners) } : {}
  }
}

interface Folder {
  /** With its last slash; empty: the repository. */
  path: string
  files: number
  own: string[]
  folders: Map<string, Folder>
  owned: Owned
  /** `isShared`, once it was asked. */
  shared?: boolean
}

const newFolder = (path: string): Folder => ({ path, files: 0, own: [], folders: new Map(), owned: new Owned() })

function treeOf(files: readonly string[], ownersOf: OwnersOf): Folder {
  const root = newFolder('')
  for (const file of files) {
    const owners = ownersOf(file)
    let at = root
    at.files++
    at.owned.add(owners)
    let from = 0
    for (let slash = file.indexOf('/'); slash >= 0; slash = file.indexOf('/', from)) {
      const name = file.slice(from, slash)
      let next = at.folders.get(name)
      if (!next) at.folders.set(name, (next = newFolder(`${at.path}${name}/`)))
      at = next
      at.files++
      at.owned.add(owners)
      from = slash + 1
    }
    at.own.push(file)
  }
  return root
}

type Part = Omit<PlannedArea, 'name'> & { owned: Owned }

const partOf = (path: string, files: number, owned: Owned): Part => ({ paths: [{ path, files, ...owned.names() }], files, owned })
const ownedBy = (files: readonly string[], ownersOf: OwnersOf): Owned => {
  const owned = new Owned()
  for (const file of files) owned.add(ownersOf(file))
  return owned
}

/** Puts neighbours together while they fit in one area and one of the two is small: below a quarter of an area for the same owners, a tenth for others. */
function together(parts: readonly Part[], size: number): Part[] {
  const out: Part[] = []
  for (const part of parts) {
    const last = out.at(-1)
    if (last && last.files + part.files <= size && Math.min(last.files, part.files) < size / (last.owned.most() === part.owned.most() ? 4 : 10)) {
      last.paths.push(...part.paths)
      last.files += part.files
      last.owned.addAll(part.owned)
    } else {
      const owned = new Owned()
      owned.addAll(part.owned)
      out.push({ paths: [...part.paths], files: part.files, owned })
    }
  }
  return out
}

/** Whether a folder somewhere in it is mostly somebody else's, and large enough to be an area of its own for that. */
const isShared = (folder: Folder, size: number): boolean =>
  (folder.shared ??= folder.owned.files.size > 1 && [...folder.folders.values()].some((f) => (f.files >= size / 10 && f.owned.most() !== folder.owned.most()) || isShared(f, size)))

/** The parts of the same owners next to each other, in the order in which each owner comes first. */
function byOwner(parts: readonly Part[]): Part[] {
  return [...Map.groupBy(parts, (p) => p.owned.most()).values()].flat()
}

function partsOf(folder: Folder, size: number, ownersOf: OwnersOf): Part[] {
  const shared = isShared(folder, size)
  if (folder.files <= size && !shared) return folder.files > 0 ? [partOf(folder.path || '/', folder.files, folder.owned)] : []
  const parts: Part[] = []
  const own = folder.own.sort(byName)
  if (own.length > size) {
    // so many that each part is as full as the others
    const each = Math.ceil(own.length / Math.ceil(own.length / size))
    for (let i = 0; i < own.length; i += each) {
      const some = own.slice(i, i + each)
      parts.push({ paths: some.flatMap((path) => partOf(path, 1, ownedBy([path], ownersOf)).paths), files: some.length, owned: ownedBy(some, ownersOf) })
    }
  } else if (own.length > 0) parts.push(partOf(`${folder.path}*`, own.length, ownedBy(own, ownersOf)))
  for (const name of [...folder.folders.keys()].sort(byName)) parts.push(...partsOf(folder.folders.get(name)!, size, ownersOf))
  return together(shared ? byOwner(parts) : parts, size)
}

const NOBODY: readonly string[] = []

/** The areas of one repository's files, by path. */
export function areasOf(files: readonly string[], size: number, repository: string, ownersOf: OwnersOf = () => NOBODY): PlannedArea[] {
  return partsOf(treeOf(files, ownersOf), size, ownersOf).map(({ paths, files: n }) => ({ paths, files: n, name: areaName(paths, repository) }))
}

/** Counts the files that are in no area by reason, with the folders that have the most of them. */
export class LeftOutFiles {
  private readonly reasons = new Map<RecoveryLeftOutReason, Map<string, number>>()
  private readonly unused: string[] = []

  add(reason: RecoveryLeftOutReason, path: string): void {
    if (reason === 'unused') this.unused.push(path)
    let folders = this.reasons.get(reason)
    if (!folders) this.reasons.set(reason, (folders = new Map()))
    const folder = parentOf(path) || '/'
    folders.set(folder, (folders.get(folder) ?? 0) + 1)
  }

  /** One row for each reason, the most files first. */
  rows(): RecoveryLeftOut[] {
    const short = (path: string) => Buffer.byteLength(JSON.stringify(path)) <= RECOVERY_LIMITS.leftOutFolderBytes
    const most = (a: [string, number], b: [string, number]) => b[1] - a[1] || byName(a[0], b[0])
    return [...this.reasons]
      .map(([reason, folders]) => ({
        reason,
        files: [...folders.values()].reduce((n, files) => n + files, 0),
        folders: [...folders]
          .filter(([path]) => short(path))
          .sort(most)
          .slice(0, RECOVERY_LIMITS.leftOutFolders)
          .map(([path]) => path),
        // a person decides about these one by one, so they are named
        ...(reason === 'unused' ? { named: this.unused.filter(short).sort(byName).slice(0, RECOVERY_LIMITS.leftOutNamed) } : {}),
      }))
      .sort((a, b) => b.files - a.files || byName(a.reason, b.reason))
  }
}

/** A file that counts as code, and whether a document describes it. */
export interface PlanFile {
  path: string
  covered: boolean
}

export interface RepositoryPlan {
  areas: PlannedArea[]
  /** The files that are in an area. */
  planned: number
}

/**
 * The plan of one repository's code files; those in no area are added to `out`. `room`: how many areas the run still
 * takes; the files of any more are left out as `plan_full`, the last ones by path. `unused`: the files that are left out
 * because everything in them is probably never used.
 */
export function planRepository(files: readonly PlanFile[], out: LeftOutFiles, opts: { filesPerArea: number; withCovered: boolean; withTests: boolean; repository: string; room: number; ownersOf?: OwnersOf; unused?: ReadonlySet<string> }): RepositoryPlan {
  const taken: string[] = []
  for (const f of files) {
    if (!opts.withTests && isTestFile(f.path)) out.add('tests', f.path)
    else if (f.covered && !opts.withCovered) out.add('covered', f.path)
    else if (opts.unused?.has(f.path)) out.add('unused', f.path)
    else taken.push(f.path)
  }
  const all = areasOf(taken, opts.filesPerArea, opts.repository, opts.ownersOf)
  const areas = all.slice(0, Math.max(0, opts.room))
  if (areas.length < all.length) {
    const areaOf = areaFinder(areas)
    for (const path of taken) if (!areaOf(path)) out.add('plan_full', path)
  }
  return { areas, planned: areas.reduce((n, a) => n + a.files, 0) }
}
