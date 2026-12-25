/** What a package is read for (STU-2). Pure: it runs on a thread of its own (`worker.ts`), or at once for a small text (`index.ts`). */
import { unreadableBecause, type FileProblem } from '@nexgile/agent-spec/files'
import { joinPackages, type JoinedPackage } from '@nexgile/agent-spec/merge'

export type Texts = Array<[path: string, content: string]>

export type ReadingTask =
  /** Why nobody could read these files. */
  | { task: 'problems'; files: Texts }
  /** Two changes of the same files in one. */
  | { task: 'join'; base: Texts; theirs: Texts; mine: Texts }

export type ReadingResult<T extends ReadingTask> = T extends { task: 'problems' } ? FileProblem[] : JoinedPackage

const encoder = new TextEncoder()

export function runReading<T extends ReadingTask>(task: T): ReadingResult<T>
export function runReading(task: ReadingTask): FileProblem[] | JoinedPackage {
  switch (task.task) {
    case 'problems':
      return task.files.flatMap(([path, content]) => unreadableBecause(path, encoder.encode(content)))
    case 'join':
      return joinPackages(new Map(task.base), new Map(task.theirs), new Map(task.mine))
  }
}
