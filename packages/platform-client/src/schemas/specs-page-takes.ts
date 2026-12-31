/**
 * Many pages that an agent wrote, taken over with one press (BIG-3, docs/specs/ask-the-agent.md#take-over-what-the-agent-wrote).
 *
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/page-takes                  specs.pageTakes.create  specs.project.view, and spec.create
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/page-takes/:takeId          specs.pageTakes.get     specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/page-takes/:takeId/again    specs.pageTakes.again   specs.project.view, and spec.create
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/page-takes/:takeId/undo     specs.pageTakes.undo    specs.project.view, and spec.create
 *
 * The press names the pages that the person had before them. The server makes them one after the other, a page before those that go under it, also
 * when nobody looks any more; the answer comes at once and `get` says how far it is. Each page is looked at once more in its turn: one that got a
 * flag since stays (`flagged`), and so does one that this person may not make, or that cannot be made (`failed`, with `problem`). `again` tries
 * those once more. With `withFlags` the person takes the pages with their flags, as **Accept with the flag** does it with one: none stays for a flag
 * or because an agent still looks at it, and each flag stands open in its page.
 *
 * A change that the agent proposed for a page that exists goes into its text, as its **Accept** does it, and `undo` takes it out again.
 *
 * `undo` takes back what the press made, for a day: each page that nobody touched since goes for good and waits again where it was; the others
 * stay (`stays`, with why). Only who pressed may undo it, or see it at all: for everybody else it is 404.
 *
 * Switch `specs.full_depth`: while off all four answer 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AGENT_CHAT_DOCUMENT_TYPES, AgentChatApplied } from './specs-agent-chat.ts'
import { FINDING_KINDS } from './specs-comments.ts'

export const PAGE_TAKE_LIMITS = {
  /** Pages with one press. */
  pages: 1_000,
  /** How long it can be taken back. */
  undoHours: 24,
} as const

const Count = z.number().int().min(0)
const ProposalId = z.string().regex(/^p[0-9]{1,2}$/)

/** `undoing`: it is being taken back. `undone`: it was, but for the pages that stay. */
export const PAGE_TAKE_STATES = ['working', 'done', 'undoing', 'undone'] as const
export type PageTakeState = (typeof PAGE_TAKE_STATES)[number]

/** `back`: it was taken back and waits again. `stays`: it could not be, for the reasons in `stays`. */
export const TAKEN_PAGE_STATES = ['waiting', 'taken', 'flagged', 'failed', 'back', 'stays'] as const
export type TakenPageState = (typeof TAKEN_PAGE_STATES)[number]

/**
 * Why a page, or a change of one, is not taken back. `text`: its text, its name or its place was changed. `comment`: somebody wrote a comment, or answered one. `work`: a
 * work item, a test or a run belongs to it. `under`: a page under it stays. `deleted`: somebody deleted it. `used`: something else of the project
 * uses it.
 */
export const PAGE_STAYS_REASONS = ['text', 'comment', 'work', 'under', 'deleted', 'used'] as const
export type PageStaysReason = (typeof PAGE_STAYS_REASONS)[number]

export const PageTakePage = z.strictObject({
  messageId: Id.nullable(),
  proposalId: z.string().max(4),
  documentType: z.enum(AGENT_CHAT_DOCUMENT_TYPES),
  title: z.string().max(200),
  /** A page that existed was changed; it was not made. */
  isChange: z.boolean(),
  state: z.enum(TAKEN_PAGE_STATES),
  /** Of `failed`: the refusal, as the page's own **Take over** answers it, with those of its details that say what to do. */
  problem: z.strictObject({ code: z.string().max(60), details: z.strictObject({ reason: z.string().max(60).optional(), limit: z.string().max(60).optional(), max: z.number().optional() }) }).nullable(),
  /** Of `flagged`: what the page got since the list was read. */
  flag: z.strictObject({ kind: z.enum(FINDING_KINDS), text: z.string().max(400) }).nullable(),
  /** Where it is, while it is there. */
  created: AgentChatApplied.shape.created.unwrap().nullable(),
  stays: z.array(z.enum(PAGE_STAYS_REASONS)).max(PAGE_STAYS_REASONS.length),
})
export type PageTakePage = z.infer<typeof PageTakePage>

export const PageTake = z.strictObject({
  id: Id,
  projectId: Id,
  state: z.enum(PAGE_TAKE_STATES),
  /**
   * When the server last got on with it: of two answers the one with the later change says how it stands, whichever came last. An answer that was
   * read before a press can arrive after the answer of the press.
   */
  changedAt: Timestamp.optional(),
  /** When this was read: of two answers with the same change the later one. */
  readAt: Timestamp,
  startedAt: Timestamp,
  doneAt: Timestamp.nullable(),
  /** Until when **Undo** works; null once it does not. */
  undoUntil: Timestamp.nullable(),
  counts: z.strictObject({ waiting: Count, taken: Count, flagged: Count, failed: Count, back: Count, stays: Count }),
  /** What the pages that are there hold: criteria, design pages, and files of the code that they rest on. */
  holds: z.strictObject({ criteria: Count, designs: Count, files: Count }),
  /** In the order in which they are made. */
  pages: z.array(PageTakePage).max(PAGE_TAKE_LIMITS.pages),
})
export type PageTake = z.infer<typeof PageTake>

export const CreatePageTakeBody = z.strictObject({
  /** Where the person pressed: a chat, one answer of it, a long run, or the pages that were sent to them. */
  of: z.union([z.strictObject({ chatId: Id, messageId: Id.optional() }), z.strictObject({ runId: Id }), z.strictObject({ sent: z.literal(true) })]),
  pages: z
    .array(z.strictObject({ messageId: Id, proposalId: ProposalId }))
    .min(1)
    .max(PAGE_TAKE_LIMITS.pages),
  /** The person saw that these pages have flags, and takes them along. */
  withFlags: z.boolean().optional(),
})
export type CreatePageTakeBody = z.infer<typeof CreatePageTakeBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const TakeParams = ProjectParams.extend({ takeId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PAGE_TAKE_ROUTES = {
  'specs.pageTakes.create': defineRoute({
    id: 'specs.pageTakes.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/page-takes',
    params: ProjectParams,
    body: CreatePageTakeBody,
    response: PageTake,
    ...session,
    idempotency: 'supported',
    maxBodyBytes: 256 * 1024,
  }),
  'specs.pageTakes.get': defineRoute({
    id: 'specs.pageTakes.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/page-takes/:takeId',
    params: TakeParams,
    response: PageTake,
    ...session,
  }),
  'specs.pageTakes.again': defineRoute({
    id: 'specs.pageTakes.again',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/page-takes/:takeId/again',
    params: TakeParams,
    response: PageTake,
    ...session,
    idempotency: 'supported',
    maxBodyBytes: 1024,
  }),
  'specs.pageTakes.undo': defineRoute({
    id: 'specs.pageTakes.undo',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/page-takes/:takeId/undo',
    params: TakeParams,
    response: PageTake,
    ...session,
    idempotency: 'supported',
    maxBodyBytes: 1024,
  }),
} as const
