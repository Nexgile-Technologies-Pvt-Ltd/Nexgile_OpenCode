/**
 * The routes that somebody may call who has one step of an organisation's setup (docs/cloud/setup.md), without being a
 * member of it: what the page of that step needs to do the step, and nothing that decides who comes in or that takes
 * something away. Each is a route of the settings pages; `inOrg()` lets them in where a membership or a role is missing.
 *
 * - `sign_in`: the domains and their records, and an identity provider up to its test. Not turning it on, not enforcing it,
 *   not a provider that exists already (its default role and the roles of its groups give people rights): an owner does that.
 * - `git`: connecting a host. Not removing a connection, and not the repositories of the organisation.
 * - `limits`: the policies on AI models, and what agents may spend, with the names of the connections they choose between.
 *
 * `test/handover-routes.integration.ts` holds the same list and calls every other organisation route as such a person.
 */
import type { RouteId, SetupHandoverStepName } from '@nexgile/platform-client'

const ROUTES_OF = {
  sign_in: ['sso.domains.list', 'sso.domains.create', 'sso.domains.verify', 'sso.providers.list', 'sso.providers.create', 'sso.providers.test'],
  git: ['git.installations.list', 'git.install', 'git.connections.create'],
  limits: ['ai.policy.get', 'ai.policy.put', 'ai.connections.list', 'ai.agentLimits.get', 'ai.agentLimits.put'],
} as const satisfies Record<SetupHandoverStepName, readonly RouteId[]>

/** Which hosts and settings the pages offer. */
const ALL_STEPS = ['flags.org'] as const satisfies readonly RouteId[]

const STEPS = Object.keys(ROUTES_OF) as SetupHandoverStepName[]

/** The steps whose holder may call each route. */
export const HANDOVER_ROUTES: ReadonlyMap<string, readonly SetupHandoverStepName[]> = new Map<string, readonly SetupHandoverStepName[]>([
  ...ALL_STEPS.map((id) => [id, STEPS] as const),
  ...STEPS.flatMap((step) => ROUTES_OF[step].map((id) => [id, [step]] as const)),
])
