/**
 * What a business system asks before it does the work, such as an MCP server that wants to know a floor before it books a room (CNX-11). A
 * person can need hours for that, and no call waits so long. So the call ends with the question, a person gets it in their inbox, and when
 * the run goes on, the same call is sent once more with the answer.
 *
 * It is for the person for whom the work is done, or else for the operators. The words are those of the system: they stand in the question
 * as what they are, words from outside.
 */
import { askedAbout } from '@nexgile/agent-spec/own-questions'
import type { AnsweredBack, AskedBack, Clock, Json, JsonObject, Questions, RunScope } from '../contracts/index.ts'
import { OPERATOR_ROLE } from '../people/index.ts'
import { addAskedRound, type AskedRound, type AskedWork, type AreaTx, getAskedWork, getQuestion, listAskedRounds, noteAskedRead, type Store, unsaveableIn } from '../store/index.ts'
import { type AskedForm, formOfAsked, toSystem } from './asked-form.ts'
import { wantsSecret } from './asked-secret.ts'
import type { AsksBack } from './parts.ts'

/** So often a system may ask about the same work, and so much at once. */
export const MOST_ROUNDS = 10
const MOST_AT_ONCE = 5
const MOST_BYTES = 200_000
const WAIT_MS = { standIn: 86_400_000, end: 14 * 86_400_000 }

export interface AskedBackDeps {
  store: Pick<Store, 'inArea' | 'load'>
  questions: Pick<Questions, 'ask'>
  clock: Pick<Clock, 'now'>
}

const workOf = ({ scope: { runId }, requestKey, retries }: Parameters<AsksBack['keep']>[0]): AskedWork => ({ runId, requestKey, retries })
/** The question about the one of a round that stands at this place. */
const questionKey = ({ requestKey, retries }: AskedWork, round: number, at: number): string => `${requestKey}/asks-${retries > 0 ? `${retries}-` : ''}${round}-${at + 1}`
const formOf = (request: JsonObject): AskedForm => formOfAsked(request)!

export class StoredAsksBack implements AsksBack {
  constructor(private readonly deps: AskedBackDeps) {}

  async standing(work: Parameters<AsksBack['standing']>[0], about: Parameters<AsksBack['standing']>[1]): ReturnType<AsksBack['standing']> {
    const { questions, clock } = this.deps
    const { scope } = work
    const answers: AnsweredBack[] = []
    for (const { round, asks } of await this.rounds(scope.areaId, workOf(work))) {
      const responses: Array<[string, JsonObject]> = []
      for (const [at, [name, request]] of Object.entries(asks.requests).entries()) {
        const { message, form, details, fields } = formOf(request)
        const now = clock.now().getTime()
        const question = await questions.ask({
          scope,
          requestKey: questionKey(workOf(work), round, at),
          ...askedAbout('system', { system: about.connection, tool: about.title, message }),
          form: form as unknown as JsonObject,
          details,
          system: about.connection,
          people: about.personId === null
            ? { role: OPERATOR_ROLE, standInRole: null, deadline: after(now, WAIT_MS.end), end: after(now, WAIT_MS.end), ours: true }
            : { role: `person:${about.personId}`, standInRole: about.isOwn ? null : OPERATOR_ROLE, deadline: after(now, about.isOwn ? WAIT_MS.end : WAIT_MS.standIn), end: after(now, WAIT_MS.end), ours: true },
        })
        if (question.state === 'open') return { kind: 'open', questionId: question.questionId }
        if (question.state !== 'answered') return { kind: 'no', message: `The system "${about.connection}" asked something before it did this, and nobody answered in time. Nothing was done.` }
        responses.push([name, toSystem({ fields }, question.answer)])
      }
      answers.push({ ...asks, responses: Object.fromEntries(responses) })
    }
    return { kind: 'ready', answers }
  }

  async answers(work: Parameters<AsksBack['answers']>[0]): Promise<{ answers: AnsweredBack[]; isOpen: boolean }> {
    return this.answersOf(work.scope.areaId, workOf(work))
  }

  async answersOfRead(areaId: string, observationId: string): Promise<AnsweredBack[]> {
    const work = await this.deps.store.inArea(areaId, (tx) => getAskedWork(tx, observationId), 'asked_back.of_read')
    return work === null ? [] : (await this.answersOf(areaId, work)).answers
  }

  async keep(work: Parameters<AsksBack['keep']>[0], round: number, asks: AskedBack): Promise<string | null> {
    const requests = Object.values(asks.requests)
    if (round > MOST_ROUNDS) return `The system has asked ${MOST_ROUNDS} times something back, and did not do the work. Nobody is asked again.`
    if (requests.some(wantsSecret)) return 'The system asks for a password, a key or a card. Nobody writes that into a form here, so nobody is asked.'
    if (requests.length > MOST_AT_ONCE || Buffer.byteLength(JSON.stringify(asks)) > MOST_BYTES || unsaveableIn(asks) !== null || requests.some((request) => formOfAsked(request) === null)) return 'The system asks something back for which there is no form here, so nobody can answer it.'
    await this.deps.store.inArea(work.scope.areaId, (tx) => addAskedRound(tx, workOf(work), { round, asks, at: this.deps.clock.now() }), 'asked_back.keep')
    return null
  }

  async noteRead(work: Parameters<AsksBack['noteRead']>[0], observationId: string): Promise<void> {
    await this.deps.store.inArea(work.scope.areaId, (tx) => noteAskedRead(tx, workOf(work), observationId), 'asked_back.read')
  }

  private rounds(areaId: string, work: AskedWork): Promise<AskedRound[]> {
    return this.deps.store.inArea(areaId, (tx) => listAskedRounds(tx, work), 'asked_back.rounds')
  }

  /** The rounds that were answered, without asking anybody. */
  private async answersOf(areaId: string, work: AskedWork): Promise<{ answers: AnsweredBack[]; isOpen: boolean }> {
    const { store } = this.deps
    const answers: AnsweredBack[] = []
    for (const { round, asks } of await this.rounds(areaId, work)) {
      const requests = Object.entries(asks.requests)
      const asked = await store.inArea(areaId, async (tx: AreaTx) => {
        const rows = []
        for (const at of requests.keys()) rows.push(await getQuestion(tx, { runId: work.runId, requestKey: questionKey(work, round, at) }))
        return rows
      }, 'asked_back.answers')
      if (asked.some((row) => row?.state !== 'answered')) return { answers, isOpen: true }
      const given = await Promise.all(asked.map((row): Promise<Json> | null => (row!.answer === undefined ? null : store.load(areaId, row!.answer))))
      answers.push({ ...asks, responses: Object.fromEntries(requests.map(([name, request], at) => [name, toSystem(formOf(request), given[at]!)])) })
    }
    return { answers, isOpen: false }
  }
}

const after = (now: number, ms: number): string => new Date(now + ms).toISOString()
