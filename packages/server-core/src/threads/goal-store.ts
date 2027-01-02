/**
 * AUT-7: the goal of a workstream on the disk (`@nexgile/shared/threads/goals`): `goal.json` beside its threads, each write whole or not at all.
 * A goal that is over makes room for the next one: its file is kept as `goal-<id>.json`.
 *
 * A file that cannot be read, or that a newer version wrote, is refused and never written over.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { getProjectThreadsPath } from '@nexgile/shared/threads'
import { GOAL_FILE_VERSION, GOAL_LIMITS, goalFileSchema, type GoalFile } from '@nexgile/shared/threads/goals'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { noteBrokenFile } from '@nexgile/shared/utils/broken-files'

export const GOAL_FILE = 'goal.json'
const PAST = /^goal-([\w-]+)\.json$/

export class GoalFileError extends Error {}

export const goalPath = (root: string, slug: string): string => join(getProjectThreadsPath(root, slug), GOAL_FILE)

/** Read again only when it changed: the page and the heartbeat of a runner ask often. */
const cache = new Map<string, { stamp: string; file: GoalFile }>()

/** The goal as it stands; null: the workstream has none. The answer belongs to everybody: change a copy (`updateGoal`). */
export function readGoal(root: string, slug: string): GoalFile | null {
  const path = goalPath(root, slug)
  let stamp: string
  try {
    const { mtimeMs, size, ino } = statSync(path)
    stamp = `${mtimeMs}:${size}:${ino}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    cache.delete(path)
    return null
  }
  const known = cache.get(path)
  if (known?.stamp === stamp) return known.file
  const file = parse(path)
  cache.set(path, { stamp, file })
  return file
}

function parse(path: string): GoalFile {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) noteBrokenFile(path)
    throw new GoalFileError('The file of this goal cannot be read.')
  }
  const version = (data as { version?: unknown } | null)?.version
  if (typeof version === 'number' && version > GOAL_FILE_VERSION) throw new GoalFileError('A newer version of the app wrote this goal.')
  const read = goalFileSchema.safeParse(data)
  if (!read.success) {
    noteBrokenFile(path)
    throw new GoalFileError(`The file of this goal cannot be read (${read.error.issues[0]?.path.join('.') || 'its shape'}).`)
  }
  return read.data
}

function write(root: string, slug: string, file: GoalFile, path = goalPath(root, slug)): GoalFile {
  const valid = goalFileSchema.parse({
    ...file,
    values: file.values.slice(-GOAL_LIMITS.values),
    rounds: file.rounds.slice(-GOAL_LIMITS.rounds),
    tries: file.tries.slice(-GOAL_LIMITS.tries),
  })
  mkdirSync(getProjectThreadsPath(root, slug), { recursive: true })
  atomicWriteFileSync(path, `${JSON.stringify(valid, null, 1)}\n`)
  return valid
}

/** A new goal. One that is over makes room for it; another one that still goes on must be ended first. */
export function writeNewGoal(root: string, slug: string, file: GoalFile): GoalFile {
  const before = readGoal(root, slug)
  if (before && before.goal.state !== 'over') throw new GoalFileError('This workstream has a goal already.')
  if (before) renameSync(goalPath(root, slug), pastPath(root, slug, before.goal.id))
  return write(root, slug, file)
}

const pastPath = (root: string, slug: string, goalId: string): string => join(getProjectThreadsPath(root, slug), `goal-${goalId.replace(/[^\w-]/g, '')}.json`)

/** The goal with this id: the one of the workstream, or one that gave way to it. Its last threads may still work. */
export function readGoalOf(root: string, slug: string, goalId: string): GoalFile | null {
  const now = readGoal(root, slug)
  if (now?.goal.id === goalId) return now
  const path = pastPath(root, slug, goalId)
  return existsSync(path) ? parse(path) : null
}

/** Changes the goal with this id, all in one step of the program; null: there is none. */
export function updateGoal(root: string, slug: string, goalId: string, change: (file: GoalFile) => void): GoalFile | null {
  const file = readGoalOf(root, slug, goalId)
  if (!file) return null
  const draft = structuredClone(file)
  change(draft)
  return write(root, slug, draft, readGoal(root, slug)?.goal.id === goalId ? goalPath(root, slug) : pastPath(root, slug, goalId))
}

/** The goals that are over and gave way to another one, the newest first. */
export function pastGoals(root: string, slug: string): GoalFile[] {
  const dir = getProjectThreadsPath(root, slug)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(name => PAST.test(name))
    .flatMap(name => {
      try {
        return [parse(join(dir, name))]
      } catch {
        return []
      }
    })
    .sort((a, b) => b.goal.setAt.localeCompare(a.goal.setAt))
}
