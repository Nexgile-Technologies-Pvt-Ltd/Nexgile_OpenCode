/**
 * The calls that change an issue of Linear.
 *
 * - **An issue is named by its number** in the team, and asked for its UUID before it is changed; one in the trash is gone.
 * - **A status** is one of the team's, and each can follow each. An issue is never made a duplicate from here, as Linear wants to know
 *   of which one, and never put back to where new ones wait for a first look (triage).
 * - **Labels** are put on and taken off one by one, so that one that somebody else puts on meanwhile stays. A label that neither the
 *   team nor the workspace has is made in the team.
 * - **Whether the credential may write** is asked with an issue for a team that does not exist: who may not write is refused for that.
 *
 * Sources (read on 31 December 2026): https://linear.app/developers/graphql#creating-and-editing-issues,
 * https://linear.app/developers/oauth-2-0-authentication#scopes,
 * https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql.
 */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { askGraphql } from '../graphql.ts'
import { idOf, isObject, numberIdOf, type Json } from '../jira/fields.ts'
import type { Refused, TicketWriter } from '../writer.ts'
import { readShape, teamNamed } from './client.ts'
import { BUG, bugLabelOf, keyOf, labelsOfTeam, nodesOf, PRIORITIES, typesOf, type LinearShape } from './fields.ts'
import { doneOf, mayNot, refusedOf } from './refused.ts'
import { textThere } from './texts.ts'

/** What the app or the key needs, and what the account needs, by Linear's own names. */
export const LINEAR_WRITER_SCOPE = 'write'
export const LINEAR_WRITER_ACCESS = 'Team access'

const FIND = 'query Issue($team: ID!, $number: Float!) { issues(filter: { team: { id: { eq: $team } }, number: { eq: $number } }, first: 1, includeArchived: true) { nodes { id trashed labelIds state { id } } } }'
const UPDATE = 'mutation Change($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { state { id } } } }'
const CREATE = 'mutation Make($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { number identifier } } }'
const COMMENT = 'mutation Say($input: CommentCreateInput!) { commentCreate(input: $input) { success } }'
const LABEL = 'mutation Label($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success issueLabel { id } } }'

/** Whether the credential may change anything: Linear looks at the scope before it looks for the team. */
export async function mayWrite(session: ConnectionSession): Promise<boolean> {
  const answer = await askGraphql(session, CREATE, { input: { teamId: crypto.randomUUID(), title: 'Nexgile asks whether it may write' } })
  if (answer.errors.length === 0) throw new TrackerError('not_understood')
  return !answer.errors.some(mayNot)
}

export interface IssueNow {
  id: string
  labelIds: string[]
  state: string | null
}
/** The issue with this number in the team; null: it is not there, or in the trash. */
export async function issueNow(session: ConnectionSession, team: string, number: string): Promise<IssueNow | null> {
  const { data } = await askGraphql(session, FIND, { team, number: Number(number) })
  if (!isObject(data.issues)) throw new TrackerError('not_understood')
  const [issue] = nodesOf(data.issues)
  const id = issue && issue.trashed !== true ? idOf(issue.id) : null
  return id && issue ? { id, labelIds: Array.isArray(issue.labelIds) ? issue.labelIds.filter((l: unknown): l is string => typeof l === 'string') : [], state: isObject(issue.state) ? idOf(issue.state.id) : null } : null
}

const GONE: Refused = { gone: true, words: 'The issue is not there any more.', fields: {} }

export function linearWriter(session: ConnectionSession, project: { externalId: string; key: string }): TicketWriter {
  const team = project.externalId
  let known: Promise<LinearShape> | null = null
  const shape = () => (known ??= readShape(session, team))
  /** The statuses that an issue can get from here. */
  const reachable = async () => (await shape()).statuses.filter((s) => !s.closed).map(({ id, name }) => ({ id, name }))

  /** The label with this name, of the team before one of the workspace; made where there is none. */
  async function labelNamed(name: string): Promise<string | Refused> {
    const same = labelsOfTeam(await shape(), team).filter((l) => l.name.toLowerCase() === name.toLowerCase())
    const found = same.find((l) => l.team !== null) ?? same[0]
    if (found) return found.id
    const answer = await askGraphql(session, LABEL, { input: { name, teamId: team } })
    const made = doneOf(answer, 'issueLabelCreate')
    if (!made) return refusedOf(answer, ['labels'])
    const id = isObject(made.issueLabel) ? idOf(made.issueLabel.id) : null
    if (!id) throw new TrackerError('not_understood')
    known = null
    return id
  }
  /** What has to come and to go so that the issue has these labels. */
  async function labelChange(issue: IssueNow, names: readonly string[]): Promise<Json | Refused> {
    const { labels } = await shape()
    const wanted = new Set(names.map((n) => n.toLowerCase()))
    const has = new Set(issue.labelIds.flatMap((id) => labels.get(id)?.name.toLowerCase() ?? []))
    const added: string[] = []
    for (const name of names) {
      if (has.has(name.toLowerCase())) continue
      const id = await labelNamed(name)
      if (typeof id !== 'string') return id
      added.push(id)
    }
    const removed = issue.labelIds.filter((id) => labels.has(id) && !wanted.has(labels.get(id)!.name.toLowerCase()))
    return { ...(added.length > 0 ? { addedLabelIds: added } : {}), ...(removed.length > 0 ? { removedLabelIds: removed } : {}) }
  }

  return {
    async missing() {
      if (!(await mayWrite(session))) return [LINEAR_WRITER_SCOPE]
      return (await teamNamed(session, team)) ? [] : [LINEAR_WRITER_ACCESS]
    },

    async edit(ticket, wanted) {
      const issue = await issueNow(session, team, ticket)
      if (!issue) return GONE
      const change: Json = {}
      const sent: WorkItemTicketField[] = []
      const set = (field: WorkItemTicketField, value: Json) => {
        sent.push(field)
        Object.assign(change, value)
      }
      if (wanted.title !== undefined) set('title', { title: wanted.title })
      if (wanted.purpose !== undefined) set('purpose', { description: textThere(wanted.purpose) })
      if (wanted.priority !== undefined) set('priority', { priority: Number(wanted.priority) })
      if (wanted.dueDate !== undefined) set('dueDate', { dueDate: wanted.dueDate })
      if (wanted.assignee !== undefined) set('assignee', { assigneeId: wanted.assignee })
      if (wanted.labels !== undefined) {
        const labels = await labelChange(issue, wanted.labels)
        if ('gone' in labels) return labels as Refused
        set('labels', labels)
      }
      if (Object.keys(change).length === 0) return null
      const answer = await askGraphql(session, UPDATE, { id: issue.id, input: change })
      return doneOf(answer, 'issueUpdate') ? null : refusedOf(answer, sent)
    },

    /** By their numbers. */
    priorities: () => Promise.resolve(PRIORITIES.map((name, n) => ({ id: String(n), name }))),

    async transitions(ticket) {
      const issue = await issueNow(session, team, ticket)
      return issue ? (await reachable()).filter((s) => s.id !== issue.state).map((to) => ({ id: to.id, to, needs: [], resolutions: [], needsResolution: false })) : []
    },
    statuses: reachable,

    async move(ticket, id) {
      const issue = await issueNow(session, team, ticket)
      if (!issue) return GONE
      const answer = await askGraphql(session, UPDATE, { id: issue.id, input: { stateId: id } })
      return doneOf(answer, 'issueUpdate') ? null : refusedOf(answer, ['status'])
    },

    async comment(ticket, markdown) {
      const issue = await issueNow(session, team, ticket)
      if (!issue) return GONE
      const answer = await askGraphql(session, COMMENT, { input: { issueId: issue.id, body: textThere(markdown) } })
      return doneOf(answer, 'commentCreate') ? null : refusedOf(answer)
    },

    // an issue needs its title only
    wants: () => Promise.resolve([]),

    async create({ type: id, title, purpose, above = null }) {
      const labels = labelsOfTeam(await shape(), team)
      if (!typesOf(labels).some((t) => t.id === id)) return { gone: false, words: 'The team has this type of issue no more.', fields: {} }
      const parent = above ? await issueNow(session, team, above.id) : null
      if (above && !parent) return { gone: false, words: `The issue ${above.key} is not there any more.`, fields: {} }
      const bug = id === BUG.id ? bugLabelOf(labels) : null
      const answer = await askGraphql(session, CREATE, { input: { teamId: team, title, description: textThere(purpose), ...(bug ? { labelIds: [bug.id] } : {}), ...(parent ? { parentId: parent.id } : {}) } })
      const made = doneOf(answer, 'issueCreate')
      if (!made) return refusedOf(answer)
      const [number, key] = isObject(made.issue) ? [numberIdOf(made.issue.number), keyOf(made.issue)] : [null, null]
      if (!number || !key) throw new TrackerError('not_understood')
      return { id: number, key }
    },
  }
}
