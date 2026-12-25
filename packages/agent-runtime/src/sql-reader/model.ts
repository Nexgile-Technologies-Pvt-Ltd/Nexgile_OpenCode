/** The models of the Runtime (RTM-5) as the one that helps with drafts: the customer's own connection, its key and its prices. */
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import type { ModelClient, ModelFailure } from '../contracts/index.ts'

export class DraftModelFailed extends Error {
  override name = 'DraftModelFailed'
  constructor(
    readonly code: ModelFailure,
    message: string,
  ) {
    super(message)
  }
}

/** `releaseDigest` says who asks: drafts are made without a release, so the reserve model is never taken for them. */
export function draftModel(client: ModelClient, areaId: string, signal?: AbortSignal): DraftModel {
  return {
    async ask({ instructions, text, answer, maxOutputTokens }) {
      const said = await client.call(
        {
          areaId,
          releaseDigest: 'drafts of the business map',
          role: 'main',
          instructions: `${instructions}\n\nThe JSON Schema of your answer:\n${JSON.stringify(answer)}`,
          messages: [{ role: 'user', text }],
          tools: [],
          maxOutputTokens,
        },
        signal,
      )
      if (said.kind === 'failed') throw new DraftModelFailed(said.code, said.message)
      const { input, output, cacheRead, cacheWrite } = said.usage
      // An answer that was cut has no closing bracket, so it is asked for once more and then counted as unanswered
      return { text: said.ended === 'length' ? '' : said.message.text, model: said.model.version ?? said.model.model, usage: { input: input + cacheRead + cacheWrite, output } }
    },
  }
}
