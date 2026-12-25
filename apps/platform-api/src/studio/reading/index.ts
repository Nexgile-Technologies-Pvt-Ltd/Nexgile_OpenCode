/**
 * Reads the files of packages for Studio's services (STU-2). A person's save is a few kilobytes and is read at once. More goes to worker
 * threads in parts, and a part that takes too long is stopped: 1 MB of YAML takes about a second, a whole package of 20 MB up to 20.
 */
import type { FileProblem } from '@nexgile/agent-spec/files'
import type { Conflict, JoinedPackage, TextFiles } from '@nexgile/agent-spec/merge'
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type ThreadRunner } from '../../specs/checks/runner.ts'
import type { Proposed, ProposeTask } from '../assistant/propose.ts'
import type { Compared, ComparisonTask } from '../comparison/compare.ts'
import { hasPlace, needPlace } from './places.ts'
import { runReading, type ReadingResult, type ReadingTask, type Texts } from './tasks.ts'

/** So many characters are read at once, in under 30 ms. */
export const READ_AT_ONCE = 64 * 1024
/** Characters of one part, and the longest time for it: ten times what 1 MB of the densest YAML needs. */
const PART = 1024 * 1024
const TIMEOUT_MS = 10_000
/** A comparison reads whole packages. It has threads of its own, so that a save never waits for one. */
const COMPARISON_TIMEOUT_MS = 20_000
const WORKERS = 2
const MAX_QUEUED = 64

export interface ReadingOptions {
  timeoutMs?: number
  createWorker?: () => Worker
}

export interface PackageReading {
  /** Why nobody could read these files, the files in the order in which they came. */
  problems(files: ReadonlyArray<{ path: string; content: string }>): Promise<FileProblem[]>
  /** What each of these files says, in the order in which they came: null for one that nobody can read, or that takes too long. */
  values(files: ReadonlyArray<{ path: string; content: string }>): Promise<unknown[]>
  /** `joinPackages`. Files that take too long to join are places that a person has to decide. */
  join(base: TextFiles, theirs: TextFiles, mine: TextFiles, prefer?: 'mine' | 'theirs'): Promise<JoinedPackage>
  /** What is different between two versions, or null when the packages are too large for it. */
  compare(task: ComparisonTask): Promise<Compared | null>
  /** One archive with all files, without a signature. */
  pack(files: ReadonlyArray<{ path: string; content: string }>): Promise<Uint8Array>
  /** What the assistant proposed, over the newest version and checked, or null when the package is too large for it. */
  propose(task: ProposeTask): Promise<Proposed | null>
  close(): void
}

const size = (texts: Texts): number => texts.reduce((sum, [, content]) => sum + content.length, 0)

/** The files in parts of `PART` characters. A larger file is a part of its own. */
function* partsOf(files: ReadonlyArray<{ path: string; content: string }>): Generator<Texts> {
  for (let start = 0; start < files.length; ) {
    const part: Texts = []
    for (let characters = 0; start < files.length && (part.length === 0 || characters + files[start]!.content.length <= PART); start++) {
      part.push([files[start]!.path, files[start]!.content])
      characters += files[start]!.content.length
    }
    yield part
  }
}

export function createPackageReading(options: ReadingOptions = {}): PackageReading {
  const runner = (timeoutMs: number): ThreadRunner<ReadingTask & { id: number }, unknown> =>
    createThreadRunner({
      timeoutMs: options.timeoutMs ?? timeoutMs,
      maxQueued: MAX_QUEUED,
      workers: WORKERS,
      createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
      mayHoldConnection: hasPlace,
    })
  const saves = runner(TIMEOUT_MS)
  const comparisons = runner(COMPARISON_TIMEOUT_MS)
  /** The result, or null when it took too long. */
  async function run<T extends ReadingTask>(task: T, characters: number, threads = saves): Promise<ReadingResult<T> | null> {
    if (characters <= READ_AT_ONCE) return runReading(task)
    try {
      return (await threads.run(task)) as ReadingResult<T>
    } catch (error) {
      if (error instanceof ChecksStopped) return null
      if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', 'The files could not be read just now. Try again in a moment.', { details: { reason: 'reading_unavailable', retryAfterSeconds: 2 }, headers: { 'Retry-After': '2' } })
      throw error
    }
  }

  return {
    async problems(files) {
      const problems: FileProblem[] = []
      for (const part of partsOf(files)) {
        const found = await run({ task: 'problems', files: part }, size(part))
        problems.push(...(found ?? part.map(([file]): FileProblem => ({ file, path: [], code: 'too_large', message: 'Reading this file takes too long. Make it smaller, or move a part into a file of its own.' }))))
      }
      return problems
    },
    async values(files) {
      const values: unknown[] = []
      for (const part of partsOf(files)) values.push(...((await run({ task: 'values', files: part }, size(part))) ?? part.map(() => null)))
      return values
    },
    async join(base, theirs, mine, prefer) {
      const task = { task: 'join' as const, base: [...base], theirs: [...theirs], mine: [...mine], ...(prefer && { prefer }) }
      const joined = await run(task, size(task.base) + size(task.theirs) + size(task.mine))
      return joined ?? { kind: 'conflict', conflicts: [...new Set([...theirs.keys(), ...mine.keys()])].sort().map((file): Conflict => ({ file, path: [], what: 'file' })) }
    },
    compare(task) {
      const past = task.histories.reduce((sum, { start, steps }) => sum + (start?.length ?? 0) + steps.reduce((sum, { content }) => sum + (content?.length ?? 0), 0), 0)
      return run({ task: 'compare', ...task }, size(task.before ?? []) + size(task.after) + past, comparisons)
    },
    async pack(files) {
      const texts = files.map(({ path, content }): [string, string] => [path, content])
      const packed = await run({ task: 'pack', files: texts }, size(texts), comparisons)
      if (!packed) throw new ApiError('unavailable', 'This package could not be packed. Try again in a moment.', { details: { reason: 'packing_unavailable' } })
      return packed
    },
    propose(task) {
      const changed = [...task.draft, ...task.changes].reduce((sum, [, content]) => sum + (content?.length ?? 0), 0)
      return run({ task: 'propose', ...task }, size(task.package) + changed, comparisons)
    },
    close() {
      saves.close()
      comparisons.close()
    },
  }
}

let shared: PackageReading | null = null

/** The threads of this process. They start with the first large file. */
export function packageReading(): PackageReading {
  needPlace()
  shared ??= createPackageReading()
  return shared
}

/** Stops the threads (shutdown and tests). */
export function closePackageReading(): void {
  shared?.close()
  shared = null
}
