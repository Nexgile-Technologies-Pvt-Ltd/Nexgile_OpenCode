/** What Linear answers when it does not do what was asked: words for the person, and the field that they are about (https://linear.app/developers/graphql#error-handling). */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { TrackerError } from '../errors.ts'
import type { GraphqlAnswer, GraphqlError } from '../graphql.ts'
import { isObject, lineOf, type Json } from '../jira/fields.ts'
import type { Refused } from '../writer.ts'

const WORDS_CHARS = 255
/** How Linear names the fields that we send, in its words about them. */
const FIELDS: ReadonlyArray<[WorkItemTicketField, RegExp]> = [
  ['labels', /label/i],
  ['assignee', /assignee|\buser\b/i],
  ['dueDate', /due ?date/i],
  ['priority', /priority/i],
  ['status', /state|status/i],
  ['purpose', /description/i],
  ['title', /title/i],
]

export const mayNot = (e: Pick<GraphqlError, 'code'>): boolean => e.code === 'FORBIDDEN'
/** Of something that is not there, or that the account does not see: Linear does not say which. */
export const isMissing = (e: Pick<GraphqlError, 'message'>, what: string): boolean => new RegExp(`entity not found.*${what}`, 'i').test(e.message)

/** `sent`: the fields that the change was about; of one alone it is known without the words. */
export function refusedOf({ errors }: Pick<GraphqlAnswer, 'errors'>, sent: readonly WorkItemTicketField[] = []): Refused {
  const words = errors.map((e) => lineOf(e.said ?? e.message, WORDS_CHARS)).filter((w) => w !== null)
  const [only] = sent.length === 1 ? sent : []
  const fields: Refused['fields'] = {}
  for (const said of words) {
    const field = only ?? FIELDS.find(([name, isAbout]) => sent.includes(name) && isAbout.test(said))?.[0]
    if (field) fields[field] = said
  }
  return { gone: errors.some((e) => isMissing(e, 'issue$')), words: lineOf(words.join(' '), WORDS_CHARS) ?? '', fields }
}

/** The answer of a change by its name; null: it was refused, and `errors` says why. Throws what is no answer to it. */
export function doneOf(answer: GraphqlAnswer, name: string): Json | null {
  const done = answer.data[name]
  if (isObject(done) && done.success === true) return done
  if (answer.errors.some((e) => e.code === 'INTERNAL_SERVER_ERROR')) throw new ConnectionProblem('unreachable', 'Linear could not answer.')
  if (answer.errors.some((e) => e.code === 'RATELIMITED')) throw new BusyProblem('too_many_requests', 'Linear asks us to wait.', null)
  if (answer.errors.length === 0) throw new TrackerError('not_understood')
  return null
}
