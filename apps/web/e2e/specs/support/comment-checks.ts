/**
 * RVW-6: the agent's answers to "is this comment right?" on the page of `findings.ts`. `checksReply` is the answer of a scripted model to the
 * prompt of the job, `putAnswer` puts one into a thread as the job leaves it, for the tests of the screen. The shop is made up.
 */
import type { Page } from '@playwright/test'
import type { CommentOffer, CommentVerdict } from '@nexgile/platform-client'
import { lastUserText } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { literal, systemSql } from './chat-turns.ts'

/** A comment of the prompt: its number there, its passage line, and everything that is written in it. */
export interface AskedComment {
  number: number
  passage: string
  text: string
}

/** The comments that a request to the model asks about; null when it is of another job. */
export function commentsAsked(body: unknown): AskedComment[] | null {
  const text = lastUserText(body)
  if (!/^# Specs agent job: (is this comment right|are these \d+ comments right)\?/m.test(text)) return null
  return [...text.matchAll(/<untrusted_comment number="(\d+)"[^>]*>\n([\s\S]*?)<\/untrusted_comment>/g)].map(([, number, said]) => ({ number: Number(number), passage: said!.split('\n')[0]!, text: said! }))
}

export interface ScriptedCheck {
  verdict: CommentVerdict
  why: string
  sources?: readonly Record<string, unknown>[]
  change?: CommentOffer
  person?: number
}

/** The reply of the model with an answer for each comment by its number. */
export const checksReply = (answers: ReadonlyMap<number, ScriptedCheck>, more: Record<string, unknown> = {}): string =>
  `I looked it up.\n\n\`\`\`json\n${JSON.stringify({ ...more, answers: [...answers].map(([comment, answer]) => ({ comment, ...answer })) })}\n\`\`\``

export interface PutCheck {
  threadId: string
  /** Who asked: the answer is written as the agent for them. */
  userId: string
  verdict: CommentVerdict
  why: string
  /** Places of documents, each with its words or its criterion. */
  read?: readonly { documentId: string; anchor?: string; quote?: string }[]
  code?: readonly { repository: string | null; path: string; line: number; endLine: number }[]
  mightKnow?: string
  offer?: CommentOffer
}

/** The answer in the thread, as the job writes it. */
export async function putAnswer({ threadId, userId, verdict, why, read = [], code = [], mightKnow, offer }: PutCheck): Promise<void> {
  const places = [
    ...read.map(({ documentId, anchor = null, quote = null }) => ({ type: 'document', documentId, anchor, quote, range: null, offer: null })),
    ...code.map((one) => ({ type: 'code', ...one })),
  ]
  await systemSql([
    `with answer as (insert into spec_comments (id, org_id, thread_id, author_user_id, source, source_ref, body, mentions, created_at, verdict, read_places, might_know)
       select gen_random_uuid(), org_id, id, ${literal(userId)}, 'agent', '{"model":"scripted"}', ${literal(why)}, '{}', now(), ${literal(verdict)}, ${literal(JSON.stringify(places))}::jsonb, ${mightKnow ? literal(mightKnow) : 'null'}
       from spec_comment_threads where id = ${literal(threadId)} returning id, thread_id)
     update spec_comment_threads t set updated_at = now(), asked_by = null, asked_at = null, asked_job = null, asked_problem = null
       ${offer ? `, offer = ${literal(JSON.stringify(offer))}::jsonb, offer_by = answer.id` : ''} from answer where t.id = answer.thread_id`,
  ])
}

export const threadView = (page: Page) => page.locator('[data-comment-thread-view]')
export const askButton = (page: Page) => threadView(page).locator('[data-ask-agent]')
export const looking = (page: Page) => threadView(page).locator('[data-ask-waiting=""]')
/** The agent's answer in the open thread, the newest. */
export const answered = (page: Page) => threadView(page).locator('[data-comment-id]').filter({ has: page.locator('[data-verdict]') }).last()
