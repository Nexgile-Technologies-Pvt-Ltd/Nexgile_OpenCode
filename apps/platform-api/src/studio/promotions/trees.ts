/**
 * Joins what two branches of a project say now (BLD-9, docs/agents/bring-into.md). history.ts knows which versions both have in common, and
 * this file reads them. Most files are the same on both sides, so files are compared by their sums, and only the words of those that both changed are read.
 *
 * What somebody brought back must not come again by itself, and must not take away what others wrote. So it is taken out of the version that
 * still has it before the two are joined. Where somebody wrote over it since, those words stay. A file from which it cannot be taken is one
 * about which a person decides.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { Conflict, Decision, TextFiles } from '@nexgile/agent-spec/merge'
import { packageFile } from '../projects/files.ts'
import { filesOf, readFiles, versionNumbers } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { BranchHistory, Edge, Has, Part, Point, Rest } from './history.ts'

export interface Leaf {
  sha256: string
  sizeBytes: number
}
/** The files of a version, or of versions that were joined, by their paths. */
export type Tree = ReadonlyMap<string, Leaf>

/** A place that both changed, with the digest of what each side says there. */
export type SeenConflict = Conflict & { seen: string }
export type SeenDecision = Decision & { seen: string }

export interface Joined {
  /** The target with everything that comes. A place that nobody has decided yet says there what the target says. */
  files: Tree
  /** What nobody has decided yet. */
  conflicts: SeenConflict[]
  /** The decisions that are about a place which both changed, and about the words that stand there now. */
  decided: SeenDecision[]
}

/** A value of a step: a file, and the fields that lead there. Without fields it is the whole file (../ways/). */
export interface ValueOfStep {
  file: string
  path: readonly string[]
}

/** `stuck`: files that still have something of what was brought back. */
interface Cleaned {
  files: Tree
  stuck: Set<string>
}

const NO_FILES: Tree = new Map()
/** So deep are versions joined that two branches have crosswise. Beyond that one of them stands for all, and a person decides more. */
const DEEPEST = 6

export class Trees {
  private readonly trees = new Map<string, Promise<Tree>>()
  /** The words of files by their sums. */
  private readonly words = new Map<string, string>()
  /** Where the words of a sum can be read. */
  private readonly places = new Map<string, Point & { path: string }>()

  constructor(private readonly tx: OrgTx, private readonly history: BranchHistory, /** Whether the branch is not gone for good. */ private readonly there: (branch: string) => boolean) {}

  of({ branch, version }: Point): Promise<Tree> {
    const key = `${branch}@${version}`
    const known = this.trees.get(key)
    if (known) return known
    const read = (async () => {
      const files = await filesOf(this.tx, branch, version, { notes: true })
      for (const { path, sha256 } of files) if (!this.places.has(sha256)) this.places.set(sha256, { branch, version, path })
      return new Map(files.map(({ path, sha256, sizeBytes }): [string, Leaf] => [path, { sha256, sizeBytes }]))
    })()
    this.trees.set(key, read)
    return read
  }

  /** The words of these files. One that is not there is left out. */
  async texts(tree: Tree, paths: Iterable<string>): Promise<Map<string, string>> {
    const wanted = [...paths].flatMap((path) => (tree.has(path) ? [[path, tree.get(path)!.sha256] as const] : []))
    const missing = [...new Set(wanted.map(([, sha256]) => sha256))].filter((sha256) => !this.words.has(sha256))
    for (const [, places] of Map.groupBy(missing.map((sha256) => this.places.get(sha256)!), ({ branch, version }) => `${branch}@${version}`)) {
      const { branch, version } = places[0]!
      for (const { sha256, content } of await readFiles(this.tx, branch, version, places.map(({ path }) => path), { notes: true })) this.words.set(sha256, content)
    }
    return new Map(wanted.map(([path, sha256]) => [path, this.words.get(sha256)!]))
  }

  private leaf(path: string, content: string): Leaf {
    const { sha256, sizeBytes } = packageFile(path, content)
    this.words.set(sha256, content)
    return { sha256, sizeBytes }
  }

  /** What is clear without a look at the words, and the files that both changed. */
  private static compare(base: Tree, theirs: Tree, mine: Tree): { files: Map<string, Leaf>; both: string[] } {
    const files = new Map<string, Leaf>()
    const both: string[] = []
    for (const path of new Set([...base.keys(), ...theirs.keys(), ...mine.keys()])) {
      const [b, t, m] = [base.get(path), theirs.get(path), mine.get(path)]
      let leaf: Leaf | undefined
      if (t?.sha256 === m?.sha256 || b?.sha256 === m?.sha256) leaf = t
      else if (b?.sha256 === t?.sha256) leaf = m
      else {
        both.push(path)
        continue
      }
      if (leaf) files.set(path, leaf)
    }
    return { files, both }
  }

  private async read(trees: readonly [Tree, Tree, Tree], paths: readonly string[]): Promise<[TextFiles, TextFiles, TextFiles]> {
    const [base, theirs, mine] = trees
    return [await this.texts(base, paths), await this.texts(theirs, paths), await this.texts(mine, paths)]
  }

  /**
   * Joins without a person. A place that both changed says what `keep` says there: what `theirs` has, or what was there before both.
   * `whole`: files in which they do not agree and which nobody can take apart. Such a file is there as `keep` has it.
   */
  private async quietly(base: Tree, theirs: Tree, mine: Tree, keep: 'theirs' | 'base'): Promise<{ files: Map<string, Leaf>; whole: string[] }> {
    const { files, both } = Trees.compare(base, theirs, mine)
    if (both.length === 0) return { files, whole: [] }
    const texts = await this.read([base, theirs, mine], both)
    const first = await packageReading().join(...texts)
    const whole = first.kind === 'joined' ? [] : first.conflicts.flatMap(({ file, path }) => (path.length === 0 ? [file] : []))
    const joined = first.kind === 'joined' ? first : await packageReading().join(...texts, keep)
    if (joined.kind === 'joined') for (const [path, content] of joined.files) files.set(path, this.leaf(path, content))
    // joining took too long, so each file is there whole
    else for (const path of both) {
      const leaf = { theirs, base }[keep].get(path)
      if (leaf) files.set(path, leaf)
    }
    return { files, whole: joined.kind === 'joined' ? whole : both }
  }

  /** From what one version of a branch has to what another one has, in files that others changed too. `stuck`: files that nobody can take apart, and that stay as they are. */
  private async step(files: Tree, stuck: Set<string>, branch: string, from: number, to: number): Promise<Tree> {
    const at = async (version: number): Promise<Tree> => (version < 1 ? NO_FILES : this.of({ branch, version }))
    const next = await this.quietly(await at(from), files, await at(to), 'theirs')
    for (const path of next.whole) stuck.add(path)
    return next.files
  }

  /** Takes changes out, or puts them back in, that no version of the branch itself brought. */
  private async rest(files: Tree, stuck: Set<string>, { parts, back }: Rest): Promise<Tree> {
    const steps = async ({ branch, after, upTo }: Part): Promise<Array<{ branch: string; before: number; version: number }>> => {
      if (!this.there(branch)) return []
      const versions = await versionNumbers(this.tx, branch, after + 1, upTo)
      return versions.map((version, at) => ({ branch, version, before: versions[at - 1] ?? after })).filter(({ version }) => !this.history.isJoint({ branch, version }))
    }
    for (const part of parts) for (const { branch, before, version } of (await steps(part)).reverse()) files = await this.step(files, stuck, branch, version, before)
    for (const part of back) for (const { branch, before, version } of await steps(part)) files = await this.step(files, stuck, branch, before, version)
    return files
  }

  /** The files of a version without what somebody brought back since. */
  private async without(of: Point, seen: Has): Promise<Cleaned> {
    let files = await this.of(of)
    const stuck = new Set<string>()
    const { edges, ...rest } = this.history.toTakeOut(of, seen)
    for (const { to, t } of edges) if (this.there(to)) files = await this.step(files, stuck, to, t, t - 1)
    return { files: await this.rest(files, stuck, rest), stuck }
  }

  /** The files of the newest version of a branch, from which a person just took what `edge` had brought. */
  async afterUndo(files: Tree, edge: Edge, now: Point): Promise<Tree> {
    return this.rest(files, new Set(), this.history.afterUndo(edge, now))
  }

  /** What both had before, as one tree. `known`: the pairs that were looked at already, because the same two come again on many ways. */
  private base(a: Point, b: Point, seen: Has, known = new Map<string, Promise<Cleaned>>(), depth = 0): Promise<Cleaned> {
    const key = [a, b].map(({ branch, version }) => `${branch}@${version}`).sort().join(' ')
    const base = known.get(key) ?? this.joinBases(a, b, seen, known, depth)
    known.set(key, base)
    return base
  }
  private async joinBases(a: Point, b: Point, seen: Has, known: Map<string, Promise<Cleaned>>, depth: number): Promise<Cleaned> {
    const [first, ...others] = this.history.basesOf(a, b, seen, this.there)
    if (!first) return { files: NO_FILES, stuck: new Set() }
    let { files, stuck } = await this.without(first, seen)
    for (const other of depth > DEEPEST ? [] : others) {
      const older = (await this.base(first, other, seen, known, depth + 1)).files
      const next = await this.without(other, seen)
      stuck = stuck.union(next.stuck)
      // where the two say something else, both of them had what was there before
      ;({ files } = await this.quietly(older, files, next.files, 'base'))
    }
    return { files, stuck }
  }

  /** The three sides of what comes from `source` into `target`. A file that still has something of what was brought back is none that both had: so a person sees both of it, if they are not the same. */
  async sides(target: Point, source: Point): Promise<{ base: Tree; theirs: Tree; mine: Tree }> {
    const seen = this.history.together(target, source)
    const [base, theirs, mine] = [await this.base(target, source, seen), await this.without(target, seen), await this.without(source, seen)]
    const stuck = base.stuck.union(theirs.stuck).union(mine.stuck)
    return { base: stuck.size === 0 ? base.files : new Map([...base.files].filter(([path]) => !stuck.has(path))), theirs: theirs.files, mine: mine.files }
  }

  /**
   * The same three sides, but in these places all of them say what `theirs` says: they are values of the step into which it goes, and neither a change nor a question. A place that
   * one of the two does not have is a change like every other. `kept`: those in which the two say something else.
   */
  async keeping({ base, theirs, mine }: { base: Tree; theirs: Tree; mine: Tree }, values: readonly ValueOfStep[]): Promise<{ base: Tree; theirs: Tree; mine: Tree; kept: ValueOfStep[] }> {
    const [oldBase, newMine] = [new Map(base), new Map(mine)]
    const kept: ValueOfStep[] = []
    const inside = new Map<string, string[][]>()
    for (const { file, path } of values) {
      const [t, m] = [theirs.get(file), mine.get(file)]
      if (!t || !m) continue
      if (path.length > 0) {
        if (t.sha256 !== m.sha256 || t.sha256 !== base.get(file)?.sha256) inside.set(file, [...(inside.get(file) ?? []), [...path]])
        continue
      }
      if (t.sha256 !== m.sha256) kept.push({ file, path })
      newMine.set(file, t)
      if (oldBase.has(file)) oldBase.set(file, t)
    }
    if (inside.size > 0) {
      const paths = [...inside.keys()]
      const [was, now, comes] = await this.read([base, theirs, mine], paths)
      const read = await packageReading().keepSingles({ files: paths.map((path) => ({ path, places: inside.get(path)!, theirs: now.get(path)!, mine: comes.get(path)!, base: was.get(path) ?? null })) })
      for (const { path, mine: next, base: before, differ } of read) {
        newMine.set(path, this.leaf(path, next))
        if (before !== null) oldBase.set(path, this.leaf(path, before))
        kept.push(...differ.map((place) => ({ file: path, path: place })))
      }
    }
    return { base: oldBase, theirs, mine: newMine, kept }
  }

  /** Joins two sides, with what a person decided. */
  async join({ base, theirs, mine }: { base: Tree; theirs: Tree; mine: Tree }, decisions: readonly SeenDecision[]): Promise<Joined> {
    const { files, both } = Trees.compare(base, theirs, mine)
    if (both.length === 0) return { files, conflicts: [], decided: [] }
    const texts = await this.read([base, theirs, mine], both)
    const first = await packageReading().join(...texts)
    if (first.kind === 'joined') {
      for (const [path, content] of first.files) files.set(path, this.leaf(path, content))
      return { files, conflicts: [], decided: [] }
    }
    const sums = (file: string): Array<string | null> => [base, theirs, mine].map((tree) => tree.get(file)?.sha256 ?? null)
    const conflicts = first.conflicts.map((conflict): SeenConflict => ({ ...conflict, seen: seenOf(conflict, sums(conflict.file)) }))
    const known = new Map(decisions.map((one) => [keyOf(one), one]))
    const decided = conflicts.flatMap((conflict): SeenDecision[] => {
      const one = known.get(keyOf(conflict))
      return one && one.seen === conflict.seen ? [one] : []
    })
    const isDecided = new Set(decided.map(keyOf))
    const open = conflicts.filter((conflict) => !isDecided.has(keyOf(conflict)))
    // a place that nobody has decided yet stays as it is in the target
    const sides: SeenDecision[] = [...decided, ...open.map(({ file, path, what, nth, seen }): SeenDecision => ({ file, path, what, ...(nth !== undefined && { nth }), seen, take: 'theirs' }))]
    const joined = await packageReading().join(...texts, sides)
    if (joined.kind === 'joined') for (const [path, content] of joined.files) files.set(path, this.leaf(path, content))
    // joining took too long, so each file is there whole
    else for (const path of both) {
      const leaf = (sides.find(({ file, path: place }) => file === path && place.length === 0)?.take === 'mine' ? mine : theirs).get(path)
      if (leaf) files.set(path, leaf)
    }
    return { files, conflicts: open, decided }
  }
}

const keyOf = ({ file, path, what, nth = 0 }: Pick<Decision, 'file' | 'path' | 'what' | 'nth'>): string => JSON.stringify([file, what, nth, ...path])

/** Another one as soon as one side says something else there. Of a place without values it is about the whole file. */
function seenOf(conflict: Conflict, sums: Array<string | null>): string {
  const values = (['base', 'theirs', 'mine'] as const).map((side) => (side in conflict ? [conflict[side]] : []))
  const about = conflict.what === 'value' || conflict.what === 'order' ? values : sums
  return createHash('sha256').update(JSON.stringify([keyOf(conflict), about])).digest('base64url')
}

export interface FileChange {
  path: string
  change: 'added' | 'changed' | 'deleted'
}
/** What is different in the files between two trees, by path. */
export function changesBetween(before: Tree, after: Tree): FileChange[] {
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path): FileChange[] => {
    const [was, is] = [before.get(path)?.sha256, after.get(path)?.sha256]
    return was === is ? [] : [{ path, change: was === undefined ? 'added' : is === undefined ? 'deleted' : 'changed' }]
  })
}
