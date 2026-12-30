/** A model that works as an agent by a script, and that says as a judge to which topics a message belongs: those of which it has a word. */
import type { ModelAnswer, ModelClient, ModelRequest, ModelWatch } from '../../contracts/index.ts'
import { asksForTopics, type KnowsTopics, topicsFor } from '../../testing/made-up-topics.ts'
import { PlayedModel, says } from './support.ts'

export class SortingModel implements ModelClient {
  /** What the judge was asked. */
  readonly asked: ModelRequest[] = []
  hasJudge = true
  private readonly agent: PlayedModel

  constructor(script: ConstructorParameters<typeof PlayedModel>[0], private readonly knows: KnowsTopics = {}, private readonly judge?: (request: ModelRequest, times: number) => ModelAnswer | undefined) {
    this.agent = new PlayedModel(script)
  }

  get requests(): ModelRequest[] {
    return this.agent.requests
  }

  highestCost() {
    return this.agent.highestCost()
  }

  async hasModel({ role }: { role: string }): Promise<boolean> {
    return role !== 'judge' || this.hasJudge
  }

  async call(request: ModelRequest, signal?: AbortSignal, _watch?: ModelWatch): Promise<ModelAnswer> {
    if (!asksForTopics(request.instructions)) return this.agent.call(request, signal)
    this.asked.push(structuredClone(request))
    return this.judge?.(request, this.asked.length) ?? says(topicsFor(request.messages[0]!.text, this.knows), [], { costUsd: '0.00002' })
  }
}
