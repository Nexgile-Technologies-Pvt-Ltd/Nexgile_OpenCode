/**
 * JSY-2.2 (#1091): the calls that change a ticket, for Jira Cloud (REST version 3) and Data Center (version 2). They are
 * signed with the token that may write, which nothing else uses.
 *
 * - **Refused** is an answer and no error: Jira says in words why, and names the fields. The words are the customer's
 *   (names of fields, sentences of their workflow): they are shown on the work item as text and reach no log line.
 * - A ticket that is being changed by somebody else at the same moment (409) is asked for again a little later.
 * - **A transition** is found by the status it leads to; the names of transitions say nothing for sure.
 * - Data Center wants a person's sign-in name, and the copy knows their key, which stays: the name is asked for.
 *
 * Sources (read on 22 December 2026): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/,
 * https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-issue/.
 */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { idOf, isObject, lineOf, listOf, numberIdOf, type Json } from './fields.ts'
import { markdownToAdf, markdownToWiki } from './texts.ts'

/** What the account needs in the project, by Jira's own names; the last one only to make tickets. */
export const WRITER_PERMISSIONS = ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'TRANSITION_ISSUES', 'ASSIGN_ISSUES', 'SCHEDULE_ISSUES', 'ADD_COMMENTS', 'CREATE_ISSUES'] as const
export type WriterPermission = (typeof WRITER_PERMISSIONS)[number]
/** What a Cloud token needs. */
export const WRITER_SCOPES = ['read:jira-work', 'write:jira-work'] as const

/** Why Jira did not do it, in its words, all of them and by field. */
export interface Refused {
  gone: boolean
  words: string
  fields: Partial<Record<WorkItemTicketField, string>>
}

export interface TicketEdit {
  title?: string
  /** Markdown. */
  purpose?: string
  /** The id of a priority there. */
  priority?: string
  dueDate?: string | null
  labels?: readonly string[]
  /** An account's id. */
  assignee?: string | null
}

interface NamedChoice {
  id: string
  name: string
}
export interface Transition {
  id: string
  to: NamedChoice
  /** Fields that Jira wants with it and has no value for. */
  needs: string[]
  /** The resolutions to choose from, when its screen asks for one. */
  resolutions: NamedChoice[]
  needsResolution: boolean
}

export interface TicketWriter {
  /** The scopes and permissions that are missing in the project, by their own names. */
  missing(projectKey: string): Promise<string[]>
  edit(ticket: string, change: TicketEdit): Promise<Refused | null>
  /** The priorities that this ticket can get. */
  priorities(ticket: string): Promise<NamedChoice[]>
  transitions(ticket: string): Promise<Transition[]>
  move(ticket: string, transition: string, resolution: string | null): Promise<Refused | null>
  comment(ticket: string, markdown: string): Promise<Refused | null>
  create(of: { project: string; type: string; title: string; purpose: string }): Promise<{ id: string; key: string } | Refused>
}

const WORDS_CHARS = 255
const FIELD_OF: Readonly<Record<string, WorkItemTicketField>> = { summary: 'title', description: 'purpose', priority: 'priority', duedate: 'dueDate', labels: 'labels', assignee: 'assignee', status: 'status', resolution: 'status' }
const ID_OF: Readonly<Record<keyof TicketEdit, string>> = { title: 'summary', purpose: 'description', priority: 'priority', dueDate: 'duedate', labels: 'labels', assignee: 'assignee' }

const jsonOf = (res: SafeResponse): Json => {
  try {
    const value = res.json()
    return isObject(value) ? value : {}
  } catch {
    return {}
  }
}

function refusedOf(res: SafeResponse): Refused {
  if (res.status === 409) throw new BusyProblem('too_many_requests', 'The ticket is being changed.', null)
  const { errorMessages, errors, message } = jsonOf(res)
  const all = (Array.isArray(errorMessages) ? errorMessages : [message]).flatMap((m) => lineOf(m, WORDS_CHARS) ?? [])
  const fields: Refused['fields'] = {}
  for (const [id, said] of Object.entries(isObject(errors) ? errors : {})) {
    const words = lineOf(said, WORDS_CHARS)
    if (!words) continue
    all.push(words)
    if (Object.hasOwn(FIELD_OF, id)) fields[FIELD_OF[id]!] = words
  }
  return { gone: res.status === 404, words: lineOf(all.join(' '), WORDS_CHARS) ?? '', fields }
}

const asJson = (method: 'POST' | 'PUT', body: object) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const choicesOf = (field: unknown): NamedChoice[] => listOf(isObject(field) ? field.allowedValues : null).flatMap((v) => (idOf(v.id) && lineOf(v.name) ? [{ id: idOf(v.id)!, name: lineOf(v.name)! }] : [])).slice(0, 200)

export function jiraWriter(session: ConnectionSession): TicketWriter {
  const cloud = session.kind === 'jira_cloud'
  const api = `/rest/api/${cloud ? 3 : 2}`
  const names = new Map<string, string>()
  const issue = (ticket: string, below = '') => `${api}/issue/${encodeURIComponent(ticket)}${below}`
  const textThere = (markdown: string) => (cloud ? markdownToAdf(markdown) : markdownToWiki(markdown))
  const write = async (path: string, init: ReturnType<typeof asJson>): Promise<Refused | null> => {
    const res = await session.request(path, init)
    return res.status >= 200 && res.status < 300 ? null : refusedOf(res)
  }
  const read = async (path: string): Promise<Json> => {
    const res = await session.request(path)
    if (res.status === 200) return jsonOf(res)
    if (res.status === 404) return {}
    throw new TrackerError('not_understood')
  }

  /** How Data Center names the person to assign; the key itself for one it does not tell. */
  async function nameOf(account: string): Promise<string> {
    const known = names.get(account)
    if (known !== undefined) return known
    const name = lineOf((await read(`${api}/user?key=${encodeURIComponent(account)}`)).name) ?? account
    names.set(account, name)
    return name
  }
  /** Whether a call gets past the gateway, which looks at the token's scopes before anything else. */
  async function inScope(path: string, init?: ReturnType<typeof asJson>): Promise<boolean> {
    try {
      await session.request(path, init)
      return true
    } catch (err) {
      if (err instanceof ConnectionProblem && err.code === 'rights_missing') return false
      throw err
    }
  }

  return {
    async missing(projectKey) {
      const permissions = `${api}/mypermissions?${new URLSearchParams({ projectKey, ...(cloud ? { permissions: WRITER_PERMISSIONS.join(',') } : {}) })}`
      if (cloud) {
        // a ticket without a project is never made: Jira refuses the scope first, and the missing project only of a token that may write
        const scopes = [...((await inScope(permissions)) ? [] : [WRITER_SCOPES[0]]), ...((await inScope(`${api}/issue`, asJson('POST', { fields: {} }))) ? [] : [WRITER_SCOPES[1]])]
        if (scopes.length > 0) return scopes
      }
      const has = (await read(permissions)).permissions
      const may = isObject(has) ? has : {}
      return WRITER_PERMISSIONS.filter((p) => !(isObject(may[p]) && may[p].havePermission === true))
    },

    async edit(ticket, change) {
      const fields: Json = {}
      for (const [field, id] of Object.entries(ID_OF) as Array<[keyof TicketEdit, string]>) {
        const value = change[field]
        if (value === undefined) continue
        if (field === 'purpose') fields[id] = textThere(value as string)
        else if (field === 'priority') fields[id] = { id: value }
        else if (field === 'assignee') fields[id] = value === null ? null : cloud ? { accountId: value } : { name: await nameOf(value as string) }
        else fields[id] = value
      }
      return write(issue(ticket), asJson('PUT', { fields }))
    },

    async priorities(ticket) {
      const { fields } = await read(issue(ticket, '/editmeta'))
      return choicesOf(isObject(fields) ? fields.priority : null)
    },

    async transitions(ticket) {
      return listOf((await read(issue(ticket, '/transitions?expand=transitions.fields'))).transitions).flatMap((t) => {
        const [id, to] = [idOf(t.id), isObject(t.to) ? t.to : {}]
        const [toId, toName] = [idOf(to.id), lineOf(to.name)]
        // one that a rule of the workflow holds back at the moment
        if (!id || !toId || !toName || t.isAvailable === false) return []
        const fields = Object.entries(isObject(t.fields) ? t.fields : {}).flatMap(([key, field]) => (isObject(field) ? [{ key, field }] : []))
        const wanted = fields.filter(({ field }) => field.required === true && field.hasDefaultValue !== true)
        return [
          {
            id,
            to: { id: toId, name: toName },
            needs: wanted.filter(({ key }) => key !== 'resolution').map(({ key, field }) => lineOf(field.name) ?? key),
            resolutions: choicesOf(fields.find(({ key }) => key === 'resolution')?.field),
            needsResolution: wanted.some(({ key }) => key === 'resolution'),
          },
        ]
      })
    },

    move: (ticket, transition, resolution) => write(issue(ticket, '/transitions'), asJson('POST', { transition: { id: transition }, ...(resolution === null ? {} : { fields: { resolution: { id: resolution } } }) })),

    comment: (ticket, markdown) => write(issue(ticket, '/comment'), asJson('POST', { body: textThere(markdown) })),

    async create({ project, type, title, purpose }) {
      const text = textThere(purpose)
      const res = await session.request(`${api}/issue`, asJson('POST', { fields: { project: { id: project }, issuetype: { id: type }, summary: title, ...(text ? { description: text } : {}) } }))
      if (res.status !== 201) return refusedOf(res)
      const made = jsonOf(res)
      const [id, key] = [numberIdOf(made.id), lineOf(made.key)]
      if (!id || !key) throw new TrackerError('not_understood')
      return { id, key }
    },
  }
}
