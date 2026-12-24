import * as React from 'react'
import { FEATURE_DISABLED_KEY, isFeatureDisabled, isForbiddenRole } from './feature-disabled'

/** The toast's text key for an answer that did not reach the workspace. */
export const ANSWER_NOT_SENT_KEY = 'chat.answerNotSent'

/**
 * Sends the person's answer to a request that waits in the composer: a question of the agent, the form of an MCP
 * server, a permission, a credential. The request leaves the composer (`taken`) only when the workspace has the
 * answer. A lost connection, or a refusal for a workspace viewer, leaves it where it is, and `say` tells the person;
 * a viewer's refusal is already announced by the web host (cloud.workspace.viewOnlyRefused).
 *
 * Resolves to false when the answer was not sent, so that the card takes one again (`useOneAnswer`).
 */
export async function sendRequestAnswer(send: () => Promise<unknown>, taken: () => void, say: (key: string) => void): Promise<boolean> {
  try {
    await send()
  } catch (error) {
    console.error('[request-answer] The answer was not sent:', error)
    if (isFeatureDisabled(error)) say(FEATURE_DISABLED_KEY)
    else if (!isForbiddenRole(error)) say(ANSWER_NOT_SENT_KEY)
    return false
  }
  taken()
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
