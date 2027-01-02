/**
 * Why a call failed, from what the vendors send. The text of a vendor is only looked at where its status says too little:
 * a model that is gone, a text that is too long, and a filter all come as 400 or 404.
 */
import { getOverflowPatterns } from '@earendil-works/pi-ai/utils/overflow'
import type { ModelFailure } from '../contracts/index.ts'

export { retryAfterOf } from '../chat/http.ts'

export interface Trouble {
  /** The status of the last answer, or null when none came. */
  status: number | null
  /** The vendor's code, where it has one. */
  code: string | null
  /** What Pi made of the error. */
  text: string
  /** Why the vendor stopped writing, when it said so. */
  stopReason: string | null
  /** The answer had begun, so the vendor did work. */
  begun: boolean
}

const GONE =
  /model[_ -]?not[_ -]?(found|exist|available|supported)|deployment[_ -]?not[_ -]?found|not_found_error|model_decommissioned|model identifier is invalid|invalid[_ ]model\b|not a valid model id|no endpoints found for|function '[^']{1,100}': not found for account|end of its life|has been (retired|deprecated|decommissioned|shut ?down)|(models?|deployment)\b(?:[^.]|\.(?=\S)){0,200}\b(does not exist|was not found|is not found|not found|no longer (available|supported)|is not available)|(publisher model|resource)[^.]{0,300} (was )?not found/i
const FILTERED = /content[_ ]?filter|content management policy|ResponsibleAIPolicy|guardrail|content exists risk/i
/** Some say with 403, which is for a key without rights, that they do not like the words. */
const REFUSED = /content_policy_violation|"error_type":\s*"refusal"|violates usage guidelines|prompt blocked:/i
const FILTER_STOPS = new Set(['refusal', 'sensitive', 'content_filter', 'guardrail_intervened', 'content_filtered', 'safety', 'recitation', 'blocklist', 'prohibited_content', 'spii', 'image_safety'])
const NO_ACCESS = /could not load credentials|credentials? (is|are) (expired|invalid|missing)|expired ?token|unrecognizedclient|invalid ?signature|incorrect api key|invalid[_ ]api[_ ]key|api[_ ]key[_ ](not valid|invalid)/i
const NO_NETWORK =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|ConnectionRefused|ConnectionClosed|FailedToOpenSocket|Unable to connect|Connection error|socket connection was closed|socket hang up|certificate|CERT_|SELF_SIGNED|UNABLE_TO_|fetch failed|Timeout ?Error|proxy/i

/** Failures that may pass by themselves. Only these are repeated, and only these lead to the reserve model. */
export const MAY_PASS: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['no_connection', 'rate_limited', 'server_error'])
/** The vendor answers, and does not take this one text. The next one can be all right. */
export const OF_THE_TEXT: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['filtered', 'too_long', 'bad_request'])

export function failureOf(trouble: Trouble): ModelFailure {
  const { status, text, code } = trouble
  const said = `${code ?? ''} ${text}`
  // `incomplete.content_filter` with OpenAI's newer API
  const stopReason = trouble.stopReason?.toLowerCase().split('.').at(-1)
  if (stopReason !== undefined && FILTER_STOPS.has(stopReason)) return 'filtered'
  if (trouble.begun) return 'broken_answer'
  if (status === null) {
    if (NO_ACCESS.test(said)) return 'not_allowed'
    return NO_NETWORK.test(said) ? 'no_connection' : 'bad_request'
  }
  if (REFUSED.test(said)) return 'filtered'
  if (status === 401 || status === 403 || status === 407) return 'not_allowed'
  if (status === 429) return MORE_THAN_A_MINUTE.test(text) ? 'too_long' : 'rate_limited'
  if (status === 408 || status === 409 || status >= 500) return 'server_error'
  if (status === 413) return 'too_long'
  if (status >= 400) {
    if (isTooLong(text)) return 'too_long'
    if (FILTERED.test(said)) return 'filtered'
    if (NO_ACCESS.test(said)) return 'not_allowed'
    return GONE.test(said) ? 'model_gone' : 'bad_request'
  }
  // The vendor took the request, and then sent an error in place of an answer
  if (/overloaded|unavailable|internal ?server|server had an error|provider returned (an )?error|api_error|server_error|"error_type":\s*"(server|timeout)"/i.test(said)) return 'server_error'
  if (/rate[_ ]?limit|throttl/i.test(said)) return 'rate_limited'
  if (isTooLong(text)) return 'too_long'
  return /"error_type":\s*"(authentication|permission_denied)"/i.test(said) || NO_ACCESS.test(said) ? 'not_allowed' : 'broken_answer'
}

/** This question alone is more than the account may send in a minute: no wait helps. Such as `Request too large for made-up-main on tokens per min (TPM): Limit 30000, Requested 51000`. */
export const MORE_THAN_A_MINUTE = /request too large\b[^]*\b(tokens per min(ute)?|TPM)\b/i

const isTooLong = (text: string): boolean => getOverflowPatterns().some(pattern => pattern.test(text))

/** Google writes the wait into its answer, and not into a header (https://aistudio.google.com/docs/troubleshooting). */
export function retryAfterIn(said: string): number | null {
  const [, seconds] = /"retryDelay":\s*"(\d{1,6}(?:\.\d+)?)s"/.exec(said.replaceAll('\\"', '"')) ?? []
  return seconds === undefined ? null : Math.ceil(Number(seconds) * 1000)
}

const inOneLine = (vendor: string): string => vendor.replaceAll(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 500).toWellFormed()

/** A sentence, and what the vendor said, cut. */
export function withAnswer(sentence: string, vendor: string): string {
  const said = inOneLine(vendor)
  return said === '' ? sentence : `${sentence} The answer was: ${said}`
}

/** One sentence for a person, and what the vendor said, cut. It holds no secret (`withoutSecrets` comes before). */
export function sentenceFor(code: ModelFailure, place: { connection: string; model: string }, vendor: string): string {
  const where = `the model "${place.model}" of the connection "${place.connection}"`
  const said = inOneLine(vendor)
  const more = withAnswer('', vendor)
  switch (code) {
    case 'no_connection':
      return `There is no connection to ${where}.${more}`
    case 'rate_limited':
      return `The vendor of ${where} takes no more requests for now.${more}`
    case 'server_error':
      return `The vendor of ${where} has a problem.${more}`
    case 'broken_answer':
      return `The answer of ${where} broke off in the middle.${more}`
    case 'not_allowed':
      return `The key or the role for ${where} is not accepted.${more}`
    case 'model_gone':
      return `The vendor does not have ${where} any more. Choose another model in the settings of the area.${more}`
    case 'too_long':
      return `The text is longer than ${where} can read.${more}`
    case 'filtered':
      return `The filter of the vendor stopped ${where}.${more}`
    case 'price_unknown':
      return `Nobody has set a price for ${where}.`
    case 'not_set_up':
      return `${where[0]!.toUpperCase()}${where.slice(1)} is not set up.${more}`
    case 'stopped':
      return `${where[0]!.toUpperCase()}${where.slice(1)} is stopped.${said === '' ? '' : ` ${said}`}`
    case 'not_for_agent':
      return `${where[0]!.toUpperCase()}${where.slice(1)} is not for this agent.${said === '' ? '' : ` ${said}`}`
    case 'bad_request':
      return `The vendor did not take the request to ${where}.${more}`
    case 'canceled':
      return `The call of ${where} was broken off, because nobody waits for its answer any more.`
  }
}
