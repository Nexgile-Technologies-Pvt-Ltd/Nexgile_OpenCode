/**
 * Pages of the agent that one person sent to another one (BIG-3, docs/specs/ask-the-agent.md#take-over-what-the-agent-wrote).
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/sent-pages                                   specs.sentPages.list     specs.project.view
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/sent-pages/people                            specs.sentPages.people   specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/sent-pages                                   specs.sentPages.send     specs.spec.create
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/sent-pages/:messageId/:proposalId            specs.sentPages.get      specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/sent-pages/:messageId/:proposalId/take       specs.sentPages.take     specs.spec.create
 *
 * A chat is its person's alone, and so is a page in it until it is taken over. **Send to somebody** lets one other person read such a page and
 * take it over; nothing else of the chat is theirs to read. The sender can still take it over: whoever is first does. A page is with one
 * person at a time: sent again it goes to the other one, and with `to` null to nobody. Whoever got it may pass it on.
 *
 * It is refused when the person may not create pages in the project (422 `invalid_target`), and when the agent read a file for these pages that
 * the person may not open (409 `conflict` with `details.reason` `closed_file`).
 *
 * Switch `specs.full_depth`: while off all five answer 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { AGENT_CHAT_LIMITS, AgentChatApplied } from './specs-agent-chat.ts'
import { PageToTakeText, PagesToTake } from './specs-pages-to-take.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const SENT_PAGE_LIMITS = {
  /** Pages of one send, as many as one list holds. */
  pages: 1_000,
  people: 1_000,
} as const

const ProposalId = z.string().regex(/^p[0-9]{1,2}$/)
const Person = z.strictObject({ id: Id, name: z.string() })

export const SentPagePeople = z.strictObject({ items: z.array(Person).max(SENT_PAGE_LIMITS.people) })
export type SentPagePeople = z.infer<typeof SentPagePeople>

export const SendPagesBody = z.strictObject({
  /** Null: they are with nobody any more. */
  to: Id.nullable(),
  pages: z
    .array(z.strictObject({ messageId: Id, proposalId: ProposalId }))
    .min(1)
    .max(SENT_PAGE_LIMITS.pages),
})
export type SendPagesBody = z.infer<typeof SendPagesBody>

export const SentPages = z.strictObject({
  to: Person.nullable(),
  /** How many are with this person now; one that was taken over meanwhile is not among them. */
  sent: z.number().int().min(0),
})
export type SentPages = z.infer<typeof SentPages>

export const TakeSentPageBody = z.strictObject({
  /** The whole page as the person changed it before. */
  text: z.string().max(AGENT_CHAT_LIMITS.pageTextChars).optional(),
  /** TRC-9: the mark of the restricted files that the person was told of. */
  acceptRestricted: AcceptRestricted,
})
export type TakeSentPageBody = z.infer<typeof TakeSentPageBody>

export const TakenSentPage = z.strictObject({ applied: AgentChatApplied })
export type TakenSentPage = z.infer<typeof TakenSentPage>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PageParams = ProjectParams.extend({ messageId: Id, proposalId: ProposalId })
const session = { auth: 'session', scope: 'org' } as const
const LIST = '/api/v1/orgs/:orgId/spec-projects/:projectId/sent-pages'

export const SPECS_SENT_PAGE_ROUTES = {
  'specs.sentPages.list': defineRoute({ id: 'specs.sentPages.list', method: 'GET', path: LIST, params: ProjectParams, response: PagesToTake, ...session }),
  'specs.sentPages.people': defineRoute({ id: 'specs.sentPages.people', method: 'GET', path: `${LIST}/people`, params: ProjectParams, response: SentPagePeople, ...session }),
  'specs.sentPages.send': defineRoute({ id: 'specs.sentPages.send', method: 'POST', path: LIST, params: ProjectParams, body: SendPagesBody, response: SentPages, ...session, idempotency: 'supported', maxBodyBytes: 256 * 1024 }),
  'specs.sentPages.get': defineRoute({ id: 'specs.sentPages.get', method: 'GET', path: `${LIST}/:messageId/:proposalId`, params: PageParams, response: PageToTakeText, ...session }),
  'specs.sentPages.take': defineRoute({ id: 'specs.sentPages.take', method: 'POST', path: `${LIST}/:messageId/:proposalId/take`, params: PageParams, body: TakeSentPageBody, response: TakenSentPage, ...session, idempotency: 'supported', maxBodyBytes: 1024 * 1024 }),
} as const
