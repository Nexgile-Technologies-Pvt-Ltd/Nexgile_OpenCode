/** What people have said about approved sources that disagree, in memory (KDL-5). */
import type { RunScope } from '../contracts/index.ts'
import type { AnswerPlace, KeptAnswer, SourceAnswers } from '../knowledge/answers.ts'
import type { SourceAnswer } from '../knowledge/compare.ts'
import { passedOnBy } from '../observations/passed-on.ts'

export class MemorySourceAnswers implements SourceAnswers {
  readonly kept = new Map<string, KeptAnswer>()
  /** The step that has decided, by the number of the read. */
  readonly decidedIn = new Map<string, string>()

  async about(areaId: string, place: AnswerPlace, sources: ReadonlyArray<{ key: string; version: string }>): Promise<SourceAnswer[]> {
    const isNow = (one: { key: string; version: string }) => sources.some(({ key, version }) => key === one.key && version === one.version)
    return [...this.kept].filter(([id, { between }]) => id.startsWith(`${JSON.stringify([areaId, place.package, place.agent])} `) && between.every(isNow)).map(([, { field, between, right }]) => structuredClone({ field, between, right }))
  }

  async keep(areaId: string, place: AnswerPlace, answer: KeptAnswer): Promise<void> {
    this.kept.set(`${JSON.stringify([areaId, place.package, place.agent])} ${answer.field} ${answer.between.map(({ key }) => key).sort().join(' ')}`, structuredClone(answer))
  }

  async decided(_scope: RunScope, step: string, observationIds: readonly string[]): Promise<void> {
    for (const id of observationIds) if (!this.decidedIn.has(id)) this.decidedIn.set(id, step)
  }

  async passedOn(_scope: RunScope, step: string, observationIds: readonly string[]): Promise<string[]> {
    return observationIds.filter((id) => this.decidedIn.has(id)).map((id) => `${id}${passedOnBy(step)}`)
  }
}
