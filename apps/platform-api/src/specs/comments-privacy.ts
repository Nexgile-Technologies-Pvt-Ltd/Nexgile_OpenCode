/**
 * Mentions and personal data (OPS-07, QAL-1). A mention in a comment is `@[Kim Roe](user:<id>)`: the name and the id of somebody, in the words
 * of somebody else, on a document, a work item, a test case or a bug. When an account is deleted, the step `comments.mentions` writes
 * "@Deleted user" there and takes the id out of the comment's list of mentions. What the comment says stays, and it does not count as
 * edited. The search index follows, and so does the quote where the comment is the source of a requirement (TRC-5), which has the mention as a
 * plain name. A name that somebody typed without the "@" is what they wrote, and stays theirs.
 *
 * It asks by the id, so it finds the mentions in organisations the person left long ago, and never touches somebody of the same name.
 */
import type { Db, Tx } from '@nexgile/db'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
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

interface Mentioning {
  id: string
  orgId: string
  body: string
  threadId: string | null
}

const next = {
  spec_comments: (tx: Tx, userId: string) => tx.named('specs.comments.mentioning')<Mentioning>`
    select id, org_id as "orgId", body, thread_id as "threadId" from spec_comments
    where mentions @> array[${userId}::uuid] and mentions <> '{}' order by id limit ${BATCH} for update`,
  test_comments: (tx: Tx, userId: string) => tx.named('specs.test_comments.mentioning')<Mentioning>`
    select id, org_id as "orgId", body, null as "threadId" from test_comments
    where mentions @> array[${userId}::uuid] and mentions <> '{}' order by id limit ${BATCH} for update`,
}

const write = {
  spec_comments: (tx: Tx, id: string, body: string, userId: string) => tx.named('specs.comments.mention_forget')`
    update spec_comments set body = ${body}, mentions = array_remove(mentions, ${userId}::uuid) where id = ${id}`,
  test_comments: (tx: Tx, id: string, body: string, userId: string) => tx.named('specs.test_comments.mention_forget')`
    update test_comments set body = ${body}, mentions = array_remove(mentions, ${userId}::uuid) where id = ${id}`,
}

/** Takes `userId` out of the mentions in everybody's comments, in every organisation. Idempotent. Returns how many comments it changed. */
export async function forgetMentions(db: Db, userId: string): Promise<number> {
  let changed = 0
  for (const table of ['spec_comments', 'test_comments'] as const) {
    for (let full = true; full; ) {
      const rows = await db.system(
        'privacy.deletion',
        async (tx) => {
          const found = await next[table](tx, userId)
          for (const c of found) {
            const { body, names } = withoutMentionsOf(c.body, userId)
            await write[table](tx, c.id, body, userId)
            if (table === 'spec_comments')
              for (const name of names)
                await tx.named('specs.comments.mention_quote_forget')`
                  update requirement_sources set quote = replace(quote, ${`@${name}`}, ${LEFT}),
                    quote_sha256 = encode(sha256(convert_to(replace(quote, ${`@${name}`}, ${LEFT}), 'UTF8')), 'hex')
                  where org_id = ${c.orgId} and kind = 'statement' and ref_id = ${c.id} and position(${`@${name}`} in quote) > 0`
          }
          return found
        },
        { name: 'specs.comments.mention_forget' },
      )
      const threads = new Map(rows.flatMap((c) => (c.threadId ? [[c.threadId, c.orgId] as const] : [])))
      for (const [threadId, orgId] of threads) await db.withOrg(orgId, (tx) => indexThread(tx, threadId), { name: 'specs.comments.mention_index' })
      changed += rows.length
      full = rows.length === BATCH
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
  deletionRegistered = true
}
