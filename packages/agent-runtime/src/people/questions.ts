/**
 * Questions to a person (GTW-4): the `ask` step, and what an approver asks back. The first answer that fits the form counts, and becomes the
 * output of the step.
 */
import { takesType } from '@nexgile/agent-spec/file-kinds'
import { isYes } from '@nexgile/agent-spec/mails'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { brokenIn } from '../content-checks/judged/words.ts'
import { type ContentNote, noteEvent, ofAnswer, saysSomething } from '../content-checks/note.ts'
import type { Json, JsonObject, Question, QuestionRequest, Questions } from '../contracts/index.ts'
import { fileName, ScannerAway, whyRefused } from '../files/index.ts'
import {
  addDecision, addNotices, addQuestion, addQuestionFile, getOutside, getQuestion, isOfStoppedWorker, listQuestionFiles, listSameQuestions, lockInboxOfRun, outsidePerson, packageBehind, settleRunState, sha256,
  type AreaTx, type ClassSaid, type OutsideRow, type PersonInArea, type QuestionFile, type QuestionRow,
} from '../store/index.ts'
import type { AnswerClock, AnswerTimes } from '../work-time/index.ts'
import { askFirst, finishQuestion, keptOutBy, stepQuestion } from './change.ts'
import { askedUntil, type PeopleDeps, scopeOf, timesIn } from './deps.ts'
import { addressesOf, answeredOutside, askOutside, countOutside, lookedAt, noteLooked, personAt, tellNotAsked } from './outside/invite.ts'
import { askInstead } from './outside/steps.ts'
import { harmRefused } from './harm.ts'
import { checkAnswer, detailsOf, FORM_LIMITS, formProblem, isFileField, takesKind, type AnswerProblem } from './form.ts'
import { type AnsweredHere, MAY_NOT, NOT_FOUND, refused, saveable, sayOf, sentenceProblem, whyNotTaken, type Refused } from './refusals.ts'
import { trueAddresses } from './never.ts'
import { mayAnswerNow } from './sight.ts'
import { askedIn, tellRun, toQuestion } from './signals.ts'
import { STOPPED_WORKER } from './taken-back.ts'
import { personIn, TESTER_ROLE } from './testers.ts'
import { planOf } from './times.ts'
import { whoOf } from './who.ts'

/** Who answers: a person of the area, or somebody outside, on the page that a code has opened. `saw`: what stood there. */
type Who = { person: string; here?: AnsweredHere } | { outsideId: string; saw: string }
const nameOf = (who: Who): string => ('person' in who ? who.person : outsidePerson(who.outsideId))
type May = { may: true; role: string; person: Pick<PersonInArea, 'id' | 'name'>; one?: OutsideRow } | { may: false; why: 'not_here' | 'not_asked' | 'not_yet' | 'kept_out' | 'late' }

type Answered = { kind: 'taken'; question: Question } | { kind: 'late'; question: Question } | Refused

export class PostgresQuestions implements Questions {
  constructor(private readonly deps: PeopleDeps) {}

  times(areaId: string, clock: AnswerClock | undefined): AnswerTimes {
    return timesIn(this.deps, areaId)(clock)
  }

  /** Rejects when nobody could fill in the form: that is a mistake of the package, not an answer. */
  async ask(given: QuestionRequest): Promise<Question> {
    const problem = formProblem(given.form)
    if (problem !== null) throw new TypeError(`${given.requestKey}: ${problem}`)
    const { areaId, runId } = given.scope
    const { request, note } = await lookedAt(this.deps, given.scope, given)
    const people = request.outside ? await addressesOf(this.deps, request.scope, request.outside.people) : []
    const never = await trueAddresses(this.deps, request.scope, request.people.never)
    const kept = await this.deps.store.keep(areaId, `runs/${runId}`, { ...request, fields: Object.keys(request.form.properties as JsonObject) } as unknown as Json)
    const id = await this.deps.store.inArea(areaId, async tx => {
      const now = this.deps.clock.now()
      const { isOver, isTry } = await lockInboxOfRun(tx, runId)
      const known = await getQuestion(tx, { runId, requestKey: request.requestKey })
      if (known) return known.id
      const newId = Bun.randomUUIDv7()
      const { role, standInRole } = request.people
      const { clock, ...until } = askedUntil(this.deps, areaId, now, request.people)
      const standIn = isTry || standInRole === null ? null : whoOf(standInRole)
      const plan = planOf(now, { ...until, hasStandIn: standIn !== null }, timesIn(this.deps, areaId)(clock))
      await addQuestion(
        tx,
        {
          ...plan, id: newId, runId, requestKey: request.requestKey, title: request.title, request: kept, role: isTry ? TESTER_ROLE : whoOf(role), toPeople: null,
          standIn, about: null, neverBy: isTry ? [] : await keptOutBy(tx, never), askedAt: now, lastStep: null, standInAskedAt: null, clock,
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
      // it was stopped while it was about to ask: nobody has to answer, and the run hears that
      if (await isOfStoppedWorker(tx, runId, request.requestKey)) {
        await finishQuestion(this.deps, tx, row, { state: 'withdrawn', reason: STOPPED_WORKER, isHeard: true }, now)
        return newId
      }
      if (request.beforeFirstStep) await settleRunState(tx, runId, true)
      await noteLooked(this.deps, tx, row, note)
      if ((note?.verdict === 'refuse' || note?.verdict === 'ask') && given.outside && !isTry) await tellNotAsked(tx, await packageBehind(tx, runId), 'content', '', now)
      // Whoever knows it is outside. Half of the time later, people of the area hear of it too
      const isOutside = !isTry && request.outside !== undefined && (await askOutside(this.deps, tx, row, request.outside, people, until.deadline, now))
      if (!isOutside) await askFirst(this.deps, tx, 'question', row, now)
      return newId
    }, 'questions.ask')
    const question = (await this.get(areaId, id))!
    if (question.state === 'withdrawn') await tellRun(this.deps, areaId, 'question', id)
    return question
  }

  async get(areaId: string, questionId: string): Promise<Question | null> {
    return await toQuestion(this.deps, areaId, questionId)
  }

  /** `here`: they answer on a card in a chat program (CHN-5), and `saw` is what stands on it. `alsoWrite`: goes with the answer that counts, in its transaction. */
  async answer({ person, here, alsoWrite, ...input }: { areaId: string; questionId: string; person: string; answer: Json; here?: AnsweredHere; alsoWrite?(tx: AreaTx): Promise<void> }): Promise<Answered> {
    const { areaId, questionId } = input
    const answered = await this.answerOne({ ...input, who: { person, here }, alsoWrite })
    if (answered.kind !== 'taken' || answered.question.request.same === undefined) return answered
    // When the program ends in the middle, the rest stays open, and the next answer to one of them counts for all that are left
    for (const other of await this.deps.store.inArea(areaId, (tx) => listSameQuestions(tx, questionId), 'questions.same')) await this.answerOne({ ...input, questionId: other, who: { person, here } })
    return answered
  }

  /**
   * Somebody outside the company answers. Their link, their code and their time were looked at before, and are here once more. `declines`: they do not
   * fill in the form, and say why.
   *
   * With a rule of how many of them have to say yes, what they write is kept beside the answers of the others. The one that settles it is the answer
   * of the question.
   */
  async answerOutside({ outsideId, saw, ...input }: { areaId: string; questionId: string; outsideId: string; saw: string } & ({ answer: Json } | { declines: string })): Promise<Answered> {
    if ('declines' in input) {
      const { declines, ...rest } = input
      const reason = declines.trim()
      if (reason === '') return refused('reason_missing', 'A no needs a reason, so that the others can go on.')
      return sentenceProblem(reason) ?? (await this.answerOne({ ...rest, answer: null, declines: reason, who: { outsideId, saw } }))
    }
    return await this.answerOne({ ...input, who: { outsideId, saw } })
  }

  private async answerOne(input: { areaId: string; questionId: string; who: Who; answer: Json; declines?: string; alsoWrite?(tx: AreaTx): Promise<void> }): Promise<Answered> {
    const { store, record, clock, content } = this.deps
    const { areaId, questionId, who } = input
    const person = nameOf(who)
    /** The question as it is now, and the no that this person hears, if there is one. */
    const look = async (tx: AreaTx) => {
      const row = await stepQuestion(this.deps, tx, (await getQuestion(tx, { id: questionId }, 'wait'))!, clock.now())
      const may = await this.mayAnswer(tx, row, who)
      return { row, may: may.may ? may : null, no: !may.may ? (may.why === 'late' ? ('late' as const) : refused(may.why, MAY_NOT[may.why])) : row.state === 'open' ? null : ('late' as const) }
    }
    const seen = await store.inArea(areaId, async tx => ((await getQuestion(tx, { id: questionId })) === null ? null : { ...(await look(tx)), files: await listQuestionFiles(tx, questionId) }), 'questions.get')
    if (seen === null) return NOT_FOUND
    /** The question may have ended by itself in the meantime, and its run hears of that. */
    const told = async (row: QuestionRow, done: Refused | 'taken' | 'late'): Promise<Answered> => {
      if (row.signalDue) await tellRun(this.deps, areaId, 'question', questionId)
      return typeof done === 'string' ? { kind: done, question: (await this.get(areaId, questionId))! } : done
    }
    if (seen.no) return told(seen.row, seen.no)
    const asked = await askedIn(this.deps, areaId, seen.row)
    const files = seen.files.filter(f => f.personId === person)
    const { declines } = input
    // what a business system asks need not be answered, and it hears that
    const fits = declines !== undefined ? { ok: true as const, answer: { reason: declines } } : asked.system !== undefined && input.answer === null ? { ok: true as const, answer: null } : checkAnswer(asked.form as unknown as ObjectData, input.answer, files, asked.details)
    if (!fits.ok) return refusedAnswer(fits.problems)
    // Only what the area lets in is kept: the answer goes into its row, into the record and to the engine (SHP-3)
    const { value: answer, ...note } = await content.check({ areaId, caseId: seen.row.caseId, place: 'input', value: fits.answer, about: { run: seen.row.runId } })
    if (note.verdict === 'refuse') {
      const words = await harmRefused(this.deps, areaId, seen.row, note, fits.answer)
      return refusedContent(note, words, 'outsideId' in who, fits.answer)
    }
    // A large answer goes to the object store before its row names it. Whoever says no without the form has filled in none of its fields
    const said = declines === undefined ? { answer, reason: null } : { answer: null, reason: (answer as { reason: string }).reason }
    const value = declines === undefined ? answer : {}
    const kept = await store.keep(areaId, `runs/${seen.row.runId}`, value)
    const word = 'outsideId' in who ? { ...said, said: declines === undefined && isYes(asked.outside?.yes, fits.answer) ? 'yes' as const : 'no' as const, kept: await store.keep(areaId, `runs/${seen.row.runId}`, said) } : null

    const result = await store.inArea(areaId, async tx => {
      const { row, may, no } = await look(tx)
      if (no || may === null) return { row, no }
      const now = clock.now()
      const here = 'here' in who ? who.here : undefined
      const saw = saveable('saw' in who ? who.saw : (here?.saw ?? `${asked.title}\n${asked.text}`))
      const { one } = may
      if (one && word && (one.enough !== null || declines !== undefined)) {
        await answeredOutside(this.deps, tx, row, one, personAt(asked.outside!, one).email, saw, now, { word })
        await noteLooked(this.deps, tx, row, note, 'input', one.id)
        const how = await countOutside(this.deps, tx, row, now)
        // the others are asked still: too few have said yes, or this one does not answer
        if (how === null || how.kind === 'open') {
          await askInstead(this.deps, tx, row, now)
          return { row, no: null }
        }
      }
      await addDecision(tx, {
        id: Bun.randomUUIDv7(), questionId, person, answer: 'answered', reason: null, wanted: null, role: may.role, ownReason: null, saw, seenDigest: sha256(saw),
        asStandIn: row.role !== null && may.role !== row.role && !one, channel: here?.channel, at: now,
      })
      if (one?.enough === null) await answeredOutside(this.deps, tx, row, one, personAt(asked.outside!, one).email, saw, now)
      const after = await finishQuestion(this.deps, tx, row, { state: 'answered', reason: null, answer: kept, value, person: may.person, ...(here && { channel: here.channel }) }, now)
      if (saysSomething(note) && (one?.enough ?? null) === null) await record.appendIn(tx, { scope: scopeOf(tx, row), actor: { kind: 'system' }, ...noteEvent(row.requestKey, 'input', ofAnswer(note)) })
      // Who asked back hears that they can go on, after each answer: so it is about the question, and the email leads to the approval
      if (row.about) await addNotices(tx, { about: 'question', id: row.id }, 'answered', [row.about.askedBy], now)
      await input.alsoWrite?.(tx)
      return { row: after, no: null }
    }, 'questions.answer')
    return told(result.row, result.no ?? 'taken')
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
  async addFile(input: { areaId: string; questionId: string; field: string; name: string; type: string; bytes: Uint8Array; /** A made-up one, for a try or a test: nobody looks into it. */ told?: QuestionFile['told'] } & ({ person: string } | { outsideId: string })): Promise<{ kind: 'taken'; file: QuestionFile } | { kind: 'late' } | Refused> {
    const { areaId, questionId } = input
    const who: Who = 'person' in input ? { person: input.person } : { outsideId: input.outsideId, saw: '' }
    if (input.bytes.length === 0) return refused('file_empty', 'This file is empty. Choose the file again.')
    if (input.bytes.length > FORM_LIMITS.fileBytes) return refused('file_too_large', `This file is larger than ${FORM_LIMITS.fileBytes / 1024 / 1024} MB.`)
    const name = fileName(input.name)
    if (name === null) return refused('file_name', 'This file has no name that can be saved. Rename it, and choose it again.')
    const question = await this.deps.store.inArea(areaId, tx => getQuestion(tx, { id: questionId }), 'questions.get')
    if (question === null) return NOT_FOUND
    const { form, details = {} } = await askedIn(this.deps, areaId, question)
    const { told = null } = input
    const lookInto = told === null ? (this.deps.looksIntoFiles?.(areaId) ?? null) : null
    /** `type` null: nobody has said yet what it is. */
    const look = async (tx: AreaTx, hold: 'no' | 'wait', type: string | null) => {
      const row = (await getQuestion(tx, { id: questionId }, hold))!
      const may = await this.mayAnswer(tx, row, who)
      if (!may.may && may.why !== 'late') return refused(may.why, MAY_NOT[may.why])
      if (row.state !== 'open' || !may.may) return { kind: 'late' as const }
      if (!isFileField(form as unknown as ObjectData, input.field)) return refused('unknown_field', 'The question has no such field for a file.')
      const { maxBytes, reading: _, ...kinds } = detailsOf(details, input.field)
      if (type !== null && !(lookInto ? takesType(kinds.types, type) : takesKind(kinds, type))) {
        return refused('file_kind', kinds.types ? `This question does not take such a file, only ${kinds.types.join(', ')}.` : 'This file holds a program, and none is taken here.')
      }
      if (maxBytes !== undefined && input.bytes.length > maxBytes) return refused('file_too_large', `This file is larger than ${maxBytes} bytes.`)
      return { kind: 'open' as const, row }
    }
    // Before the bytes are kept, and once more when they are: nobody without a right fills the store, and no row is about a closed question
    const first = await this.deps.store.inArea(areaId, tx => look(tx, 'no', lookInto ? null : input.type), 'questions.file')
    if (first.kind !== 'open') return first
    const id = `file-${Bun.randomUUIDv7()}`
    let { type } = input
    let ofClass: ClassSaid | undefined
    if (lookInto) {
      const found = await lookInto({ id, name, bytes: input.bytes, person: nameOf(who) }).catch((error: unknown) => {
        if (error instanceof ScannerAway) return null
        throw error
      })
      if (found === null) return refused('file_not_looked_at', 'Nobody can look for viruses in this file at the moment, and none is taken without. Choose it again in a few minutes.')
      if (found.state === 'refused') return refused('file_refused', whyRefused(found))
      type = found.type
      ofClass = found.ofClass
      const second = await this.deps.store.inArea(areaId, tx => look(tx, 'no', type), 'questions.file')
      if (second.kind !== 'open') return second
    }
    const digest = sha256(input.bytes)
    await this.deps.store.objects.put(`${areaId}/runs/${first.row.runId}/${digest}`, input.bytes)
    return await this.deps.store.inArea(areaId, async tx => {
      const now = await look(tx, 'wait', type)
      if (now.kind !== 'open') return now
      const file: QuestionFile = {
        id, questionId, personId: nameOf(who), field: input.field, name, type: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type.toLowerCase() : 'application/octet-stream',
        digest, size: input.bytes.length, told, reading: detailsOf(details, input.field).reading ?? null, addedAt: this.deps.clock.now(),
      }
      await addQuestionFile(tx, file)
      if (ofClass) await this.deps.classes?.raiseByFile(tx, now.row.runId, file, ofClass)
      return { kind: 'taken', file }
    }, 'questions.file')
  }

  private async mayAnswer(tx: AreaTx, row: QuestionRow, who: Who): Promise<May> {
    if ('outsideId' in who) {
      const one = await getOutside(tx, who.outsideId, { hold: true })
      if (one?.about !== 'question' || one.aboutId !== row.id) return { may: false, why: 'not_asked' }
      return one.state === 'asked' && one.endsAt > this.deps.clock.now() ? { may: true, role: 'outside', person: { id: outsidePerson(one.id), name: '' }, one } : { may: false, why: 'late' }
    }
    const personId = who.person
    const person = await personIn(tx, personId, this.deps.clock.now())
    if (person === null) return { may: false, why: 'not_here' }
    const may = mayAnswerNow(row, person)
    return may.may ? { may: true, role: may.role, person } : may
  }
}

const NOT_TAKEN = 'The rules of this area do not take what stands here, such as the number of a card.'
/** Nothing of it is kept, so the person can write it in another way. `words`: what the area says to whoever wrote a text that can hurt somebody. */
function refusedContent(note: ContentNote, words: string | null, isOutside: boolean, answer: Json): Refused {
  // the place is a JSON pointer such as `/lines/0`, and the name of a field has no other characters than letters, digits and underscores
  const places = [...note.found.filter(({ rule }) => rule === 'refuse').flatMap(({ paths }) => paths), ...brokenIn(note).map(({ path }) => path)]
  const fields = [...new Set(places.map((path) => path.split('/')[1] ?? ''))]
  const problems: AnswerProblem[] = fields.map(field => ({ field, code: 'not_taken', message: NOT_TAKEN }))
  const said = isOutside ? (words ?? NOT_TAKEN) : [`The answer was not kept. ${whyNotTaken(note)}`, ...(words === null ? [] : [words])].join(' ')
  // nobody outside hears what the checks of the company are called and why they said no
  const say = isOutside ? { ...(words !== null && { say: words }) } : sayOf(note, words, answer)
  return { kind: 'refused', problem: { code: 'content_refused', message: said, details: { problems: problems as unknown as Json, ...say } } }
}
const refusedAnswer = (problems: ReadonlyArray<AnswerProblem>): Refused => ({
  kind: 'refused',
  problem: { code: 'answer_refused', message: 'The answer does not fit the form.', details: { problems: problems as unknown as Json } },
})
