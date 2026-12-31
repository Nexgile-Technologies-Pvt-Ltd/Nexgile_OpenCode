/**
 * DOR-7 (#2312): what an agent that works on a ticket reads and writes in Jira Cloud (REST version 3) and Data Center (version 2).
 *
 * - **An account** is known by `accountId` in Cloud and by `key` in Data Center, where a text names a person by the sign-in name
 *   (`[~name]`). Cloud's webhooks give a comment as text with `[~accountid:…]`, its API as a document with `mention` nodes.
 * - **A comment that changes** says so to nobody in Cloud (`notifyUsers=false`). Data Center has no such choice: whoever watches the
 *   ticket gets a mail for each change, so there it changes seldom (`quietChanges`).
 * - **In a service project** a comment is an answer to the customer unless it says that it is a note for the team
 *   (`sd.public.comment`): what the agent writes is such a note.
 * - A comment of ours is changed with *Edit own comments*, which a project can take away: that is an answer, and no error.
 *
 * Sources (read on 31 December 2026): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/,
 * https://developer.atlassian.com/cloud/jira/platform/webhooks/,
 * https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-issue/.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import type { BadgeColour, OwnComment, SaidComment, TalkAccount, TicketNews, TrackerTalk } from '../talk.ts'
import { wordsOnly } from '../markdown.ts'
import { commentsOf, isObject, lineOf, listOf, momentOf, numberIdOf, type Json } from './fields.ts'
import { markdownToAdf, markdownToWiki } from './texts.ts'
import { refusedOf } from './writer.ts'

/** The newest comments of a ticket that are looked at: one page. */
const COMMENTS_READ = 100
const NAMED = /\[~(?:accountid:)?([^\]\s]{1,255})\]/g

const jsonOf = (res: SafeResponse): unknown => {
  try {
    return res.json()
  } catch {
    throw new TrackerError('not_understood')
  }
}
const accountOf = (value: unknown): { id: string; name: string | null } | null => {
  const id = isObject(value) ? (lineOf(value.accountId) ?? lineOf(value.key) ?? lineOf(value.name)) : null
  return id === null ? null : { id, name: lineOf((value as Json).displayName) }
}

/** Whom a text or a document names. */
export function namedIn(body: unknown): string[] {
  if (typeof body === 'string') return [...new Set([...body.matchAll(NAMED)].map((m) => m[1]!))].slice(0, 100)
  const found = new Set<string>()
  const look = (node: unknown, depth: number): void => {
    if (!isObject(node) || depth > 60 || found.size >= 100) return
    if (node.type === 'mention' && isObject(node.attrs)) {
      const id = lineOf(node.attrs.id)
      if (id) found.add(id)
    }
    for (const child of Array.isArray(node.content) ? node.content : []) look(child, depth + 1)
  }
  look(body, 0)
  return [...found]
}

type Changed = { change: string; ticket: string; by: TicketNews['by']; at: Date }
/** One change, as a webhook and as the list of the ticket has it. */
function newsOf(about: Changed, items: readonly Json[]): TicketNews[] {
  // `toString` of a change is a field of Jira's, and a function of every object that has none
  const has = (name: string) => items.find((i) => i.field === name)
  const assignee = has('assignee')
  return [
    ...(assignee ? [{ ...about, kind: 'assignee' as const, to: lineOf(assignee.to), from: lineOf(assignee.from) }] : []),
    // in another project it is no ticket of this one
    ...(has('status') || has('resolution') || has('project') ? [{ ...about, kind: 'status' as const }] : []),
    ...(has('summary') || has('description') ? [{ ...about, kind: 'text' as const }] : []),
  ]
}
/** Whom it was given to when it was made, which is no change of it. */
const madeFor = (ticket: string, to: string, by: TicketNews['by'], at: Date): TicketNews => ({ kind: 'assignee', ticket, change: `created:${ticket}`, by, at, to, from: null })

const COMMENT_EVENTS = new Set(['comment_created', 'comment_updated'])

export function jiraNews(body: unknown): TicketNews[] {
  if (!isObject(body) || !isObject(body.issue)) return []
  const ticket = numberIdOf(body.issue.id)
  if (!ticket) return []
  const at = typeof body.timestamp === 'number' && Number.isSafeInteger(body.timestamp) && body.timestamp > 0 ? new Date(body.timestamp) : new Date()
  if (COMMENT_EVENTS.has(String(body.webhookEvent))) {
    const comment = isObject(body.comment) ? body.comment : null
    const id = comment && numberIdOf(comment.id)
    if (!comment || !id) return []
    return [{ kind: 'comment', ticket, change: id, comment: id, by: accountOf(comment.updateAuthor) ?? accountOf(comment.author), at, names: namedIn(comment.body) }]
  }
  // it has no changes: it is deleted once
  if (body.webhookEvent === 'jira:issue_deleted') return [{ kind: 'status', ticket, change: `deleted:${ticket}`, by: accountOf(body.user), at }]
  if (body.webhookEvent === 'jira:issue_created') {
    const to = accountOf(isObject(body.issue.fields) ? body.issue.fields.assignee : null)
    return to ? [madeFor(ticket, to.id, accountOf(body.user), at)] : []
  }
  if (body.webhookEvent !== 'jira:issue_updated' || !isObject(body.changelog)) return []
  const change = numberIdOf(body.changelog.id)
  return change ? newsOf({ ticket, by: accountOf(body.user), at, change }, listOf(body.changelog.items)) : []
}

/** The changes of a ticket as Jira lists them, oldest first, with whom it was made for. */
export function jiraChanges(issue: Json): TicketNews[] {
  const [ticket, fields, log] = [numberIdOf(issue.id), isObject(issue.fields) ? issue.fields : {}, isObject(issue.changelog) ? issue.changelog : {}]
  if (!ticket) throw new TrackerError('not_understood')
  const all = listOf(log.histories)
    .flatMap((h): TicketNews[] => {
      const [change, at] = [numberIdOf(h.id), momentOf(h.created)]
      return change && at ? newsOf({ ticket, by: accountOf(h.author), at, change }, listOf(h.items)) : []
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime())
  const madeAt = momentOf(fields.created)
  // only when every change is here it is known how it began
  const isAll = typeof log.total !== 'number' || log.total <= listOf(log.histories).length
  const first = all.find((n) => n.kind === 'assignee')
  const to = first?.kind === 'assignee' ? first.from : (accountOf(fields.assignee)?.id ?? null)
  return madeAt && isAll && to ? [madeFor(ticket, to, accountOf(fields.creator), madeAt), ...all] : all
}

// ── what the agent writes ────────────────────────────────────────────────────

const ADF_COLOURS: Readonly<Record<BadgeColour, string>> = { blue: 'blue', green: 'green', yellow: 'yellow', red: 'red', grey: 'neutral' }
const text = (words: string, ...marks: string[]): Json => ({ type: 'text', text: words, ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}) })

export function commentToAdf(comment: OwnComment): Json {
  const head: Json[] = [
    text(comment.title, 'strong'),
    ...(comment.badge ? [text(' '), { type: 'status', attrs: { text: comment.badge.text, color: ADF_COLOURS[comment.badge.colour] } }] : []),
    ...(comment.note ? [text(` ${comment.note}`, 'em')] : []),
  ]
  const body = markdownToAdf(comment.body)
  const asides = (comment.asides ?? []).map((a): Json => ({ type: 'paragraph', content: [...(a.to ? [{ type: 'mention', attrs: { id: a.to.id, text: `@${a.to.name}` } }, text(' ')] : []), ...lineWords(a.words)] }))
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content: head }, ...(Array.isArray(body?.content) ? (body.content as Json[]) : []), ...asides] }
}
/** The words of one line of Markdown as the document has them. */
function lineWords(markdown: string): Json[] {
  const doc = markdownToAdf(markdown)
  const first = listOf(doc?.content)[0]
  return listOf(first?.content)
}

export function commentToWiki(comment: OwnComment): string {
  const words = (said: string) => markdownToWiki(wordsOnly(said))
  const head = [`*${words(comment.title)}*`, ...(comment.badge ? [`- *${words(comment.badge.text)}*`] : []), ...(comment.note ? [`_${words(comment.note)}_`] : [])].join(' ')
  const asides = (comment.asides ?? []).map((a) => `${a.to ? `[~${a.to.handle ?? a.to.id}] ` : ''}${markdownToWiki(a.words)}`)
  return [head, markdownToWiki(comment.body), ...asides].filter(Boolean).join('\n\n')
}

const apiOf = (session: ConnectionSession) => `/rest/api/${session.kind === 'jira_cloud' ? 3 : 2}`

export const jiraTalk = (cloud: boolean): TrackerTalk => ({
  // Data Center writes to everybody who watches the ticket
  quietChanges: cloud,
  news: jiraNews,

  async me(session) {
    const res = await session.request(`${apiOf(session)}/myself`)
    const me = res.status === 200 ? jsonOf(res) : null
    const account = accountOf(me)
    if (!account) throw new TrackerError('not_understood')
    return { id: account.id, handle: cloud ? null : lineOf((me as Json).name), name: account.name ?? 'Nexgile' } satisfies TalkAccount
  },

  open(reader, writer, project) {
    const at = (session: ConnectionSession, ticket: string, below = '') => `${apiOf(session)}/issue/${encodeURIComponent(ticket)}/comment${below}`
    let desk: Promise<boolean> | null = null
    const isDesk = () =>
      (desk ??= reader.request(`${apiOf(reader)}/project/${encodeURIComponent(project)}`).then((res) => {
        const found = res.status === 200 ? jsonOf(res) : null
        return isObject(found) && found.projectTypeKey === 'service_desk'
      }))
    const sent = (method: 'POST' | 'PUT', body: object) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const textOf = (comment: OwnComment) => (cloud ? commentToAdf(comment) : commentToWiki(comment))
    const note = async () => ((await isDesk()) ? { properties: [{ key: 'sd.public.comment', value: { internal: true } }] } : {})

    return {
      async comments(ticket) {
        const query = new URLSearchParams({ startAt: '0', maxResults: String(COMMENTS_READ), orderBy: '-created', ...(cloud ? {} : { expand: 'renderedBody,properties' }) })
        const res = await reader.request(`${at(reader, ticket)}?${query}`, { maxBytes: 32 * 1024 * 1024 })
        if (res.status === 404) return null
        if (res.status !== 200) throw new TrackerError('not_understood')
        const answer = jsonOf(res)
        const raw = new Map(listOf(isObject(answer) ? answer.comments : null).map((c) => [String(c.id), c]))
        return commentsOf(cloud ? 'cloud' : 'datacenter', [...raw.values()], null, raw.size)
          .read.map((c): SaidComment => {
            const from = raw.get(c.externalId)!
            return { externalId: c.externalId, author: accountOf(from.author), writer: accountOf(from.updateAuthor) ?? accountOf(from.author), program: c.app, limited: c.limited, names: namedIn(from.body), answers: numberIdOf(from.parentId), body: c.body, createdAt: c.createdAt }
          })
          .slice(-TRACKER_LIMITS.comments)
      },

      async changes(ticket) {
        const res = await reader.request(`${apiOf(reader)}/issue/${encodeURIComponent(ticket)}?${new URLSearchParams({ fields: 'creator,created,assignee', expand: 'changelog' })}`, { maxBytes: 32 * 1024 * 1024 })
        if (res.status === 404) return null
        const answer = res.status === 200 ? jsonOf(res) : null
        if (!isObject(answer)) throw new TrackerError('not_understood')
        return jiraChanges(answer)
      },

      async write(ticket, comment) {
        const res = await writer.request(at(writer, ticket), sent('POST', { body: textOf(comment), ...(await note()) }))
        if (res.status < 200 || res.status >= 300) return refusedOf(res)
        const made = jsonOf(res)
        const id = numberIdOf(isObject(made) ? made.id : null)
        if (!id) throw new TrackerError('not_understood')
        return { id }
      },

      async change(ticket, id, comment, tells) {
        const res = await writer.request(`${at(writer, ticket, `/${encodeURIComponent(id)}`)}${cloud ? `?notifyUsers=${tells}` : ''}`, sent('PUT', { body: textOf(comment) }))
        return res.status >= 200 && res.status < 300 ? null : refusedOf(res)
      },
    }
  },
})
