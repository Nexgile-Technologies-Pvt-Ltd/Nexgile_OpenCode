/**
 * The requests to a Jira Data Center that go through a customer's relay, and no others. The relay reads each order with
 * `readJiraRequest` before it adds a token, and platform-api reads with the same function what it is about to ask, so a request that the
 * relay would turn down never leaves.
 *
 * - **What is asked** is what this service asks a Jira (`trackers/jira`): the projects, their tickets with comments and files, and what a
 *   change needs. A token can mostly do more: read filters, boards, people and settings. None of that is here.
 * - **A search** is about one project, in the three forms that this service writes. No other text gets into a query of Jira.
 * - **Each request says which project it is about**, or which ticket, whose project the relay looks up. What asks about nothing of a
 *   project is `own`: the relay tells no more of it than this service reads.
 * - **`changes`** needs `write` in the relay's file, and so does **`forWriting`**: a question that only a change asks.
 *
 * The path and the body are made again from what was read, so Jira cannot read another request in them than was read here.
 * Pure, and used in both programs.
 */
import type { GitRequestMethod } from './git-requests.ts'

export type JiraOwnQuestion = 'me' | 'projects' | 'words' | 'person'
export type JiraAbout =
  | { own: JiraOwnQuestion }
  /** Its key or its number. */
  | { project: string }
  /** The key or the number of a ticket. `file`: one of its files, by the number. */
  | { issue: string; file?: string }

export interface JiraRequest {
  about: JiraAbout
  changes: boolean
  forWriting: boolean
  method: GitRequestMethod
  path: string
  /** What is sent along, as JSON; null: nothing. */
  body: string | null
}

/** What a request sends along at most: the text of a ticket, or a comment. */
export const JIRA_BODY_BYTES = 2 * 1024 * 1024

const API = '/rest/api/2'
const NUMBER = /^\d{1,15}$/
const PROJECT = /^(?:\d{1,15}|[A-Za-z][A-Za-z0-9_]{0,254})$/
const ISSUE = /^(?:\d{1,15}|[A-Za-z][A-Za-z0-9_]{0,254}-\d{1,15})$/
const FIELD = /^[A-Za-z][A-Za-z0-9_.:-]{0,99}$/
const JQL = /^project = (\d{1,15})(?:(?: AND id > \d{1,15})?(?: AND updated >= "\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}")? ORDER BY id ASC| AND id in \(\d{1,15}(?:, \d{1,15}){0,999}\) ORDER BY id ASC)?$/
const EXPAND: readonly string[] = ['changelog', 'renderedFields']
/** What a ticket that is there gets other values in. The project and the type of one are never changed from here. */
const EDITED: ReadonlySet<string> = new Set(['summary', 'description', 'priority', 'duedate', 'labels', 'assignee'])

/** Jira Service Management: the customer does not see the comment. */
const TEAM_NOTE = [{ key: 'sd.public.comment', value: { internal: true } }]

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const only = (value: Json, ...keys: string[]) => Object.keys(value).every((key) => keys.includes(key))

function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part)
  } catch {
    return null
  }
}

function objectOf(body: Uint8Array | null): Json | null {
  if (body === null || body.byteLength > JIRA_BODY_BYTES) return null
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** The query with these names and no others, each at most once and with a good value; null: it is another one. */
function queryOf(query: string, rules: Readonly<Record<string, RegExp | string>>): string | null {
  const given = new URLSearchParams(query)
  const names = [...given.keys()]
  if (new Set(names).size !== names.length) return null
  for (const [name, value] of given) {
    const rule = Object.hasOwn(rules, name) ? rules[name]! : null
    if (rule === null || (typeof rule === 'string' ? value !== rule : !rule.test(value))) return null
  }
  const text = given.toString()
  return text === '' ? '' : `?${text}`
}
const PAGE = { startAt: /^\d{1,9}$/, maxResults: /^\d{1,4}$/ } as const

function searchOf(body: Uint8Array | null): { project: string; body: string } | null {
  const asked = objectOf(body)
  if (!asked || !only(asked, 'jql', 'startAt', 'maxResults', 'fields', 'expand')) return null
  const { jql, startAt, maxResults, fields, expand } = asked
  const project = typeof jql === 'string' ? JQL.exec(jql)?.[1] : undefined
  if (!project || startAt !== 0 || !Number.isInteger(maxResults) || (maxResults as number) < 0 || (maxResults as number) > 1000) return null
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > 200 || !fields.every((f) => typeof f === 'string' && FIELD.test(f))) return null
  if (expand !== undefined && !(Array.isArray(expand) && expand.every((e) => EXPAND.includes(e as string)))) return null
  return { project, body: JSON.stringify({ jql, startAt, maxResults, fields, ...(expand === undefined ? {} : { expand }) }) }
}

const idOf = (v: unknown): string | null => (isObject(v) && only(v, 'id') && typeof v.id === 'string' && NUMBER.test(v.id) ? v.id : null)

/** What a change of a ticket sends along; null: it is something else. */
function changeOf(kind: 'edit' | 'transitions' | 'comment', body: Uint8Array | null): string | null {
  const given = objectOf(body)
  if (!given) return null
  if (kind === 'comment') {
    if (!only(given, 'body', 'properties') || typeof given.body !== 'string') return null
    if (given.properties === undefined) return JSON.stringify({ body: given.body })
    // DOR-7: that it is a note for the team, and nothing else, is written beside a comment
    return JSON.stringify(given.properties) === JSON.stringify(TEAM_NOTE) ? JSON.stringify({ body: given.body, properties: TEAM_NOTE }) : null
  }
  if (kind === 'edit') return only(given, 'fields') && isObject(given.fields) && Object.keys(given.fields).every((key) => EDITED.has(key)) ? JSON.stringify({ fields: given.fields }) : null
  const transition = idOf(given.transition)
  if (!only(given, 'transition', 'fields') || !transition) return null
  if (given.fields === undefined) return JSON.stringify({ transition: { id: transition } })
  const resolution = isObject(given.fields) && only(given.fields, 'resolution') ? idOf(given.fields.resolution) : null
  return resolution ? JSON.stringify({ transition: { id: transition }, fields: { resolution: { id: resolution } } }) : null
}

function newTicketOf(body: Uint8Array | null): { project: string; body: string } | null {
  const given = objectOf(body)
  if (!given || !only(given, 'fields') || !isObject(given.fields) || !Object.keys(given.fields).every((key) => FIELD.test(key))) return null
  const project = idOf(given.fields.project)
  return project ? { project, body: JSON.stringify({ fields: given.fields }) } : null
}

/** What a request to a Jira is, by its method, its path below the address with the query, and what it sends along; null: none that goes through a relay. */
export function readJiraRequest(method: string, target: string, body: Uint8Array | null): JiraRequest | null {
  const at = target.indexOf('?')
  const [path, query] = at === -1 ? [target, ''] : [target.slice(0, at), target.slice(at + 1)]
  const made = (about: JiraAbout, more: string | null, o: Partial<Pick<JiraRequest, 'changes' | 'forWriting' | 'body'>> & { path?: string } = {}): JiraRequest | null =>
    more === null ? null : { about, changes: o.changes ?? false, forWriting: o.forWriting ?? false, method: method as GitRequestMethod, path: `${o.path ?? path}${more}`, body: o.body ?? null }

  const file = /^\/secure\/attachment\/(\d{1,15})\/([^/]{1,3000})$/.exec(path)
  if (file) {
    const [name, issue] = [decoded(file[2]!), /^issue=([^&]+)$/.exec(query)?.[1]]
    // the ticket is for the relay, which looks the file up in it; Jira is not told
    return method === 'GET' && body === null && name && !/[/\\\p{Cc}]/u.test(name) && name !== '.' && name !== '..' && issue && ISSUE.test(issue) ? made({ issue, file: file[1]! }, '', { path: `/secure/attachment/${file[1]}/${encodeURIComponent(name)}` }) : null
  }
  if (!path.startsWith(`${API}/`)) return null
  const parts = path.slice(API.length + 1).split('/')
  const [what = '', ref = '', below] = parts

  if (method === 'POST' && what === 'search' && parts.length === 1 && query === '') {
    const search = searchOf(body)
    return search && made({ project: search.project }, '', { body: search.body })
  }
  if (method === 'POST' && what === 'issue' && query === '') {
    if (parts.length === 1) {
      const ticket = newTicketOf(body)
      return ticket && made({ project: ticket.project }, '', { changes: true, body: ticket.body })
    }
    const change = parts.length === 3 && ISSUE.test(ref) && (below === 'transitions' || below === 'comment') ? changeOf(below, body) : null
    return change === null ? null : made({ issue: ref }, '', { changes: true, body: change })
  }
  if (method === 'PUT' && what === 'issue' && parts.length === 2 && ISSUE.test(ref) && query === '') {
    const change = changeOf('edit', body)
    return change === null ? null : made({ issue: ref }, '', { changes: true, body: change })
  }
  // DOR-7: the comment of an agent changes while it works. Jira lets the account change its own ones, as its rights say
  if (method === 'PUT' && what === 'issue' && parts.length === 4 && ISSUE.test(ref) && below === 'comment' && NUMBER.test(parts[3]!) && query === '') {
    const given = objectOf(body)
    return given && only(given, 'body') && typeof given.body === 'string' ? made({ issue: ref }, '', { changes: true, body: JSON.stringify({ body: given.body }) }) : null
  }
  if (method !== 'GET' || body !== null) return null

  if (parts.length === 1) {
    if (what === 'myself') return made({ own: 'me' }, queryOf(query, {}))
    if (what === 'project') return made({ own: 'projects' }, queryOf(query, {}))
    if (what === 'status' || what === 'field' || what === 'issueLinkType') return made({ own: 'words' }, queryOf(query, {}))
    if (what === 'user') return new URLSearchParams(query).has('key') ? made({ own: 'person' }, queryOf(query, { key: /^[^\p{Cc}]{1,255}$/u }), { forWriting: true }) : null
    if (what !== 'mypermissions') return null
    const project = new URLSearchParams(query).get('projectKey')
    return project && PROJECT.test(project) ? made({ project }, queryOf(query, { projectKey: PROJECT }), { forWriting: true }) : null
  }
  if (what === 'project' && PROJECT.test(ref)) return parts.length === 2 || (parts.length === 3 && below === 'statuses') ? made({ project: ref }, queryOf(query, {})) : null
  if (what !== 'issue') return null
  if (ref === 'createmeta') {
    const [, , project = '', types, type = ''] = parts
    return parts.length === 5 && PROJECT.test(project) && types === 'issuetypes' && NUMBER.test(type) ? made({ project }, queryOf(query, PAGE), { forWriting: true }) : null
  }
  if (!ISSUE.test(ref)) return null
  if (parts.length === 2) return query === '' ? null : made({ issue: ref }, queryOf(query, { fields: 'project,issuetype' }))
  if (parts.length !== 3) return null
  if (below === 'comment') return made({ issue: ref }, queryOf(query, { ...PAGE, orderBy: '-created', expand: 'renderedBody,properties' }))
  if (below === 'editmeta') return made({ issue: ref }, queryOf(query, {}), { forWriting: true })
  return below === 'transitions' ? made({ issue: ref }, queryOf(query, { expand: 'transitions.fields' }), { forWriting: true }) : null
}
