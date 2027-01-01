/**
 * What people say about the class of a case and of a file in it (GRD-3): one person gives a higher one, and a lower one needs a reason and a second person. Everything stands in the
 * record of the run in which it was said.
 *
 * - Whoever asks has to see the case: a request of a person reads without the cases that they may not see (`store/viewer.ts`), and hears that such a run is not there.
 * - A case is never lower than a file in it, nor than a run that it has begun: what stands in those is in the case. So they go down first.
 * - What two people have set aside says nothing any more. Something new with a class does, so a case can go up again after it went down.
 */
import { classesOf, type InformationClass, nameOfClass, rankOfClass, schemeOf } from '@nexgile/agent-spec/classes'
import { randomUUID } from 'node:crypto'
import type { Actor, Clock, RunEvent, RunScope } from '../contracts/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import {
  type AreaTx, askLowerClass, asRuntime, type ClassChangeRow, classedFilesOf, classesOfCases, classesOfFiles, type ClassMarkRow, endClassChange, type FileClassFrom, getClassChange, getRelease, getRun, hasHigherBelow, holdRun, listClassChanges, listClassMarks, lowerClass,
  setFileClass, type Store,
} from '../store/index.ts'
import type { ClassDesk } from './desk.ts'
import { tellClasses } from './told.ts'

export interface ClassChangesOptions {
  store: Store
  clock: Clock
  record: Pick<StoredRunRecord, 'appendIn'>
  classes: Pick<ClassDesk, 'isOn' | 'raiseIn' | 'rulesOf'>
}

/** `off`: the area has no rules for classes. `gone`: there is no such run, file or question. `changed`: somebody or something was faster. `open`: a question about it is open. `own`: nobody decides about what they have asked for. */
export type ClassProblem =
  | { problem: 'off' | 'gone' | 'changed' | 'open' | 'own' | 'not_yours' | 'files_first' | 'runs_first' | 'closed' }
  | { problem: 'not_usable'; field: string; message: string }

export interface ClassOfCase {
  class: InformationClass | null
  /** Why, the highest class first. */
  marks: ClassMarkRow[]
  files: Array<{ id: string; name: string; class: InformationClass; from: FileClassFrom }>
  /** Who wanted a lower class, the newest first. */
  changes: ClassChangeRow[]
}

export const CLASS_REASON_LIMIT = 2_000
interface Where {
  runId: string
  /** Of the case of this run. Left out: it is about the case itself. */
  fileId?: string | undefined
}
export const isClassProblem = (one: object): one is ClassProblem => 'problem' in one

const OPEN_SHOWN = 200

export class ClassChanges {
  constructor(private readonly options: ClassChangesOptions) {}

  /** The classes that somebody can choose here, from the lowest to the highest. Empty: the area has no rules for them. */
  choices(areaId: string): InformationClass[] {
    const [first] = this.options.classes.rulesOf(areaId)
    return first ? classesOf(first.scheme) : []
  }

  /** Null: there is no such run, or whoever asks may not see it. */
  async of(areaId: string, runId: string): Promise<ClassOfCase | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run) return null
      const { caseId } = run
      const [classes, marks, files, changes] = [await classesOfCases(tx, [caseId]), await listClassMarks(tx, caseId), await classedFilesOf(tx, caseId), await listClassChanges(tx, { caseId })]
      return { class: classes.get(caseId) ?? null, marks, files, changes }
    }, 'classes.page')
  }

  /** A question for a lower class. Null: there is none, or whoever asks may not see the case. */
  about(areaId: string, changeId: string): Promise<ClassChangeRow | null> {
    return this.options.store.inArea(areaId, (tx) => getClassChange(tx, changeId), 'classes.change')
  }

  /** What waits for a second person in the area, the newest 200 first. `more`: older ones wait too, and come into the list when these are decided. */
  async open(areaId: string): Promise<{ changes: ClassChangeRow[]; more: boolean }> {
    const found = await this.options.store.inArea(areaId, (tx) => listClassChanges(tx, 'open', OPEN_SHOWN + 1), 'classes.open')
    return { changes: found.slice(0, OPEN_SHOWN), more: found.length > OPEN_SHOWN }
  }

  /** A person says that the case, or a file in it, has this class. It counts at once. The same class once more changes nothing. */
  async raise(areaId: string, where: Where, { to, person }: { to: InformationClass; person: string }): Promise<{ class: InformationClass } | ClassProblem> {
    const { classes, clock } = this.options
    const wrong = this.wrongClass(areaId, to)
    if (wrong) return wrong
    return this.change(areaId, where, async (tx, { scope, now }) => {
      if (now === to) return { class: to }
      if (now !== null && rankOfClass(to) < rankOfClass(now)) return { problem: 'not_usable', field: 'class', message: `is lower than ${nameOfClass(now)}, which it has. Ask for a lower class with a reason, and another person decides` }
      const { runId, caseId } = scope
      if (where.fileId !== undefined) await setFileClass(tx, where.fileId, { class: to, rank: rankOfClass(to), from: 'person' })
      // beside what the file says by itself: that can have been set aside before
      await classes.raiseIn(tx, caseId, { class: to, source: 'person', sourceId: person, mark: `person ${randomUUID()}`, runId })
      await tellClasses(tx, this.options.record, scope)
      await this.outdate(tx, scope, where.fileId ?? null, clock.now())
      return { class: to }
    })
  }

  /** A person wants a lower class. Until another person agrees, the one that it has holds. */
  async ask(areaId: string, where: Where, { from, to, reason, person }: { from: InformationClass; to: InformationClass | null; reason: string; person: string }): Promise<{ change: ClassChangeRow } | ClassProblem> {
    const wrong = to && this.wrongClass(areaId, to)
    if (wrong) return wrong
    const words = reason.trim()
    if (words === '' || words.length > CLASS_REASON_LIMIT) return { problem: 'not_usable', field: 'reason', message: words === '' ? 'says why the class goes down, so that the second person can decide' : `is longer than ${CLASS_REASON_LIMIT.toLocaleString('en')} characters` }
    return this.change(areaId, where, async (tx, { scope, now }) => {
      const { caseId, runId } = scope
      const fileId = where.fileId ?? null
      const open = (await listClassChanges(tx, { caseId })).find((one) => one.decision === null && one.fileId === fileId)
      if (open) return open.askedBy === person && open.from === from && open.to === to && open.reason === words ? { change: open } : { problem: 'open' }
      if (now !== from) return { problem: 'changed' }
      if (to !== null && rankOfClass(to) >= rankOfClass(from)) return { problem: 'not_usable', field: 'class', message: `is not lower than ${nameOfClass(from)}` }
      const above = await this.above(tx, caseId, fileId, to)
      if (above) return above
      const change = await askLowerClass(tx, { id: randomUUID(), of: { caseId, fileId }, runId, from, to, reason: words, askedBy: person, at: this.options.clock.now() })
      if (!change) return { problem: 'open' }
      await this.tell(tx, scope, `case.class_asked:${change.id}`, { kind: 'person', id: person }, { type: 'case.class_asked', v: 1, change: change.id, file: fileId, before: from, class: to, person, reason: words })
      return { change }
    })
  }

  /** Another person agrees or does not. Whoever has asked can take it back. The same answer of the same person once more changes nothing. */
  async decide(areaId: string, changeId: string, { decision, note, person }: { decision: 'approved' | 'rejected' | 'withdrawn'; note: string | null; person: string }): Promise<{ change: ClassChangeRow } | ClassProblem> {
    const words = note?.trim() || null
    if (words && words.length > CLASS_REASON_LIMIT) return { problem: 'not_usable', field: 'note', message: `is longer than ${CLASS_REASON_LIMIT.toLocaleString('en')} characters` }
    const seen = await this.about(areaId, changeId)
    if (!seen) return { problem: 'gone' }
    const { runId, fileId, from, to, askedBy } = seen
    return this.change(areaId, { runId, ...(fileId !== null && { fileId }) }, async (tx, { scope, now }) => {
      const held = (await getClassChange(tx, changeId))!
      if (held.decision !== null) return held.decision === decision && held.decidedBy === person ? { change: held } : { problem: 'closed' }
      if (decision === 'withdrawn' ? askedBy !== person : askedBy === person) return { problem: decision === 'withdrawn' ? 'not_yours' : 'own' }
      const at = this.options.clock.now()
      if (decision === 'approved') {
        if (now !== from) {
          await this.outdate(tx, scope, fileId, at)
          return { problem: 'changed' }
        }
        const above = await this.above(tx, scope.caseId, fileId, to)
        if (above) return above
      }
      await this.end(tx, scope, held, { decision, by: person, note: words, at })
      if (decision === 'approved') {
        const lower = to === null ? null : { class: to, rank: rankOfClass(to) }
        if (fileId !== null) await setFileClass(tx, fileId, lower && { ...lower, from: 'person' })
        await lowerClass(tx, scope.caseId, { to: lower, changeId, at, ...(fileId !== null && { files: [fileId] }) })
      }
      return { change: (await getClassChange(tx, changeId))! }
    }, { isOver: true })
  }

  // --- Small parts ----------------------------------------------------------------------------------------------------------------------------------------

  private wrongClass(areaId: string, to: InformationClass): ClassProblem | null {
    const choices = this.choices(areaId)
    if (choices.length === 0) return { problem: 'off' }
    return choices.includes(to) ? null : { problem: 'not_usable', field: 'class', message: `is no class of "${schemeOf(choices[0]!)}"` }
  }

  /**
   * One transaction about the class of a case or a file, for somebody who sees it. The run is held first, as everywhere, so that two people come one after the other. What is written
   * can hide the case from the very person who has said it, so it is written as the Runtime. `isOver`: also where the area has no rules any more, so that nothing stays open for ever.
   */
  private async change<T extends object>(areaId: string, { runId, fileId }: Where, work: (tx: AreaTx, it: { scope: RunScope; now: InformationClass | null }) => Promise<T | ClassProblem>, { isOver = false } = {}): Promise<T | ClassProblem> {
    const { store, classes } = this.options
    if (!isOver && !classes.isOn(areaId)) return { problem: 'off' }
    const seen = await store.inArea(areaId, async (tx) => (await getRun(tx, runId)) !== null && (fileId === undefined || (await classesOfFiles(tx, [fileId])).length > 0), 'classes.seen')
    if (!seen) return { problem: 'gone' }
    return asRuntime(() =>
      store.inArea(areaId, async (tx) => {
        const run = (await holdRun(tx, runId)) && (await getRun(tx, runId))
        const release = run && (await getRelease(tx, run.releaseId))
        if (!release) return { problem: 'gone' }
        const { caseId } = run
        const scope: RunScope = { areaId, runId, caseId, releaseDigest: release.digest }
        if (fileId === undefined) return work(tx, { scope, now: (await classesOfCases(tx, [caseId])).get(caseId) ?? null })
        const [file] = await classesOfFiles(tx, [fileId])
        return file?.caseId === caseId ? work(tx, { scope, now: file.class }) : { problem: 'gone' }
      }, 'classes.person'))
  }

  /** What stands in the case and has a higher class than this one. */
  private async above(tx: AreaTx, caseId: string, fileId: string | null, to: InformationClass | null): Promise<ClassProblem | null> {
    if (fileId !== null) return null
    const rank = to === null ? -1 : rankOfClass(to)
    if ((await classedFilesOf(tx, caseId)).some((file) => rankOfClass(file.class) > rank)) return { problem: 'files_first' }
    return (await hasHigherBelow(tx, caseId, rank)) ? { problem: 'runs_first' } : null
  }

  /** Nobody can agree any more to a question that was asked about another class. */
  private async outdate(tx: AreaTx, scope: RunScope, fileId: string | null, at: Date): Promise<void> {
    for (const one of await listClassChanges(tx, { caseId: scope.caseId })) if (one.decision === null && one.fileId === fileId) await this.end(tx, scope, one, { decision: 'outdated', by: null, note: null, at })
  }

  private async end(tx: AreaTx, scope: RunScope, { id, fileId, from, to, askedBy }: ClassChangeRow, { decision, by, note, at }: { decision: NonNullable<ClassChangeRow['decision']>; by: string | null; note: string | null; at: Date }): Promise<void> {
    await endClassChange(tx, id, { decision, by, note: note ?? undefined, at })
    const event: RunEvent = { type: 'case.class_decided', v: 1, change: id, file: fileId, before: from, class: to, decision, askedBy, person: by, note }
    await this.tell(tx, scope, `case.class_decided:${id}`, by === null ? { kind: 'system' } : { kind: 'person', id: by }, event)
  }

  private async tell(tx: AreaTx, scope: RunScope, eventKey: string, actor: Actor, event: RunEvent): Promise<void> {
    await this.options.record.appendIn(tx, { scope, eventKey, actor, event })
  }
}
