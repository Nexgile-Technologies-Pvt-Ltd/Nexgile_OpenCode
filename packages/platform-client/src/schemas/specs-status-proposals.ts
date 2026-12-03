/**
 * Status proposals (SAG-08): a `check_against_code` agent job found these work items done (or partly done) in the code
 * at a commit. Nothing changes a work item until a person accepts its proposal; accepting moves the item to SPC-10's
 * Done with the version it had when the job started and adds a comment naming the job and the commit.
 *
 * GET    /api/v1/orgs/:orgId/agent-jobs/:jobId/status-proposals              specs.statusProposals.list       specs.project.view
 * POST   /api/v1/orgs/:orgId/status-proposals/:proposalId/accept             specs.statusProposals.accept     specs.workItem.write
 * POST   /api/v1/orgs/:orgId/status-proposals/:proposalId/reject             specs.statusProposals.reject     specs.workItem.write
 * POST   /api/v1/orgs/:orgId/agent-jobs/:jobId/status-proposals/accept-all   specs.statusProposals.acceptAll  specs.workItem.write
 *
 * A proposal is `stale` when its work item changed since the job started (accepting it answers 409 `stale`); a
 * `partial` one is shown and never accepted. Accepting an accepted proposal answers it unchanged.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const STATUS_PROPOSAL_STATES = ['open', 'accepted', 'rejected', 'stale'] as const
export type StatusProposalState = (typeof STATUS_PROPOSAL_STATES)[number]

export const STATUS_PROPOSAL_VERDICTS = ['done', 'partial'] as const
export type StatusProposalVerdict = (typeof STATUS_PROPOSAL_VERDICTS)[number]

export const WorkItemStatusProposal = z.strictObject({
  id: Id,
  jobId: Id,
  workItemId: Id,
  /** The item's key (`NEX-12`) and title now. */
  workItemKey: z.string().max(64),
  workItemTitle: z.string().max(1000),
  /** The item's status now. */
  workItemStatus: z.string().max(40),
  /** SPC-10's version of the item when the job started. */
  itemVersion: z.number().int().min(1),
  proposedStatus: z.literal('done'),
  verdict: z.enum(STATUS_PROPOSAL_VERDICTS),
  /** The agent's words about the code, masked and at most 500 characters. */
  evidence: z.string().max(500).nullable(),
  baseCommit: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
  /** `stale` also when the proposal is open and the item changed since the job started. */
  state: z.enum(STATUS_PROPOSAL_STATES),
  decidedBy: Id.nullable(),
  decidedByName: z.string().max(200).nullable(),
  decidedAt: Timestamp.nullable(),
  createdAt: Timestamp,
})
export type WorkItemStatusProposal = z.infer<typeof WorkItemStatusProposal>

export const StatusProposalList = z.strictObject({ proposals: z.array(WorkItemStatusProposal).max(100) })
export const StatusProposalAnswer = z.strictObject({ proposal: WorkItemStatusProposal })
export const AcceptAllStatusProposalsAnswer = z.strictObject({
  /** How many this call accepted (partial, stale, decided and failed ones are left as they are). */
  accepted: z.number().int().min(0),
  proposals: z.array(WorkItemStatusProposal).max(100),
})

const JobParams = z.strictObject({ orgId: Id, jobId: Id })
const ProposalParams = z.strictObject({ orgId: Id, proposalId: Id })

export const SPECS_STATUS_PROPOSAL_ROUTES = {
  'specs.statusProposals.list': defineRoute({
    id: 'specs.statusProposals.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-jobs/:jobId/status-proposals',
    params: JobParams,
    response: StatusProposalList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.statusProposals.accept': defineRoute({
    id: 'specs.statusProposals.accept',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/status-proposals/:proposalId/accept',
    params: ProposalParams,
    response: StatusProposalAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.statusProposals.reject': defineRoute({
    id: 'specs.statusProposals.reject',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/status-proposals/:proposalId/reject',
    params: ProposalParams,
    response: StatusProposalAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.statusProposals.acceptAll': defineRoute({
    id: 'specs.statusProposals.acceptAll',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-jobs/:jobId/status-proposals/accept-all',
    params: JobParams,
    response: AcceptAllStatusProposalsAnswer,
    auth: 'session',
    scope: 'org',
  }),
} as const
