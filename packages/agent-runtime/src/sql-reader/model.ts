/** The models of the Runtime (RTM-5) as the one that helps with drafts: the customer's own connection, its key and its prices. */
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import type { Decimal, ModelClient, ModelFailure } from '../contracts/index.ts'

export class DraftModelFailed extends Error {
  override name = 'DraftModelFailed'
  constructor(
    readonly code: ModelFailure,
    message: string,
  ) {
    super(message)
  }
}

export interface DraftModelOptions {
  /** The role in the settings of the area. */
  role?: string
  /** Of the agent for which somebody asks: a model without them never gets the question (docs/agents/models.md, "Labels"). */
  labels?: readonly string[]
  /** What may go to the model by the rules of the area. Throws `DraftModelFailed` when nothing may. */
  allowed?(text: string): Promise<string>
  /** After each call, also one that failed: what it cost in US dollars. */
  onCost?(usd: Decimal): void
}

/** Drafts are made without a release: a model of the list needs only a test of its own, and the reserve is never taken for them. */
export function draftModel(client: Pick<ModelClient, 'call'>, areaId: string, signal?: AbortSignal, { role = 'main', labels, allowed, onCost }: DraftModelOptions = {}): DraftModel {
  return {
    async ask({ instructions, text, answer, maxOutputTokens }) {
      const data = allowed ? await allowed(text) : text
      const said = await client.call(
        {
          areaId,
          releaseDigest: '',
          role,
          ...(labels && { labels }),
          instructions: `${instructions}\n\nThe JSON Schema of your answer:\n${JSON.stringify(answer)}`,
          messages: [{ role: 'user', text: data }],
          tools: [],
          maxOutputTokens,
        },
        signal,
      )
      if (said.costUsd !== null) onCost?.(said.costUsd)
      if (said.kind === 'failed') throw new DraftModelFailed(said.code, said.message)
      const { input, output, cacheRead, cacheWrite } = said.usage
      // An answer that was cut has no closing bracket, so it is asked for once more and then counted as unanswered
      return { text: said.ended === 'length' ? '' : said.message.text, model: said.model.version ?? said.model.model, usage: { input: input + cacheRead + cacheWrite, output } }
    },
  }
}
