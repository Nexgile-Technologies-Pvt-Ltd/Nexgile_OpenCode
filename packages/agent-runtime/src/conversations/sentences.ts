/** What a person reads when there is no answer. Never the words of the error: they can quote a system, a file or a model. */
import type { AnswerProblem } from './types.ts'

type Code = AnswerProblem['code']
const SAYS: Record<Code, string> = {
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

/** The same for somebody who writes German in a chat program. The Console has its own words for each code. */
const SAYS_IN_GERMAN: Record<Code, string> = {
  costs_too_much: 'Diese Antwort würde mehr kosten, als der Agent ausgeben darf. Fragen Sie nach weniger auf einmal, oder beginnen Sie ein neues Gespräch.',
  limit_reached: 'Ein Limit dieses Bereichs ist erreicht, deshalb gibt es gerade keine Antwort. Ihre Nachricht bleibt erhalten. Versuchen Sie es später noch einmal, oder fragen Sie einen Administrator.',
  model_away: 'Das Modell hat nicht geantwortet. Ihre Nachricht bleibt erhalten. Versuchen Sie es noch einmal.',
  model_not_ready: 'Dieser Agent kann gerade nicht antworten, weil sein Modell nicht bereit ist. Sagen Sie es den Leuten, die sich um ihn kümmern.',
  too_much: 'Das war zu viel für eine Antwort. Fragen Sie nach weniger auf einmal.',
  model_refused: 'Das Modell wollte das nicht beantworten. Sagen Sie es mit anderen Worten.',
  content_refused: 'Die Regeln dieses Bereichs haben die Antwort nicht durchgelassen. Fragen Sie mit anderen Worten, oder fragen Sie jemanden, der sich um diesen Agenten kümmert.',
  off_topic: 'Dieser Agent spricht nur über seine eigenen Themen, und Ihre Nachricht handelt von etwas anderem. Fragen Sie ihn dazu, oder fragen Sie jemanden, der sich darum kümmert.',
  no_sense: 'Ihre Nachricht wurde nicht verstanden. Schreiben Sie sie noch einmal in ein paar Worten.',
  not_sourced: 'Zu viele Sätze dieser Antwort standen in nichts, was der Agent gelesen hat, und niemand hat sie freigegeben. Fragen Sie mit anderen Worten, oder fragen Sie jemanden, der es weiß.',
  result_unknown: 'Noch weiß niemand, ob etwas geschehen ist, das der Agent ändern wollte. Die Leute, die sich um diesen Agenten kümmern, klären es. Bitten Sie vorher nicht noch einmal darum.',
  overdue: 'Die Antwort hat zu lange gedauert.',
  failed: 'Etwas ist schiefgegangen, und es gibt keine Antwort. Versuchen Sie es noch einmal. Wenn es wieder geschieht, sagen Sie es den Leuten, die sich um diesen Agenten kümmern.',
}

/** With these, other words of the person do not help. The people who look after the agent have to look, and find the run by its number. */
const FOR_OTHERS: ReadonlySet<Code> = new Set<Code>(['failed', 'model_away', 'model_not_ready', 'overdue', 'result_unknown'])

/** What a person reads in a chat program: in their language, and with the number of the run where it helps somebody. */
export function saidProblem(language: 'en' | 'de', { code, run }: { code: Code; run: string | null }): string {
  const said = (language === 'de' ? SAYS_IN_GERMAN : SAYS)[code]
  return run === null || !FOR_OTHERS.has(code) ? said : `${said} ${language === 'de' ? 'Nummer für die Leute, die das hier betreiben' : 'Number for the people who run this'}: ${run}`
}

const CODES: Record<string, Code> = {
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
