/**
 * A step that reads a file of the case (STP-7). When many of its pages are pictures, others read them behind the run: the first step says which it needs,
 * the run waits and holds no program, and a second step gets the text. A run that began before there was such a wait has the result of its first step.
 */
import { type DurableContext, type Json, pagesSignal, type RunScope } from '../contracts/index.ts'
import type { CaseFiles, FileOfCase } from './input-files.ts'
import { TOOL_OPTIONS } from './steps.ts'

export interface FileToRead {
  ctx: DurableContext
  files: Pick<CaseFiles, 'read' | 'readOrWait'>
  scope: RunScope
  id: string
  /** Of the durable step, and of the wait. */
  key: string
  /** When the time of the run is over: then nobody waits any longer. */
  until: Date | null
}
type Waits = { waitsForPages: string }
const isWaiting = (saved: Json): saved is Waits => saved !== null && typeof saved === 'object' && 'waitsForPages' in saved

/** `work` makes of the file what the step keeps. Null: the time of the run was over before its pages were read. */
export async function stepWithFile({ ctx, files, scope, id, key, until }: FileToRead, work: (file: FileOfCase | null, signal: AbortSignal) => Promise<Json>): Promise<{ saved: Json } | null> {
  const first = await ctx.step(key, async (_attempt, signal): Promise<Json> => {
    if (!files.readOrWait) return work(await files.read(scope, id, signal), signal)
    const found = await files.readOrWait(scope, id, key, signal)
    return 'waitsForPages' in found ? { waitsForPages: found.waitsForPages } : work(found.file, signal)
  }, TOOL_OPTIONS)
  if (!isWaiting(first)) return { saved: first }
  if ((await ctx.waitFor(pagesSignal(first.waitsForPages), until ? { until } : {})).kind === 'deadline') return null
  return { saved: await ctx.step(`${key}/read`, async (_attempt, signal) => work(await files.read(scope, id, signal), signal), TOOL_OPTIONS) }
}

export const PAGES_OVERDUE = 'The time of the run was over before all pages of this file were read.'
