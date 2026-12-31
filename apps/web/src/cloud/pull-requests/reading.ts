/** In what order the files of a pull request are read, what belongs together, and how far somebody is. */
import type { PullRequestExplanation, PullRequestFile, PullRequestFilesAnswer, PullRequestGroupKind } from '@nexgile/platform-client'

export interface Step {
  /** Stays the same while the page is refreshed. */
  id: string
  /** The name that the model gave it; null: `kind` says what it is. */
  name: string | null
  why: string
  kind: PullRequestGroupKind
  folder: string | null
  /** Places in the files of the page. */
  files: number[]
}

type Files = Pick<PullRequestFilesAnswer, 'files' | 'groups'>

/**
 * The steps to read in: the groups of the model first, then what it left out in the groups of the service, and what needs no reading at the end,
 * also when the model names it. Each file is in one step.
 */
export function stepsOf({ files, groups }: Files, explanation: Pick<PullRequestExplanation, 'order'> | null): Step[] {
  const quiet = new Set(groups.filter((group) => group.kind === 'quiet').flatMap((group) => group.files))
  const at = new Map(files.map((file, n) => [file.path, n]))
  const taken = new Set(quiet)
  const steps: Step[] = []
  for (const { name, why, paths } of explanation?.order ?? []) {
    const own = [...new Set(paths.flatMap((path) => at.get(path) ?? []))].filter((n) => !taken.has(n))
    if (own.length === 0) continue
    for (const n of own) taken.add(n)
    steps.push({ id: `told-${steps.length}`, name, why, kind: 'code', folder: null, files: own })
  }
  for (const { kind, folder, files: all } of groups) {
    const own = kind === 'quiet' ? all : all.filter((n) => !taken.has(n))
    if (own.length > 0) steps.push({ id: `${kind}-${folder ?? ''}`, name: null, why: '', kind, folder, files: own })
  }
  return [...steps.filter((step) => step.kind !== 'quiet'), ...steps.filter((step) => step.kind === 'quiet')]
}

export const isStepRead = (step: Step, files: readonly Pick<PullRequestFile, 'isRead'>[]): boolean => step.files.every((n) => files[n]?.isRead)

/** How many of the files that need reading are read. A pull request of nothing but others counts them. */
export function progressOf(files: readonly Pick<PullRequestFile, 'isRead' | 'quiet'>[]): { read: number; all: number } {
  const counted = files.some((file) => file.quiet === null) ? files.filter((file) => file.quiet === null) : files
  return { read: counted.filter((file) => file.isRead).length, all: counted.length }
}

/** The file to go on with: the first one of the order that is not read. */
export const nextToRead = (steps: readonly Step[], files: readonly Pick<PullRequestFile, 'isRead'>[]): number | null =>
  steps.filter((step) => step.kind !== 'quiet').flatMap((step) => step.files).find((n) => files[n] && !files[n].isRead) ?? null

/** Lines of a difference that nobody wants to see at once. */
export const LONG_LINES = 1_500
export const linesOf = ({ additions, deletions }: Pick<PullRequestFile, 'additions' | 'deletions'>): number => (additions ?? 0) + (deletions ?? 0)
/** Whether a file shows its lines before somebody presses: not what is read, what needs no reading, and what is very long. */
export const isOpenAtFirst = (file: PullRequestFile): boolean => !file.isRead && file.quiet === null && linesOf(file) <= LONG_LINES

/** `total.ts` of `src/total.ts`: its folder too where the page has two files of this name. */
export function namesOf(files: readonly Pick<PullRequestFile, 'path'>[]): ReadonlyMap<string, string> {
  const last = (path: string) => path.split('/').at(-1) || path
  const counts = new Map<string, number>()
  for (const { path } of files) counts.set(last(path), (counts.get(last(path)) ?? 0) + 1)
  return new Map(files.map(({ path }) => [path, counts.get(last(path)) === 1 ? last(path) : path.split('/').slice(-2).join('/')]))
}
