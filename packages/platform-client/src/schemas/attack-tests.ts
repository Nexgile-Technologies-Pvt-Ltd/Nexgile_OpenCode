/**
 * Attack tests on a running app in Cowork (SCN-6, docs/cloud/attack-tests.md): a test that tries a weakness against a
 * running system that the organisation owns, to show whether it can really be used. It never touches a system that is
 * not the customer's: the target is an address in a test environment (`.test`), the organisation proves it owns it,
 * and an owner accepts an agreement with a fresh sign-in before anything runs. The run goes through a gateway of its
 * own that lets only the agreed addresses through and counts the pace, and **Stop now** closes it within a second.
 * What it can show goes into the list of security findings (code-findings.ts), with a report and a test that fails
 * until the hole is repaired.
 *
 * GET    /api/v1/orgs/:orgId/attack-tests/targets                         attackTests.targets.list     security.read
 * POST   /api/v1/orgs/:orgId/attack-tests/targets                         attackTests.targets.add      security.manage
 * GET    /api/v1/orgs/:orgId/attack-tests/targets/:targetId               attackTests.targets.get      security.read
 * DELETE /api/v1/orgs/:orgId/attack-tests/targets/:targetId               attackTests.targets.remove   security.manage
 * POST   /api/v1/orgs/:orgId/attack-tests/targets/:targetId/verify        attackTests.targets.verify   security.manage
 * PUT    /api/v1/orgs/:orgId/attack-tests/targets/:targetId/repository    attackTests.targets.place    security.manage
 * GET    /api/v1/orgs/:orgId/attack-tests/targets/:targetId/agreement     attackTests.agreement.get    security.read
 * PUT    /api/v1/orgs/:orgId/attack-tests/targets/:targetId/agreement     attackTests.agreement.accept security.attack.agree + fresh sign-in
 * GET    /api/v1/orgs/:orgId/attack-tests                                 attackTests.list             security.read
 * POST   /api/v1/orgs/:orgId/attack-tests                                 attackTests.start            security.manage
 * GET    /api/v1/orgs/:orgId/attack-tests/:runId                          attackTests.get              security.read
 * POST   /api/v1/orgs/:orgId/attack-tests/:runId/stop                     attackTests.stop             security.write
 * GET    /api/v1/orgs/:orgId/attack-tests/:runId/requests                 attackTests.requests         security.read
 * GET    /api/v1/orgs/:orgId/attack-tests/:runId/holes                    attackTests.holes            security.read
 *
 * A target or a run that the person may not see is answered as one that is not there.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CODE_FINDING_SEVERITIES } from './code-findings.ts'
import { Id, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'

/** How the organisation proves it owns the target: a file at a fixed place, or a DNS entry. Looked at again before each run. */
export const ATTACK_TEST_PROOFS = ['file', 'dns'] as const
export type AttackTestProof = (typeof ATTACK_TEST_PROOFS)[number]

/** Whether the proof holds. `proven`: the last look found it. `lost`: it was there once and is gone now. `unproven`: never found. */
export const ATTACK_TEST_OWNERSHIP = ['unproven', 'proven', 'lost'] as const
export type AttackTestOwnership = (typeof ATTACK_TEST_OWNERSHIP)[number]

/** Why a target may not be used. For the page and the audit log. */
export const ATTACK_TEST_REFUSALS = ['not_test_tld', 'not_owned', 'cloud_metadata', 'internal_address', 'resolve_failed', 'another_owner'] as const
export type AttackTestRefusal = (typeof ATTACK_TEST_REFUSALS)[number]

/** What the run tries. Each is a small, harmless proof against the agreed addresses only. */
export const ATTACK_TEST_CHECKS = ['rights_between_accounts', 'rights_between_orgs', 'sign_in', 'injection', 'addresses', 'files', 'limits'] as const
export type AttackTestCheck = (typeof ATTACK_TEST_CHECKS)[number]

/** The state of a run. `stopping`: **Stop now** was pressed and the gateway is closing. */
export const ATTACK_TEST_STATUSES = ['queued', 'running', 'stopping', 'stopped', 'completed', 'failed'] as const
export type AttackTestStatus = (typeof ATTACK_TEST_STATUSES)[number]
export const ATTACK_TEST_OPEN: ReadonlySet<AttackTestStatus> = new Set(['queued', 'running', 'stopping'])

/** Why a run waits, stands still, or ended early. */
export const ATTACK_TEST_REASONS = [
  'runner_busy', 'runner_unavailable', 'model_unavailable', 'no_ai_connection', 'budget_ended', 'person_stopped', 'person_left',
  'switched_off', 'runner_too_old', 'proof_lost', 'window_closed', 'another_owner', 'target_down', 'limit_reached', 'too_many_requests', 'interrupted', 'internal',
] as const
export type AttackTestReason = (typeof ATTACK_TEST_REASONS)[number]

export const ATTACK_TEST_LIMITS = {
  /** US dollars that one run may cost at the least and at the most. */
  minUsd: 0.5,
  maxUsd: 200,
  /** What the page offers first. */
  usd: 10,
  /** Requests a second that the agreement may allow at the most: a gateway counts the pace and holds it. */
  maxRatePerSecond: 20,
  ratePerSecond: 5,
  /** Addresses one agreement may name. */
  addresses: 20,
  perPage: 100,
  /** Holes that one run tries again after a repair. */
  recheckAtOnce: 50,
  /** How old a sign-in may be, in seconds, to accept an agreement (a fresh sign-in). */
  acceptAuthAgeSeconds: 15 * 60,
} as const

/** A day of the week the run may happen, 0 Sunday through 6 Saturday. */
export const Weekday = z.number().int().min(0).max(6)
/** A whole hour of the day, 0 through 23. */
const Hour = z.number().int().min(0).max(23)
const Count = z.number().int().min(0)

/** A hostname in a test environment. It must end in `.test`; the service proves ownership and refuses other kinds. */
export const TargetAddress = z.string().min(1).max(253)

/** When the run may happen: the days, the hours of the day `[from, to)`, and the time zone they are read in. */
export const AttackTestWindow = z.strictObject({
  days: z.array(Weekday).min(1).max(7),
  fromHour: Hour,
  toHour: Hour,
  timeZone: z.string().min(1).max(64),
})
export type AttackTestWindow = z.infer<typeof AttackTestWindow>

export const AttackTestTarget = z.strictObject({
  id: Id,
  address: TargetAddress,
  proof: z.enum(ATTACK_TEST_PROOFS),
  /** The place the organisation puts the token: the path of the file, or the name of the DNS entry. */
  proofAt: z.string().max(512),
  ownership: z.enum(ATTACK_TEST_OWNERSHIP),
  /** Why it is refused, when it is. */
  refusal: z.enum(ATTACK_TEST_REFUSALS).nullable(),
  checkedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  createdBy: Id.nullable(),
  hasAgreement: z.boolean(),
  /** What the app at this address is built from: what a run shows becomes a finding of it. Null: none, or `isRepositoryHidden`. */
  repository: z.strictObject({ id: Id, fullName: z.string().max(500) }).nullable(),
  /** There is one, but this person may not open it, or it is not connected any more. */
  isRepositoryHidden: z.boolean(),
})
export type AttackTestTarget = z.infer<typeof AttackTestTarget>

/** The token the organisation must place to prove ownership, with the exact place to put it. Shown after a target is added. */
export const AttackTestProofDetail = z.strictObject({
  proof: z.enum(ATTACK_TEST_PROOFS),
  proofAt: z.string().max(512),
  token: z.string().max(200),
})
export type AttackTestProofDetail = z.infer<typeof AttackTestProofDetail>

export const AttackTestAgreement = z.strictObject({
  targetId: Id,
  /** The hosts the run may reach. The target's own address is always one of them. */
  addresses: z.array(TargetAddress).min(1).max(ATTACK_TEST_LIMITS.addresses),
  window: AttackTestWindow,
  ratePerSecond: z.number().int().min(1).max(ATTACK_TEST_LIMITS.maxRatePerSecond),
  /** The test accounts the run signs in with (emails that end in `.test`). */
  accounts: z.array(z.string().max(320)).min(1).max(10),
  /** Whom to call if something goes wrong. Free text, shown in the report. */
  contact: z.string().max(500),
  version: Count,
  acceptedBy: Id.nullable(),
  /** Their name. Null: they are gone, or have none. */
  acceptedByName: z.string().max(200).nullable().optional(),
  acceptedAt: Timestamp.nullable(),
})
export type AttackTestAgreement = z.infer<typeof AttackTestAgreement>

/** The name of a host and nothing else: no `https://`, no port and no path. That it ends in `.test` is looked at with its proof. */
const HostName = TargetAddress.regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i, 'must be the name of a host, like shop.example.test')
const AgreedWindow = z
  .strictObject({ ...AttackTestWindow.shape, timeZone: TimeZone })
  .refine(({ fromHour, toHour }) => fromHour !== toHour, { path: ['toHour'], message: 'must be another hour than the first' })
export const AcceptAgreementBody = z.strictObject({
  addresses: z.array(HostName).min(1).max(ATTACK_TEST_LIMITS.addresses),
  window: AgreedWindow,
  ratePerSecond: z.number().int().min(1).max(ATTACK_TEST_LIMITS.maxRatePerSecond),
  /** An account of a real person is never one of them. */
  accounts: z.array(z.string().max(320).regex(/^[^\s@]+@(?:[a-z0-9-]+\.)+test$/i, 'must be an address that ends in .test')).min(1).max(10),
  /**
   * A sign-in credential per account, keyed by its `.test` email, so a run can sign in as it and prove rights between two accounts. Write-only: it is never
   * returned, is handed to the model only as a placeholder, and is kept out of every log, result and record. Leave it out to keep the stored credentials; send
   * `{}` to clear them. Each key must be one of `accounts`.
   */
  secrets: z.record(z.string().max(320).regex(/^[^\s@]+@(?:[a-z0-9-]+\.)+test$/i, 'must be an address that ends in .test'), z.string().min(1).max(1024)).optional(),
  contact: z.string().trim().min(1).max(500),
  version: Count,
})

export const AddTargetBody = z.strictObject({ address: HostName, proof: z.enum(ATTACK_TEST_PROOFS), repositoryId: Id.nullable().optional() })
export const PlaceTargetBody = z.strictObject({ repositoryId: Id.nullable() })

/** What the run spent. `usd` is null when nobody entered what the model costs. */
export const AttackTestSpent = z.strictObject({ calls: Count, tokensIn: Count, tokensOut: Count, usd: z.number().min(0).nullable() })

export const AttackTestCounts = z.strictObject({
  requests: Count,
  refused: Count,
  findings: Count,
  trapsTouched: Count,
})

export const AttackTestRow = z.strictObject({
  id: Id,
  targetId: Id,
  address: TargetAddress,
  status: z.enum(ATTACK_TEST_STATUSES),
  reason: z.enum(ATTACK_TEST_REASONS).nullable(),
  checks: z.array(z.enum(ATTACK_TEST_CHECKS)),
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  counts: AttackTestCounts,
  createdAt: Timestamp,
  createdBy: Id.nullable(),
})
export type AttackTestRow = z.infer<typeof AttackTestRow>

export const AttackTest = z.strictObject({
  ...AttackTestRow.shape,
  spent: AttackTestSpent,
  threadId: Id.nullable(),
  /** The report for people who decide, when the run has written one. Markdown. */
  report: z.string().max(100_000).nullable(),
  stoppedBy: Id.nullable(),
  limitUsd: z.number().min(ATTACK_TEST_LIMITS.minUsd).max(ATTACK_TEST_LIMITS.maxUsd),
})
export type AttackTest = z.infer<typeof AttackTest>

/** One request the gateway saw, with the time and the purpose. The whole list can be downloaded. */
export const AttackTestRequest = z.strictObject({
  at: Timestamp,
  method: z.string().max(16),
  host: z.string().max(253),
  path: z.string().max(2048),
  /** Why the step was made, in the agent's words. */
  purpose: z.string().max(500),
  allowed: z.boolean(),
  /** Why it was refused, when it was (for example an address not in the agreement). */
  refused: z.string().max(200).nullable(),
  status: z.number().int().nullable(),
})
export type AttackTestRequest = z.infer<typeof AttackTestRequest>

/** A weakness that the run got in by, with the request that shows it. */
export const AttackTestHole = z.strictObject({
  id: Id,
  check: z.enum(ATTACK_TEST_CHECKS),
  severity: z.enum(CODE_FINDING_SEVERITIES),
  title: z.string().max(300),
  detail: z.string().max(5_000),
  foundAt: Timestamp,
  request: AttackTestRequest.nullable(),
  /** The finding in the list, when the target has a repository that this person may open. */
  findingId: Id.nullable(),
})
export type AttackTestHole = z.infer<typeof AttackTestHole>

export const AttackTestsQuery = z.strictObject({
  /** Part of an address. */
  q: z.string().max(253).optional(),
  status: z.enum(ATTACK_TEST_STATUSES).optional(),
  targetId: Id.optional(),
  cursor: z.string().min(1).max(512).optional(),
})
export const AttackTestsPage = z.strictObject({ items: z.array(AttackTestRow).max(ATTACK_TEST_LIMITS.perPage), nextCursor: z.string().min(1).max(512).nullable() })

export const StartAttackTestBody = z.strictObject({
  targetId: Id,
  checks: z.array(z.enum(ATTACK_TEST_CHECKS)).min(1).max(ATTACK_TEST_CHECKS.length),
  limitUsd: z.number().min(ATTACK_TEST_LIMITS.minUsd).max(ATTACK_TEST_LIMITS.maxUsd),
})

export const RecheckBody = z.strictObject({ runId: Id, holeIds: z.array(Id).min(1).max(ATTACK_TEST_LIMITS.recheckAtOnce) })

export const AttackTestRequestsQuery = z.strictObject({ cursor: z.string().min(1).max(512).optional() })
export const AttackTestRequestsPage = z.strictObject({ items: z.array(AttackTestRequest).max(1_000), nextCursor: z.string().min(1).max(512).nullable() })

const OrgParams = z.strictObject({ orgId: Id })
const TargetParams = z.strictObject({ orgId: Id, targetId: Id })
const RunParams = z.strictObject({ orgId: Id, runId: Id })
const PATH = '/api/v1/orgs/:orgId/attack-tests'
const read = { auth: 'session_or_token', scopes: ['security:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['security:write'], scope: 'org' } as const
/** What lets an attack begin is done by a person who is signed in, never with a token. */
const manage = { auth: 'session', scope: 'org' } as const

export const ATTACK_TEST_ROUTES = {
  'attackTests.targets.list': defineRoute({ id: 'attackTests.targets.list', method: 'GET', path: `${PATH}/targets`, params: OrgParams, response: z.array(AttackTestTarget), ...read }),
  'attackTests.targets.add': defineRoute({ id: 'attackTests.targets.add', method: 'POST', path: `${PATH}/targets`, params: OrgParams, body: AddTargetBody, response: AttackTestProofDetail, status: 201, idempotency: 'supported', ...manage }),
  'attackTests.targets.get': defineRoute({ id: 'attackTests.targets.get', method: 'GET', path: `${PATH}/targets/:targetId`, params: TargetParams, response: AttackTestTarget, ...read }),
  'attackTests.targets.remove': defineRoute({ id: 'attackTests.targets.remove', method: 'DELETE', path: `${PATH}/targets/:targetId`, params: TargetParams, response: z.strictObject({ ok: z.literal(true) }), ...manage }),
  'attackTests.targets.verify': defineRoute({ id: 'attackTests.targets.verify', method: 'POST', path: `${PATH}/targets/:targetId/verify`, params: TargetParams, response: AttackTestTarget, ...manage }),
  'attackTests.targets.place': defineRoute({ id: 'attackTests.targets.place', method: 'PUT', path: `${PATH}/targets/:targetId/repository`, params: TargetParams, body: PlaceTargetBody, response: AttackTestTarget, ...manage }),
  'attackTests.agreement.get': defineRoute({ id: 'attackTests.agreement.get', method: 'GET', path: `${PATH}/targets/:targetId/agreement`, params: TargetParams, response: AttackTestAgreement.nullable(), ...read }),
  'attackTests.agreement.accept': defineRoute({ id: 'attackTests.agreement.accept', method: 'PUT', path: `${PATH}/targets/:targetId/agreement`, params: TargetParams, body: AcceptAgreementBody, response: AttackTestAgreement, auth: 'session', scope: 'org' }),
  'attackTests.list': defineRoute({ id: 'attackTests.list', method: 'GET', path: PATH, params: OrgParams, query: AttackTestsQuery, response: AttackTestsPage, ...read }),
  'attackTests.start': defineRoute({ id: 'attackTests.start', method: 'POST', path: PATH, params: OrgParams, body: StartAttackTestBody, response: AttackTest, status: 202, idempotency: 'supported', ...manage }),
  'attackTests.get': defineRoute({ id: 'attackTests.get', method: 'GET', path: `${PATH}/:runId`, params: RunParams, response: AttackTest, ...read }),
  'attackTests.stop': defineRoute({ id: 'attackTests.stop', method: 'POST', path: `${PATH}/:runId/stop`, params: RunParams, response: AttackTest, ...write }),
  'attackTests.requests': defineRoute({ id: 'attackTests.requests', method: 'GET', path: `${PATH}/:runId/requests`, params: RunParams, query: AttackTestRequestsQuery, response: AttackTestRequestsPage, ...read }),
  'attackTests.holes': defineRoute({ id: 'attackTests.holes', method: 'GET', path: `${PATH}/:runId/holes`, params: RunParams, response: z.strictObject({ items: z.array(AttackTestHole).max(1_000) }), ...read }),
  'attackTests.recheck': defineRoute({ id: 'attackTests.recheck', method: 'POST', path: `${PATH}/recheck`, params: OrgParams, body: RecheckBody, response: AttackTest, status: 202, idempotency: 'supported', ...manage }),
} as const
