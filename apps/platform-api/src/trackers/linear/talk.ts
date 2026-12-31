/**
 * DOR-8 (#2313): an agent that works on an issue of Linear.
 *
 * - **As an app that can be given issues** (scopes `app:assignable`, `app:mentionable`) it has a **session** at the issue: Linear opens one
 *   when somebody delegates the issue to it or names it, and shows there what it plans, thinks, asks and answers. So nothing of it is a
 *   comment that changes: the plan is the session's plan, how it stands a *thought*, a question an *elicitation*, with its answers to
 *   choose from (`select`), and the end a *response* or an *error*. Linear writes the last three into the thread of the session itself.
 * - **As somebody else**, with the key of a person or as an app without these scopes, it writes comments, of which one changes.
 * - **A session** is known here as `session:<uuid>:<n>`: the same one goes on when somebody writes to it after its end. What was said in one
 *   stays as it is, so a report whose checks turned green is one more response.
 * - **Nothing comes twice.** Linear takes the UUID of a comment and of an activity from us and refuses the second one, so ours is made of
 *   the row that it belongs to.
 * - **Whoever delegates an issue** stays its assignee: the agent is its `delegate`. A webhook of the team tells that, and each comment. The
 *   button *Stop* of a session is told to the app's own webhook only; it is seen here by looking at the session once a minute.
 *
 * Sources (read on 31 December 2026): https://linear.app/developers/agents, https://linear.app/developers/agent-interaction,
 * https://linear.app/developers/agent-best-practices, https://linear.app/developers/agent-signals,
 * https://linear.app/developers/webhooks, https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql.
 */
import { createHash } from 'node:crypto'
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { askGraphql, type GraphqlAnswer } from '../graphql.ts'
import { issueTextHere } from '../issue-texts.ts'
import { idOf, isObject, lineOf, listOf, momentOf, type Json } from '../jira/fields.ts'
import type { OwnComment, OwnStep, SaidComment, TalkAccount, TicketNews, TicketStop, TrackerTalk } from '../talk.ts'
import type { Refused } from '../writer.ts'
import { workspaceOf } from './client.ts'
import { commentNumberOf, namedIn, nodesOf, withNames } from './fields.ts'
import { doneOf, isMissing, mayNot, refusedOf } from './refused.ts'
import { textThere } from './texts.ts'

/** The newest comments of an issue that are looked at. */
const COMMENTS_READ = 100
/** What was said last in a session, thoughts of a moment among it. */
const SAID_READ = 20
/** A session without a word for half an hour is stale: it gets one before that. */
const STILL_AFTER_MS = 20 * 60_000
const STILL = 'I still work on this.'

// ── what a webhook tells ─────────────────────────────────────────────────────

const personIn = (value: unknown): { id: string; name: string | null } | null => {
  const id = isObject(value) ? idOf(value.id) : null
  return id && isObject(value) ? { id, name: lineOf(value.name) ?? lineOf(value.displayName) } : null
}

/** `ticket`: the number of the issue in the team whose webhook it is (webhooks.ts). */
export function linearNews(body: unknown, ticket: string): TicketNews[] {
  if (!isObject(body) || !isObject(body.data)) return []
  const { data, action } = body
  const id = idOf(data.id)
  if (!id) return []
  const about = { ticket, by: personIn(body.actor), at: momentOf(body.createdAt) ?? new Date() }
  if (body.type === 'Comment') {
    if (action !== 'create' && action !== 'update') return []
    return [{ ...about, kind: 'comment', by: about.by ?? personIn(data.user), change: id, comment: id, names: typeof data.body === 'string' ? namedIn(data.body) : [] }]
  }
  if (body.type !== 'Issue') return []
  if (action === 'remove') return [{ ...about, kind: 'status', change: `deleted:${id}` }]
  // two webhooks tell the same change with the same time
  const change = `${id}:${momentOf(data.updatedAt)?.getTime() ?? about.at.getTime()}`
  const was = action === 'update' && isObject(body.updatedFrom) ? body.updatedFrom : null
  if (action !== 'create' && !was) return []
  const given = (field: 'assigneeId' | 'delegateId'): TicketNews[] => {
    const [to, from] = [idOf(data[field]), was ? idOf(was[field]) : null]
    return (was ? field in was : to !== null) ? [{ ...about, kind: 'assignee', change: field === 'delegateId' ? `${change}:agent` : change, to, from }] : []
  }
  const has = (...fields: string[]) => was !== null && fields.some((field) => field in was)
  return [
    ...given('assigneeId'),
    ...given('delegateId'),
    // in another team, or in the trash, it is no ticket of this one
    ...(has('stateId', 'teamId', 'trashed', 'archivedAt') ? [{ ...about, kind: 'status' as const, change }] : []),
    ...(has('title', 'description', 'descriptionData') ? [{ ...about, kind: 'text' as const, change }] : []),
  ]
}

// ── the questions ────────────────────────────────────────────────────────────

const ONE_ISSUE = 'issues(filter: { team: { id: { eq: $team } }, number: { eq: $number } }, first: 1, includeArchived: true)'
const COMMENTS = `query Talk($team: ID!, $number: Float!, $size: Int!) { ${ONE_ISSUE} { nodes { id trashed comments(first: $size) { nodes {
  id body createdAt user { id name displayName app } externalUser { id name } botActor { name }
  agentSession { id status appUser { id } } parent { id agentSession { appUser { id } } }
} } } } }`
/** The newest changes of an issue that are looked at. */
const CHANGES_READ = 50
const CHANGES = `query Changes($team: ID!, $number: Float!, $size: Int!) { ${ONE_ISSUE} { nodes { id trashed createdAt delegate { id }
  history(first: ${CHANGES_READ}) { nodes { id createdAt actor { id name displayName } fromAssignee { id } toAssignee { id } fromDelegate { id } toDelegate { id } fromState { id } toState { id } fromTeam { id } toTeam { id } } }
  comments(first: $size) { nodes { user { app } agentSession { id createdAt appUser { id } creator { id name displayName } sourceComment { id } } } }
} } }`
const SESSIONS = `query Sessions($team: ID!, $number: Float!, $size: Int!, $said: ID!) { viewer { id app } agentActivities(filter: { id: { eq: $said } }, first: 1) { nodes { id agentSession { id } } } ${ONE_ISSUE} { nodes { id trashed comments(first: $size) { nodes {
  agentSession { id status createdAt dismissedAt appUser { id } creator { id } externalLinks { url } }
} } } } }`
const SESSION = `query Session($id: String!) { agentSession(id: $id) {
  id status updatedAt dismissedAt dismissedBy { id name displayName } plan externalLinks { label url }
  activities(first: ${SAID_READ}) { nodes { id createdAt ephemeral signal user { id name displayName } content { __typename ... on AgentActivityThoughtContent { body } ... on AgentActivityElicitationContent { body } ... on AgentActivityResponseContent { body } ... on AgentActivityErrorContent { body } } } }
} }`
const OPEN = 'mutation Open($input: AgentSessionCreateOnIssue!) { agentSessionCreateOnIssue(input: $input) { success agentSession { id } } }'
const PLAN = 'mutation Plan($id: String!, $input: AgentSessionUpdateInput!) { agentSessionUpdate(id: $id, input: $input) { success } }'
const SAY = 'mutation Act($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success agentActivity { id } } }'
const WRITE = 'mutation Say($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }'
const CHANGE = 'mutation Change($id: String!, $input: CommentUpdateInput!) { commentUpdate(id: $id, input: $input) { success } }'
const PAGE_OF = 'query Person($id: String!) { user(id: $id) { url } }'

/** A UUID of the kind that Linear takes from us, the same one each time for the same words. */
export function uuidFor(...of: string[]): string {
  const hex = createHash('sha256').update(of.join('\n')).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[Number.parseInt(hex[16]!, 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
/** It was made by the try before this one. */
const isThere = (answer: GraphqlAnswer): boolean => answer.errors.some((e) => /\balready exists\b/i.test(e.message))
const GONE: Refused = { gone: true, words: 'The issue is not there any more.', fields: {} }

// ── what the agent writes ────────────────────────────────────────────────────

/** A comment as Linear shows it: Markdown, with a person named by the address of their page. */
export function commentIn(comment: OwnComment, pages: ReadonlyMap<string, string> = new Map()): string {
  const head = [`**${comment.title}**`, comment.badge?.text, comment.note && `_${comment.note}_`].filter(Boolean).join(' · ')
  const asides = (comment.asides ?? []).map((a) => `${a.to ? `${pages.get(a.to.id) ?? a.to.name} ` : ''}${a.words}`)
  return textThere([head, comment.body, ...asides].filter(Boolean).join('\n\n'))
}
const PLAN_STATES = { waits: 'pending', now: 'inProgress', done: 'completed' } as const
const planOf = (step: OwnStep) => step.plan.map((s) => ({ content: s.text, status: step.ends !== null && s.state !== 'done' ? 'canceled' : PLAN_STATES[s.state] }))

interface Session {
  id: string
  status: string
  updatedAt: Date | null
  dismissed: { id: string; name: string | null } | null | false
  plan: unknown
  links: Array<{ label: string; url: string }>
  /** The newest first. */
  said: Array<{ id: string; type: string; body: string; signal: string | null; by: { id: string; name: string | null } | null; ephemeral: boolean }>
}
function sessionIn(value: unknown): Session | null {
  const id = isObject(value) ? idOf(value.id) : null
  if (!id || !isObject(value)) return null
  const activities = nodesOf(value.activities).map((a) => ({ a, at: momentOf(a.createdAt)?.getTime() ?? 0 })).sort((x, y) => y.at - x.at)
  return {
    id,
    status: String(value.status),
    updatedAt: momentOf(value.updatedAt),
    dismissed: momentOf(value.dismissedAt) ? personIn(value.dismissedBy) : false,
    plan: value.plan,
    links: listOf(value.externalLinks).flatMap((l) => (typeof l.url === 'string' ? [{ label: String(l.label), url: l.url }] : [])),
    said: activities.map(({ a }) => {
      const content = isObject(a.content) ? a.content : {}
      return { id: String(a.id), type: String(content.__typename).replace(/^AgentActivity|Content$/g, '').toLowerCase(), body: typeof content.body === 'string' ? content.body : '', signal: typeof a.signal === 'string' ? a.signal : null, by: personIn(a.user), ephemeral: a.ephemeral === true }
    }),
  }
}
/** The steps of a plan, as we sent them or as Linear keeps them (`{ entries, updatedAt }`). */
const stepsIn = (plan: unknown): string => JSON.stringify((Array.isArray(plan) ? plan : isObject(plan) && Array.isArray(plan.entries) ? plan.entries : []).map((s: unknown) => (isObject(s) ? [s.content, s.status] : null)))

const SESSION_ID = /^session:([0-9a-f-]{36}):/
const ACTIVITY_ID = /^activity:([0-9a-f-]{36}):([0-9a-f-]{36})$/
/** Sessions of these kinds go on; the first is one that nobody answered yet. */
const OPEN_ONES = ['pending', 'active', 'awaitingInput', 'stale', 'stopping']

export const linearTalk: TrackerTalk = {
  // whoever follows an issue hears of a new comment, not of one that changes
  quietChanges: true,
  steps: true,
  knowsKeys: true,
  idsOfProject: true,
  news: linearNews,
  copyId: commentNumberOf,

  async me(session) {
    const { account } = await workspaceOf(session)
    return { id: account.id, handle: account.displayName, name: account.name } satisfies TalkAccount
  },

  open(reader, writer, team) {
    const at = (ticket: string) => ({ team, number: Number(ticket), size: COMMENTS_READ })
    const issueIn = ({ data }: GraphqlAnswer): Json | null => {
      if (!isObject(data.issues)) throw new TrackerError('not_understood')
      const [issue] = nodesOf(data.issues)
      return issue && issue.trashed !== true ? issue : null
    }

    /** Our sessions at the issue, the newest first; null: the issue is gone. `isApp`: the account can have some. `said`: the session in which the activity with this id stands already. */
    async function sessionsAt(ticket: string, activity: string): Promise<{ issue: string; isApp: boolean; said: string | null; ours: Array<{ id: string; status: string; creator: string | null; links: string[] }> } | null> {
      const answer = await askGraphql(writer, SESSIONS, { ...at(ticket), said: activity })
      const [issue, viewer] = [issueIn(answer), isObject(answer.data.viewer) ? answer.data.viewer : {}]
      const id = issue && idOf(issue.id)
      if (!issue || !id) return null
      const found = nodesOf(issue.comments).flatMap((c) => (isObject(c.agentSession) ? [c.agentSession] : []))
      const ours = found.filter((s) => isObject(s.appUser) && s.appUser.id === viewer.id && momentOf(s.dismissedAt) === null)
      ours.sort((a, b) => (momentOf(b.createdAt)?.getTime() ?? 0) - (momentOf(a.createdAt)?.getTime() ?? 0))
      const [there] = nodesOf(answer.data.agentActivities)
      return { issue: id, isApp: viewer.app === true, said: there && isObject(there.agentSession) ? idOf(there.agentSession.id) : null, ours: ours.flatMap((s) => (idOf(s.id) ? [{ id: idOf(s.id)!, status: String(s.status), creator: isObject(s.creator) ? idOf(s.creator.id) : null, links: listOf(s.externalLinks).map((l) => String(l.url)) }] : [])) }
    }
    async function readSession(id: string): Promise<Session | null> {
      const { data, errors } = await askGraphql(writer, SESSION, { id })
      const found = sessionIn(data.agentSession)
      if (!found && !errors.some((e) => isMissing(e, 'agentsession'))) throw new TrackerError('not_understood')
      return found
    }

    /** For a start the session that nobody answered yet, and for all that follows the one with our link, also when what it said last has ended it. `done`: these words stand there. */
    async function placeFor(ticket: string, step: OwnStep | undefined, activity: string): Promise<{ id: string; done?: boolean } | { issue: string } | null> {
      const there = await sessionsAt(ticket, activity)
      if (!there) return null
      if (!step) return { issue: there.issue }
      if (there.said) return { id: there.said, done: true }
      const open = there.ours.filter((s) => OPEN_ONES.includes(s.status))
      const pending = open.filter((s) => s.status === 'pending')
      if (step.kind === 'refusal') {
        const [first, ...others] = pending.filter((s) => s.creator === null || s.creator === step.to?.id)
        // more than one of theirs may wait
        for (const other of others) await act(other.id, uuidFor(other.id, activity), { type: 'response', body: textThere(step.says) })
        return first ? { id: first.id } : { issue: there.issue }
      }
      const linked = there.ours.find((s) => s.links.some((url) => step.links.some((l) => l.url === url)))
      const found = (step.kind === 'status' ? pending[0] : undefined) ?? linked ?? open[0]
      if (found) return { id: found.id }
      if (!there.isApp) return { issue: there.issue }
      const answer = await askGraphql(writer, OPEN, { input: { issueId: there.issue, externalUrls: step.links } })
      // an app that may not be given issues has no sessions: it writes comments
      if (answer.errors.some(mayNot)) return { issue: there.issue }
      const made = doneOf(answer, 'agentSessionCreateOnIssue')
      const id = made && isObject(made.agentSession) ? idOf(made.agentSession.id) : null
      return id ? { id } : { issue: there.issue }
    }

    async function act(session: string, id: string, content: Json, more: Json = {}): Promise<Refused | null> {
      const answer = await askGraphql(writer, SAY, { input: { id, agentSessionId: session, content, ...more } })
      return isThere(answer) || doneOf(answer, 'agentActivityCreate') ? null : refused(answer)
    }
    const refused = (answer: GraphqlAnswer): Refused => ({ ...refusedOf(answer), gone: answer.errors.some((e) => isMissing(e, '(?:agentsession|comment|issue)')) })
    /** The words of a step as the kind of activity that says how the session stands after it. */
    const say = (session: string, id: string, step: OwnStep) =>
      act(session, id, { type: step.asks ? 'elicitation' : step.ends === null ? 'thought' : step.ends === 'failed' ? 'error' : 'response', body: textThere(step.says) }, step.asks && step.choices.length > 0 ? { signal: 'select', signalMetadata: { options: step.choices.map((value) => ({ label: value, value })) } } : {})

    /** The plan, the links and the words of a session as the run stands now. */
    async function bringInLine(session: Session, step: OwnStep): Promise<Refused | null> {
      const [plan, links] = [planOf(step), step.links.filter((l) => !session.links.some((has) => has.url === l.url && has.label === l.label))]
      const samePlan = stepsIn(plan) === stepsIn(session.plan)
      if (!samePlan || links.length > 0) {
        // the address of the thread is another one than that of the workspace, which stood there until there was a thread
        const stale = session.links.filter((has) => links.some((l) => l.label === has.label)).map((l) => l.url)
        const answer = await askGraphql(writer, PLAN, { id: session.id, input: { ...(samePlan ? {} : { plan: plan.length > 0 ? plan : null }), ...(links.length > 0 ? { addedExternalUrls: links } : {}), ...(stale.length > 0 ? { removedExternalUrls: stale } : {}) } })
        if (!doneOf(answer, 'agentSessionUpdate')) return refused(answer)
      }
      for (const other of step.also) await act(other, uuidFor(other, 'also'), { type: 'response', body: ALSO })
      const last = session.said.find((s) => !s.ephemeral && s.type !== 'prompt')
      // while it waits for an answer a thought would say that it works
      if (step.waits) return null
      const once = step.once && uuidFor(session.id, step.once.id, step.once.words)
      if (step.once && once && !session.said.some((s) => s.id === once)) await act(session.id, once, { type: 'thought', body: textThere(step.once.words) })
      if (step.says === '' || (last && last.body.trim() === textThere(step.says).trim())) return null
      return say(session.id, uuidFor(session.id, last?.id ?? '', step.says), step)
    }

    /** Linear keeps no change of an issue's first three minutes: then the session says who gave it to the agent, and nothing says it of a person. */
    function changesIn(ticket: string, issue: Json): TicketNews[] {
      const pairs = nodesOf(issue.history).flatMap((h): TicketNews[] => {
        const [id, at] = [idOf(h.id), momentOf(h.createdAt)]
        if (!id || !at) return []
        const about = { ticket, by: personIn(h.actor), at }
        const of = (value: unknown) => (isObject(value) ? idOf(value.id) : null)
        const given = (field: 'Assignee' | 'Delegate'): TicketNews[] => (of(h[`from${field}`]) || of(h[`to${field}`]) ? [{ ...about, kind: 'assignee', change: `${id}:${field}`, to: of(h[`to${field}`]), from: of(h[`from${field}`]) }] : [])
        return [...given('Assignee'), ...given('Delegate'), ...(of(h.toState) || of(h.toTeam) ? [{ ...about, kind: 'status' as const, change: id }] : [])]
      })
      const agent = isObject(issue.delegate) ? idOf(issue.delegate.id) : null
      if (agent && !pairs.some((n) => n.kind === 'assignee' && n.to === agent)) {
        // whoever names the agent in a comment opens a session too, and gave it nothing
        const [session] = nodesOf(issue.comments).flatMap((c) => (isObject(c.agentSession) && !isObject(c.agentSession.sourceComment) && !(isObject(c.user) && c.user.app !== true) && isObject(c.agentSession.appUser) && c.agentSession.appUser.id === agent ? [c.agentSession] : []))
        const at = session ? momentOf(session.createdAt) : null
        if (session && at) pairs.push({ kind: 'assignee', ticket, change: `session:${String(session.id)}`, by: personIn(session.creator), at, to: agent, from: null })
      }
      return pairs.sort((a, b) => a.at.getTime() - b.at.getTime())
    }

    async function pagesOf(comment: OwnComment): Promise<Map<string, string>> {
      const pages = new Map<string, string>()
      for (const { to } of comment.asides ?? []) {
        if (!to || pages.has(to.id)) continue
        const { data } = await askGraphql(writer, PAGE_OF, { id: to.id })
        if (isObject(data.user) && typeof data.user.url === 'string' && /^https:\/\/linear\.app\/[\w-]+\/profiles\/\S+$/.test(data.user.url)) pages.set(to.id, data.user.url)
      }
      return pages
    }

    return {
      async comments(ticket) {
        const issue = issueIn(await askGraphql(reader, COMMENTS, at(ticket)))
        if (!issue) return null
        const all = nodesOf(issue.comments).flatMap((c): SaidComment[] => {
          const [id, createdAt] = [idOf(c.id), momentOf(c.createdAt)]
          if (!id || !createdAt) return []
          const author = personIn(c.user) ?? personIn(c.externalUser)
          const parent = isObject(c.parent) ? c.parent : null
          const agentOf = (value: unknown) => (isObject(value) && isObject(value.appUser) ? idOf(value.appUser.id) : null)
          // nobody answered in it yet
          const own = isObject(c.agentSession) && c.agentSession.status === 'pending' ? c.agentSession : null
          const text = typeof c.body === 'string' ? c.body : ''
          return [{
            externalId: id, author, writer: author, program: isObject(c.user) ? c.user.app === true : isObject(c.botActor), limited: false, names: namedIn(text), answers: parent && idOf(parent.id),
            body: withNames(issueTextHere(text, TRACKER_LIMITS.commentChars)), createdAt, inThreadOf: parent && agentOf(parent.agentSession), calls: own && agentOf(own) ? { account: agentOf(own)!, id: idOf(own.id)! } : null,
          }]
        })
        return all.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.externalId < b.externalId ? -1 : 1)).slice(-TRACKER_LIMITS.comments)
      },

      async changes(ticket) {
        const issue = issueIn(await askGraphql(reader, CHANGES, at(ticket)))
        return issue && changesIn(ticket, issue)
      },

      async write(ticket, comment, key) {
        const [{ step }, id] = [comment, uuidFor(key)]
        const place = await placeFor(ticket, step, id)
        if (place === null) return GONE
        if (step && 'id' in place) {
          if (step.kind === 'status') {
            const session = await readSession(place.id)
            const failed = session ? await bringInLine(session, step) : GONE
            return failed ?? { id: `session:${place.id}:${id.slice(0, 8)}` }
          }
          return (place.done ? null : await say(place.id, id, step)) ?? { id: `activity:${place.id}:${id}` }
        }
        if ('id' in place) return GONE
        const answer = await askGraphql(writer, WRITE, { input: { id, issueId: place.issue, body: commentIn(comment, await pagesOf(comment)) } })
        return isThere(answer) || doneOf(answer, 'commentCreate') ? { id } : refused(answer)
      },

      async change(_ticket, id, comment) {
        const { step } = comment
        const [, own] = SESSION_ID.exec(id) ?? []
        const [, place, first] = ACTIVITY_ID.exec(id) ?? []
        if (step && own) {
          const session = await readSession(own)
          return session && session.dismissed === false ? bringInLine(session, step) : GONE
        }
        // what was said stays; what is new about it is said once more
        if (step && place && first) return step.news === null ? null : act(place, uuidFor(first, step.news), step.kind === 'question' ? { type: 'thought', body: textThere(step.news) } : { type: 'response', body: textThere(step.news) })
        const answer = await askGraphql(writer, CHANGE, { id, input: { body: commentIn(comment, await pagesOf(comment)) } })
        return doneOf(answer, 'commentUpdate') ? null : refused(answer)
      },

      async stopped(id, now): Promise<TicketStop | null> {
        const [, own] = SESSION_ID.exec(id) ?? []
        const session = own ? await readSession(own) : null
        if (!session) return null
        if (session.dismissed !== false) return { by: session.dismissed, change: `dismissed:${session.id}` }
        const asked = session.said.findIndex((s) => s.signal === 'stop')
        if (asked >= 0 && !session.said.slice(0, asked).some((s) => s.type === 'response' || s.type === 'error')) return { by: session.said[asked]!.by, change: `stop:${session.said[asked]!.id}` }
        if (session.status === 'stale' || (session.updatedAt && now.getTime() - session.updatedAt.getTime() > STILL_AFTER_MS)) await act(session.id, crypto.randomUUID(), { type: 'thought', body: STILL }, { ephemeral: true })
        return null
      },
    }
  },
}

const ALSO = 'I work on this issue already, and was told what you wrote. What I do stands in my other session here.'
