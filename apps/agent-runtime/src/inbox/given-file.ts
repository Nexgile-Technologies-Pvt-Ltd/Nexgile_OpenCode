/**
 * A file of a case: one with which its run began (FIL-1), or one that a person gave with an answer. Whoever may see the input or the answer that
 * names it can open it, and so can whoever is asked something that names it: to approve what is done with it, or a question about it. Whoever decides
 * about an action of the run can open all with which it began, because the action rests on them as it does on what the run has read. Before a run
 * begins with it, it is only for whoever gave it. Everybody else is not told that it exists.
 */
import { eventOfFile, whyRefused } from '@nexgile/agent-runtime/files'
import { mayDecide } from '@nexgile/agent-runtime/people'
import { type FileRow, getFile, getPersonInArea, getQuestionFile, listAskedWithFile, listNamingFile } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { Id, Time } from '../http/fields.ts'
import { maySeeValuesOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { approvalView } from './approval-view.ts'
import { giversOf } from './begun-with.ts'
import { questionView } from './question-view.ts'
import { sightOf } from './sight.ts'

export const GivenFile = z.object({
  id: Id,
  /** What it was called where it came from. It says nothing about what is in it. */
  name: z.string(),
  /** Of a file with an answer, what the browser of the person said. Of every other one, what a look into it found. */
  type: z.string(),
  size: z.int(),
  /** The name of the person or of the access key; the start, when an event brought it. */
  givenBy: z.string().nullable(),
  addedAt: Time,
  /** The question to which it is an answer. */
  question: Id.nullable(),
  /** `coming`: not all of it is here. `waiting`: nobody has looked at it yet. `refused`: nobody gets it, and `problem` says why. A run begins with a `ready` one. */
  state: z.enum(['coming', 'waiting', 'ready', 'refused']),
  /** So many of its bytes are here. */
  received: z.int(),
  /** SHA-256 of the file. Null: nobody knows it yet. */
  digest: z.string().nullable(),
  /** `virus`, `two_kinds`, `changed`, `not_looked_at`, `not_taken` or `lost`, and the same in words. */
  problem: z.object({ code: z.string(), message: z.string() }).nullable(),
  /** It opens only with a password, so an agent cannot read it. */
  hasPassword: z.boolean(),
  /** The program that looked for viruses and found none. Null: nobody has looked for viruses. */
  lookedBy: z.string().nullable(),
  /** A file that no run has begun with is deleted then. */
  until: Time.nullable(),
  /** The run that has it. */
  run: Id.nullable(),
})
type GivenFile = z.input<typeof GivenFile>

type QuestionFile = NonNullable<Awaited<ReturnType<typeof getQuestionFile>>>
export type Found = { kind: 'start'; file: FileRow } | { kind: 'answer'; file: QuestionFile }

/** Null: there is no such file, or it is not this caller's business. */
export async function givenFile(runtime: Runtime, area: string, caller: Caller, id: string): Promise<Found | null> {
  const found = await runtime.store.inArea(area, async (tx): Promise<Found | null> => {
    const file = await getFile(tx, id)
    if (file) return { kind: 'start', file }
    const answer = await getQuestionFile(tx, id)
    return answer && { kind: 'answer', file: answer }
  }, 'inbox.file')
  if (!found) return null
  const personId = caller.kind === 'person' ? caller.id : null
  if (found.kind === 'answer') {
    if (personId === null) return null
    if ((await questionView(runtime, area, personId, found.file.questionId))?.files.some((one) => one.id === id)) return found
    return (await isNamedFor(runtime, area, personId, found.file)) ? found : null
  }
  const { runId, caseId, givenBy } = found.file
  if (runId === null) return caller.kind !== 'nobody' && givenBy.id === caller.id && givenBy.kind === (caller.kind === 'person' ? 'person' : 'api') ? found : null
  // it belongs to its case now, and not to who gave it
  if (await maySeeValuesOf(runtime, area, runId, { event: eventOfFile(found.file), number: 1 }, caller)) return found
  if (personId === null) return null
  return (await decidesWith(runtime, area, personId, { id, runId })) || (await isNamedFor(runtime, area, personId, { id, caseId: caseId!, questionId: '' })) ? found : null
}

/** Whether this person reads the values of an approval that shows the file. */
async function decidesWith(runtime: Runtime, area: string, personId: string, file: { id: string; runId: string }): Promise<boolean> {
  return await runtime.store.inArea(area, async (tx) => {
    const person = await getPersonInArea(tx, personId)
    return person !== null && (await listAskedWithFile(tx, file, runtime.clock.now())).some(({ role, standIn, isStandInAsked }) =>
      // whoever cannot decide because it is their own reads the values as well (`sightOf`)
      sightOf(mayDecide({ role, standInRole: standIn, standInAsked: isStandInAsked, excluded: [], ownAllowed: null, wantedBy: [] }, person), person, false) === 'shown')
  }, 'inbox.file')
}

/** Whether this person is asked something that names the file. */
async function isNamedFor(runtime: Runtime, area: string, personId: string, file: { id: string; caseId: string; questionId: string }): Promise<boolean> {
  const naming = await runtime.store.inArea(area, (tx) => listNamingFile(tx, file), 'inbox.file')
  for (const approval of naming.approvals) {
    const view = await approvalView(runtime, area, personId, approval)
    if (view?.values === 'shown' && names(view.input, file.id)) return true
  }
  for (const question of naming.questions) {
    const view = await questionView(runtime, area, personId, question)
    if (view?.values === 'shown' && names(view.text, file.id)) return true
  }
  return false
}

const names = (value: unknown, id: string): boolean => JSON.stringify(value).includes(id)

export async function viewOfFile(runtime: Runtime, area: string, found: Found): Promise<GivenFile> {
  if (found.kind === 'answer') {
    const { id, name, type, size, digest, givenBy, addedAt, questionId, runId } = found.file
    return { id, name, type, size, givenBy, addedAt, question: questionId, state: 'ready', received: size, digest, problem: null, hasPassword: false, lookedBy: null, until: null, run: runId }
  }
  const { id, name, type, size, digest, addedAt, state, received, why, hasPassword, lookedBy, until, runId } = found.file
  return {
    id, name, type, size, addedAt, received, hasPassword, lookedBy, until, question: null, run: runId, state: state === 'gone' ? 'refused' : state,
    // until somebody has looked, it is only what the sender said
    digest: state === 'ready' ? digest : null,
    problem: why && { code: why, message: whyRefused(found.file) },
    givenBy: await runtime.store.inArea(area, async (tx) => (await giversOf(tx, [found.file]))(found.file), 'files.giver'),
  }
}

/** How a browser takes it: saved under its name, and never opened as a page of ours, whatever it is. */
export function savedAs(name: string): Record<string, string> {
  const plain = name.replace(/[^\w. -]/g, '_')
  const whole = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
  return { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${whole}` }
}
