/**
 * SRC-13 (#916): threads of a chat that people save as knowledge. Nothing is read by itself: a person chooses **Save to
 * Specs** on a message in Slack or in Microsoft Teams, picks the project once, and the thread becomes a file there that is kept as
 * the thread is.
 *
 * POST /api/v1/webhooks/slack   webhooks.slack   (Slack calls it)
 * POST /api/v1/webhooks/teams   webhooks.teams   (Microsoft's Bot Connector calls it)
 *
 * Each is the address of every connection to such a chat (`schemas/knowledge-connections.ts`), so the text that an app is made from
 * can hold it before there is a connection. The message names the workspace or the tenant. Slack signs it with the connection's own
 * secret, and Microsoft with a key of its own, for the app of the connection. What is answered to **Save** is a page of the chat's
 * dialog; Teams takes the first page as an answer, too. Anything else is answered with nothing.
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
/** The same of the app in Teams (docs/specs/connect-teams.md): the id of its command. */
export const TEAMS_COMMAND = 'saveToSpecs'
export const TEAMS_WEBHOOK_PATH = '/api/v1/webhooks/teams'

/** Nothing for a shortcut, whose dialog is opened with a call of its own; for **Save** the next page of the dialog. */
export const SlackAnswer = z.strictObject({ response_action: z.literal('update').optional(), view: z.record(z.string().max(100), z.unknown()).optional() })
export type SlackAnswer = z.infer<typeof SlackAnswer>
/** What Teams shows: a dialog with a card (`continue`), or a sentence (`message`). */
export const TeamsAnswer = z.strictObject({
  task: z.discriminatedUnion('type', [z.strictObject({ type: z.literal('continue'), value: z.record(z.string().max(100), z.unknown()) }), z.strictObject({ type: z.literal('message'), value: z.string().max(1000) })]).optional(),
})
export type TeamsAnswer = z.infer<typeof TeamsAnswer>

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
  'webhooks.teams': defineRoute({
    id: 'webhooks.teams',
    method: 'POST',
    path: TEAMS_WEBHOOK_PATH,
    response: TeamsAnswer,
    idempotency: { byHandler: 'a thread that is in the project already is not saved twice' },
    maxBodyBytes: KNOWLEDGE_THREAD_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
