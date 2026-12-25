import type { DurableEngine, Json, Question, QuestionRequest, Questions } from '../contracts/index.ts'
import { questionSignal } from '../contracts/index.ts'

/** Questions to people in memory, and the way to take them back when a run ends. A test answers in the place of a person. */
export class MemoryQuestions implements Questions {
  readonly asked: Question[] = []

  constructor(private readonly engine: () => Pick<DurableEngine, 'signal'>) {}

  /** What a person sees who looks into the inbox. */
  get open(): Question[] {
    return this.asked.filter(({ state }) => state === 'open')
  }

  async ask(request: QuestionRequest): Promise<Question> {
    const known = this.asked.find(one => one.request.scope.runId === request.scope.runId && one.request.requestKey === request.requestKey)
    if (known) return structuredClone(known)
    const question: Question = { questionId: `question-${request.scope.runId}-${request.requestKey}`, request: structuredClone(request), state: 'open', answer: null, answeredBy: null }
    this.asked.push(question)
    return structuredClone(question)
  }

  async answer({ questionId, person, answer }: { areaId: string; questionId: string; person: string; answer: Json }) {
    const question = this.asked.find(one => one.questionId === questionId)
    if (!question) return { kind: 'refused' as const, problem: { code: 'not_found', message: 'There is no such question.' } }
    if (question.state !== 'open') return { kind: 'late' as const, question: structuredClone(question) }
    await this.end(question, 'answered', answer, person)
    return { kind: 'taken' as const, question: structuredClone(question) }
  }

  /** The time of a question is over. */
  async giveUp(questionId: string): Promise<void> {
    await this.end(this.asked.find(one => one.questionId === questionId)!, 'over')
  }

  /** `Approvals.withdraw` for the questions. */
  async withdraw(_areaId: string, runId: string, _reason?: string): Promise<void> {
    for (const question of this.open.filter(one => one.request.scope.runId === runId)) await this.end(question, 'withdrawn')
  }

  private async end(question: Question, state: 'answered' | 'over' | 'withdrawn', answer: Json = null, person: string | null = null): Promise<void> {
    Object.assign(question, { state, answer, answeredBy: person })
    const name = questionSignal(question.questionId)
    await this.engine().signal({ runId: question.request.scope.runId, name, signalId: `${name}:${state}`, value: structuredClone(question) as unknown as Json })
  }
}
