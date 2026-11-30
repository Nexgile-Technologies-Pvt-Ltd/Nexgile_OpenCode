/**
 * A stand-in for the `workspace` resource grant resolver of PLT-07 (modules/runners/access.ts), for tests of routes
 * whose action only a workspace grant gives (`workspace.secret.manage`, `workspace.connect`), when a test wants a
 * workspace without its rows. Workspaces live in memory:
 *
 *   const workspaces = new TestWorkspaces()
 *   const wsId = workspaces.add(orgId, ownerUserId)              // the owner gets the workspace's actions
 *   deps.authorizer = dbAuthorizer(db, { grants: workspaces.grants })
 *
 * The resolver answers null (404) for a workspace the organisation does not have, the workspace actions to its owner,
 * and nothing (403) to every other member. Its own registry: the service's `defaultResourceGrants` stays empty.
 */
import type { Action } from '../../src/authz/actions.ts'
import { memberIdOf, ResourceGrantRegistry } from '../../src/authz/authorize.ts'

const OWNER_ACTIONS: ReadonlySet<Action> = new Set<Action>(['workspace.secret.manage', 'workspace.connect'])
const NOTHING: ReadonlySet<Action> = new Set<Action>()

export class TestWorkspaces {
  readonly grants = new ResourceGrantRegistry()
  private readonly workspaces = new Map<string, { orgId: string; ownerId: string }>()

  constructor() {
    this.grants.register({
      type: 'workspace',
      resolve: async (tx, principal, ref) => {
        const ws = this.workspaces.get(ref.id)
        if (!ws || ws.orgId !== tx.orgId || ws.orgId !== ref.orgId) return null
        return memberIdOf(principal) === ws.ownerId ? OWNER_ACTIONS : NOTHING
      },
    })
  }

  /** A new workspace of `orgId` owned by `ownerId`; returns its id. */
  add(orgId: string, ownerId: string): string {
    const id = Bun.randomUUIDv7()
    this.workspaces.set(id, { orgId, ownerId })
    return id
  }
}
