/**
 * A provider's or the agent's error as people read it: the provider's own sentence, without the
 * HTTP status wrapper, the JSON body around it, request ids, or the agent server's log the backend
 * appends ("--- subprocess stderr (last ~8KB) ---", shared/agent/backend/factory.ts). The whole text
 * is kept for a details disclosure.
 *
 *   402: {"message":"Insufficient Balance (request_id: …)","type":"insufficient_balance_error",…}
 *     → Insufficient Balance
 *   xai API error (400): 400 "Incorrect API key provided. You can obtain …" --- subprocess stderr …
 *     → Incorrect API key provided. You can obtain …
 */
export interface ReadableError {
  /** The sentence to show */
  summary: string
  /** The full text, when it says more than the summary */
  details?: string
}

const AGENT_LOG = /\s*-{3}\s*subprocess stderr\b/i

export function readableError(raw: string): ReadableError {
  const text = raw.trim()
  const head = text.split(AGENT_LOG)[0]!.trim()
  const summary = tidy(providerSentence(head) ?? head) || text
  return summary === text ? { summary } : { summary, details: text }
}

/** The provider's message in its JSON body (also when cut short), or quoted after a status code. */
function providerSentence(text: string): string | undefined {
  const json = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)
  if (json) {
    try {
      return JSON.parse(`"${json[1]}"`) as string
    } catch {
      return json[1]
    }
  }
  const quoted = /\b[1-5]\d\d\s+"([^"]+)"/.exec(text)
  return quoted?.[1]
}

function tidy(text: string): string {
  return text.replace(/\s*\(request[_ ]id:[^)]*\)?/gi, '').replace(/\s+/g, ' ').trim()
}
