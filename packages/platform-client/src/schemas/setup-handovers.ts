/**
 * Handing over one step of an organisation's setup to a colleague (docs/cloud/setup.md): the company sign-in to IT, the
 * Git host to whoever looks after it, the limits and policies to whoever decides on them. The colleague gets an email with
 * a link that opens this step and nothing else of the organisation, for 7 days. They need not be a member.
 *
 * For whoever may do the step (`org.sso.manage`, `git.installation.manage`, `org.update`):
 * POST   /api/v1/orgs/:orgId/setup/handovers               orgs.setup.handovers.create
 * DELETE /api/v1/orgs/:orgId/setup/handovers/:handoverId   orgs.setup.handovers.revoke
 * (`orgs.setup.get` lists them.)
 *
 * For the colleague, signed in with the address it was sent to:
 * POST   /api/v1/setup-handovers/lookup                    setupHandovers.lookup
 * POST   /api/v1/setup-handovers/accept                    setupHandovers.accept
 * GET    /api/v1/me/setup-handovers                        setupHandovers.mine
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

/** A step somebody has now. `acceptedAt`: since when they have it open; null until they follow the link. */
export const SetupHandover = z.strictObject({
  id: Id,
  step: SetupHandoverStep,
  email: z.string().max(320),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  acceptedAt: Timestamp.nullable(),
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
  'setupHandovers.accept': defineRoute({ id: 'setupHandovers.accept', method: 'POST', path: '/api/v1/setup-handovers/accept', body: TokenBody, response: MySetupHandover, ...own }),
  'setupHandovers.mine': defineRoute({ id: 'setupHandovers.mine', method: 'GET', path: '/api/v1/me/setup-handovers', response: MySetupHandovers, ...own }),
} as const
