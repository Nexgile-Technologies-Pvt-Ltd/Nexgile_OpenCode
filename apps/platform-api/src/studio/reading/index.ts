/**
 * Reads the files of packages for Studio's services (STU-2). A person's save is a few kilobytes and is read at once. More goes to worker
 * threads in parts, and a part that takes too long is stopped: 1 MB of YAML takes about a second. What needs whole packages, such as a
 * comparison, runs in a process of its own (`pool.ts`), so a save never waits for it.
 */
import type { FileProblem } from '@nexgile/agent-spec/files'
import type { Conflict, Decision, JoinedPackage, Single, TextFiles, Words } from '@nexgile/agent-spec/merge'
import type { NewlyNamed } from '@nexgile/agent-spec/notes'
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type RunnerWorker } from '../../specs/checks/runner.ts'
import type { PartSays } from '../agents/parts.ts'
import type { AgentSays } from '../agents/says.ts'
import type { Proposed, ProposeTask } from '../assistant/propose.ts'
import type { Compared, ComparisonTask } from '../comparison/compare.ts'
import type { MapEffect, MapEffectTask, TakenFromMap, TakeFromMapTask } from '../company-map/reading.ts'
import type { FoundEffect, ShelvedTable, ShelveTableTask, TableEffectTask, TakenTable, TakeTableTask } from '../decision-tables/reading.ts'
import type { SavedAsFile, SaveAsFileTask } from '../projects/as-file.ts'
import type { KeepApprovalsTask } from '../programs/keep-approvals.ts'
import type { Received, ReceiveTask } from '../programs/receive.ts'
import type { LookedForOthers, LookForOthersTask } from '../given/check.ts'
import type { ReadValuesTable } from '../registry/values-table.ts'
import type { Shelved, ShelveTask } from '../store/shelve.ts'
import type { LetRead, LetReadTask } from '../texts/let-read.ts'
import type { Differences, DifferencesTask, SaidTask } from '../promotions/said.ts'
import type { FoundSettings, KeepSinglesTask, KeptSingles, PutSingleTask, SettingsTask, SingleSaid, SinglesTask } from '../ways/reading.ts'
import { hasPlace, needPlace } from './places.ts'
import { closePackageProcesses, packageProcesses, type PackageProcesses } from './pool.ts'
import { runReading, type ReadingResult, type ReadingTask, type Texts } from './tasks.ts'

/** So many characters are read at once, in under 30 ms. */
export const READ_AT_ONCE = 64 * 1024
/** Characters of one part, and the longest time for it: ten times what 1 MB of the densest YAML needs. */
const PART = 1024 * 1024
/** Three versions of files are joined as a whole. With more characters than this together they are not joined on a thread of the service. */
const JOINED_HERE = 3 * PART
const TIMEOUT_MS = 10_000
const WORKERS = 2
const MAX_QUEUED = 64

export interface ReadingOptions {
  timeoutMs?: number
  createWorker?: () => RunnerWorker
  /** For what needs whole packages. */
  processes?: () => PackageProcesses
}

export interface PackageReading {
  /** Why nobody could read these files, the files in the order in which they came. */
  problems(files: ReadonlyArray<{ path: string; content: string }>): Promise<FileProblem[]>
  /** What each of these files says, in the order in which they came: null for one that nobody can read, or that takes too long. */
  values(files: ReadonlyArray<{ path: string; content: string }>): Promise<unknown[]>
  /** What the list of agents says about each of these files. Undefined for one that took too long this time. */
  agents(files: ReadonlyArray<{ path: string; content: string }>): Promise<Array<AgentSays | null | undefined>>
  /** The same of workflows, reads and actions: what they say about agents (BLD-3). */
  parts(files: ReadonlyArray<{ path: string; content: string }>): Promise<Array<PartSays | null | undefined>>
  /** The rows of a file with notes about agents, or why there are none (BLD-3). Null when it takes too long. */
  valuesTable(content: Uint8Array): Promise<ReadValuesTable | null>
  /** What each of these templates of Word, Excel or PowerPoint needs, in words. Null for a file that is none, and for one that took too long. */
  templates(files: ReadonlyArray<{ path: string; content: string }>): Promise<Array<string | null>>
  /** `joinPackages`. Files that take too long to join are places that a person has to decide. */
  join(base: TextFiles, theirs: TextFiles, mine: TextFiles, prefer?: Words | readonly Decision[]): Promise<JoinedPackage>
  /** What is different between two versions, or null when the packages are too large for it. */
  compare(task: ComparisonTask): Promise<Compared | null>
  /** One archive with all files, without a signature. */
  pack(files: ReadonlyArray<{ path: string; content: string }>): Promise<Uint8Array>
  /** A project as one file for a person, or where something stands in it that looks like a key. Null when the package is too large for it. */
  asFile(task: SaveAsFileTask): Promise<SavedAsFile | null>
  /** What the assistant proposed, over the newest version and checked, or null when the package is too large for it. */
  propose(task: ProposeTask): Promise<Proposed | null>
  /** What somebody puts in the app store, or why it cannot be there. Null when the package is too large for it. */
  shelve(task: ShelveTask): Promise<Shelved | null>
  /** The same for what goes to other organisations (LIB-4). */
  lookBeforeGiving(task: LookForOthersTask): Promise<LookedForOthers | null>
  /** The package in an archive that a program sent, checked (OPN-1). */
  receive(task: ReceiveTask): Promise<Received>
  /** Whether the check finds no mistake in a whole package. False when it takes too long: then nobody knows. */
  isSound(files: Texts): Promise<boolean>
  /** The people whom these notes name now and did not name before. Nobody when that takes too long. */
  named(task: { before: Texts; after: Texts }): Promise<NewlyNamed[]>
  /** The files that have the words which somebody approved, each with its approval (OPN-1). One that takes too long is not among them. */
  keepApprovals(task: KeepApprovalsTask): Promise<Texts>
  /** The files of agents in which each of them reads a skill from now on. */
  letRead(task: LetReadTask): Promise<LetRead>
  /** The table of a project as a version of the library, or why it cannot be one (FLW-4). Null when that takes too long, as with the next two. */
  shelveTable(task: ShelveTableTask): Promise<ShelvedTable | null>
  /** The file with which a project takes a version of the library. */
  takeTable(task: TakeTableTask): Promise<TakenTable | null>
  /** What that would change there. */
  tableEffect(task: TableEffectTask): Promise<FoundEffect | null>
  /** The files of a project with entries of the company map (CMP-5), and what they would change there. Null when that takes too long. */
  takeFromMap(task: TakeFromMapTask): Promise<TakenFromMap | null>
  mapEffect(task: MapEffectTask): Promise<MapEffect | null>
  /** What stands at these places of each file (BLD-9). Null: there is no single value, or the file takes too long. */
  singles(task: SinglesTask): Promise<SingleSaid[][]>
  /** What can be a value of a step. Null when the package is too large for it. */
  settings(task: SettingsTask): Promise<FoundSettings | null>
  /** The file with another value at this place. Null when there is none, or the file takes too long. */
  putSingle(task: PutSingleTask): Promise<string | null>
  /** Files with the values that others have at some places. */
  keepSingles(task: KeepSinglesTask): Promise<KeptSingles[]>
  /** `differencesOf` and `saidIn` of ../promotions/said.ts. Null: it took too long. */
  differences(task: DifferencesTask): Promise<Differences | null>
  said(task: SaidTask): Promise<Array<Array<Single | undefined>> | null>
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

export function createPackageReading({ timeoutMs = TIMEOUT_MS, createWorker = () => new Worker(new URL('./worker.ts', import.meta.url).href), processes = packageProcesses }: ReadingOptions = {}): PackageReading {
  const threads = createThreadRunner<ReadingTask & { id: number }, unknown>({ timeoutMs, maxQueued: MAX_QUEUED, workers: WORKERS, createWorker, mayHoldConnection: hasPlace })
  /** The result, or null when it took too long. */
  async function run<T extends ReadingTask>(task: T, characters: number, where: 'thread' | 'process' = 'thread'): Promise<ReadingResult<T> | null> {
    if (characters <= READ_AT_ONCE) return runReading(task)
    try {
      return (await (where === 'thread' ? threads.run(task) : processes().run({ of: 'reading', ...task }))) as ReadingResult<T>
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
    async agents(files) {
      const parts = await Promise.all([...partsOf(files)].map(async (part) => (await run({ task: 'agents', files: part }, size(part))) ?? part.map(() => undefined)))
      return parts.flat()
    },
    async parts(files) {
      const parts = await Promise.all([...partsOf(files)].map(async (part) => (await run({ task: 'parts', files: part }, size(part))) ?? part.map(() => undefined)))
      return parts.flat()
    },
    // never on the thread of the service, however small it is: nobody knows yet what comes out of a packed file
    valuesTable: (content) => run({ task: 'valuesTable', content }, READ_AT_ONCE + 1, 'process'),
    async templates(files) {
      const words: Array<string | null> = []
      // each for itself: one that takes too long is not the end of the others
      for (const { path, content } of files) words.push(...((await run({ task: 'templates', files: [[path, content]] }, READ_AT_ONCE + 1)) ?? [null]))
      return words
    },
    async join(base, theirs, mine, prefer) {
      const task = { task: 'join' as const, base: [...base], theirs: [...theirs], mine: [...mine], ...(prefer && { prefer }) }
      const characters = size(task.base) + size(task.theirs) + size(task.mine)
      const joined = await run(task, characters, characters <= JOINED_HERE ? 'thread' : 'process')
      return joined ?? { kind: 'conflict', conflicts: [...new Set([...theirs.keys(), ...mine.keys()])].sort().map((file): Conflict => ({ file, path: [], what: 'file' })) }
    },
    compare(task) {
      const past = task.histories.reduce((sum, { start, steps }) => sum + (start?.length ?? 0) + steps.reduce((sum, { content }) => sum + (content?.length ?? 0), 0), 0)
      return run({ task: 'compare', ...task }, size(task.before ?? []) + size(task.after) + past, 'process')
    },
    async pack(files) {
      const texts = files.map(({ path, content }): [string, string] => [path, content])
      const packed = await run({ task: 'pack', files: texts }, size(texts), 'process')
      if (!packed) throw new ApiError('unavailable', 'This package could not be packed. Try again in a moment.', { details: { reason: 'packing_unavailable' } })
      return packed
    },
    async receive(task) {
      // never on the thread of the service, however small it is: nobody knows yet what comes out of it
      const received = await run({ task: 'receive', ...task }, READ_AT_ONCE + 1, 'process')
      if (!received) throw new ApiError('validation_failed', 'Checking this package takes too much time or memory. Make its largest files smaller, or make two packages of it.', { details: { reason: 'too_long' } })
      return received
    },
    isSound: async (files) => (await run({ task: 'isSound', files }, size(files), 'process')) ?? false,
    asFile: (task) => run({ task: 'asFile', ...task }, size(task.files), 'process'),
    propose(task) {
      const changed = [...task.draft, ...task.changes].reduce((sum, [, content]) => sum + (content?.length ?? 0), 0)
      return run({ task: 'propose', ...task }, size(task.package) + changed, 'process')
    },
    shelve: (task) => run({ task: 'shelve', ...task }, size(task.files), 'process'),
    lookBeforeGiving: (task) => run({ task: 'lookBeforeGiving', ...task }, size(task.files), 'process'),
    named: async (task) => (await run({ task: 'named', ...task }, size(task.before) + size(task.after))) ?? [],
    async keepApprovals({ files, approved }) {
      const known = new Set(approved.map(({ path }) => path))
      const kept: Texts = []
      for (const part of partsOf(files.flatMap(([path, content]) => (known.has(path) ? [{ path, content }] : [])))) {
        const inPart = new Set(part.map(([path]) => path))
        kept.push(...((await run({ task: 'keepApprovals', files: part, approved: approved.filter(({ path }) => inPart.has(path)) }, size(part))) ?? []))
      }
      return kept
    },
    async letRead({ files, skill, always, hasFiles }) {
      const answer: LetRead = { files: [], broken: [], full: [] }
      for (const part of partsOf(files.map(([path, content]) => ({ path, content })))) {
        const read = (await run({ task: 'letRead', files: part, skill, ...(always && { always }), ...(hasFiles && { hasFiles }) }, size(part))) ?? { files: [], broken: part.map(([path]) => path), full: [] }
        answer.files.push(...read.files)
        answer.broken.push(...read.broken)
        answer.full.push(...read.full)
      }
      return answer
    },
    shelveTable: (task) => run({ task: 'shelveTable', ...task }, task.content.length + (task.newest?.length ?? 0)),
    takeTable: (task) => run({ task: 'takeTable', ...task }, task.newest.length + (task.here?.length ?? 0) + (task.old?.length ?? 0)),
    // the check of a whole package, two times
    tableEffect: (task) => run({ task: 'tableEffect', ...task }, READ_AT_ONCE + 1, 'process'),
    takeFromMap: (task) => run({ task: 'takeFromMap', ...task }, size(task.files) + task.entries.length * 2_000, 'process'),
    // never on the thread of the service: it checks the whole package two times, and works numbers out
    mapEffect: async (task) => await run({ task: 'mapEffect', ...task }, READ_AT_ONCE + 1, 'process'),
    async singles({ files }) {
      const said: SingleSaid[][] = []
      // each file for itself: one that takes too long is not the end of the others
      for (const file of files) said.push(...((await run({ task: 'singles', files: [file] }, file.content.length)) ?? [file.places.map(() => null)]))
      return said
    },
    settings: (task) => run({ task: 'settings', ...task }, size(task.files), 'process'),
    putSingle: (task) => run({ task: 'putSingle', ...task }, task.content.length),
    async keepSingles({ files }) {
      const kept: KeptSingles[] = []
      for (const file of files) {
        const next = await run({ task: 'keepSingles', files: [file] }, file.theirs.length + file.mine.length + (file.base?.length ?? 0))
        // without them a value of this step would go in silence
        if (!next) throw new ApiError('unavailable', `The values of the step in "${file.path}" could not be read just now. Try again in a moment.`, { details: { reason: 'reading_unavailable' } })
        kept.push(...next)
      }
      return kept
    },
    differences: (task) => run({ task: 'differences', ...task }, task.after.length + (task.before?.length ?? 0)),
    said: (task) => run({ task: 'said', ...task }, task.contents.reduce((sum, content) => sum + content.length, 0)),
    close: () => threads.close(),
  }
}

let shared: PackageReading | null = null

/** The threads of this process. They start with the first large file. */
export function packageReading(): PackageReading {
  needPlace()
  shared ??= createPackageReading()
  return shared
}

/** Stops the threads, and the processes of all that Studio does with packages (shutdown and tests). */
export function closePackageReading(): void {
  shared?.close()
  shared = null
  closePackageProcesses()
}
