/**
 * The calls that change an issue of GitHub, through its REST interface.
 *
 * - **A status** is a name where GitHub's own statuses are turned on, else open or closed with a reason. An issue is never
 *   closed as a duplicate from here: GitHub wants to know of which one.
 * - **What an account may not set is dropped without a word** by GitHub (labels, people and types need more than reading),
 *   so each answer is compared with what was asked for.
 * - **A label** that the repository does not have is made by GitHub when an issue gets it.
 * - **Whether the token may write** is asked with an issue without a title, which is refused for that reason only by who may.
 *
 * Source (read on 27 December 2026): https://docs.github.com/en/rest/issues/issues.
 */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { objectOf } from '../graphql.ts'
import { issueTextThere } from '../issue-texts.ts'
import { isObject, lineOf, listOf, numberIdOf, type Json } from '../jira/fields.ts'
import type { NamedChoice, Refused, TicketWriter } from '../writer.ts'
import { ownerOf, readShape } from './client.ts'
import { statusesOf, typesOf } from './fields.ts'

/** What the token needs, and what the account needs in the repository, by GitHub's own names. */
export const GITHUB_WRITER_PERMISSION = 'Issues: Read and write'
export const GITHUB_WRITER_ROLE = 'Triage'
const ROLES = new Set(['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'])

const WORDS_CHARS = 255
const HEADERS = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
const asJson = (method: 'POST' | 'PATCH' | 'DELETE', body: object) => ({ method, headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const FIELD_OF: Readonly<Record<string, WorkItemTicketField>> = { title: 'title', body: 'purpose', labels: 'labels', label: 'labels', assignees: 'assignee', assignee: 'assignee', state: 'status', state_reason: 'status', status: 'status' }

function refusedOf(res: SafeResponse): Refused {
  if (res.status === 409) throw new BusyProblem('too_many_requests', 'The issue is being changed.', null)
  const said = objectOf(res) ?? {}
  const fields: Refused['fields'] = {}
  const all = [lineOf(said.message, WORDS_CHARS)]
  for (const e of listOf(said.errors)) {
    const words = lineOf(e.message, WORDS_CHARS) ?? lineOf([e.field, e.code].filter((w) => typeof w === 'string').join(': '), WORDS_CHARS)
    all.push(words)
    if (words && typeof e.field === 'string' && Object.hasOwn(FIELD_OF, e.field)) fields[FIELD_OF[e.field]!] = words
  }
  // an issue that was deleted is a 410, and one that moved to another repository a redirect
  return { gone: res.status === 404 || res.status === 410 || res.status === 301, words: lineOf(all.filter(Boolean).join(' '), WORDS_CHARS) ?? '', fields }
}
const DROPPED = 'GitHub left this out: the account may not set it in this repository.'
const namesOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((l: unknown) => lineOf(isObject(l) ? l.name : l)?.toLowerCase() ?? []) : [])

export function githubWriter(session: ConnectionSession, project: { externalId: string; key: string }): TicketWriter {
  const owner = ownerOf(session)
  const at = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(project.key)}/issues`
  const issueAt = (ticket: string) => `${at}/${encodeURIComponent(ticket)}`
  let known: ReturnType<typeof readShape> | null = null
  const shape = () => (known ??= readShape(session, project.externalId))
  const logins = new Map<string, string>()

  async function now(ticket: string): Promise<Json | null> {
    const res = await session.request(issueAt(ticket), { headers: HEADERS })
    if (res.status === 404 || res.status === 410 || res.status === 301) return null
    const issue = res.status === 200 ? objectOf(res) : null
    if (!issue) throw new TrackerError('not_understood')
    return issue
  }
  /** The login name of an account, which it can change. */
  async function loginOf(account: string): Promise<string | null> {
    const res = logins.has(account) ? null : await session.request(`/user/${encodeURIComponent(account)}`, { headers: HEADERS })
    const login = res?.status === 200 ? lineOf(objectOf(res)?.login) : null
    if (login) logins.set(account, login)
    return logins.get(account) ?? null
  }
  async function setField(ticket: string, field: { number: string | null }, value: string | null): Promise<Refused | null> {
    const res = await (value === null ? session.request(`${issueAt(ticket)}/issue-field-values/${field.number}`, { method: 'DELETE', headers: HEADERS }) : session.request(`${issueAt(ticket)}/issue-field-values`, asJson('POST', { issue_field_values: [{ field_id: Number(field.number), value }] })))
    // one that is empty already
    if (value === null && res.status === 404) return null
    return res.status >= 200 && res.status < 300 ? null : refusedOf(res)
  }
  /** GitHub's names of the statuses that an issue can get from here. */
  const reachable = async () => statusesOf((await shape()).shape).filter((s) => !s.duplicate)
  const statusOfNow = (issue: Json, own: boolean): string => (own ? (isObject(issue.status) ? (lineOf(issue.status.name) ?? '') : '') : issue.state === 'closed' ? (typeof issue.state_reason === 'string' ? issue.state_reason : 'completed') : 'open')

  return {
    async missing() {
      const { permission } = await shape()
      const role = permission !== null && ROLES.has(permission) ? [] : [GITHUB_WRITER_ROLE]
      const res = await session.request(at, asJson('POST', {}))
      if (res.status === 422 || res.status === 400) return role
      if (res.status === 403 || res.status === 404) return [GITHUB_WRITER_PERMISSION, ...role]
      // the repository has its issues turned off
      if (res.status === 410) throw new ConnectionProblem('places_closed', 'The repository has no issues.')
      throw new TrackerError('not_understood')
    },

    async edit(ticket, wanted) {
      const { shape: there } = await shape()
      const refused: Refused = { gone: false, words: '', fields: {} }
      const change: Json = {}
      if (wanted.title !== undefined) change.title = wanted.title
      if (wanted.purpose !== undefined) change.body = issueTextThere(wanted.purpose)
      if (wanted.labels !== undefined) change.labels = wanted.labels
      if (wanted.assignee !== undefined) {
        const login = wanted.assignee === null ? null : await loginOf(wanted.assignee)
        if (wanted.assignee !== null && login === null) refused.fields.assignee = 'There is no such account any more.'
        else change.assignees = login === null ? [] : [login]
      }
      if (wanted.dueDate !== undefined && !there.due?.number) refused.fields.dueDate = 'The organisation has no field for a due date, such as Target date.'
      if (Object.keys(refused.fields).length > 0) return refused
      if (Object.keys(change).length > 0) {
        const res = await session.request(issueAt(ticket), asJson('PATCH', change))
        if (res.status !== 200) return refusedOf(res)
        const after = objectOf(res) ?? {}
        const has = namesOf(after.labels)
        if (wanted.labels?.some((l) => !has.includes(l.toLowerCase()))) refused.fields.labels = DROPPED
        const people = listOf(after.assignees).flatMap((a) => lineOf(a.login)?.toLowerCase() ?? [])
        if (Array.isArray(change.assignees) && change.assignees.some((l: unknown) => !people.includes(String(l).toLowerCase()))) refused.fields.assignee = DROPPED
      }
      for (const [field, own, value] of [['priority', there.priority, wanted.priority], ['dueDate', there.due, wanted.dueDate]] as const) {
        if (value === undefined || !own?.number) continue
        const why = await setField(ticket, own, value)
        if (why?.gone) return why
        if (why) refused.fields[field] = why.words
      }
      return Object.keys(refused.fields).length > 0 ? refused : null
    },

    /** By their names: a value is written as its name. */
    async priorities(): Promise<NamedChoice[]> {
      const { priority } = (await shape()).shape
      return priority?.number ? priority.options.map((name) => ({ id: name, name })) : []
    },

    async transitions(ticket) {
      const [issue, all, { shape: there }] = [await now(ticket), await reachable(), await shape()]
      if (!issue) return []
      const is = statusOfNow(issue, there.statuses.length > 0)
      return all.filter((s) => s.id !== is && s.name !== is).map(({ id, name }) => ({ id, to: { id, name }, needs: [], resolutions: [], needsResolution: false }))
    },

    statuses: async () => (await reachable()).map(({ id, name }) => ({ id, name })),

    async move(ticket, id) {
      const [own, to] = [(await shape()).shape.statuses.length > 0, (await reachable()).find((s) => s.id === id)]
      if (!to) return { gone: false, words: 'The repository has this status no more.', fields: {} }
      const change = (body: object) => session.request(issueAt(ticket), asJson('PATCH', body))
      // the reason of an issue that is closed changes only when it is closed anew
      if (!own && to.id !== 'open' && (await now(ticket))?.state === 'closed') await change({ state: 'open' })
      const res = await change(own ? { status: to.name } : to.id === 'open' ? { state: 'open' } : { state: 'closed', state_reason: to.id })
      if (res.status !== 200) return refusedOf(res)
      const is = statusOfNow(objectOf(res) ?? {}, own)
      return is === (own ? to.name : to.id) ? null : { gone: false, words: DROPPED, fields: {} }
    },

    async comment(ticket, markdown) {
      const res = await session.request(`${issueAt(ticket)}/comments`, asJson('POST', { body: issueTextThere(markdown) }))
      return res.status === 201 ? null : refusedOf(res)
    },

    // an issue needs its title only: the forms of a repository are for people who fill them in there
    wants: () => Promise.resolve([]),

    async create({ type: id, title, purpose, above = null }) {
      const type = typesOf((await shape()).shape).find((t) => t.id === id)
      if (!type) return { gone: false, words: 'The repository has this type of issue no more.', fields: {} }
      const parent = above ? await now(above.id) : null
      if (above && !parent) return { gone: false, words: `The issue ${above.key} is not there any more.`, fields: {} }
      const own = (await shape()).shape.types.includes(type)
      const res = await session.request(at, asJson('POST', { title, body: issueTextThere(purpose), ...(own ? { type: type.name } : {}), ...(parent ? { parent_issue_id: parent.id } : {}) }))
      if (res.status !== 201) return refusedOf(res)
      const made = objectOf(res) ?? {}
      const number = numberIdOf(made.number)
      if (!number) throw new TrackerError('not_understood')
      // an older server makes the issue and says nothing of the one above it
      if (above && parent && typeof made.parent_issue_url !== 'string' && numberIdOf(made.id)) {
        const putUnder = () => session.request(`${issueAt(above.id)}/sub_issues`, asJson('POST', { sub_issue_id: made.id }))
        // the issue is made, whatever becomes of this: without its number it would be made again. Put under it twice, GitHub says that it is there.
        await putUnder().catch(putUnder).catch(() => undefined)
      }
      return { id: number, key: `${project.key}#${number}` }
    },
  }
}
