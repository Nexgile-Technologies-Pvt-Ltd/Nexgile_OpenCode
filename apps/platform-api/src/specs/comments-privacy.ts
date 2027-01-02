/**
 * Mentions and personal data (OPS-07, QAL-1). A mention in a comment is `@[Kim Roe](user:<id>)`: the name and the id of somebody, in the words
 * of somebody else, on a document, a work item, a test case or a bug. When an account is deleted, the step `comments.mentions` writes
 * "@Deleted user" there and takes the id out of the comment's list of mentions. What the comment says stays, and it does not count as
 * edited. The search index follows, and so does the quote where the comment is the source of a requirement (TRC-5), which has the mention as a
 * plain name. A name that somebody typed without the "@" is what they wrote, and stays theirs.
 *
 * It asks by the id, so it finds the mentions in organisations the person left long ago, and never touches somebody of the same name.
 *
 * When somebody has another name from today (../privacy/renamed.ts), the mentions have that one, in every organisation that the person is in.
 */
import type { Db, SqlFragment, Tx } from '@nexgile/db'
import { COMMENT_LIMITS, commentMention, REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
import type { Renamed } from '../privacy/person-name.ts'
import { registerRenameStep } from '../privacy/renamed.ts'
import { cutText } from './cut-text.ts'
import { indexThread } from './search/indexer.ts'

export const COMMENTS_DELETION_STEP = 'comments.mentions'
/** Comments of one round. */
const BATCH = 200
const LEFT = '@Deleted user'

/** A comment without the mentions of `userId`, and the names they had there. Pure. */
export function withoutMentionsOf(body: string, userId: string): { body: string; names: string[] } {
  const names = new Set<string>()
  const without = body.replace(new RegExp(String.raw`@\[([^\]\n]{1,200})\]\(user:${userId}\)`, 'gi'), (_mention, name: string) => {
    // as the quote of a source has it: on one line
    names.add(name.replace(/\s+/g, ' ').trim())
    return LEFT
  })
  return { body: without, names: [...names] }
}

/** A comment whose mentions of `userId` say `now`, and the other names they had there. In a comment that has no room for a longer name it is as long as the one before. Pure. */
export function withMentionsAs(body: string, userId: string, now: string): { body: string; names: string[] } {
  const names = new Set<string>()
  const write = (most: (was: string) => number) =>
    body.replace(new RegExp(String.raw`@\[([^\]\n]{1,200})\]\(user:${userId}\)`, 'gi'), (_mention, was: string) => {
      const mention = commentMention(userId, Array.from(now).slice(0, most(was)).join(''))
      if (mention !== commentMention(userId, was)) names.add(was.replace(/\s+/g, ' ').trim())
      return mention
    })
  const whole = write(() => COMMENT_LIMITS.bodyChars)
  return { body: whole.length <= COMMENT_LIMITS.bodyChars ? whole : write((was) => Array.from(was).length), names: [...names] }
}

interface Mentioning {
  id: string
  orgId: string
  body: string
  threadId: string | null
}

/** With `renamed`: only where the person is a member or a guest today. */
const isIn = (tx: Tx, orgId: SqlFragment, userId: string, renamed?: Renamed) =>
  tx.fragment`(${!renamed} or exists (select 1 from memberships m where m.org_id = ${orgId} and m.user_id = ${userId}) or exists (select 1 from org_guests g where g.org_id = ${orgId} and g.user_id = ${userId}))`

const next = {
  spec_comments: (tx: Tx, userId: string, after: string, renamed?: Renamed) => tx.named('specs.comments.mentioning')<Mentioning>`
    select c.id, c.org_id as "orgId", c.body, c.thread_id as "threadId" from spec_comments c
    where c.mentions @> array[${userId}::uuid] and c.mentions <> '{}' and c.id > ${after}::uuid and ${isIn(tx, tx.fragment`c.org_id`, userId, renamed)} order by c.id limit ${BATCH} for update of c`,
  test_comments: (tx: Tx, userId: string, after: string, renamed?: Renamed) => tx.named('specs.test_comments.mentioning')<Mentioning>`
    select c.id, c.org_id as "orgId", c.body, null as "threadId" from test_comments c
    where c.mentions @> array[${userId}::uuid] and c.mentions <> '{}' and c.id > ${after}::uuid and ${isIn(tx, tx.fragment`c.org_id`, userId, renamed)} order by c.id limit ${BATCH} for update of c`,
}

/** `left`: who is no longer mentioned there. */
const write = {
  spec_comments: (tx: Tx, id: string, body: string, left: string | null) => tx.named('specs.comments.mention_forget')`
    update spec_comments set body = ${body}, mentions = array_remove(mentions, ${left}::uuid) where id = ${id}`,
  test_comments: (tx: Tx, id: string, body: string, left: string | null) => tx.named('specs.test_comments.mention_forget')`
    update test_comments set body = ${body}, mentions = array_remove(mentions, ${left}::uuid) where id = ${id}`,
}

/** Where the comment is the source of a requirement, its quote has the mention as a plain name. */
async function changeQuotes(tx: Tx, comment: Mentioning, was: string, now: string): Promise<void> {
  const quotes = await tx.named('specs.comments.mention_quotes')<{ id: string; quote: string }>`
    select id, quote from requirement_sources where org_id = ${comment.orgId} and kind = 'statement' and ref_id = ${comment.id} and position(${`@${was}`} in quote) > 0 for update`
  for (const { id, quote } of quotes) {
    const said = cutText(quote.replaceAll(`@${was}`, () => now), REQUIREMENT_SOURCE_LIMITS.quoteChars)
    await tx.named('specs.comments.mention_quote_forget')`
      update requirement_sources set quote = ${said}, quote_sha256 = encode(sha256(convert_to(${said}, 'UTF8')), 'hex') where org_id = ${comment.orgId} and id = ${id}`
  }
}

/**
 * Takes `userId` out of the mentions in everybody's comments, in every organisation; or writes their new name there, where they are a member or a
 * guest. Idempotent. Returns how many comments it changed.
 */
export async function forgetMentions(db: Db, userId: string, renamed?: Renamed): Promise<number> {
  let changed = 0
  for (const table of ['spec_comments', 'test_comments'] as const) {
    for (let after = '00000000-0000-0000-0000-000000000000', full = true; full; ) {
      const { rows, touched } = await db.system(
        'privacy.deletion',
        async (tx) => {
          const rows = await next[table](tx, userId, after, renamed)
          const touched: Mentioning[] = []
          for (const c of rows) {
            const { body, names } = renamed ? withMentionsAs(c.body, userId, renamed.now) : withoutMentionsOf(c.body, userId)
            if (renamed && body === c.body) continue
            await write[table](tx, c.id, body, renamed ? null : userId)
            if (table === 'spec_comments') for (const name of names) await changeQuotes(tx, c, name, renamed ? `@${renamed.now}` : LEFT)
            touched.push(c)
          }
          return { rows, touched }
        },
        { name: 'specs.comments.mention_forget' },
      )
      const threads = new Map(touched.flatMap((c) => (c.threadId ? [[c.threadId, c.orgId] as const] : [])))
      for (const [threadId, orgId] of threads) await db.withOrg(orgId, (tx) => indexThread(tx, threadId), { name: 'specs.comments.mention_index' })
      changed += touched.length
      full = rows.length === BATCH
      after = rows.at(-1)?.id ?? after
    }
  }
  return changed
}

let deletionRegistered = false

/** Adds `comments.mentions` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerCommentsDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    COMMENTS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { comments_changed: await forgetMentions(ctx.deps.db, ctx.request.subjectId) }
    },
    { subjects: ['user'] },
  )
  registerRenameStep(COMMENTS_DELETION_STEP, forgetMentions)
  deletionRegistered = true
}
