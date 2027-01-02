/**
 * GitHub, and the GitHub Enterprise Server that a company runs itself. Both have the same actions, and the settings say which one is asked (`own_server`
 * in `apps/github/app.yaml`). A server knows only what its version knows, and nobody has to say which one that is:
 *
 * - A question in GraphQL names the parts that not every GitHub has (`part`). The server says no to a question with a word that it does not know, and then
 *   it is asked once more without those parts. So a newer version gives more by itself.
 * - What cannot be left out is refused with the words of the server, before anything was changed.
 *
 * Read on 30 December 2026, and held against the schemas of the versions 3.19 to 3.23: https://docs.github.com/en/enterprise-server@3.23/graphql/overview/public-schema,
 * https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/getting-started-with-the-rest-api and
 * https://docs.github.com/en/enterprise-server@3.23/graphql/guides/forming-calls-with-graphql#the-graphql-endpoint.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone } from '../../calls/fill.ts'
import { isObject, type JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { isNotThere, isText } from '../common.ts'
import type { AskedAnswer, FunctionParts } from '../index.ts'

/**
 * What is not everywhere. `statuses` of issues: only at github.com. `fields` of issues: on servers from 3.22 on (3.21 has them without their numbers).
 * `options`: which options of a field somebody has changed, from 3.23 on. `search`: a question for the entries of a project, from 3.20 on.
 */
export type Part = 'statuses' | 'fields' | 'options' | 'search'
/** In this order they are left out, until the server knows every word. */
const TRIES: ReadonlyArray<readonly Part[]> = [['fields', 'options', 'search'], ['fields', 'search'], ['search'], []]

/** A part of a question that not every GitHub knows. The answer is then without it. */
export const part = (which: Part, text: string): string => `⟦${which}:${text}⟧`
/** What stands there in place of it. */
export const inPlaceOf = (which: Part, text: string): string => `⟦!${which}:${text}⟧`

/** The question for a GitHub that has these parts. */
export function questionFor(query: string, has: (which: Part) => boolean): string {
  const open: boolean[] = []
  let all = ''
  for (const [piece] of query.matchAll(/⟦!?\w+:|⟧|[^⟦⟧]+/g)) {
    if (piece === '⟧') open.pop()
    else if (piece.startsWith('⟦!')) open.push(!has(piece.slice(2, -1) as Part))
    else if (piece.startsWith('⟦')) open.push(has(piece.slice(1, -1) as Part))
    else if (open.every(Boolean)) all += piece
  }
  return all
}

/** The name of the company's own server, or null: it is github.com. */
export const ownServer = ({ host }: Readonly<Record<string, string>>): string | null => (isText(host) ? host : null)

/** "Field 'planningStatuses' doesn't exist on type 'Repository'", "No such type IssueFieldText, so it can't be a fragment condition" */
const UNKNOWN = /(?:Field '\w+' doesn't (?:exist on type|accept argument) '\w+'|No such type \w+|Argument '\w+' on Field '\w+' has an invalid value|InputObject '\w+' doesn't accept argument '\w+'|\w+ isn't a defined input type)/
const unknownIn = (error: unknown): string | null => (error instanceof Error ? (UNKNOWN.exec(error.message)?.[0] ?? null) : null)

type Ask = FunctionParts['ask']
const isGraph = ({ path }: AppRequest): boolean => path === '/graphql'

async function askedThere(ask: Ask, request: AppRequest, values: JsonObject, how: Parameters<Ask>[2]): Promise<AskedAnswer> {
  const questions = [...new Set(TRIES.map((has) => questionFor(String(values.query), (which) => has.includes(which))))]
  for (const [index, query] of questions.entries()) {
    try {
      return await ask({ ...request, at: 'graph' }, { ...values, query }, how)
    } catch (error) {
      const unknown = unknownIn(error)
      if (unknown === null) throw error
      if (index === questions.length - 1) throw new NotDone(`The GitHub Enterprise Server of this connection does not have this. It says: ${unknown}. A newer version of it may have it.`)
    }
  }
  throw new TypeError('no question')
}

/** Where a server keeps what it does not give itself: at an address of its own, or in the storage that the company has given it. */
function storeOf(link: string, host: string, { storage }: Readonly<Record<string, string>>): string {
  const there = URL.canParse(link) ? new URL(link).host.toLowerCase() : ''
  if (there === host.toLowerCase()) return 'files'
  if (there.endsWith(`.${host.toLowerCase()}`)) return 'media'
  if (isText(storage) && there === new URL(`https://${storage}`).host) return 'logs'
  throw new BadInput(`The server keeps this file at "${startOf(there, 200)}", and the settings of the connection do not say that this place belongs to it. An administrator can enter it there, as the place where the server keeps logs and files of runs.`)
}

const FIELD_AT = 'query ($owner: String!, $name: String!, $issue: Int!) { repository(owner: $owner, name: $name) { issue(number: $issue) { id } issueFields(first: 100) { nodes { ... on Node { id } ... on IssueFieldCommon { fullDatabaseId } } } } }'
/** Empties a field of an issue. github.com has an address for it (`DELETE …/issue-field-values/{id}`), and a server only this. */
async function emptied(ask: Ask, { owner, name, issue, id }: JsonObject): Promise<AskedAnswer> {
  const graph = (query: string, variables: JsonObject, how: Parameters<Ask>[2]) => askedThere(ask, { method: 'POST', path: '/graphql', body: { query: '${input.query}', variables: '${input.variables}' } }, { query, variables }, how)
  const { value } = await graph(FIELD_AT, { owner: owner!, name: name!, issue: issue! }, { prepares: true, mayRepeat: true })
  const { issue: one, issueFields } = ((value as JsonObject).data as JsonObject).repository as { issue: JsonObject; issueFields: { nodes: JsonObject[] } }
  const field = issueFields.nodes.find((each) => String(each.fullDatabaseId) === String(id))
  if (!field) throw new BadInput('The organisation of this repository does not have this field any more.')
  try {
    return await graph('mutation ($issue: ID!, $field: ID!) { deleteIssueFieldValue(input: { issueId: $issue, fieldId: $field }) { clientMutationId } }', { issue: one.id!, field: field.id! }, {})
  } catch (error) {
    // there was nothing in it
    if (isNotThere(error)) return { status: 404, value: undefined, version: null, headerOf: () => null, file: null }
    throw error
  }
}

/** The way to ask, for the GitHub that the settings name. */
export function askAt(settings: Readonly<Record<string, string>>, ask: Ask): Ask {
  const host = ownServer(settings)
  return (request, values, how) => {
    const hasQuestion = isGraph(request) && isObject(values) && isText(values.query)
    if (host === null) return hasQuestion ? ask(request, { ...values, query: questionFor(String(values.query), () => true) }, how) : ask(request, values, how)
    if (hasQuestion) return askedThere(ask, request, values, how)
    if (how?.link !== undefined && request.at !== undefined) return ask({ ...request, at: storeOf(how.link, host, settings) }, values, how)
    if (request.method === 'DELETE' && request.path.endsWith('/issue-field-values/{id}') && values) return emptied(ask, values)
    return ask(request, values, how)
  }
}
export const there = <Parts extends { ask: unknown; settings: Readonly<Record<string, string>> }>(parts: Parts): Parts => ({ ...parts, ask: askAt(parts.settings, parts.ask as Ask) })
