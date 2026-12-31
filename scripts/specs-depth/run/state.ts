/**
 * What a run of `bun run specs:depth new|existing|change|page|all` remembers (MSR-2): its folder below `infra/.data`, which
 * step comes next in each part, and what happened until now. It is written after everything that must not be lost, so that
 * a run that was killed goes on where it was (`--from=`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stackPaths } from '../../cloud-dev/paths.ts'
import { isAlive } from '../../oss-harness/meter.ts'
import type { ProductId } from '../material/places.ts'
import { RUN_PARTS, type RunExport, type RunPart } from '../shape.ts'

/** The steps of each part in their order, by the names that `--from=` takes. */
export const STEPS = {
  new: ['load', 'write', 'export'],
  existing: ['load', 'plan', 'write', 'take-over', 'export'],
  change: ['load', 'read', 'take-over', 'export'],
  page: ['load', 'ask', 'export'],
} as const satisfies Record<RunPart, readonly string[]>

/** What is measured is Specs in full depth (#2219), also before it is on for everybody. */
export const SWITCHES: readonly string[] = ['specs.full_depth']

export const PRODUCT_OF: Readonly<Record<RunPart, ProductId>> = { new: 'invoice', existing: 'shop', change: 'invoice', page: 'invoice' }

/** The parts in the words of a person. */
export const TITLES: Readonly<Record<RunPart, string>> = {
  new: 'A new product from a brief',
  existing: 'An existing shop from its code',
  change: 'A meeting changes its limits',
  page: 'One deep page in plain words',
}

/** `stopped`: by a limit or by a person; `failed`: with what a person would have read. */
export type PartEnd = 'finished' | 'stopped' | 'failed'
export type RunRequest = RunExport['requests'][number]
export type RunProblem = RunExport['errors'][number]

export interface PartState {
  state: 'waiting' | 'running' | PartEnd
  why: string | null
  /** The step that comes next; null once the part is finished */
  next: string | null
  project: { id: string; key: string; url: string } | null
  /** The conversation that the part is in, and the long run */
  chatId: string | null
  recoveryId: string | null
  /** WHL-7: the person chose "All features in one go", so a long run writes the product */
  inOneGo?: true
  requests: RunRequest[]
  /** What the agent asked on a card, with what it was told */
  questions: RunExport['questions']
  /** How often each card was answered in this part, by its questions */
  cards: Record<string, number>
  errors: RunProblem[]
  seconds: number
  usd: number
  pages: number
  criteria: number
  /** Suggestions of the meeting that were taken into pages */
  places: number
}

export interface RunState {
  format: 1
  id: string
  commit: string
  model: string
  startedAt: string
  org: { id: string; slug: string } | null
  /** What is switched on for its organisation that not every customer has yet */
  switches: string[]
  budgetUsd: number
  /** What the model of the machine had cost in all when this was written */
  meterUsd?: number
  parts: Partial<Record<RunPart, PartState>>
}

export const newPart = (part: RunPart): PartState => ({ state: 'waiting', why: null, next: STEPS[part][0], project: null, chatId: null, recoveryId: null, requests: [], questions: [], cards: {}, errors: [], seconds: 0, usd: 0, pages: 0, criteria: 0, places: 0 })
export const spentOf = (run: Pick<RunState, 'parts'>): number => Object.values(run.parts).reduce((sum, p) => sum + p.usd, 0)

const FILE = 'run.json'
/** Where the runs of this machine are */
export const runsDirOf = (): string => join(stackPaths().dataDir, 'specs-depth', 'runs')
export const folderOf = (runsDir: string, run: Pick<RunState, 'id'>): string => join(runsDir, run.id)
export const exportOf = (runsDir: string, run: Pick<RunState, 'id'>, part: RunPart): string => join(folderOf(runsDir, run), part)

export function saveRun(runsDir: string, run: RunState): void {
  const file = join(folderOf(runsDir, run), FILE)
  mkdirSync(folderOf(runsDir, run), { recursive: true })
  writeFileSync(`${file}.new`, `${JSON.stringify(run, null, 2)}\n`)
  renameSync(`${file}.new`, file)
}

/** The runs of this machine, the newest first. A folder that a full disk left without its file is none. */
export function runsOf(runsDir: string): RunState[] {
  if (!existsSync(runsDir)) return []
  return readdirSync(runsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .toSorted()
    .toReversed()
    .flatMap((id) => {
      const file = join(runsDir, id, FILE)
      try {
        return [JSON.parse(readFileSync(file, 'utf8')) as RunState]
      } catch {
        return []
      }
    })
}

/** Something that nobody can run, in one sentence. */
export class CannotRun extends Error {}

/** The place where the work goes on: what comes before it is done. */
export interface From {
  part: RunPart
  step: string
}

/** `existing:write`, or `write` when only one part is run, or `existing` for its first step. */
export function parseFrom(text: string, parts: readonly RunPart[]): From {
  const [first, second, ...more] = text.split(':') as [string, ...string[]]
  const named = RUN_PARTS.find((p) => p === first)
  const part = named ?? (parts.length === 1 ? parts[0]! : undefined)
  const step = named ? second : first
  if (!part || more.length > 0 || (!named && second !== undefined)) throw new CannotRun(`--from=${text} names no step: write a part and a step of it, such as existing:write`)
  if (!parts.includes(part)) throw new CannotRun(`--from=${text} is of a part that this command does not run (${parts.join(', ')})`)
  const steps: readonly string[] = STEPS[part]
  if (step !== undefined && !steps.includes(step)) throw new CannotRun(`${part} has no step "${step}": it has ${steps.join(', ')}`)
  return { part, step: step ?? steps[0]! }
}

/** The run to go on with: the newest one that did everything before `from`. */
export function runToGoOn(runs: readonly RunState[], from: From): RunState {
  const steps: readonly string[] = STEPS[from.part]
  const wanted = steps.indexOf(from.step)
  const found = runs.find((run) => {
    const part = run.parts[from.part]
    return wanted === 0 ? run.org !== null : part !== undefined && (part.next === null || steps.indexOf(part.next) >= wanted)
  })
  if (!found) throw new CannotRun(`no run on this machine came as far as ${from.part}:${from.step}: start one without --from`)
  return found
}

const held = new Set<string>()

/** One run at a time on a machine: two would share the model, its budget and the workspaces. Answers what gives the place free. */
export function lockRuns(runsDir: string): () => void {
  mkdirSync(runsDir, { recursive: true })
  const file = join(runsDir, 'lock.json')
  for (let tries = 0; ; tries++) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' })
      held.add(file)
      return () => {
        held.delete(file)
        rmSync(file, { force: true })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const other = readLock(file)
      if (tries > 3 || held.has(file) || (other && isAlive(other.pid) && other.pid !== process.pid)) {
        throw new CannotRun(`another run goes on on this machine since ${other?.at.slice(11, 16) ?? 'a moment ago'} UTC (process ${other?.pid ?? 'unknown'}): wait until it has ended, or stop it with Ctrl+C where it runs`)
      }
      // left behind by a run that was killed
      rmSync(file, { force: true })
    }
  }
}

function readLock(file: string): { pid: number; at: string } | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as { pid: number; at: string }
  } catch {
    return null
  }
}
