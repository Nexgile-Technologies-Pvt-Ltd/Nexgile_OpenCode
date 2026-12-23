/**
 * SRC-13 (#916): threads of a chat that people save as knowledge. Nothing is read by itself: a person chooses **Save to
 * Specs** on a message in Slack, picks the project once, and the thread becomes a file there that is kept as the thread is.
 *
 * POST /api/v1/webhooks/slack   webhooks.slack   (Slack calls it)
 *
 * It is the address of every connection to a Slack workspace (`schemas/knowledge-connections.ts`), so the app's manifest
 * can hold it before there is a connection. The message names the workspace, and its signature must be of the connection's
 * own secret. What is answered to **Save** is a page of Slack's dialog (`response_action`), and nothing to anything else.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

export const KNOWLEDGE_THREAD_LIMITS = {
  /** Threads that one person saves within 24 hours, in all projects of the organisation. */
  perPersonDay: 50,
  /** Threads of one chat in one project: each is read again with every sync. */
  perSource: 500,
  /** Messages of a thread that are copied, from its beginning. */
  messages: 1000,
  /** What a chat sends us: a message with all that belongs to it. */
  webhookBytes: 1024 * 1024,
  /** Of one connection; what comes besides is answered that it was too much. */
  webhooksPerMinute: 120,
} as const

/** What the shortcut is called in the app's manifest (docs/specs/connect-slack.md): Slack sends it with each message. */
export const SLACK_SHORTCUT = 'save_to_specs'
export const SLACK_WEBHOOK_PATH = '/api/v1/webhooks/slack'

/** Nothing for a shortcut, whose dialog is opened with a call of its own; for **Save** the next page of the dialog. */
export const SlackAnswer = z.strictObject({ response_action: z.literal('update').optional(), view: z.record(z.string().max(100), z.unknown()).optional() })
export type SlackAnswer = z.infer<typeof SlackAnswer>

export const KNOWLEDGE_THREAD_ROUTES = {
  'webhooks.slack': defineRoute({
    id: 'webhooks.slack',
    method: 'POST',
    path: SLACK_WEBHOOK_PATH,
    response: SlackAnswer,
    idempotency: { byHandler: 'a thread that is in the project already is not saved twice' },
    maxBodyBytes: KNOWLEDGE_THREAD_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/x-www-form-urlencoded'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
