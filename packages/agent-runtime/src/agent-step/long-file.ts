/**
 * A step that reads a file of the case (STP-7). When many of its pages are pictures, others read them behind the run: the first step says which it needs,
 * the run waits and holds no program, and a second step gets the text. A run that began before there was such a wait has the result of its first step.
 * A file that opens only with a password waits in the same way for somebody who types it in (`../locked-files`), and its pages can come after that.
 */
import { type DurableContext, type Json, pagesSignal, questionSignal, type RunScope } from '../contracts/index.ts'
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
  /** Nobody is asked for a password: an agent hears first that the file needs one. */
  asksNobody?: boolean
}
type Waits = { waitsForPages: string } | { waitsForPassword: string }
const isWaiting = (saved: Json): saved is Waits => saved !== null && typeof saved === 'object' && ('waitsForPages' in saved || 'waitsForPassword' in saved)
/** What nobody has done before the time of the run was over. */
export type FileOverdue = 'pages' | 'password'

/** `work` makes of the file what the step keeps. */
export async function stepWithFile({ ctx, files, scope, id, key, until, asksNobody }: FileToRead, work: (file: FileOfCase | null, signal: AbortSignal) => Promise<Json>): Promise<{ saved: Json } | { overdue: FileOverdue }> {
  const readAs = (name: string): Promise<Json> => ctx.step(name, async (_attempt, signal): Promise<Json> => {
    if (!files.readOrWait) return work(await files.read(scope, id, signal), signal)
    const found = await files.readOrWait(scope, id, key, signal, asksNobody)
    return 'file' in found ? work(found.file, signal) : found
  }, TOOL_OPTIONS)
  const comes = async (signal: string): Promise<boolean> => (await ctx.waitFor(signal, until ? { until } : {})).kind !== 'deadline'

  let saved = await readAs(key)
  if (isWaiting(saved) && 'waitsForPassword' in saved) {
    if (!(await comes(questionSignal(saved.waitsForPassword)))) return { overdue: 'password' }
    saved = await readAs(`${key}/opened`)
  }
  if (!isWaiting(saved)) return { saved }
  if ('waitsForPassword' in saved || !(await comes(pagesSignal(saved.waitsForPages)))) return { overdue: 'waitsForPassword' in saved ? 'password' : 'pages' }
  return { saved: await ctx.step(`${key}/read`, async (_attempt, signal) => work(await files.read(scope, id, signal), signal), TOOL_OPTIONS) }
}

export const FILE_OVERDUE: Readonly<Record<FileOverdue, string>> = {
  pages: 'The time of the run was over before all pages of this file were read.',
  password: 'The time of the run was over before anybody had typed in the password of this file.',
}
