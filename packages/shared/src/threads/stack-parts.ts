/**
 * PRQ-10 (#2324): an existing large branch is taken apart into the parts of a stack. Each part names what is its own: whole files, folders, or single
 * changes inside one file. What nobody named belongs to the last part, so that the parts together are always the whole branch.
 *
 * Pure and browser-safe: `packages/server-core/src/threads/stack-apart.ts` asks Git for the files and makes the commits.
 */
import type { PlannedThread, ProjectChatEntry } from './types.ts'
import type { StackSize } from './stack-place.ts'

/** One change inside a file, as a diff without context has it: lines of the file before and after, counted from 1. */
export interface BranchChange {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
}

/** A file that a branch changed. */
export interface BranchFile {
  path: string
  /** Where it was before, when it was renamed. */
  from?: string
  added: number
  removed: number
  /** Its changes, when it can be divided into them: an ordinary text file that was there before and is still there, under the same name. */
  changes?: readonly BranchChange[]
}

/** What one part takes of one file: all of it, or the changes with these numbers, counted from 1. */
export interface PartFile {
  file: BranchFile
  changes?: readonly number[]
}

export interface BranchPart {
  key: string
  files: PartFile[]
  size: StackSize
}

/** `src/api.ts#1,3-4`: the changes 1, 3 and 4 of that file. */
const CHANGES = /^(.+)#(\d{1,5}(?:-\d{1,5})?(?:,\d{1,5}(?:-\d{1,5})?){0,200})$/

function numbersOf(text: string, name: string, most: number): number[] {
  const out = new Set<number>()
  for (const piece of text.split(',')) {
    const [from = 0, to = from] = piece.split('-').map(Number)
    if (from < 1 || to < from || to > most) throw new Error(`\`${name}\` has the changes 1 to ${most}: there is no ${piece}.`)
    for (let n = from; n <= to; n++) out.add(n)
  }
  return [...out].sort((a, b) => a - b)
}

/** Numbers as a part names them: `1,3-4`. */
function rangesOf(numbers: readonly number[]): string {
  const out: string[] = []
  for (let i = 0; i < numbers.length;) {
    let to = i
    while (numbers[to + 1] === numbers[to]! + 1) to += 1
    out.push(to === i ? `${numbers[i]}` : `${numbers[i]}-${numbers[to]}`)
    i = to + 1
  }
  return out.join(',')
}

const sizeOf = (files: readonly PartFile[]): StackSize => {
  let [added, removed] = [0, 0]
  for (const { file, changes } of files) {
    if (!changes) {
      added += file.added
      removed += file.removed
    } else {
      for (const n of changes) {
        added += file.changes![n - 1]!.newLines
        removed += file.changes![n - 1]!.oldLines
      }
    }
  }
  return { added, removed }
}

/** How a part names what it takes of a file, so that the same names divide the branch the same way again. */
export const partFileName = ({ file, changes }: PartFile): string => (changes ? `${file.path}#${rangesOf(changes)}` : file.path)

/** How many files such names are: a file of which a part has single changes counts once. */
export const filesNamed = (names: readonly string[]): number => new Set(names.map(name => CHANGES.exec(name)?.[1] ?? name)).size

/**
 * Divides the files of a branch among `parts`, which are in their order from below. A name is a file (also by its name before it was renamed), a folder that ends
 * with `/`, or single changes of a file (`src/api.ts#1,3-4`). A file that is named by itself does not belong to the folder that another part names, and the
 * deepest folder counts. Throws, in words, at a name that the branch does not have, at one that two parts name, and at a part that gets nothing.
 */
export function divideBranch(files: readonly BranchFile[], parts: ReadonlyArray<{ key: string; files?: readonly string[] }>): BranchPart[] {
  if (files.length === 0) throw new Error('The branch has no change that could be taken apart.')
  const byName = new Map<string, BranchFile>()
  for (const file of files) if (file.from && !byName.has(file.from)) byName.set(file.from, file)
  for (const file of files) byName.set(file.path, file)
  const whole = new Map<BranchFile, number>()
  const single = new Map<BranchFile, Map<number, number>>()
  const folders = new Map<string, number>()
  const twice = (name: string, a: number, b: number): never => {
    throw new Error(`Two parts name \`${name}\`: "${parts[a]!.key}" and "${parts[b]!.key}". Each change belongs to one part.`)
  }

  for (const [at, part] of parts.entries()) {
    for (const given of part.files ?? []) {
      const name = given.trim().replace(/^\.\//, '')
      if (!name) continue
      const file = byName.get(name)
      if (file) {
        const before = whole.get(file)
        if (before !== undefined && before !== at) twice(name, before, at)
        whole.set(file, at)
        continue
      }
      if (name.endsWith('/')) {
        if (!files.some(one => one.path.startsWith(name))) throw new Error(`The branch changes nothing in \`${name}\`.`)
        const before = folders.get(name)
        if (before !== undefined && before !== at) twice(name, before, at)
        folders.set(name, at)
        continue
      }
      const [, path = '', numbers = ''] = CHANGES.exec(name) ?? []
      const divided = byName.get(path)
      if (!divided) throw new Error(`The branch does not change \`${name}\`. Name files as the list of the branch has them, and a folder with a \`/\` at its end.`)
      if (!divided.changes) throw new Error(`\`${path}\` stays whole: only a text file that was there before, and still has its name, can be divided.`)
      const owners = single.get(divided) ?? new Map<number, number>()
      for (const n of numbersOf(numbers, path, divided.changes.length)) {
        const before = owners.get(n)
        if (before !== undefined && before !== at) twice(`${path}#${n}`, before, at)
        owners.set(n, at)
      }
      single.set(divided, owners)
    }
  }

  const last = parts.length - 1
  const deepest = [...folders].sort(([a], [b]) => b.length - a.length)
  const taken = parts.map((): PartFile[] => [])
  for (const file of files) {
    const rest = whole.get(file) ?? deepest.find(([folder]) => file.path.startsWith(folder))?.[1] ?? last
    const owners = single.get(file)
    if (!owners) {
      taken[rest]!.push({ file })
      continue
    }
    const numbers = parts.map((): number[] => [])
    for (let n = 1; n <= file.changes!.length; n++) numbers[owners.get(n) ?? rest]!.push(n)
    for (const [at, own] of numbers.entries()) {
      if (own.length === file.changes!.length) taken[at]!.push({ file })
      else if (own.length > 0) taken[at]!.push({ file, changes: own })
    }
  }
  const empty = taken.findIndex(own => own.length === 0)
  if (empty >= 0) throw new Error(`The part "${parts[empty]!.key}" gets no change of the branch: give it files, or leave it out.`)
  return taken.map((own, at) => ({ key: parts[at]!.key, files: own, size: sizeOf(own) }))
}

// ─── The card ───────────────────────────────────────────────────────────────

type PlanCard = Extract<ProjectChatEntry, { kind: 'plan_card' }>

/**
 * The parts of a stack's card as a person left them: in their order from below, each waiting for the one before it. What a person may change are the order, the
 * words, where a part works, and which parts there are; the files of a branch that is taken apart come from the card itself. Those of a part that was taken off
 * go to the part that comes next on the card, or to the last one that is left.
 */
export function editedStack(card: PlanCard, threads: readonly PlannedThread[]): PlannedThread[] {
  const posted = new Map(card.threads.map(th => [th.key, th]))
  const left = threads.filter((th, i) => posted.has(th.key) && threads.findIndex(other => other.key === th.key) === i)
  const files = new Map(left.map(th => [th.key, [...posted.get(th.key)!.files ?? []]]))
  const sizes = new Map(left.map(th => [th.key, posted.get(th.key)!.size]))
  for (const [at, off] of card.threads.entries()) {
    if (files.has(off.key) || left.length === 0) continue
    const to = card.threads.slice(at + 1).find(th => files.has(th.key)) ?? card.threads.slice(0, at).reverse().find(th => files.has(th.key))!
    files.set(to.key, [...files.get(to.key)!, ...off.files ?? []])
    const own = sizes.get(to.key)
    if (own && off.size) sizes.set(to.key, { added: own.added + off.size.added, removed: own.removed + off.size.removed })
  }
  return left.map((th, i): PlannedThread => {
    const { files: _files, size: _size, waitsFor: _waitsFor, ...own } = th
    const names = files.get(th.key)!
    const size = sizes.get(th.key)
    return { ...own, ...(i > 0 ? { waitsFor: [left[i - 1]!.key] } : {}), ...(names.length ? { files: names } : {}), ...(size ? { size } : {}) }
  })
}
