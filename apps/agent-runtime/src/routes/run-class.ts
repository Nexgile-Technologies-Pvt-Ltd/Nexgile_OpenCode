/**
 * The class of a case and of a file in it (GRD-3): why it has it, a higher one that a person gives, and a lower one that a second person agrees to. docs/agents/classes-of-information.md
 * is the page. Whoever may not see a class hears that such a run is not there, as everywhere.
 */
import { CLASS_REASON_LIMIT, type ClassOfCase, type ClassProblem, isClassProblem } from '@nexgile/agent-runtime/classes'
import { type ClassChangeRow, getFiles, listRuns } from '@nexgile/agent-runtime/store'
import { needsOf, rankOfClass } from '@nexgile/agent-spec/classes'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { rolesOf } from '../runs/may-see.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { Class, NamedClass, namedClass } from './classes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

const FEATURE = 'organization_rules'
const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const

const Change = z.object({
  id: z.string(),
  run: Id,
  /** Null: it is about the case itself. */
  file: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
  from: NamedClass,
  /** Null: none. */
  to: NamedClass.nullable(),
  reason: z.string(),
  asked: z.object({ by: ChangedBy, at: Time }),
  /** Null: it waits for a second person. `outdated`: the class has changed in the meantime, so nobody can agree any more. */
  decided: z.object({ decision: z.enum(['approved', 'rejected', 'withdrawn', 'outdated']), by: ChangedBy.nullable(), at: Time, note: z.string().nullable() }).nullable(),
  /** What the caller can do with it. */
  may: z.array(z.enum(['decide', 'withdraw'])),
})

const Answer = z.object({
  /** Null: the case has none. */
  class: NamedClass.nullable(),
  /** Those that somebody can choose here, from the lowest to the highest. Empty: the area has no rules for classes. */
  choices: z.array(NamedClass),
  /** What has to hold for a text of this class. Null for each part: nothing is asked. */
  needs: z.object({ connections: z.array(z.string()).nullable(), labels: z.array(z.string()), systems: z.array(z.string()).nullable(), roles: z.array(z.string()).nullable() }).nullable(),
  /** What has said it, the highest first. */
  why: z.array(z.object({
    class: NamedClass,
    /** `people`: one has asked for this lower class, and another one has agreed. */
    because: z.enum(['text', 'file', 'not_read', 'document', 'workflow', 'person', 'people', 'run', 'kept']),
    /** The file or the person. */
    name: z.string().nullable(),
    at: Time,
    /** Two people have said that it does not count any more. */
    isSetAside: z.boolean(),
  })),
  files: z.array(z.object({ id: z.string(), name: z.string(), class: NamedClass, from: z.enum(['text', 'copy', 'person', 'not_read']) })),
  changes: z.array(Change),
  /** The caller can give a higher class, and ask for a lower one. */
  mayChange: z.boolean(),
})

const isChanger = (caller: Caller, area: string): boolean => caller.kind === 'person' && rolesOf(caller, area).has('operator')

function changed(row: ClassChangeRow, { names, files, caller, area }: { names: ReadonlyMap<string, string>; files: ReadonlyMap<string, string>; caller: Caller; area: string }): z.input<typeof Change> {
  const by = (id: string) => ({ id, name: names.get(id) ?? null })
  const isOpen = row.decision === null && isChanger(caller, area)
  return {
    id: row.id, run: row.runId, file: row.fileId === null ? null : { id: row.fileId, name: files.get(row.fileId) ?? null }, from: namedClass(row.from), to: row.to && namedClass(row.to), reason: row.reason,
    asked: { by: by(row.askedBy), at: row.askedAt },
    decided: row.decision && { decision: row.decision, by: row.decidedBy === null ? null : by(row.decidedBy), at: row.decidedAt!, note: row.note },
    may: !isOpen ? [] : 'id' in caller && row.askedBy === caller.id ? ['withdraw'] : ['decide'],
  }
}
const peopleOf = (changes: readonly ClassChangeRow[]): string[] => changes.flatMap(({ askedBy, decidedBy }) => (decidedBy === null ? [askedBy] : [askedBy, decidedBy]))

async function answerOf(runtime: Runtime, area: string, caller: Caller, { class: now, marks, files, changes }: ClassOfCase): Promise<z.input<typeof Answer>> {
  const names = await namesIn(runtime, area, [...peopleOf(changes), ...marks.flatMap(({ source, sourceId }) => (source === 'person' && sourceId !== null ? [sourceId] : []))])
  const fileNames = new Map(files.map(({ id, name }) => [id, name]))
  const needs = now && needsOf(runtime.classes.rulesOf(area), now)
  return {
    class: now && namedClass(now),
    choices: runtime.classChanges.choices(area).map(namedClass),
    needs: needs && { connections: needs.connections && [...needs.connections], labels: [...needs.labels], systems: needs.systems && [...needs.systems], roles: needs.roles && [...needs.roles] },
    why: marks.map(({ class: one, source, sourceId, at, isSetAside }) => ({ class: namedClass(one), because: source === 'person' && changes.some(({ id }) => id === sourceId) ? 'people' : source, name: (sourceId !== null && (source === 'person' ? names : fileNames).get(sourceId)) || null, at, isSetAside })),
    files: files.toSorted((a, b) => rankOfClass(b.class) - rankOfClass(a.class)).map(({ id, name, class: one, from }) => ({ id, name, class: namedClass(one), from })),
    changes: changes.map((row) => changed(row, { names, files: fileNames, caller, area })),
    mayChange: runtime.classes.isOn(area) && isChanger(caller, area),
  }
}

const WHY_NOT: Record<Exclude<ClassProblem['problem'], 'not_usable' | 'off' | 'gone'>, string> = {
  changed: 'The class has changed in the meantime. Look at it again.',
  open: 'Somebody has asked for a lower class already. Another person decides about it first.',
  own: 'You have asked for it yourself, so another person decides.',
  not_yours: 'Only whoever has asked can take it back.',
  files_first: 'A file in this case has a higher class. Ask for a lower class of the file first.',
  runs_first: 'A run that belongs to this one has a higher class. Ask for a lower class there first.',
  closed: 'Somebody has decided about it already.',
}

/** Answers what was done, or throws why it was not. */
function done<T extends object>(result: T | ClassProblem): T {
  if (!isClassProblem(result)) return result
  if (result.problem === 'not_usable') {
    const { field, message } = result
    throw new HttpError('bad_request', `"${field}" ${message}.`, { fields: [{ field, message }] })
  }
  if (result.problem === 'gone') throw new HttpError('not_found', 'There is no such run, file or question in this area.')
  if (result.problem === 'off') throw new HttpError('conflict', 'This area has no rules for classes of information.', { reason: 'no_rules' })
  throw new HttpError('conflict', WHY_NOT[result.problem], { reason: result.problem })
}

const file = z.string().max(100).describe('A file of the case. Left out: the case itself.').optional()

export const runClassRoutes = [
  route({
    id: 'runs.class',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/class',
    feature: FEATURE,
    who: { kind: 'any_role' },
    summary: 'The class of information that the case of a run has, such as PROTECTED: what has said it, what holds for it, its files with a class, and who wanted a lower one.',
    params: RunPath,
    answer: Answer,
    async handle({ runtime, area, caller, params: { run } }) {
      const isHere = await runtime.store.inArea(area, (tx) => isThere(tx, run, caller, area), 'runs.check')
      const found = isHere ? await runtime.classChanges.of(area, run) : null
      if (!found) throw noSuchRun()
      return answerOf(runtime, area, caller, found)
    },
  }),
  route({
    id: 'runs.raise_class',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/class',
    feature: FEATURE,
    who: CHANGERS,
    summary: 'Gives the case, or a file in it, a higher class. It counts at once: whoever may not see this class does not see the case any more, also not the person who has said it.',
    params: RunPath,
    body: z.strictObject({ class: Class, file }),
    answer: z.object({ class: NamedClass, /** False: the case is not there any more for the person who has said it, because their roles do not see this class. */ isSeen: z.boolean() }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { run }, body }) {
      const { class: now } = done(await runtime.classChanges.raise(area, { runId: run, fileId: body.file }, { to: body.class, person: personOf(caller).id }))
      return { class: namedClass(now), isSeen: !runtime.classes.hiddenFrom(area, rolesOf(caller, area)).includes(now) }
    },
  }),
  route({
    id: 'runs.ask_lower_class',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/class-changes',
    feature: FEATURE,
    who: CHANGERS,
    summary: 'Asks for a lower class of the case, or of a file in it, with a reason. Until another person agrees, the one that it has holds.',
    params: RunPath,
    /** `from`: the class that the person has before them. `to`: null for none. */
    body: z.strictObject({ from: Class, to: Class.nullable(), reason: reason('says why the class goes down, so that the second person can decide'), file }),
    answer: z.object({ change: z.string() }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { run }, body }) {
      const words = await wordsAbout(runtime, area, run, body.reason)
      const { change } = done(await runtime.classChanges.ask(area, { runId: run, fileId: body.file }, { from: body.from, to: body.to, reason: words, person: personOf(caller).id }))
      return { change: change.id }
    },
  }),
  route({
    id: 'class_changes.list',
    method: 'GET',
    path: '/api/v1/areas/:area/class-changes',
    feature: FEATURE,
    who: { kind: 'roles', roles: ['operator', 'auditor'] },
    summary: 'The questions for a lower class that wait for a second person, the newest first, 200 at most.',
    answer: z.object({ changes: z.array(Change.extend(RunNames)), more: z.boolean().describe('Older ones wait too. They come into the list when these are decided.') }),
    async handle({ runtime, area, caller }) {
      const { changes: rows, more } = await runtime.classChanges.open(area)
      if (rows.length === 0) return { changes: [], more }
      const names = await namesIn(runtime, area, peopleOf(rows))
      const { runs, files } = await runtime.store.inArea(area, async (tx) => {
        const found = await getFiles(tx, rows.flatMap(({ fileId }) => (fileId === null ? [] : [fileId])))
        return { runs: await listRuns(tx, { ids: [...new Set(rows.map(({ runId }) => runId))], limit: rows.length }), files: new Map([...found].map(([id, { name }]) => [id, name])) }
      }, 'classes.runs')
      return { changes: rows.map((row) => ({ ...changed(row, { names, files, caller, area }), ...runNames(runs.find(({ id }) => id === row.runId)) })), more }
    },
  }),
  route({
    id: 'class_changes.decide',
    method: 'POST',
    path: '/api/v1/areas/:area/class-changes/:change/decision',
    feature: FEATURE,
    who: CHANGERS,
    summary: 'Agrees to a lower class, or does not. Nobody decides about what they have asked for themselves, but they can take it back.',
    params: z.object({ area: z.string(), change: z.uuid() }),
    body: z.strictObject({ decision: z.enum(['approved', 'rejected', 'withdrawn']), note: z.string().trim().max(CLASS_REASON_LIMIT).optional() }),
    answer: z.object({ decision: z.enum(['approved', 'rejected', 'withdrawn']) }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { change }, body }) {
      const about = await runtime.classChanges.about(area, change)
      if (!about) throw new HttpError('not_found', 'There is no such question in this area.')
      const note = body.note ? await wordsAbout(runtime, area, about.runId, body.note, 'note') : null
      done(await runtime.classChanges.decide(area, change, { decision: body.decision, note, person: personOf(caller).id }))
      return { decision: body.decision }
    },
  }),
]
