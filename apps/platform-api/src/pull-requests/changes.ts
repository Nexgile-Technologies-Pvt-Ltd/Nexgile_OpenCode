/**
 * The changed files of a pull request as its page shows them (PRQ-4): which need no reading, which belong together, and in which order they
 * make sense, without asking a model. What defines something stands before what uses it, tests stand behind the code, and what needs no reading
 * stands at the end.
 *
 * Pure.
 */
import { createHash } from 'node:crypto'
import type { PullRequestGroupKind, PullRequestQuiet } from '@nexgile/platform-client'
import { markMoved, parsePatch, plainLine, type Hunk } from '../review/diff.ts'
import { CODE, nothingIn, RUNS_THINGS, TEST, weightOf } from '../review/reading.ts'
import type { FileToRead } from '../specs/repo-sync/request-to-read.ts'

export interface ReadChange extends FileToRead {
  hunks: Hunk[]
  quiet: PullRequestQuiet | null
  /** Its lines stood somewhere else before. They are read all the same: in another place they may do something else. */
  isMoved: boolean
  isPicture: boolean
  digest: string
}

export interface ChangeGroup {
  kind: PullRequestGroupKind
  /** The folder that its files share, for code. */
  folder: string | null
  /** Places in the list of files, in the order in which they make sense. */
  files: number[]
}

/** Pictures that a browser shows and that cannot hold a program. */
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i
const DRAWING = /\.svg$/i
/** Here the spaces before a line mean something. */
const SPACES_MATTER = /\.(?:py|pyi|ya?ml|haml|slim|pug|jade|sass|styl|coffee|nim|fs|fsx|hs|feature|mdx?|rst|adoc)$|(?:^|\/)(?:makefile|dockerfile)[^/]*$/i
const DATA = /(?:^|\/)(?:migrations?|migrate|schemas?)\/|\.(?:sql|proto|graphql|gql|prisma|avsc|xsd|dbml)$|(?:^|\/)(?:openapi|swagger|schema)[^/]*\.(?:json|ya?ml)$/i
const WORDS = /\.(?:md|mdx|rst|txt|adoc|csv|tsv|po|pot|properties|strings|resx|xlf|xliff|arb|docx?|pdf)$|(?:^|\/)(?:docs?|locales?|i18n|translations?)\/|(?:^|\/)(?:readme|changelog|license|contributing|authors)[^/]*$/i

/** Groups of code that a page has at most; more folders than these are put together. */
const CODE_GROUPS = 8

/** Only the spaces of these lines are others than before, and that means nothing in this kind of file. */
function onlySpaces(path: string, hunks: readonly Hunk[]): boolean {
  if (SPACES_MATTER.test(path)) return false
  // between two lines that stayed the same words must stand: a line that went past another one is a change
  return hunks.length > 0 && hunks.every((h) => {
    let [went, came] = ['', '']
    for (const l of h.lines) {
      // spaces between words stay: they may stand in a text that somebody reads
      const text = l.text.trim()
      if (l.sign === '-') went += text && `${text}\n`
      else if (l.sign === '+') came += text && `${text}\n`
      else if (text === '') continue
      else if (went !== came) return false
      else went = came = ''
    }
    return went === came
  })
}

/** Another commit of another repository: whole programs can change with this one line, also below a folder such as `vendor`. */
const isSubmodule = (hunks: readonly Hunk[]): boolean => {
  const changed = hunks.flatMap((h) => h.lines).filter((l) => l.sign !== ' ')
  return changed.length > 0 && changed.every((l) => /^Subproject commit [0-9a-f]{4,64}(?:-dirty)?$/.test(l.text))
}

function quietOf(file: FileToRead, hunks: readonly Hunk[]): PullRequestQuiet | null {
  if (isSubmodule(hunks)) return null
  if (PICTURE.test(file.path) || DRAWING.test(file.path)) return file.status === 'renamed' && hunks.length === 0 && file.without === null ? 'renamed' : null
  if (file.isGenerated) return 'generated'
  const why = nothingIn({ ...file, additions: file.additions ?? 1, deletions: file.deletions ?? 0 }, hunks)
  if (why === 'lock' || why === 'generated' || why === 'binary' || why === 'renamed') return why
  if (why === 'none_new' || (why === null && onlySpaces(file.path, hunks))) return SPACES_MATTER.test(file.path) ? null : 'spaces'
  return null
}

const isMoved = (hunks: readonly Hunk[]): boolean => {
  const changed = hunks.flatMap((h) => h.lines).filter((l) => l.sign !== ' ' && plainLine(l.text) !== '')
  return changed.length > 0 && changed.every((l) => l.moved)
}

/**
 * A fingerprint of what changed in a file, without the numbers of its lines, so that a commit elsewhere leaves it as it was. Where the host shows no
 * difference it is the content that the host names, or else the commit: then the file counts as another one after each commit.
 */
function digestOf(file: FileToRead, hunks: readonly Hunk[], head: string): string {
  const hash = createHash('sha256').update(`${file.status}\0${file.previousPath ?? ''}\0`)
  if (file.patch === null) {
    if (file.without !== null) hash.update(file.blob ?? head)
  } else for (const h of hunks) for (const l of h.lines) hash.update(l.sign).update(l.text).update('\n')
  return hash.digest('base64url').slice(0, 22)
}

export function readChanges(files: readonly FileToRead[], head: string): ReadChange[] {
  const parsed = files.map((file) => ({ file, hunks: file.patch === null ? [] : parsePatch(file.patch) }))
  markMoved(parsed)
  return parsed.map(({ file, hunks }) => ({ ...file, hunks, quiet: quietOf(file, hunks), isMoved: isMoved(hunks), isPicture: PICTURE.test(file.path), digest: digestOf(file, hunks, head) }))
}

const kindOf = (f: ReadChange): PullRequestGroupKind => {
  if (f.quiet) return 'quiet'
  if (f.isPicture || DRAWING.test(f.path)) return 'pictures'
  if (TEST.test(f.path)) return 'tests'
  if (DATA.test(f.path) && !/\.(?:tsx|jsx|css|scss|html?)$/i.test(f.path)) return 'data'
  if (WORDS.test(f.path)) return 'words'
  if (CODE.test(f.path) && !RUNS_THINGS.test(f.path)) return 'code'
  return /\.(?:html?|css|scss|less|sass|vue|svelte|astro|hbs|ejs|twig|erb|liquid|xaml)$/i.test(f.path) ? 'code' : 'settings'
}

const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** The folders of code, put together until there are few enough: the deepest first. */
function codeFolders(paths: readonly string[]): Map<string, string> {
  const of = new Map(paths.map((path) => [path, folderOf(path)]))
  for (;;) {
    const folders = new Set(of.values())
    if (folders.size <= CODE_GROUPS) return of
    const deepest = Math.max(...[...folders].map((f) => (f === '' ? 0 : f.split('/').length)))
    if (deepest <= 1) return new Map(paths.map((path) => [path, '']))
    for (const [path, folder] of of) if (folder.split('/').length === deepest) of.set(path, folderOf(folder))
  }
}

const IMPORT = /\b(?:import|from|require|include|use|using|extends|@import)\b|#include/
/** What a line of code names in quotes, brackets or after `import`: `./orders.ts`, `app.orders`, `shop/orders`. */
const NAMED = /["'`<]([^"'`<>\s]{2,200})["'`>]|\b(?:import|from|use|using|include|extends)\s+([\w.:/\\-]{2,200})/g

/** For each file which of the others it names in what is shown of it. */
function usesOf(files: readonly ReadChange[]): Array<Set<number>> {
  const byName = new Map<string, number[]>()
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').toLowerCase()
  for (const [i, f] of files.entries()) {
    if (f.quiet || f.isPicture) continue
    const name = nameOf(f.path)
    // the folder stands for its index
    const known = /^(?:index|mod|__init__|main)$/.test(name) ? nameOf(folderOf(f.path)) : name
    if (known.length > 1) byName.set(known, [...(byName.get(known) ?? []), i])
  }
  /** The one file that is meant; of several with that name the one in the folder that is named too, and otherwise none. */
  const meant = (said: string, from: number): number | null => {
    const parts = said.replace(/\.(?:[cm]?[jt]sx?|py|rb|php|java|kt|go|rs|cs|h|hpp|vue|svelte|scss|css)$/i, '').toLowerCase().split(/[/\\.:]+/).filter(Boolean)
    const found = (byName.get(parts.at(-1) ?? '') ?? []).filter((i) => i !== from)
    if (found.length <= 1) return found[0] ?? null
    const near = parts.length > 1 ? found.filter((i) => nameOf(folderOf(files[i]!.path)) === parts.at(-2)) : found.filter((i) => folderOf(files[i]!.path) === folderOf(files[from]!.path))
    return near.length === 1 ? near[0]! : null
  }
  return files.map((f, i) => {
    const uses = new Set<number>()
    for (const l of f.hunks.flatMap((h) => h.lines)) {
      if (l.sign === '-' || l.text.length > 1_000 || !IMPORT.test(l.text)) continue
      for (const m of l.text.matchAll(NAMED)) {
        const found = meant((m[1] ?? m[2])!, i)
        if (found !== null) uses.add(found)
      }
    }
    return uses
  })
}

/** Those that nothing else here needs come last: each one stands behind what it uses. `first` decides where nothing else does, and in a circle. */
function inOrder(places: readonly number[], uses: (place: number) => Iterable<number>, first: (a: number, b: number) => number): number[] {
  const own = new Set(places)
  const state = new Map<number, 'open' | 'done'>()
  const out: number[] = []
  const sorted = [...places].sort(first)
  for (const start of sorted) {
    // without recursion: a chain of a thousand files is allowed
    const stack = [start]
    while (stack.length > 0) {
      const at = stack.at(-1)!
      if (state.get(at) === 'done') {
        stack.pop()
        continue
      }
      if (!state.has(at)) {
        state.set(at, 'open')
        for (const next of [...uses(at)].filter((n) => own.has(n) && !state.has(n)).sort(first).reverse()) stack.push(next)
        if (stack.at(-1) !== at) continue
      }
      stack.pop()
      state.set(at, 'done')
      out.push(at)
    }
  }
  return out
}

const KINDS: readonly PullRequestGroupKind[] = ['data', 'code', 'settings', 'pictures', 'words', 'tests', 'quiet']

/** Each file is in one group. */
export function groupsOf(files: readonly ReadChange[]): ChangeGroup[] {
  const uses = usesOf(files)
  const weight = files.map((f) => weightOf(f.path, (f.additions ?? 0) + (f.deletions ?? 0)))
  const byPath = (a: number, b: number) => (files[a]!.path < files[b]!.path ? -1 : 1)
  const heavy = (a: number, b: number) => weight[b]! - weight[a]! || byPath(a, b)
  const kinds = files.map(kindOf)
  const folders = codeFolders(files.filter((_, i) => kinds[i] === 'code').map((f) => f.path))
  const groups: ChangeGroup[] = []
  for (const kind of KINDS) {
    const own = files.flatMap((_, i) => (kinds[i] === kind ? [i] : []))
    if (own.length === 0) continue
    if (kind !== 'code') {
      groups.push({ kind, folder: null, files: kind === 'data' || kind === 'tests' ? inOrder(own, (i) => uses[i]!, byPath) : own.sort(byPath) })
      continue
    }
    const names = [...new Set(own.map((i) => folders.get(files[i]!.path)!))]
    const members = names.map((name) => own.filter((i) => folders.get(files[i]!.path) === name))
    const at = new Map(members.flatMap((list, g) => list.map((i): [number, number] => [i, g])))
    const usesGroup = (g: number) => new Set(members[g]!.flatMap((i) => [...uses[i]!].flatMap((u) => (at.has(u) && at.get(u) !== g ? [at.get(u)!] : []))))
    const total = members.map((list) => Math.max(...list.map((i) => weight[i]!)))
    for (const g of inOrder(names.map((_, i) => i), usesGroup, (a, b) => total[b]! - total[a]! || (names[a]! < names[b]! ? -1 : 1))) {
      groups.push({ kind, folder: names[g] || null, files: inOrder(members[g]!, (i) => uses[i]!, heavy) })
    }
  }
  return groups
}
