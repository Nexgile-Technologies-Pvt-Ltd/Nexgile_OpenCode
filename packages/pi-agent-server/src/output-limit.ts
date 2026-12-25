import { createAssistantMessageEventStream, type AssistantMessageEvent } from '@earendil-works/pi-ai'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS } from './custom-endpoint-models.ts'

/**
 * What a model of a custom endpoint may write in one answer while nobody said its limit: this is asked for first.
 * `DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS` is a limit that every endpoint takes, and too low for work: the thinking counts,
 * so a document of some pages, or the summary of a long conversation, was cut off and thrown away, each time again (#1348).
 */
export const FIRST_ASSUMED_MAX_TOKENS = 32_768

/**
 * Whether an error says that the endpoint takes no such output limit: "max_tokens is too large", "the valid range of
 * max_tokens is [1, 8192]", "maximum context length is 32768 tokens", "Request too large … on tokens per minute".
 */
export function refusesOutputLimit(message: string): boolean {
  return /\bmax_(?:completion_|output_)?tokens\b|\bcontext (?:length|window)\b|\brequest too large\b/i.test(message)
}

/** The models of an endpoint that refused `FIRST_ASSUMED_MAX_TOKENS`: they keep the limit they are registered with. */
export class AssumedOutputLimits {
  private readonly refused = new Set<string>()

  constructor(private readonly isAssumed: (modelId: string) => boolean) {}

  /** Whether more than the model's own limit may be asked for. */
  mayAskMore(modelId: string): boolean {
    return this.isAssumed(modelId) && !this.refused.has(modelId)
  }

  /** Remembers the refusal for the next requests. */
  refuse(modelId: string): void {
    this.refused.add(modelId)
  }

  /** The endpoint, its key or its models changed. */
  forget(): void {
    this.refused.clear()
  }
}

/**
 * Lets every request of the runtime (the chat's, a side request's, and the summary that shortens a conversation, which no
 * extension sees) ask for `FIRST_ASSUMED_MAX_TOKENS` where the model's limit is only assumed. An endpoint that refuses it
 * does so before it writes anything: the request then goes once more with the model's own limit, and nobody notices.
 */
export function askForMoreOutput(runtime: Pick<ModelRuntime, 'streamSimple'>, limits: AssumedOutputLimits, log: (message: string) => void): void {
  const streamSimple = runtime.streamSimple.bind(runtime)
  runtime.streamSimple = (model, context, options) => {
    // another number than the default is one that a person gave (the profile's model info)
    if (model.provider !== 'custom-endpoint' || model.maxTokens !== DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS || options?.maxTokens !== undefined || !limits.mayAskMore(model.id)) {
      return streamSimple(model, context, options)
    }
    const answer = createAssistantMessageEventStream()
    void (async () => {
      let refusal: string | undefined
      let wrote = false
      for await (const event of streamSimple({ ...model, maxTokens: FIRST_ASSUMED_MAX_TOKENS }, context, options)) {
        refusal = wrote ? undefined : refusalOf(event)
        if (refusal !== undefined) break
        wrote = true
        answer.push(event)
      }
      if (refusal === undefined) return answer.end()
      limits.refuse(model.id)
      log(`${model.id} takes no output limit of ${FIRST_ASSUMED_MAX_TOKENS}; asking again with ${model.maxTokens}`)
      for await (const event of streamSimple(model, context, options)) answer.push(event)
      answer.end()
    })()
    return answer
  }
}

const refusalOf = (event: AssistantMessageEvent): string | undefined =>
  event.type === 'error' && event.reason === 'error' && refusesOutputLimit(event.error.errorMessage ?? '') ? event.error.errorMessage : undefined
