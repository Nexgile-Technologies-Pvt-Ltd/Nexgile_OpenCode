/**
 * TRC-9: the question before a text that rests on restricted sources goes on, in one place for the whole app.
 *
 * Whatever shares a document, exports it or gives it to a person's own machine is refused first: 409 `confirmation_required` with
 * `details.reason` `restricted_sources` and what the text rests on. The tab's client asks the person then (`RestrictedAskHost`) and
 * sends the same request with their answer, so that no page needs a dialog of its own. After Cancel the page gets the refusal, and
 * says nothing about it (`isHandledBySession`).
 */
import type { PlatformClient, RestrictedQuestion } from '@nexgile/platform-client'
import { askedAndCanceled, codeOf, detailsOf } from './errors'

export type RestrictedAnswer = 'send' | 'leave_out' | 'cancel'
export type RestrictedAsker = (question: RestrictedQuestion) => Promise<RestrictedAnswer>

let asker: RestrictedAsker | null = null

/** The app's host installs what asks; null when it goes. */
export function setRestrictedAsker(next: RestrictedAsker | null): void {
  asker = next
}

/** What a refusal asks the person; null for any other error. */
export function restrictedQuestionOf(error: unknown): RestrictedQuestion | null {
  if (codeOf(error) !== 'confirmation_required') return null
  const details = detailsOf(error) as Partial<RestrictedQuestion>
  return details.reason === 'restricted_sources' && typeof details.sources?.mark === 'string' ? (details as RestrictedQuestion) : null
}

type Input = { body?: Record<string, unknown>; query?: Record<string, unknown> } | undefined
type Options = { idempotencyKey?: string } | undefined
type Call = (id: string, input: Input, opts?: Options) => Promise<unknown>

/** Where a route takes the answer: in its body when it has one, else in its query. */
const withAnswer = (input: Input, answer: Record<string, unknown>): Input => (input?.body ? { ...input, body: { ...input.body, ...answer } } : { ...input, query: { ...input?.query, ...answer } })

/** A request that is sent again with its key after the network failed is the same request: it has the answer that it had. */
const answered = new Map<string, Record<string, unknown>>()
const ANSWERS_KEPT = 20

function asking(call: Call): Call {
  return async (id, input, opts) => {
    const key = opts?.idempotencyKey
    let answer = key === undefined ? undefined : answered.get(key)
    for (;;) {
      try {
        return await call(id, answer ? withAnswer(input, answer) : input, opts)
      } catch (error) {
        const question = restrictedQuestionOf(error)
        if (!question || !asker) throw error
        const chosen = await asker(question)
        if (chosen === 'cancel') {
          askedAndCanceled(error)
          throw error
        }
        // another source since: the mark is another one, and the person is asked once more
        answer = chosen === 'send' ? { acceptRestricted: question.sources.mark } : { leaveOutRestricted: true }
        if (key !== undefined) {
          answered.set(key, answer)
          if (answered.size > ANSWERS_KEPT) answered.delete(answered.keys().next().value!)
        }
      }
    }
  }
}

/** A client whose requests ask the person where they have to. */
export function askingClient(client: PlatformClient): PlatformClient {
  return {
    ...client,
    call: asking(client.call as unknown as Call) as unknown as PlatformClient['call'],
    download: asking(client.download as unknown as Call) as unknown as PlatformClient['download'],
  }
}
