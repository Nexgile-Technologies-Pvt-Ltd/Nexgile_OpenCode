/**
 * Forwarded emails as feedback (BTN-3). A project can have an address of its own for them; an email that somebody who sees the
 * project forwards there is one more message under Feedback, with its pictures.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-mail-address   specs.feedbackMail.get      feedback.submit
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-mail-address   specs.feedbackMail.make     feedback.triage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-mail-address   specs.feedbackMail.remove   feedback.triage
 *
 * The emails come the way that a project's emails for Knowledge do (`webhooks.mail`, knowledge-mail.ts), with the same proof
 * of who sent them and the same limits. The address is no secret: an email from anybody else is not taken.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KnowledgeMailAddressBody } from './knowledge-mail.ts'

export const FeedbackMailAddress = z.strictObject({
  address: z.string().max(320),
  createdAt: Timestamp,
  /** Null: an account that was deleted. */
  createdBy: Id.nullable(),
})
export type FeedbackMailAddress = z.infer<typeof FeedbackMailAddress>

export const FeedbackMailAddressResult = z.strictObject({
  /** False: this deployment takes no emails, or the switch `specs.knowledge_mail` is off. An address that was made stays. */
  available: z.boolean(),
  /** Null: the project has none (yet). */
  mail: FeedbackMailAddress.nullable(),
})
export type FeedbackMailAddressResult = z.infer<typeof FeedbackMailAddressResult>

/** `replace`: the address that a new one takes the place of. Without it a project that has one keeps it. */
export const FeedbackMailAddressBody = KnowledgeMailAddressBody
export type FeedbackMailAddressBody = z.infer<typeof FeedbackMailAddressBody>

const Params = z.strictObject({ orgId: Id, projectId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-mail-address'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_FEEDBACK_MAIL_ROUTES = {
  'specs.feedbackMail.get': defineRoute({ id: 'specs.feedbackMail.get', method: 'GET', path: PATH, params: Params, response: FeedbackMailAddressResult, ...session }),
  'specs.feedbackMail.make': defineRoute({ id: 'specs.feedbackMail.make', method: 'PUT', path: PATH, params: Params, body: FeedbackMailAddressBody, response: FeedbackMailAddressResult, ...session }),
  'specs.feedbackMail.remove': defineRoute({ id: 'specs.feedbackMail.remove', method: 'DELETE', path: PATH, params: Params, response: FeedbackMailAddressResult, ...session }),
} as const
