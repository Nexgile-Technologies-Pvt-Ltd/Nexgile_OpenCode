/**
 * RPO-7.1: the areas of a long recovery run, from the lists of files of the project's repositories. Pure, so that a plan of
 * 90,000 files is one pass over each list and is tested without a database.
 *
 * Every file that counts as code (`specs/design-docs/coverage.ts`) goes to exactly one place: an area, or a reason why
 * it is in none: it is a test or a document describes it already (unless the run was asked to take those too), or the plan is full.
 * What does not count as code keeps the reason the coverage gives.
 *
 * An area is a folder with everything below it, as long as it has at most `filesPerArea` files. A folder with more is
 * divided into its folders and its own files, and so on; more own files than an area takes are divided by name.
 * Neighbours are put together when one of them is small (less than a quarter of an area), since an area costs something
 * however few files it has; two folders of a fair size stay two areas, for a folder is most often one part of the product.
 */
import type { RecoveryLeftOut, RecoveryLeftOutReason, RecoveryPath } from '@nexgile/platform-client'
import { RECOVERY_LIMITS } from '@nexgile/platform-client'

/** Tests and what belongs to them: a recovery run describes the product, and its tests say what it does only by name. */
const TEST_PATH = /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|tests?|spec|e2e|testdata|test[-_]fixtures|cypress)\/|(?:^|\/)(?:test_[^/]+\.py|conftest\.py)$|[._-](?:test|tests|spec|e2e|stories)\.[a-z0-9]+$|(?:^|\/)[^/]*[a-z0-9](?:Test|Tests|TestCase|IT|Spec)\.(?:java|kt|kts|cs|vb|scala|groovy|php|swift)$/

export const isTestFile = (path: string): boolean => TEST_PATH.test(path)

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
  const say = ({ path }: RecoveryPath) => (path === '/' ? repository : path.replace(/\/$/, ''))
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

interface Folder {
  /** With its last slash; empty: the repository. */
  path: string
  files: number
  own: string[]
  folders: Map<string, Folder>
}

function treeOf(files: readonly string[]): Folder {
  const root: Folder = { path: '', files: 0, own: [], folders: new Map() }
  for (const file of files) {
    let at = root
    at.files++
    let from = 0
    for (let slash = file.indexOf('/'); slash >= 0; slash = file.indexOf('/', from)) {
      const name = file.slice(from, slash)
      let next = at.folders.get(name)
      if (!next) at.folders.set(name, (next = { path: `${at.path}${name}/`, files: 0, own: [], folders: new Map() }))
      at = next
      at.files++
      from = slash + 1
    }
    at.own.push(file)
  }
  return root
}

type Part = Omit<PlannedArea, 'name'>

/** Puts neighbours together while they fit in one area and one of the two is small. */
function together(parts: readonly Part[], size: number): Part[] {
  const out: Part[] = []
  for (const part of parts) {
    const last = out.at(-1)
    if (last && last.files + part.files <= size && Math.min(last.files, part.files) < size / 4) {
      last.paths.push(...part.paths)
      last.files += part.files
    } else out.push({ paths: [...part.paths], files: part.files })
  }
  return out
}

function partsOf(folder: Folder, size: number): Part[] {
  if (folder.files <= size) return folder.files > 0 ? [{ paths: [{ path: folder.path || '/', files: folder.files }], files: folder.files }] : []
  const parts: Part[] = []
  const own = folder.own.sort(byName)
  if (own.length > size) {
    // so many that each part is as full as the others
    const each = Math.ceil(own.length / Math.ceil(own.length / size))
    for (let i = 0; i < own.length; i += each) {
      const some = own.slice(i, i + each)
      parts.push({ paths: some.map((path) => ({ path, files: 1 })), files: some.length })
    }
  } else if (own.length > 0) parts.push({ paths: [{ path: `${folder.path}*`, files: own.length }], files: own.length })
  for (const name of [...folder.folders.keys()].sort(byName)) parts.push(...partsOf(folder.folders.get(name)!, size))
  return together(parts, size)
}

/** The areas of one repository's files, by path. */
export function areasOf(files: readonly string[], size: number, repository: string): PlannedArea[] {
  return partsOf(treeOf(files), size).map((p) => ({ ...p, name: areaName(p.paths, repository) }))
}

/** Counts the files that are in no area by reason, with the folders that have the most of them. */
export class LeftOutFiles {
  private readonly reasons = new Map<RecoveryLeftOutReason, Map<string, number>>()

  add(reason: RecoveryLeftOutReason, path: string): void {
    let folders = this.reasons.get(reason)
    if (!folders) this.reasons.set(reason, (folders = new Map()))
    const folder = parentOf(path) || '/'
    folders.set(folder, (folders.get(folder) ?? 0) + 1)
  }

  /** One row for each reason, the most files first. */
  rows(): RecoveryLeftOut[] {
    const most = (a: [string, number], b: [string, number]) => b[1] - a[1] || byName(a[0], b[0])
    return [...this.reasons]
      .map(([reason, folders]) => ({
        reason,
        files: [...folders.values()].reduce((n, files) => n + files, 0),
        folders: [...folders]
          .filter(([path]) => Buffer.byteLength(JSON.stringify(path)) <= RECOVERY_LIMITS.leftOutFolderBytes)
          .sort(most)
          .slice(0, RECOVERY_LIMITS.leftOutFolders)
          .map(([path]) => path),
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
 * takes; the files of any more are left out as `plan_full`, the last ones by path.
 */
export function planRepository(files: readonly PlanFile[], out: LeftOutFiles, opts: { filesPerArea: number; withCovered: boolean; withTests: boolean; repository: string; room: number }): RepositoryPlan {
  const taken: string[] = []
  for (const f of files) {
    if (!opts.withTests && isTestFile(f.path)) out.add('tests', f.path)
    else if (f.covered && !opts.withCovered) out.add('covered', f.path)
    else taken.push(f.path)
  }
  const all = areasOf(taken, opts.filesPerArea, opts.repository)
  const areas = all.slice(0, Math.max(0, opts.room))
  if (areas.length < all.length) {
    const areaOf = areaFinder(areas)
    for (const path of taken) if (!areaOf(path)) out.add('plan_full', path)
  }
  return { areas, planned: areas.reduce((n, a) => n + a.files, 0) }
}
