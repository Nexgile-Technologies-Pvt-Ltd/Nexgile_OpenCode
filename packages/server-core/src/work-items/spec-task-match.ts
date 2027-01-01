/**
 * **Start as a spec task** (HND-03, issue #435, step 9): a spec of a matched local project whose `tasks.md` has a
 * task with the detail line `_Item: <KEY>_` (SPC-10's link line) can run that task for the item. Read with
 * `parseTasksMd`; the key is compared without case (`_Item: nex-12_` links NEX-12).
 *
 * The task's statuses move the item: `in_progress` sets In progress, `done` sets In review; `queued` and
 * `not_started` change nothing.
 */
import { existsSync, readdirSync, statSync } from '@nexgile/shared/utils/guarded-fs'
import { join } from 'node:path'
import { getProjectSpecsDir } from '@nexgile/shared/nexgile-project'
import { parseTasksMd, type SpecTask, type SpecTaskStatus } from '@nexgile/shared/specs'
import { readProjectText } from '@nexgile/shared/agent/project-files'

/** `_Item: NEX-12_` (also without the underscores, or as a bullet). */
const ITEM_LINE = /^\s*(?:[-*+]\s+)?_?\s*item\s*:\s*([A-Za-z][A-Za-z0-9]{1,5}-[1-9][0-9]{0,8})\s*_?\s*$/i

/** The item key a task links, upper case, or null. */
export function taskItemKey(task: Pick<SpecTask, 'details'>): string | null {
  for (const line of task.details) {
    const match = ITEM_LINE.exec(line)
    if (match) return match[1]!.toUpperCase()
  }
  return null
}

export interface SpecTaskMatch {
  /** The spec's folder name under `.nexgile/specs/`. */
  specName: string
  taskId: string
  title: string
  status: SpecTaskStatus
  /** The project's folder (the spec run's working directory). */
  workingDirectory: string
  tasksMdPath: string
}

/** The first task of the folder's specs (by spec name, then file order) that links `key`, or null. */
export function findSpecTaskForItem(projectFolder: string, key: string): SpecTaskMatch | null {
  const wanted = key.toUpperCase()
  const specsDir = getProjectSpecsDir(projectFolder)
  let names: string[]
  try {
    names = readdirSync(specsDir).filter(name => !name.startsWith('.')).sort()
  } catch {
    return null
  }
  for (const specName of names) {
    const tasksMdPath = join(specsDir, specName, 'tasks.md')
    let markdown: string
    try {
      if (!statSync(join(specsDir, specName)).isDirectory() || !existsSync(tasksMdPath)) continue
      markdown = readProjectText(tasksMdPath)
    } catch {
      continue
    }
    const task = parseTasksMd(markdown).tasks.find(t => taskItemKey(t) === wanted)
    if (task) return { specName, taskId: task.id, title: task.title, status: task.status, workingDirectory: projectFolder, tasksMdPath }
  }
  return null
}

/** A task's status now (null when the file or the task is gone). */
export function specTaskStatus(tasksMdPath: string, taskId: string): SpecTaskStatus | null {
  try {
    return parseTasksMd(readProjectText(tasksMdPath)).byId.get(taskId)?.status ?? null
  } catch {
    return null
  }
}

/** The status the item gets from its task's status: In progress while it runs, In review once done. */
export function itemStatusForTask(status: SpecTaskStatus): 'in_progress' | 'in_review' | null {
  if (status === 'in_progress') return 'in_progress'
  if (status === 'done') return 'in_review'
  return null
}
