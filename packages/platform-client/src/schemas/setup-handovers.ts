/**
 * Handing over one step of an organisation's setup to a colleague (docs/cloud/setup.md): the company sign-in to IT, the
 * Git host to whoever looks after it, the limits and policies to whoever decides on them. The colleague gets an email with
 * a link that opens this step and nothing else of the organisation, for 7 days. They need not be a member. Up to five have
 * one step at the same time (the company sign-in is often two teams' work), each with a link and days of their own.
 *
 * For whoever may do the step (`org.sso.manage`, `git.installation.manage`, `org.update`):
 * POST   /api/v1/orgs/:orgId/setup/handovers               orgs.setup.handovers.create
 * POST   /api/v1/orgs/:orgId/setup/handovers/:handoverId/extend   orgs.setup.handovers.extend
 * DELETE /api/v1/orgs/:orgId/setup/handovers/:handoverId   orgs.setup.handovers.revoke
 * (`orgs.setup.get` lists them.)
 *
 * For the colleague, signed in with the address it was sent to:
 * POST   /api/v1/setup-handovers/lookup                    setupHandovers.lookup
 * POST   /api/v1/setup-handovers/accept                    setupHandovers.accept
 * GET    /api/v1/me/setup-handovers                        setupHandovers.mine
 * POST   /api/v1/me/setup-handovers/:handoverId/finish     setupHandovers.finish
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Email, Id, Timestamp } from './common.ts'

/** The steps that can be handed over: `sign_in` (company sign-in), `git` (Git host), `limits` (limits and policies). */
export const SETUP_HANDOVER_STEPS = ['sign_in', 'git', 'limits'] as const
export const SetupHandoverStep = z.enum(SETUP_HANDOVER_STEPS)
export type SetupHandoverStepName = z.infer<typeof SetupHandoverStep>

/** How long the link and what it opens work. */
export const SETUP_HANDOVER_DAYS = 7
/** How many colleagues have one step at the same time. */
export const SETUP_HANDOVER_COLLEAGUES = 5
/** The colleague and whoever asked are told this many days before the end, while the step is not done. */
export const SETUP_HANDOVER_TOLD_DAYS = 2
/** How long a step that ended, or that the colleague finished, stays on the page, for 7 days more or as a note of what was done. */
export const SETUP_HANDOVER_KEPT_DAYS = 7
export const SETUP_HANDOVER_NOTE_MAX = 500
/** The most that the setup lists: those that are open first. */
export const SETUP_HANDOVERS_SHOWN = 60

/**
 * A step somebody has, or had until a few days ago. `acceptedAt`: since when they have it open; null until they follow the
 * link. `expiresAt`: over when it has passed. `finishedAt`: the colleague said that they are done, which ended it at that
 * moment, with their `note` if they wrote one.
 */
export const SetupHandover = z.strictObject({
  id: Id,
  step: SetupHandoverStep,
  email: z.string().max(320),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  acceptedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  note: z.string().max(SETUP_HANDOVER_NOTE_MAX).nullable(),
  /** Nobody opened the link yet, and its newest email did not go out, or came back. */
  notArrived: z.literal(true).optional(),
})
export type SetupHandover = z.infer<typeof SetupHandover>

export const CreateSetupHandoverBody = z.strictObject({ step: SetupHandoverStep, email: Email })

/** `url`: the link, shown once to whoever made it. `emailed`: false when no email goes to this address now. */
export const CreatedSetupHandover = z.strictObject({ handover: SetupHandover, url: z.url().max(2048), emailed: z.boolean() })

const TokenBody = z.strictObject({ token: z.string().min(1).max(200) })

const Org = { orgId: Id, slug: z.string().max(100), orgName: z.string().max(200) }

/** What the link is about. `emailMatches`: the signed-in person confirmed the address it was sent to. */
export const SetupHandoverLookup = z.strictObject({
  orgName: Org.orgName,
  step: SetupHandoverStep,
  askedBy: z.string().max(200).nullable(),
  expiresAt: Timestamp,
  emailMatches: z.boolean(),
})

/** A step handed over to the signed-in person, open now. */
export const MySetupHandover = z.strictObject({ id: Id, ...Org, step: SetupHandoverStep, askedBy: z.string().max(200).nullable(), expiresAt: Timestamp })
export type MySetupHandover = z.infer<typeof MySetupHandover>

export const MySetupHandovers = z.strictObject({ items: z.array(MySetupHandover).max(200) })

/** `note`: a word for whoever asked, such as what is still missing. */
export const FinishSetupHandoverBody = z.strictObject({ note: z.string().trim().max(SETUP_HANDOVER_NOTE_MAX).nullable() })

const session = { auth: 'session', scope: 'org' } as const
const own = { auth: 'session', scope: 'user' } as const
const HANDOVERS = '/api/v1/orgs/:orgId/setup/handovers'

export const SETUP_HANDOVER_ROUTES = {
  'orgs.setup.handovers.create': defineRoute({
    id: 'orgs.setup.handovers.create',
    method: 'POST',
    path: HANDOVERS,
    params: z.strictObject({ orgId: Id }),
    body: CreateSetupHandoverBody,
    response: CreatedSetupHandover,
    status: 201,
    idempotency: { refuse: 'the answer holds the link, which is shown once and stored only as a hash' },
    ...session,
  }),
  /** 7 days from now, also for a step that ended or was finished in the last days: a new link and a new email, as when it was handed over. */
  'orgs.setup.handovers.extend': defineRoute({
    id: 'orgs.setup.handovers.extend',
    method: 'POST',
    path: `${HANDOVERS}/:handoverId/extend`,
    params: z.strictObject({ orgId: Id, handoverId: Id }),
    response: CreatedSetupHandover,
    idempotency: { refuse: 'the answer holds the link, which is shown once and stored only as a hash' },
    ...session,
  }),
  'orgs.setup.handovers.revoke': defineRoute({
    id: 'orgs.setup.handovers.revoke',
    method: 'DELETE',
    path: `${HANDOVERS}/:handoverId`,
    params: z.strictObject({ orgId: Id, handoverId: Id }),
    response: z.undefined(),
    status: 204,
    ...session,
  }),
  'setupHandovers.lookup': defineRoute({ id: 'setupHandovers.lookup', method: 'POST', path: '/api/v1/setup-handovers/lookup', body: TokenBody, response: SetupHandoverLookup, ...own }),
  'setupHandovers.accept': defineRoute({ id: 'setupHandovers.accept', method: 'POST', path: '/api/v1/setup-handovers/accept', body: TokenBody, response: MySetupHandover, ...own, idempotency: 'supported' }),
  'setupHandovers.mine': defineRoute({ id: 'setupHandovers.mine', method: 'GET', path: '/api/v1/me/setup-handovers', response: MySetupHandovers, ...own }),
  /** "I'm done": their access to the step ends, and whoever asked is told. */
  'setupHandovers.finish': defineRoute({
    id: 'setupHandovers.finish',
    method: 'POST',
    path: '/api/v1/me/setup-handovers/:handoverId/finish',
    params: z.strictObject({ handoverId: Id }),
    body: FinishSetupHandoverBody,
    response: z.undefined(),
    status: 204,
    ...own,
    idempotency: 'supported',
  }),
} as const
