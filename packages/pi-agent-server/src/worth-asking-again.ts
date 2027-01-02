import type { ModelRuntime } from '@earendil-works/pi-coding-agent'

type StreamSimple = ModelRuntime['streamSimple']
type Answer = Awaited<ReturnType<ReturnType<StreamSimple>['result']>>

/**
 * #2305: a fault of the provider in the middle of an answer that is over with the next request, in words that Pi does not know as one
 * (`isRetryableAssistantError`): it then ended the turn, and a person, or nobody at night, had to ask again.
 */
const PASSING_FAULTS = new RegExp([
  // OpenAI and the servers that speak as it does
  'an error occurred while processing your request',
  'had an error while processing',
  'the model produced invalid content',
  // DeepSeek: its computers had no room left for the rest of the answer
  'insufficient_system_resource',
  // The model wrote a call of a tool that is none: Google, Amazon Bedrock, Anthropic
  'malformed_function_call',
  'unexpected_tool_call',
  'malformed_model_output',
  'malformed_tool_use',
  'did not match a strict schema',
  'deadline_exceeded',
  'currently unable to handle',
  'unexpected end of json input',
  'response incomplete without a provider reason',
].join('|'), 'i')

/** The words that Pi knows. */
const KNOWN = '(server error)'

/** What a failed answer says, so that Pi asks again when that helps. */
export function saidSoPiKnows(errorMessage: string | undefined): string | undefined {
  return errorMessage && PASSING_FAULTS.test(errorMessage) && !errorMessage.endsWith(KNOWN) ? `${errorMessage} ${KNOWN}` : errorMessage
}

/**
 * A provider that takes the request and never answers. Each request ends after five minutes (Bun's and the SDKs' limit), but Pi sends it three times
 * before it says that an answer failed, and that five times: more than an hour of silence. A little above the limit, so that what the first request
 * says of itself comes first.
 */
const NO_ANSWER_MS = 305_000

/**
 * Every request of the runtime: a fault of the provider that passes is said in words that Pi knows, before anybody reads the answer, and a provider
 * that does not begin to answer has failed after the first request.
 */
export function askAgainAfterPassingFaults(runtime: Pick<ModelRuntime, 'streamSimple'>, noAnswerMs = NO_ANSWER_MS): void {
  const streamSimple: StreamSimple = runtime.streamSimple.bind(runtime)
  runtime.streamSimple = (model, context, options) => {
    const givenUp = new AbortController()
    let silence: ReturnType<typeof setTimeout> | undefined
    const heard = () => clearTimeout(silence)
    const listen = () => {
      heard()
      silence = setTimeout(() => {
        const failed: Answer = {
          role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: 'error', errorMessage: 'Request timed out.', timestamp: Date.now(),
        }
        stream.push({ type: 'error', reason: 'error', error: failed })
        givenUp.abort()
      }, noAnswerMs)
      silence.unref?.()
    }
    listen()
    const stream = streamSimple(model, context, {
      ...options,
      signal: options?.signal ? AbortSignal.any([options.signal, givenUp.signal]) : givenUp.signal,
      onResponse: async (response, of) => {
        // a refusal (429 with the time to wait) is an answer too, after which the same request goes out again
        if (response.status < 400) heard()
        else listen()
        await options?.onResponse?.(response, of)
      },
    })
    const push = stream.push.bind(stream)
    stream.push = (event) => {
      heard()
      if (event.type === 'error') event.error.errorMessage = saidSoPiKnows(event.error.errorMessage)
      push(event)
    }
    return stream
  }
}
