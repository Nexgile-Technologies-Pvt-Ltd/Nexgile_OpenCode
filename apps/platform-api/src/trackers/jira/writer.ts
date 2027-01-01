/**
 * JSY-2.2 (#1091): the calls that change a ticket, for Jira Cloud (REST version 3) and Data Center (version 2). They are
 * signed with the token that may write, which nothing else uses.
 *
 * - A ticket that is being changed by somebody else at the same moment (409) is asked for again a little later.
 * - **A transition** is found by the status it leads to; the names of transitions say nothing for sure.
 * - **A ticket in another one** names it as its parent. In Data Center a story names its epic in a field of Jira Software
 *   instead, and an epic wants its name in one more field.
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
import { putAll, type WantedField } from '../new-fields.ts'
import type { NamedChoice, Refused, TicketEdit, TicketWriter } from '../writer.ts'
import { idOf, isObject, lineOf, listOf, numberIdOf, type Json } from './fields.ts'
import { GIVEN, wantedField } from './new-fields.ts'
import { markdownToAdf, markdownToWiki } from './texts.ts'

/** What the account needs in the project, by Jira's own names; the last one only to make tickets. */
export const WRITER_PERMISSIONS = ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'TRANSITION_ISSUES', 'ASSIGN_ISSUES', 'SCHEDULE_ISSUES', 'ADD_COMMENTS', 'CREATE_ISSUES'] as const
export type WriterPermission = (typeof WRITER_PERMISSIONS)[number]
/** What a Cloud token needs. */
export const WRITER_SCOPES = ['read:jira-work', 'write:jira-work'] as const

/** What the fields need that are set here. Making tickets is asked for when somebody makes one. */
export function rightsFor(sends: readonly WorkItemTicketField[]): string[] {
  const permissions: WriterPermission[] = ['BROWSE_PROJECTS', 'EDIT_ISSUES', ...(sends.includes('status') ? (['TRANSITION_ISSUES'] as const) : []), ...(sends.includes('assignee') ? (['ASSIGN_ISSUES'] as const) : []), ...(sends.includes('dueDate') ? (['SCHEDULE_ISSUES'] as const) : []), 'ADD_COMMENTS']
  return [...WRITER_SCOPES, ...permissions]
}

const WORDS_CHARS = 255
/** Fields of one type of ticket that are read, so many a call. */
const [META_PAGE, META_FIELDS] = [200, 1_000]
const META_BYTES = 32 * 1024 * 1024
const EPIC_NAME = 'com.pyxis.greenhopper.jira:gh-epic-label'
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

/** `sent`: the fields of a new ticket, so that those it did not have and was refused for are known. */
export function refusedOf(res: SafeResponse, sent?: readonly string[]): Refused {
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
  const wants = sent && isObject(errors) ? Object.keys(errors).flatMap((id) => (idOf(id) && !sent.includes(id) && !GIVEN.has(id) ? [id] : [])) : []
  return { gone: res.status === 404, words: lineOf(all.join(' '), WORDS_CHARS) ?? '', fields, ...(wants.length > 0 ? { wants } : {}) }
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

  /** One that answers a list; nothing for what the account may not see. */
  const readList = async (path: string): Promise<Json[]> => {
    const res = await session.request(path)
    if (res.status !== 200) return []
    try {
      return listOf(res.json())
    } catch {
      throw new TrackerError('not_understood')
    }
  }

  /** The field that a Data Center wants filled in for an epic; null: it has none. */
  let epicNames: Promise<string | null> | null = null
  const epicName = () => (epicNames ??= readList(`${api}/field`).then((fields) => idOf(fields.find((f) => isObject(f.schema) && f.schema.custom === EPIC_NAME)?.id)))

  /** How Data Center names the person to assign; the key itself for one it does not tell. */
  async function nameOf(account: string): Promise<string> {
    const known = names.get(account)
    if (known !== undefined) return known
    const name = lineOf((await read(`${api}/user?key=${encodeURIComponent(account)}`)).name) ?? account
    names.set(account, name)
    return name
  }
  /** An account in a field for a person. */
  const person = async (account: string): Promise<Json> => (cloud ? { accountId: account } : { name: await nameOf(account) })

  /** The fields of a new ticket of a type. None from a Jira that does not tell them (Data Center before 8.4), or to an account that may make none. */
  const metas = new Map<string, Promise<Json[]>>()
  async function readMeta(project: string, type: string): Promise<Json[]> {
    const out: Json[] = []
    while (out.length < META_FIELDS) {
      const res = await session.request(`${api}/issue/createmeta/${encodeURIComponent(project)}/issuetypes/${encodeURIComponent(type)}?${new URLSearchParams({ startAt: String(out.length), maxResults: String(META_PAGE) })}`, { maxBytes: META_BYTES })
      if (res.status !== 200) return []
      const page = jsonOf(res)
      const some = listOf(page.fields ?? page.values)
      out.push(...some)
      if (some.length === 0 || page.isLast === true || out.length >= (typeof page.total === 'number' ? page.total : 0)) break
    }
    return out
  }
  async function wants(project: string, type: string, also: readonly string[] = []): Promise<WantedField[]> {
    const key = `${project} ${type}`
    const meta = metas.get(key) ?? readMeta(project, type)
    metas.set(key, meta)
    return (await meta).flatMap((field) => wantedField(field, { cloud, also, person }) ?? [])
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
        else if (field === 'assignee') fields[id] = value === null ? null : await person(value as string)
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

    async statuses(ticket) {
      const { fields } = await read(issue(ticket, '?fields=project,issuetype'))
      const { project, issuetype } = isObject(fields) ? fields : {}
      const [inProject, ofType] = [idOf(isObject(project) ? project.id : null), idOf(isObject(issuetype) ? issuetype.id : null)]
      if (!inProject || !ofType) return []
      const byType = await readList(`${api}/project/${encodeURIComponent(inProject)}/statuses`)
      return listOf(byType.find((t) => idOf(t.id) === ofType)?.statuses).flatMap((s) => (idOf(s.id) && lineOf(s.name) ? [{ id: idOf(s.id)!, name: lineOf(s.name)! }] : []))
    },

    move: (ticket, transition, resolution) => write(issue(ticket, '/transitions'), asJson('POST', { transition: { id: transition }, ...(resolution === null ? {} : { fields: { resolution: { id: resolution } } }) })),

    comment: (ticket, markdown) => write(issue(ticket, '/comment'), asJson('POST', { body: textThere(markdown) })),

    wants,

    async create({ project, type, title, purpose, epic = false, above = null, epicField = null, fields: said = {} }) {
      const named = epic && !cloud ? await epicName() : null
      const under = above === null ? {} : !cloud && above.epic && epicField ? { [epicField]: above.key } : { parent: { id: above.id } }
      const asked = Object.keys(said).length === 0 ? [] : await putAll(await wants(project, type, Object.keys(said)), said)
      const send = async (text: ReturnType<typeof textThere>) => {
        const fields: Json = { ...Object.fromEntries(asked), project: { id: project }, issuetype: { id: type }, summary: title, ...(text ? { description: text } : {}), ...(named ? { [named]: title } : {}), ...under }
        const res = await session.request(`${api}/issue`, asJson('POST', { fields }))
        return { res, refused: res.status === 201 ? null : refusedOf(res, Object.keys(fields)) }
      }
      const text = textThere(purpose)
      let { res, refused } = await send(text)
      // the project wants a text in each ticket, and the item says no more than its title
      if (refused?.fields.purpose && !text) ({ res, refused } = await send(textThere(title)))
      if (refused) return refused
      const made = jsonOf(res)
      const [id, key] = [numberIdOf(made.id), lineOf(made.key)]
      if (!id || !key) throw new TrackerError('not_understood')
      return { id, key }
    },
  }
}
