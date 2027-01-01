/** What a person reads when there is no answer. Never the words of the error: they can quote a system, a file or a model. */
import type { AnswerProblem } from './types.ts'

const SAYS: Record<AnswerProblem['code'], string> = {
  costs_too_much: 'This answer would cost more than the agent may spend. Ask for less at a time, or begin a new conversation.',
  limit_reached: 'A limit of this area is reached, so there is no answer at the moment. Your message is kept. Try again later, or ask an administrator.',
  model_away: 'The model did not answer. Your message is kept. Try again.',
  model_not_ready: 'This agent cannot answer at the moment, because its model is not ready. Tell the people who look after it.',
  too_much: 'That was too much for one answer. Ask for less at a time.',
  model_refused: 'The model did not want to answer this. Say it in other words.',
  content_refused: 'The rules of this area did not let the answer through. Ask in other words, or ask somebody who looks after this agent.',
  off_topic: 'This agent speaks about its own topics only, and your message is about something else. Ask it about them, or ask somebody who looks after this.',
  no_sense: 'Your message was not understood. Write it again in a few words.',
  not_sourced: 'Too many sentences of this answer stood in nothing that the agent has read, and nobody has let it through. Ask in other words, or ask somebody who knows it.',
  result_unknown: 'Nobody knows yet whether something that the agent wanted to change has happened. An operator looks at it. Do not ask for it once more before.',
  overdue: 'The answer took too long.',
  failed: 'Something went wrong, and there is no answer. Try again. If it happens once more, tell the people who look after this agent.',
}

const CODES: Record<string, AnswerProblem['code']> = {
  budget_reached: 'costs_too_much',
  too_many_tokens: 'costs_too_much',
  budget_over: 'limit_reached',
  model_unavailable: 'model_away',
  no_connection: 'model_away',
  rate_limited: 'model_away',
  server_error: 'model_away',
  broken_answer: 'model_away',
  not_allowed: 'model_not_ready',
  model_gone: 'model_not_ready',
  not_set_up: 'model_not_ready',
  price_unknown: 'model_not_ready',
  not_for_agent: 'model_not_ready',
  bad_request: 'model_not_ready',
  filtered: 'model_refused',
  too_many_calls: 'too_much',
  day_used_up: 'too_much',
  too_long: 'too_much',
  too_slow: 'too_much',
  in_circles: 'too_much',
  answer_cut: 'too_much',
  step_too_large: 'too_much',
  content_refused: 'content_refused',
  action_unknown: 'result_unknown',
  off_topic: 'off_topic',
  no_sense: 'no_sense',
  not_sourced: 'not_sourced',
  overdue: 'overdue',
  timeout: 'overdue',
}

export function problemOfAnswer(errorCode: string | null): AnswerProblem {
  const code = (errorCode !== null && Object.hasOwn(CODES, errorCode) && CODES[errorCode]) || 'failed'
  return { code, message: SAYS[code] }
}

/** Why a run was canceled whose answer the person has stopped. */
export const STOPPED = 'The person who asked has stopped the answer.'
