/** What a package is read for (STU-2, STU-7). Pure: it runs on a thread of its own (`worker.ts`), or at once for a small text (`index.ts`). */
import { unreadableBecause, valueOfFile, type FileProblem } from '@nexgile/agent-spec/files'
import { joinPackages, type JoinedPackage } from '@nexgile/agent-spec/merge'
import { compareVersions, type Compared, type ComparisonTask } from '../comparison/compare.ts'

export type Texts = Array<[path: string, content: string]>

export type ReadingTask =
  /** Why nobody could read these files. */
  | { task: 'problems'; files: Texts }
  /** What each of these files says; null for one that nobody can read. */
  | { task: 'values'; files: Texts }
  /** Two changes of the same files in one. */
  | { task: 'join'; base: Texts; theirs: Texts; mine: Texts }
  /** What is different between two versions (STU-7). */
  | ({ task: 'compare' } & ComparisonTask)

export type ReadingResult<T extends ReadingTask> = T extends { task: 'problems' } ? FileProblem[] : T extends { task: 'values' } ? unknown[] : T extends { task: 'join' } ? JoinedPackage : Compared

const encoder = new TextEncoder()

export function runReading<T extends ReadingTask>(task: T): ReadingResult<T>
export function runReading(task: ReadingTask): FileProblem[] | unknown[] | JoinedPackage | Compared {
  switch (task.task) {
    case 'problems':
      return task.files.flatMap(([path, content]) => unreadableBecause(path, encoder.encode(content)))
    case 'values':
      return task.files.map(([path, content]) => valueOfFile(path, encoder.encode(content)) ?? null)
    case 'join':
      return joinPackages(new Map(task.base), new Map(task.theirs), new Map(task.mine))
    case 'compare':
      return compareVersions(task)
  }
}
