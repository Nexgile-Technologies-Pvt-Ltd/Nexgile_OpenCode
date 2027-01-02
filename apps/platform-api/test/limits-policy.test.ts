/**
 * OPS-13 step 2: every route keeps the upper bound of its kind (Proposed, reviewed by the OPS-05 owner). It reads the
 * route table with each handler's rules (src/limits/catalogue.ts) and the limits handlers count themselves, and fails
 * naming the route when no rule is at least as strict as the bound. A route that needs a looser rule adds an exemption
 * with a reason in limits-exemptions.ts.
 *
 * At least as strict: a rule of `l` per `w` seconds against a bound of `L` per `W`. When `w` ≤ `W`, at most
 * `l × ⌈W / w⌉` pass in any `W`, so it must be ≤ `L`; when `w` > `W`, at most `l` pass in any `W` and fewer than `L`
 * per `W` over time, so `l` ≤ `L`. A rule counted for all callers together (`global`) keeps any per-key bound it is
 * stricter than. A route rule keyed `org` counts the API token's organisation (and a signed-in person per person), not
 * the organisation of the path, so only a count the handler keeps per organisation of the path keeps an organisation
 * bound.
 */
import { describe, expect, test } from 'bun:test'
import { ROUTES, UNSAFE_METHODS, type AnyRouteDef } from '@nexgile/platform-client'
import { z } from 'zod'
import { catalogueHandlers, HAND_COUNTED_LIMITS, routeLimits, type CountedAction, type CountedKey, type CountedLimit, type RouteLimits } from '../src/limits/catalogue.ts'
import { LIMIT_EXEMPTIONS, type LimitExemption, type PolicyBound } from './limits-exemptions.ts'

interface Bound {
  kind: PolicyBound
  text: string
  key: CountedKey
  limit: number
  windowSeconds: number
  applies(route: RouteLimits): boolean
  /** Hand-counted limits that keep it, besides the route's own rules. */
  actions: readonly CountedAction[]
}

const isExport = (id: string) => /(^|\.)exports?(\.|$)/.test(id)

/** OPS-13 step 2's table. */
export const BOUNDS: readonly Bound[] = [
  { kind: 'public', text: 'public routes, per IP: 60 per minute or stricter', key: 'ip', limit: 60, windowSeconds: 60, applies: (r) => r.auth === 'public', actions: [] },
  {
    kind: 'sign_in',
    // a company signs in from one address: `modules/identity/one-address.ts` counts the people nobody here waits for
    text: 'sign-in start of people whom no organisation waits for, per IP: 20 per minute or stricter',
    key: 'ip',
    limit: 20,
    windowSeconds: 60,
    // ADR 0013: asking for a sign-in code by email is a sign-in's start too
    applies: (r) => r.id === 'auth.signIn' || r.id === 'auth.email.start',
    actions: ['sign_in_starts'],
  },
  { kind: 'accounts', text: 'accounts created at a first sign-in of people whom no organisation waits for, per IP: 10 per hour or stricter', key: 'ip', limit: 10, windowSeconds: 3600, applies: (r) => r.id === 'auth.callback' || r.id === 'auth.email.verify', actions: ['accounts'] },
  {
    kind: 'invitations',
    text: 'invitations, per organisation without more seats of its plan: 100 per day or stricter',
    key: 'org',
    limit: 100,
    windowSeconds: 86_400,
    applies: (r) => r.id === 'orgs.invitations.create' || r.id === 'orgs.invitations.resend',
    actions: ['invitations'],
  },
  {
    kind: 'state_changing',
    text: 'state-changing routes, per person: 120 per minute or stricter',
    key: 'user',
    limit: 120,
    windowSeconds: 60,
    applies: (r) => UNSAFE_METHODS.includes(r.method) && (r.auth === 'session' || r.auth === 'session_or_token'),
    actions: [],
  },
  { kind: 'exports', text: 'data exports, per organisation: 5 per day or stricter', key: 'org', limit: 5, windowSeconds: 86_400, applies: (r) => isExport(r.id) && r.scope === 'org', actions: ['audit_exports', 'data_exports'] },
  { kind: 'exports', text: 'data exports of one person, per person: 5 per day or stricter', key: 'user', limit: 5, windowSeconds: 86_400, applies: (r) => isExport(r.id) && r.scope !== 'org', actions: ['audit_exports'] },
  { kind: 'workspace_create', text: 'workspace create, per organisation without more workspaces of its plan: 20 per hour or stricter', key: 'org', limit: 20, windowSeconds: 3600, applies: (r) => r.id === 'workspaces.create', actions: ['workspace_creates'] },
  {
    kind: 'start_or_wake',
    text: 'runner start or wake, per workspace: 30 per hour or stricter',
    key: 'workspace',
    limit: 30,
    windowSeconds: 3600,
    applies: (r) => r.id === 'workspaces.start' || r.id === 'workspaces.rpc',
    actions: ['starts_and_stops'],
  },
  { kind: 'thread_machine_start', text: "start of a thread's machine, per workspace: 120 per hour or stricter", key: 'workspace', limit: 120, windowSeconds: 3600, applies: (r) => r.id === 'threadMachines.start', actions: ['thread_machine_starts'] },
]

interface Rule {
  key: CountedKey
  limit: number
  windowSeconds: number
  fromRoute: boolean
}

export function atLeastAsStrict(rule: { limit: number; windowSeconds: number }, bound: { limit: number; windowSeconds: number }): boolean {
  if (rule.windowSeconds <= bound.windowSeconds) return rule.limit * Math.ceil(bound.windowSeconds / rule.windowSeconds) <= bound.limit
  return rule.limit <= bound.limit
}

/** So many addresses, each at its own limit, may use up what all callers of an open route share. */
const FEW_ADDRESSES = 20

function keeps(rule: Rule, bound: Bound): boolean {
  const key = rule.key === 'global' || (rule.key === bound.key && !(rule.fromRoute && rule.key === 'org'))
  return key && atLeastAsStrict(rule, bound)
}

const describeRule = (r: Rule) => `${r.key} ${r.limit} per ${r.windowSeconds} s${r.fromRoute ? '' : ' (counted by the handler)'}`

/** Every route that breaks a bound, as `<route>: <bound>; ...`; empty when the table keeps every bound. */
export function policyProblems(routes: readonly RouteLimits[], counted: readonly CountedLimit[], exemptions: readonly LimitExemption[]): string[] {
  const exempt = (route: string, kind: PolicyBound) => exemptions.some((e) => e.route === route && e.bound === kind)
  const problems: string[] = []
  for (const route of routes) {
    for (const bound of BOUNDS) {
      if (!bound.applies(route) || exempt(route.id, bound.kind)) continue
      const rules: Rule[] = [
        // a rule for some callers only does not bound the others
        ...route.rules.filter((r) => !r.callers).map((r) => ({ ...r, fromRoute: true })),
        ...counted.filter((c) => c.route === route.id && bound.actions.includes(c.action)).map((c) => ({ key: c.key, limit: c.limit, windowSeconds: c.windowSeconds, fromRoute: false })),
      ]
      if (!rules.some((r) => keeps(r, bound))) {
        problems.push(`${route.id}: ${bound.text}; its rules: ${rules.length > 0 ? rules.map(describeRule).join(', ') : route.exempt !== undefined ? `none (exempt: ${route.exempt})` : 'none'}`)
      }
    }
    // What anyone may call without a sign-in: a few computers that send nonsense must not use up what all share
    if (route.auth === 'webhook' || route.auth === 'public') {
      for (const all of route.rules.filter((r) => r.key === 'global' && !r.eachAddress)) {
        const perAddress = Math.min(...route.rules.filter((r) => r.key === 'ip').map((r) => (r.limit * all.windowSeconds) / r.windowSeconds))
        if (all.limit / perAddress < FEW_ADDRESSES) problems.push(`${route.id}: fewer than ${FEW_ADDRESSES} addresses use up its limit for all callers together, so each needs room of its own (eachAddress)`)
      }
    }
    // Webhooks (PLT-06, JSY-2, DSI-5): a limit per installation exists, and over it a delivery is answered as received and dropped.
    if (route.auth === 'webhook' && !exempt(route.id, 'webhook')) {
      const perInstallation = counted.filter((c) => c.route === route.id && c.action === 'webhook_deliveries' && c.key === 'installation')
      if (perInstallation.length === 0) problems.push(`${route.id}: webhooks need a limit per installation; it has none`)
      for (const c of perInstallation) if (!/^20[02] and dropped/.test(c.over)) problems.push(`${route.id}: an over-limit delivery must be answered 202 and dropped, not "${c.over}"`)
    }
  }
  return problems
}

const handlers = catalogueHandlers()
const routes = routeLimits(ROUTES, handlers)

/** `routes` with one more route and its handler, as a later issue would add them. */
function withRoute(id: string, route: Omit<AnyRouteDef, 'id' | 'response'>, rateLimit: unknown): RouteLimits[] {
  const def = { id, response: z.object({}), ...route } as AnyRouteDef
  return routeLimits({ ...ROUTES, [id]: def }, { ...handlers, [id]: { authz: { public: 'test' }, rateLimit, audit: null, handle: async () => ({}) } })
}

describe('rate limit policy (OPS-13 step 2)', () => {
  test('every route on main keeps the bound of its kind', () => {
    expect(policyProblems(routes, HAND_COUNTED_LIMITS, LIMIT_EXEMPTIONS)).toEqual([])
  })

  test('a public route declaring 600 a minute per IP fails, naming the route', () => {
    const flooded = withRoute('test.flood', { method: 'GET', path: '/api/v1/test-flood', auth: 'public', scope: 'none' }, { key: 'ip', limit: 600, windowSeconds: 60 })
    expect(policyProblems(flooded, HAND_COUNTED_LIMITS, LIMIT_EXEMPTIONS)).toEqual(['test.flood: public routes, per IP: 60 per minute or stricter; its rules: ip 600 per 60 s'])
    // With an exemption and a reason it passes; the same rule per hour keeps the bound.
    expect(policyProblems(flooded, HAND_COUNTED_LIMITS, [...LIMIT_EXEMPTIONS, { route: 'test.flood', bound: 'public', reason: 'a test' }])).toEqual([])
    const hourly = withRoute('test.flood', { method: 'GET', path: '/api/v1/test-flood', auth: 'public', scope: 'none' }, { key: 'ip', limit: 60, windowSeconds: 3600 })
    expect(policyProblems(hourly, HAND_COUNTED_LIMITS, LIMIT_EXEMPTIONS)).toEqual([])
  })

  test('each bound fails naming the route when its limit is loosened', () => {
    const loosen = (route: string, action: CountedAction, limit: number) =>
      HAND_COUNTED_LIMITS.map((c) => (c.route === route && c.action === action ? { ...c, limit: Math.max(c.limit, limit) } : c))
    expect(policyProblems(routes, loosen('auth.callback', 'accounts', 11), LIMIT_EXEMPTIONS)).toEqual([
      'auth.callback: accounts created at a first sign-in of people whom no organisation waits for, per IP: 10 per hour or stricter; its rules: ip 300 per 60 s, global 1200 per 60 s, ip 11 per 3600 s (counted by the handler)',
    ])
    expect(policyProblems(routes, loosen('orgs.invitations.create', 'invitations', 101), LIMIT_EXEMPTIONS)).toEqual([
      'orgs.invitations.create: invitations, per organisation without more seats of its plan: 100 per day or stricter; its rules: user 120 per 60 s, org 101 per 3600 s (counted by the handler), org 101 per 86400 s (counted by the handler)',
    ])
    expect(policyProblems(routes, loosen('workspaces.create', 'workspace_creates', 21), LIMIT_EXEMPTIONS)).toEqual([
      'workspaces.create: workspace create, per organisation without more workspaces of its plan: 20 per hour or stricter; its rules: user 10 per 3600 s, org 21 per 3600 s (counted by the handler)',
    ])
    expect(policyProblems(routes, loosen('workspaces.start', 'starts_and_stops', 31), LIMIT_EXEMPTIONS)).toEqual([
      'workspaces.start: runner start or wake, per workspace: 30 per hour or stricter; its rules: user 60 per 60 s, workspace 31 per 3600 s (counted by the handler)',
    ])
    // A route rule keyed `org` is not per organisation of the path, so it cannot replace the handler's count.
    const orgRule = routes.map((r) => (r.id === 'workspaces.create' ? { ...r, rules: [...r.rules, { key: 'org' as const, limit: 1, windowSeconds: 3600 }] } : r))
    expect(policyProblems(orgRule, HAND_COUNTED_LIMITS.filter((c) => c.route !== 'workspaces.create'), LIMIT_EXEMPTIONS)).toEqual([
      'workspaces.create: workspace create, per organisation without more workspaces of its plan: 20 per hour or stricter; its rules: user 10 per 3600 s, org 1 per 3600 s',
    ])
    expect(policyProblems(routes, loosen('auth.signIn', 'sign_in_starts', 21), LIMIT_EXEMPTIONS)).toEqual([
      'auth.signIn: sign-in start of people whom no organisation waits for, per IP: 20 per minute or stricter; its rules: ip 300 per 60 s, ip 21 per 60 s (counted by the handler)',
    ])
    const write = routes.map((r) => (r.id === 'orgs.update' ? { ...r, rules: [{ key: 'user' as const, limit: 121, windowSeconds: 60 }] } : r))
    expect(policyProblems(write, HAND_COUNTED_LIMITS, LIMIT_EXEMPTIONS)).toEqual(['orgs.update: state-changing routes, per person: 120 per minute or stricter; its rules: user 121 per 60 s'])
  })

  test('a data export route needs 5 a day per organisation; webhooks need a 202 drop per installation', () => {
    const exported = withRoute('exports.create', { method: 'POST', path: '/api/v1/orgs/:orgId/exports', auth: 'session', scope: 'org' }, { key: 'user', limit: 10, windowSeconds: 3600 })
    expect(policyProblems(exported, HAND_COUNTED_LIMITS, LIMIT_EXEMPTIONS)).toEqual(['exports.create: data exports, per organisation: 5 per day or stricter; its rules: user 10 per 3600 s'])
    const withoutAuditExemption = LIMIT_EXEMPTIONS.filter((e) => e.route !== 'audit.export')
    expect(policyProblems(routes, HAND_COUNTED_LIMITS, withoutAuditExemption)).toEqual([
      'audit.export: data exports, per organisation: 5 per day or stricter; its rules: user 10 per 3600 s, org 5 per 3600 s (counted by the handler)',
    ])
    const noWebhookLimit = HAND_COUNTED_LIMITS.filter((c) => c.action !== 'webhook_deliveries')
    expect(policyProblems(routes, noWebhookLimit, LIMIT_EXEMPTIONS)).toEqual(['webhooks.azure_boards: webhooks need a limit per installation; it has none', 'webhooks.azure_devops: webhooks need a limit per installation; it has none', 'webhooks.bitbucket: webhooks need a limit per installation; it has none', 'webhooks.figma: webhooks need a limit per installation; it has none', 'webhooks.github: webhooks need a limit per installation; it has none', 'webhooks.github_issues: webhooks need a limit per installation; it has none', 'webhooks.gitlab: webhooks need a limit per installation; it has none', 'webhooks.gitlab_issues: webhooks need a limit per installation; it has none', 'webhooks.jira: webhooks need a limit per installation; it has none', 'webhooks.linear: webhooks need a limit per installation; it has none', 'webhooks.mail: webhooks need a limit per installation; it has none', 'webhooks.slack: webhooks need a limit per installation; it has none', 'webhooks.teams: webhooks need a limit per installation; it has none'])
    const refused = HAND_COUNTED_LIMITS.map((c) => (c.action === 'webhook_deliveries' ? { ...c, over: '429 `rate_limited`' } : c))
    expect(policyProblems(routes, refused, LIMIT_EXEMPTIONS)).toEqual([
      'webhooks.azure_boards: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.azure_devops: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.bitbucket: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.figma: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.github: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.github_issues: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.gitlab: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.gitlab_issues: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.jira: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.linear: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.mail: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.slack: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
      'webhooks.teams: an over-limit delivery must be answered 202 and dropped, not "429 `rate_limited`"',
    ])
  })

  test('every exemption names a route, is still needed and gives a reason', () => {
    for (const e of LIMIT_EXEMPTIONS) {
      expect([e.route, e.route in ROUTES]).toEqual([e.route, true])
      expect([e.route, e.reason.length >= 40]).toEqual([e.route, true])
      const without = LIMIT_EXEMPTIONS.filter((x) => x !== e)
      expect([e.route, policyProblems(routes, HAND_COUNTED_LIMITS, without).some((p) => p.startsWith(`${e.route}: `))]).toEqual([e.route, true])
    }
  })

  test('at least as strict, for shorter and longer windows', () => {
    const bound = { limit: 60, windowSeconds: 60 }
    expect([atLeastAsStrict({ limit: 60, windowSeconds: 60 }, bound), atLeastAsStrict({ limit: 61, windowSeconds: 60 }, bound)]).toEqual([true, false])
    expect([atLeastAsStrict({ limit: 1, windowSeconds: 1 }, bound), atLeastAsStrict({ limit: 2, windowSeconds: 1 }, bound)]).toEqual([true, false])
    expect([atLeastAsStrict({ limit: 30, windowSeconds: 3600 }, bound), atLeastAsStrict({ limit: 61, windowSeconds: 3600 }, bound)]).toEqual([true, false])
    expect([atLeastAsStrict({ limit: 20, windowSeconds: 600 }, bound), atLeastAsStrict({ limit: 7, windowSeconds: 7 }, bound)]).toEqual([true, false])
  })
})
