/**
 * An `Authorizer` over an in-memory membership table, for unit tests that run the binder without PostgreSQL
 * (AppDeps.authorizer). It follows `decide()`'s rules for roles; resource grants and token scopes are not modelled.
 * Its transaction refuses every query: handlers of these tests keep their data in memory.
 */
import type { OrgTx } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import type { Action } from '../../src/authz/actions.ts'
import { memberIdOf, type Authorizer, type Decision } from '../../src/authz/authorize.ts'
import { roleAllows } from '../../src/authz/policy.ts'
import { fakeFileReader } from './fake-db.ts'

export interface MemoryAuthorizer extends Authorizer {
  /** Every decision, in order. */
  readonly decisions: Array<{ action: Action; orgId: string; decision: Decision }>
}

function fakeTx(orgId: string): OrgTx {
  const refuse = (() => {
    throw new Error('the memory authorizer has no database')
  }) as unknown as OrgTx['sql']
  return { orgId, sql: refuse, named: () => refuse, fragment: refuse as unknown as OrgTx['fragment'], ...fakeFileReader }
}

/** `roleOf(orgId, userId)` is the member's role, or null for someone outside the organisation. */
export function memoryAuthorizer(roleOf: (orgId: string, userId: string) => OrgRole | null): MemoryAuthorizer {
  const decisions: MemoryAuthorizer['decisions'] = []
  const decideNow = (principal: Parameters<Authorizer['check']>[1], action: Action, orgId: string): Decision => {
    const userId = memberIdOf(principal)
    const role = userId ? roleOf(orgId, userId) : null
    const decision: Decision = !role ? { allow: false, reason: 'not_member', status: 404 } : roleAllows(role, action) ? { allow: true, standing: { role } } : { allow: false, reason: 'role', status: 403 }
    decisions.push({ action, orgId, decision })
    return decision
  }
  return {
    decisions,
    async inOrg(principal, action, target, fn) {
      const decision = decideNow(principal, action, target.orgId)
      if (!decision.allow) return { allowed: false, decision }
      return { allowed: true, value: await fn({ orgId: target.orgId, standing: decision.standing, tx: fakeTx(target.orgId) }) }
    },
    async check(tx, principal, action) {
      return decideNow(principal, action, tx.orgId)
    },
    async checkGuest() {
      return { allow: false, reason: 'not_member', status: 404 }
    },
  }
}
