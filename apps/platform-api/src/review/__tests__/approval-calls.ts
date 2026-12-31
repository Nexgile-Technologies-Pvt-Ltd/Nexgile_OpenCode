/** What the tests of approving by a rule (PRQ-9) do and read, on GitHub and on the other code hosts. */
import { expect } from 'bun:test'
import type { ApprovalRule } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../test/helpers/two-orgs.ts'
import { REPO, type ReviewWorld } from './review-world.ts'

/** A row of `review_approvals`. */
export interface KeptRecord {
  id: string
  ruleId: string | null
  prNumber: number
  headSha: string
  state: string
  why: string | null
  about: string | null
  decided: string | null
  how: string | null
  hostSays: string | null
  givenAt: Date | null
  superseded: boolean
}

export const RULE = { paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10 }

export function approvalCalls(world: ReviewWorld) {
  const people = () => world.c.members.A
  const path = (rest = '', orgId = world.A) => `/api/v1/orgs/${orgId}/review/approvals${rest}`
  const call = (who: Person | null, method: string, rest = '', body?: unknown, orgId?: string): Promise<Answer> => world.w.call(who, method, path(rest, orgId), body)
  const audits = async (action: string) =>
    (await world.w.t.admin`select actor_type as type, actor_id as id, details from audit_events where org_id = ${world.A} and action = ${action} order by occurred_at, id`) as unknown as Array<{ type: string; id: string | null; details: Record<string, unknown> }>
  const records = (n?: number, repo?: string): Promise<KeptRecord[]> =>
    world.w.t.admin`select id, rule_id as "ruleId", pr_number as "prNumber", head_sha as "headSha", state, why, about, decided, decided_how as how, host_says as "hostSays", given_at as "givenAt", superseded_at is not null as superseded
      from review_approvals where org_id = ${world.A} and (${n ?? null}::int is null or pr_number = ${n ?? null}::int)
        and (${repo ?? null}::text is null or repository_id = ${repo ? world.repoId[repo]! : null}::uuid) order by created_at, id` as unknown as Promise<KeptRecord[]>
  const says = async (n: number, repo?: string) => (await records(n, repo)).map((r) => [r.state, r.why, r.decided])
  const lock = (isOpen: boolean, who: Person = people().owner) => call(who, 'PUT', '/lock', { isOpen })
  const ruleOf = async (more: object = {}, repo = REPO): Promise<ApprovalRule> => {
    const res = await call(people().admin, 'POST', '/rules', { repositoryId: world.repoId[repo], ...RULE, ...more })
    if (res.status !== 201) throw new Error(`${res.status} ${res.text}`)
    return res.body
  }
  const change = (rule: Pick<ApprovalRule, 'id' | 'version'>, body: object, who: Person = people().admin) => call(who, 'PATCH', `/rules/${rule.id}`, { version: rule.version, ...body })
  /** As if it had watched for so many days. */
  const watched = (rule: Pick<ApprovalRule, 'id'>, days = 14) => world.w.t.admin`update review_approval_rules set watch_since = watch_since - ${`${days} days`}::interval where id = ${rule.id}`
  /** Everybody has just signed in. */
  const signedIn = () => world.w.t.admin`update user_sessions set authenticated_at = ${new Date(world.w.clock.now)}`
  /** A rule that approves: the lock is open, and its days are over. */
  const approving = async (more: object = {}, repo = REPO): Promise<ApprovalRule> => {
    await signedIn()
    expect((await lock(true)).status).toBe(200)
    const rule = await ruleOf(more, repo)
    await watched(rule)
    const res = await change(rule, { state: 'approve' })
    expect([res.status, res.body.state]).toEqual([200, 'approve'])
    return res.body
  }
  /** Before each test: the lock is closed, nothing of the test before is open, and everybody has just signed in. */
  const fresh = async () => {
    await world.clean()
    // a new rule looks at what is open: nothing of the test before is
    await world.w.t.admin`delete from pull_request_reviews`
    await world.w.t.admin`update org_git_settings set approvals_open = false where org_id = ${world.A}`
    await signedIn()
    await world.approveBySwitch(true)
  }
  return { people, path, call, audits, records, says, lock, ruleOf, change, watched, approving, fresh }
}
