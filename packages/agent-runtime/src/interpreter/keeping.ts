/**
 * The step `keep-in-knowledge` (KNW-10, docs/agents/knowledge-bases.md, "A step that keeps a document"): it puts documents into a knowledge base, takes
 * its own out again, or looks whether they are there. What the base allows and how it does it stands in `../knowledge-bases/from-runs.ts`.
 *
 * A knowledge base is read by people and agents who have nothing to do with this case. So what goes in is looked at like everything that leaves:
 * what the rules of the area hide, and what the step wants hidden, stays out. In the document stands `[email]` then, and never a sign of the case.
 */
import { changesBase, type KeepStep, PACKAGE_LIMITS, VALUE_LIMIT, waitsForBase } from '@nexgile/agent-spec/schema'
import { sizeOf } from '@nexgile/agent-spec/expr'
import { personalReadsOf } from '../agent-step/index.ts'
import type { ContentNote } from '../content-checks/note.ts'
import { LABELS, signsIn } from '../content-checks/signs.ts'
import { type Json, type JsonObject, NotNow, ORDER_MARKS, type SentFile, isHiddenFromAgents } from '../contracts/index.ts'
import { checkedFile } from '../gateway/in-files.ts'
import { type BaseDesk, type BaseOfStep, baseSignal, type DoneInBase, fieldsOfStep, type KeptDocument, type LookedUp, NotKept, type PlaceOfStep } from '../knowledge-bases/from-runs.ts'
import { titleOf, whyNotRead } from '../knowledge-bases/words.ts'
import { noStandIn } from '../tries/not-for-tests.ts'
import { later } from './attempts.ts'
import { lengthOf } from './checked.ts'
import { StepProblem } from './problems.ts'
import { tooLarge } from './size.ts'
import { type Done, type Frame, hasActed, ITEM, OVERDUE, type Read, together, type Tries, type Work } from './work.ts'
import { type WorkflowRun, writeNote } from './workflow-run.ts'

/** Files of 50 MB take a while to be written down and looked into. */
const ATTEMPT_MS = 600_000
/** Others bring their files just now, and there is room again a little later. */
const TRIES: Tries = { attempts: 5, waitMs: 2_000, timeoutMs: ATTEMPT_MS + 30_000 }
const LONGEST_KEY = 500
const LONGEST_TITLE = 200
/** The documents that a problem names. */
const NAMED = 5

/** What the step says about one document, before anybody has looked at it. */
interface Said {
  key: string
  name: string | null
  text: string | null
  file: string | null
  fields: JsonObject
}

export async function keepInKnowledge(run: WorkflowRun, work: Work<KeepStep>): Promise<Done> {
  const { step, frame, name } = work
  const { ctx, scope, services: { journal, clock } } = run
  const said = saidBy(run, work)
  const rests = 'rests' in said ? said.rests : []
  const longestMs = step.deadline === undefined ? null : lengthOf(step.deadline)
  const act = (key: string) => (signal: AbortSignal): Promise<{ output: Json; rests: string[] } | { waits: true; retries: number }> =>
    run.within(ATTEMPT_MS, signal, { message: 'It took too long to bring the documents.', again: false }, async (inTime) => {
      const { documents } = (said as Extract<typeof said, { value: unknown }>).value
      const desk = deskOf(run)
      if (!changesBase(step)) return run.writeDone(work, asOutput(step, await lookedUp(run, work, desk, documents, inTime)), rests)
      const done = await changed(run, work, desk, key, documents, rests, inTime)
      if (!waitsForBase(step) || done.result === 'answers') return run.writeDone(work, asOutput(step, givenBy(step, done)), rests)
      // also when the end is known already: whoever lets a step go again after it has failed waits for another one
      await journal.stepWaits(scope, name, longestMs === null ? undefined : later(clock.now(), longestMs))
      return { waits: true, retries: ctx.retries }
    })
  for (let round = 1; ; round++) {
    // the base does the same work once, so what a person lets go again has another name
    const key = round === 1 ? name.key : `${name.key}/again-${round}`
    const begun = round === 1 ? await run.first(work, 'problem' in said ? said : { value: said.value.input, rests }, act(key), TRIES) : await run.begin(work, key, act(key), TRIES)
    if (begun === null) return OVERDUE
    if (changesBase(step)) hasActed(step.id, frame.stretch)
    if ('output' in begun.value) return { kind: 'done', ...begun.value }
    const own = longestMs === null ? null : later(ctx.now(), longestMs)
    const isShort = frame.deadline !== null && (own === null || frame.deadline < own)
    const until = isShort ? frame.deadline : own
    const signal = await ctx.waitFor(baseSignal(key), until === null ? {} : { until })
    const place = placeOf(run, work, key)
    if (signal.kind === 'deadline' && isShort) {
      await run.durable(`${key}@forget`, async () => {
        await deskOf(run).forget(place)
        return null
      })
      return OVERDUE
    }
    const kept = await run.lastOrAnew(begun.value.retries, `${key}@end`, async () => {
      const desk = deskOf(run)
      const done = await desk.whatBecame(place)
      if (done === null) throw new StepProblem('not_there', `Nobody knows any more what became of the documents in the knowledge base "${baseOf(run, step)}".`)
      if (done.result === null) {
        if (signal.kind === 'signal') throw new NotNow('What became of the documents is not written yet')
        await desk.forget(place)
        throw new StepProblem('not_in_time', `The knowledge base "${baseOf(run, step)}" did not have it in time. It still comes: once it is read, and where the owner of the base decides about new versions, once they have said yes.`)
      }
      return run.writeDone(work, asOutput(step, givenBy(step, done, baseOf(run, step))), rests)
    })
    if (kept !== null) return { kind: 'done', ...kept }
  }
}

function deskOf({ services: { bases } }: WorkflowRun): BaseDesk {
  if (!bases) throw new StepProblem('no_knowledge', 'Knowledge bases are switched off in this area, so nothing can be kept in one.')
  return bases
}
const connectionOf = ({ checked: { pkg } }: WorkflowRun, { connection }: KeepStep) => pkg.connections!.connections[connection]!
const baseOf = (run: WorkflowRun, step: KeepStep): string => connectionOf(run, step).base!
const placeOf = ({ scope, start, checked: { pkg } }: WorkflowRun, { step }: Work<KeepStep>, key: string): PlaceOfStep => ({ scope, package: pkg.manifest.name, workflow: start.workflow, step: key, id: step.id })
const askedFor = (run: WorkflowRun, step: KeepStep): BaseOfStep => ({ base: baseOf(run, step), ...(connectionOf(run, step).access === 'person' && { person: run.start.forPerson }) })

/** Of a list, the same for each entry of it. */
const asOutput = ({ items }: KeepStep, documents: JsonObject[]): Json => (items === undefined ? documents[0]! : { documents })

const orProblem = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work
  } catch (error) {
    if (error instanceof NotKept) throw new StepProblem(error.code, error.message, error.again)
    throw error
  }
}

// --- What the step says -------------------------------------------------------------------------------------------------------------------

function saidBy(run: WorkflowRun, { step, frame }: Work<KeepStep>): Read<{ documents: Said[]; input: JsonObject }> {
  const { items } = step
  const list = items === undefined ? null : run.expression(step, frame, 'items')
  if (list && 'problem' in list) return list
  const entries = list && Array.isArray(list.value) ? list.value : []
  const most = PACKAGE_LIMITS.keptDocuments
  if (entries.length > most) return { problem: new StepProblem('too_many_items', `The list has ${entries.length} entries, and one step takes at most ${most}. None of them was begun. Take them in parts, with an "each" around this step.`) }
  const frames: Frame[] = list === null ? [frame] : entries.map((item, index) => ({ ...frame, item, index, rests: new Map(frame.rests).set(ITEM, list.rests) }))
  const documents: Said[] = []
  const rests: Array<readonly string[]> = list === null ? [] : [list.rests]
  for (const [index, one] of frames.entries()) {
    const read = documentSaidBy(run, step, one)
    if ('problem' in read) return items === undefined ? read : { problem: new StepProblem(read.problem.code, `Entry ${index + 1} of the list: ${read.problem.says}`) }
    documents.push(read.value)
    rests.push(read.rests)
  }
  const shown = documents.map(({ key, name, text, file, fields }): JsonObject => ({ key, ...(name !== null && { name }), ...(file !== null && { file }), ...(text !== null && { text }), ...(step.fields !== undefined && { fields }) }))
  const input: JsonObject = { base: baseOf(run, step), ...(step.look && { look: true }), ...(step.take_out && { take_out: true }), ...(items === undefined ? shown[0]! : { documents: shown }) }
  if (sizeOf(input, VALUE_LIMIT) > VALUE_LIMIT) return { problem: tooLarge('What the step keeps') }
  return { value: { documents, input }, rests: together(...rests) }
}

function documentSaidBy(run: WorkflowRun, step: KeepStep, frame: Frame): Read<Said> {
  const words = (field: 'key' | 'name' | 'text'): Read<string | null> => (step[field] === undefined ? { value: null, rests: [] } : run.words(step, frame, field))
  const [key, name, text] = [words('key'), words('name'), words('text')]
  const file: Read<Json> = step.file === undefined ? { value: null, rests: [] } : run.expression(step, frame, 'file')
  const fields: Read<Json> = step.fields === undefined ? { value: {}, rests: [] } : run.value(run.checked.partOf('value', step, 'fields'), frame, undefined, 'fields')
  for (const read of [key, name, text, file, fields]) if ('problem' in read) return read
  const [k, n, t, f, x] = [key, name, text, file, fields] as Array<Extract<Read<Json>, { value: Json }>>
  const called = String(k!.value ?? '').trim()
  const why = whyNoKey(called)
  if (why !== null) return { problem: new StepProblem('bad_key', why) }
  if (step.text !== undefined && (t!.value === null || (t!.value as string).trim() === '')) return { problem: new StepProblem('empty', `There is no text in the document "${called}", so there is nothing to keep.`) }
  if (step.file !== undefined && typeof f!.value !== 'string') return { problem: new StepProblem('no_file', `There is no file for the document "${called}".`) }
  return {
    value: { key: called, name: n!.value as string | null, text: t!.value as string | null, file: f!.value as string | null, fields: x!.value as JsonObject },
    rests: together(...[k, n, t, f, x].map((read) => read!.rests)),
  }
}

function whyNoKey(key: string): string | null {
  if (key === '') return 'The key of the document is empty, so nobody could say which one the next version replaces.'
  if (key.length > LONGEST_KEY) return `The key of a document has at most ${LONGEST_KEY} characters, and this one has ${key.length}.`
  if (/\p{Cc}/u.test(key)) return 'The key of a document is one line, without tabs and other control characters.'
  if (signsIn(key).length > 0) return KEY_HIDDEN
  return null
}
const KEY_HIDDEN = 'The key of a document stands in its address and in lists, and this one holds something that is hidden here. Take a number for it, such as that of the case.'

// --- Looking ------------------------------------------------------------------------------------------------------------------------------

async function lookedUp(run: WorkflowRun, work: Work<KeepStep>, desk: BaseDesk, documents: readonly Said[], signal: AbortSignal): Promise<JsonObject[]> {
  const { step } = work
  const keys = documents.map(({ key }) => key)
  const found = (await standIns(run, step, desk, keys)) ?? (await orProblem(desk.look(placeOf(run, work, work.name.key), askedFor(run, step), keys)))
  // others have written these titles
  const titles = (await run.looked(work, 'from_outside', found.map(({ title = null }) => title), signal)) as Array<string | null>
  return found.map(({ title: _, ...one }, index) => ({ ...one, ...(titles[index] !== null && { title: titles[index]! }) }))
}

/** Whoever tries a draft does not look into a base with real documents: those of the package stand in for it. Null: this is no try, or the base is for tests. */
async function standIns({ start, scope, checked: { pkg } }: WorkflowRun, step: KeepStep, desk: BaseDesk, keys: readonly string[]): Promise<LookedUp[] | null> {
  const { base, test_documents: own } = pkg.connections!.connections[step.connection]!
  if (!start.trial || (await desk.isForTests(scope.areaId, base!))) return null
  if (own === undefined && !changesBase(step)) throw new StepProblem('not_for_tests', noStandIn(step.connection))
  return keys.map((key) => (own?.includes(key) ? { key, isThere: true, title: pkg.documents[key]!.title } : { key, isThere: false }))
}

// --- Changing -----------------------------------------------------------------------------------------------------------------------------

async function changed(run: WorkflowRun, work: Work<KeepStep>, desk: BaseDesk, key: string, documents: readonly Said[], rests: readonly string[], signal: AbortSignal): Promise<DoneInBase> {
  const { step } = work
  const isRemoval = step.take_out !== undefined
  const put = isRemoval ? [] : await looked(run, work, documents, signal)
  const done = run.start.trial ? await pretended(run, step, desk, documents) : await orProblem(desk.change(placeOf(run, work, key), askedFor(run, step), {
    put, remove: isRemoval ? documents.map((one) => one.key) : [], waits: waitsForBase(step), observationIds: rests, personalReads: personalReadsOf(run.checked.pkg),
  }))
  await run.services.record.append({
    scope: run.scope, actor: run.actor, eventKey: `knowledge.kept:${key}`,
    event: { type: 'knowledge.kept', v: 1, step: work.name.key, base: baseOf(run, step), what: isRemoval ? 'remove' : 'put', count: done.documents.length, change: done.change, documents: done.documents.map(({ name, title, wasThere }) => ({ key: name, title, wasThere })), ...(run.start.trial && { isTry: true }) },
  })
  return done
}

/** A draft that somebody tries keeps nothing and takes nothing out. The steps after this one go on as if it had. */
async function pretended(run: WorkflowRun, step: KeepStep, desk: BaseDesk, documents: readonly Said[]): Promise<DoneInBase> {
  const base = baseOf(run, step)
  const own = connectionOf(run, step).test_documents ?? []
  const isRemoval = step.take_out !== undefined
  return {
    documents: documents.map(({ key, name }) => ({ name: key, title: isRemoval ? null : (name ?? key), what: isRemoval ? 'remove' : 'put', wasThere: own.includes(key), address: desk.addressOf({ areaId: run.scope.areaId, base, name: key, version: 0 }) })),
    result: 'answers', change: null, version: 0,
  }
}

/** What each document gives to the steps after this one. Throws when it did not come into the base. */
function givenBy(step: KeepStep, { documents, result, version }: DoneInBase, base = ''): JsonObject[] {
  const isWaited = waitsForBase(step)
  if (isWaited && result !== 'answers') throw notKept(base, result, documents)
  return documents.map(({ name, what, wasThere, address }) => ({ key: name, wasThere, ...(isWaited && { version: version!, ...(what === 'put' && { address: address! }) }) }))
}

function notKept(base: string, result: DoneInBase['result'], documents: DoneInBase['documents']): StepProblem {
  const it = documents.length === 1 ? 'it' : 'them'
  switch (result) {
    case 'refused':
      return new StepProblem('refused_by_owner', `The owner of the knowledge base "${base}" has said no to this new version, so nothing of it is found there. What stood there before still answers.`)
    case 'unreadable': {
      const bad = documents.filter(({ why }) => why !== undefined)
      const named = bad.slice(0, NAMED).map(({ name, why }) => `"${name}": ${whyNotRead(why!)}`).join(' ')
      return new StepProblem('unreadable', `${bad.length === 1 ? 'This document' : `${bad.length} documents`} did not come into the knowledge base "${base}". ${named}${bad.length > NAMED ? ' …' : ''}${bad.length < documents.length ? ' The others came into it.' : ''}`)
    }
    case 'replaced':
      return new StepProblem('taken_out', `Before the knowledge base "${base}" had ${it} for its readers, somebody took ${documents.length === 1 ? 'the document' : 'one of the documents'} out again.`)
    default:
      return new StepProblem('base_deleted', `The knowledge base "${base}" was deleted before it had ${it} for its readers.`)
  }
}

// --- What may stand in a base -------------------------------------------------------------------------------------------------------------

/** The documents as they may go into the base: what is hidden here, or by this step, is hidden in them. */
async function looked(run: WorkflowRun, work: Work<KeepStep>, all: readonly Said[], signal: AbortSignal): Promise<KeptDocument[]> {
  const { step } = work
  const { content } = run.services
  const { areaId, caseId, runId } = run.scope
  const about = { run: runId, workflow: run.start.workflow }
  const { files, notes } = await filesOf(run, work, all, signal)
  const said = all.map(({ key, name, text, fields }): JsonObject => {
    const file = files.get(key)
    return { key, title: name ?? (file ? titleOf(file.name) : key), ...(text !== null && { text }), ...(file && 'text' in file && { text: file.text }), fields }
  })
  // first what the step hides, so that nobody is asked about it any more
  const { value, ...note } = await content.check({ areaId, caseId, place: 'from_outside', hides: step.hide ?? [], value: withoutSigns(said) as JsonObject[], about }, signal)
  await run.noted(work, 'from_outside', value, note)
  const { value: goes, ...last } = await content.check({ areaId, caseId, place: 'to_system', value: withoutSigns(value), about }, signal)
  const may = withoutSigns(await run.noted(work, 'to_system', goes, oneNote([...notes, last]))) as Array<{ key: string; title: string; text?: string; fields: JsonObject }>
  const documents: KeptDocument[] = []
  for (const [index, { key, title, text, fields }] of may.entries()) {
    if (key !== all[index]!.key) throw new StepProblem('bad_key', KEY_HIDDEN)
    const file = files.get(key)
    const known = fieldsOfStep(fields)
    if ('problem' in known) throw new StepProblem('bad_field', `The document "${key}": ${known.problem}`)
    const marks = text === undefined ? (file as Extract<Kept, { whole: SentFile }>).marks : note.marks.length === 0 ? [] : await marksIn(run, text, signal)
    documents.push({ key, title: titleIn(title, key), content: text === undefined ? asGiven((file as Extract<Kept, { whole: SentFile }>).whole) : { text }, fields: known.fields, readers: step.readers ?? null, marks })
  }
  return documents
}

/** `text`: only what stands in it is kept. */
type Kept = { name: string } & ({ text: string } | { whole: SentFile; marks: string[] })

/** The files of these documents by the keys of the documents, looked at like those that go to a system. */
async function filesOf(run: WorkflowRun, work: Work<KeepStep>, all: readonly Said[], signal: AbortSignal): Promise<{ files: Map<string, Kept>; /** What was found in those that are kept as they are. */ notes: ContentNote[] }> {
  const files = new Map<string, Kept>()
  const notes: ContentNote[] = []
  const asked = all.flatMap(({ key, file }) => (file === null ? [] : [{ key, id: file }]))
  if (asked.length === 0) return { files, notes }
  const { scope, services: { content, filesToSend } } = run
  if (!filesToSend) throw new StepProblem('files_not_here', 'Files cannot be kept on this server.')
  const [found, rules] = [await filesToSend.of(scope, asked.map(({ id }) => id)), await filesToSend.rulesFor(scope)]
  for (const { key, id } of asked) {
    const file = found.get(id)
    if (!file) throw new StepProblem('no_file', (await filesToSend.elsewhere?.(scope, [id])) ?? `This case has no file for the document "${key}" that can be kept: there is none with this number, or somebody still looks into it, or it was refused.`)
    // everybody who may search there, and each agent that works with this base, could read it
    if (isHiddenFromAgents(file)) throw new StepProblem('content_refused', `The file "${file.name}" was opened with a key of the area, and agents may not read it. So it does not come into a knowledge base. Take what may stand there out of it with a step "data".`)
    if (work.step.hide !== undefined || file.isTold) {
      const texts = await filesToSend.textsOf(scope, id, signal)
      const text = texts?.join('\n\n') ?? ''
      if (text.trim() === '') throw new StepProblem('unreadable', `Nobody can read all of the file "${file.name}", so nothing can be hidden in it. It was not kept.`)
      files.set(key, { name: file.name, text })
      continue
    }
    const { value: _, ...note } = await checkedFile({ content, filesToSend }, scope, { field: 'file', file, isOpened: true, rules }, { run: scope.runId, workflow: run.start.workflow }, signal)
    notes.push(note)
    if (note.verdict !== 'pass') {
      await writeNote(run.start, run.services, run.actor, work.name.key, 'to_system', oneNote(notes))
      throw new StepProblem('content_refused', note.gaps.some(({ kind }) => kind === 'file')
        ? `Nobody can read the file "${file.name}", so nobody knows what would come into the knowledge base with it, and the rules of this area do not let it go.`
        : `The file "${file.name}" holds something that the rules of this area hide or ask about, and in a file nothing can be hidden. With "hide", the step keeps its text, without what is named there.`)
    }
    const texts = await filesToSend.textsOf(scope, id, signal)
    files.set(key, { name: file.name, whole: file, marks: texts === null ? [] : await marksIn(run, texts, signal) })
  }
  return { files, notes }
}

/** What looks like an order to a model. The document is kept, and says so on its page: whoever approves it reads it there. */
async function marksIn({ scope: { areaId, caseId }, services: { content } }: WorkflowRun, value: Json, signal: AbortSignal): Promise<string[]> {
  const { marks } = await content.check({ areaId, caseId, place: 'from_outside', hides: [], value }, signal)
  return ORDER_MARKS.filter((mark) => marks.some(({ kind }) => kind === mark))
}

/** `[email 1 kfzqt]` counts the addresses of one case, and nobody can do anything with it elsewhere. */
function withoutSigns(value: Json): Json {
  if (typeof value === 'string') {
    let [text, at] = ['', 0]
    for (const { start, end, kind } of signsIn(value)) {
      text += `${value.slice(at, start)}[${LABELS[kind]}]`
      at = end
    }
    return text + value.slice(at)
  }
  if (Array.isArray(value)) return value.map(withoutSigns)
  return value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withoutSigns(one)])) : value
}

/** One line that is not too long. A document without words for it is called by its key. */
function titleIn(said: string, key: string): string {
  const title = said.replace(/[\s\p{Cc}]+/gu, ' ').trim() || key
  const signs = [...title]
  return signs.length <= LONGEST_TITLE ? title : `${signs.slice(0, LONGEST_TITLE - 1).join('').trimEnd()}…`
}

const asGiven = (file: SentFile): KeptDocument['content'] => ({ name: file.name, type: file.mediaType, size: file.size, digest: file.digest, bytes: () => file.read() })

/** What was found in several files, as one line of the record. */
function oneNote(notes: readonly ContentNote[]): ContentNote {
  const worst = (['refuse', 'ask', 'pass'] as const).find((verdict) => notes.some((note) => note.verdict === verdict))!
  const [harms, checks] = [notes.flatMap((note) => note.harms ?? []), notes.flatMap((note) => note.checks ?? [])]
  const refusedBy = notes.find((note) => note.refusedBy)?.refusedBy
  return {
    verdict: worst, found: notes.flatMap(({ found }) => found), ...(harms.length > 0 && { harms }), ...(checks.length > 0 && { checks }), marks: notes.flatMap(({ marks }) => marks), gaps: notes.flatMap(({ gaps }) => gaps),
    raisesApproval: notes.some(({ raisesApproval }) => raisesApproval), ...(refusedBy && { refusedBy }),
  }
}
