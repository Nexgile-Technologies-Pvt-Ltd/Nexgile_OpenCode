/**
 * What the threads read most: files one by one, and two changes of the same files in one. It stands apart from the other tasks (`tasks.ts`) because a thread
 * loads only this when it starts. All tasks together are three times as much, and whoever opens the list of agents first after a start of the service would wait
 * for them.
 */
import { bytesOfWords, unreadableBecause, valueOfFile } from '@nexgile/agent-spec/files'
import { joinPackages } from '@nexgile/agent-spec/merge'
import { partsSay } from '../agents/parts.ts'
import { agentsSay } from '../agents/says.ts'
import type { ReadingTask } from './tasks.ts'

const LIGHT = ['problems', 'values', 'agents', 'parts', 'join'] as const
export type LightTask = Extract<ReadingTask, { task: (typeof LIGHT)[number] }>

export const isLight = (task: ReadingTask): task is LightTask => (LIGHT as readonly string[]).includes(task.task)

export function readLight(task: LightTask) {
  switch (task.task) {
    case 'problems':
      return task.files.flatMap(([path, content]) => unreadableBecause(path, bytesOfWords(content)))
    case 'values':
      return task.files.map(([path, content]) => valueOfFile(path, bytesOfWords(content)) ?? null)
    case 'agents':
      return agentsSay(task.files)
    case 'parts':
      return partsSay(task.files)
    case 'join':
      return joinPackages(new Map(task.base), new Map(task.theirs), new Map(task.mine), task.prefer)
  }
}
