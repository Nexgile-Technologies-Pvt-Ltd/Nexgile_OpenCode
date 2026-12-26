import * as React from 'react'
import { FEATURE_DISABLED_KEY, isFeatureDisabled, isForbiddenRole } from './feature-disabled'

/** The toast's text key for an answer that did not reach the workspace. */
export const ANSWER_NOT_SENT_KEY = 'chat.answerNotSent'
/** The toast's text key for an answer that nothing waited for any more. */
export const ANSWER_TOO_LATE_KEY = 'chat.answerTooLate'

/**
 * Sends the person's answer to a request that waits in the composer: a question of the agent, the form of an MCP
 * server, a permission, a credential. The request leaves the composer (`taken`) only when the workspace has the
 * answer. A lost connection, or a refusal for a workspace viewer, leaves it where it is, and `say` tells the person;
 * a viewer's refusal is already announced by the web host (cloud.workspace.viewOnlyRefused).
 *
 * The workspace answers `false` when the request waits no longer: a colleague, another window or a channel answered it
 * first. The card goes, and the person hears that theirs did not count: a No that came after somebody's Yes looked taken.
 *
 * Resolves to false when the answer was not sent, so that the card takes one again (`useOneAnswer`).
 */
export async function sendRequestAnswer(send: () => Promise<unknown>, taken: () => void, say: (key: string) => void): Promise<boolean> {
  let counted: unknown
  try {
    counted = await send()
  } catch (error) {
    console.error('[request-answer] The answer was not sent:', error)
    if (isFeatureDisabled(error)) say(FEATURE_DISABLED_KEY)
    else if (!isForbiddenRole(error)) say(ANSWER_NOT_SENT_KEY)
    return false
  }
  taken()
  if (counted === false) say(ANSWER_TOO_LATE_KEY)
  return true
}

/** What a card gets back from its `onResponse`: false (or a promise of it) when the answer was not sent. */
export type AnswerSent = void | boolean | Promise<void | boolean>

/** One answer for a card: a second press does nothing, unless the first answer was not sent. */
export function useOneAnswer<T>(onResponse: (answer: T) => AnswerSent): { answered: boolean; respond: (answer: T) => void } {
  const [answered, setAnswered] = React.useState(false)
  const respond = React.useCallback((answer: T) => {
    if (answered) return
    setAnswered(true)
    void Promise.resolve(onResponse(answer)).then(sent => { if (sent === false) setAnswered(false) })
  }, [answered, onResponse])
  return { answered, respond }
}
