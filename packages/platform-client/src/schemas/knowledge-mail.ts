/**
 * SRC-13 (#916): forwarded emails. A project can have an address, and an email that an Editor of it or above sends there
 * becomes a knowledge file, with the attached files beside it.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-mail-address   specs.knowledgeMail.get
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-mail-address   specs.knowledgeMail.make
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-mail-address   specs.knowledgeMail.remove
 * POST   /api/v1/webhooks/mail                                                 webhooks.mail          (our mail service calls it)
 *
 * Who may add files to the project's knowledge (`knowledge.manage`) reads the address and makes the first one. Another one
 * in its place, or none any more, takes an Owner or Admin of the project (`knowledge.decide`): the old one ends at once.
 *
 * `webhooks.mail` takes the email as it came, with the address it was sent to and a secret in headers of their own
 * (docs/adr/0030-incoming-mail.md). It says whether the email was taken, and never why not: whoever sent it is told no more.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const KNOWLEDGE_MAIL_LIMITS = {
  /** Emails of one person that become files within 24 hours, in all projects of the organisation (`knowledge_mails`). */
  perPersonDay: 50,
  /** An email with everything in it: what Cloudflare takes at most. */
  messageBytes: 25 * 1024 * 1024,
  /** Emails that the addresses of one organisation take within a minute; one more is refused like any other that is not taken. */
  perOrgMinute: 60,
} as const

/** Where the mail service says which address the email was sent to, percent-encoded. */
export const MAIL_TO_HEADER = 'x-nexgile-mail-to'
/** `PLATFORM_INBOUND_MAIL_SECRET`. */
export const MAIL_SECRET_HEADER = 'x-nexgile-mail-secret'

export const KnowledgeMailAddress = z.strictObject({
  address: z.string().max(320),
  createdAt: Timestamp,
  /** Null: an account that was deleted. */
  createdBy: Id.nullable(),
})
export type KnowledgeMailAddress = z.infer<typeof KnowledgeMailAddress>

export const KnowledgeMailAddressResult = z.strictObject({
  /** False: this deployment takes no emails, or the switch `specs.knowledge_mail` is off. An address that was made stays. */
  available: z.boolean(),
  /** Null: the project has none (yet). */
  mail: KnowledgeMailAddress.nullable(),
  /** Whether the one who asks may give the project another address, or take it away. */
  canChange: z.boolean(),
})
export type KnowledgeMailAddressResult = z.infer<typeof KnowledgeMailAddressResult>

/** `replace`: the address that a new one takes the place of. Without it a project that has one keeps it. */
export const KnowledgeMailAddressBody = z.strictObject({ replace: z.string().max(320).optional() })
export type KnowledgeMailAddressBody = z.infer<typeof KnowledgeMailAddressBody>

const Params = z.strictObject({ orgId: Id, projectId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-mail-address'
const session = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_MAIL_ROUTES = {
  'specs.knowledgeMail.get': defineRoute({ id: 'specs.knowledgeMail.get', method: 'GET', path: PATH, params: Params, response: KnowledgeMailAddressResult, ...session }),
  'specs.knowledgeMail.make': defineRoute({ id: 'specs.knowledgeMail.make', method: 'PUT', path: PATH, params: Params, body: KnowledgeMailAddressBody, response: KnowledgeMailAddressResult, ...session }),
  'specs.knowledgeMail.remove': defineRoute({ id: 'specs.knowledgeMail.remove', method: 'DELETE', path: PATH, params: Params, response: KnowledgeMailAddressResult, ...session }),
  'webhooks.mail': defineRoute({
    id: 'webhooks.mail',
    method: 'POST',
    path: '/api/v1/webhooks/mail',
    // later: not taken now, because too many came at once; the mail service lets the sender's server try again
    response: z.strictObject({ taken: z.boolean(), later: z.literal(true).optional() }),
    status: 202,
    idempotency: { byHandler: 'an email that comes twice is known by its own id and becomes one file' },
    maxBodyBytes: KNOWLEDGE_MAIL_LIMITS.messageBytes,
    rawBody: { contentTypes: ['message/rfc822'], timeoutSeconds: 60 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
