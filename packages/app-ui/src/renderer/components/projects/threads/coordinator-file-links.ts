import { resolveMarkdownFilePath, type FileOpenHandler } from '@nexgile/ui'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { ThreadRecord } from '@nexgile/shared/threads/types'

type PlacedThread = Pick<ThreadRecord, 'id' | 'title' | 'workDir' | 'worktree' | 'worktreeRemovedAt' | 'resolvedAt' | 'lastActivityAt'>

/** How many places one click looks in: a project may have hundreds of threads. */
const MAX_PLACES = 16

/**
 * Where a file the coordinator names may be, the likeliest first: the worktree of a thread the words name, the
 * project's folder, then the worktrees of its other threads (open ones first, the latest work first). A thread's new file
 * is in its worktree alone, and a changed one still has its old text in the project's folder.
 */
export function placesOfCoordinatorFile(path: string, words: string, folder: string | null | undefined, threads: Iterable<PlacedThread>): string[] {
  const own = resolveMarkdownFilePath(path, folder)
  if (own === path) return [path] // An address of its own already
  const inThreads = (list: readonly PlacedThread[]) => list.flatMap(th => [th.workDir, th.worktree]).filter(dir => !!dir).map(dir => resolveMarkdownFilePath(path, dir))
  const withWorktree = [...threads]
    .filter(th => th.worktree && !th.worktreeRemovedAt)
    .sort((a, b) => Number(!!a.resolvedAt) - Number(!!b.resolvedAt) || (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '', shownLocale()))
  const named = withWorktree.filter(th => words.includes(th.title) || words.includes(th.id))
  const others = withWorktree.filter(th => !named.includes(th))
  return [...new Set([...inThreads(named), own, ...inThreads(others)])].slice(0, MAX_PLACES)
}

/** Opens the file at the first of its places where there is one; without any, in the project's folder, which says so. */
export function openCoordinatorFile(o: {
  words: string
  folder: string | null | undefined
  threads: Iterable<PlacedThread>
  isThere(path: string): Promise<boolean>
  open: FileOpenHandler
}): FileOpenHandler {
  return (path, click) => {
    const places = placesOfCoordinatorFile(path, o.words, o.folder, o.threads)
    if (places.length === 1) return o.open(places[0]!, click)
    void Promise.all(places.map(place => o.isThere(place).catch(() => false)))
      .then(there => o.open(places[there.indexOf(true)] ?? resolveMarkdownFilePath(path, o.folder), click))
  }
}
