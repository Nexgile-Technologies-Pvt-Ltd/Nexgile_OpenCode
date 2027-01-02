/**
 * A file of a case: one with which its run began (FIL-1), one that a person gave with an answer, or one that a program of an agent has written
 * (SBX-3), a step has written from data (FIL-4) or a model has drawn for an agent (FIL-6). Whoever may see the input or the answer that
 * names it can open it, and so can whoever is asked something that names it: to approve what is done with it, or a question about it. Whoever decides
 * about an action of the run can open all with which it began, because the action rests on them as it does on what the run has read. Before a run
 * begins with it, it is only for whoever gave it. What an agent has written is for whoever may see what its program printed, what a step has
 * written for whoever may see all that went into it, and both in a conversation for the person who talks. Everybody else is not told that it exists.
 */
import { eventOfFile, whyRefused } from '@nexgile/agent-runtime/files'
import { mayDecide, namesOf } from '@nexgile/agent-runtime/people'
import {
  type FileRow, getApproval, getFile, getFiles, getPersonInArea, getQuestion, getQuestionFile, getQuestionFiles, isLocked, listApprovalsWithFile, listAskedWithFile, listDecisions, listGivenFilesOfCase, listNamingFile, listQuestionFilesOfCase, runsForTalksOf,
} from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { readerOf, rolesOf } from '../runs/may-see.ts'
import { firstLooks, maySeeValuesOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { approvalView } from './approval-view.ts'
import { giversOf, Holds, MadeBy, makerOf } from './begun-with.ts'
import { questionView } from './question-view.ts'
import { seenInList, SeenInList } from './recognised.ts'
import { mayAnswerNow, mayDecideNow, sightOfApproval } from './sight.ts'
import { type MadePlace, madeOfOthers, placesOf } from './files-of-others.ts'

/** How a file stands that opens only with a password (docs/agents/locked-files.md). */
const Lock = z.object({
  /** `closed`: nobody has opened it. `partly`: an archive in which a file has another password still. `open`: agents and steps read it, and people look at it here. */
  state: z.enum(['closed', 'partly', 'open']),
  /** `own`: with a password that the area has written down. `typed`: somebody has typed it in, or a program has sent it. `read`: an agent has read it, such as in a second email. Null: it is closed. */
  how: z.enum(['own', 'typed', 'read']).nullable(),
  openedAt: Time.nullable(),
  /** Whether this caller may type the password in (`files.open`). */
  mayOpen: z.boolean(),
})

export const GivenFile = z.object({
  id: Id,
  /** What it was called where it came from. It says nothing about what is in it. */
  name: z.string(),
  /** Of a file with an answer, what the browser of the person said. Of every other one, what a look into it found. */
  type: z.string(),
  size: z.int(),
  /** The name of the person or of the access key; the start, when an event brought it. Null for one that an agent or a step has made. */
  givenBy: z.string().nullable(),
  madeBy: MadeBy.nullable(),
  addedAt: Time,
  /** The question to which it is an answer. */
  question: Id.nullable(),
  /** `coming`: not all of it is here. `waiting`: nobody has looked at it yet. `refused`: nobody gets it, and `problem` says why. A run begins with a `ready` one. */
  state: z.enum(['coming', 'waiting', 'ready', 'refused']),
  /** So many of its bytes are here. */
  received: z.int(),
  /** SHA-256 of the file. Null: nobody knows it yet. */
  digest: z.string().nullable(),
  /** `virus`, `two_kinds`, `changed`, `not_looked_at`, `not_taken` or `lost`, and the same in words. `does_not_fit`: a file for a program did not fit its shape, so this is only its draft, and `files.text` shows it. */
  problem: z.object({ code: z.string(), message: z.string() }).nullable(),
  /** It opens only with a password that nobody has typed in here yet, so an agent cannot read it, or not all of it. */
  hasPassword: z.boolean(),
  /** It came with a password. What `files.content` gives always has its lock. Null: it has none. */
  lock: Lock.nullable(),
  /** The program that looked for viruses and found none. Null: nobody has looked for viruses. */
  lookedBy: z.string().nullable(),
  /** A file that no run has begun with is deleted then. */
  until: Time.nullable(),
  /** Somebody has handed in a link to it: the system in which it lies, as people call it, and the way to it there. `stays`: its bytes are not here, and `files.content` does not give them. */
  linked: z.object({ place: z.string(), path: z.string(), stays: z.boolean() }).nullable(),
  /** The run that has it. */
  run: Id.nullable(),
  /** Of a file that the Runtime has written from data, and of a picture that a model has made: one with the same name in the same case is its next version. */
  written: z.object({
    version: z.int(),
    /** The version that has come after it. */
    newer: Id.nullable(),
    /** Of a PDF: the file that it was made of. */
    madeFrom: Id.nullable(),
    /** Null: nobody has counted it yet. */
    holds: Holds.nullable(),
    /** No program that makes a PDF was there in a try or a test, and a text stands in for it. */
    standsIn: z.boolean(),
  }).nullable(),
  /** A step has decrypted it, or has written into it what was decrypted, and this caller does not read it: they see that it is there, and `files.content` refuses. */
  isShut: z.boolean(),
  ...SeenInList,
})
type GivenFile = z.input<typeof GivenFile>

type QuestionFile = NonNullable<Awaited<ReturnType<typeof getQuestionFile>>>
/**
 * `ofBase`: a document of a knowledge base is made of it, and this one may read that (`readable-file.ts`). `readsOpened`: also what a step has decrypted into
 * it. Without it nobody has asked, and then such a file goes to nobody.
 */
export type Found = { kind: 'start'; file: FileRow; ofBase?: OfBase; readsOpened?: boolean } | { kind: 'answer'; file: QuestionFile }
type OfBase = Omit<NonNullable<Awaited<ReturnType<Runtime['bases']['ofFile']>>>, 'file'>

/** Null: there is no such file, or it is not this caller's business. */
export async function givenFile(runtime: Runtime, area: string, caller: Caller, id: string): Promise<Found | null> {
  const found = await runtime.store.inArea(area, async (tx): Promise<Found | null> => {
    const file = await getFile(tx, id)
    if (file) return { kind: 'start', file }
    const answer = await getQuestionFile(tx, id)
    return answer && { kind: 'answer', file: answer }
  }, 'inbox.file')
  return found && (await openAmong(runtime, area, caller, [found])).has(found) ? await withRight(runtime, area, caller, found) : null
}

/** Whether a step has decrypted what is in it, and nobody has said that this caller reads it. */
export const isShut = (found: Found): boolean => found.kind === 'start' && found.file.opened !== null && found.readsOpened !== true

export const fileIsShut = (): HttpError =>
  new HttpError('forbidden', 'A step has decrypted what is in this file. Only the people who are asked about it read that, and only when an administrator has allowed it for this area.', { reason: 'opened_file' })

/** Whoever is asked something that shows it reads what a step has decrypted, and only in an area that says so (`shownToPeople`): as with the value behind a sign. A program never does. */
async function withRight(runtime: Runtime, area: string, caller: Caller, found: Found): Promise<Found> {
  if (found.kind !== 'start' || !isShut(found) || caller.kind !== 'person' || !runtime.areaSettings.of(area, 'content').shownToPeople.includes('opened')) return found
  return (await decidesAbout(runtime, area, caller.id, found.file)) ? { ...found, readsOpened: true } : found
}

/** The files of a case that this caller may open, the oldest first: those with which its runs began, and those of the answers. `hidden`: how many others there are. */
export async function filesOfCase(runtime: Runtime, area: string, caller: Caller, caseId: string): Promise<{ files: GivenFile[]; hidden: number }> {
  const all = await runtime.store.inArea(area, async (tx): Promise<Found[]> => [
    ...(await listGivenFilesOfCase(tx, caseId)).map((file) => ({ kind: 'start' as const, file })), ...(await listQuestionFilesOfCase(tx, caseId)).map((file) => ({ kind: 'answer' as const, file })),
  ], 'inbox.files')
  const open = await openAmong(runtime, area, caller, all)
  // what somebody has only put into the form of an answer belongs to nobody else yet
  const hidden = all.filter((found) => !open.has(found) && (found.kind === 'start' || found.file.isAnswered)).length
  return { files: await viewsOfFiles(runtime, area, caller, await Promise.all(all.filter((found) => open.has(found)).map((found) => withRight(runtime, area, caller, found)))), hidden }
}

/** Which of these files this caller may open. The others stand in lists with their name and their size alone. */
export async function openTo(runtime: Runtime, area: string, caller: Caller, ids: readonly string[]): Promise<Set<string>> {
  const theirs = [...(await openAmong(runtime, area, caller, await filesWith(runtime, area, ids)))]
  const read = await Promise.all(theirs.map((found) => withRight(runtime, area, caller, found)))
  return new Set(read.flatMap((found) => (isShut(found) ? [] : [found.file.id])))
}

const filesWith = (runtime: Runtime, area: string, ids: readonly string[]): Promise<Found[]> =>
  runtime.store.inArea(area, async (tx): Promise<Found[]> => {
    const files = await getFiles(tx, ids)
    const answers = await getQuestionFiles(tx, ids.filter((id) => !files.has(id)))
    return [...[...files.values()].map((file) => ({ kind: 'start' as const, file })), ...answers.map((file) => ({ kind: 'answer' as const, file }))]
  }, 'inbox.files')

const NUMBER_IN_TEXT = /\bfile-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/g
/** Of one text. */
const MOST_NAMED = 10

/** What a person is asked, for a place that has no links: the name of a file stands there and not its number, in quotes, because whoever gave the file chose it. One of which this person is not asked keeps its number. */
export async function withNamesOfFiles(runtime: Runtime, area: string, personId: string, text: string): Promise<string> {
  const ids = [...new Set(text.match(NUMBER_IN_TEXT))].slice(0, MOST_NAMED)
  if (ids.length === 0) return text
  const names = new Map<string, string>()
  for (const found of await filesWith(runtime, area, ids)) if (await askedAboutFile(runtime, area, personId, found)) names.set(found.file.id, `“${found.file.name}”`)
  return text.replace(NUMBER_IN_TEXT, (id) => names.get(id) ?? id)
}

/** Several at once: a case can have a thousand files. The files of a page belong to many runs, and each of them is looked at once. */
async function openAmong(runtime: Runtime, area: string, caller: Caller, all: readonly Found[]): Promise<Set<Found>> {
  const open = new Set<Found>()
  const known: Known = { once: new Map(), ...(await lookAt(runtime, area, caller, all)) }
  const left = [...all]
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let found = left.shift(); found; found = left.shift()) if (await mayOpen(runtime, area, caller, found, known)) open.add(found)
  }))
  return open
}

interface Looked {
  /** Of each file that a step or an agent has made. */
  places: Map<string, MadePlace[]>
  /** The runs that have answered this person in a conversation. */
  talks: Set<string>
  look: Awaited<ReturnType<typeof firstLooks>>
}

interface Known extends Looked {
  /** What was found out for another file of the same run or the same question, and holds for all of them. */
  once: Map<string, Promise<unknown>>
}

/** What has to be known about nearly every file, for all of a page in one transaction. A page of 50 files took 160 of them, and 2.5 s when much was at work. */
async function lookAt(runtime: Runtime, area: string, caller: Caller, all: readonly Found[]): Promise<Looked> {
  const files = all.flatMap(({ kind, file }) => (kind === 'start' && file.runId !== null ? [{ ...file, runId: file.runId }] : []))
  if (files.length === 0) return { places: new Map(), talks: new Set(), look: () => ({ read: [], failed: [], talker: null }) }
  const made = files.filter(({ step }) => step !== null)
  return runtime.store.inArea(area, async (tx) => {
    const places = await placesOf(tx, made)
    return {
      places,
      talks: caller.kind === 'person' ? await runsForTalksOf(tx, { runIds: made.map(({ runId }) => runId), personId: caller.id }) : new Set<string>(),
      look: await firstLooks(tx, [...new Set([...files, ...[...places.values()].flat()].map(({ runId }) => runId))], readerOf(caller, area)),
    }
  }, 'inbox.files_look')
}

async function mayOpen(runtime: Runtime, area: string, caller: Caller, found: Found, { once: known, places, talks, look }: Known): Promise<boolean> {
  const once = <T>(key: string, look: () => Promise<T>): Promise<T> => {
    if (!known.has(key)) known.set(key, look())
    return known.get(key) as Promise<T>
  }
  const personId = caller.kind === 'person' ? caller.id : null
  if (found.kind === 'answer') {
    if (personId === null) return false
    const { id, questionId } = found.file
    return (await once(`question ${questionId}`, () => questionView(runtime, area, personId, questionId)))?.files.some((one) => one.id === id) === true || (await isNamedFor(runtime, area, personId, found.file))
  }
  const { id, runId, caseId } = found.file
  if (runId === null) return isGiver(found.file, caller)
  // it belongs to its case now, and not to who gave it
  if (found.file.step !== null) {
    if (talks.has(runId)) return true
    // another run that has written the same shows it to whoever sees the values of that one
    for (const place of places.get(id)!) if (await maySeeValuesOf(runtime, area, place.runId, { event: eventOfFile(found.file), number: place.number }, caller, look(place.runId))) return true
  } else if (await once(`run ${runId}`, () => maySeeValuesOf(runtime, area, runId, { event: eventOfFile(found.file), number: 1 }, caller, look(runId)))) return true
  return personId !== null && (await isAskedWith(runtime, area, personId, { id, runId, caseId: caseId! }))
}

const isAskedWith = async (runtime: Runtime, area: string, personId: string, { id, runId, caseId }: { id: string; runId: string; caseId: string }): Promise<boolean> =>
  ((await decidesWith(runtime, area, personId, { id, runId })) && !(await madeOfOthers(runtime, area, { person: personId, isAuditor: false }, [id])).has(id)) || (await isNamedFor(runtime, area, personId, { id, caseId, questionId: '' }))

/** Whether this person is asked something that shows the file, or has given it with their answer. Whoever only sees every case of the area is not. */
export async function askedAboutFile(runtime: Runtime, area: string, personId: string, { kind, file }: Found): Promise<boolean> {
  if (kind === 'answer') return file.personId === personId || (await isNamedFor(runtime, area, personId, file))
  return file.runId !== null && file.caseId !== null && (await isAskedWith(runtime, area, personId, { id: file.id, runId: file.runId, caseId: file.caseId }))
}

/**
 * Whether this person is asked something that shows the file, or has answered it: the same people read the true values there (`withTrueValues`). Whoever
 * sees every case of the area is not one of them, nor is an approver who may not decide because it is their own.
 */
async function decidesAbout(runtime: Runtime, area: string, personId: string, { id, runId, caseId }: Pick<FileRow, 'id' | 'runId' | 'caseId'>): Promise<boolean> {
  if (runId === null || caseId === null) return false
  const theirs = await runtime.store.inArea(area, async (tx) => {
    const person = await getPersonInArea(tx, personId)
    if (person === null) return null
    const [behind, naming] = [await listApprovalsWithFile(tx, { id, runId }, namesOf(person)), await listNamingFile(tx, { id, caseId, questionId: '' }, namesOf(person))]
    const decides = async (approvalId: string): Promise<boolean> => {
      const row = await getApproval(tx, approvalId)
      return row !== null && (mayDecideNow(row, person).may || (await listDecisions(tx, approvalId)).some((one) => one.person === personId))
    }
    const answers = async (questionId: string): Promise<boolean> => {
      const row = await getQuestion(tx, { id: questionId })
      return row !== null && (mayAnswerNow(row, person).may || row.answeredBy?.id === personId || row.about?.askedBy === personId)
    }
    const found = { isBehind: false, approvals: [] as string[], questions: [] as string[] }
    for (const one of behind) if ((found.isBehind = await decides(one))) break
    for (const one of naming.approvals) if (await decides(one)) found.approvals.push(one)
    for (const one of naming.questions) if (await answers(one)) found.questions.push(one)
    return found
  }, 'inbox.file')
  if (theirs === null) return false
  if (theirs.isBehind && !(await madeOfOthers(runtime, area, { person: personId, isAuditor: false }, [id])).has(id)) return true
  return await isNamedIn(runtime, area, personId, id, theirs)
}

/** Whether this person reads the values of an approval that shows the file. */
async function decidesWith(runtime: Runtime, area: string, personId: string, file: { id: string; runId: string }): Promise<boolean> {
  return await runtime.store.inArea(area, async (tx) => {
    const person = await getPersonInArea(tx, personId)
    return person !== null && (await listAskedWithFile(tx, file, runtime.clock.now())).some(({ role, standIn, isStandInAsked, neverBy }) =>
      // whoever cannot decide because it is their own reads the values as well (`sightOfApproval`)
      sightOfApproval(mayDecide({ role, standInRole: standIn, standInAsked: isStandInAsked, excluded: [], ownAllowed: null, wantedBy: [], neverBy }, person), person, false) === 'shown')
  }, 'inbox.file')
}

/** Whether this person is asked something that names the file. */
const isNamedFor = async (runtime: Runtime, area: string, personId: string, file: { id: string; caseId: string; questionId: string }): Promise<boolean> =>
  await isNamedIn(runtime, area, personId, file.id, await runtime.store.inArea(area, async (tx) => {
    const person = await getPersonInArea(tx, personId)
    return person === null ? { approvals: [], questions: [] } : await listNamingFile(tx, file, namesOf(person))
  }, 'inbox.file'))

async function isNamedIn(runtime: Runtime, area: string, personId: string, id: string, naming: Awaited<ReturnType<typeof listNamingFile>>): Promise<boolean> {
  for (const approval of naming.approvals) {
    const view = await approvalView(runtime, area, personId, approval)
    if (view?.values === 'shown' && names(view.input, id)) return true
  }
  for (const question of naming.questions) {
    const view = await questionView(runtime, area, personId, question)
    if (view?.values === 'shown' && (view.needsPassword?.file === id || names(view.text, id))) return true
  }
  return false
}

const names = (value: unknown, id: string): boolean => JSON.stringify(value).includes(id)

export const viewOfFile = async (runtime: Runtime, area: string, caller: Caller, found: Found): Promise<GivenFile> => (await viewsOfFiles(runtime, area, caller, [found]))[0]!

const isGiver = ({ givenBy }: FileRow, caller: Caller): boolean => caller.kind !== 'nobody' && givenBy.id === caller.id && givenBy.kind === (caller.kind === 'person' ? 'person' : 'api')

/** Who types the password of a file in: whoever has given it, an operator, and whoever is asked something that shows it. Of a file of a knowledge base: whoever changes its documents. A program only before a run begins with it. */
export async function mayUnlock(runtime: Runtime, area: string, caller: Caller, found: Found): Promise<boolean> {
  if (found.kind !== 'start' || !isLocked(found.file) || isShut(found)) return false
  const { runId } = found.file
  if (found.ofBase) return caller.kind === 'person' && found.ofBase.mayChange
  if (isGiver(found.file, caller)) return runId === null || caller.kind === 'person'
  return caller.kind === 'person' && runId !== null && (rolesOf(caller, area).has('operator') || (await askedAboutFile(runtime, area, caller.id, found)))
}

const HOW = { secret: 'own', person: 'typed', api: 'typed', agent: 'read' } as const
export function lockOf(file: FileRow, mayOpen: boolean): z.input<typeof Lock> | null {
  const { unlocked } = file
  if (!unlocked && !isLocked(file)) return null
  return { state: !unlocked ? 'closed' : unlocked.isPartly ? 'partly' : 'open', how: unlocked && HOW[unlocked.by.kind], openedAt: unlocked && new Date(unlocked.at), mayOpen }
}

async function viewsOfFiles(runtime: Runtime, area: string, caller: Caller, all: readonly Found[]): Promise<GivenFile[]> {
  const unlocks = new Set<Found>()
  for (const one of all) if (await mayUnlock(runtime, area, caller, one)) unlocks.add(one)
  const { giver, seen } = await runtime.store.inArea(area, async (tx) => ({ giver: await giversOf(tx, all.flatMap(({ kind, file }) => (kind === 'start' ? [file] : []))), seen: await seenInList(tx, runtime.files, all.map(({ file }) => file)) }), 'files.view')
  return all.map((found) => {
    const { kind, file } = found
    const { id, name, type, size, digest, addedAt, runId } = file
    const both = { id, name, type, size, addedAt, run: runId, isShut: isShut(found), ...seen(file) }
    if (kind === 'answer') return { ...both, givenBy: file.givenBy, madeBy: null, question: file.questionId, state: 'ready', received: size, digest, problem: null, hasPassword: false, lock: null, lookedBy: null, until: null, linked: null, written: null }
    const { state, received, why, lookedBy, until, version, newer, madeFrom, holds, told, link } = file
    return {
      ...both, received, hasPassword: isLocked(file), lock: lockOf(file, unlocks.has(found)), lookedBy, until, question: null, state: state === 'gone' ? 'refused' : state, givenBy: giver(file), madeBy: makerOf(file),
      // until somebody has looked, it is only what the sender said
      digest: state === 'ready' ? digest : null,
      problem: why && { code: why, message: whyRefused(file) },
      linked: link && { place: link.title, path: link.path, stays: link.stays },
      written: version === null ? null : { version, newer, madeFrom, holds, standsIn: told !== null },
    }
  })
}

/** How a browser takes it: saved under its name, and never opened as a page of ours, whatever it is. */
export function savedAs(name: string): Record<string, string> {
  const plain = name.replace(/[^\w. -]/g, '_')
  const whole = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
  return { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${whole}` }
}
