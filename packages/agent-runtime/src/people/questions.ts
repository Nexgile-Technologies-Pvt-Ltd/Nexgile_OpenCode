/**
 * Questions to a person (GTW-4): the `ask` step, and what an approver asks back. The first answer that fits the form counts, and becomes the
 * output of the step.
 */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, Question, QuestionRequest, Questions } from '../contracts/index.ts'
import {
  addDecision, addNotices, addQuestion, addQuestionFile, getQuestion, listQuestionFiles, listSameQuestions, lockInboxOfRun, sha256,
  type AreaTx, type PersonInArea, type QuestionFile, type QuestionRow,
} from '../store/index.ts'
import { askedOfQuestion, askFirst, finishQuestion, scopeOf, stepQuestion } from './change.ts'
import type { PeopleDeps } from './deps.ts'
import { checkAnswer, detailsOf, FORM_LIMITS, formProblem, isFileField, takesKind, type AnswerProblem } from './form.ts'
import { MAY_NOT, NOT_FOUND, refused, type Refused } from './refusals.ts'
import { askedIn, tellRun, toQuestion } from './signals.ts'
import { personIn, TESTER_ROLE } from './testers.ts'
import { planOf } from './times.ts'
import { mayDecide, whoOf } from './who.ts'

type Answered = { kind: 'taken'; question: Question } | { kind: 'late'; question: Question } | Refused

export class PostgresQuestions implements Questions {
  constructor(private readonly deps: PeopleDeps) {}

  /** Rejects when nobody could fill in the form: that is a mistake of the package, not an answer. */
  async ask(request: QuestionRequest): Promise<Question> {
    const problem = formProblem(request.form)
    if (problem !== null) throw new TypeError(`${request.requestKey}: ${problem}`)
    const { areaId, runId } = request.scope
    const kept = await this.deps.store.keep(areaId, `runs/${runId}`, { ...request, fields: Object.keys(request.form.properties as JsonObject) } as unknown as Json)
    const id = await this.deps.store.inArea(areaId, async tx => {
      const now = this.deps.clock.now()
      const { isOver, isTry } = await lockInboxOfRun(tx, runId)
      const known = await getQuestion(tx, { runId, requestKey: request.requestKey })
      if (known) return known.id
      const newId = Bun.randomUUIDv7()
      const { role, standInRole, deadline, end } = request.people
      const standIn = isTry || standInRole === null ? null : whoOf(standInRole)
      const plan = planOf(now, { deadline: new Date(deadline), end: new Date(end), hasStandIn: standIn !== null })
      await addQuestion(
        tx,
        {
          ...plan, id: newId, runId, requestKey: request.requestKey, title: request.title, request: kept, role: isTry ? TESTER_ROLE : whoOf(role), toPeople: null,
          standIn, about: null, askedAt: now, lastStep: null, standInAskedAt: null,
          sameAs: request.same ?? null,
        },
        isOver ? { state: 'withdrawn', reason: 'The run is over.' } : undefined,
      )
      if (isOver) return newId
      const row = (await getQuestion(tx, { id: newId }))!
      await this.deps.record.appendIn(tx, {
        scope: scopeOf(tx, row),
        eventKey: `question.asked:${newId}`,
        actor: { kind: 'system' },
        event: { type: 'question.asked', v: 1, questionId: newId, step: request.requestKey, title: row.title, role, deadline: row.deadlineAt.toISOString() },
      })
      await askFirst(tx, 'question', row, now)
      return newId
    }, 'questions.ask')
    return (await this.get(areaId, id))!
  }

  async get(areaId: string, questionId: string): Promise<Question | null> {
    return await toQuestion(this.deps, areaId, questionId)
  }

  async answer(input: { areaId: string; questionId: string; person: string; answer: Json }): Promise<Answered> {
    const { areaId, questionId } = input
    const answered = await this.answerOne(input)
    if (answered.kind !== 'taken' || answered.question.request.same === undefined) return answered
    // When the program ends in the middle, the rest stays open, and the next answer to one of them counts for all that are left
    for (const other of await this.deps.store.inArea(areaId, (tx) => listSameQuestions(tx, questionId), 'questions.same')) await this.answerOne({ ...input, questionId: other })
    return answered
  }

  private async answerOne(input: { areaId: string; questionId: string; person: string; answer: Json }): Promise<Answered> {
    const { areaId, questionId } = input
    const seen = await this.deps.store.inArea(areaId, async tx => ({ row: await getQuestion(tx, { id: questionId }), files: await listQuestionFiles(tx, questionId) }), 'questions.get')
    if (seen.row === null) return NOT_FOUND
    const asked = await askedIn(this.deps, areaId, seen.row)
    // A large answer goes to the object store before its row names it; what does not fit is never kept
    const files = seen.files.filter(f => f.personId === input.person)
    const checked = checkAnswer(asked.form as unknown as ObjectData, input.answer, files, asked.details)
    const kept = checked.ok ? await this.deps.store.keep(areaId, `runs/${seen.row.runId}`, checked.answer) : null

    const result = await this.deps.store.inArea(areaId, async tx => {
      const now = this.deps.clock.now()
      const row = await stepQuestion(this.deps, tx, (await getQuestion(tx, { id: questionId }, 'wait'))!, now)
      const may = await this.mayAnswer(tx, row, input.person)
      if (!may.may) return { done: refused(may.why, MAY_NOT[may.why]), row }
      if (row.state !== 'open') return { done: 'late' as const, row }
      if (!checked.ok || kept === null) return { done: refusedAnswer(checked.ok ? [] : checked.problems), row }
      const saw = `${asked.title}\n${asked.text}`.replaceAll('\u0000', '\ufffd').toWellFormed()
      await addDecision(tx, {
        id: Bun.randomUUIDv7(), questionId, person: input.person, answer: 'answered', reason: null, wanted: null, role: may.role, ownReason: null, saw, seenDigest: sha256(saw),
        asStandIn: row.role !== null && may.role !== row.role, at: now,
      })
      const after = await finishQuestion(this.deps, tx, row, { state: 'answered', reason: null, answer: kept, value: checked.answer, person: may.person }, now)
      // Who asked back hears that they can go on
      if (row.about) await addNotices(tx, { about: 'approval', id: row.about.approvalId }, 'answered', [row.about.askedBy], now)
      return { done: 'taken' as const, row: after }
    }, 'questions.answer')
    if (result.row.signalDue) await tellRun(this.deps, areaId, 'question', questionId)
    if (typeof result.done !== 'string') return result.done
    return { kind: result.done, question: (await this.get(areaId, questionId))! }
  }

  /** Ends an open question that nobody can answer any more. Its run goes on without an answer. */
  async end({ areaId, questionId, reason }: { areaId: string; questionId: string; reason: string }): Promise<void> {
    await this.deps.store.inArea(areaId, async tx => {
      const row = await getQuestion(tx, { id: questionId }, 'wait')
      if (row?.state === 'open') await finishQuestion(this.deps, tx, row, { state: 'over', reason }, this.deps.clock.now())
    }, 'questions.end')
    await tellRun(this.deps, areaId, 'question', questionId)
  }

  /**
   * Keeps a file for a field of an open question, before the answer that names it by the id which comes back. Only the person who gave it can
   * use it. The bytes go with the run.
   */
  async addFile(input: { areaId: string; questionId: string; person: string; field: string; name: string; type: string; bytes: Uint8Array }): Promise<{ kind: 'taken'; file: QuestionFile } | { kind: 'late' } | Refused> {
    const { areaId, questionId } = input
    if (input.bytes.length === 0) return refused('file_empty', 'This file is empty. Choose the file again.')
    if (input.bytes.length > FORM_LIMITS.fileBytes) return refused('file_too_large', `This file is larger than ${FORM_LIMITS.fileBytes / 1024 / 1024} MB.`)
    const name = fileName(input.name)
    if (name === null) return refused('file_name', 'This file has no name that can be saved. Rename it, and choose it again.')
    const question = await this.deps.store.inArea(areaId, tx => getQuestion(tx, { id: questionId }), 'questions.get')
    if (question === null) return NOT_FOUND
    const { form, details = {} } = await askedIn(this.deps, areaId, question)
    const look = async (tx: AreaTx, hold: 'no' | 'wait') => {
      const row = (await getQuestion(tx, { id: questionId }, hold))!
      const may = await this.mayAnswer(tx, row, input.person)
      if (!may.may) return refused(may.why, MAY_NOT[may.why])
      if (row.state !== 'open') return { kind: 'late' as const }
      if (!isFileField(form as unknown as ObjectData, input.field)) return refused('unknown_field', 'The question has no such field for a file.')
      const { maxBytes, ...kinds } = detailsOf(details, input.field)
      if (!takesKind(kinds, input.type)) return refused('file_kind', `This question does not take such a file, only ${kinds.types!.join(', ')}.`)
      if (maxBytes !== undefined && input.bytes.length > maxBytes) return refused('file_too_large', `This file is larger than ${maxBytes} bytes.`)
      return { kind: 'open' as const, row }
    }
    // Before the bytes are kept, and once more when they are: nobody without a right fills the store, and no row is about a closed question
    const first = await this.deps.store.inArea(areaId, tx => look(tx, 'no'), 'questions.file')
    if (first.kind !== 'open') return first
    const digest = sha256(input.bytes)
    await this.deps.store.objects.put(`${areaId}/runs/${first.row.runId}/${digest}`, input.bytes)
    return await this.deps.store.inArea(areaId, async tx => {
      const now = await look(tx, 'wait')
      if (now.kind !== 'open') return now
      const file: QuestionFile = {
        id: `file-${Bun.randomUUIDv7()}`, questionId, personId: input.person, field: input.field, name, type: /^[\w.+-]+\/[\w.+-]+$/.test(input.type) ? input.type.toLowerCase() : 'application/octet-stream',
        digest, size: input.bytes.length, addedAt: this.deps.clock.now(),
      }
      await addQuestionFile(tx, file)
      return { kind: 'taken', file }
    }, 'questions.file')
  }

  private async mayAnswer(tx: AreaTx, row: QuestionRow, personId: string): Promise<{ may: true; role: string; person: PersonInArea } | { may: false; why: 'not_here' | 'not_asked' | 'not_yet' }> {
    const person = await personIn(tx, personId)
    if (person === null || !person.active) return { may: false, why: 'not_here' }
    if (row.toPeople?.includes(personId) && person.roles.length > 0) return { may: true, role: `person:${personId}`, person }
    const may = mayDecide(askedOfQuestion(row), person)
    if (may.may) return { may: true, role: may.role, person }
    return { may: false, why: may.why === 'not_yet' ? 'not_yet' : 'not_asked' }
  }
}

/** The last part of a path, without what a file system or a header would read as something else. */
function fileName(given: string): string | null {
  const name = given.split(/[/\\]/).at(-1)!.replace(/[\u0000-\u001f\u007f"]/g, '').trim()
  return name === '' || name === '.' || name === '..' ? null : [...name].slice(0, FORM_LIMITS.fileName).join('')
}

const refusedAnswer = (problems: ReadonlyArray<AnswerProblem>): Refused => ({
  kind: 'refused',
  problem: { code: 'answer_refused', message: 'The answer does not fit the form.', details: { problems: problems as unknown as Json } },
})
