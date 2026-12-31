/**
 * "Write it for me" (MCH-4, docs/cloud/environments.md): an agent reads a repository, writes the description of its environment, tries it in builds and
 * opens a pull request with what went well. Behind `cloud.environments`.
 *
 * POST   /api/v1/orgs/:orgId/environment-proposals                       environments.proposals.create   environment.manage
 * GET    /api/v1/orgs/:orgId/environment-proposals                       environments.proposals.list     environment.manage
 * GET    /api/v1/orgs/:orgId/environment-proposals/:proposalId           environments.proposals.get      environment.manage
 * POST   /api/v1/orgs/:orgId/environment-proposals/:proposalId/stop      environments.proposals.stop     environment.manage
 * DELETE /api/v1/orgs/:orgId/environment-proposals/:proposalId           environments.proposals.delete   environment.manage
 *
 * What it reads, writes and hears from the builds is code of the repository: only who looks after environments and may open the repository sees any
 * of it. A person merges the pull request, never the agent.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ENVIRONMENT_BUILD_FAILURES, ENVIRONMENTS_LIMITS, EnvironmentBuildView, EnvironmentFolder, EnvironmentPerson, EnvironmentRepository } from './environments.ts'
import { PLAIN_RESOURCE_CLASS_NAMES, TimeZone } from './workspaces.ts'

export const ENVIRONMENT_PROPOSAL_LIMITS = Object.freeze({
  /** Builds of one proposal, and questions to the model. */
  tries: 4,
  questions: 8,
  /** What the model may cost for one. */
  usd: 2,
  /** Of an organisation, at the same time and in 24 hours. */
  active: 3,
  perDay: 30,
  /** Of the list; the newest ones. */
  listed: 50,
  /** Days for which one stays that is over, and whose pull request is not open any more. */
  keptDays: 30,
})

/** `writing`: the model reads and writes. `building`: the text is tried on a machine. `opening`: it went well, and the pull request is opened. Then its end. */
export const ENVIRONMENT_PROPOSAL_STATES = ['writing', 'building', 'opening', 'proposed', 'failed', 'stopped'] as const
export type EnvironmentProposalState = (typeof ENVIRONMENT_PROPOSAL_STATES)[number]
export const isActiveProposal = (state: EnvironmentProposalState): boolean => state === 'writing' || state === 'building' || state === 'opening'

export const ENVIRONMENT_PROPOSAL_FAILURES = [
  /** The organisation has no AI connection that this service can ask. */
  'no_model',
  /** The provider did not answer, refused the key, or has no credit left. */
  'model',
  /** A budget of the organisation or of the person is used up. */
  'budget',
  /** It cost as much as one may, and there is still nothing that works. */
  'cost',
  /** What the model answered could not be used, also not when it was told why. */
  'answer',
  /** The code needs nothing that has to be installed, or its description says it already. */
  'nothing',
  /** Something has to come from addresses that the network rules do not allow (`hosts`). */
  'hosts',
  /** Every try ended with a failed build. */
  'tries',
  /** The builds cannot run, whatever the description says. */
  'build',
  /** The repository cannot be read. */
  'repository',
  /** It went well, and the pull request could not be opened. */
  'pull_request',
  'internal',
] as const
export type EnvironmentProposalFailure = (typeof ENVIRONMENT_PROPOSAL_FAILURES)[number]

const Text = z.string().max(65_536)

export const EnvironmentProposalTry = z.strictObject({
  number: z.number().int(),
  text: Text,
  /** What the model says it changed since the one before. */
  changed: z.string().max(400).nullable(),
  result: z.enum(['building', 'good', 'failed', 'stopped']),
  failure: z.enum(ENVIRONMENT_BUILD_FAILURES).nullable(),
  message: z.string().max(2_000).nullable(),
  seconds: z.number().int().nullable(),
})
export type EnvironmentProposalTry = z.infer<typeof EnvironmentProposalTry>

export const EnvironmentProposalView = z.strictObject({
  id: Id,
  repository: EnvironmentRepository,
  folder: z.string().max(ENVIRONMENTS_LIMITS.folderChars),
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES),
  state: z.enum(ENVIRONMENT_PROPOSAL_STATES),
  /** Somebody asked for its end, and it is not there yet. */
  stopping: z.boolean(),
  /** The model or the Git host did not answer: when it is asked again. */
  waitsUntil: Timestamp.nullable(),
  /** The hidden environment whose builds are the tries: `environments.builds.log` and `.get` answer for it. */
  environmentId: Id.nullable(),
  /** The build of the newest try. */
  build: EnvironmentBuildView.nullable(),
  tries: z.array(EnvironmentProposalTry).max(ENVIRONMENT_PROPOSAL_LIMITS.tries),
  /** The newest text, and why it says what it says. */
  text: Text.nullable(),
  reasons: z.array(z.string().max(400)).max(10),
  failure: z.enum(ENVIRONMENT_PROPOSAL_FAILURES).nullable(),
  message: z.string().max(2_000).nullable(),
  /** Addresses that have to be allowed first. */
  hosts: z.array(z.string().max(260)).max(20),
  model: z.string().max(200).nullable(),
  questions: z.number().int(),
  usd: z.number(),
  pullRequest: z.strictObject({ number: z.number().int(), url: z.string().max(2_000), state: z.enum(['open', 'merged', 'closed']) }).nullable(),
  /** The environment that came of it once the pull request was merged. */
  addedId: Id.nullable(),
  askedBy: EnvironmentPerson.nullable(),
  askedAt: Timestamp,
  endedAt: Timestamp.nullable(),
})
export type EnvironmentProposalView = z.infer<typeof EnvironmentProposalView>

export const EnvironmentProposalAnswer = z.strictObject({ proposal: EnvironmentProposalView })
export const EnvironmentProposalsAnswer = z.strictObject({
  items: z.array(EnvironmentProposalView).max(ENVIRONMENT_PROPOSAL_LIMITS.listed),
  /** There is a model that can be asked. */
  hasModel: z.boolean(),
})

export const CreateEnvironmentProposalBody = z.strictObject({
  repositoryId: Id,
  folder: EnvironmentFolder.optional(),
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES).default('medium'),
  timeZone: TimeZone.prefault('UTC'),
})
export type CreateEnvironmentProposalBody = z.input<typeof CreateEnvironmentProposalBody>

const OrgParams = z.strictObject({ orgId: Id })
const ProposalParams = z.strictObject({ orgId: Id, proposalId: Id })
const base = { auth: 'session_or_token', scope: 'org' } as const
const ALL = '/api/v1/orgs/:orgId/environment-proposals'
const ONE = `${ALL}/:proposalId` as const

export const ENVIRONMENT_PROPOSAL_ROUTES = {
  'environments.proposals.create': defineRoute({
    id: 'environments.proposals.create', method: 'POST', path: ALL, params: OrgParams, body: CreateEnvironmentProposalBody, response: EnvironmentProposalAnswer, status: 201, idempotency: 'supported',
    scopes: ['workspaces:write'], ...base,
  }),
  'environments.proposals.list': defineRoute({ id: 'environments.proposals.list', method: 'GET', path: ALL, params: OrgParams, response: EnvironmentProposalsAnswer, scopes: ['workspaces:write'], ...base }),
  'environments.proposals.get': defineRoute({ id: 'environments.proposals.get', method: 'GET', path: ONE, params: ProposalParams, response: EnvironmentProposalAnswer, scopes: ['workspaces:write'], ...base }),
  'environments.proposals.stop': defineRoute({ id: 'environments.proposals.stop', method: 'POST', path: `${ONE}/stop`, params: ProposalParams, response: EnvironmentProposalAnswer, scopes: ['workspaces:write'], ...base }),
  'environments.proposals.delete': defineRoute({ id: 'environments.proposals.delete', method: 'DELETE', path: ONE, params: ProposalParams, response: z.undefined(), status: 204, scopes: ['workspaces:write'], ...base }),
} as const
