/** A model that works as an agent by a script, and that says as a judge which passages say a sentence: those that have the words that a test names for it. */
import { ASKS_INSTRUCTIONS, DEED_INSTRUCTIONS, INSTRUCTIONS } from '../../claims/index.ts'
import type { ModelAnswer, ModelClient, ModelRequest, ModelWatch } from '../../contracts/index.ts'
import { asksFor, deedsFor, type Knows, type KnowsAsks, type KnowsDeeds, verdictsFor } from '../../testing/made-up-verdicts.ts'
import { PlayedModel, says } from './support.ts'

export type { Knows, KnowsAsks, KnowsDeeds }

export class JudgingModel implements ModelClient {
  readonly judged: ModelRequest[] = []
  /** Whoever asked what of an answer was really done. */
  readonly askedForDeeds: ModelRequest[] = []
  /** Whoever asked what an answer leaves out. */
  readonly askedForAsks: ModelRequest[] = []
  private readonly agent: PlayedModel

  constructor(script: ConstructorParameters<typeof PlayedModel>[0], private readonly knows: Knows = {}, private readonly judge?: (request: ModelRequest, times: number) => ModelAnswer | undefined, private readonly deeds: KnowsDeeds = {}, private readonly asks: KnowsAsks = {}) {
    this.agent = new PlayedModel(script)
  }

  get requests(): ModelRequest[] {
    return this.agent.requests
  }

  highestCost() {
    return this.agent.highestCost()
  }

  async call(request: ModelRequest, signal?: AbortSignal, watch?: ModelWatch): Promise<ModelAnswer> {
    if (request.instructions === DEED_INSTRUCTIONS) {
      this.askedForDeeds.push(structuredClone(request))
      return says(deedsFor(request.messages[0]!.text, this.deeds), [], { costUsd: '0.00001' })
    }
    if (request.instructions === ASKS_INSTRUCTIONS) {
      this.askedForAsks.push(structuredClone(request))
      return says(asksFor(request.messages[0]!.text, this.asks), [], { costUsd: '0.00001' })
    }
    if (request.instructions !== INSTRUCTIONS) {
      const answer = await this.agent.call(request, signal)
      if (watch && answer.kind === 'answer')
        for (const piece of answer.message.text.match(/.{1,6}/gsu) ?? []) {
          watch.text(piece)
          await Bun.sleep(5)
        }
      return answer
    }
    this.judged.push(structuredClone(request))
    return this.judge?.(request, this.judged.length) ?? says(verdictsFor(request.messages[0]!.text, this.knows), [], { costUsd: '0.00002' })
  }
}
