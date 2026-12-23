/**
 * RPO-10 (#984): what differs between two commits of a clone, for a comparison of two releases (`codeRelease:compare`).
 *
 * The list of files comes from the two trees, so it does not depend on the Git host or on how many files differ. A folder
 * with more than 300 of them is answered as its folders with their numbers, and the agent goes on in one of them. The
 * differences of a file have the number of each line in its own release, so that a sentence can link to it. What an
 * ignore file hides from the agent, and files that may hold secrets, are counted and never named.
 */
import { CODE_RELEASE_LIMITS, type CodeReleaseArea, type CodeReleaseChangedFile, type CodeReleaseCompareResult } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { CodeIndexGit } from '@nexgile/server-core/services/code-index'

const TIMEOUT_MS = 20_000
const LIST_MAX_BYTES = 32 * 1024 * 1024
/** One file's patch; a longer one is cut. */
const PATCH_MAX_BYTES = 1024 * 1024
/** Between commits, with what is renamed, without anything that a repository's settings could start; no submodules. */
const DIFF = ['diff-tree', '-r', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'] as const

export interface CompareInput {
  /** The clone, and two commits that it has. */
  clone: string
  from: string
  to: string
  area: string
  paths: readonly string[]
  /** Whether the agent may see a file, by its path in the repository. */
  mayRead: (path: string) => boolean
  git: CodeIndexGit
}

/** The files that differ, by path; null when Git did not list them. */
async function changedFiles({ clone, from, to, git }: CompareInput): Promise<CodeReleaseChangedFile[] | null> {
  const list = (what: string) => git(['--literal-pathspecs', '-C', clone, ...DIFF, '-z', what, from, to], { timeoutMs: TIMEOUT_MS, maxStdoutBytes: LIST_MAX_BYTES })
  const [names, numbers] = await Promise.all([list('--name-status'), list('--numstat')])
  if (names.code !== 0 || names.cut || numbers.code !== 0 || numbers.cut) return null

  const lines = new Map<string, { added: number | null; removed: number | null }>()
  const counted = numbers.stdout.split('\0')
  for (let i = 0; i < counted.length; i++) {
    const [, added, removed, path] = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(counted[i]!) ?? []
    if (path === undefined) continue
    const number = (v: string) => (v === '-' ? null : Number(v))
    // One that was renamed has no path here: its old and its new one follow
    lines.set(path || counted[i += 2]!, { added: number(added!), removed: number(removed!) })
  }

  const files: CodeReleaseChangedFile[] = []
  const named = names.stdout.split('\0')
  for (let i = 0; i + 1 < named.length; i++) {
    const status = named[i]!
    const was = named[++i]!
    const renamed = /^[RC]/.test(status)
    const path = renamed ? named[++i]! : was
    files.push({
      path,
      change: status === 'A' ? 'added' : status === 'D' ? 'removed' : status.startsWith('R') ? 'renamed' : status.startsWith('C') ? 'added' : 'changed',
      ...(status.startsWith('R') ? { was } : {}),
      ...(lines.get(path) ?? { added: null, removed: null }),
    })
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

function count(folder: string, files: readonly CodeReleaseChangedFile[]): CodeReleaseArea {
  const area: CodeReleaseArea = { folder, files: files.length, added: 0, removed: 0, changed: 0, renamed: 0 }
  for (const file of files) area[file.change]++
  return area
}

/**
 * `files` as they are listed: all of them, or with more than `comparedFiles` those directly in the folder they share, and
 * the folders of that one with their numbers.
 */
export function filesAndAreas(files: readonly CodeReleaseChangedFile[], max: number = CODE_RELEASE_LIMITS.comparedFiles): Pick<CodeReleaseCompareResult, 'files' | 'areas'> {
  if (files.length <= max) return { files: [...files], areas: [] }
  // `files` is sorted, so what the first and the last path share is in all of them
  const [first, last] = [files[0]!.path.split('/'), files.at(-1)!.path.split('/')]
  let depth = 0
  while (depth < first.length - 1 && depth < last.length - 1 && first[depth] === last[depth]) depth++
  const direct: CodeReleaseChangedFile[] = []
  const below = new Map<string, CodeReleaseChangedFile[]>()
  for (const file of files) {
    const parts = file.path.split('/')
    if (parts.length === depth + 1) {
      direct.push(file)
      continue
    }
    const folder = parts.slice(0, depth + 1).join('/')
    const its = below.get(folder)
    if (its) its.push(file)
    else below.set(folder, [file])
  }
  return { files: direct.slice(0, max), areas: [...below].map(([folder, its]) => count(folder, its)) }
}

/**
 * A patch of one file as the agent reads it: each line with its number in the old and in the new file, `-` for one that
 * went and `+` for one that came; `…` between passages that are apart.
 */
export function numberedPatch(patch: string): string {
  const out: string[] = []
  let [old, now] = [0, 0]
  let inside = false
  const line = (a: number | null, b: number | null, sign: string, text: string) => out.push(`${a === null ? '     ' : String(a).padStart(5)} ${b === null ? '     ' : String(b).padStart(5)} ${sign} ${text}`)
  for (const text of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) {
      if (inside) out.push('  …')
      ;[old, now, inside] = [Number(hunk[1]), Number(hunk[2]), true]
    } else if (inside) {
      if (text.startsWith('-')) line(old++, null, '-', text.slice(1))
      else if (text.startsWith('+')) line(null, now++, '+', text.slice(1))
      else if (text.startsWith(' ')) line(old++, now++, ' ', text.slice(1))
    }
  }
  return out.join('\n')
}

export async function compareCommits(input: CompareInput): Promise<CodeReleaseCompareResult> {
  const { clone, from, to, area, paths, mayRead, git } = input
  const none = { files: [], areas: [], total: count(area, []), hidden: 0, differences: [] }
  const all = await changedFiles(input)
  if (!all) return { state: 'failed', from, to, ...none }
  const isBelow = (path: string | undefined) => path !== undefined && (area === '' || path === area || path.startsWith(`${area}/`))
  const here = all.filter(f => isBelow(f.path) || isBelow(f.was))
  const shown = here.filter(f => mayRead(f.path) && (f.was === undefined || mayRead(f.was)))

  const differences: CodeReleaseCompareResult['differences'] = []
  let left: number = CODE_RELEASE_LIMITS.differencesChars
  for (const wanted of paths) {
    const file = all.find(f => f.path === wanted) ?? all.find(f => f.was === wanted)
    if (!file || left <= 0 || !mayRead(file.path) || (file.was !== undefined && !mayRead(file.was))) continue
    const run = await git(['--literal-pathspecs', '-C', clone, ...DIFF, '-p', '-U3', '--no-color', from, to, '--', file.path, ...(file.was ? [file.was] : [])], { timeoutMs: TIMEOUT_MS, maxStdoutBytes: PATCH_MAX_BYTES })
    if (run.code !== 0 && !run.cut) continue
    const text = redactSecretsInText(numberedPatch(run.stdout))
    const max = Math.min(left, CODE_RELEASE_LIMITS.differenceChars)
    const cut = run.cut || text.length > max
    const end = text.lastIndexOf('\n', max)
    differences.push({ path: file.path, text: text.length > max ? text.slice(0, end > 0 ? end : max) : text, cut })
    left -= Math.min(text.length, max)
  }
  return { state: 'compared', from, to, ...filesAndAreas(shown), total: count(area, shown), hidden: here.length - shown.length, differences }
}
