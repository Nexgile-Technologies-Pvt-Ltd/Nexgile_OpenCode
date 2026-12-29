/**
 * What somebody writes about a run beside a button: why its step may run again, why it is repeated, what they saw in the business system, why it
 * was not good. It goes into the record of the run, and they may have copied what only they can read. So it is looked at like everything that
 * comes in (SHP-3), and what the area hides stands there as its sign.
 */
import type { ContentChecks } from '@nexgile/agent-runtime/contracts'
import { whyNotTaken } from '@nexgile/agent-runtime/people'
import { getRun } from '@nexgile/agent-runtime/store'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'

/** The words as they may be kept. `field`: of the request, beside which the person hears that something in them is not taken. */
export async function wordsAbout({ store, content }: Pick<Runtime, 'store'> & { content: Pick<ContentChecks, 'check'> }, area: string, runId: string, words: string, field = 'reason'): Promise<string> {
  const run = await store.inArea(area, (tx) => getRun(tx, runId), 'words.about')
  // whoever asks next says that there is no such run, and keeps nothing
  if (!run) return words
  const { value, ...note } = await content.check({ areaId: area, caseId: run.caseId, place: 'input', value: words, about: { run: runId } })
  if (note.verdict !== 'refuse') return value as string
  const message = `${whyNotTaken(note)} Write it in another way.`
  throw new HttpError('bad_request', message, { reason: 'content_refused', fields: [{ field, message }] })
}
