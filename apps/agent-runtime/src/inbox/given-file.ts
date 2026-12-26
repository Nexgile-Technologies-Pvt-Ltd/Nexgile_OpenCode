/**
 * A file that a person gave with an answer. Whoever may see the answer can open it, and so can whoever is asked something that names it: to approve
 * what is done with it, or a question about it. Before the answer it is only for the person who gave it. Everybody else is not told that it exists.
 */
import { getQuestionFile, listNamingFile } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { approvalView } from './approval-view.ts'
import { questionView } from './question-view.ts'

export const GivenFile = z.object({
  id: Id,
  /** What the person called it. It says nothing about what is in it, and neither does `type`, which is what their browser said. */
  name: z.string(),
  type: z.string(),
  size: z.int(),
  givenBy: z.string().nullable(),
  addedAt: Time,
  question: Id,
})

type Found = NonNullable<Awaited<ReturnType<typeof getQuestionFile>>>

/** Null: there is no such file, or it is not this person's business. */
export async function givenFile(runtime: Runtime, area: string, personId: string, id: string): Promise<Found | null> {
  const found = await runtime.store.inArea(area, async (tx) => {
    const file = await getQuestionFile(tx, id)
    return file && { file, naming: await listNamingFile(tx, file) }
  }, 'inbox.file')
  if (!found) return null
  const { file, naming } = found
  if ((await questionView(runtime, area, personId, file.questionId))?.files.some((one) => one.id === id)) return file
  for (const approval of naming.approvals) {
    const view = await approvalView(runtime, area, personId, approval)
    if (view?.values === 'shown' && names(view.input, id)) return file
  }
  for (const question of naming.questions) {
    const view = await questionView(runtime, area, personId, question)
    if (view?.values === 'shown' && names(view.text, id)) return file
  }
  return null
}

const names = (value: unknown, id: string): boolean => JSON.stringify(value).includes(id)

/** How a browser takes it: saved under its name, and never opened as a page of ours, whatever it is. */
export function savedAs(name: string): Record<string, string> {
  const plain = name.replace(/[^\w. -]/g, '_')
  const whole = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
  return { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${whole}` }
}
