/**
 * SOU-2: the flags of a page that was made become comments at their sentences (docs/specs/comments.md#flags).
 *
 * - The places are read from the live document first, then every flag is written in one transaction: all of them or none.
 * - A flag is made once for its place in its proposal (`raised_from`, unique), however often this runs: by whoever pressed Create, and by the job
 *   that looks again (job.ts).
 * - One that somebody closed in this project is not made again for the same words and the same source (`markOf`), whatever they closed it with.
 *   Of a flag without another place the question has to be nearly the same too: a line can lack two things.
 * - An open one is not made twice either: a run over a whole shop asked for the same 40 and 50 euros of one line two times, once at the number and
 *   once at the whole line (#2284). The two are one when kind, line, source, question and its numbers are the same.
 * - One that a person decided while the page waited (`settled`) is closed at once, as that person, with what they decided and why: it is there for
 *   whoever asks later, and the same words of the same source are not flagged again. What the page does not say yet stays open, with their words.
 * - Nothing else is written: no text of the document, and no decision of anybody else.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { RaisedFlags, ReviewWalkAnswer } from '@nexgile/platform-client'
import { wordOverlap, wordsOf } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import type { readLiveDocument } from '../collab/index.ts'
import { insertThread, lockThreadsOf, rangeAnchor, writeDecision, type CommentActor, type CommentsEnv } from '../comments.ts'
import { belowHeading } from '../heading-changes.ts'
import { placeFlags, type PlacedFlag } from './place.ts'
import { isOpenFlag, type ProposalFlag, type SettledFlag } from './stored.ts'
import { markOf } from './threads.ts'

export interface RaiseEnv {
  db: Pick<Db, 'withOrg'>
  comments: CommentsEnv
  now: () => number
  readLive: typeof readLiveDocument
}

/** Where they come from: `<answer>:<proposal>`, or the document itself where no answer keeps them. */
export type RaisedFrom = string

/** How alike two questions about one line are that ask the same. */
const SAME_QUESTION = 0.5

const numbersOf = (question: string): string[] => question.match(/\d+(?:[.,]\d+)*/g) ?? []
/** Two questions about the same words and the same source are one, unless each of them has a number that the other lacks. */
function asksTheSame(a: string, b: string): boolean {
  if (wordOverlap(wordsOf(a), wordsOf(b)) < SAME_QUESTION) return false
  const [ofA, ofB] = [numbersOf(a), numbersOf(b)]
  return ofA.every((n) => ofB.includes(n)) || ofB.every((n) => ofA.includes(n))
}

const answersOf = (flag: ProposalFlag, heading: string | null): ReviewWalkAnswer[] => flag.answers.map((a) => ({ ...(a.side === 'there' ? a : belowHeading(a, heading)), settles: [] }))

interface Closed {
  mark: string
  question: string
}

/** The flags that somebody closed, among those with these marks. */
async function closedFlags(tx: OrgTx, projectId: string, marks: readonly string[]): Promise<Closed[]> {
  if (marks.length === 0) return []
  return tx.named('specs.flags.closed')<Closed>`
    select t.flag_mark as mark, coalesce((select c.body from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id order by c.seq limit 1), '') as question
    from spec_comment_threads t
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'resolved' and t.flag_mark = any(${`{${marks.join(',')}}`}::text[])`
}

/** Makes the flags that are not there yet. `made` counts those that are there afterwards. */
export async function raiseFlags(env: RaiseEnv, actor: CommentActor, orgId: string, documentId: string, from: RaisedFrom, flags: readonly ProposalFlag[]): Promise<RaisedFlags> {
  if (flags.length === 0) return { made: 0, known: 0, waiting: 0 }
  const placed = (await env.readLive(orgId, documentId, ({ doc, adapter, kind }) => placeFlags(doc, adapter, kind, flags))) ?? null
  if (!placed) throw new ApiError('not_found')
  return env.db.withOrg(orgId, (tx) => raiseInTx(env, tx, actor, documentId, from, flags, placed), { userId: actor.userId, name: 'specs.flags.raise' })
}

/**
 * The same for questions that an agent has about a document that is there: one that stands open at the same words is not asked again. Answers the comment
 * of each question by its place in `flags`; one that has none was closed before, or the document takes no more.
 */
export async function raiseQuestions(env: RaiseEnv, actor: CommentActor, orgId: string, documentId: string, from: RaisedFrom, flags: readonly ProposalFlag[]): Promise<Map<number, string>> {
  const threads = new Map<number, string>()
  if (flags.length === 0) return threads
  const placed = (await env.readLive(orgId, documentId, ({ doc, adapter, kind }) => placeFlags(doc, adapter, kind, flags))) ?? null
  if (!placed) throw new ApiError('not_found')
  await env.db.withOrg(orgId, (tx) => raiseInTx(env, tx, actor, documentId, from, flags, placed, threads), { userId: actor.userId, name: 'specs.flags.raise_questions' })
  return threads
}

interface OpenQuestion {
  threadId: string
  mark: string
  question: string
}

/** What agents asked about this document and nobody answered yet, the oldest first. `membersOnly`: the guests of the project do not see it. */
export async function openQuestionsOf(tx: OrgTx, documentId: string): Promise<Array<OpenQuestion & { membersOnly: boolean }>> {
  return tx.named('specs.flags.open_questions')<OpenQuestion & { membersOnly: boolean }>`
    select t.id as "threadId", t.flag_mark as mark, c.body as question, t.members_only as "membersOnly" from spec_comment_threads t
      join lateral (select body from spec_comments where org_id = t.org_id and thread_id = t.id order by seq limit 1) c on true
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.status = 'open' and t.kind = 'missing' and t.flag_mark is not null
    order by t.created_at, t.id limit 200`
}

/** The open flags of this document with these marks, whoever made them. */
async function openFlagsWith(tx: OrgTx, documentId: string, marks: readonly string[]): Promise<OpenQuestion[]> {
  return tx.named('specs.flags.open_same')<OpenQuestion>`
    select t.id as "threadId", t.flag_mark as mark, c.body as question from spec_comment_threads t
      join lateral (select body from spec_comments where org_id = t.org_id and thread_id = t.id order by seq limit 1) c on true
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.status = 'open' and t.flag_mark = any(${`{${marks.join(',')}}`}::text[])
    order by t.created_at, t.id limit 200`
}

async function raiseInTx(env: RaiseEnv, tx: OrgTx, actor: CommentActor, documentId: string, from: RaisedFrom, flags: readonly ProposalFlag[], placed: ReadonlyArray<PlacedFlag | null>, threads?: Map<number, string>): Promise<RaisedFlags> {
  await lockThreadsOf(tx, documentId)
  const [doc] = await tx.named('specs.flags.document')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  const there = new Map(
    (await tx.named('specs.flags.raised')<{ from: string; id: string }>`select raised_from as "from", id from spec_comment_threads where org_id = ${tx.orgId} and raised_from = any(${`{${flags.map((_, n) => `"${from}:${n}"`).join(',')}}`}::text[])`).map((r) => [r.from, r.id]),
  )
  const lineOf = (n: number) => placed[n]?.line ?? flags[n]!.anchorText
  const marks = flags.map((flag, n) => markOf(flag.kind, lineOf(n), flag.other))
  const closed = await closedFlags(tx, doc.projectId, [...new Set(marks)])
  const open: OpenQuestion[] = await openFlagsWith(tx, documentId, [...new Set(marks)])
  const out: RaisedFlags = { made: 0, known: 0, waiting: 0 }
  for (const [n, flag] of flags.entries()) {
    const raisedFrom = `${from}:${n}`
    const made = there.get(raisedFrom)
    if (made) {
      threads?.set(n, made)
      out.made++
      continue
    }
    const asked = flag.settled ? undefined : open.find((o) => o.mark === marks[n] && asksTheSame(o.question, flag.question))
    if (asked) {
      threads?.set(n, asked.threadId)
      out.known++
      continue
    }
    if (!flag.settled && closed.some((c) => c.mark === marks[n] && (flag.other !== null || asksTheSame(c.question, flag.question)))) {
      out.known++
      continue
    }
    const at = placed[n]?.anchor ?? null
    try {
      const { id } = await insertThread(env.comments, tx, actor, documentId, {
        anchor: at ? rangeAnchor(at) : { type: 'document' },
        body: flag.question,
        mentions: [],
        kind: flag.kind,
        other: flag.other,
        flag: { said: { says: flag.says, wrote: flag.wrote, ...(flag.settled && !isOpenFlag(flag) ? { decided: { text: flag.settled.text, why: flag.settled.why, at: flag.settled.at, line: flag.settled.line } } : {}) }, raisedFrom, line: lineOf(n), ask: flag.answers.length > 0 ? { question: flag.question, answers: answersOf(flag, placed[n]?.heading ?? null), recommended: flag.recommended } : null },
      })
      if (flag.settled) await decidedBefore(env, tx, actor, id, flag.settled)
      threads?.set(n, id)
      if (!flag.settled) open.push({ threadId: id, mark: marks[n]!, question: flag.question })
      out.made++
    } catch (err) {
      // the document has as many comments as it may: what does not fit is said, and nothing that was made is taken back
      if (err instanceof ApiError && err.code === 'limit_reached') return { ...out, waiting: flags.length - n }
      throw err
    }
  }
  return out
}

/** What somebody decided of a flag before the page was there, under its comment. Somebody who is not in the organisation any more is not written as an author. */
async function decidedBefore(env: RaiseEnv, tx: OrgTx, actor: CommentActor, threadId: string, { as, text, why, by }: SettledFlag): Promise<void> {
  const [there] = await tx.named('specs.flags.decided_by')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId} and user_id = ${by}`
  const body = [text, why].filter((x) => x).join('\n\n')
  await writeDecision(env.comments, tx, there ? { userId: by, source: 'person' } : actor, threadId, { body, closes: as !== 'words', kept: as === 'keep' || as === 'nothing' })
}
