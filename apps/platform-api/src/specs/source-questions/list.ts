/** TRC-5: "Waiting for an answer": the questions of a project that nobody answered, the oldest first. For people with a role on the project. */
import type { OrgTx } from '@nexgile/db'
import { COMMENT_MENTION, SOURCE_QUESTION_LIMITS, type SourceQuestionReason, type WaitingSourceQuestion, type WaitingSourceQuestions } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { readerOf, readRows, sourcesFor } from '../requirement-sources.ts'
import { FIRST, QUESTIONS, WAITS } from './store.ts'

const DAY_MS = 86_400_000
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/

interface After {
  at: string
  id: string
}

const encode = (after: After) => Buffer.from(JSON.stringify([after.at, after.id]), 'utf8').toString('base64url')
function decode(cursor: string | undefined): After | null {
  if (cursor === undefined) return null
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof at === 'string' && AT.test(at) && !Number.isNaN(Date.parse(at)) && typeof id === 'string' && ID.test(id)) return { at, id }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

interface Row {
  id: string
  at: string
  sourceId: string
  threadId: string
  body: string
  askedAt: Date
  askedBy: string | null
  askedByName: string | null
  toUserId: string | null
  toName: string | null
  reason: SourceQuestionReason
  ownerName: string | null
  reminders: number
  documentId: string
  kind: string
  name: string | null
  title: string
  specId: string | null
  specSlug: string | null
  specTitle: string | null
  approved: boolean
}

/** The words of the question, without the mention of whom it went to; other mentions as names. */
function wordsOf(body: string, to: string | null): string {
  const words = body.replace(COMMENT_MENTION, (_whole, name: string, userId: string, at: number) => (at === 0 && userId === to ? '' : `@${name}`)).trim()
  return Array.from(words).slice(0, SOURCE_QUESTION_LIMITS.chars).join('')
}

export async function waitingQuestions(
  tx: OrgTx,
  principal: Principal,
  userId: string,
  input: { projectId: string; mine: boolean; limit: number; cursor?: string | undefined; now: Date },
): Promise<WaitingSourceQuestions> {
  const after = decode(input.cursor)
  const [counts] = await tx.named('specs.source_questions.counts')<{ all: number; mine: number }>`
    select count(*)::int as all, (count(*) filter (where q.to_user_id = ${userId}))::int as mine
    from ${QUESTIONS(tx)}
    where q.org_id = ${tx.orgId} and q.project_id = ${input.projectId} and ${WAITS(tx)}`
  const rows = await tx.named('specs.source_questions.list')<Row>`
    select q.id, to_char(q.asked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at, q.source_id as "sourceId", q.thread_id as "threadId", first.body, q.asked_at as "askedAt",
      q.asked_by as "askedBy", a.display_name as "askedByName", q.to_user_id as "toUserId", w.display_name as "toName", q.reason, q.owner_label as "ownerName", q.reminders,
      d.id as "documentId", d.kind, d.name, d.title, d.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", d.lock = 'approved' as approved
    from ${QUESTIONS(tx)}
      cross join lateral ${FIRST(tx)} first
      left join users a on a.id = q.asked_by left join users w on w.id = q.to_user_id
    where q.org_id = ${tx.orgId} and q.project_id = ${input.projectId} and ${WAITS(tx)} and (${!input.mine} or q.to_user_id = ${userId})
      and (${after === null} or (q.asked_at, q.id) > (${after?.at ?? '1970-01-01T00:00:00Z'}::timestamptz, ${after?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid))
    order by q.asked_at, q.id limit ${input.limit + 1}`
  const page = rows.slice(0, input.limit)
  const last = rows.length > input.limit ? page[page.length - 1] : undefined
  const sources = new Map<string, { anchor: string; anchorText: string; readable: boolean; name: string | null }>()
  if (page.length > 0) {
    const named = await readRows(tx, [...new Set(page.map((r) => r.sourceId))])
    for (const s of await sourcesFor(tx, readerOf(principal), page[0]!.documentId, input.projectId, named)) sources.set(s.id, { anchor: s.anchor, anchorText: s.anchorText, readable: s.readable, name: s.readable ? s.name : null })
  }
  return {
    items: page.flatMap((r): WaitingSourceQuestion[] => {
      const source = sources.get(r.sourceId)
      if (!source) return []
      return [
        {
          threadId: r.threadId,
          question: wordsOf(r.body, r.toUserId),
          askedAt: r.askedAt.toISOString(),
          days: Math.max(0, Math.floor((input.now.getTime() - r.askedAt.getTime()) / DAY_MS)),
          askedBy: r.askedBy ? { userId: r.askedBy, name: r.askedByName } : null,
          to: r.toUserId ? { userId: r.toUserId, name: r.toName } : null,
          mine: r.toUserId === userId,
          reason: r.reason,
          ownerName: source.readable ? r.ownerName : null,
          reminders: r.reminders,
          document: { id: r.documentId, kind: r.kind, name: r.name, title: r.title, specId: r.specId, specSlug: r.specSlug, specTitle: r.specTitle, approved: r.approved },
          anchor: source.anchor,
          anchorText: source.anchorText,
          sourceName: source.name,
        },
      ]
    }),
    counts: counts ?? { all: 0, mine: 0 },
    nextCursor: last ? encode({ at: last.at, id: last.id }) : null,
  }
}
